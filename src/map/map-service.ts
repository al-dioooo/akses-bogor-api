// Lapisan service Peta (ADR-0060): token Mapbox sementara untuk browser (ADR-0016) dan pencarian tempat untuk pemilih
// lokasi (ADR-0032), dengan galat penyedia yang diterjemahkan menjadi `{ galat, pesan }`.
import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../db/client.js";
import { HttpError } from "../http/errors.js";
import { placesNamed } from "../places/queries.js";
import { SearchQuotaError, type SearchPoint, type SearchResult } from "./search.js";
import type { MapToken } from "./token.js";

/** Token bersama dari `mapTokenSource`; 503 bila belum diatur, 502 bila Mapbox gagal. */
export async function issueMapToken(source: (() => Promise<MapToken>) | undefined, log: FastifyBaseLogger) {
  if (!source) throw new HttpError(503, "peta_belum_diatur", "Peta belum diatur di server.");
  try {
    return await source();
  } catch (error) {
    log.warn({ err: error }, "token Mapbox gagal dibuat");
    throw new HttpError(502, "peta_tidak_tersedia", "Peta sedang tidak bisa dimuat. Coba lagi sebentar lagi.");
  }
}

export type PlaceSearch = (query: string, near?: SearchPoint) => Promise<SearchResult[]>;

/** Lokasi AksesBogor bernama mirip, lalu hasil Mapbox Search Box. Kuota harian habis menjadi 503 `pencarian_penuh`. */
export async function searchPlaces(db: Db, search: PlaceSearch | undefined, q: string, near: SearchPoint | undefined, log: FastifyBaseLogger) {
  if (!search) throw new HttpError(503, "pencarian_belum_diatur", "Pencarian tempat belum diatur di server. Geser peta atau pakai lokasi Anda.");
  let results: SearchResult[];
  try {
    results = await search(q, near);
  } catch (error) {
    if (error instanceof SearchQuotaError) {
      throw new HttpError(503, "pencarian_penuh", "Pencarian tempat sudah mencapai batas hari ini. Geser peta atau pakai lokasi Anda.");
    }
    log.warn({ err: error }, "pencarian Mapbox gagal");
    throw new HttpError(502, "pencarian_gagal", "Pencarian tempat sedang gangguan. Coba lagi, atau geser peta.");
  }
  return { places: await placesNamed(db, q), results };
}
