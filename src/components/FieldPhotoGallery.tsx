"use client";

import { useEffect, useState } from "react";
import { Camera, ChevronLeft, ChevronRight, Clock, ImageOff, Plus, UserCheck, X } from "lucide-react";
import { formatWibTimestamp } from "@/lib/format";
import { Badge, type BadgeVariant } from "./ui/badge";
import type { FieldPhotoItem, InspectionStatus, PriorityAssetItem } from "./types";

const STATUS_META: Record<InspectionStatus, { label: string; variant: BadgeVariant }> = {
  perlu_inspeksi: { label: "Perlu inspeksi", variant: "warning" },
  aman: { label: "Aman dilalui", variant: "safe" },
  ditutup: { label: "Ditutup petugas", variant: "critical" },
};

/**
 * Helper: ambil daftar foto lapangan terdeduplikasi dari sebuah aset (mendukung field_photos maupun fallback evidence_photo_url).
 */
export function resolveAssetFieldPhotos(asset: PriorityAssetItem | null | undefined): FieldPhotoItem[] {
  if (!asset) return [];
  const list = Array.isArray(asset.field_photos) ? asset.field_photos.filter((p) => Boolean(p?.url)) : [];
  if (list.length > 0) return list;
  if (asset.evidence_photo_url) {
    const match = asset.evidence_photo_url.match(/\/api\/uploads\/([0-9a-f-]+)/i);
    return [
      {
        uuid: match?.[1] ?? "latest",
        url: asset.evidence_photo_url,
        created_at: null,
        status: asset.inspection_status,
        note: null,
        updated_by: null,
      },
    ];
  }
  return [];
}

export interface FieldPhotoStripProps {
  asset: PriorityAssetItem;
  /** HANYA true untuk Petugas Posko yang sudah login & pada aset DB (Pasal 7.1: NOL upload publik/warga) */
  canUpload?: boolean;
  onOpenGallery: (asset: PriorityAssetItem, startIndex: number) => void;
  onUploadPhoto?: (asset: PriorityAssetItem) => void;
  maxVisible?: number;
  compact?: boolean;
}

