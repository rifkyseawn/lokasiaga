import { z } from "zod";
import { ApiError, assetId, empty, handle, json, query } from "@/lib/api-input";
import { requireOfficerWithCsrf } from "@/lib/auth";
import { magmaResponse } from "@/lib/magma-response";
import { findHotspotSupplyRoute } from "@/lib/national-routing";
import { cachedMeta, enrichSemeruSheltersWithSupply, operationalAssets, routingBlocks } from "@/lib/operations";
import { listNationalShelters, updateShelterState } from "@/lib/shelter-store";

export const runtime = "nodejs";

const updateSchema = z.strictObject({
  capacity: z.number().int().min(0).max(200_000).optional(),
  current_evacuees: z.number().int().min(0).max(100_000),
  vulnerable_count: z.number().int().min(0).max(50_000).default(0),
  status: z.enum(["OPEN", "NEAR_FULL", "FULL"]),
  urgent_needs: z.array(z.string().trim().min(1).max(60)).max(20),
  officer_note: z.string().trim().max(300).nullable().optional(),
});

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const officer = await requireOfficerWithCsrf(request);
    query(request, empty);
    const id = assetId.parse((await params).id);
    const body = await json(request, updateSchema);

    const updated = await updateShelterState(id, {
      capacity: body.capacity,
      current_evacuees: body.current_evacuees,
      vulnerable_count: body.vulnerable_count,
      status: body.status,
      urgent_needs: body.urgent_needs,
      officer_note: body.officer_note ?? null,
      updated_by: officer.username,
    });
    if (!updated) throw new ApiError(404, "Titik pengungsian tidak ditemukan.");

    const [rows, meta] = await Promise.all([operationalAssets().catch(() => []), cachedMeta()]);

    if (updated.scope === "national") {
      const allNational = await listNationalShelters();
      const enriched = {
        ...updated,
        supply_route: findHotspotSupplyRoute(updated, allNational),
      };
      return magmaResponse({ shelter: enriched }, meta);
    }

    const [enriched] = await enrichSemeruSheltersWithSupply(routingBlocks(rows), [updated]);
    return magmaResponse({ shelter: enriched }, meta);
  });
}
