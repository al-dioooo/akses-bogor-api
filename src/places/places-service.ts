// Lapisan service lokasi dan kecamatan (ADR-0060): aturan baca tanpa HTTP. Query baca tetap di `queries.ts`, dan data
// kontributor (kandidat OSM, disabilitas, prioritas) di `src/contribute/`.
import { disabilityByDistrict } from "../contribute/disability.js";
import { listCandidates, type CandidateFilters } from "../contribute/facilities.js";
import { kecamatanPriority } from "../contribute/priority.js";
import type { Db } from "../db/client.js";
import { HttpError } from "../http/errors.js";
import { getPlace, type ReadOptions } from "./queries.js";

/** Kandidat "Belum ada data" dari OpenStreetMap sebagai GeoJSON FeatureCollection untuk lapisan peta (ADR-0049). */
export async function candidateFeatures(db: Db, filters: CandidateFilters) {
  const { candidates, source } = await listCandidates(db, filters);
  return {
    type: "FeatureCollection" as const,
    features: candidates.map((c) => ({
      type: "Feature" as const,
      id: `${c.osm.osmType}/${c.osm.osmId}`,
      geometry: { type: "Point" as const, coordinates: [c.location.lng, c.location.lat] as [number, number] },
      properties: { osmType: c.osm.osmType as "node" | "way" | "relation", osmId: c.osm.osmId, name: c.name, category: c.category, district: c.district, wheelchair: c.wheelchair },
    })),
    source,
  };
}

/** Detail satu lokasi terbit; 404 bila tidak ada atau sudah diturunkan. */
export async function requirePlace(db: Db, id: string, now: Date, read: ReadOptions) {
  const place = await getPlace(db, id, now, read);
  if (!place) throw new HttpError(404, "lokasi_tidak_ditemukan", "Lokasi tidak ditemukan.");
  return place;
}

/** Prioritas kecamatan; 503 selama `DISABILITY_DATA_ENABLED` mati atau datanya belum dimuat (ADR-0043). */
export async function districtPriority(db: Db, disabilityData: boolean) {
  if (!disabilityData) throw new HttpError(503, "data_disabilitas_belum_aktif", "Data prioritas kecamatan belum dibuka.");
  const priority = await kecamatanPriority(db);
  if (!priority) throw new HttpError(503, "data_disabilitas_belum_dimuat", "Data prioritas kecamatan belum dimuat.");
  return priority;
}

/** Penyandang disabilitas terdaftar per kecamatan, jenis, dan tahun (ADR-0053), dengan pemeriksaan yang sama. */
export async function districtDisability(db: Db, disabilityData: boolean) {
  if (!disabilityData) throw new HttpError(503, "data_disabilitas_belum_aktif", "Data disabilitas belum dibuka.");
  const data = await disabilityByDistrict(db);
  if (!data) throw new HttpError(503, "data_disabilitas_belum_dimuat", "Data disabilitas belum dimuat.");
  return data;
}
