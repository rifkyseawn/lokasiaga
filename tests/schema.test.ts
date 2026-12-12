import { getTableName } from "drizzle-orm";
import { expect, it } from "vitest";
import * as schema from "../src/db/schema";

it("menyediakan sembilan tabel fondasi dan limiter bersama Sprint 3", () => {
  expect(Object.values(schema).map(getTableName).sort()).toEqual([
    "api_tokens",
    "asset_hazard_profiles",
    "assets",
    "inspection_logs",
    "magma_releases",
    "rate_limits",
    "release_deltas",
    "road_signals",
    "users",
    "weather_context_cache",
  ]);
});
