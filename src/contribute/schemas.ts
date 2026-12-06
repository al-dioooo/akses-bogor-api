// Skema Zod untuk data kecamatan: prioritas untuk kontributor (ADR-0043), penyandang disabilitas terdaftar, dan batas
// kecamatan untuk Peta (ADR-0034, ADR-0053). Skema ini juga menjadi API spec (docs/openapi.json).
import { z } from "zod";
import { DISABILITY_CATEGORIES } from "./disability.js";

const level = z.enum(["rendah", "sedang", "tinggi", "sangat_tinggi"]);
const sourceSchema = z.object({ title: z.string(), url: z.url(), publisher: z.string(), retrievedAt: z.iso.datetime(), terms: z.string() });
export const prioritySchema = z.object({
  year: z.number().int().describe("Tahun terbaru di data Dinsos"),
  yearTotals: z.array(z.object({ year: z.number().int(), registered: z.number().int() })).describe("Jumlah terdaftar per tahun, untuk menunjukkan lonjakan antartahun"),
  districts: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      registered: z.number().int().describe("Penyandang disabilitas terdaftar di Dinsos pada `year`, bukan jumlah seluruh penduduk"),
      verifiedPlaces: z.number().int().describe("Lokasi AksesBogor yang sudah terbit"),
      facilitiesWithoutData: z.number().int().describe("Kampus, masjid, halte, dan rumah sakit di OpenStreetMap yang belum punya data AksesBogor"),
      score: z.number().int().min(0).max(100),
      rank: z.number().int().min(1),
      level,
    }),
  ),
  caveat: z.string().describe("Kalimat yang wajib ikut setiap angka disabilitas"),
  formula: z.string(),
  source: sourceSchema,
  facilitiesSource: z.object({ retrievedAt: z.iso.datetime().nullable(), attribution: z.string() }),
});
export const disabilitySchema = z.object({
  years: z.array(z.number().int()).describe("Tahun yang ada di data, dari yang terlama"),
  categories: z.array(z.enum(DISABILITY_CATEGORIES)).describe("Jenis disabilitas dalam istilah AksesBogor (ADR-0041); label sumber tidak ikut"),
  districts: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      counts: z
        .array(z.object({ year: z.number().int(), category: z.enum(DISABILITY_CATEGORIES), count: z.number().int().min(0) }))
        .describe("Penyandang disabilitas terdaftar di Dinsos, bukan jumlah seluruh penduduk"),
    }),
  ),
  caveat: z.string().describe("Kalimat yang wajib ikut setiap angka disabilitas"),
  source: sourceSchema,
});
export const boundariesSchema = z.object({
  type: z.literal("FeatureCollection"),
  attribution: z.string(),
  features: z.array(
    z.object({
      type: z.literal("Feature"),
      properties: z.object({ slug: z.string(), name: z.string() }),
      geometry: z.object({ type: z.string(), coordinates: z.unknown() }).describe("MultiPolygon, disederhanakan, 5 desimal"),
    }),
  ),
  outline: z
    .object({ type: z.literal("MultiPolygon"), coordinates: z.unknown() })
    .nullable()
    .describe("Batas Kota Bogor: gabungan keenam batas kecamatan tanpa lubang di antaranya, disederhanakan, 5 desimal (ADR-0053)"),
});
