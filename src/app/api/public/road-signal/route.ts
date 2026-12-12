import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { assets, roadSignals } from "@/db/schema";
import { ApiError, assetId, empty, handle, json, query } from "@/lib/api-input";
import { magmaResponse } from "@/lib/magma-response";
import { cachedMeta } from "@/lib/operations";
import { enforceRateLimit } from "@/lib/rate-limit";

const input = z.strictObject({ asset_id: assetId, signal_type: z.literal("jalan_terputus") });

export async function POST(request: Request) {
  return handle(async () => {
    query(request, empty);
    await enforceRateLimit(request, "road-signal");
    const { asset_id, signal_type } = await json(request, input);
    const [row] = await db.select({ sector: assets.sector }).from(assets).where(eq(assets.assetId, asset_id)).limit(1);
    if (!row) throw new ApiError(404, "Aset tidak ditemukan.");
    if (row.sector !== "pu_bridge") throw new ApiError(400, "Sinyal jalan hanya untuk aset jalan/jembatan.");
    const [signal] = await db.insert(roadSignals).values({ assetId: asset_id, signalType: signal_type })
      .returning({ id: roadSignals.id, created_at: roadSignals.createdAt });
    return magmaResponse({ ...signal, asset_id, signal_type, verified: false }, { ...await cachedMeta(), status: 201 });
  });
}
