// Skema Zod untuk Peta: token Mapbox sementara (ADR-0016), pencarian tempat (ADR-0032), rute jalan kaki, rute dari data
// OpenStreetMap, dan hambatan di dekat rute (ADR-0042, ADR-0055). Skema ini juga menjadi API spec (docs/openapi.json).
import { z } from "zod";
import { osmFeatureKind, placeCategory, placeStatus } from "../db/schema.js";
import { line, point } from "../reports/schemas.js";
import { ACCESSIBLE_PROFILES } from "./valhalla.js";

const location = z.object({ lat: z.number(), lng: z.number() });

export const mapToken = z.object({
  token: z.string().describe("Token Mapbox sementara (tk.) untuk Mapbox GL JS"),
  expiresAt: z.iso.datetime().describe("Waktu token berhenti berlaku; minta token baru sebelum waktu ini"),
});

export const searchBody = z.object({
  q: line(100).min(2).describe("Kata kunci: nama tempat atau alamat"),
  near: point.optional().describe("Tengah peta yang sedang dilihat, untuk mendahulukan hasil terdekat"),
});

export const searchResult = z
  .object({
    places: z
      .array(
        z.object({
          id: z.uuid(),
          name: z.string(),
          category: z.enum(placeCategory.enumValues),
          status: z.enum(placeStatus.enumValues),
          district: z.object({ slug: z.string(), name: z.string() }),
          location,
        }),
      )
      .describe("Lokasi AksesBogor yang sudah terbit dengan nama mirip, paling banyak 3 (FR-23)"),
    results: z
      .array(
        z.object({
          name: z.string(),
          address: z.string().nullable(),
          location,
          kind: z.string().describe("Jenis hasil Mapbox, mis. poi, address, street"),
        }),
      )
      .describe("Hasil Mapbox, paling banyak 5. Hanya untuk menggeser peta; tidak boleh disimpan"),
  })
  .describe("Hasil pencarian tempat");

const routeTarget = z
  .object({
    from: z
      .object({ lat: z.number().min(-90).max(90).describe("Lintang (derajat, WGS 84)"), lng: z.number().min(-180).max(180).describe("Bujur (derajat, WGS 84)") })
      .describe("Posisi pengguna saat ini, dari browser atau titik yang dipilih di peta"),
    placeId: z.uuid().optional().describe("Id lokasi AksesBogor tujuan"),
    osm: z
      .object({ type: z.enum(["node", "way", "relation"]), id: z.number().int() })
      .optional()
      .describe("Atau tempat OpenStreetMap tanpa data AksesBogor, dari kartu rute agen untuk kontributor (ADR-0043)"),
  });
/** Tujuan rute: `placeId` atau `osm`, tepat salah satu. */
const oneTarget = (body: { placeId?: string; osm?: unknown }) => Boolean(body.placeId) !== Boolean(body.osm);
export const walkingBody = routeTarget.refine(oneTarget, { message: "Isi placeId atau osm, salah satu" });
export const walkingResponse = z.object({
  destination: z.object({
    placeId: z.uuid().nullable(),
    osm: z.object({ type: z.string(), id: z.number().int() }).nullable(),
    name: z.string().nullable(),
    location,
  }),
  distanceMeters: z.number().int(),
  durationSeconds: z.number().int(),
  steps: z.array(
    z.object({ instruction: z.string(), distanceMeters: z.number().int(), durationSeconds: z.number().int(), name: z.string().nullable(), maneuver: z.string(), location }),
  ),
  geometry: z.object({ type: z.literal("LineString"), coordinates: z.array(z.tuple([z.number(), z.number()])) }).describe("GeoJSON [bujur, lintang]"),
  polyline: z.string().describe("Garis rute sebagai polyline presisi 6, untuk POST /route/obstacles"),
  warning: z.string().describe("Kalimat peringatan tetap yang selalu ditampilkan bersama rute"),
  attribution: z.string(),
});
export const accessibleBody = routeTarget
  .extend({ profil: z.enum(ACCESSIBLE_PROFILES).describe("`kursi_roda`: tanpa tangga dan lebih memilih trotoar. `jalan_kaki`: pejalan kaki biasa") })
  .refine(oneTarget, { message: "Isi placeId atau osm, salah satu" });
export const accessibleResponse = walkingResponse.omit({ warning: true }).extend({
  profil: z.enum(ACCESSIBLE_PROFILES),
  coverage: z
    .object({
      sidewalkPercent: z.number().int().nullable().describe("Persen panjang rute di jalur pejalan kaki atau jalan yang trotoarnya tercatat di OSM"),
      surfacePercent: z.number().int().nullable().describe("Persen panjang rute yang jenis permukaannya tercatat"),
      crossings: z.number().int().nullable().describe("Jalur penyeberangan OSM yang dilewati"),
      crossingsWithKerb: z.number().int().nullable().describe("Penyeberangan yang kerb-nya tercatat"),
      dataDate: z.string().nullable().describe("Tanggal ekstrak OSM yang dipakai"),
    })
    .describe("Cakupan data OSM di sepanjang rute; null bila tidak bisa dihitung"),
  warnings: z.array(z.object({ code: z.string(), message: z.string() })).describe("Peringatan untuk ditampilkan bersama rute, urut dari hambatan lalu kekurangan data"),
  note: z.string().describe("Label tetap: rute dihitung dari data OpenStreetMap dan kondisi lapangan bisa berbeda"),
});
export const obstaclesBody = z.object({
  polyline: z.string().min(2).max(60_000).describe("Nilai `polyline` dari POST /route/walking atau POST /route/accessible"),
  bufferMeters: z.number().int().min(5).max(50).optional().describe("Jarak paling jauh dari garis rute, dalam meter; bawaan 20"),
});
export const obstaclesResponse = z.object({
  bufferMeters: z.number().int(),
  truncated: z.boolean().describe("Benar bila lebih dari 50 fitur cocok dan hanya 50 pertama yang dikirim"),
  features: z.array(
    z.object({
      kind: z.enum(osmFeatureKind.enumValues),
      description: z.string(),
      name: z.string().nullable(),
      tags: z.record(z.string(), z.string()),
      distanceFromRouteMeters: z.number().int(),
      alongRouteMeters: z.number().int().describe("Jarak dari awal rute ke titik terdekat dengan fitur ini"),
      osm: z.object({ type: z.string(), id: z.number().int(), url: z.url() }),
    }),
  ),
  note: z.string(),
  attribution: z.string(),
});
