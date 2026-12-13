import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const globalDb = globalThis as typeof globalThis & {
  lokasiagaSql?: ReturnType<typeof postgres>;
};

const dbUrl = process.env.DATABASE_URL ?? "";
const isSupavisorPooler = dbUrl.includes("pooler.supabase.com") || dbUrl.includes(":6543");

const sql =
  globalDb.lokasiagaSql ??
  postgres(dbUrl, {
    // Supabase Transaction Pooler (Supavisor) does not support prepared statements or query pipelining.
    prepare: false,
    ...(process.env.VERCEL === "1"
      ? { max: 1, max_pipeline: 1, idle_timeout: 15, connect_timeout: 8 }
      : isSupavisorPooler
        ? { max: 5, max_pipeline: 1, idle_timeout: 20, connect_timeout: 8 }
        : {}),
  });

if (process.env.NODE_ENV === "development") {
  globalDb.lokasiagaSql = sql;
}

export const db = drizzle(sql, { schema });
