import { extractNationalHazards, haversineKmPure, volcanoLevelLabel } from "@/lib/national-hazards";
import { normalizeIndonesianRegionText } from "@/lib/format";

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(record).filter((item) => item !== undefined) : [];
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function readFeed(overview: Record<string, unknown> | null, key: string) {
  const wrapper = record(overview?.[key]);
  return wrapper && {
    payload: wrapper.payload,
    releasedAt: text(wrapper.released_at),
    fetchedAt: text(wrapper.fetched_at),
    stale: typeof wrapper.is_stale === "boolean" ? wrapper.is_stale : null,
  };
}

export type EvidenceFeed = ReturnType<typeof readFeed>;
export type EvidenceFieldKind = "status" | "vona" | "recommendation" | "text";

export interface EvidenceField {
  label: string;
  value: string | null;
  kind?: EvidenceFieldKind;
}

const rektekKinds = [
  ["lapsus", "Laporan Khusus"],
  ["gerakan-tanah", "Gerakan Tanah"],
  ["analisis-geologi", "Analisis Geologi"],
] as const;

function rektekLink(value: unknown) {
  const href = text(value);
  if (!href) return null;
  try {
    const url = new URL(href);
    if (["https://vsi.esdm.go.id", "https://magma.esdm.go.id"].includes(url.origin) && !url.username && !url.password) {
      return url.href;
    }
  } catch {
    // A missing or malformed link does not hide the report text.
  }
  return null;
}

function mediaItems(feed: EvidenceFeed, kind: "visual" | "helicorder") {
  const seen = new Set<string>();
  return records(feed?.payload).flatMap((item) => {
    const id = item.id;
    if (typeof id !== "string" || !id || id.length > 100 || /[^a-zA-Z0-9_-]/.test(id) || seen.has(id)) return [];
    seen.add(id);
    return {
      id,
      kind,
      title: text(item.title),
      src: `/api/media/visual/${id}`,
      detailId: text(item.detail_id),
      station: text(item.station),
      sensor: text(item.sensor),
      capturedAt: text(item.captured_at),
    };
  });
}

function formatVolcanoActivityStatus(raw: unknown): string | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return volcanoLevelLabel(raw);
  }
  const str = text(raw);
  if (!str) return null;
  if (/^[1-4]$/.test(str)) {
    return volcanoLevelLabel(Number(str));
  }
  return str;
}

import type { NationalHotspotSummary } from "./types";

