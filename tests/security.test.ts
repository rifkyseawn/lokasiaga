import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as reset } from "@/app/api/admin/reset-demo/route";
import { PATCH, runtime } from "@/app/api/assets/[id]/status/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { POST as signal } from "@/app/api/public/road-signal/route";
import { GET as checkZone } from "@/app/api/public/zone-check/route";
import { GET as getUpload } from "@/app/api/uploads/[uuid]/route";
import { createSessionToken, CSRF_COOKIE, generateCsrfToken, SESSION_COOKIE } from "@/lib/auth";
import { requestIp } from "@/lib/rate-limit";
import { deleteEvidencePhoto, MAX_PHOTO_BYTES, photoUuidSchema, readEvidencePhoto, validateAndSaveEvidencePhoto } from "@/lib/upload-security";

const mocks = vi.hoisted(() => ({
  cookies: new Map<string, string>(), sql: vi.fn(), insertSignal: vi.fn(), insertLog: vi.fn(),
  fetchMeta: vi.fn(async () => ({ fetchedAt: new Date(), releasedAt: "2026-12-11T08:00:00+07:00" })),
}));

vi.mock("next/headers", () => ({ cookies: async () => ({
  get: (name: string) => ({ value: mocks.cookies.get(name) }), set: (name: string, value: string) => mocks.cookies.set(name, value),
}) }));
vi.mock("@/lib/operations", async (importOriginal) => ({ ...await importOriginal<object>(), cachedMeta: mocks.fetchMeta }));
vi.mock("@/db", () => ({ db: {
  execute: mocks.sql,
  select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ sector: "pu_bridge" }] }) }) }),
  insert: () => ({ values: mocks.insertSignal }),
  transaction: async (run: (tx: unknown) => unknown) => run({
    execute: mocks.sql,
    select: () => ({ from: () => ({
      where: () => ({ for: async () => [{ inspectionStatus: "perlu_inspeksi", evidencePhotoUuid: null }] }),
      leftJoin: async () => [],
    }) }),
    update: () => ({ set: (values: Record<string, unknown>) => ({ where: () => ({ returning: async () => [{
      ...values, assetId: "bridge_gladak_perak", name: "Jembatan", sector: "pu_bridge", dependentVillages: "[]",
    }] }) }) }),
    insert: () => ({ values: mocks.insertLog }),
  }),
} }));

const server = "http://localhost:3000";
const id = "bridge_gladak_perak";
const param = () => ({ params: Promise.resolve({ id }) });
let uploadDir: string;

beforeEach(async () => {
  uploadDir = await mkdtemp(join(tmpdir(), "lokasiaga-evidence-"));
  vi.stubEnv("SESSION_SECRET", randomBytes(32).toString("hex"));
  vi.stubEnv("STORAGE_MODE", "local");
  vi.stubEnv("UPLOADS_DIR", uploadDir);
  vi.stubEnv("ALLOWED_ORIGIN", server);
  vi.stubEnv("DEMO_RESET_ENABLED", "false");
  vi.stubEnv("VERCEL", "");
  mocks.cookies.clear();
  mocks.sql.mockReset();
  mocks.sql.mockResolvedValue([]);
  mocks.insertLog.mockReset();
  mocks.insertSignal.mockReset();
  mocks.insertSignal.mockReturnValue({ returning: async () => [{ id: 1 }] });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(uploadDir, { force: true, recursive: true });
});

async function signIn() {
  const csrf = generateCsrfToken();
  mocks.cookies.set(CSRF_COOKIE, csrf);
  mocks.cookies.set(SESSION_COOKIE, await createSessionToken({ role: "operator", username: "petugas_uji" }, csrf));
  return csrf;
}

function statusRequest({ photo, csrf, origin = server, extra }: { photo?: File; csrf?: string; origin?: string; extra?: string } = {}) {
  const form = new FormData();
  form.set("status", "ditutup");
  if (photo) form.set("photo", photo);
  if (extra) form.set("other", extra);
  return new Request(`${server}/api/assets/${id}/status`, { method: "PATCH", body: form,
    headers: { Origin: origin, ...(csrf && { "X-CSRF-Token": csrf }) } });
}

