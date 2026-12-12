import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import rektek from "../data/fixtures/rektek.json";
import status from "../data/fixtures/status.json";
import varReports from "../data/fixtures/var.json";
import ven from "../data/fixtures/ven.json";
import vona from "../data/fixtures/vona.json";
import { PoskoEvidence, PoskoPanel } from "../src/components/PoskoPanel";
import { WhatIfPanel, WhatIfResults } from "../src/components/WhatIfPanel";
import type { ApiMeta } from "../src/components/types";

const meta: ApiMeta = {
  source: "MAGMA Indonesia, PVMBG",
  weather_source: "Open-Meteo (CC BY 4.0)",
  released_at: "2026-12-12T08:00:00Z",
  fetched_at: "2026-12-12T08:05:00Z",
  is_stale: false,
  is_simulation: false,
  disclaimer: "Bukan kanal peringatan resmi PVMBG",
};

const feed = (payload: unknown, metadata = {}) => ({
  payload, released_at: null, fetched_at: null, is_stale: false, ...metadata,
});

const renderEvidence = (overview: Record<string, unknown> | null) =>
  renderToStaticMarkup(createElement(PoskoEvidence, { overview, overviewMeta: meta }));

describe("Posko cached evidence", () => {
  it("keeps the supplied priority slot on the initially selected tab", () => {
    const html = renderToStaticMarkup(createElement(PoskoPanel, {
      priority: createElement("p", null, "Inspektor yang sudah ada"), overview: null, overviewMeta: null,
    }));
    expect(html).toContain('role="tablist"');
    expect(html.match(/role="tab"/g)).toHaveLength(3);
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toContain("Inspektor yang sudah ada");
  });

  it("shows explicit empty evidence without borrowing timestamps from the overview", () => {
    const html = renderEvidence(null);
    expect(html).toContain("Cache observasi belum tersedia.");
    expect(html).toContain("Riwayat perubahan belum tersedia.");
    expect(html).toContain(meta.source);
    expect(html).toContain(meta.disclaimer);
    expect(html).not.toContain(meta.fetched_at);
    expect(html).not.toContain("Level III");
  });

  it("renders full Semeru text and reads freshness independently for each feed", () => {
    const report = varReports.find((item) => item.gunung_api.code === "SMR")!.laporan_terakhir;
    const group = status.latest.find((item) => item.daftar_gunungapi.some(({ name }) => name === "Semeru"))!;
    const html = renderEvidence({
      status: feed(status, { released_at: "2026-12-10", fetched_at: "2026-12-12T01:02:00Z", is_stale: true }),
      var: feed(varReports, { fetched_at: "2026-12-12T03:04:00Z" }),
      vona: feed(vona), ven: feed(ven),
    });
    expect(html).toContain(group.status);
    expect(html).toContain(report.rekomendasi);
    expect(html).toContain(vona.data.description);
    expect(html).toContain(ven.data.tingkat_aktivitas);
    expect(html).toContain(ven.data.rekomendasi);
    expect(html).toContain(ven.data.deskripsi.visual);
    expect(html).toContain("2026-12-10");
    expect(html).toContain("2026-12-12T01:02:00Z");
    expect(html).toContain("2026-12-12T03:04:00Z");
    expect(html.match(/Cache lebih dari 15 menit/g)).toHaveLength(1);
  });

  it("does not substitute another volcano's notice for Semeru", () => {
    const html = renderEvidence({ vona: feed({ data: { code_id: "AGU", vas: "Pemberitahuan Agung" } }) });
    expect(html).not.toContain("Pemberitahuan Agung");
    expect(html).toContain("Data Semeru belum tersedia.");
  });

  it("maps the named Rektek entries into local checklist items", () => {
    const html = renderEvidence({ rektek: feed(rektek) });
    expect(html.match(/type="checkbox"/g)).toHaveLength(3);
    for (const { context, date } of Object.values(rektek)) {
      expect(html).toContain(context);
      expect(html).toContain(date);
    }
    expect(html).toContain("Bukan rekomendasi khusus Semeru");
  });

  it("renders a recorded delta and proxies images from both media feeds", () => {
    const html = renderEvidence({
      deltas: [{ id: 41, hazardType: "vona", summary: "Rilis MAGMA baru.", detectedAt: "2026-12-11T01:02:00Z" }],
      visual: feed([{ id: "visual_abcd", title: "Kamera", url: "https://example.invalid/raw.jpg" }]),
      helicorder: feed([{ id: "helicorder_abcd" }, { id: "../outside" }]),
    });
    expect(html).toContain("Rilis MAGMA baru.");
    expect(html).toContain("2026-12-11T01:02:00Z");
    expect(html).toContain('src="/api/media/visual/visual_abcd"');
    expect(html).toContain('src="/api/media/visual/helicorder_abcd"');
    expect(html).not.toContain("example.invalid");
    expect(html).not.toContain("../outside");
  });

  it("mounts a status region for each image before a load or retry can fail", () => {
    const html = renderEvidence({
      visual: feed([{ id: "visual_abcd", title: "Kamera" }]),
      helicorder: feed([{ id: "helicorder_abcd" }]),
    });
    const figures = html.match(/<figure\b.*?<\/figure>/g) ?? [];
    expect(figures).toHaveLength(2);
    for (const figure of figures) {
      expect(figure).toMatch(/<p[^>]*role="status"/);
      expect(figure).not.toContain("Coba lagi");
    }
  });
});

describe("Posko What-If", () => {
  it("shows the required banner and all four scenario options before running", () => {
    const html = renderToStaticMarkup(createElement(WhatIfPanel));
    expect(html).toContain("MODE SIMULASI / LATIHAN POSKO - BUKAN DATA LIVE PVMBG");
    for (const scenario of ["bridge_cut", "vona_red_west", "quake_m65", "zone_entry_semeru"]) {
      expect(html).toContain(`value="${scenario}"`);
    }
    expect(html.match(/type="checkbox"/g)).toHaveLength(3);
  });

  it("labels distances by the model reference rather than claiming live-baseline changes", () => {
    const html = renderToStaticMarkup(createElement(WhatIfResults, {
      result: {
        scenario: "bridge_cut", cut_asset_ids: ["bridge_gladak_perak"], assets: [], zone_entry: null,
        human_impact: { affected_villages: ["Pronojiwo"], strictly_disconnected_villages: [],
          isolated_population_estimate: 900, max_detour_km: 140, villages: [] },
        min_logistics: { air_bersih_liter_per_hari: 13500, masker_abu_vulkanik: 900,
          estimasi_kapasitas_posko: 90, catatan: "Estimasi minimum" },
      },
    }));
    expect(html).toContain("Pronojiwo");
    expect(html).toContain("140 km");
    expect(html).toContain("acuan graf");
    expect(html).toContain("Bukan perbandingan dengan kondisi saat ini.");
  });
});
