import QRCode from "qrcode";
import { ComplianceFooter } from "./ComplianceFooter";
import { extractPoskoEvidence } from "./posko-evidence";
import type { ApiMeta, MinLogisticsEstimate, NationalHazardSummaryCard, PriorityAssetItem, WeatherContextData } from "./types";

const DEFAULT_LIVE_URL = "https://lokasiaga-tau.vercel.app/?mode=posko&hotspot=volcano_SMR";

function buildLocalQrSvgPath(value: string): { size: number; pathData: string } | null {
  try {
    const qr = QRCode.create(value, { errorCorrectionLevel: "M" });
    const size = qr.modules.size;
    const data = qr.modules.data;
    const commands: string[] = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (data[y * size + x]) {
          commands.push(`M${x} ${y}h1v1h-1z`);
        }
      }
    }
    return { size, pathData: commands.join("") };
  } catch {
    return null;
  }
}

export interface BriefResponse {
  meta: ApiMeta;
  data: {
    official_status: string | null;
    official_recommendation: string | null;
    national_hazards?: NationalHazardSummaryCard[];
    deltas: { id: number; summary: string }[];
    priority_assets: PriorityAssetItem[];
    human_impact: { affected_villages: string[]; isolated_population_estimate: number; max_detour_km: number };
    evidence_photo_url: string | null;
    rektek: unknown;
    min_logistics: MinLogisticsEstimate;
    weather: WeatherContextData | null;
    simulation_banner: string | null;
  };
}

const number = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });

export function PrintableBrief({ brief, shareUrl }: { brief: BriefResponse; shareUrl?: string }) {
  const { meta, data } = brief;
  const logistics = data.min_logistics;
  const checklist = extractPoskoEvidence({ rektek: { payload: data.rektek } }).rektek.items;
  const nationalCards = Array.isArray(data.national_hazards) ? data.national_hazards : [];
  const qrUrl = shareUrl && /^https?:\/\//i.test(shareUrl) ? shareUrl : DEFAULT_LIVE_URL;
  const qrSvg = buildLocalQrSvgPath(qrUrl);
  return (
    <article className="print-only brief" aria-label="Brief Posko LokaSiaga">
      <header className="brief-header">
        <div className="brief-header-copy">
          <h1>LokaSiaga</h1>
          <p>Brief Posko Nasional &amp; Koridor Semeru · 4 Bencana Geologi · Prioritas Inspeksi Operasional</p>
        </div>
        {qrSvg && (
          <div className="brief-qr" aria-label={`QR Code tautan live LokaSiaga: ${qrUrl}`}>
            <svg
              viewBox={`0 0 ${qrSvg.size} ${qrSvg.size}`}
              width="64"
              height="64"
              shapeRendering="crispEdges"
              role="img"
              aria-label={`QR Code LokaSiaga ${qrUrl}`}
            >
              <rect width={qrSvg.size} height={qrSvg.size} fill="#FFFFFF" />
              <path d={qrSvg.pathData} fill="#0F172A" />
            </svg>
            <span>Peta Live</span>
          </div>
        )}
      </header>
      {data.simulation_banner && <p className="brief-warning">{data.simulation_banner}</p>}
      {meta.is_stale && <p className="brief-warning">Data tersimpan · Bukan data real-time</p>}
      {nationalCards.length > 0 && (
        <section>
          <h2>Ringkasan 4 bencana geologi nasional (PVMBG)</h2>
          <div className="brief-hazards">
            {nationalCards.map((card) => (
              <div key={card.kind} className="brief-hazard-cell">
                <strong>{card.title}:</strong> {card.headline}
              </div>
            ))}
          </div>
        </section>
      )}
      <section>
        <h2>Status dan rekomendasi resmi PVMBG (Koridor Semeru)</h2>
        <p className="brief-verbatim">{data.official_status ?? "Status belum tersedia."}</p>
        <p className="brief-verbatim">{data.official_recommendation ?? "Rekomendasi belum tersedia."}</p>
      </section>
      <section>
        <h2>Perubahan rilis</h2>
        {data.deltas.length ? <ul>{data.deltas.slice(0, 3).map((delta) => <li key={delta.id}>{delta.summary}</li>)}</ul>
          : <p>Belum ada perubahan tercatat.</p>}
      </section>
      <section>
        <h2>Prioritas P1 dan dampak manusia</h2>
        <p>{data.human_impact.affected_villages.length} desa terdampak · {number.format(data.human_impact.isolated_population_estimate)} jiwa berpotensi terisolasi</p>
        {data.priority_assets.length ? <table>
          <thead><tr><th>Aset P1</th><th>Desa bergantung</th><th>Estimasi jiwa</th><th>Detur maks.</th></tr></thead>
          <tbody>{data.priority_assets.slice(0, 5).map((asset) => (
            <tr key={asset.asset_id}>
              <td>{asset.name}</td><td>{asset.dependent_villages.length}</td>
              <td>{number.format(asset.dependent_pop)}</td>
              <td>{asset.max_detour_km == null ? "—" : number.format(asset.max_detour_km) + " km"}</td>
            </tr>
          ))}</tbody>
        </table> : <p>Tidak ada aset P1.</p>}
      </section>
      <div className="brief-columns">
        <section>
          <h2>Checklist rekomendasi teknis</h2>
          {checklist.length ? <ul>{checklist.map((item) => <li key={item.key}>□ {item.label} · {item.context}</li>)}</ul>
            : <p>Rekomendasi teknis belum tersedia.</p>}
        </section>
        {data.evidence_photo_url && <figure>
          {/* The same-origin upload endpoint serves the existing evidence image. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={data.evidence_photo_url} alt="Foto bukti petugas terbaru" />
          <figcaption>Foto bukti petugas terbaru</figcaption>
        </figure>}
      </div>
      <section>
        <h2>Estimasi logistik awal</h2>
        <p>Air bersih {number.format(logistics.air_bersih_liter_per_hari)} L/hari · Masker VONA {number.format(logistics.masker_abu_vulkanik)} · Kapasitas posko {number.format(logistics.estimasi_kapasitas_posko)} jiwa</p>
        <p>{logistics.catatan}</p>
      </section>
      <ComplianceFooter compact releasedAt={meta.released_at} fetchedAt={meta.fetched_at} weatherFetchedAt={data.weather?.fetchedAt} />
    </article>
  );
}
