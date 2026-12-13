import { getTableName } from "drizzle-orm";
import { expect, it } from "vitest";
import * as schema from "../src/db/schema";

it("menyediakan tabel fondasi, limiter bersama Sprint 3, dan cache hidrasi dinamis", () => {
  expect(Object.values(schema).map(getTableName).sort()).toEqual([
    "api_tokens",
    "asset_hazard_profiles",
    "assets",
    "dynamic_hotspot_cache",
    "inspection_logs",
    "magma_releases",
    "rate_limits",
    "release_deltas",
    "road_signals",
    "users",
    "weather_context_cache",
  ]);
});
