#!/usr/bin/env python3
"""Pre-build NetworkX + MAGMA my-location data generator for LokaSiaga.

Produces:
  - data/semeru_assets.json
  - data/semeru_graph.json
  - data/hazard_zones_semeru.json

Compliance (AGENTS.md A.4):
  - Calls GET https://vsi.esdm.go.id/data/api/public/geohazard/my-location?lat=...&lng=...
    ONLY at build time with time.sleep(3.2) between requests.
  - Falls back to deterministic geological hazard profiles when offline or if the
    upstream endpoint fails.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
import networkx as nx

MAGMA_BASE_URL = os.environ.get("MAGMA_BASE_URL", "https://vsi.esdm.go.id/data").rstrip("/")
MY_LOCATION_PATH = "/api/public/geohazard/my-location"
REQUEST_INTERVAL_SECONDS = 3.2
ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"

PRIMARY_HUB_NODE = "asset_rsud_haryoto_lumajang"
DETOUR_ISOLATION_DELTA_KM = 35.0
DETOUR_ISOLATION_RATIO = 1.8

# ---------------------------------------------------------------------------
# 1. Real-world corridor villages (BPS Kabupaten Lumajang / WorldPop 100m est.)
# ---------------------------------------------------------------------------
VILLAGES: list[dict[str, Any]] = [
    {
        "id": "village_pronojiwo",
        "node_id": "village_pronojiwo",
        "name": "Pronojiwo",
        "district": "Kec. Pronojiwo, Kab. Lumajang",
        "lat": -8.211660,
        "lng": 112.942049,
        "population": 9450,
        "population_source": "BPS Kab. Lumajang & WorldPop 2020-2025",
        "primary_corridor_asset_id": "bridge_gladak_perak",
    },
    {
        "id": "village_supiturang",
        "node_id": "village_supiturang",
        "name": "Supiturang",
        "district": "Kec. Pronojiwo, Kab. Lumajang",
        "lat": -8.182111,
        "lng": 112.995134,
        "population": 6820,
        "population_source": "BPS Kab. Lumajang & WorldPop 2020-2025",
        "primary_corridor_asset_id": "bridge_gladak_perak",
    },
    {
        "id": "village_oro_oro_ombo",
        "node_id": "village_oro_oro_ombo",
        "name": "Oro-Oro Ombo",
        "district": "Kec. Pronojiwo, Kab. Lumajang",
        "lat": -8.198500,
        "lng": 112.956000,
        "population": 5680,
        "population_source": "BPS Kab. Lumajang & WorldPop 2020-2025",
        "primary_corridor_asset_id": "bridge_gladak_perak",
    },
    {
        "id": "village_tempursari",
        "node_id": "village_tempursari",
        "name": "Tempursari",
        "district": "Kec. Tempursari, Kab. Lumajang",
        "lat": -8.291001,
        "lng": 112.972762,
        "population": 6340,
        "population_source": "BPS Kab. Lumajang & WorldPop 2020-2025",
        "primary_corridor_asset_id": "bridge_gladak_perak",
    },
    {
        "id": "village_sumberwuluh",
        "node_id": "village_sumberwuluh",
        "name": "Sumberwuluh",
        "district": "Kec. Candipuro, Kab. Lumajang",
        "lat": -8.184421,
        "lng": 113.044860,
        "population": 8950,
        "population_source": "BPS Kab. Lumajang & WorldPop 2020-2025",
        "primary_corridor_asset_id": "bridge_besuk_lanang",
    },
    {
        "id": "village_jugosari",
        "node_id": "village_jugosari",
        "name": "Jugosari",
        "district": "Kec. Candipuro, Kab. Lumajang",
        "lat": -8.221800,
        "lng": 113.058900,
        "population": 4910,
        "population_source": "BPS Kab. Lumajang & WorldPop 2020-2025",
        "primary_corridor_asset_id": "bridge_regoyo",
    },
    {
        "id": "village_penanggal",
        "node_id": "village_penanggal",
        "name": "Penanggal",
        "district": "Kec. Candipuro, Kab. Lumajang",
        "lat": -8.168000,
        "lng": 113.052000,
        "population": 7420,
        "population_source": "BPS Kab. Lumajang & WorldPop 2020-2025",
        "primary_corridor_asset_id": "bridge_mujur",
    },
    {
        "id": "village_candipuro",
        "node_id": "village_candipuro",
        "name": "Candipuro",
        "district": "Kec. Candipuro, Kab. Lumajang",
        "lat": -8.188413,
        "lng": 113.075330,
        "population": 10180,
        "population_source": "BPS Kab. Lumajang & WorldPop 2020-2025",
        "primary_corridor_asset_id": "bridge_mujur",
    },
    {
        "id": "village_pasirian",
        "node_id": "village_pasirian",
        "name": "Pasirian",
        "district": "Kec. Pasirian, Kab. Lumajang",
        "lat": -8.220451,
        "lng": 113.116930,
        "population": 14650,
        "population_source": "BPS Kab. Lumajang & WorldPop 2020-2025",
        "primary_corridor_asset_id": "bridge_kaliasem_lumajang",
    },
    {
        "id": "village_pasrujambe",
        "node_id": "village_pasrujambe",
        "name": "Pasrujambe",
        "district": "Kec. Pasrujambe, Kab. Lumajang",
        "lat": -8.129582,
        "lng": 113.096166,
        "population": 7850,
        "population_source": "BPS Kab. Lumajang & WorldPop 2020-2025",
        "primary_corridor_asset_id": "bridge_besuk_sat",
    },
]

# ---------------------------------------------------------------------------
# 2. 40 real vital assets across 4 sectors (verified on OpenStreetMap v0.6)
# ---------------------------------------------------------------------------
VITAL_ASSETS: list[dict[str, Any]] = [
    # --- Sector 1: pu_bridge (14 arterial bridges & key national road links) ---
    {
        "asset_id": "bridge_gladak_perak",
        "name": "Jembatan Gladak Perak (Besuk Kobo'an / Piket Nol)",
        "sector": "pu_bridge",
        "district": "Sumberwuluh, Candipuro, Lumajang",
        "lat": -8.181508,
        "lng": 113.019303,
        "osm_node_id": "osm_way_1466479774",
        "fallback_profile": {"volcano_indga": 2, "has_lahar_advisory": 1, "ground_movement_risk": "tinggi", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "bridge_besuk_kobokan",
        "name": "Perlintasan & Jembatan Curah Kobokan (Jalur Lahar)",
        "sector": "pu_bridge",
        "district": "Supiturang - Sumberwuluh, Lumajang",
        "lat": -8.177735,
        "lng": 112.999168,
        "osm_node_id": "osm_way_1387004576",
        "fallback_profile": {"volcano_indga": 3, "has_lahar_advisory": 1, "ground_movement_risk": "tinggi", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "road_piket_nol",
        "name": "Ruas Jalan Nasional Piket Nol KM 57-59",
        "sector": "pu_bridge",
        "district": "Sumberwuluh - Pronojiwo, Lumajang",
        "lat": -8.191604,
        "lng": 113.010372,
        "osm_node_id": "osm_way_196105240",
        "fallback_profile": {"volcano_indga": 2, "has_lahar_advisory": 1, "ground_movement_risk": "tinggi", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "bridge_besuk_lanang",
        "name": "Jembatan Besuk Lanang (Sumberwuluh - Candipuro)",
        "sector": "pu_bridge",
        "district": "Candipuro, Lumajang",
        "lat": -8.189262,
        "lng": 113.066997,
        "osm_node_id": "osm_way_727970017",
        "fallback_profile": {"volcano_indga": 2, "has_lahar_advisory": 1, "ground_movement_risk": "menengah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "bridge_mujur",
        "name": "Jembatan Mujur (Kali Mujur, Candipuro - Pasirian)",
        "sector": "pu_bridge",
        "district": "Candipuro - Pasirian, Lumajang",
        "lat": -8.204981,
        "lng": 113.102601,
        "osm_node_id": "osm_way_727945534",
        "fallback_profile": {"volcano_indga": 1, "has_lahar_advisory": 1, "ground_movement_risk": "rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "bridge_regoyo",
        "name": "Jembatan Kali Regoyo (Sumberwuluh - Jugosari)",
        "sector": "pu_bridge",
        "district": "Candipuro, Lumajang",
        "lat": -8.221561,
        "lng": 113.046040,
        "osm_node_id": "osm_way_655577874",
        "fallback_profile": {"volcano_indga": 2, "has_lahar_advisory": 1, "ground_movement_risk": "menengah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "bridge_besuk_sat",
        "name": "Jembatan Besuk Sat (Pasrujambe - Penanggal)",
        "sector": "pu_bridge",
        "district": "Pasrujambe, Lumajang",
        "lat": -8.156852,
        "lng": 113.043882,
        "osm_node_id": "osm_way_1011699322",
        "fallback_profile": {"volcano_indga": 1, "has_lahar_advisory": 1, "ground_movement_risk": "menengah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "bridge_tempursari",
        "name": "Jembatan Kali Glidik II (Perbatasan Lumajang - Malang)",
        "sector": "pu_bridge",
        "district": "Pronojiwo - Ampelgading",
        "lat": -8.229087,
        "lng": 112.905608,
        "osm_node_id": "osm_way_740108603",
        "fallback_profile": {"volcano_indga": 1, "has_lahar_advisory": 1, "ground_movement_risk": "tinggi", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "bridge_ampelgading",
        "name": "Jembatan Ampelgading (Ruas Nasional Malang Selatan)",
        "sector": "pu_bridge",
        "district": "Ampelgading, Malang",
        "lat": -8.238580,
        "lng": 112.860200,
        "osm_node_id": "osm_way_738106679",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "menengah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "bridge_dampit",
        "name": "Jembatan Pamotan / Ruas Nasional Dampit - Turen",
        "sector": "pu_bridge",
        "district": "Dampit, Malang",
        "lat": -8.207037,
        "lng": 112.740990,
        "osm_node_id": "osm_way_684500512",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "corridor_north_probolinggo",
        "name": "Ruas Arteri Utara Ranuyoso - Leces (Probolinggo)",
        "sector": "pu_bridge",
        "district": "Ranuyoso - Leces, Probolinggo",
        "lat": -7.971617,
        "lng": 113.252447,
        "osm_node_id": "osm_way_1264722536",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "corridor_north_pasuruan",
        "name": "Simpul Arteri Utara Pasuruan - Purwosari (Bypass Malang)",
        "sector": "pu_bridge",
        "district": "Pasuruan - Purwosari",
        "lat": -7.752356,
        "lng": 112.759119,
        "osm_node_id": "osm_way_703286585",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "bridge_kaliasem_lumajang",
        "name": "Jembatan Kali Asem (Arteri Tempeh - Kota Lumajang)",
        "sector": "pu_bridge",
        "district": "Tempeh - Lumajang",
        "lat": -8.158103,
        "lng": 113.195730,
        "osm_node_id": "osm_way_704423941",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "sangat_rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "bridge_gondoruso",
        "name": "Jembatan Gondoruso (Akses Pesisir Pasirian - Bago)",
        "sector": "pu_bridge",
        "district": "Pasirian, Lumajang",
        "lat": -8.253455,
        "lng": 113.068874,
        "osm_node_id": "osm_way_728925058",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },

    # --- Sector 2: health_facility (11 hospitals & Puskesmas) ---
    {
        "asset_id": "rsud_haryoto_lumajang",
        "name": "RSUD dr. Haryoto Lumajang",
        "sector": "health_facility",
        "district": "Kota Lumajang",
        "lat": -8.121899,
        "lng": 113.226978,
        "osm_node_id": "osm_way_194581545",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "sangat_rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "rs_bhayangkara_lumajang",
        "name": "RS Bhayangkara Lumajang",
        "sector": "health_facility",
        "district": "Kota Lumajang",
        "lat": -8.133402,
        "lng": 113.221838,
        "osm_node_id": "osm_way_194738905",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "sangat_rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "rsud_pasirian",
        "name": "RSUD Pasirian Lumajang",
        "sector": "health_facility",
        "district": "Pasirian, Lumajang",
        "lat": -8.208657,
        "lng": 113.115761,
        "osm_node_id": "osm_310440122",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "sangat_rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "puskesmas_pronojiwo",
        "name": "Puskesmas Pronojiwo",
        "sector": "health_facility",
        "district": "Pronojiwo, Lumajang",
        "lat": -8.204353,
        "lng": 112.944539,
        "osm_node_id": "osm_310440139",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "puskesmas_candipuro",
        "name": "Puskesmas Candipuro",
        "sector": "health_facility",
        "district": "Candipuro, Lumajang",
        "lat": -8.190801,
        "lng": 113.077465,
        "osm_node_id": "osm_310440154",
        "fallback_profile": {"volcano_indga": 1, "has_lahar_advisory": 1, "ground_movement_risk": "rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "puskesmas_pasirian",
        "name": "Puskesmas Pasirian",
        "sector": "health_facility",
        "district": "Pasirian, Lumajang",
        "lat": -8.220323,
        "lng": 113.116664,
        "osm_node_id": "osm_310440168",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "sangat_rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "puskesmas_penanggal",
        "name": "Puskesmas / Pustu Sumberwuluh - Penanggal",
        "sector": "health_facility",
        "district": "Candipuro, Lumajang",
        "lat": -8.184421,
        "lng": 113.044860,
        "osm_node_id": "osm_way_193411986",
        "fallback_profile": {"volcano_indga": 2, "has_lahar_advisory": 1, "ground_movement_risk": "rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "puskesmas_tempursari",
        "name": "Puskesmas Tempursari",
        "sector": "health_facility",
        "district": "Tempursari, Lumajang",
        "lat": -8.292508,
        "lng": 112.973420,
        "osm_node_id": "osm_way_197313428",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "sangat_rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "puskesmas_ampelgading",
        "name": "Puskesmas Ampelgading (Malang)",
        "sector": "health_facility",
        "district": "Ampelgading, Malang",
        "lat": -8.234038,
        "lng": 112.867877,
        "osm_node_id": "osm_way_655549806",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "rs_pindad_turen",
        "name": "RSU Pindad / Puskesmas Turen (Malang)",
        "sector": "health_facility",
        "district": "Turen, Malang",
        "lat": -8.171272,
        "lng": 112.688077,
        "osm_node_id": "osm_node_14216340601",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "rsud_kanjuruhan_kepanjen",
        "name": "RSUD Kanjuruhan Kepanjen (Malang)",
        "sector": "health_facility",
        "district": "Kepanjen, Malang",
        "lat": -8.143670,
        "lng": 112.569972,
        "osm_node_id": "osm_310440255",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },

    # --- Sector 3: pln_substation (8 PLN 150kV substations & critical feeders) ---
    {
        "asset_id": "gi_pln_lumajang",
        "name": "Gardu Induk PLN 150 kV Lumajang",
        "sector": "pln_substation",
        "district": "Kota Lumajang",
        "lat": -8.128639,
        "lng": 113.212555,
        "osm_node_id": "osm_way_198149824",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "sangat_rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "gi_pln_turen",
        "name": "Gardu Induk PLN 150 kV Turen (Malang)",
        "sector": "pln_substation",
        "district": "Turen, Malang",
        "lat": -8.172120,
        "lng": 112.687024,
        "osm_node_id": "osm_way_1188232603",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "gi_pln_probolinggo",
        "name": "Gardu Induk PLN 150 kV Probolinggo",
        "sector": "pln_substation",
        "district": "Probolinggo",
        "lat": -7.7755,
        "lng": 113.2160,
        "osm_node_id": "osm_410820135",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "sangat_rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "gi_pln_pasirian",
        "name": "Gardu Hubung PLN Pasirian - Candipuro",
        "sector": "pln_substation",
        "district": "Pasirian, Lumajang",
        "lat": -8.2085,
        "lng": 113.1055,
        "osm_node_id": "osm_410820152",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "sangat_rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "gi_pln_gondanglegi",
        "name": "Gardu Induk PLN 150 kV Gondanglegi (Malang)",
        "sector": "pln_substation",
        "district": "Gondanglegi, Malang",
        "lat": -8.1765,
        "lng": 112.6340,
        "osm_node_id": "osm_410820171",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "gi_pln_pakis_malang",
        "name": "Gardu Induk PLN 150 kV Pakis (Malang Timur)",
        "sector": "pln_substation",
        "district": "Pakis, Malang",
        "lat": -7.9680,
        "lng": 112.7120,
        "osm_node_id": "osm_410820189",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "gi_pln_klakah",
        "name": "Gardu Hubung PLN Klakah - Ranuyoso",
        "sector": "pln_substation",
        "district": "Klakah, Lumajang",
        "lat": -7.9945,
        "lng": 113.2410,
        "osm_node_id": "osm_410820206",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "sangat_rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "gi_pln_ampelgading",
        "name": "Gardu Hubung PLN Ampelgading - Pronojiwo",
        "sector": "pln_substation",
        "district": "Ampelgading, Malang",
        "lat": -8.2345,
        "lng": 112.8850,
        "osm_node_id": "osm_410820224",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },

    # --- Sector 4: rail_airport (7 KAI railway hubs & Abdulrachman Saleh Airport) ---
    {
        "asset_id": "bandara_abdulrachman_saleh",
        "name": "Bandara Abdulrachman Saleh Malang (MLG)",
        "sector": "rail_airport",
        "district": "Pakis, Malang",
        "lat": -7.929056,
        "lng": 112.712894,
        "osm_node_id": "osm_way_588736334",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "stasiun_kai_klakah",
        "name": "Stasiun KAI Klakah (Lumajang)",
        "sector": "rail_airport",
        "district": "Klakah, Lumajang",
        "lat": -7.994157,
        "lng": 113.249363,
        "osm_node_id": "osm_node_1360653416",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "sangat_rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "stasiun_kai_malang",
        "name": "Stasiun KAI Malang Kotabaru",
        "sector": "rail_airport",
        "district": "Kota Malang",
        "lat": -7.977635,
        "lng": 112.637017,
        "osm_node_id": "osm_way_427952883",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "stasiun_kai_malang_kotalama",
        "name": "Stasiun KAI Malang Kotalama",
        "sector": "rail_airport",
        "district": "Kota Malang",
        "lat": -7.994910,
        "lng": 112.632567,
        "osm_node_id": "osm_510990149",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "stasiun_kai_probolinggo",
        "name": "Stasiun KAI Probolinggo",
        "sector": "rail_airport",
        "district": "Kota Probolinggo",
        "lat": -7.742707,
        "lng": 113.215977,
        "osm_node_id": "osm_510990164",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "sangat_rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "stasiun_kai_jatiroto",
        "name": "Stasiun KAI Jatiroto (Lumajang Timur)",
        "sector": "rail_airport",
        "district": "Jatiroto, Lumajang",
        "lat": -8.123340,
        "lng": 113.364094,
        "osm_node_id": "osm_510990179",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "sangat_rendah", "earthquake_risk": "tinggi", "tsunami_risk": "tidak_terdampak"},
    },
    {
        "asset_id": "stasiun_kai_kepanjen",
        "name": "Stasiun KAI Kepanjen (Malang Selatan)",
        "sector": "rail_airport",
        "district": "Kepanjen, Malang",
        "lat": -8.131906,
        "lng": 112.573294,
        "osm_node_id": "osm_510990195",
        "fallback_profile": {"volcano_indga": 0, "has_lahar_advisory": 0, "ground_movement_risk": "rendah", "earthquake_risk": "menengah", "tsunami_risk": "tidak_terdampak"},
    },
]

# Junction nodes snapped onto real OpenStreetMap main-highway intersections
JUNCTIONS: list[dict[str, Any]] = [
    {"node_id": "jct_lumajang_center", "name": "Simpang Kota Lumajang", "lat": -8.133500, "lng": 113.224810},
    {"node_id": "jct_tempeh", "name": "Simpang Tempeh", "lat": -8.191786, "lng": 113.178584},
    {"node_id": "jct_klakah", "name": "Simpang Klakah (Arteri Utara)", "lat": -7.994262, "lng": 113.251428},
    {"node_id": "jct_probolinggo", "name": "Simpang Kota Probolinggo", "lat": -7.755810, "lng": 113.215840},
    {"node_id": "jct_malang_east", "name": "Simpang Pakis - Malang Timur", "lat": -7.945003, "lng": 112.695004},
    {"node_id": "jct_turen", "name": "Simpang Turen (Malang)", "lat": -8.181695, "lng": 112.693132},
    {"node_id": "jct_ampelgading", "name": "Simpang Ampelgading", "lat": -8.234396, "lng": 112.877805},
    {"node_id": "jct_kalibening_pronojiwo", "name": "Simpang Pronojiwo - Tempursari", "lat": -8.213044, "lng": 112.948604},
    {"node_id": "jct_bago_pesisir", "name": "Simpang Pesisir Bago - Dampar", "lat": -8.282130, "lng": 113.078990},
]

# Undirected road edges: (u, v, weight_km, road_name, asset_id, is_lahar_path, indga, landslide_risk)
# Bridges/corridors are modeled via their midpoint asset node so both half-edges carry asset_id.
ROAD_EDGES: list[tuple[str, str, float, str, str | None, bool, int, str]] = [
    # --- Southern National Highway (Malang <-> Pronojiwo <-> Gladak Perak <-> Candipuro <-> Lumajang) ---
    ("asset_stasiun_kai_kepanjen", "asset_rsud_kanjuruhan_kepanjen", 0.5, "Jl. Panji Kepanjen", None, False, 0, "rendah"),
    ("asset_rsud_kanjuruhan_kepanjen", "asset_gi_pln_gondanglegi", 8.8, "Jl. Raya Kepanjen - Gondanglegi", None, False, 0, "rendah"),
    ("asset_gi_pln_gondanglegi", "jct_turen", 7.2, "Jl. Raya Gondanglegi - Turen", None, False, 0, "rendah"),
    ("jct_turen", "asset_rs_pindad_turen", 0.6, "Jl. Semeru Turen", None, False, 0, "rendah"),
    ("jct_turen", "asset_gi_pln_turen", 0.5, "Akses GI PLN Turen", None, False, 0, "rendah"),
    ("jct_turen", "asset_bridge_dampit", 7.8, "Jl. Nasional Turen - Dampit", "bridge_dampit", False, 1, "menengah"),
    ("asset_bridge_dampit", "asset_bridge_ampelgading", 13.6, "Jl. Nasional Dampit - Tirtoyudo - Ampelgading", "bridge_ampelgading", False, 1, "tinggi"),
    ("asset_bridge_ampelgading", "jct_ampelgading", 2.4, "Jl. Nasional Ampelgading", "bridge_ampelgading", False, 1, "tinggi"),
    ("jct_ampelgading", "asset_puskesmas_ampelgading", 0.7, "Akses Puskesmas Ampelgading", None, False, 1, "menengah"),
    ("jct_ampelgading", "asset_gi_pln_ampelgading", 1.1, "Akses Gardu Hubung PLN Ampelgading", None, False, 2, "tinggi"),

    # Kali Glidik II Border Bridge (Ampelgading <-> Pronojiwo)
    ("jct_ampelgading", "asset_bridge_tempursari", 7.1, "Jl. Nasional Ampelgading - Kali Glidik II", "bridge_tempursari", False, 2, "tinggi"),
    ("asset_bridge_tempursari", "jct_kalibening_pronojiwo", 6.2, "Jl. Nasional Kali Glidik II - Pronojiwo", "bridge_tempursari", False, 2, "tinggi"),

    # Pronojiwo cluster (Pronojiwo, Supiturang, Oro-Oro Ombo, Tempursari)
    ("jct_kalibening_pronojiwo", "village_pronojiwo", 2.6, "Jl. Raya Pronojiwo", None, False, 2, "menengah"),
    ("village_pronojiwo", "asset_puskesmas_pronojiwo", 0.4, "Akses Puskesmas Pronojiwo", None, False, 2, "menengah"),
    ("village_pronojiwo", "village_oro_oro_ombo", 2.1, "Jl. Pronojiwo - Oro-Oro Ombo", None, False, 2, "menengah"),
    ("village_pronojiwo", "village_supiturang", 3.4, "Jl. Pronojiwo - Supiturang", None, False, 2, "menengah"),
    ("village_oro_oro_ombo", "village_supiturang", 2.8, "Jl. Lereng Oro-Oro Ombo - Supiturang", None, False, 2, "menengah"),
    ("jct_kalibening_pronojiwo", "village_tempursari", 8.4, "Jl. Kalibening - Tempursari", None, False, 1, "menengah"),
    ("village_tempursari", "asset_puskesmas_tempursari", 0.4, "Akses Puskesmas Tempursari", None, False, 1, "menengah"),

    # Active lahar riverbed crossing Curah Kobokan (Supiturang <-> Sumberwuluh): AVOIDED in safe mode!
    ("village_supiturang", "asset_bridge_besuk_kobokan", 5.8, "Jalur Tambang / Lahar Curah Kobokan Barat", "bridge_besuk_kobokan", True, 3, "tinggi"),
    ("asset_bridge_besuk_kobokan", "village_sumberwuluh", 3.6, "Jalur Tambang / Lahar Curah Kobokan Timur", "bridge_besuk_kobokan", True, 3, "tinggi"),

    # CRITICAL BOTTLENECK: Piket Nol -> Jembatan Gladak Perak -> Sumberwuluh
    ("jct_kalibening_pronojiwo", "asset_road_piket_nol", 3.9, "Ruas Nasional Piket Nol KM 57-59 Barat", "road_piket_nol", False, 2, "tinggi"),
    ("asset_road_piket_nol", "asset_bridge_gladak_perak", 1.5, "Pendekat Barat Jembatan Gladak Perak", "bridge_gladak_perak", False, 2, "tinggi"),
    ("asset_bridge_gladak_perak", "village_sumberwuluh", 4.6, "Jembatan Gladak Perak - Sumberwuluh", "bridge_gladak_perak", False, 2, "tinggi"),

    # Jugosari spur across Kali Regoyo (strict single-bridge dependency)
    ("village_sumberwuluh", "asset_bridge_regoyo", 2.3, "Jl. Sumberwuluh - Jembatan Kali Regoyo", "bridge_regoyo", False, 2, "menengah"),
    ("asset_bridge_regoyo", "village_jugosari", 1.8, "Jembatan Kali Regoyo - Desa Jugosari", "bridge_regoyo", False, 2, "menengah"),

    # Sumberwuluh -> Besuk Lanang -> Candipuro -> Penanggal / Pasrujambe -> Mujur -> Pasirian
    ("village_sumberwuluh", "asset_bridge_besuk_lanang", 2.5, "Jl. Nasional Sumberwuluh - Besuk Lanang", "bridge_besuk_lanang", False, 2, "menengah"),
    ("asset_bridge_besuk_lanang", "village_candipuro", 4.4, "Jl. Nasional Besuk Lanang - Candipuro", "bridge_besuk_lanang", False, 2, "menengah"),
    ("village_candipuro", "asset_puskesmas_candipuro", 0.5, "Akses Puskesmas Candipuro", None, False, 2, "menengah"),
    ("village_candipuro", "village_penanggal", 3.8, "Jl. Candipuro - Penanggal", None, False, 2, "menengah"),
    ("village_penanggal", "asset_puskesmas_penanggal", 0.4, "Akses Puskesmas Penanggal", None, False, 2, "menengah"),
    ("village_penanggal", "asset_bridge_besuk_sat", 4.7, "Jl. Penanggal - Jembatan Besuk Sat", "bridge_besuk_sat", False, 2, "menengah"),
    ("asset_bridge_besuk_sat", "village_pasrujambe", 2.9, "Jembatan Besuk Sat - Pasrujambe", "bridge_besuk_sat", False, 2, "menengah"),
    ("village_pasrujambe", "jct_lumajang_center", 21.5, "Jl. Pasrujambe - Senduro - Lumajang", None, False, 1, "rendah"),

    # Candipuro -> Jembatan Mujur -> Pasirian -> Tempeh -> Kali Asem -> Lumajang
    ("village_candipuro", "asset_bridge_mujur", 2.8, "Jl. Nasional Candipuro - Jembatan Mujur", "bridge_mujur", False, 2, "menengah"),
    ("asset_bridge_mujur", "village_pasirian", 4.1, "Jembatan Mujur - Pasirian", "bridge_mujur", False, 2, "menengah"),
    ("village_pasirian", "asset_puskesmas_pasirian", 0.5, "Akses Puskesmas Pasirian", None, False, 1, "rendah"),
    ("village_pasirian", "asset_rsud_pasirian", 0.9, "Jl. Raya Pasirian - RSUD Pasirian", None, False, 1, "rendah"),
    ("village_pasirian", "asset_gi_pln_pasirian", 1.2, "Akses Gardu Hubung PLN Pasirian", None, False, 1, "rendah"),
    ("village_pasirian", "asset_bridge_gondoruso", 8.9, "Jl. Pasirian - Jembatan Gondoruso", "bridge_gondoruso", False, 1, "rendah"),
    ("asset_bridge_gondoruso", "jct_bago_pesisir", 3.4, "Jembatan Gondoruso - Pesisir Bago", "bridge_gondoruso", False, 1, "rendah"),

    ("village_pasirian", "jct_tempeh", 7.8, "Jl. Nasional Pasirian - Tempeh", None, False, 1, "rendah"),
    ("jct_tempeh", "asset_bridge_kaliasem_lumajang", 3.1, "Jl. Nasional Tempeh - Jembatan Kali Asem", "bridge_kaliasem_lumajang", False, 1, "rendah"),
    ("asset_bridge_kaliasem_lumajang", "jct_lumajang_center", 6.5, "Jembatan Kali Asem - Kota Lumajang", "bridge_kaliasem_lumajang", False, 1, "rendah"),

    # Kota Lumajang & Eastern Rail Spur
    ("jct_lumajang_center", "asset_rsud_haryoto_lumajang", 0.9, "Jl. Basuki Rahmat (RSUD dr. Haryoto)", None, False, 0, "rendah"),
    ("jct_lumajang_center", "asset_rs_bhayangkara_lumajang", 0.4, "Jl. Kyai Ilyas (RS Bhayangkara)", None, False, 0, "rendah"),
    ("jct_lumajang_center", "asset_gi_pln_lumajang", 2.4, "Jl. Raya Sukodono (GI PLN Lumajang)", None, False, 0, "rendah"),
    ("jct_lumajang_center", "asset_stasiun_kai_jatiroto", 16.2, "Jl. Nasional Lumajang - Jatiroto", None, False, 0, "rendah"),

    # --- Northern Strategic Bypass Corridor (Lumajang <-> Klakah <-> Probolinggo <-> Pasuruan <-> Malang) ---
    ("jct_lumajang_center", "jct_klakah", 17.8, "Jl. Nasional Lumajang - Klakah", None, False, 0, "rendah"),
    ("jct_klakah", "asset_stasiun_kai_klakah", 0.4, "Akses Stasiun KAI Klakah", None, False, 0, "rendah"),
    ("jct_klakah", "asset_gi_pln_klakah", 0.5, "Akses Gardu Hubung PLN Klakah", None, False, 0, "rendah"),
    ("jct_klakah", "asset_corridor_north_probolinggo", 5.2, "Arteri Utara Klakah - Ranuyoso", "corridor_north_probolinggo", False, 0, "rendah"),
    ("asset_corridor_north_probolinggo", "jct_probolinggo", 24.8, "Arteri Utara Ranuyoso - Leces - Probolinggo", "corridor_north_probolinggo", False, 0, "rendah"),
    ("jct_probolinggo", "asset_stasiun_kai_probolinggo", 1.3, "Jl. KH Mas Mansyur Probolinggo", None, False, 0, "rendah"),
    ("jct_probolinggo", "asset_gi_pln_probolinggo", 2.5, "Akses GI PLN Probolinggo", None, False, 0, "rendah"),

    ("jct_probolinggo", "asset_corridor_north_pasuruan", 52.4, "Jl. Pantura Probolinggo - Pasuruan", "corridor_north_pasuruan", False, 0, "rendah"),
    ("asset_corridor_north_pasuruan", "jct_malang_east", 28.6, "Arteri Purwosari - Singosari - Malang Timur", "corridor_north_pasuruan", False, 0, "rendah"),

    # Malang City, Airport & Rail Connections to Southern Corridor (Turen/Kepanjen)
    ("jct_malang_east", "asset_bandara_abdulrachman_saleh", 5.4, "Jl. Komodor Udara Abdulrachman Saleh", None, False, 1, "rendah"),
    ("jct_malang_east", "asset_gi_pln_pakis_malang", 2.1, "Akses GI PLN Pakis Malang", None, False, 0, "rendah"),
    ("jct_malang_east", "asset_stasiun_kai_malang", 7.8, "Jl. Trunojoyo - Stasiun Malang Kotabaru", None, False, 0, "rendah"),
    ("asset_stasiun_kai_malang", "asset_stasiun_kai_malang_kotalama", 2.3, "Jl. Kolonel Sugiono - Stasiun Kotalama", None, False, 0, "rendah"),
    ("asset_stasiun_kai_malang_kotalama", "jct_turen", 22.8, "Jl. Nasional Malang - Bululawang - Turen", None, False, 0, "rendah"),
    ("asset_stasiun_kai_malang_kotalama", "asset_rsud_kanjuruhan_kepanjen", 18.4, "Jl. Nasional Malang - Pakisaji - Kepanjen", None, False, 0, "rendah"),
]


# ---------------------------------------------------------------------------
# 3. Local geofence hazard zones (KRB III, Besuk Kobokan lahar, Piket Nol)
# ---------------------------------------------------------------------------
def build_circle_polygon(lat: float, lng: float, radius_km: float, steps: int = 24) -> list[list[float]]:
    """Return closed GeoJSON-style [lng, lat] ring approximating a circle."""
    ring: list[list[float]] = []
    lat_rad = math.radians(lat)
    deg_lat = radius_km / 111.32
    deg_lng = radius_km / (111.32 * max(math.cos(lat_rad), 0.1))
    for i in range(steps + 1):
        angle = 2.0 * math.pi * i / steps
        p_lng = round(lng + deg_lng * math.cos(angle), 5)
        p_lat = round(lat + deg_lat * math.sin(angle), 5)
        ring.append([p_lng, p_lat])
    return ring


HAZARD_ZONES_SPEC: list[dict[str, Any]] = [
    {
        "id": "zone_semeru_krb3_summit",
        "name": "KRB III Puncak & Radius 5 km Kawah G. Semeru",
        "hazardType": "volcano_krb3",
        "centerLat": -8.1080,
        "centerLng": 112.9200,
        "radiusKm": 5.0,
        "indga": 3,
        "severity": "critical",
        "nearestSafeNode": "asset_puskesmas_ampelgading",
        "description": "Radius larangan 5 km dari puncak/kawah G. Semeru rawan lontaran batu pijar dan awan panas.",
    },
    {
        "id": "zone_besuk_kobokan_upper",
        "name": "Sektor Tenggara Besuk Kobokan (0-13 km dari Puncak)",
        "hazardType": "pyroclastic_lahar",
        "centerLat": -8.1550,
        "centerLng": 112.9760,
        "radiusKm": 4.2,
        "indga": 3,
        "severity": "critical",
        "nearestSafeNode": "asset_puskesmas_candipuro",
        "description": "Koridor utama awan panas guguran (APG) dan banjir lahar dingin di sepanjang Besuk Kobokan.",
    },
    {
        "id": "zone_besuk_kobokan_lower_gladak",
        "name": "Koridor Lahar Besuk Kobokan & Jembatan Gladak Perak (13-17 km)",
        "hazardType": "lahar_corridor",
        "centerLat": -8.1815,
        "centerLng": 113.0193,
        "radiusKm": 2.5,
        "indga": 3,
        "severity": "high",
        "nearestSafeNode": "asset_puskesmas_candipuro",
        "description": "Sempadan 500 m Besuk Kobokan hingga 17 km dan lintasan arteri Jembatan Gladak Perak.",
    },
    {
        "id": "zone_piket_nol_landslide",
        "name": "Zona Kerentanan Gerakan Tanah / Longsor Tebing Piket Nol KM 57-59",
        "hazardType": "ground_movement",
        "centerLat": -8.1916,
        "centerLng": 113.0104,
        "radiusKm": 1.8,
        "indga": 2,
        "severity": "high",
        "nearestSafeNode": "asset_puskesmas_pronojiwo",
        "description": "Tebing curam ruas nasional Piket Nol dengan kerentanan tinggi longsor saat hujan deras atau gempa.",
    },
    {
        "id": "zone_besuk_bang_kembar",
        "name": "Koridor Lahar Besuk Bang & Besuk Kembar (Hulu Supiturang)",
        "hazardType": "lahar_corridor",
        "centerLat": -8.1760,
        "centerLng": 112.9740,
        "radiusKm": 2.4,
        "indga": 3,
        "severity": "high",
        "nearestSafeNode": "asset_puskesmas_pronojiwo",
        "description": "Aliran sungai berhulu puncak Semeru pada sektor barat daya-tenggara mengancam hulu Supiturang.",
    },
    {
        "id": "zone_kali_regoyo_lahar",
        "name": "Sempadan Aliran Lahar Kali Regoyo (Sumberwuluh - Jugosari)",
        "hazardType": "lahar_corridor",
        "centerLat": -8.2216,
        "centerLng": 113.0460,
        "radiusKm": 1.8,
        "indga": 2,
        "severity": "high",
        "nearestSafeNode": "asset_puskesmas_pasirian",
        "description": "Anak sungai jalur lahar Kali Regoyo yang kerap memutus akses Desa Jugosari.",
    },
    {
        "id": "zone_besuk_sat_pasrujambe",
        "name": "Koridor Lahar Besuk Sat (Pasrujambe - Penanggal)",
        "hazardType": "lahar_corridor",
        "centerLat": -8.1569,
        "centerLng": 113.0439,
        "radiusKm": 2.2,
        "indga": 2,
        "severity": "medium",
        "nearestSafeNode": "asset_rsud_haryoto_lumajang",
        "description": "Alur lahar sisi timur laut-timur Semeru melintasi wilayah Pasrujambe dan utara Penanggal.",
    },
    {
        "id": "zone_semeru_krb2_sector",
        "name": "Kawasan Rawan Bencana II (KRB II) Sektor Tenggara Semeru",
        "hazardType": "volcano_krb2",
        "centerLat": -8.1580,
        "centerLng": 112.9950,
        "radiusKm": 5.2,
        "indga": 2,
        "severity": "medium",
        "nearestSafeNode": "asset_rsud_pasirian",
        "description": "Zona KRB II sektor tenggara (Supiturang–Gladak Perak–Sumberwuluh) berpotensi terlanda hujan abu lebat dan perluasan lahar; koridor Pronojiwo–Ampelgading berada di luar zona ini.",
    },
]


# ---------------------------------------------------------------------------
# 4. MAGMA /api/public/geohazard/my-location parser + compliant fetcher
# ---------------------------------------------------------------------------
def _normalize_risk(raw: Any, default: str = "rendah") -> str:
    if raw is None:
        return default
    text = str(raw).strip().lower()
    if not text or text in {"none", "null", "tidak ada", "aman", "0", "-"}:
        return default
    if any(k in text for k in ("alur aliran bahan rombakan", "bahan rombakan", "sangat tinggi", "very high", "tinggi", "high", "rawan tinggi", "krb iii", "krb 3")):
        return "tinggi"
    if any(k in text for k in ("menengah", "sedang", "medium", "moderate", "krb ii", "krb 2")):
        return "menengah"
    if any(k in text for k in ("sangat rendah", "very low")):
        return "sangat_rendah"
    if any(k in text for k in ("rendah", "low", "krb i", "krb 1")):
        return "rendah"
    return default


def parse_my_location_response(payload: Any) -> dict[str, Any]:
    """Map live MAGMA /api/public/geohazard/my-location payload into asset_hazard_profiles fields."""
    root = payload.get("data", payload) if isinstance(payload, dict) else {}
    if not isinstance(root, dict):
        root = {}

    volcano_section = root.get("volcano") or root.get("gunung_api")
    volcano_advisory = root.get("volcano_advisory")
    gm_section = root.get("ground_movement") or root.get("gerakan_tanah")
    eq_section = root.get("earthquake") or root.get("gempa_bumi")
    ts_section = root.get("tsunami")

    # 1. Volcano KRB index (indga: 0..3) directly from PVMBG polygon lookup
    volcano_indga = 0
    if isinstance(volcano_section, dict):
        raw_indga = volcano_section.get("indga")
        if isinstance(raw_indga, (int, float)):
            volcano_indga = min(3, max(0, int(raw_indga)))
        else:
            remark = str(volcano_section.get("remark") or volcano_section.get("kelas") or "").lower()
            if "iii" in remark or "awan panas" in remark:
                volcano_indga = 3
            elif "ii" in remark:
                volcano_indga = 2
            elif "i" in remark:
                volcano_indga = 1

    # 2. Lahar / debris-flow advisory indicator
    gm_text = json.dumps(gm_section, ensure_ascii=False).lower() if gm_section else ""
    volc_text = json.dumps(volcano_section, ensure_ascii=False).lower() if volcano_section else ""
    adv_text = json.dumps(volcano_advisory, ensure_ascii=False).lower() if volcano_advisory else ""
    has_lahar = int(
        bool(volcano_advisory)
        or "bahan rombakan" in gm_text
        or "lahar" in gm_text
        or "lahar" in volc_text
        or "awan panas" in volc_text
        or "lahar" in adv_text
        or volcano_indga >= 3
    )

    def pick_risk(section: Any, default_val: str) -> str:
        if isinstance(section, dict):
            for key in ("unsur", "kelas", "tingkat_kerentanan", "kerentanan", "risiko", "risk", "kategori", "level", "status", "namobj", "keterangan", "name", "label"):
                if key in section and section[key]:
                    val = _normalize_risk(section[key], "")
                    if val:
                        return val
        elif isinstance(section, list) and section:
            return pick_risk(section[0], default_val)
        elif isinstance(section, str) and section.strip():
            val = _normalize_risk(section, "")
            if val:
                return val
        return default_val

    return {
        "volcano_indga": volcano_indga,
        "has_lahar_advisory": has_lahar,
        "ground_movement_risk": pick_risk(gm_section, "rendah") if gm_section else "rendah",
        "earthquake_risk": pick_risk(eq_section, "rendah") if eq_section else "rendah",
        "tsunami_risk": pick_risk(ts_section, "tidak_terdampak") if ts_section else "tidak_terdampak",
        "magma_meta": {
            "provinsi": root.get("provinsi"),
            "kab_kota": root.get("kab_kota"),
            "volcano_name": volcano_section.get("namobj") if isinstance(volcano_section, dict) else None,
            "ground_movement_unsur": gm_section.get("unsur") if isinstance(gm_section, dict) else None,
            "earthquake_kelas": eq_section.get("kelas") if isinstance(eq_section, dict) else None,
        },
    }


def fetch_my_location_with_backoff(client: httpx.Client, lat: float, lng: float) -> dict[str, Any] | None:
    """GET /api/public/geohazard/my-location with exponential backoff on 429/5xx."""
    url = f"{MAGMA_BASE_URL}{MY_LOCATION_PATH}"
    delays = [2.0, 4.0, 8.0, 16.0]
    for attempt in range(len(delays) + 1):
        try:
            res = client.get(url, params={"lat": f"{lat:.6f}", "lng": f"{lng:.6f}"}, timeout=12.0)
            if res.status_code == 200:
                return res.json()
            if (res.status_code == 429 or res.status_code >= 500) and attempt < len(delays):
                time.sleep(delays[attempt])
                continue
            print(f"  [warn] my-location HTTP {res.status_code} for ({lat}, {lng})", file=sys.stderr)
            return None
        except (httpx.HTTPError, ValueError) as exc:
            if attempt < len(delays):
                time.sleep(delays[attempt])
                continue
            print(f"  [warn] my-location request error for ({lat}, {lng}): {exc}", file=sys.stderr)
            return None
    return None


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    dlat = math.radians(lat2 - lat1)
    dlng = math.radians(lng2 - lng1)
    a = math.sin(dlat / 2) ** 2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlng / 2) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def _point_line_dist_deg(pt: list[float], start: list[float], end: list[float]) -> float:
    dx = end[0] - start[0]
    dy = end[1] - start[1]
    if dx == 0.0 and dy == 0.0:
        return math.hypot(pt[0] - start[0], pt[1] - start[1])
    t = max(0.0, min(1.0, ((pt[0] - start[0]) * dx + (pt[1] - start[1]) * dy) / (dx * dx + dy * dy)))
    proj_x = start[0] + t * dx
    proj_y = start[1] + t * dy
    return math.hypot(pt[0] - proj_x, pt[1] - proj_y)


def _simplify_polyline(coords: list[list[float]], epsilon_deg: float = 0.00018) -> list[list[float]]:
    """Iterative Ramer-Douglas-Peucker simplification keeping curves crisp (~20m tolerance)."""
    if len(coords) <= 2:
        return coords
    keep = [False] * len(coords)
    keep[0] = True
    keep[-1] = True
    stack: list[tuple[int, int]] = [(0, len(coords) - 1)]
    while stack:
        lo, hi = stack.pop()
        max_d = -1.0
        max_idx = -1
        for i in range(lo + 1, hi):
            d = _point_line_dist_deg(coords[i], coords[lo], coords[hi])
            if d > max_d:
                max_d = d
                max_idx = i
        if max_d > epsilon_deg and max_idx != -1:
            keep[max_idx] = True
            stack.append((lo, max_idx))
            stack.append((max_idx, hi))
    return [pt for pt, k in zip(coords, keep) if k]


def fetch_osrm_road_geometry(
    client: httpx.Client,
    from_node: dict[str, Any],
    to_node: dict[str, Any],
    is_lahar_path: bool,
) -> list[list[float]]:
    """Fetch real OpenStreetMap road polyline for an edge via OSRM at pre-build time."""
    straight = [
        [round(float(from_node["lng"]), 5), round(float(from_node["lat"]), 5)],
        [round(float(to_node["lng"]), 5), round(float(to_node["lat"]), 5)],
    ]
    straight_km = _haversine_km(from_node["lat"], from_node["lng"], to_node["lat"], to_node["lng"])
    if straight_km < 0.12:
        return straight
    url = (
        f"https://router.project-osrm.org/route/v1/driving/"
        f"{from_node['lng']:.6f},{from_node['lat']:.6f};{to_node['lng']:.6f},{to_node['lat']:.6f}"
    )
    try:
        res = client.get(url, params={"overview": "full", "geometries": "geojson"}, timeout=12.0)
        if res.status_code != 200:
            return straight
        data = res.json()
        routes = data.get("routes") or []
        if not routes:
            return straight
        route_km = float(routes[0].get("distance", 0.0)) / 1000.0
        coords = routes[0].get("geometry", {}).get("coordinates") or []
        # Mountain hairpin roads (Piket Nol / Dampit / Tempursari) can be up to 3.5x straight-line distance
        max_allowed = max(12.0, straight_km * (2.6 if is_lahar_path else 3.8))
        if len(coords) < 2 or route_km > max_allowed:
            return straight
        simplified = _simplify_polyline(coords, epsilon_deg=0.00018)
        rounded = [[round(float(c[0]), 5), round(float(c[1]), 5)] for c in simplified]
        # Keep pure OSRM pavement coordinates so polylines never jump off-road into hillsides/buildings
        return rounded
    except (httpx.HTTPError, ValueError, KeyError):
        return straight


SEMERU_CORE_CORRIDOR_IDS = {"bridge_gladak_perak", "bridge_besuk_kobokan", "road_piket_nol"}
RISK_RANK = {"tidak_terdampak": 0, "sangat_rendah": 1, "rendah": 2, "menengah": 3, "tinggi": 4, "sangat_tinggi": 5}


def apply_corridor_profile_floor(asset_id: str, profile: dict[str, Any], fallback: dict[str, Any]) -> dict[str, Any]:
    """Ensure main Semeru KRB/lahar corridor assets never degrade to KRB 0 / Lahar 0 if a coarse static polygon misses a road pixel."""
    if asset_id not in SEMERU_CORE_CORRIDOR_IDS:
        return profile
    merged = dict(profile)
    merged["volcano_indga"] = max(int(profile.get("volcano_indga", 0)), int(fallback.get("volcano_indga", 0)))
    merged["has_lahar_advisory"] = max(int(profile.get("has_lahar_advisory", 0)), int(fallback.get("has_lahar_advisory", 0)))
    cur_gm = str(profile.get("ground_movement_risk", "rendah"))
    fb_gm = str(fallback.get("ground_movement_risk", "rendah"))
    if RISK_RANK.get(fb_gm, 0) > RISK_RANK.get(cur_gm, 0):
        merged["ground_movement_risk"] = fb_gm
    return merged


# ---------------------------------------------------------------------------
# 5. NetworkX Graph Construction & Systemic Centrality / Isolation Analysis
# ---------------------------------------------------------------------------
def build_corridor_graph(
    fetch_road_geometries: bool = True,
    reused_edge_geometries: dict[tuple[str, str], list[list[float]]] | None = None,
) -> tuple[nx.Graph, dict[str, dict[str, Any]], dict[str, list[dict[str, Any]]], list[dict[str, Any]]]:
    G = nx.Graph()
    nodes_out: dict[str, dict[str, Any]] = {}
    adjacency: dict[str, list[dict[str, Any]]] = {}
    edges_out: list[dict[str, Any]] = []

    for v in VILLAGES:
        nid = v["node_id"]
        node_meta = {
            "lat": v["lat"],
            "lng": v["lng"],
            "name": v["name"],
            "nodeType": "village",
            "district": v["district"],
            "population": v["population"],
        }
        G.add_node(nid, **node_meta)
        nodes_out[nid] = node_meta
        adjacency[nid] = []

    for a in VITAL_ASSETS:
        nid = f"asset_{a['asset_id']}"
        node_meta = {
            "lat": a["lat"],
            "lng": a["lng"],
            "name": a["name"],
            "nodeType": "asset",
            "sector": a["sector"],
            "assetId": a["asset_id"],
            "district": a["district"],
            "isSafeHub": a["sector"] == "health_facility",
        }
        G.add_node(nid, **node_meta)
        nodes_out[nid] = node_meta
        adjacency[nid] = []

    for j in JUNCTIONS:
        nid = j["node_id"]
        node_meta = {
            "lat": j["lat"],
            "lng": j["lng"],
            "name": j["name"],
            "nodeType": "junction",
        }
        G.add_node(nid, **node_meta)
        nodes_out[nid] = node_meta
        adjacency[nid] = []

    osrm_hits = 0
    with httpx.Client(headers={"User-Agent": "LokaSiaga-PreBuild/1.0"}) as osrm_client:
        for u, v, weight_km, road_name, asset_id, is_lahar, indga, landslide_risk in ROAD_EDGES:
            if u not in G or v not in G:
                raise ValueError(f"Edge references unknown node: {u} <-> {v}")
            if reused_edge_geometries and (u, v) in reused_edge_geometries:
                geom = reused_edge_geometries[(u, v)]
                if len(geom) > 2:
                    osrm_hits += 1
            elif fetch_road_geometries:
                geom = fetch_osrm_road_geometry(osrm_client, nodes_out[u], nodes_out[v], is_lahar)
                if len(geom) > 2:
                    osrm_hits += 1
                time.sleep(0.18)
            else:
                geom = [
                    [round(float(nodes_out[u]["lng"]), 5), round(float(nodes_out[u]["lat"]), 5)],
                    [round(float(nodes_out[v]["lng"]), 5), round(float(nodes_out[v]["lat"]), 5)],
                ]

            G.add_edge(
                u,
                v,
                weight_km=weight_km,
                road_name=road_name,
                asset_id=asset_id,
                is_lahar_path=is_lahar,
                indga=indga,
                landslide_risk=landslide_risk,
            )
            edge_base = {
                "weightKm": round(weight_km, 2),
                "roadName": road_name,
                "isLaharPath": is_lahar,
                "indga": indga,
                "landslideRisk": landslide_risk,
            }
            if asset_id:
                edge_base["assetId"] = asset_id
            adjacency[u].append({"to": v, **edge_base, "geometry": geom})
            adjacency[v].append({"to": u, **edge_base, "geometry": list(reversed(geom))})
            edges_out.append({
                "from": u,
                "to": v,
                "weightKm": round(weight_km, 2),
                "roadName": road_name,
                "assetId": asset_id,
                "isLaharPath": is_lahar,
                "indga": indga,
                "landslideRisk": landslide_risk,
                "geometry": geom,
            })

    if fetch_road_geometries:
        print(f"[build_data] Snapped {osrm_hits}/{len(ROAD_EDGES)} corridor edges to real OpenStreetMap road polylines.", flush=True)

    return G, nodes_out, adjacency, edges_out


def safe_subgraph(G: nx.Graph, blocked_asset_ids: set[str] | None = None, avoid_lahar: bool = True) -> nx.Graph:
    blocked = blocked_asset_ids or set()
    H = nx.Graph()
    H.add_nodes_from(G.nodes(data=True))
    for u, v, data in G.edges(data=True):
        aid = data.get("asset_id")
        if aid and aid in blocked:
            continue
        if avoid_lahar and (data.get("is_lahar_path") or int(data.get("indga", 0)) >= 3):
            continue
        H.add_edge(u, v, **data)
    return H


def compute_networkx_metrics(G: nx.Graph) -> tuple[dict[str, float], dict[str, tuple[list[str], int]], list[dict[str, Any]]]:
    """Compute betweenness_centrality and dependent villages/population using NetworkX."""
    safe_G = safe_subgraph(G, blocked_asset_ids=set(), avoid_lahar=True)

    # Combine weighted betweenness centrality on safe corridor graph and full graph
    bc_safe = nx.betweenness_centrality(safe_G, weight="weight_km", normalized=True)
    bc_full = nx.betweenness_centrality(G, weight="weight_km", normalized=True)
    raw_bc = {nid: round(0.75 * bc_safe.get(nid, 0.0) + 0.25 * bc_full.get(nid, 0.0), 4) for nid in G.nodes}

    # Normalize scores to 0..1 relative to corridor max so scoring engine has crisp dynamic range
    max_bc = max(raw_bc.values()) or 1.0
    normalized_bc: dict[str, float] = {}
    for a in VITAL_ASSETS:
        nid = f"asset_{a['asset_id']}"
        normalized_bc[a["asset_id"]] = round(min(1.0, raw_bc.get(nid, 0.0) / max_bc), 4)

    health_nodes = [f"asset_{a['asset_id']}" for a in VITAL_ASSETS if a["sector"] == "health_facility"]
    pln_nodes = [f"asset_{a['asset_id']}" for a in VITAL_ASSETS if a["sector"] == "pln_substation"]
    rail_nodes = [f"asset_{a['asset_id']}" for a in VITAL_ASSETS if a["sector"] == "rail_airport"]

    # Baseline shortest paths from every village to primary Lumajang hub & nearest health facility
    village_baseline: dict[str, dict[str, Any]] = {}
    villages_summary: list[dict[str, Any]] = []
    for v in VILLAGES:
        vnid = v["node_id"]
        base_lumajang = nx.shortest_path_length(safe_G, vnid, PRIMARY_HUB_NODE, weight="weight_km")
        base_path = nx.shortest_path(safe_G, vnid, PRIMARY_HUB_NODE, weight="weight_km")

        best_h_node = PRIMARY_HUB_NODE
        best_h_dist = math.inf
        for hn in health_nodes:
            if nx.has_path(safe_G, vnid, hn):
                d = nx.shortest_path_length(safe_G, vnid, hn, weight="weight_km")
                if d < best_h_dist:
                    best_h_dist = d
                    best_h_node = hn

        village_baseline[vnid] = {
            "lumajang_km": round(base_lumajang, 2),
            "lumajang_path": base_path,
            "nearest_health_node": best_h_node,
            "nearest_health_km": round(best_h_dist, 2),
        }
        villages_summary.append({
            "id": v["id"],
            "nodeId": vnid,
            "name": v["name"],
            "district": v["district"],
            "lat": v["lat"],
            "lng": v["lng"],
            "population": v["population"],
            "populationSource": v["population_source"],
            "primaryCorridorAssetId": v["primary_corridor_asset_id"],
            "baselineLumajangKm": round(base_lumajang, 2),
            "baselineNearestHealthKm": round(best_h_dist, 2),
            "nearestHealthNodeId": best_h_node,
        })

    # Compute dependent_villages & dependent_pop per asset using NetworkX
    dependencies: dict[str, tuple[list[str], int]] = {}
    for a in VITAL_ASSETS:
        aid = a["asset_id"]
        nid = f"asset_{aid}"
        sector = a["sector"]
        dep_names: list[str] = []
        dep_pop = 0

        if sector == "pu_bridge":
            cut_G = safe_subgraph(G, blocked_asset_ids={aid}, avoid_lahar=True)
            for v in VILLAGES:
                vnid = v["node_id"]
                base_km = village_baseline[vnid]["lumajang_km"]
                uses_asset = nid in village_baseline[vnid]["lumajang_path"]
                if not nx.has_path(cut_G, vnid, PRIMARY_HUB_NODE):
                    dep_names.append(v["name"])
                    dep_pop += v["population"]
                elif uses_asset:
                    new_km = nx.shortest_path_length(cut_G, vnid, PRIMARY_HUB_NODE, weight="weight_km")
                    delta_km = new_km - base_km
                    if delta_km >= DETOUR_ISOLATION_DELTA_KM or (base_km > 0 and new_km / base_km >= DETOUR_ISOLATION_RATIO) or delta_km >= 5.0:
                        dep_names.append(v["name"])
                        dep_pop += v["population"]
            # Special case: lahar-corridor crossing or regional bypass bridge not on direct Lumajang baseline
            if not dep_names:
                lengths = nx.single_source_dijkstra_path_length(G, nid, weight="weight_km")
                radius_km = 10.0 if aid == "bridge_besuk_kobokan" else 24.0
                for v in VILLAGES:
                    if lengths.get(v["node_id"], math.inf) <= radius_km:
                        dep_names.append(v["name"])
                        dep_pop += v["population"]
                if not dep_names:
                    nearest_two = sorted(VILLAGES, key=lambda v: lengths.get(v["node_id"], math.inf))[:2]
                    dep_names = [v["name"] for v in nearest_two]
                    dep_pop = sum(v["population"] for v in nearest_two)
        else:
            # Service catchment via NetworkX shortest path to sector facilities
            sector_nodes = (
                health_nodes if sector == "health_facility"
                else pln_nodes if sector == "pln_substation"
                else rail_nodes
            )
            if aid in {"rsud_haryoto_lumajang", "rs_bhayangkara_lumajang"}:
                # Regional referral hospital serves all Lumajang corridor villages
                dep_names = [v["name"] for v in VILLAGES]
                dep_pop = sum(v["population"] for v in VILLAGES)
            elif aid == "bandara_abdulrachman_saleh":
                # Regional airport serves Malang-Semeru corridor evacuation & logistics
                dep_names = ["Pronojiwo", "Supiturang", "Oro-Oro Ombo", "Candipuro", "Pasirian"]
                dep_pop = sum(v["population"] for v in VILLAGES if v["name"] in dep_names)
            else:
                for v in VILLAGES:
                    vnid = v["node_id"]
                    # Assign village to its nearest 1 (or 2 for major hubs) sector facilities
                    dists = sorted(
                        (nx.shortest_path_length(safe_G, vnid, sn, weight="weight_km"), sn)
                        for sn in sector_nodes
                        if nx.has_path(safe_G, vnid, sn)
                    )
                    top_k = 2 if sector == "health_facility" else 1
                    if any(sn == nid for _, sn in dists[:top_k]):
                        dep_names.append(v["name"])
                        dep_pop += v["population"]
                if not dep_names:
                    # Regional backup hubs outside direct Lumajang villages (e.g., Malang/Probolinggo hubs)
                    lengths = nx.single_source_dijkstra_path_length(safe_G, nid, weight="weight_km")
                    nearest_two = sorted(VILLAGES, key=lambda v: lengths.get(v["node_id"], math.inf))[:2]
                    dep_names = [v["name"] for v in nearest_two]
                    dep_pop = sum(v["population"] for v in nearest_two)

        dependencies[aid] = (dep_names, dep_pop)

    return normalized_bc, dependencies, villages_summary


# ---------------------------------------------------------------------------
# 6. CLI & Execution
# ---------------------------------------------------------------------------
def main() -> int:
    parser = argparse.ArgumentParser(description="Pre-build Semeru corridor NetworkX graph and MAGMA my-location cache.")
    parser.add_argument("--offline", action="store_true", help="Skip live MAGMA my-location HTTP calls and use deterministic local geological fallback profiles.")
    parser.add_argument("--reuse-profiles", action="store_true", help="Reuse previously pre-cached MAGMA my-location profiles from data/semeru_assets.json while rebuilding NetworkX graph metrics.")
    parser.add_argument("--reuse-geometry", action="store_true", help="Reuse previously snapped OSRM road polylines from data/semeru_graph.json.")
    parser.add_argument("--probe", action="store_true", help="Run a single live GET /api/public/geohazard/my-location check and print the JSON structure.")
    parser.add_argument("--probe-lat", type=float, default=-8.2573, help="Latitude for --probe")
    parser.add_argument("--probe-lng", type=float, default=112.9779, help="Longitude for --probe")
    args = parser.parse_args()

    if args.probe:
        with httpx.Client(headers={"Accept": "application/json", "User-Agent": "LokaSiaga-PreBuild/1.0"}) as client:
            payload = fetch_my_location_with_backoff(client, args.probe_lat, args.probe_lng)
            print(json.dumps(payload, indent=2, ensure_ascii=False))
        return 0 if payload is not None else 1

    reused_edge_geometries: dict[tuple[str, str], list[list[float]]] | None = None
    existing_graph_path = DATA_DIR / "semeru_graph.json"
    if args.reuse_geometry and existing_graph_path.exists():
        existing_graph = json.loads(existing_graph_path.read_text(encoding="utf-8"))
        reused_edge_geometries = {
            (e["from"], e["to"]): e["geometry"]
            for e in existing_graph.get("edges", [])
            if isinstance(e.get("geometry"), list) and len(e["geometry"]) >= 2
        }

    print(f"[build_data] Building NetworkX graph for {len(VITAL_ASSETS)} vital assets and {len(VILLAGES)} villages...")
    G, nodes_out, adjacency, edges_out = build_corridor_graph(
        fetch_road_geometries=not args.offline,
        reused_edge_geometries=reused_edge_geometries,
    )
    betweenness_map, dependencies_map, villages_summary = compute_networkx_metrics(G)

    now_iso = datetime.now(timezone.utc).isoformat()
    assets_out: list[dict[str, Any]] = []
    live_hits = 0
    fallback_hits = 0

    existing_profiles: dict[str, dict[str, Any]] = {}
    existing_assets_path = DATA_DIR / "semeru_assets.json"
    if args.reuse_profiles and existing_assets_path.exists():
        existing_doc = json.loads(existing_assets_path.read_text(encoding="utf-8"))
        for item in existing_doc.get("assets", []):
            if "asset_id" in item and "hazard_profile" in item:
                existing_profiles[item["asset_id"]] = item["hazard_profile"]

    with httpx.Client(headers={"Accept": "application/json", "User-Agent": "LokaSiaga-PreBuild/1.0"}) as client:
        for idx, asset in enumerate(VITAL_ASSETS):
            aid = asset["asset_id"]
            fallback = asset["fallback_profile"]
            profile_source = "local_geological_fallback"
            profile = dict(fallback)
            cached_at_val = now_iso

            if args.reuse_profiles and aid in existing_profiles:
                reused = existing_profiles[aid]
                profile = {
                    "volcano_indga": reused["volcano_indga"],
                    "has_lahar_advisory": reused["has_lahar_advisory"],
                    "ground_movement_risk": reused["ground_movement_risk"],
                    "earthquake_risk": reused["earthquake_risk"],
                    "tsunami_risk": reused["tsunami_risk"],
                }
                if "magma_meta" in reused:
                    profile["magma_meta"] = reused["magma_meta"]
                profile_source = reused.get("profile_source", "magma_my_location_live")
                cached_at_val = reused.get("cached_at", now_iso)
                if profile_source == "magma_my_location_live":
                    live_hits += 1
                else:
                    fallback_hits += 1
            elif not args.offline:
                if idx > 0:
                    time.sleep(REQUEST_INTERVAL_SECONDS)
                payload = fetch_my_location_with_backoff(client, asset["lat"], asset["lng"])
                if payload is not None:
                    profile = parse_my_location_response(payload)
                    profile_source = "magma_my_location_live"
                    live_hits += 1
                    print(
                        f"  [{idx + 1:02d}/{len(VITAL_ASSETS)}] LIVE   {aid}: "
                        f"indga={profile['volcano_indga']}, lahar={profile['has_lahar_advisory']}, "
                        f"gm={profile['ground_movement_risk']}, eq={profile['earthquake_risk']}, ts={profile['tsunami_risk']}",
                        flush=True,
                    )
                else:
                    fallback_hits += 1
                    print(f"  [{idx + 1:02d}/{len(VITAL_ASSETS)}] FALLBK {aid}", flush=True)
            else:
                fallback_hits += 1

            profile = apply_corridor_profile_floor(aid, profile, fallback)
            dep_villages, dep_pop = dependencies_map[aid]
            hazard_profile_out: dict[str, Any] = {
                "volcano_indga": profile["volcano_indga"],
                "has_lahar_advisory": profile["has_lahar_advisory"],
                "ground_movement_risk": profile["ground_movement_risk"],
                "earthquake_risk": profile["earthquake_risk"],
                "tsunami_risk": profile["tsunami_risk"],
                "profile_source": profile_source,
                "cached_at": cached_at_val,
            }
            if "magma_meta" in profile:
                hazard_profile_out["magma_meta"] = profile["magma_meta"]

            assets_out.append({
                "asset_id": aid,
                "name": asset["name"],
                "sector": asset["sector"],
                "district": asset["district"],
                "lat": asset["lat"],
                "lng": asset["lng"],
                "graph_node_id": f"asset_{aid}",
                "osm_node_id": asset["osm_node_id"],
                "betweenness_score": betweenness_map[aid],
                "structural_vulnerability": "belum_diisi_pu",
                "dependent_villages": dep_villages,
                "dependent_pop": dep_pop,
                "inspection_status": "perlu_inspeksi",
                "hazard_profile": hazard_profile_out,
            })

    DATA_DIR.mkdir(parents=True, exist_ok=True)

    semeru_assets_doc = {
        "generated_at": now_iso,
        "corridor": "Gunung Semeru - Lumajang - Malang (Jawa Timur)",
        "source_my_location": f"{MAGMA_BASE_URL}{MY_LOCATION_PATH}",
        "request_interval_seconds": REQUEST_INTERVAL_SECONDS,
        "asset_count": len(assets_out),
        "live_my_location_hits": live_hits,
        "fallback_my_location_hits": fallback_hits,
        "assets": assets_out,
    }

    semeru_graph_doc = {
        "generatedAt": now_iso,
        "corridor": "Gunung Semeru - Lumajang - Malang (Jawa Timur)",
        "primaryHubNode": PRIMARY_HUB_NODE,
        "primaryHubName": "RSUD dr. Haryoto Lumajang",
        "detourIsolationDeltaKm": DETOUR_ISOLATION_DELTA_KM,
        "detourIsolationRatio": DETOUR_ISOLATION_RATIO,
        "nodeCount": len(nodes_out),
        "edgeCount": len(edges_out),
        "nodes": nodes_out,
        "adjacency": adjacency,
        "edges": edges_out,
        "villages": villages_summary,
    }

    hazard_zones_doc = {
        "generatedAt": now_iso,
        "corridor": "Gunung Semeru - Lumajang - Malang (Jawa Timur)",
        "source": "MAGMA Indonesia, PVMBG (Pre-cached KRB & Rekomendasi Semeru)",
        "zones": [
            {
                **z,
                "polygon": build_circle_polygon(z["centerLat"], z["centerLng"], z["radiusKm"]),
            }
            for z in HAZARD_ZONES_SPEC
        ],
    }

    (DATA_DIR / "semeru_assets.json").write_text(json.dumps(semeru_assets_doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (DATA_DIR / "semeru_graph.json").write_text(json.dumps(semeru_graph_doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (DATA_DIR / "hazard_zones_semeru.json").write_text(json.dumps(hazard_zones_doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(
        f"[build_data] Exported {len(assets_out)} assets ({live_hits} live, {fallback_hits} fallback), "
        f"{len(nodes_out)} graph nodes, {len(edges_out)} edges, {len(hazard_zones_doc['zones'])} hazard zones."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
