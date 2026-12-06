// Kode masuk lewat email (ADR-0014, ADR-0029): jeda sebelum kode baru, pembatalan kode lama, dan galat kode yang salah
// atau gugur, dihitung dari baris kode yang disimpan Better Auth.
import { desc, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { verifications } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import { CODE_ATTEMPTS } from "./rules.js";

/** Kode email sudah terkirim; berapa lama sampai bisa minta lagi dalam detik, dibulatkan ke atas. */
export const codeWaitSeconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

// Better Auth menyimpan kode email dengan identifier `sign-in-otp-<email>` dan nilai `<hash>:<percobaan>`.
export const codeIdentifier = (address: string) => `sign-in-otp-${address}`;

/** Membatalkan kode lama untuk email ini; Better Auth hanya memakai kode terbaru. */
export async function cancelCodes(db: Db, address: string) {
  await db.delete(verifications).where(eq(verifications.identifier, codeIdentifier(address)));
}

/**
 * Better Auth baru melapor "terlalu banyak percobaan" pada percobaan keenam. Di sini sisa percobaan dihitung dari baris
 * kode, supaya percobaan salah kelima langsung memberi tahu bahwa kodenya gugur.
 */
export async function wrongCode(db: Db, address: string) {
  // Better Auth hanya memakai kode terbaru untuk email itu.
  const [row] = await db
    .select({ value: verifications.value })
    .from(verifications)
    .where(eq(verifications.identifier, codeIdentifier(address)))
    .orderBy(desc(verifications.createdAt))
    .limit(1);
  if (!row) return new HttpError(400, "kode_tidak_berlaku", "Kode ini tidak berlaku lagi. Minta kode baru.");
  const remaining = CODE_ATTEMPTS - Number(row.value.slice(row.value.lastIndexOf(":") + 1));
  if (remaining <= 0) {
    await db.delete(verifications).where(eq(verifications.identifier, codeIdentifier(address)));
    return lockedCode();
  }
  return new HttpError(400, "kode_salah", `Kode salah. Sisa ${remaining} kali percobaan.`);
}

export const lockedCode = () =>
  new HttpError(400, "kode_terkunci", `Kode salah ${CODE_ATTEMPTS} kali, jadi kode ini tidak bisa dipakai lagi. Minta kode baru.`);
