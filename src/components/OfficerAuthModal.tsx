"use client";

import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import {
  clearBlankNoteLabel, inspectionStatusLabels, loginOfficer, logoutOfficer, officerPhotoAccept, OfficerRequestError,
  updateOfficerAsset, type OfficerSession,
} from "./officer-requests";
import type { PriorityAssetItem } from "./types";

export { OfficerRequestError, resetOfficerDemo, type OfficerSession } from "./officer-requests";

export interface OfficerAuthModalProps {
  open: boolean;
  session: OfficerSession | null;
  asset: PriorityAssetItem | null;
  onClose: () => void;
  onSessionChange: (session: OfficerSession | null) => void;
  onMutation: () => void;
}

const focusClass = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-p3-fg";
const fieldClass = `w-full min-h-11 rounded-lg border border-border-strong bg-card px-3 py-2 text-ink-primary ${focusClass}`;
const buttonClass = `min-h-11 rounded-full px-4 text-sm font-semibold disabled:opacity-60 ${focusClass}`;

export function OfficerAuthModal({ open, ...props }: OfficerAuthModalProps) {
  return open ? <OpenOfficerDialog {...props} /> : null;
}

function OpenOfficerDialog({ session, asset, onClose, onSessionChange, onMutation }: Omit<OfficerAuthModalProps, "open">) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = useId();
  const editing = Boolean(session && asset);
  const title = !session ? "Login petugas" : editing ? "Ubah status inspeksi" : "Sesi petugas";

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const form = new FormData(event.currentTarget);
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      if (!session) {
        const confirmed = await loginOfficer(String(form.get("username") ?? ""), String(form.get("password") ?? ""));
        onSessionChange(confirmed);
        if (!asset) onClose();
      } else if (asset) {
        const photo = form.get("photo");
        await updateOfficerAsset(session, asset.asset_id, String(form.get("status") ?? ""),
          String(form.get("note") ?? ""), photo instanceof File && photo.name ? photo : null,
          form.get("clearBlankNote") === "yes");
        onMutation();
        onClose();
      } else {
        await logoutOfficer(session);
        onSessionChange(null);
        onClose();
      }
    } catch (error) {
      if (error instanceof OfficerRequestError) {
        if (session && error.status === 401) onSessionChange(null);
        setError(error.message);
      } else {
        setError("Permintaan tidak dapat diselesaikan. Coba lagi.");
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
      onCancel={(event) => {
        event.preventDefault();
        if (!submitting.current) onClose();
      }}
      className="no-print ops-scroll m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border border-border-subtle bg-card text-ink-primary shadow-xl backdrop:bg-topbar/60"
    >
      <header className="border-b border-border-subtle bg-panel px-5 py-4 sm:px-6">
        <p className="text-xs font-semibold tracking-wide text-ink-secondary">POSKO / PETUGAS</p>
        <h2 id={`${id}-title`} className="mt-1 text-xl font-semibold tracking-tight">{title}</h2>
        <p id={`${id}-description`} className="mt-1 text-sm wrap-break-word text-ink-secondary">
          {editing && asset ? asset.name : session
            ? `Masuk sebagai ${session.username}.`
            : "Masuk dengan akun petugas untuk memperbarui hasil inspeksi."}
        </p>
      </header>

      <form key={!session ? "login" : asset ? `status-${asset.asset_id}` : "account"}
        method="post" onSubmit={submit} aria-busy={busy} className="space-y-4 px-5 py-5 sm:px-6">
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          {!session ? (
            <>
              <div className="space-y-1.5">
                <label htmlFor={`${id}-username`} className="block text-sm font-medium">Nama pengguna</label>
                <input id={`${id}-username`} name="username" autoComplete="username" autoFocus
                  required maxLength={64} className={fieldClass} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor={`${id}-password`} className="block text-sm font-medium">Kata sandi</label>
                <input id={`${id}-password`} name="password" type="password" autoComplete="current-password"
                  required maxLength={72} className={fieldClass} />
              </div>
            </>
          ) : asset ? (
            <>
              <div className="space-y-1.5">
                <label htmlFor={`${id}-status`} className="block text-sm font-medium">Status inspeksi</label>
                <select id={`${id}-status`} name="status" autoFocus required defaultValue={asset.inspection_status} className={fieldClass}>
                  {Object.entries(inspectionStatusLabels).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor={`${id}-note`} className="block text-sm font-medium">Catatan (opsional)</label>
                <textarea id={`${id}-note`} name="note" rows={3} maxLength={300}
                  aria-describedby={`${id}-note-hint`} className={fieldClass} />
                <p id={`${id}-note-hint`} className="text-sm text-ink-secondary">
                  Maksimal 300 karakter. Catatan baru menggantikan catatan sebelumnya. Jika kolom kosong, konfirmasi penghapusan untuk menyimpan.
                </p>
                <label htmlFor={`${id}-clear-note`} className="flex min-h-11 cursor-pointer items-start gap-2 py-2 text-sm font-medium">
                  <input id={`${id}-clear-note`} name="clearBlankNote" type="checkbox" value="yes"
                    className={`mt-0.5 size-4 shrink-0 accent-topbar ${focusClass}`} />
                  {clearBlankNoteLabel}
                </label>
              </div>
              <div className="space-y-1.5">
                <label htmlFor={`${id}-photo`} className="block text-sm font-medium">Foto bukti (opsional)</label>
                <input id={`${id}-photo`} name="photo" type="file" accept={officerPhotoAccept}
                  aria-describedby={`${id}-photo-hint`}
                  className={`${fieldClass} text-sm file:mr-2 file:rounded-md file:border-0 file:bg-panel file:px-2 file:py-1 file:text-ink-primary`} />
                <p id={`${id}-photo-hint`} className="text-sm text-ink-secondary">
                  Satu foto JPEG, PNG, atau WebP, maksimal 2 MB.
                  {asset.evidence_photo_url && " Tanpa foto baru, foto sebelumnya tetap tersimpan."}
                </p>
              </div>
            </>
          ) : null}
        </fieldset>

        {error && <p role="alert" className="rounded-lg border border-p1-border bg-p1-bg px-3 py-2 text-sm text-p1-fg">{error}</p>}

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy}
            className={`${buttonClass} border border-border-strong bg-card text-ink-primary enabled:hover:bg-panel`}>
            Tutup
          </button>
          <button type="submit" disabled={busy}
            className={`${buttonClass} bg-topbar text-white enabled:hover:bg-slate-800`}>
            {!session ? busy ? "Memeriksa akun..." : "Masuk"
              : editing ? busy ? "Menyimpan..." : "Simpan status"
              : busy ? "Mengakhiri sesi..." : "Keluar"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
