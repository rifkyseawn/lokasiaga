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
  });

if (process.env.NODE_ENV === "development") {
  globalDb.lokasiagaSql = sql;
}

export const db = drizzle(sql, { schema });
