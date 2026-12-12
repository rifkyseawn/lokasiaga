import { z } from "zod";
import { empty, handle, json, query } from "@/lib/api-input";
import { requireSameOrigin, setOfficerSession, verifyOfficer } from "@/lib/auth";
import { magmaResponse } from "@/lib/magma-response";
import { enforceRateLimit } from "@/lib/rate-limit";

const input = z.strictObject({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(72).refine((value) => Buffer.byteLength(value) <= 72),
});

export async function POST(request: Request) {
  return handle(async () => {
    query(request, empty);
    requireSameOrigin(request);
    await enforceRateLimit(request, "login");
    const { username, password } = await json(request, input);
    const officer = await verifyOfficer(username, password);
    return magmaResponse({ user: officer, csrf_token: await setOfficerSession(officer) });
  });
}
