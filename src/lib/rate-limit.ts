import { createHash, randomInt } from "node:crypto";
import { isIP } from "node:net";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { ApiError } from "./api-input";

const limits = { "road-signal": 5, login: 5, "zone-lookup": 10, "area-hydrate": 12 } as const;

export function requestIp(request: Request) {
  // Only the Vercel-assigned header is trusted. Direct Docker/Next has no trusted client-IP header.
  const ip = process.env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for")?.trim() : undefined;
  if (!ip || !isIP(ip)) return "shared-local";
  // Canonicalize IPv6 so equivalent spellings do not get separate counters.
  return isIP(ip) === 6 ? new URL(`http://[${ip}]/`).hostname : ip;
}

export async function enforceRateLimit(request: Request, scope: keyof typeof limits) {
  const key = createHash("sha256").update(`${scope}:${requestIp(request)}`).digest("hex");
  const recent = sql`ARRAY(SELECT hit FROM unnest(rate_limits.hits) AS t(hit)
    WHERE hit > statement_timestamp() - interval '60 seconds')`;
  const accepted = await db.execute(sql`
    INSERT INTO rate_limits (key, hits, updated_at) VALUES (${key}, ARRAY[statement_timestamp()], statement_timestamp())
    ON CONFLICT (key) DO UPDATE SET hits = array_append(${recent}, statement_timestamp()), updated_at = statement_timestamp()
    WHERE cardinality(${recent}) < ${limits[scope]}
    RETURNING key`);
  if (!accepted.length) throw new ApiError(429, "Terlalu banyak permintaan. Coba lagi dalam satu menit.", { "Retry-After": "60" });
  if (randomInt(100) === 0) {
    await db.execute(sql`DELETE FROM rate_limits WHERE key IN
      (SELECT key FROM rate_limits WHERE updated_at < statement_timestamp() - interval '1 day' LIMIT 500)
      AND updated_at < statement_timestamp() - interval '1 day'`).catch(() => {});
  }
}
