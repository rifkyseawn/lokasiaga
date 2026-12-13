import { z } from "zod";
import { magmaResponse } from "@/lib/magma-response";

const PVMBG_WMS_ENDPOINT = "https://vsi.esdm.go.id/data/api/public/geohazard/map-layer/wms";
const DEFAULT_WMS_LAYER = process.env.NEXT_PUBLIC_PVMBG_WMS_LAYER || "stakeholder_pvmbg:Jabar_Zonasi";

// 1x1 transparent PNG returned when a tile falls outside a regional WMS layer's GeoWebCache extent (HTTP 404)
const TRANSPARENT_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

const wmsQuerySchema = z.strictObject({
  bbox: z
    .string()
    .max(120)
    .regex(/^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/),
  layers: z
    .string()
    .max(100)
    .regex(/^(?:pmbgi|stakeholder_pvmbg):[A-Za-z0-9_.-]{1,80}$/)
    .default(DEFAULT_WMS_LAYER),
  width: z.enum(["256", "512"]).default("256"),
  height: z.enum(["256", "512"]).default("256"),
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

  const parsed = wmsQuerySchema.safeParse(raw);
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

  const response = await fetch(`${PVMBG_WMS_ENDPOINT}?${upstreamParams.toString()}`, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);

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
