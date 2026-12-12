import { z } from "zod";
import { magmaResponse } from "./magma-response";

export const assetId = z.string().max(100).regex(/^[a-z0-9][a-z0-9_-]*$/i);
export const sector = z.enum(["pu_bridge", "health_facility", "pln_substation", "rail_airport"]);
export const status = z.enum(["perlu_inspeksi", "aman", "ditutup"]);
export const empty = z.strictObject({});
export const simulationBanner = "MODE SIMULASI / LATIHAN POSKO - BUKAN DATA LIVE PVMBG";
export const routeNotice = "Rute berdasarkan graf koridor, bukan konfirmasi akses lapangan. Ikuti arahan petugas setempat.";

export class ApiError extends Error {
  constructor(public status: number, message: string, public headers?: HeadersInit) {
    super(message);
  }
}

type ResponseMeta = NonNullable<Parameters<typeof magmaResponse>[1]>;

export async function handle(action: () => Promise<Response>, meta?: ResponseMeta) {
  try {
    return await action();
  } catch (error) {
    if (error instanceof ApiError) {
      const response = magmaResponse({ error: error.message }, { ...meta, status: error.status });
      new Headers(error.headers).forEach((value, key) => response.headers.set(key, value));
      return response;
    }
    if (error instanceof z.ZodError) {
      return magmaResponse({ error: "Input tidak valid.", fields: error.issues.map((issue) => issue.path.join(".")) },
        { ...meta, status: 400 });
    }
    return magmaResponse({ error: "Layanan sementara tidak tersedia." }, { ...meta, status: 503 });
  }
}

export function query<T>(request: Request, schema: z.ZodType<T>) {
  return fields(new URL(request.url).searchParams, schema);
}

function fields<T>(entries: Iterable<[string, unknown]>, schema: z.ZodType<T>) {
  const values: Record<string, unknown> = Object.create(null);
  for (const [key, value] of entries) {
    if (Object.hasOwn(values, key)) throw new ApiError(400, "Parameter ganda tidak diizinkan.");
    values[key] = value;
  }
  return schema.parse(values);
}

async function limitedBody(request: Request, maxBytes: number) {
  const declared = request.headers.get("content-length");
  if (declared !== null && !/^\d+$/.test(declared)) throw new ApiError(400, "Content-Length tidak valid.");
  if (declared !== null && Number(declared) > maxBytes) throw new ApiError(413, "Ukuran permintaan melebihi batas.");
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          void reader.cancel().catch(() => {});
          throw new ApiError(413, "Ukuran permintaan melebihi batas.");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  return new Uint8Array(Buffer.concat(chunks, size));
}

export async function json<T>(request: Request, schema: z.ZodType<T>, allowEmpty = false) {
  if (allowEmpty && request.body === null) return schema.parse({});
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ApiError(415, "Gunakan application/json.");
  }
  const bytes = await limitedBody(request, 8192);
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new ApiError(400, "JSON tidak valid.");
  }
  return schema.parse(data);
}

export async function multipart<T>(request: Request, schema: z.ZodType<T>, maxBytes: number) {
  const type = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;/i.test(type)) throw new ApiError(415, "Gunakan multipart/form-data.");
  const bytes = await limitedBody(request, maxBytes);
  const form = await new Response(bytes, { headers: { "Content-Type": type } }).formData()
    .catch(() => { throw new ApiError(400, "Formulir tidak valid."); });
  return fields(form, schema);
}