export function extractPoskoEvidence(
  overview: Record<string, unknown> | null,
  activeHotspot?: NationalHotspotSummary | null,
) {
  const status = readFeed(overview, "status");
  const daily = readFeed(overview, "var");
  const aviation = readFeed(overview, "vona");
  const eruption = readFeed(overview, "ven");
  const visual = readFeed(overview, "visual");
  const helicorder = readFeed(overview, "helicorder");
  const rektek = readFeed(overview, "rektek");
  const eqFeed = readFeed(overview, "earthquake_tsunami");
  const gmFeed = readFeed(overview, "ground_movement");
  const nationalSnapshot = eqFeed || gmFeed || activeHotspot ? extractNationalHazards(overview) : null;

  const isSelectedVolcano = activeHotspot?.hazard_type === "volcano";
  const targetVolcanoCode = isSelectedVolcano && activeHotspot.code ? activeHotspot.code : "SMR";
  const targetVolcanoShortName = isSelectedVolcano
    ? activeHotspot.name.replace(/^Gunung\s+/i, "").trim()
    : "Semeru";
  const targetVolcanoDisplayName = isSelectedVolcano ? activeHotspot.name : "Gunung Semeru";

  // Match active earthquake or landslide when user selects a non-volcano national hotspot (by ID prefix OR coordinate proximity)
  const matchedEq =
    activeHotspot && (activeHotspot.hazard_type === "quake" || activeHotspot.hazard_type === "tsunami")
      ? nationalSnapshot?.earthquakes.find(
          (eq) =>
            eq.id === activeHotspot.id ||
            eq.id.startsWith(activeHotspot.id.replace(/^(?:quake|tsunami)_/, "")),
        ) ??
        nationalSnapshot?.earthquakes.find(
          (eq) =>
            eq.lat !== null &&
            eq.lng !== null &&
            haversineKmPure(eq.lat, eq.lng, activeHotspot.lat, activeHotspot.lng) <= 25,
        ) ??
        nationalSnapshot?.earthquakes[0] ??
        null
      : nationalSnapshot?.earthquakes[0] ?? null;

  const matchedGm =
    activeHotspot && activeHotspot.hazard_type === "landslide"
      ? nationalSnapshot?.groundMovements.find(
          (gm) =>
            gm.id === activeHotspot.id ||
            gm.id.startsWith(activeHotspot.id.replace(/^landslide_/, "")),
        ) ??
        nationalSnapshot?.groundMovements.find(
          (gm) =>
            gm.lat !== null &&
            gm.lng !== null &&
            haversineKmPure(gm.lat, gm.lng, activeHotspot.lat, activeHotspot.lng) <= 15,
        ) ??
        nationalSnapshot?.groundMovements[0] ??
        null
      : nationalSnapshot?.groundMovements[0] ?? null;

  const latestEq = matchedEq;
  const latestGm = matchedGm;

  const statusGroup = records(record(status?.payload)?.latest).find((group) =>
    records(group.daftar_gunungapi).some(
      (v) => String(v.name ?? "").toLowerCase() === targetVolcanoShortName.toLowerCase(),
    ),
  );
  const statusEntry = records(statusGroup?.daftar_gunungapi).find(
    (v) => String(v.name ?? "").toLowerCase() === targetVolcanoShortName.toLowerCase(),
  );
  const dailyEntry = records(Array.isArray(daily?.payload) ? daily.payload : record(daily?.payload)?.data).find(
    (entry) => record(entry.gunung_api)?.code === targetVolcanoCode,
  );
  const report = record(dailyEntry?.laporan_terakhir);
  const volcano = record(dailyEntry?.gunung_api);
  const vona = record(record(aviation?.payload)?.data);
  const ven = record(record(eruption?.payload)?.data);
  const targetVona = vona?.code_id === targetVolcanoCode ? vona : undefined;
  const targetVen = ven?.code_ga === targetVolcanoCode ? ven : undefined;
  const rektekPayload = record(rektek?.payload);

  const gmRegion = latestGm
    ? normalizeIndonesianRegionText(
        [latestGm.village, latestGm.district, latestGm.regency, latestGm.province].filter(Boolean).join(", "),
      ) || null
    : null;

  const focusNonVolcano = Boolean(activeHotspot && activeHotspot.hazard_type !== "volcano");

  const vonaNotice = text(targetVona?.noticenumber) ?? text(vona?.noticenumber);
  const vonaSmithsonianRaw = targetVona?.smithsonian_id ?? vona?.smithsonian_id;
  const vonaSmithsonianId =
    typeof vonaSmithsonianRaw === "number" && Number.isFinite(vonaSmithsonianRaw)
      ? String(vonaSmithsonianRaw)
      : text(vonaSmithsonianRaw);
  const venUuid = text(targetVen?.uuid) ?? text(ven?.uuid);

  return {
    focusLabel: activeHotspot ? activeHotspot.name : targetVolcanoDisplayName,
    focusIsNonVolcano: focusNonVolcano,
    capRefs: {
      vonaNotice,
      vonaSmithsonianId,
      venUuid,
    },
    focusSummary: focusNonVolcano && activeHotspot
      ? {
          hazardType: activeHotspot.hazard_type,
          title:
            activeHotspot.hazard_type === "landslide"
              ? latestGm?.title ?? activeHotspot.name
              : latestEq?.title ?? activeHotspot.name,
          subtitle:
            activeHotspot.hazard_type === "landslide"
              ? gmRegion ?? activeHotspot.name
              : latestEq
                ? normalizeIndonesianRegionText(latestEq.nearestCity ?? latestEq.location)
                : activeHotspot.name,
          releasedAt:
            activeHotspot.hazard_type === "landslide"
              ? latestGm?.datetime ?? gmFeed?.releasedAt ?? null
              : latestEq?.datetime ?? eqFeed?.releasedAt ?? null,
          statusText:
            activeHotspot.hazard_type === "landslide"
              ? "Gerakan Tanah / Longsor"
              : latestEq?.tsunamiPotential || activeHotspot.hazard_type === "tsunami"
                ? `Gempa M ${latestEq?.magnitude ?? "—"} · Berpotensi Tsunami`
                : activeHotspot.status_text,
          description:
            activeHotspot.hazard_type === "landslide"
              ? latestGm?.description ?? null
              : latestEq?.description ?? null,
          vulnerability:
            activeHotspot.hazard_type === "landslide"
              ? latestGm?.vulnerability ?? null
              : null,
          recommendation:
            (activeHotspot.hazard_type === "landslide" ? latestGm?.recommendation : latestEq?.recommendation) ??
            activeHotspot.official_recommendation ??
            null,
          shareUrl:
            activeHotspot.hazard_type === "landslide"
              ? latestGm?.shareUrl ?? null
              : latestEq?.shareUrl ?? null,
          detailLine:
            activeHotspot.hazard_type === "landslide"
              ? [gmRegion, latestGm?.vulnerability].filter(Boolean).join(" · ") || null
              : latestEq
                ? `M ${latestEq.magnitude ?? "—"} · Kedalaman ${latestEq.depthKm ?? "—"} km · ${normalizeIndonesianRegionText(latestEq.location)} · ${latestEq.tsunamiPotential ? "BERPOTENSI TSUNAMI" : "Tidak berpotensi tsunami"}`
                : null,
        }
      : null,
    official: [
      {
        name: `Status ${targetVolcanoDisplayName}`,
        feed: status,
        release: text(statusEntry?.date),
        fields: [{ label: "Status", value: text(statusGroup?.status), kind: "status" as const }],
      },
      {
        name: "Laporan Harian (VAR)",
        feed: daily,
        release: text(report?.tanggal),
        fields: [
          { label: "Tingkat aktivitas", value: formatVolcanoActivityStatus(volcano?.status), kind: "status" as const },
          { label: "Rekomendasi", value: text(report?.rekomendasi), kind: "recommendation" as const },
        ],
      },
      {
        name: "Pemberitahuan Abu Vulkanik (VONA)",
        feed: aviation,
        release: text(targetVona?.issued_utc) ?? text(targetVona?.issued),
        fields: [
          { label: "Kode warna", value: text(targetVona?.cu_code), kind: "vona" as const },
          { label: "Deskripsi", value: text(targetVona?.description) ?? text(targetVona?.vas), kind: "text" as const },
        ],
      },
      {
        name: "Pemberitahuan Erupsi (VEN)",
        feed: eruption,
        release: text(targetVen?.iso_datetime) ?? text(targetVen?.local_datetime),
        fields: [
          { label: "Tingkat aktivitas", value: text(targetVen?.tingkat_aktivitas), kind: "status" as const },
          { label: "Visual", value: text(record(targetVen?.deskripsi)?.visual), kind: "text" as const },
          { label: "Instrumental", value: text(record(targetVen?.deskripsi)?.instrumental), kind: "text" as const },
          { label: "Rekomendasi", value: text(targetVen?.rekomendasi), kind: "recommendation" as const },
        ],
      },
    ],
    national: [
      ...(eqFeed
        ? [
            {
              name: "Gempa Bumi & Potensi Tsunami (Nasional)",
              feed: eqFeed,
              release: latestEq?.datetime ?? eqFeed.releasedAt,
              fields: [
                { label: "Kajian terakhir", value: latestEq?.title ?? null, kind: "text" as const },
                {
                  label: "Parameter & Potensi Tsunami",
                  value: latestEq
                    ? `M ${latestEq.magnitude ?? "—"} · Kedalaman ${latestEq.depthKm ?? "—"} km · ${normalizeIndonesianRegionText(latestEq.location)} · ${latestEq.tsunamiPotential ? "BERPOTENSI TSUNAMI" : "Tidak berpotensi tsunami"}`
                    : null,
                  kind: "text" as const,
                },
                { label: "Rekomendasi PVMBG", value: latestEq?.recommendation ?? null, kind: "recommendation" as const },
              ],
            },
          ]
        : []),
      ...(gmFeed
        ? [
            {
              name: "Gerakan Tanah / Longsor (Nasional)",
              feed: gmFeed,
              release: latestGm?.datetime ?? gmFeed.releasedAt,
              fields: [
                { label: "Tanggapan terakhir", value: latestGm?.title ?? null, kind: "text" as const },
                { label: "Wilayah", value: gmRegion, kind: "text" as const },
                { label: "Kerentanan", value: latestGm?.vulnerability ?? null, kind: "text" as const },
                { label: "Rekomendasi PVMBG", value: latestGm?.recommendation ?? null, kind: "recommendation" as const },
              ],
            },
          ]
        : []),
    ],
    deltas: records(overview?.deltas).flatMap((delta) => {
      const summary = text(delta.summary);
      return summary
        ? [{ id: delta.id, summary, feed: text(delta.hazardType), detectedAt: text(delta.detectedAt) }]
        : [];
    }),
    hasDeltaHistory: Array.isArray(overview?.deltas),
    media: [
      { name: "CCTV", feed: visual, items: mediaItems(visual, "visual") },
      { name: "Helicorder", feed: helicorder, items: mediaItems(helicorder, "helicorder") },
    ],
    rektek: {
      feed: rektek,
      items: rektekKinds.flatMap(([key, label]) => {
        const entry = record(rektekPayload?.[key]);
        const context = text(entry?.context);
        return context ? [{ key, label, context, date: text(entry?.date), href: rektekLink(entry?.url) }] : [];
      }),
    },
  };
}
