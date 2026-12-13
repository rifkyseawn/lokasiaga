import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import sharp from "sharp";
import { z } from "zod";
import { ApiError } from "./api-input";

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
export const photoUuidSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const formats = new Set(["jpeg", "png", "webp"]);
const sharpOptions = { limitInputPixels: 25_000_000, failOn: "error" } as const;

function storage(uuid: string) {
  if (!photoUuidSchema.safeParse(uuid).success) throw new ApiError(400, "UUID foto tidak valid.");
  const mode = process.env.STORAGE_MODE || "local";
  const name = `${uuid}.jpg`;
  if (mode === "local") {
    const dir = process.env.UPLOADS_DIR || join(process.cwd(), "uploads");
    return { dir, file: join(dir, name) };
  }
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (mode !== "supabase" || !base || !key) throw new ApiError(503, "Penyimpanan foto belum dikonfigurasi.");
  if (key.startsWith("sb_publishable_")) throw new ApiError(503, "Penyimpanan foto membutuhkan kunci server Supabase.");
  const origin = new URL(base);
  if (origin.protocol !== "https:" || origin.username || origin.password) throw new ApiError(503, "URL penyimpanan tidak valid.");
  const headers: Record<string, string> = { apikey: key };
  if (!key.startsWith("sb_secret_")) headers.Authorization = `Bearer ${key}`;
  return { name, url: `${origin.origin}/storage/v1/object`, headers };
}

// Pagar 1: handler PATCH mewajibkan sesi petugas, Origin, dan CSRF sebelum membaca form.
export async function validateAndSaveEvidencePhoto(file: File): Promise<string> {
  // Pagar 2: batas berkas (handler juga membatasi ukuran request sebelum parsing).
  if (file.size === 0) throw new ApiError(400, "File foto kosong.");
  if (file.size > MAX_PHOTO_BYTES) throw new ApiError(413, "Ukuran foto melebihi batas 2 MB.");
  if (/\.svgz?$/i.test(file.name) || file.type.toLowerCase() === "image/svg+xml") {
    throw new ApiError(415, "Format wajib JPEG, PNG, atau WEBP.");
  }
  // Pagar 3: baca format sesungguhnya, bukan sekadar tipe MIME/ekstensi.
  const input = Buffer.from(await file.arrayBuffer());
  const metadata = await sharp(input, sharpOptions).metadata().catch(() => null);
  if (!metadata?.format || !formats.has(metadata.format)) throw new ApiError(415, "Format wajib JPEG, PNG, atau WEBP.");
  // Pagar 4: JPEG baru tanpa metadata asli, ukuran sisi maks. 1600 px.
  const jpeg = await sharp(input, sharpOptions).rotate().resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true }).toBuffer().catch(() => { throw new ApiError(415, "Foto tidak dapat diproses."); });
  // Pagar 5: identitas server acak, private storage, GET hanya sebagai JPEG nosniff.
  const uuid = randomUUID();
  const store = storage(uuid);
  if (store.file !== undefined) {
    await mkdir(store.dir, { recursive: true, mode: 0o700 });
    await writeFile(store.file, jpeg, { flag: "wx", mode: 0o600 });
  } else {
    const response = await fetch(`${store.url}/evidence-photos/${store.name}`, {
      method: "POST", headers: { ...store.headers, "Content-Type": "image/jpeg", "x-upsert": "false" },
      body: new Uint8Array(jpeg), redirect: "error", signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new ApiError(502, "Gagal menyimpan foto ke storage.");
  }
  return uuid;
}

export function evidencePhotoUrl(uuid: string | null | undefined) {
  return uuid && photoUuidSchema.safeParse(uuid).success ? `/api/uploads/${uuid}` : null;
}

export async function readEvidencePhoto(uuid: string) {
  const store = storage(uuid);
  const headers = { "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" };
  if (store.file !== undefined) {
    // Local uploads are mounted at runtime; do not package the writable directory.
    const file = await stat(/* turbopackIgnore: true */ store.file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") throw new ApiError(404, "Foto bukti tidak ditemukan.");
      throw error;
    });
    if (!file.isFile()) throw new ApiError(404, "Foto bukti tidak ditemukan.");
    return new Response(Readable.toWeb(createReadStream(/* turbopackIgnore: true */ store.file)) as ReadableStream, { headers });
  }
  const response = await fetch(`${store.url}/authenticated/evidence-photos/${store.name}`, {
    headers: store.headers, redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404) throw new ApiError(404, "Foto bukti tidak ditemukan.");
  if (!response.ok || !response.body) throw new ApiError(502, "Gagal membaca foto dari storage.");
  return new Response(response.body, { headers });
}

export async function deleteEvidencePhoto(uuid: string) {
  const store = storage(uuid);
  if (store.file !== undefined) {
    await rm(store.file, { force: true });
  } else {
    const response = await fetch(`${store.url}/evidence-photos`, {
      method: "DELETE", headers: { ...store.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: [store.name] }), redirect: "error", signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok && response.status !== 404) throw new ApiError(502, "Gagal menghapus foto dari storage.");
  }
}
