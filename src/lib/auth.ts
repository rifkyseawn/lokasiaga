import { randomBytes, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { eq, isNotNull, sql } from "drizzle-orm";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { z } from "zod";
import { db } from "@/db";
import { assets, inspectionLogs, roadSignals, users } from "@/db/schema";
import { ApiError } from "./api-input";
import { deleteEvidencePhoto, photoUuidSchema } from "./upload-security";

export const SESSION_COOKIE = "lokasiaga_session";
export const CSRF_COOKIE = "lokasiaga_csrf";
const sessionSeconds = 12 * 60 * 60;
const roleSchema = z.enum(["operator", "admin"]);
const csrfSchema = z.string().regex(/^[0-9a-f]{48}$/);
const officerSchema = z.object({ username: z.string().min(1).max(64), role: roleSchema });
type Officer = z.infer<typeof officerSchema>;

function secret() {
  const value = process.env.SESSION_SECRET;
  if (!value || Buffer.byteLength(value) < 32 || value.startsWith("change_me")) {
    throw new ApiError(503, "Sesi petugas belum dikonfigurasi.");
  }
  return new TextEncoder().encode(value);
}

export function requireSameOrigin(request: Request) {
  const configured = process.env.ALLOWED_ORIGIN || (process.env.NODE_ENV !== "production" ? "http://localhost:3000" : "");
  if (!configured) throw new ApiError(503, "Origin petugas belum dikonfigurasi.");
  if (request.headers.get("origin") !== configured) throw new ApiError(403, "Origin tidak diizinkan.");
}

export function generateCsrfToken() {
  return randomBytes(24).toString("hex");
}

export async function createSessionToken(officer: Officer, csrf: string) {
  return new SignJWT({ ...officerSchema.parse(officer), csrf: csrfSchema.parse(csrf) })
    .setProtectedHeader({ alg: "HS256" }).setIssuer("lokasiaga").setAudience("lokasiaga-officer")
    .setIssuedAt().setExpirationTime(`${sessionSeconds}s`).sign(secret());
}

let dummyHash: Promise<string> | undefined;
export async function verifyOfficer(username: string, password: string): Promise<Officer> {
  secret();
  dummyHash ??= bcrypt.hash(randomBytes(32).toString("hex"), 12);
  const [[user], dummy] = await Promise.all([
    db.select().from(users).where(eq(users.username, username)).limit(1), dummyHash,
  ]);
  const valid = await bcrypt.compare(password, user?.passwordHash ?? dummy);
  const parsed = officerSchema.safeParse(user);
  if (!valid || !parsed.success) throw new ApiError(401, "Nama pengguna atau kata sandi tidak valid.");
  return parsed.data;
}

function cookieOptions() {
  const localHttp = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(process.env.ALLOWED_ORIGIN ?? "");
  return {
    path: "/", sameSite: "strict" as const,
    secure: process.env.COOKIE_SECURE === "true" ||
      (process.env.NODE_ENV === "production" && !(process.env.COOKIE_SECURE === "false" && localHttp && process.env.VERCEL !== "1")),
  };
}

export async function setOfficerSession(officer: Officer) {
  const csrf = generateCsrfToken();
  const token = await createSessionToken(officer, csrf);
  const store = await cookies();
  const options = { ...cookieOptions(), maxAge: sessionSeconds };
  store.set(SESSION_COOKIE, token, { ...options, httpOnly: true });
  store.set(CSRF_COOKIE, csrf, { ...options, httpOnly: false });
  return csrf;
}

export async function clearOfficerSession() {
  const store = await cookies();
  const options = { ...cookieOptions(), maxAge: 0 };
  store.set(SESSION_COOKIE, "", { ...options, httpOnly: true });
  store.set(CSRF_COOKIE, "", { ...options, httpOnly: false });
}

export async function requireOfficerWithCsrf(request: Request): Promise<Officer> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) throw new ApiError(401, "Wajib login petugas.");
  const key = secret();
  const session = await jwtVerify(token, key, {
    algorithms: ["HS256"], issuer: "lokasiaga", audience: "lokasiaga-officer", requiredClaims: ["exp", "iat"],
  }).then(({ payload }) => officerSchema.extend({ csrf: csrfSchema }).parse(payload))
    .catch(() => { throw new ApiError(401, "Sesi petugas tidak valid atau kedaluwarsa."); });
  requireSameOrigin(request);
  const csrfCookie = csrfSchema.safeParse(store.get(CSRF_COOKIE)?.value);
  const csrfHeader = csrfSchema.safeParse(request.headers.get("x-csrf-token"));
  if (!csrfCookie.success || !csrfHeader.success ||
      !timingSafeEqual(Buffer.from(csrfCookie.data), Buffer.from(csrfHeader.data)) ||
      !timingSafeEqual(Buffer.from(csrfCookie.data), Buffer.from(session.csrf))) {
    throw new ApiError(403, "Token CSRF tidak cocok.");
  }
  return { username: session.username, role: session.role };
}

// Serializes reset and inspection edits, including their photo references, across instances.
export const inspectionLock = sql`SELECT pg_advisory_xact_lock(902031)`;

export async function resetDemoState() {
  if (process.env.DEMO_RESET_ENABLED !== "true") throw new ApiError(403, "Reset hanya diaktifkan pada database demo.");
  const result = await db.transaction(async (tx) => {
    await tx.execute(inspectionLock);
    const existing = await tx.select({ uuid: assets.evidencePhotoUuid }).from(assets).where(isNotNull(assets.evidencePhotoUuid));
    const reset = await tx.update(assets).set({ inspectionStatus: "perlu_inspeksi", inspectionNote: null,
      evidencePhotoUuid: null, statusUpdatedAt: null, statusUpdatedBy: null })
      .returning({ id: assets.assetId });
    const signals = await tx.delete(roadSignals).returning({ id: roadSignals.id });
    const logs = await tx.delete(inspectionLogs).returning({ uuid: inspectionLogs.evidencePhotoUuid });
    return { reset, signals, logs, existing };
  });
  const photos = [...new Set([...result.logs, ...result.existing].flatMap(({ uuid }) =>
    uuid && photoUuidSchema.safeParse(uuid).success ? [uuid] : []))];
  let failed = 0;
  for (let i = 0; i < photos.length; i += 5) {
    const batch = await Promise.allSettled(photos.slice(i, i + 5).map(deleteEvidencePhoto));
    failed += batch.filter((entry) => entry.status === "rejected").length;
  }
  return {
    assets_reset: result.reset.length, road_signals_deleted: result.signals.length, inspection_logs_deleted: result.logs.length,
    photos_deleted: photos.length - failed, photos_cleanup_failed: failed,
  };
}
