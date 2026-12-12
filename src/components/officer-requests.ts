import { z } from "zod";
import type { InspectionStatus } from "./types";

export interface OfficerSession {
  username: string;
  csrfToken: string;
}

export class OfficerRequestError extends Error {
  constructor(public readonly status: number | null, message: string) {
    super(message);
    this.name = "OfficerRequestError";
  }
}

export const inspectionStatusLabels = {
  perlu_inspeksi: "Perlu inspeksi",
  aman: "Aman",
  ditutup: "Ditutup",
} satisfies Record<InspectionStatus, string>;

const photoTypes = ["image/jpeg", "image/png", "image/webp"];
const photoFormatError = "Pilih foto berformat JPEG, PNG, atau WebP.";
export const officerPhotoAccept = photoTypes.join(",");
export const clearBlankNoteLabel = "Hapus catatan sebelumnya jika kolom kosong";

const credentialsInput = z.strictObject({
  username: z.string().trim().min(1, "Masukkan nama pengguna.")
    .max(64, "Nama pengguna maksimal 64 karakter."),
  password: z.string().min(1, "Masukkan kata sandi.")
    .refine((value) => new TextEncoder().encode(value).length <= 72, "Kata sandi maksimal 72 byte."),
});

const inspectionInput = z.strictObject({
  assetId: z.string().max(100, "Aset tidak valid.").regex(/^[a-z0-9][a-z0-9_-]*$/i, "Aset tidak valid."),
  status: z.enum(Object.keys(inspectionStatusLabels) as InspectionStatus[], "Pilih status inspeksi yang valid."),
  note: z.string().max(300, "Catatan maksimal 300 karakter.").trim(),
  photo: z.file().min(1, "File foto kosong.").max(2 * 1024 * 1024, "Ukuran foto maksimal 2 MB.")
    .mime(photoTypes, photoFormatError).refine((file) => !/\.svgz?$/i.test(file.name), photoFormatError).nullable(),
});

const invalidResponse = "Respons layanan petugas tidak valid. Coba lagi.";
const requestErrors: Partial<Record<number, string>> = {
  401: "Sesi petugas berakhir. Masuk kembali untuk melanjutkan.",
  403: "Permintaan tidak diizinkan.",
  429: "Terlalu banyak permintaan. Coba lagi nanti.",
};

async function requestOfficer(
  path: string, init: RequestInit, messages: Partial<Record<number, string>> = {},
): Promise<Record<string, unknown>> {
  const response = await fetch(path, { ...init, credentials: "same-origin", redirect: "error" }).catch(() => {
    throw new OfficerRequestError(null, "Tidak dapat menghubungi layanan petugas. Periksa koneksi dan coba lagi.");
  });
  if (!response.ok) {
    const message = messages[response.status] ?? requestErrors[response.status]
      ?? "Layanan petugas tidak dapat menyelesaikan permintaan. Coba lagi.";
    throw new OfficerRequestError(response.status, message);
  }

  const payload = await response.json().catch(() => null);
  const data: unknown = payload?.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new OfficerRequestError(null, invalidResponse);
  }
  return data as Record<string, unknown>;
}

export async function loginOfficer(username: string, password: string): Promise<OfficerSession> {
  const parsed = credentialsInput.safeParse({ username, password });
  if (!parsed.success) throw new OfficerRequestError(null, parsed.error.issues[0].message);

  const data = await requestOfficer("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(parsed.data),
  }, {
    400: "Periksa nama pengguna dan kata sandi.",
    401: "Nama pengguna atau kata sandi tidak valid.",
  });
  const confirmed = z.object({ user: z.object({ username: z.string().min(1).max(64) }),
    csrf_token: z.string().regex(/^[0-9a-f]{48}$/) }).safeParse(data);
  if (!confirmed.success) throw new OfficerRequestError(null, invalidResponse);
  return { username: confirmed.data.user.username, csrfToken: confirmed.data.csrf_token };
}

export async function logoutOfficer(session: OfficerSession): Promise<void> {
  const data = await requestOfficer("/api/auth/logout", {
    method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken }, body: "{}",
  });
  if (data.logged_out !== true) throw new OfficerRequestError(null, invalidResponse);
}

export async function updateOfficerAsset(
  session: OfficerSession, assetId: string, status: string, note: string, photo: File | null, clearBlankNote = false,
): Promise<void> {
  const parsed = inspectionInput.safeParse({ assetId, status, note, photo });
  if (!parsed.success) throw new OfficerRequestError(null, parsed.error.issues[0].message);
  if (!parsed.data.note && !clearBlankNote) {
    throw new OfficerRequestError(null, `Isi catatan atau centang "${clearBlankNoteLabel}".`);
  }

  const form = new FormData();
  form.set("status", parsed.data.status);
  // The handler clears the note when omitted, but keeps an existing photo when omitted.
  if (parsed.data.note) form.set("note", parsed.data.note);
  if (parsed.data.photo) form.set("photo", parsed.data.photo);

  const data = await requestOfficer(`/api/assets/${encodeURIComponent(parsed.data.assetId)}/status`, {
    method: "PATCH", headers: { "X-CSRF-Token": session.csrfToken }, body: form,
  }, {
    400: "Periksa status, catatan, dan foto yang dipilih.",
    404: "Aset tidak ditemukan. Muat ulang daftar aset.",
    413: "Ukuran foto maksimal 2 MB.",
    415: "Foto tidak dapat diproses. Pilih foto JPEG, PNG, atau WebP lain.",
  });
  const updated = z.object({ asset: z.object({ asset_id: z.string(), inspection_status: z.string() }) }).safeParse(data);
  if (!updated.success || updated.data.asset.asset_id !== assetId || updated.data.asset.inspection_status !== status) {
    throw new OfficerRequestError(null, invalidResponse);
  }
}

export async function resetOfficerDemo(session: OfficerSession): Promise<string | null> {
  const data = await requestOfficer("/api/admin/reset-demo", {
    method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken }, body: "{}",
  }, { 403: "Reset demo tidak diizinkan." });
  if (data.warning === null || (typeof data.warning === "string" && data.warning.length <= 200)) return data.warning;
  throw new OfficerRequestError(null, invalidResponse);
}
