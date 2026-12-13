import type { ApiMeta, RoutePayload, UserGpsPosition, ZoneCheckData } from "./types";

export function selectUsableRoute(...routes: Array<RoutePayload | null | undefined>): RoutePayload | null {
  return routes.find((route) => {
    if (route?.reachable !== true || route.geojson?.type !== "Feature") return false;
    const line = route.geojson.geometry;
    return line?.type === "LineString" && Array.isArray(line.coordinates) && line.coordinates.length >= 2 &&
      line.coordinates.every((point) => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite));
  }) ?? null;
}

export function createLatestRequest(): { begin: () => AbortController; cancel: () => void } {
  let current: AbortController | null = null;
  return {
    begin() {
      const previous = current;
      const next = new AbortController();
      current = next;
      previous?.abort();
      return next;
    },
    cancel() {
      const previous = current;
      current = null;
      previous?.abort();
    },
  };
}

export async function submitRoadSignal(assetId: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch("/api/public/road-signal", {
      method: "POST",
      mode: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ asset_id: assetId, signal_type: "jalan_terputus" }),
    });
  } catch {
    throw new Error("Pengiriman sinyal jalan belum terkonfirmasi. Periksa koneksi internet Anda.");
  }

  const receipt: { data?: { error?: string; verified?: boolean } } | null = await response.json().catch(() => null);
  if (!response.ok) {
    const error = receipt?.data?.error;
    throw new Error(typeof error === "string" && error.trim()
      ? error
      : `Sinyal jalan gagal dikirim (HTTP ${response.status}). Coba lagi nanti.`);
  }
  if (receipt?.data?.verified !== false) {
    throw new Error("Konfirmasi penerimaan sinyal jalan tidak tersedia.");
  }
}

type PositionHandler = (position: UserGpsPosition, data: ZoneCheckData, meta: ApiMeta | null) => void;

const GPS_CHECK_INTERVAL_MS = 5_000;
const MAX_GPS_ACCURACY_METERS = 100;

export function watchPublicGps(
  geolocation: Pick<Geolocation, "watchPosition" | "clearWatch">,
  { onPosition, onFeedback, onPermissionDenied, onUnavailable }: {
    onPosition: PositionHandler;
    onFeedback: (message: string) => void;
    onPermissionDenied?: () => void;
    onUnavailable?: () => void;
  },
): () => void {
  const latest = createLatestRequest();
  let lastCheckAt = -Infinity;
  let stopped = false;
  let watchId: number | undefined;

  function stop() {
    if (stopped) return;
    stopped = true;
    latest.cancel();
    if (watchId !== undefined) geolocation.clearWatch(watchId);
  }

  function markUnavailable(message: string) {
    latest.cancel();
    onFeedback(message);
    onUnavailable?.();
  }

  async function checkPosition({ coords }: GeolocationPosition) {
    if (stopped) return;
    const { latitude: lat, longitude: lng, accuracy, heading } = coords;
    if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > MAX_GPS_ACCURACY_METERS) {
      markUnavailable("Lokasi GPS belum akurat. Coba pindah ke tempat terbuka.");
      return;
    }
    // Match the coordinate bounds accepted by the public zone-check endpoint.
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -11 || lat > 6 || lng < 95 || lng > 141) {
      markUnavailable("Lokasi GPS di luar cakupan pemeriksaan zona.");
      return;
    }

    const now = Date.now();
    if (now - lastCheckAt < GPS_CHECK_INTERVAL_MS) return;
    lastCheckAt = now;
    const { signal } = latest.begin();
    const params = new URLSearchParams({ lat: lat.toFixed(6), lng: lng.toFixed(6), simulate: "false" });
    let payload: { data?: ZoneCheckData; meta?: ApiMeta } | null;
    try {
      const response = await fetch(`/api/public/zone-check?${params}`, { cache: "no-store", mode: "same-origin", signal });
      if (signal.aborted) return;
      if (!response.ok) throw new Error();
      payload = await response.json();
      if (typeof payload?.data?.in_hazard_zone !== "boolean" || typeof payload.data.coverage !== "string" ||
          !Array.isArray(payload.data.matched_zones)) throw new Error();
    } catch {
      if (!signal.aborted) markUnavailable("Zona belum dapat diperiksa. Periksa koneksi; GPS tetap aktif.");
      return;
    }
    if (signal.aborted) return;
    const { data, meta } = payload;
    onFeedback(data.coverage === "di_luar_cakupan_demo"
      ? "Lokasi di luar cakupan demo. Ini tidak berarti lokasi aman."
      : data.coverage === "nasional_pvmbg" || data.coverage === "nasional_cache"
        ? "Posisi GPS dan profil 4 bencana nasional PVMBG diperbarui."
        : "Posisi GPS dan hasil pemeriksaan zona diperbarui.");
    onPosition({ lat, lng, headingDeg: heading, label: "Posisi GPS", inHazardZone: data.in_hazard_zone }, data, meta ?? null);
  }

  watchId = geolocation.watchPosition(
    (position) => { void checkPosition(position); },
    (error) => {
      if (stopped) return;
      if (error.code === error.PERMISSION_DENIED) {
        stop();
        markUnavailable("Izin lokasi ditolak. Izinkan akses lokasi di pengaturan browser, lalu aktifkan GPS lagi.");
        onPermissionDenied?.();
      } else if (error.code === error.TIMEOUT) {
        markUnavailable("Waktu tunggu GPS habis. Coba pindah ke tempat terbuka; GPS tetap aktif.");
      } else {
        markUnavailable("Lokasi belum tersedia. Pastikan layanan lokasi perangkat aktif.");
      }
    },
    { enableHighAccuracy: true, timeout: 12_000, maximumAge: 5_000 },
  );
  if (stopped) geolocation.clearWatch(watchId);
  return stop;
}
