import { empty, handle, query, simulationBanner } from "@/lib/api-input";
import { analyzeBridgeCut } from "@/lib/graph-engine";
import { magmaResponse } from "@/lib/magma-response";
import { impactOutput, latestEvidence, logisticsForImpact, operationsContext, priorityAssets, routingBlocks } from "@/lib/operations";

export async function GET(request: Request) {
  return handle(async () => {
    query(request, empty);
    const [{ official, context, weather, rows }, photo] = await Promise.all([operationsContext(), latestEvidence()]);
    const impact = analyzeBridgeCut(routingBlocks(rows));
    const { villages: _villageRoutes, ...summary } = impactOutput(impact);
    return magmaResponse({
      official_status: official.status, official_recommendation: official.recommendation, official_report: official.report,
      national_hazards: official.nationalHazards.summaryCards,
      deltas: official.deltas.slice(0, 3), priority_assets: priorityAssets(rows, context).filter((item) => item.priority === "P1").slice(0, 5),
      human_impact: summary, evidence_photo_url: photo, rektek: official.rektek,
      min_logistics: logisticsForImpact(impact, context), weather, simulation_banner: official.meta.simulation ? simulationBanner : null,
    }, official.meta);
  });
}
