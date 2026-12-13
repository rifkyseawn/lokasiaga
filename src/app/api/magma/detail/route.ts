import { z } from "zod";
import { handle, query } from "@/lib/api-input";
import {
  fetchMagmaCapDetail,
  fetchMagmaHelicorderDetail,
  fetchMagmaVisualDetail,
} from "@/lib/magma-extended";
import { magmaResponse } from "@/lib/magma-response";

const detailQuerySchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("visual"),
    id: z.string().min(1).max(80).regex(/^[A-Za-z0-9:._-]+$/),
  }),
  z.strictObject({
    kind: z.literal("helicorder"),
    id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_.-]+$/),
  }),
  z.strictObject({
    kind: z.literal("cap_vona_latest"),
    id: z.string().min(4).max(12).regex(/^\d+$/),
  }),
  z.strictObject({
    kind: z.literal("cap_vona"),
    id: z.string().min(4).max(40).regex(/^[A-Za-z0-9._-]+$/),
  }),
  z.strictObject({
    kind: z.literal("cap_ven"),
    id: z.string().min(4).max(64).regex(/^[A-Za-z0-9-]+$/),
  }),
]);

export async function GET(request: Request) {
  return handle(async () => {
    const params = query(request, detailQuerySchema);

    if (params.kind === "visual") {
      const detail = await fetchMagmaVisualDetail(params.id);
      return magmaResponse(detail, { fetchedAt: new Date(detail.fetched_at) });
    }

    if (params.kind === "helicorder") {
      const detail = await fetchMagmaHelicorderDetail(params.id);
      return magmaResponse(detail, { fetchedAt: new Date(detail.fetched_at) });
    }

    const capKind =
      params.kind === "cap_vona_latest"
        ? "vona_latest"
        : params.kind === "cap_vona"
          ? "vona_notice"
          : "ven_uuid";
    const capDetail = await fetchMagmaCapDetail(capKind, params.id);
    return magmaResponse(capDetail, {
      fetchedAt: new Date(capDetail.fetched_at),
      releasedAt: capDetail.sent ?? undefined,
    });
  });
}