export function FieldPhotoStrip({
  asset,
  canUpload = false,
  onOpenGallery,
  onUploadPhoto,
  maxVisible = 4,
  compact = false,
}: FieldPhotoStripProps) {
  const photos = resolveAssetFieldPhotos(asset);
  const [failedUrls, setFailedUrls] = useState<Set<string>>(() => new Set());

  const validPhotos = photos.filter((p) => !failedUrls.has(p.url));
  const visible = validPhotos.slice(0, maxVisible);
  const overflowCount = Math.max(0, validPhotos.length - maxVisible);

  const markFailed = (url: string) => {
    setFailedUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  return (
    <section
      aria-label={`Foto kondisi lapangan ${asset.name}`}
      className={compact ? "space-y-2" : "border-t border-slate-100 pt-4"}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Camera className="h-3.5 w-3.5 text-slate-500" strokeWidth={2} aria-hidden="true" />
          <h3 className={compact ? "text-xs font-semibold text-slate-900" : "text-[13px] font-semibold tracking-[-0.01em] text-slate-900"}>
            Foto Kondisi Lapangan
          </h3>
          {validPhotos.length > 0 && (
            <Badge variant="neutral" className="px-2 py-0 text-[10px] tabular-nums">
              {validPhotos.length} foto
            </Badge>
          )}
        </div>

        {canUpload && onUploadPhoto && asset.analysis_mode !== "hazard_radius" && (
          <button
            type="button"
            onClick={() => onUploadPhoto(asset)}
            className="inline-flex min-h-8 items-center gap-1 rounded-full bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white transition-[background-color,transform] duration-150 ease-out hover:bg-slate-800 active:scale-[0.98]"
          >
            <Plus className="h-3 w-3" strokeWidth={2.4} aria-hidden="true" />
            <span>Tambah Foto Lapangan</span>
          </button>
        )}
      </div>

      {validPhotos.length === 0 ? (
        <div className="mt-2 flex items-center gap-2.5 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs text-slate-500">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-slate-400 ring-1 ring-slate-200/80">
            <ImageOff className="h-3.5 w-3.5" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <p className="text-[11.5px] leading-snug text-slate-500">
            Belum ada foto lapangan dari petugas di titik ini.
          </p>
        </div>
      ) : (
        <div className="mt-2.5 grid grid-cols-4 gap-2">
          {visible.map((photo, index) => {
            const isOverflowTile = index === maxVisible - 1 && overflowCount > 0;
            return (
              <button
                key={photo.uuid}
                type="button"
                onClick={() => onOpenGallery(asset, index)}
                aria-label={`Lihat foto lapangan ${index + 1} dari ${validPhotos.length} untuk ${asset.name}`}
                className="group relative aspect-[4/3] overflow-hidden rounded-xl border border-slate-200/90 bg-slate-100 text-left transition-[transform,box-shadow] duration-150 ease-out hover:shadow-sm active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-p3-fg"
              >
                {/* Foto bukti disajikan via /api/uploads/[uuid] (same-origin JPEG nosniff) */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.url}
                  alt={`Foto lapangan ${asset.name} (${index + 1})`}
                  loading="lazy"
                  onError={() => markFailed(photo.url)}
                  className="h-full w-full object-cover transition-transform duration-150 ease-out group-hover:scale-[1.04]"
                />
                {isOverflowTile && (
                  <span className="absolute inset-0 flex items-center justify-center bg-slate-950/65 text-xs font-bold text-white tabular-nums">
                    +{overflowCount} foto
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

export interface FieldPhotoLightboxProps {
  asset: PriorityAssetItem | null;
  initialIndex?: number;
  /** HANYA true untuk Petugas Posko yang sudah login (Pasal 7.1) */
  canUpload?: boolean;
  onClose: () => void;
  onUploadPhoto?: (asset: PriorityAssetItem) => void;
}

export function FieldPhotoLightbox({
  asset,
  initialIndex = 0,
  canUpload = false,
  onClose,
  onUploadPhoto,
}: FieldPhotoLightboxProps) {
  const photos = resolveAssetFieldPhotos(asset);
  const [index, setIndex] = useState(initialIndex);

  useEffect(() => {
    setIndex(Math.min(Math.max(0, initialIndex), Math.max(0, photos.length - 1)));
  }, [asset?.asset_id, initialIndex, photos.length]);

  useEffect(() => {
    if (!asset) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      } else if (event.key === "ArrowRight" && photos.length > 1) {
        setIndex((cur) => (cur + 1) % photos.length);
      } else if (event.key === "ArrowLeft" && photos.length > 1) {
        setIndex((cur) => (cur - 1 + photos.length) % photos.length);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [asset, photos.length, onClose]);

  if (!asset || photos.length === 0) return null;

  const activePhoto = photos[Math.min(index, photos.length - 1)] ?? photos[0];
  const statusInfo = STATUS_META[activePhoto.status] ?? STATUS_META.perlu_inspeksi;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Galeri Foto Kondisi Lapangan: ${asset.name}`}
      onClick={onClose}
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-xs sm:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="ui-popover-enter flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700/70 bg-white shadow-2xl"
      >
        {/* Header Lightbox */}
        <header className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant={asset.priority === "P1" ? "critical" : asset.priority === "P2" ? "warning" : "info"}>
                {asset.priority}
              </Badge>
              <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                Foto {index + 1} / {photos.length}
              </span>
            </div>
            <h2 className="mt-1 truncate text-sm font-semibold text-slate-950 sm:text-[15px]">
              {asset.name}
            </h2>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {canUpload && onUploadPhoto && asset.analysis_mode !== "hazard_radius" && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onUploadPhoto(asset);
                }}
                className="inline-flex min-h-9 items-center gap-1 rounded-full bg-slate-900 px-3 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                <span className="hidden sm:inline">Tambah Foto</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup galeri foto"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-200/80 hover:text-slate-950"
            >
              <X className="h-4.5 w-4.5" strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Stage Foto Utama */}
        <div className="relative flex min-h-[240px] flex-1 items-center justify-center overflow-hidden bg-slate-950">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={activePhoto.uuid}
            src={activePhoto.url}
            alt={`Foto kondisi lapangan ${asset.name} (${index + 1} dari ${photos.length})`}
            className="max-h-[56dvh] w-full object-contain"
          />

          {photos.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => setIndex((cur) => (cur - 1 + photos.length) % photos.length)}
                aria-label="Foto sebelumnya"
                className="absolute top-1/2 left-3 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-slate-950/75 text-white ring-1 ring-white/20 transition-colors hover:bg-slate-950"
              >
                <ChevronLeft className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setIndex((cur) => (cur + 1) % photos.length)}
                aria-label="Foto berikutnya"
                className="absolute top-1/2 right-3 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-slate-950/75 text-white ring-1 ring-white/20 transition-colors hover:bg-slate-950"
              >
                <ChevronRight className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </>
          )}
        </div>

        {/* Metadata Foto Petugas + Filmstrip */}
        <div className="space-y-3 border-t border-slate-200 bg-white px-4 py-3.5 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={statusInfo.variant}>{statusInfo.label}</Badge>
              <span className="inline-flex items-center gap-1 text-slate-600 tabular-nums">
                <Clock className="h-3.5 w-3.5 text-slate-400" strokeWidth={2} aria-hidden="true" />
                <span>{activePhoto.created_at ? formatWibTimestamp(activePhoto.created_at) : "Waktu belum tercatat"}</span>
              </span>
            </div>
            {activePhoto.updated_by && (
              <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-slate-600">
                <UserCheck className="h-3.5 w-3.5 text-emerald-600" strokeWidth={2} aria-hidden="true" />
                <span>Petugas: {activePhoto.updated_by}</span>
              </span>
            )}
          </div>

          <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-700 ring-1 ring-slate-200/80">
            {activePhoto.note ? activePhoto.note : "Catatan lapangan petugas tidak diisi pada unggahan ini."}
          </p>

          {photos.length > 1 && (
            <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5">
              {photos.map((photo, idx) => (
                <button
                  key={photo.uuid}
                  type="button"
                  onClick={() => setIndex(idx)}
                  aria-label={`Pilih foto ${idx + 1}`}
                  aria-current={idx === index ? "true" : undefined}
                  className={`relative h-12 w-16 shrink-0 overflow-hidden rounded-lg border-2 transition-opacity ${
                    idx === index ? "border-slate-950 opacity-100" : "border-transparent opacity-60 hover:opacity-100"
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photo.url} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
