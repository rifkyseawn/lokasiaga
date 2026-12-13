import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PublicVillageView } from "../src/components/PublicVillageView";
import {
  createLatestRequest,
  selectUsableRoute,
  submitRoadSignal,
  watchPublicGps,
} from "../src/components/public-workflow";
import type { ApiMeta, RoutePayload, ZoneCheckData } from "../src/components/types";

const route: RoutePayload = {
  reachable: true, distance_km: 2, origin_node: "village", target_node: "shelter",
  target_name: "Posko", path_names: [], avoided_asset_ids: [], notice: "Ikuti arahan petugas.",
  geojson: {
    type: "Feature",
    geometry: { type: "LineString", coordinates: [[113, -8], [113.01, -8.01]] },
    properties: {
      startNode: "village", targetNode: "shelter", targetName: "Posko", distanceKm: 2,
      reachable: true, avoidedAssets: [],
    },
  },
};

const zone: ZoneCheckData = {
  in_hazard_zone: false, coverage: "di_luar_cakupan_demo", matched_zones: [],
  zone_source: "demo", zone_method: "pendekatan_radius_demo", official_warning: null,
  escape_route: null, notice: "Di luar zona tidak berarti aman.", simulation_banner: null,
};

const meta: ApiMeta = {
  source: "MAGMA Indonesia, PVMBG", weather_source: "Open-Meteo (CC BY 4.0)",
  released_at: null, fetched_at: null, is_stale: true, is_simulation: false,
  disclaimer: "Bukan kanal peringatan resmi PVMBG.",
};

function fakeGps() {
  let success: PositionCallback | undefined;
  let failure: PositionErrorCallback | null | undefined;
  const geolocation: Pick<Geolocation, "watchPosition" | "clearWatch"> = {
    watchPosition: vi.fn<Geolocation["watchPosition"]>((onSuccess, onError) => {
      success = onSuccess;
      failure = onError;
      return 0;
    }),
    clearWatch: vi.fn(),
  };
  return {
    geolocation,
    position: (latitude = -8.18, accuracy = 20) => {
      const coords = { latitude, longitude: 113.02, accuracy, heading: 0, altitude: null, altitudeAccuracy: null, speed: null };
      const timestamp = Date.now();
      success?.({ coords: { ...coords, toJSON: () => coords }, timestamp, toJSON: () => ({ coords, timestamp }) });
    },
    error: (code: number) => failure?.({ code, message: "", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("public route workflow", () => {
  it("selects the first reachable route with drawable GeoJSON", () => {
    const onePoint: RoutePayload = { ...route, geojson: {
      ...route.geojson!, geometry: { type: "LineString", coordinates: [[113, -8]] },
    } };
    const unreachable = { ...route, reachable: false };
    expect(selectUsableRoute(undefined, unreachable, { ...route, geojson: null }, onePoint, route)).toBe(route);
    expect(selectUsableRoute(unreachable, onePoint, null)).toBeNull();
  });

  it("aborts stale request owners on replacement and cancel without blocking a new owner", () => {
    const latest = createLatestRequest();
    const first = latest.begin();
    const replacement = latest.begin();
    expect(first.signal.aborted).toBe(true);
    expect(replacement.signal.aborted).toBe(false);
    latest.cancel();
    latest.cancel();
    expect(replacement.signal.aborted).toBe(true);
    expect(latest.begin().signal.aborted).toBe(false);
  });
});

describe("public road signal", () => {
  it("sends the same-origin structured signal and accepts an unverified receipt", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: { verified: false } }, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(submitRoadSignal("bridge-1")).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/public/road-signal", expect.objectContaining({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ asset_id: "bridge-1", signal_type: "jalan_terputus" }),
    }));
  });

  it.each([{ verified: true }, {}, null])("rejects a success response without a verified:false receipt (%j)", async (data) => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data })));
    await expect(submitRoadSignal("bridge-1")).rejects.toThrow(/konfirmasi/i);
  });

  it("surfaces the API error instead of treating the report as received", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({ data: { error: "Terlalu banyak permintaan." } }, { status: 429 }),
    ));
    await expect(submitRoadSignal("bridge-1")).rejects.toThrow("Terlalu banyak permintaan.");
  });

  it("gives actionable feedback when the network is unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(submitRoadSignal("bridge-1")).rejects.toThrow(/periksa koneksi/i);
  });
});

