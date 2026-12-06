// Masuk lewat Better Auth (ADR-0014, ADR-0029): galat Better Auth menjadi `{ galat, pesan }`, klaim email Google
// diperiksa sebelum token dipakai, dan hasil masuk menjadi respons route.
import { isAPIError } from "better-auth/api";
import { HttpError } from "../http/errors.js";
import { lockedCode } from "./code.js";
import { CODE_TTL_MINUTES } from "./rules.js";
import { sessionDeadline, toUser } from "./auth-service.js";

/** Galat Better Auth menjadi `{ galat, pesan }`; galat lain diteruskan ke error handler (500). */
export function authError(error: unknown) {
  if (!isAPIError(error)) return error;
  switch (error.body?.code) {
    case "OTP_EXPIRED":
      return new HttpError(400, "kode_kedaluwarsa", `Kode sudah lewat ${CODE_TTL_MINUTES} menit. Minta kode baru.`);
    case "TOO_MANY_ATTEMPTS":
      return lockedCode();
    case "INVALID_TOKEN":
      return new HttpError(401, "google_tidak_valid", "Masuk dengan Google gagal. Coba lagi, atau masuk dengan kode email.");
    case "EMAIL_NOT_VERIFIED":
      return unverifiedGoogleEmail();
    default:
      return error;
  }
}

export const unverifiedGoogleEmail = () =>
  new HttpError(403, "email_google_belum_terverifikasi", "Email akun Google ini belum terverifikasi. Masuk dengan kode email.");

/**
 * Better Auth menerima ID token Google dengan `email_verified: false` dan bisa menggabungkannya ke akun lain. ADR-0029
 * hanya menerima email terverifikasi, jadi klaimnya dibaca dulu di sini. Tanda tangannya diperiksa Better Auth
 * sesudahnya, sehingga token palsu tetap ditolak.
 */
export function googleEmailVerified(idToken: string) {
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as { email_verified?: unknown };
    return payload.email_verified === true;
  } catch {
    return false;
  }
}

/** Hasil masuk Better Auth menjadi respons route: token bertanda tangan dari plugin bearer. */
export async function signedInResponse(result: { headers: Headers; response: object }, now: Date) {
  const token = result.headers.get("set-auth-token");
  if (!token || !("user" in result.response)) throw new Error("Better Auth tidak mengembalikan sesi");
  return { token, expiresAt: sessionDeadline(now).toISOString(), user: toUser(result.response.user as Parameters<typeof toUser>[0]) };
}
