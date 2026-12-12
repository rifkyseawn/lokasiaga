import { sql } from "drizzle-orm";
import { db } from "@/db";
import { assets, inspectionLogs } from "@/db/schema";
import { ApiError, empty, handle, query } from "@/lib/api-input";
import { photoUuidSchema, readEvidencePhoto } from "@/lib/upload-security";

export const runtime = 'nodejs';

export async function GET(request: Request, { params }: { params: Promise<{ uuid: string }> }) {
  return handle(async () => {
    query(request, empty);
    const uuid = photoUuidSchema.parse((await params).uuid);
    const [ref] = await db.execute(sql`SELECT 1 WHERE EXISTS (SELECT 1 FROM ${assets} WHERE ${assets.evidencePhotoUuid} = ${uuid})
      OR EXISTS (SELECT 1 FROM ${inspectionLogs} WHERE ${inspectionLogs.evidencePhotoUuid} = ${uuid})`);
    if (!ref) throw new ApiError(404, "Foto bukti tidak ditemukan.");
    return readEvidencePhoto(uuid);
  });
}