describe("public GPS", () => {
  it("filters poor fixes and throttles checks to the app's live zone endpoint", async () => {
    const gps = fakeGps();
    const onPosition = vi.fn();
    const onFeedback = vi.fn();
    const onUnavailable = vi.fn();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: zone, meta }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(Date, "now").mockReturnValue(10_000);
    const stop = watchPublicGps(gps.geolocation, { onPosition, onFeedback, onUnavailable });
    try {
      gps.position(-8.18, 200);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(onFeedback).toHaveBeenCalledWith(expect.stringMatching(/belum akurat/i));
      expect(onUnavailable).toHaveBeenCalledExactlyOnceWith();
      gps.position();
      gps.position(-8.19);
      expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
        "/api/public/zone-check?lat=-8.180000&lng=113.020000&simulate=false",
        expect.objectContaining({ cache: "no-store", signal: expect.any(AbortSignal) }),
      );
      await vi.waitFor(() => expect(onPosition).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        lat: -8.18, lng: 113.02, headingDeg: 0, inHazardZone: false,
      }), zone, meta));
      expect(onFeedback).toHaveBeenLastCalledWith(expect.stringMatching(/di luar cakupan/i));
      gps.position(-8.20);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(onUnavailable).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  it.each([
    ["an inaccurate fix", (gps: ReturnType<typeof fakeGps>) => gps.position(-8.18, 200)],
    ["a fix with invalid accuracy", (gps: ReturnType<typeof fakeGps>) => gps.position(-8.18, -1)],
    ["an out-of-range fix", (gps: ReturnType<typeof fakeGps>) => gps.position(-12)],
    ["a position-unavailable error", (gps: ReturnType<typeof fakeGps>) => gps.error(2)],
    ["a timeout", (gps: ReturnType<typeof fakeGps>) => gps.error(3)],
    ["permission denial", (gps: ReturnType<typeof fakeGps>) => gps.error(1)],
  ] as const)("invalidates the last result and blocks late publication after %s", async (_name, invalidate) => {
    const gps = fakeGps();
    const onPosition = vi.fn();
    const onUnavailable = vi.fn();
    const hazardZone = { ...zone, in_hazard_zone: true, coverage: "koridor_demo", escape_route: route };
    let finishPending!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { finishPending = resolve; });
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: hazardZone, meta }))
      .mockReturnValueOnce(pending);
    vi.stubGlobal("fetch", fetchMock);
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
    const stop = watchPublicGps(gps.geolocation, { onPosition, onFeedback: vi.fn(), onUnavailable });
    try {
      gps.position();
      await vi.waitFor(() => expect(onPosition).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ lat: -8.18 }), hazardZone, meta,
      ));
      expect(onUnavailable).not.toHaveBeenCalled();
      now.mockReturnValue(15_000);
      gps.position(-8.19);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const signal = fetchMock.mock.calls[1][1]?.signal;

      invalidate(gps);
      finishPending(Response.json({ data: hazardZone, meta }));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(onPosition).toHaveBeenCalledTimes(1);
      expect(signal?.aborted).toBe(true);
      expect(onUnavailable).toHaveBeenCalledExactlyOnceWith();
    } finally {
      stop();
    }
  });

  it.each([
    ["a network error", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["an HTTP error", () => Promise.resolve(new Response(null, { status: 503 }))],
    ["an invalid zone response", () => Promise.resolve(Response.json({ data: null }))],
  ] as const)("invalidates the last result after %s and resumes checking on later fixes", async (_name, fail) => {
    const gps = fakeGps();
    const onPosition = vi.fn();
    const onFeedback = vi.fn();
    const onUnavailable = vi.fn();
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: zone, meta }))
      .mockImplementationOnce(fail)
      .mockResolvedValueOnce(Response.json({ data: zone, meta }));
    vi.stubGlobal("fetch", fetchMock);
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
    const stop = watchPublicGps(gps.geolocation, { onPosition, onFeedback, onUnavailable });
    try {
      gps.position();
      await vi.waitFor(() => expect(onPosition).toHaveBeenCalledTimes(1));
      now.mockReturnValue(15_000);
      gps.position(-8.19);
      await vi.waitFor(() => expect(onFeedback).toHaveBeenLastCalledWith(expect.stringMatching(/periksa koneksi/i)));
      expect(onUnavailable).toHaveBeenCalledExactlyOnceWith();
      expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(true);
      expect(onPosition).toHaveBeenCalledTimes(1);
      expect(gps.geolocation.clearWatch).not.toHaveBeenCalled();

      now.mockReturnValue(20_000);
      gps.position(-8.21);
      await vi.waitFor(() => expect(onPosition).toHaveBeenLastCalledWith(
        expect.objectContaining({ lat: -8.21 }), zone, meta,
      ));
      expect(onUnavailable).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  it("clears the watch and ignores stale responses even when fetch resolves after being aborted", async () => {
    const gps = fakeGps();
    const onPosition = vi.fn();
    const onFeedback = vi.fn();
    const requests: Array<{ signal: AbortSignal | null | undefined; resolve: (value: Response) => void }> = [];
    const fetchMock = vi.fn<typeof fetch>((_url, init) => new Promise((resolve) => {
      requests.push({ signal: init?.signal, resolve });
    }));
    vi.stubGlobal("fetch", fetchMock);
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
    const stop = watchPublicGps(gps.geolocation, { onPosition, onFeedback });
    gps.position();
    now.mockReturnValue(20_000);
    gps.position(-8.19);
    expect(requests[0].signal?.aborted).toBe(true);
    requests[1].resolve(Response.json({ data: zone }));
    await vi.waitFor(() => expect(onPosition).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ lat: -8.19 }), zone, null,
    ));

    now.mockReturnValue(30_000);
    gps.position(-8.2);
    stop();
    stop();
    expect(gps.geolocation.clearWatch).toHaveBeenCalledExactlyOnceWith(0);
    expect(requests[2].signal?.aborted).toBe(true);
    gps.position(-8.21);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    requests[0].resolve(Response.json({ data: zone }));
    requests[2].resolve(Response.json({ data: zone }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onPosition).toHaveBeenCalledTimes(1);
  });

  it("shows a timeout while retrying and stops when GPS permission is denied", () => {
    const gps = fakeGps();
    const onFeedback = vi.fn();
    const onPermissionDenied = vi.fn();
    const stop = watchPublicGps(gps.geolocation, { onPosition: vi.fn(), onFeedback, onPermissionDenied });
    gps.error(3);
    expect(onFeedback).toHaveBeenCalledWith(expect.stringMatching(/waktu/i));
    expect(gps.geolocation.clearWatch).not.toHaveBeenCalled();
    gps.error(1);
    expect(onFeedback).toHaveBeenLastCalledWith(expect.stringMatching(/izin lokasi/i));
    expect(onPermissionDenied).toHaveBeenCalledTimes(1);
    expect(gps.geolocation.clearWatch).toHaveBeenCalledExactlyOnceWith(0);
    stop();
  });

  it("renders opt-in before page-owned details and explains why offline saving is disabled", () => {
    const gps = fakeGps();
    vi.stubGlobal("navigator", { geolocation: gps.geolocation });
    const markup = renderToStaticMarkup(createElement(PublicVillageView, {
      children: "Detail rute desa",
      onPosition: vi.fn(),
      onUnavailable: vi.fn(),
      roadReportStatus: "Sinyal diterima, belum terverifikasi.",
    }));
    expect(gps.geolocation.watchPosition).not.toHaveBeenCalled();
    expect(markup).toMatch(/Aktifkan GPS[\s\S]*Detail rute desa/);
    expect(markup).toMatch(/<button[^>]*disabled[^>]*>Simpan Rute Offline<\/button>/);
    expect(markup).toContain("Muat rute desa saat online sebelum menyimpannya.");
    expect(markup).toContain("Sinyal diterima, belum terverifikasi.");
  });
});
