import type {
  NationalHazardFilter,
  NationalHazardSummaryCard,
  NationalHazardsSnapshot,
  NationalLocationProfile,
} from "@/lib/national-hazards";

export type {
  NationalHazardFilter,
  NationalHazardSummaryCard,
  NationalHazardsSnapshot,
  NationalLocationProfile,
};

export type AppMode = "posko" | "public";
export type MapScope = "corridor" | "national";

export interface UserGpsPosition {
  lat: number;
  lng: number;
  headingDeg?: number | null;
  label?: string;
  inHazardZone?: boolean;
}
export type SectorFilter =
  | "all"
  | "pu_bridge"
  | "health_facility"
  | "pln_substation"
  | "rail_airport"
  | "evacuation_point";
export type AssetSector = Exclude<SectorFilter, "all">;
export type AnalysisMode = "full_graph" | "hazard_radius";
export type PriorityTier = "P1" | "P2" | "P3";
export type InspectionStatus = "perlu_inspeksi" | "aman" | "ditutup";

export interface ApiMeta {
  source: string;
  weather_source: string;
  released_at: string | null;
  fetched_at: string | null;
  is_stale: boolean;
  is_simulation: boolean;
  disclaimer: string;
}

export interface ScoreBreakdown {
  profile_my_location_max30: number;
  profile_detail: {
    volcano_indga: number;
    lahar_advisory: number;
    ground_movement: number;
    earthquake_zone: number;
    tsunami_zone: number;
  };
  exposure_magma_weather_max35: number;
  exposure_detail: {
    volcano_activity_proximity: number;
    vona_ash_exposure: number;
    earthquake_tsunami_release: number;
    weather_context_open_meteo: number;
  };
  criticality_network_max35: number;
  criticality_detail: {
    betweenness_networkx: number;
    dependent_population: number;
    citizen_road_signals: number;
    disruption_status_bonus: number;
  };
}

export interface MinLogisticsEstimate {
  air_bersih_liter_per_hari: number;
  masker_abu_vulkanik: number;
  estimasi_kapasitas_posko: number;
  catatan: string;
}

export interface FieldPhotoItem {
  uuid: string;
  url: string;
  created_at: string | null;
  status: InspectionStatus;
  note: string | null;
  updated_by: string | null;
}

export interface PriorityAssetItem {
  asset_id: string;
  name: string;
  sector: AssetSector;
  lat: number;
  lng: number;
  inspection_status: InspectionStatus;
  priority: PriorityTier;
  priority_label: string;
  total_score: number;
  score_breakdown: ScoreBreakdown;
  hazard_profile_available: boolean;
  structural_vulnerability: string;
  dependent_villages: string[];
  dependent_pop: number;
  max_detour_km: number | null;
  disconnected_villages: string[];
  min_logistics: MinLogisticsEstimate;
  road_signals_count: number;
  evidence_photo_url: string | null;
  /** Kumpulan foto bukti lapangan dari petugas (read-only publik via /api/uploads/[uuid]) */
  field_photos?: FieldPhotoItem[];
  /** "full_graph" (Koridor Semeru Dijkstra + isolasi desa) atau "hazard_radius" (hotspot MAGMA nasional via OSM ODbL 1.0) */
  analysis_mode?: AnalysisMode;
  facility_type?: string | null;
  hotspot_id?: string | null;
  hotspot_name?: string | null;
  hotspot_hazard_type?: "volcano" | "quake" | "tsunami" | "landslide" | null;
  hotspot_status_text?: string | null;
  distance_to_hazard_km?: number | null;
  official_recommendation?: string | null;
  osm_source?: string | null;
}

export interface NationalHotspotSummary {
  id: string;
  code: string | null;
  name: string;
  hazard_type: "volcano" | "quake" | "tsunami" | "landslide";
  severity_level: number;
  status_text: string;
  lat: number;
  lng: number;
  facility_count: number;
  p1_count: number;
  p2_count: number;
  p3_count: number;
  official_recommendation: string | null;
}

export interface WeatherContextData {
  locationKey?: string;
  rainMm1h: number;
  windSpeedKmh: number;
  windDirDeg: number;
  pm25: number;
  pm10: number;
  fetchedAt?: string;
  source?: string;
  is_stale?: boolean;
}

