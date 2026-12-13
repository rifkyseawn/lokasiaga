import { z } from "zod";
import { DEFAULT_EXTERNAL_TIMEOUT_MS, MAGMA_HOSTS, safeExternalFetch } from "@/lib/external-allowlist";
import { magmaResponse } from "@/lib/magma-response";

const PVMBG_WMS_ENDPOINT = "https://vsi.esdm.go.id/data/api/public/geohazard/map-layer/wms";
const DEFAULT_WMS_LAYER = process.env.NEXT_PUBLIC_PVMBG_WMS_LAYER || "stakeholder_pvmbg:Jabar_Zonasi";

// 1x1 transparent PNG returned when a tile falls outside a regional WMS layer's GeoWebCache extent (HTTP 404)
const TRANSPARENT_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

const layersSchema = z
  .string()
  .max(100)
  .regex(/^(?:pmbgi|stakeholder_pvmbg):[A-Za-z0-9_.-]{1,80}$/)
  .default(DEFAULT_WMS_LAYER);

const bboxSchema = z
  .string()
  .max(120)
  .regex(/^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/);

const getMapSchema = z.strictObject({
  request: z.literal("GetMap").optional(),
  bbox: bboxSchema,
  layers: layersSchema,
  width: z.enum(["256", "512"]).default("256"),
  height: z.enum(["256", "512"]).default("256"),
});

const getLegendSchema = z.strictObject({
  request: z.literal("GetLegendGraphic"),
  layers: layersSchema,
});

const intPixel = z
  .string()
  .max(6)
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(0).max(4096));

const getFeatureInfoSchema = z.strictObject({
  request: z.literal("GetFeatureInfo"),
  bbox: bboxSchema,
  layers: layersSchema,
  width: intPixel.pipe(z.number().int().min(64).max(4096)),
  height: intPixel.pipe(z.number().int().min(64).max(4096)),
  x: intPixel,
  y: intPixel,
});