function signalRequest(body: unknown = { asset_id: id, signal_type: "jalan_terputus" }) {
  return new Request(`${server}/api/public/road-signal`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

describe("Sprint 3 | autentikasi & pagar unggah", () => {
  it("PATCH di Node.js, menolak 401 sebelum membaca unggahan jika tidak login", async () => {
    expect(runtime).toBe("nodejs");
    const response = await PATCH(statusRequest(), param());
    expect(response.status).toBe(401);
    expect((await response.json()).meta.source).toBe("MAGMA Indonesia, PVMBG");
    expect(mocks.sql).not.toHaveBeenCalled();
  });

  it("reset tanpa sesi adalah 401; reset dengan sesi tetap harus dinyalakan eksplisit", async () => {
    const makeRequest = (csrf = "") => new Request(`${server}/api/admin/reset-demo`, {
      method: "POST", headers: { Origin: server, "X-CSRF-Token": csrf },
    });
    expect((await reset(makeRequest())).status).toBe(401);
    expect((await reset(makeRequest(await signIn()))).status).toBe(403);
    expect(mocks.sql).not.toHaveBeenCalled();
  });

  it("sesi login tanpa CSRF memberi 403", async () => {
    await signIn();
    expect((await PATCH(statusRequest(), param())).status).toBe(403);
  });

  it("menolak Origin asing walaupun sesi dan kedua token CSRF benar", async () => {
    expect((await PATCH(statusRequest({ csrf: await signIn(), origin: "https://example.test" }), param())).status).toBe(403);
  });

  it("cookie/header CSRF yang cocok tetapi bukan milik sesi tetap ditolak", async () => {
    await signIn();
    const csrf = generateCsrfToken();
    mocks.cookies.set(CSRF_COOKIE, csrf);
    const response = await logout(new Request(`${server}/api/auth/logout`, { method: "POST", headers: { Origin: server, "X-CSRF-Token": csrf } }));
    expect(response.status).toBe(403);
  });

  it("SVG eksplisit atau SVG dengan nama dan MIME JPEG memberi 415", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
    const csrf = await signIn();
    for (const file of [new File([svg], "gambar.svg", { type: "image/svg+xml" }), new File([svg], "gambar.jpg", { type: "image/jpeg" })]) {
      expect((await PATCH(statusRequest({ csrf, photo: file }), param())).status).toBe(415);
    }
    expect(await readdir(uploadDir)).toEqual([]);
  });

  it("foto lebih dari 2 MB memberi 413", async () => {
    const csrf = await signIn();
    const photo = new File([new Uint8Array(MAX_PHOTO_BYTES + 1)], "besar.jpg", { type: "image/jpeg" });
    expect((await PATCH(statusRequest({ csrf, photo }), param())).status).toBe(413);
    expect(await readdir(uploadDir)).toEqual([]);
  });

  it("JPEG valid disimpan dengan UUID baru, tanpa EXIF, dan disajikan sebagai JPEG nosniff", async () => {
    const input = await sharp({ create: { width: 1800, height: 20, channels: 3, background: "white" } }).withMetadata().jpeg().toBuffer();
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const photo = new File([new Uint8Array(input)], "asli.jpg", { type: "image/jpeg" });
    const response = await PATCH(statusRequest({ csrf: await signIn(), photo }), param());
    expect(response.status).toBe(200);
    const { data } = await response.json();
    const uuid = photoUuidSchema.parse(data.asset.evidence_photo_url.split("/").at(-1));
    expect(await readdir(uploadDir)).toEqual([`${uuid}.jpg`]);
    const metadata = await sharp(await readFile(join(uploadDir, `${uuid}.jpg`))).metadata();
    expect(metadata).toMatchObject({ format: "jpeg", width: 1600 });
    expect(metadata.exif).toBeUndefined();
    mocks.sql.mockResolvedValueOnce([{ found: 1 }]);
    const served = await getUpload(new Request(`${server}/api/uploads/${uuid}`), { params: Promise.resolve({ uuid }) });
    expect(served.headers.get("content-type")).toBe("image/jpeg");
    expect(served.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await served.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });

  it("storage Supabase memakai objek privat, UUID dan JPEG yang sudah dibersihkan", async () => {
    vi.stubEnv("STORAGE_MODE", "supabase");
    vi.stubEnv("SUPABASE_URL", "https://storage.example.test");
    const key = `sb_secret_${randomBytes(24).toString("hex")}`;
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", key);
    const fetchFake = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([1])))
      .mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal("fetch", fetchFake);
    const png = await sharp({ create: { width: 5, height: 5, channels: 3, background: "white" } }).png().toBuffer();
    const uuid = await validateAndSaveEvidencePhoto(new File([new Uint8Array(png)], "foto.png", { type: "image/png" }));
    const [url, options] = fetchFake.mock.calls[0];
    expect(url).toBe(`https://storage.example.test/storage/v1/object/evidence-photos/${uuid}.jpg`);
    expect(new Headers(options?.headers).get("apikey")).toBe(key);
    expect(new Headers(options?.headers).has("authorization")).toBe(false);
    const clean = await sharp(Buffer.from(options?.body as Uint8Array)).metadata();
    expect(clean.format).toBe("jpeg");
    await (await readEvidencePhoto(uuid)).arrayBuffer();
    expect(fetchFake.mock.calls[1][0]).toBe(`https://storage.example.test/storage/v1/object/authenticated/evidence-photos/${uuid}.jpg`);
    await deleteEvidencePhoto(uuid);
    expect(fetchFake.mock.calls[2]).toEqual([`https://storage.example.test/storage/v1/object/evidence-photos`,
      expect.objectContaining({ method: "DELETE", body: JSON.stringify({ prefixes: [`${uuid}.jpg`] }) })]);
  });

  it("kunci Supabase publishable ditolak sebelum menghubungi storage", async () => {
    vi.stubEnv("STORAGE_MODE", "supabase");
    vi.stubEnv("SUPABASE_URL", "https://storage.example.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", `sb_publishable_${randomBytes(16).toString("hex")}`);
    const fetchFake = vi.fn();
    vi.stubGlobal("fetch", fetchFake);
    await expect(readEvidencePhoto("00000000-0000-4000-8000-000000000000")).rejects.toMatchObject({ status: 503 });
    expect(fetchFake).not.toHaveBeenCalled();
  });

  it("segmen parent bukan UUID dan ditolak 400 sebelum membuka storage", async () => {
    const response = await getUpload(new Request(`${server}/api/uploads/test`), { params: Promise.resolve({ uuid: ".." }) });
    expect(response.status).toBe(400);
    expect(mocks.sql).not.toHaveBeenCalled();
  });

  it("UUID valid tanpa referensi foto juga tidak dibuka", async () => {
    const uuid = "00000000-0000-4000-8000-000000000000";
    expect((await getUpload(new Request(`${server}/api/uploads/${uuid}`), { params: Promise.resolve({ uuid }) })).status).toBe(404);
  });
});

