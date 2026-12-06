// Masuk lewat Better Auth (ADR-0014, ADR-0029): kode masuk lewat email, galat Better Auth menjadi `{ galat, pesan }`,
// klaim email Google diperiksa sebelum token dipakai, dan hasil masuk menjadi respons route. Lapisan service (ADR-0060).
import { isAPIError } from "better-auth/api";
import { desc, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { codeEmail, type Mailer } from "../email/mailer.js";
import { verifications } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import { currentSession, sessionDeadline, toUser, type Auth, type HeaderSource } from "./auth-service.js";
import { CODE_ATTEMPTS, CODE_TTL_MINUTES } from "./rules.js";

// Kode masuk lewat email (ADR-0014, ADR-0029): jeda sebelum kode baru, pembatalan kode lama, dan galat kode yang salah
// atau gugur, dihitung dari baris kode yang disimpan Better Auth.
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

/**
 * Membatalkan kode lama untuk email ini, membuat kode baru, lalu mengirimkannya. Better Auth menyimpan kode baru sebagai
 * HMAC dan mengembalikan kodenya. Batas per email diperiksa handler sebelum fungsi ini dipanggil.
 */
export async function sendLoginCode(input: { db: Db; auth: Auth; mailer: Mailer; email: string; log: { warn: (obj: object, msg: string) => void } }) {
  const { db, auth, mailer, email, log } = input;
  await cancelCodes(db, email);
  const code = await auth.api.createVerificationOTP({ body: { email, type: "sign-in" } });
  try {
    await mailer(codeEmail(email, code));
  } catch (error) {
    log.warn({ err: error }, "email kode gagal dikirim");
    throw new HttpError(502, "email_gagal_dikirim", "Kode belum bisa dikirim. Coba lagi sebentar lagi.");
  }
}

/** Masuk dengan kode email. Kode salah dihitung dari baris kode supaya sisa percobaan bisa disebut. */
export async function signInWithCode(input: { db: Db; auth: Auth; email: string; code: string; now: Date }) {
  const { db, auth, email, code, now } = input;
  try {
    return await signedInResponse(await auth.api.signInEmailOTP({ body: { email, otp: code }, returnHeaders: true }), now);
  } catch (error) {
    if (isAPIError(error) && error.body?.code === "INVALID_OTP") throw await wrongCode(db, email);
    throw authError(error);
  }
}

/** Masuk dengan ID token Google. Hanya email yang terverifikasi di Google yang diterima (ADR-0029). */
export async function signInWithGoogle(input: { auth: Auth; googleEnabled: boolean; idToken: string; now: Date }) {
  const { auth, googleEnabled, idToken, now } = input;
  if (!googleEnabled) throw new HttpError(503, "google_belum_diatur", "Masuk dengan Google belum diatur. Masuk dengan kode email.");
  if (!googleEmailVerified(idToken)) throw unverifiedGoogleEmail();
  try {
    return await signedInResponse(await auth.api.signInSocial({ body: { provider: "google", idToken: { token: idToken } }, returnHeaders: true }), now);
  } catch (error) {
    throw authError(error);
  }
}

/** Mencabut sesi dari header Authorization. Tidak melakukan apa-apa bila sesinya sudah tidak berlaku. */
export async function signOut(auth: Auth, db: Db, request: HeaderSource, now: () => Date) {
  if (await currentSession(auth, db, request, now)) {
    await auth.api.signOut({ headers: new Headers({ authorization: request.headers.authorization! }) });
  }
}