function transparentTileResponse(reason: string) {
  return new Response(TRANSPARENT_PNG, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=3600",
      "X-WMS-Status": reason,
    },
  });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const raw: Record<string, string> = {};
  for (const [key, value] of url.searchParams.entries()) {
    if (key in raw) {
      return magmaResponse({ error: "Parameter WMS ganda tidak diizinkan." }, { status: 400 });
    }
    raw[key] = value;
  }

  const reqKind = raw.request ?? "GetMap";

  // 1. GetLegendGraphic — official PVMBG KRB legend image (graceful 204 when upstream times out/unavailable)
  if (reqKind === "GetLegendGraphic") {
    const parsed = getLegendSchema.safeParse(raw);
    if (!parsed.success) {
      return magmaResponse(
        { error: "Parameter GetLegendGraphic tidak valid. Gunakan layers dengan workspace pmbgi atau stakeholder_pvmbg." },
        { status: 400 },
      );
    }

    const upstreamParams = new URLSearchParams({
      service: "WMS",
      request: "GetLegendGraphic",
      version: "1.1.1",
      format: "image/png",
      transparent: "true",
      layer: parsed.data.layers,
      layers: parsed.data.layers,
    });

    const response = await safeExternalFetch(
      `${PVMBG_WMS_ENDPOINT}?${upstreamParams.toString()}`,
      {},
      { allowedHosts: MAGMA_HOSTS, timeoutMs: DEFAULT_EXTERNAL_TIMEOUT_MS },
    ).catch(() => null);

    if (!response || !response.ok) {
      await response?.body?.cancel();
      return new Response(null, {
        status: 204,
        headers: {
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "public, max-age=300",
          "X-WMS-Status": "legend_unavailable",
        },
      });
    }

    const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (contentType !== "image/png") {
      await response.body?.cancel();
      return new Response(null, {
        status: 204,
        headers: {
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "public, max-age=300",
          "X-WMS-Status": "non_png_legend",
        },
      });
    }

    return new Response(response.body, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=3600",
        "X-WMS-Status": "ok",
      },
    });
  }

  // 2. GetFeatureInfo — click point zonation info when PVMBG WMS layer is active (graceful JSON fallback)
  if (reqKind === "GetFeatureInfo") {
    const parsed = getFeatureInfoSchema.safeParse(raw);
    if (!parsed.success) {
      return magmaResponse(
        { error: "Parameter GetFeatureInfo tidak valid." },
        { status: 400 },
      );
    }

    const { bbox, layers, width, height, x, y } = parsed.data;
    const upstreamParams = new URLSearchParams({
      service: "WMS",
      request: "GetFeatureInfo",
      version: "1.1.1",
      srs: "EPSG:4326",
      bbox,
      layers,
      query_layers: layers,
      info_format: "application/json",
      feature_count: "5",
      width: String(width),
      height: String(height),
      x: String(x),
      y: String(y),
    });

    const response = await safeExternalFetch(
      `${PVMBG_WMS_ENDPOINT}?${upstreamParams.toString()}`,
      { headers: { Accept: "application/json" } },
      { allowedHosts: MAGMA_HOSTS, timeoutMs: DEFAULT_EXTERNAL_TIMEOUT_MS },
    ).catch(() => null);

    if (!response || !response.ok) {
      await response?.body?.cancel();
      return magmaResponse(
        {
          layers,
          available: false,
          features: [],
          notice: "Info fitur WMS PVMBG belum tersedia pada titik/layer ini atau layanan sedang timeout.",
        },
        { status: 200 },
      );
    }

    const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
    if (!contentType.includes("json")) {
      await response.body?.cancel();
      return magmaResponse(
        {
          layers,
          available: false,
          features: [],
          notice: "Tidak ada atribut zonasi WMS PVMBG pada titik yang diklik.",
        },
        { status: 200 },
      );
    }

    const body = (await response.json().catch(() => null)) as { features?: Array<{ id?: string; properties?: Record<string, unknown> }> } | null;
    const features = Array.isArray(body?.features)
      ? body.features.slice(0, 5).map((f) => ({
          id: typeof f.id === "string" ? f.id : null,
          properties: f.properties && typeof f.properties === "object" ? f.properties : {},
        }))
      : [];

    return magmaResponse(
      {
        layers,
        available: true,
        features,
        notice: features.length === 0 ? "Tidak ada poligon zonasi WMS PVMBG di titik tersebut." : null,
      },
      { status: 200 },
    );
  }

  // 3. GetMap — standard raster map tile proxy (default)
  const parsed = getMapSchema.safeParse(raw);
  if (!parsed.success) {
    return magmaResponse(
      { error: "Parameter WMS tidak valid. Gunakan layers dengan workspace pmbgi atau stakeholder_pvmbg." },
      { status: 400 },
    );
  }

  const { bbox, layers, width, height } = parsed.data;
  const upstreamParams = new URLSearchParams({
    service: "WMS",
    request: "GetMap",
    version: "1.1.1",
    tiled: "true",
    styles: "",
    format: "image/png",
    transparent: "true",
    srs: "EPSG:3857",
    layers,
    bbox,
    width,
    height,
  });

  const response = await safeExternalFetch(
    `${PVMBG_WMS_ENDPOINT}?${upstreamParams.toString()}`,
    {},
    { allowedHosts: MAGMA_HOSTS, timeoutMs: DEFAULT_EXTERNAL_TIMEOUT_MS },
  ).catch(() => null);

  if (!response) {
    return magmaResponse({ error: "Layanan WMS PVMBG tidak dapat dijangkau." }, { status: 502 });
  }

  // GeoWebCache returns 404/400 for tiles outside a regional layer's bounding grid — return clean transparent tile
  if (response.status === 404 || response.status === 400) {
    await response.body?.cancel();
    return transparentTileResponse("out_of_extent");
  }

  if (!response.ok) {
    await response.body?.cancel();
    return magmaResponse({ error: `WMS PVMBG menolak permintaan (HTTP ${response.status}).` }, { status: 502 });
  }

  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "image/png") {
    await response.body?.cancel();
    return transparentTileResponse("non_png_service_exception");
  }

  return new Response(response.body, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=3600",
      "X-WMS-Status": "ok",
    },
  });
}
