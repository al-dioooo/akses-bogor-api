// Aturan fasilitas yang dipakai verifikasi, admin, dan Street View: kelengkapan keempat fasilitas dan foto bukti.
import type { photoTag } from "../db/schema.js";
import { FACILITIES, type Answer, type Facility, type Reason } from "./status.js";

type PhotoTag = (typeof photoTag.enumValues)[number];

/** Tag foto yang menjadi bukti setiap fasilitas (Panduan Verifikasi bagian 5, ADR-0023). */
export const EVIDENCE_TAG = { ramp: "pintu_masuk", toilet_difabel: "toilet_difabel", guiding_block: "guiding_block", lift: "lift" } as const satisfies Record<Facility, PhotoTag>;

/** Jawaban yang harus terlihat di foto (Panduan Verifikasi bagian 2). */
export const NEEDS_PHOTO: readonly Answer[] = ["tersedia", "tidak_perlu"];

type Item = { facility: Facility; answer: Answer; reason?: Reason | null; note?: string | null };

/** Jawaban urut ramp, toilet, guiding block, lift; yang tidak ada dianggap Belum tahu. */
export const withAllFacilities = (items: readonly Item[]) =>
  FACILITIES.map((facility) => {
    const found = items.find((f) => f.facility === facility);
    return { facility, answer: found?.answer ?? "belum_tahu", reason: found?.reason ?? null, note: found?.note ?? null };
  });
