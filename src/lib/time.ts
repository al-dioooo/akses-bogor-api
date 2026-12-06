// Pembantu waktu yang dipakai lintas domain. Bukan HTTP dan bukan aturan domain, jadi tidak di `src/http/` atau
// `src/domain/`.

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

/** Waktu sebagai teks ISO 8601. Kolom dari SQL mentah bisa berupa teks, jadi selalu dibungkus `new Date` dulu. */
export function iso(value: Date): string;
export function iso(value: Date | null): string | null;
export function iso(value: Date | null) {
  return value ? new Date(value).toISOString() : null;
}

/** Tanggal kalender di WIB (UTC+7), mis. "2026-10-18", supaya batas harian dan tanggal untuk model tidak salah hari. */
export const wibDate = (date: Date) => new Date(date.getTime() + 7 * HOUR_MS).toISOString().slice(0, 10);
