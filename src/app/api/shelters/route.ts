import { z } from "zod";
import { handle, query } from "@/lib/api-input";
import { magmaResponse } from "@/lib/magma-response";
import { findHotspotSupplyRoute } from "@/lib/national-routing";
import { cachedMeta, enrichSemeruSheltersWithSupply, operationalAssets, routingBlocks } from "@/lib/operations";
import { listNationalShelters } from "@/lib/shelter-store";
import type { ShelterItem } from "@/components/types";

const filters = z.strictObject({
  scope: z.enum(["corridor", "national", "all"]).default("all"),
  hotspot_id: z.string().max(80).regex(/^[a-z0-9_-]+$/i).optional(),
});

export async function GET(request: Request) {
  return handle(async () => {
    const filter = query(request, filters);
    const [rows, meta, nationalRaw] = await Promise.all([
      operationalAssets().catch(() => []),
      cachedMeta(),
      listNationalShelters(),
    ]);
    const blocked = routingBlocks(rows);
    const semeruShelters = await enrichSemeruSheltersWithSupply(blocked);

    const nationalFiltered = filter.hotspot_id
      ? nationalRaw.filter((s) => s.hotspot_id === filter.hotspot_id)
      : nationalRaw;

    // Enrich national shelters with deterministic logistics distribution routes from safe regional hubs
    const nationalEnriched: ShelterItem[] = nationalFiltered.map((s) => ({
      ...s,
      supply_route: findHotspotSupplyRoute(s, nationalRaw),
    }));

    return magmaResponse(
      {
        shelters: filter.scope === "national" ? nationalEnriched : semeruShelters,
        national_shelters: nationalEnriched,
        source: "Pendataan Posko LokaSiaga & OpenStreetMap (ODbL 1.0)",
      },
      meta,
    );
  });
}
