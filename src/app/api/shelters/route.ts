import { z } from "zod";
import { handle, query } from "@/lib/api-input";
import { magmaResponse } from "@/lib/magma-response";
import { cachedMeta, enrichSemeruSheltersWithSupply, operationalAssets, routingBlocks } from "@/lib/operations";
import { getNationalShelterCandidates } from "@/lib/shelter-store";

const filters = z.strictObject({
  scope: z.enum(["corridor", "national", "all"]).default("all"),
  hotspot_id: z.string().max(80).regex(/^[a-z0-9_-]+$/i).optional(),
});

export async function GET(request: Request) {
  return handle(async () => {
    const filter = query(request, filters);
    const [rows, meta] = await Promise.all([
      operationalAssets().catch(() => []),
      cachedMeta(),
    ]);
    const blocked = routingBlocks(rows);
    const semeruShelters = await enrichSemeruSheltersWithSupply(blocked);
    const nationalAll = getNationalShelterCandidates();
    const nationalFiltered = filter.hotspot_id
      ? nationalAll.filter((s) => s.hotspot_id === filter.hotspot_id)
      : nationalAll;

    return magmaResponse(
      {
        shelters: filter.scope === "national" ? nationalFiltered : semeruShelters,
        national_shelters: nationalFiltered,
        source: "Pendataan Posko LokaSiaga & OpenStreetMap (ODbL 1.0)",
      },
      meta,
    );
  });
}
