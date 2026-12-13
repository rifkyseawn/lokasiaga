import { z } from "zod";
import { handle, query, sector } from "@/lib/api-input";
import { magmaResponse } from "@/lib/magma-response";
import { OSM_SOURCE_LABEL, scoreNationalHotspotFacilities } from "@/lib/national-facilities";
import { operationsContext, priorityAssets } from "@/lib/operations";
import type { PriorityAssetItem } from "@/components/types";

const filters = z.strictObject({
  sector: z.union([z.literal("all"), sector, z.literal("evacuation_point")]).default("all"),
  hazard: z.enum(["all", "volcano", "quake", "tsunami", "landslide", "vona"]).default("all"),
  scope: z.enum(["corridor", "national", "all"]).default("corridor"),
  hotspot_id: z.string().max(80).regex(/^[a-z0-9_-]+$/i).optional(),
});

function matchesAssetFilter(
  item: Pick<PriorityAssetItem, "sector" | "score_breakdown" | "hotspot_hazard_type">,
  filter: z.infer<typeof filters>,
  volcanoLevel: number,
): boolean {
  if (filter.sector !== "all" && filter.sector !== item.sector) return false;
  if (filter.hazard === "all") return true;
  if (item.hotspot_hazard_type) {
    if (filter.hazard === "vona") return item.score_breakdown.exposure_detail.vona_ash_exposure > 0;
    return item.hotspot_hazard_type === filter.hazard;
  }
  const p = item.score_breakdown.profile_detail;
  const e = item.score_breakdown.exposure_detail;
  return {
    volcano: p.volcano_indga > 0 || p.lahar_advisory > 0 || (volcanoLevel > 0 && e.volcano_activity_proximity >= 4),
    quake: p.earthquake_zone > 0 || e.earthquake_tsunami_release > 0,
    tsunami: p.tsunami_zone > 0,
    landslide: p.ground_movement > 0,
    vona: e.vona_ash_exposure > 0,
  }[filter.hazard];
}

export async function GET(request: Request) {
  return handle(async () => {
    const filter = query(request, filters);
    const { official, context, weather, rows } = await operationsContext();

    const semeruRanked = priorityAssets(rows, context).filter((item) =>
      matchesAssetFilter(item, filter, context.volcanoStatusLevel),
    );

    const nationalBundle = scoreNationalHotspotFacilities(official.nationalHazards);
    const nationalRanked = nationalBundle.assets.filter((item) => {
      if (filter.hotspot_id && item.hotspot_id !== filter.hotspot_id) return false;
      return matchesAssetFilter(item, filter, context.volcanoStatusLevel);
    });

    const primaryAssets =
      filter.scope === "national"
        ? nationalRanked
        : filter.scope === "all"
          ? [...semeruRanked, ...nationalRanked].sort((a, b) => b.total_score - a.total_score)
          : semeruRanked;

    return magmaResponse(
      {
        assets: primaryAssets,
        national_hotspot_assets: nationalRanked,
        national_hotspots: nationalBundle.hotspots,
        osm_source: nationalBundle.source || OSM_SOURCE_LABEL,
        weather,
      },
      official.meta,
    );
  });
}