describe("Sprint 3 | Zod & rate limit", () => {
  it("menolak koordinat ilegal, kosong, ganda dan parameter tambahan", async () => {
    for (const query of ["lat=90&lng=112", "lat=&lng=112", "lat=-8&lat=-7&lng=112", "lat=-8&lng=112&x=1"]) {
      expect((await checkZone(new Request(`${server}/api/public/zone-check?${query}`))).status).toBe(400);
    }
  });

  it("menolak properti tambahan pada multipart dan road-signal", async () => {
    expect((await PATCH(statusRequest({ csrf: await signIn(), extra: "tidak-dikenal" }), param())).status).toBe(400);
    mocks.sql.mockResolvedValueOnce([{ key: "ok" }]);
    expect((await signal(signalRequest({ asset_id: id, signal_type: "jalan_terputus", photo: "tidak-diizinkan" }))).status).toBe(400);
    expect(mocks.insertSignal).not.toHaveBeenCalled();
  });

  it("road-signal memberi 429 dan Retry-After saat counter bersama penuh", async () => {
    const dialect = new PgDialect();
    let attempts = 0;
    mocks.sql.mockImplementation(async (statement: SQL) => {
      const query = dialect.sqlToQuery(statement);
      if (query.sql.startsWith("DELETE")) return [];
      expect(query.sql).toContain("interval '60 seconds'");
      expect(query.params[1]).toBe(5);
      return ++attempts <= 5 ? [{ key: query.params[0] }] : [];
    });
    for (let i = 0; i < 5; i++) expect((await signal(signalRequest())).status).toBe(201);
    const response = await signal(signalRequest());
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(mocks.insertSignal).toHaveBeenCalledTimes(5);
  });

  it("proxy biasa tidak boleh memilih bucket limiter lewat header kiriman klien", () => {
    const request = new Request(server, { headers: { "x-forwarded-for": "192.0.2.1", "x-vercel-forwarded-for": "192.0.2.2" } });
    expect(requestIp(request)).toBe("shared-local");
    vi.stubEnv("VERCEL", "1");
    expect(requestIp(request)).toBe("192.0.2.2");
  });
});
