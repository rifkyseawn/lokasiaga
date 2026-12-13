import { z } from "zod";
import { handle, query, sector } from "@/lib/api-input";
import { magmaResponse } from "@/lib/magma-response";
import { operationsContext, priorityAssets } from "@/lib/operations";

const filters = z.strictObject({
  sector: z.union([z.literal("all"), sector]).default("all"),
  hazard: z.enum(["all", "volcano", "quake", "tsunami", "landslide", "vona"]).default("all"),
});

export async function GET(request: Request) {
  return handle(async () => {
    const filter = query(request, filters);
    const { official, context, weather, rows } = await operationsContext();
    const ranked = priorityAssets(rows, context).filter((item) => {
      if (filter.sector !== "all" && filter.sector !== item.sector) return false;
      const p = item.score_breakdown.profile_detail;
      const e = item.score_breakdown.exposure_detail;
      return filter.hazard === "all" || {
        volcano: p.volcano_indga > 0 || p.lahar_advisory > 0 || (context.volcanoStatusLevel > 0 && e.volcano_activity_proximity >= 4),
        quake: p.earthquake_zone > 0 || e.earthquake_tsunami_release > 0,
        tsunami: p.tsunami_zone > 0,
        landslide: p.ground_movement > 0,
        vona: e.vona_ash_exposure > 0,
      }[filter.hazard];
    });
    return magmaResponse({ assets: ranked, weather }, official.meta);
  });
}
