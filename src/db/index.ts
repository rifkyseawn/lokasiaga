import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const globalDb = globalThis as typeof globalThis & {
  lokasiagaSql?: ReturnType<typeof postgres>;
};

const sql =
  globalDb.lokasiagaSql ??
  postgres(process.env.DATABASE_URL ?? "", {
    // Supabase Transaction Pooler does not support prepared statements.
    prepare: false,
    // Reuse one connection per function instance; don't pipeline over Supavisor.
    ...(process.env.VERCEL === "1" ? { max: 1, max_pipeline: 1, idle_timeout: 15, connect_timeout: 8 } : {}),
  });

if (process.env.NODE_ENV === "development") {
  globalDb.lokasiagaSql = sql;
}

export const db = drizzle(sql, { schema });