export interface BmkgNowcastData {
  status: "aktif" | "tidak_ada_peringatan";
  has_active_alert: boolean;
  region: string;
  corridor_affected: boolean;
  title: string;
  event: string | null;
  severity: string | null;
  description: string;
  affected_areas: string[];
  corridor_areas: string[];
  published_at: string | null;
  effective_at: string | null;
  expires_at: string | null;
  fetched_at: string;
  cache_ttl_seconds: number;
  is_stale: boolean;
  is_fallback: boolean;
  source: string;
  source_label: string;
  disclaimer: string;
}

export interface RouteGeoJsonFeature {
  type: "Feature";
  properties: {
    startNode: string;
    targetNode: string | null;
    targetName: string | null;
    distanceKm: number;
    reachable: boolean;
    avoidedAssets: string[];
  };
  geometry: {
    type: "LineString";
    coordinates: [number, number][];
  };
}

export interface TurnByTurnStep {
  instruction: string;
  road_name: string | null;
  distance_m: number;
  duration_s: number;
  maneuver_type: string;
  maneuver_modifier: string | null;
}

export interface RoutePayload {
  reachable: boolean;
  distance_km: number | null;
  duration_min?: number | null;
  geojson: RouteGeoJsonFeature | null;
  origin_node: string;
  target_node: string | null;
  target_name: string | null;
  path_names: string[];
  avoided_asset_ids: string[];
  steps?: TurnByTurnStep[];
  routing_mode?: "full_graph" | "local_hotspot" | "osrm_live" | "haversine_offline_fallback";
  notice: string;
}

export interface ZoneCheckMatchedZone {
  id: string;
  name: string;
  hazardType: string;
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  indga: number;
  severity: string;
  nearestSafeNode: string;
  distanceKm: number;
  description?: string;
}

export interface ZoneCheckData {
  in_hazard_zone: boolean;
  coverage: string;
  matched_zones: ZoneCheckMatchedZone[];
  zone_source: string;
  zone_method: string;
  official_warning: string | null;
  escape_route: RoutePayload | null;
  matched_hotspot_id?: string | null;
  national_profile?: NationalLocationProfile | null;
  notice: string;
  simulation_banner: string | null;
}

export type ShelterStatus = "OPEN" | "NEAR_FULL" | "FULL";

export interface ShelterSupplyRoutePayload {
  hub_node_id: string;
  hub_name: string;
  corridor_status: "terbuka" | "pengalihan" | "terputus";
  detour_delta_km: number | null;
  route: RoutePayload | null;
}

export interface ShelterItem {
  id: string;
  name: string;
  district: string;
  lat: number;
  lng: number;
  graph_node_id: string | null;
  capacity: number;
  current_evacuees: number;
  vulnerable_count: number;
  status: ShelterStatus;
  linked_villages: string[];
  dependent_bridges: string[];
  urgent_needs: string[];
  officer_note: string | null;
  supply_hub_preference: string | null;
  scope: "corridor" | "national";
  hotspot_id?: string | null;
  hotspot_name?: string | null;
  updated_by?: string | null;
  updated_at?: string | null;
  supply_route?: ShelterSupplyRoutePayload | null;
  /** True untuk kandidat titik kumpul aman yang di-hydrate otomatis dari Overpass OSM & siap diaktivasi petugas */
  is_dynamic_candidate?: boolean;
}

export interface BridgeImpactPayload {
  asset_id: string;
  affected_villages: string[];
  affected_shelters: Array<{
    id: string;
    name: string;
    current_evacuees: number;
    capacity: number;
    status: ShelterStatus;
  }>;
  total_affected_evacuees: number;
  max_detour_km: number | null;
  alternate_route: RoutePayload | null;
}

export interface VillageRouteData {
  village: {
    id: string;
    nodeId: string;
    name: string;
    district: string;
    lat: number;
    lng: number;
    population: number;
    primaryCorridorAssetId: string;
    baselineLumajangKm: number;
  };
  corridor_disrupted: boolean;
  detour_delta_km: number | null;
  primary_route: RoutePayload | null;
  alternate_evacuation_route: RoutePayload | null;
  shelter_route?: RoutePayload | null;
  target_shelter?: ShelterItem | null;
  avoided_on_request: string | null;
  avoided_on_request_ids?: string[];
  notice: string;
}

export interface OfficialSemeruSummary {
  volcanoName: string;
  statusText: string | null;
  releasedAt: string | null;
  recommendation: string | null;
  vonaCode: string | null;
  vonaDescription: string | null;
  venSummary: string | null;
  deltaCount: number;
}
