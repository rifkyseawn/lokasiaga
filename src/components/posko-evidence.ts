import { extractNationalHazards } from "@/lib/national-hazards";

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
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

function mediaItems(feed: EvidenceFeed) {
  const seen = new Set<string>();
  return records(feed?.payload).flatMap((item) => {
    const id = item.id;
    if (typeof id !== "string" || !id || id.length > 100 || /[^a-zA-Z0-9_-]/.test(id) || seen.has(id)) return [];
    seen.add(id);
    return { id, title: text(item.title), src: `/api/media/visual/${id}` };
  });
}

export function extractPoskoEvidence(overview: Record<string, unknown> | null) {
  const status = readFeed(overview, "status");
  const daily = readFeed(overview, "var");
  const aviation = readFeed(overview, "vona");
  const eruption = readFeed(overview, "ven");
  const visual = readFeed(overview, "visual");
  const helicorder = readFeed(overview, "helicorder");
  const rektek = readFeed(overview, "rektek");
  const eqFeed = readFeed(overview, "earthquake_tsunami");
  const gmFeed = readFeed(overview, "ground_movement");
  const nationalSnapshot = eqFeed || gmFeed ? extractNationalHazards(overview) : null;
  const latestEq = nationalSnapshot?.earthquakes[0] ?? null;
  const latestGm = nationalSnapshot?.groundMovements[0] ?? null;

  const statusGroup = records(record(status?.payload)?.latest).find((group) =>
    records(group.daftar_gunungapi).some((volcano) => volcano.name === "Semeru"));
  const statusEntry = records(statusGroup?.daftar_gunungapi).find((volcano) => volcano.name === "Semeru");
  const dailyEntry = records(Array.isArray(daily?.payload) ? daily.payload : record(daily?.payload)?.data)
    .find((entry) => record(entry.gunung_api)?.code === "SMR");
  const report = record(dailyEntry?.laporan_terakhir);
  const volcano = record(dailyEntry?.gunung_api);
  const vona = record(record(aviation?.payload)?.data);
  const ven = record(record(eruption?.payload)?.data);
  const semeruVona = vona?.code_id === "SMR" ? vona : undefined;
  const semeruVen = ven?.code_ga === "SMR" ? ven : undefined;
  const rektekPayload = record(rektek?.payload);

  return {
    official: [
      { name: "Status Gunung Semeru", feed: status, release: text(statusEntry?.date), fields: [
        { label: "Status", value: text(statusGroup?.status) },
      ] },
      { name: "Laporan Harian (VAR)", feed: daily, release: text(report?.tanggal), fields: [
        { label: "Tingkat aktivitas", value: text(volcano?.status) ?? (typeof volcano?.status === "number" ? String(volcano.status) : null) },
        { label: "Rekomendasi", value: text(report?.rekomendasi) },
      ] },
      { name: "Pemberitahuan Abu Vulkanik (VONA)", feed: aviation, release: text(semeruVona?.issued_utc) ?? text(semeruVona?.issued), fields: [
        { label: "Kode warna", value: text(semeruVona?.cu_code) },
        { label: "Deskripsi", value: text(semeruVona?.description) ?? text(semeruVona?.vas) },
      ] },
      { name: "Pemberitahuan Erupsi (VEN)", feed: eruption, release: text(semeruVen?.iso_datetime) ?? text(semeruVen?.local_datetime), fields: [
        { label: "Tingkat aktivitas", value: text(semeruVen?.tingkat_aktivitas) },
        { label: "Visual", value: text(record(semeruVen?.deskripsi)?.visual) },
        { label: "Instrumental", value: text(record(semeruVen?.deskripsi)?.instrumental) },
        { label: "Rekomendasi", value: text(semeruVen?.rekomendasi) },
      ] },
    ],
    national: [
      ...(eqFeed ? [{
        name: "Gempa Bumi & Potensi Tsunami (Nasional)",
        feed: eqFeed,
        release: latestEq?.datetime ?? eqFeed.releasedAt,
        fields: [
          { label: "Kajian terakhir", value: latestEq?.title ?? null },
          {
            label: "Parameter & Potensi Tsunami",
            value: latestEq
              ? `M ${latestEq.magnitude ?? "—"} · Kedalaman ${latestEq.depthKm ?? "—"} km · ${latestEq.location} · ${latestEq.tsunamiPotential ? "BERPOTENSI TSUNAMI" : "Tidak berpotensi tsunami"}`
              : null,
          },
          { label: "Rekomendasi PVMBG", value: latestEq?.recommendation ?? null },
        ],
      }] : []),
      ...(gmFeed ? [{
        name: "Gerakan Tanah / Longsor (Nasional)",
        feed: gmFeed,
        release: latestGm?.datetime ?? gmFeed.releasedAt,
        fields: [
          { label: "Tanggapan terakhir", value: latestGm?.title ?? null },
          {
            label: "Wilayah",
            value: latestGm
              ? [latestGm.district, latestGm.regency, latestGm.province].filter(Boolean).join(", ") || null
              : null,
          },
          { label: "Kerentanan", value: latestGm?.vulnerability ?? null },
          { label: "Rekomendasi PVMBG", value: latestGm?.recommendation ?? null },
        ],
      }] : []),
    ],
    deltas: records(overview?.deltas).flatMap((delta) => {
      const summary = text(delta.summary);
      return summary ? [{ id: delta.id, summary, feed: text(delta.hazardType), detectedAt: text(delta.detectedAt) }] : [];
    }),
    hasDeltaHistory: Array.isArray(overview?.deltas),
    media: [
      { name: "CCTV", feed: visual, items: mediaItems(visual) },
      { name: "Helicorder", feed: helicorder, items: mediaItems(helicorder) },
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
