import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { assetHazardProfiles, assets, inspectionLogs } from "@/db/schema";
import { ApiError, assetId, empty, handle, multipart, query, status } from "@/lib/api-input";
import { inspectionLock, requireOfficerWithCsrf } from "@/lib/auth";
import { analyzeBridgeCut } from "@/lib/graph-engine";
import { magmaResponse } from "@/lib/magma-response";
import { cachedMeta, impactOutput, routingBlocks } from "@/lib/operations";
import { deleteEvidencePhoto, evidencePhotoUrl, MAX_PHOTO_BYTES, validateAndSaveEvidencePhoto } from "@/lib/upload-security";

export const runtime = 'nodejs';

const input = z.strictObject({ status, note: z.string().max(300).optional(), photo: z.file().optional() });

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const officer = await requireOfficerWithCsrf(request);
    query(request, empty);
    const id = assetId.parse((await params).id);
    const { status: inspectionStatus, note, photo } = await multipart(request, input, MAX_PHOTO_BYTES + 16_384);
    let uuid: string | undefined;
    const { updated, blocked } = await db.transaction(async (tx) => {
      await tx.execute(inspectionLock);
      const [old] = await tx.select().from(assets).where(eq(assets.assetId, id)).for("update");
      if (!old) throw new ApiError(404, "Aset tidak ditemukan.");
      const updatedAt = new Date();
      if (photo) uuid = await validateAndSaveEvidencePhoto(photo);
      const [updated] = await tx.update(assets).set({
        inspectionStatus, inspectionNote: note ?? null, evidencePhotoUuid: uuid ?? old.evidencePhotoUuid,
        statusUpdatedAt: updatedAt, statusUpdatedBy: officer.username,
      }).where(eq(assets.assetId, id)).returning();
      await tx.insert(inspectionLogs).values({
        assetId: id, oldStatus: old.inspectionStatus, newStatus: inspectionStatus, note: note ?? null,
        evidencePhotoUuid: uuid ?? null, updatedAt, updatedBy: officer.username,
      });
      const routingRows = await tx.select({ assetId: assets.assetId, inspectionStatus: assets.inspectionStatus,
        profile: { volcanoIndga: assetHazardProfiles.volcanoIndga, hasLaharAdvisory: assetHazardProfiles.hasLaharAdvisory },
      }).from(assets).leftJoin(assetHazardProfiles, eq(assets.assetId, assetHazardProfiles.assetId));
      const blocked = routingBlocks(routingRows.map(({ profile, ...row }) => ({
        ...row, hazardProfile: profile ?? { volcanoIndga: 0, hasLaharAdvisory: 0 },
      })));
      return { updated, blocked };
    }).catch(async (error: unknown) => {
      if (uuid) await deleteEvidencePhoto(uuid).catch(() => {});
      throw error;
    });
    const impact = impactOutput(analyzeBridgeCut(blocked));
    return magmaResponse({
      asset: { asset_id: updated.assetId, name: updated.name, sector: updated.sector, inspection_status: updated.inspectionStatus,
        inspection_note: updated.inspectionNote, status_updated_at: updated.statusUpdatedAt,
        evidence_photo_url: evidencePhotoUrl(updated.evidencePhotoUuid) },
      affected_routes: impact.villages.filter((v) => JSON.parse(updated.dependentVillages).includes(v.name)),
      human_impact: impact,
    }, await cachedMeta());
  });
}
