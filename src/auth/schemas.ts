// Skema Zod untuk route masuk dan keluar (FR-10, ADR-0014, ADR-0029). Skema ini juga menjadi API spec
// (docs/openapi.json).
import { z } from "zod";
import { userSchema } from "./auth-service.js";

const email = z.string().trim().toLowerCase().pipe(z.email().max(254)).describe("Alamat email");
export const codeRequest = z.object({ email });
export const codeCheck = z.object({ email, code: z.string().regex(/^\d{6}$/).describe("Kode 6 digit dari email") });
export const googleSignIn = z.object({ idToken: z.string().min(20).max(4096).describe("ID token (credential) dari Google Identity Services") });

export const codeSent = z
  .object({
    resendAfterSeconds: z.number().int().describe("Kode baru untuk email ini bisa diminta setelah sekian detik"),
    expiresInSeconds: z.number().int().describe("Masa berlaku kode"),
  })
  .describe("Kode terkirim");

export const signedIn = z
  .object({
    token: z.string().describe("Token sesi bertanda tangan. Disimpan server web di cookie HttpOnly, dikirim balik sebagai Bearer"),
    expiresAt: z.iso.datetime().describe("Batas paling lama sesi (90 hari); sesi berakhir lebih cepat bila tidak dipakai 30 hari"),
    user: userSchema,
  })
  .describe("Berhasil masuk");

// Skema route akun yang sedang masuk (`/me`, FR-11 sampai FR-14).

/** Nama tampilan 1 sampai 60 karakter tanpa karakter kontrol (FR-12). */
const displayName = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[^\p{C}]+$/u)
  .describe("Nama tampilan, 1 sampai 60 karakter. Dilihat verifikator, tidak tampil untuk publik");

export const completeBody = z.object({
  displayName,
  acceptPrivacyPolicy: z.literal(true).describe("Harus benar: pengguna mencentang persetujuan Kebijakan Privasi (FR-11)"),
  privacyPolicyVersion: z.string().max(20).describe("Versi Kebijakan Privasi yang ditampilkan kepada pengguna"),
});

export const renameBody = z.object({ displayName });

export const myReportParams = z.object({ id: z.uuid() });
