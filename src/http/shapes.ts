// Bentuk Zod yang dipakai di banyak skema: route, kartu, dan alat agen. `.describe()` dipasang di tempat pemakaian,
// supaya teks di docs/openapi.json dan skema alat tetap sama.
import { z } from "zod";

/** Kecamatan dalam jawaban: slug dan nama. */
export const district = z.object({ slug: z.string(), name: z.string() });

/** Titik WGS 84 dalam jawaban, tanpa batas nilai. */
export const location = z.object({ lat: z.number(), lng: z.number() });

/** Siapa yang terakhir menerbitkan data: verifikator (`tim`) atau admin langsung (`admin`, ADR-0051). */
export const verifiedBy = z.enum(["tim", "admin"]);

/** Slug keenam kecamatan Kota Bogor, untuk masukan alat agen. */
export const kecamatan = z.enum(["bogor-barat", "bogor-selatan", "bogor-tengah", "bogor-timur", "bogor-utara", "tanah-sareal"]);
