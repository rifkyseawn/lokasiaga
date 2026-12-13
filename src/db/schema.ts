import { pgTable, serial, text, real, integer, timestamp, uniqueIndex, index } from "drizzle-orm/pg-core";

export const apiTokens = pgTable("api_tokens", {
  id: integer("id").primaryKey(), // selalu 1
  token: text("token").notNull(),
  issuedAt: timestamp("issued_at", { withTimezone: true }),
  expiredAt: timestamp("expired_at", { withTimezone: true }),
});

export const magmaReleases = pgTable("magma_releases", {
  id: serial("id").primaryKey(),
  hazardType: text("hazard_type").notNull(),
  externalId: text("external_id").notNull(),
  volcanoCode: text("volcano_code"),
  title: text("title").notNull(),
  statusLevel: text("status_level"),
  releasedAt: text("released_at").notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).defaultNow().notNull(),
  rawJson: text("raw_json").notNull(),
}, (t) => [
  uniqueIndex("uq_magma_hazard_ext").on(t.hazardType, t.externalId),
  index("idx_magma_hazard_fetched").on(t.hazardType, t.fetchedAt),
]);

export const releaseDeltas = pgTable("release_deltas", {
  id: serial("id").primaryKey(),
  hazardType: text("hazard_type").notNull(),
  prevExternalId: text("prev_external_id"),
  currExternalId: text("curr_external_id").notNull(),
  summary: text("summary").notNull(),
  severity: text("severity").notNull(), // high, medium, info
  detectedAt: timestamp("detected_at", { withTimezone: true }).defaultNow().notNull(),
});

export const assets = pgTable("assets", {
  assetId: text("asset_id").primaryKey(),
  name: text("name").notNull(),
  sector: text("sector").notNull(), // pu_bridge, health_facility, pln_substation, rail_airport
  lat: real("lat").notNull(),
  lng: real("lng").notNull(),
  osmNodeId: text("osm_node_id"),
  betweennessScore: real("betweenness_score").default(0).notNull(),
  structuralVulnerability: text("structural_vulnerability").default("belum_diisi_pu").notNull(),
  dependentVillages: text("dependent_villages").default("[]").notNull(), // JSON array
  dependentPop: integer("dependent_pop").default(0).notNull(),
  inspectionStatus: text("inspection_status").default("perlu_inspeksi").notNull(), // perlu_inspeksi, aman, ditutup
  inspectionNote: text("inspection_note"),
  evidencePhotoUuid: text("evidence_photo_uuid"), // <uuid>.jpg
  statusUpdatedAt: timestamp("status_updated_at", { withTimezone: true }),
  statusUpdatedBy: text("status_updated_by"),
}, (t) => [index("idx_assets_sector").on(t.sector)]);

export const assetHazardProfiles = pgTable("asset_hazard_profiles", {
  assetId: text("asset_id").primaryKey().references(() => assets.assetId, { onDelete: "cascade" }),
  volcanoIndga: integer("volcano_indga").default(0).notNull(),
  hasLaharAdvisory: integer("has_lahar_advisory").default(0).notNull(),
  groundMovementRisk: text("ground_movement_risk").default("rendah").notNull(),
  earthquakeRisk: text("earthquake_risk").default("rendah").notNull(),
  tsunamiRisk: text("tsunami_risk").default("rendah").notNull(),
  cachedAt: timestamp("cached_at", { withTimezone: true }).defaultNow().notNull(),
});

export const weatherContextCache = pgTable("weather_context_cache", {
  locationKey: text("location_key").primaryKey(),
  lat: real("lat").notNull(),
  lng: real("lng").notNull(),
  rainMm1h: real("rain_mm_1h").default(0).notNull(),
  windSpeedKmh: real("wind_speed_kmh").default(0).notNull(),
  windDirDeg: real("wind_dir_deg").default(0).notNull(),
  pm25: real("pm25").default(0).notNull(),
  pm10: real("pm10").default(0).notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).defaultNow().notNull(),
});

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").default("operator").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const inspectionLogs = pgTable("inspection_logs", {
  id: serial("id").primaryKey(),
  assetId: text("asset_id").notNull().references(() => assets.assetId),
  oldStatus: text("old_status").notNull(),
  newStatus: text("new_status").notNull(),
  note: text("note"),
  evidencePhotoUuid: text("evidence_photo_uuid"),
  updatedBy: text("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const roadSignals = pgTable("road_signals", {
  id: serial("id").primaryKey(),
  assetId: text("asset_id").notNull().references(() => assets.assetId),
  signalType: text("signal_type").default("jalan_terputus").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  hits: timestamp("hits", { withTimezone: true }).array().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
}, (t) => [index("idx_rate_limits_updated").on(t.updatedAt)]);

export const dynamicHotspotCache = pgTable("dynamic_hotspot_cache", {
  gridKey: text("grid_key").primaryKey(),
  centerLat: real("center_lat").notNull(),
  centerLng: real("center_lng").notNull(),
  label: text("label").notNull(),
  facilitiesJson: text("facilities_json").default("[]").notNull(),
  sheltersJson: text("shelters_json").default("[]").notNull(),
  source: text("source").default("overpass_osm").notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [index("idx_dynamic_hotspot_expires").on(t.expiresAt)]);
