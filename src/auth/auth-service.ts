import { createHmac } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { isAPIError } from "better-auth/api";
import { bearer, emailOTP } from "better-auth/plugins";
import { and, desc, eq, inArray, isNull, lt, ne, notExists, or, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { z } from "zod";

import { canVerify } from "../admin/roles.js";
import type { Db } from "../db/client.js";
import { accounts, photoDeletions, photos, reports, sessions, users, verifications } from "../db/schema.js";
import { codeEmail, type Mailer } from "../email/mailer.js";
import { HttpError } from "../http/errors.js";
import {
  CODE_ATTEMPTS,
  CODE_TTL_MINUTES,
  INCOMPLETE_ACCOUNT_HOURS,
  PRIVACY_POLICY_VERSION,
  SESSION_IDLE_DAYS,
  SESSION_MAX_DAYS,
} from "./rules.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const DAY_SECONDS = 24 * 60 * 60;

/* -------------------------------------------------------------------------- */
/* Better Auth                                                                */
/* -------------------------------------------------------------------------- */

const NO_PROVIDER_TOKENS = {
  accessToken: null,
  refreshToken: null,
  idToken: null,
  accessTokenExpiresAt: null,
  refreshTokenExpiresAt: null,
  scope: null,
};

export type AuthOptions = {
  db: Db;
  /** Minimal 32 karakter. Menandatangani token sesi dan menjadi kunci HMAC kode email. */
  secret: string;
  /** Alamat publik API. */
  baseURL: string;
  googleClientId?: string;
};

/**
 * Better Auth untuk akun AksesBogor (ADR-0029). Route bawaannya tidak dibuka; route Fastify di `routes/auth.ts`
 * memanggil `auth.api.*`. Rate limiter bawaan dimatikan karena batasnya diatur `@fastify/rate-limit`.
 */
export function createAuth({ db, secret, baseURL, googleClientId }: AuthOptions) {
  // Kode 6 digit mudah ditebak dari SHA-256 biasa, jadi hash-nya memakai kunci rahasia.
  const hashCode = async (code: string) => createHmac("sha256", secret).update(code).digest("base64url");

  return betterAuth({
    appName: "AksesBogor",
    baseURL,
    basePath: "/auth",
    secret,
    telemetry: { enabled: false },
    rateLimit: { enabled: false },
    database: drizzleAdapter(db, { provider: "pg", schema: { users, sessions, accounts, verifications } }),
    user: {
      modelName: "users",
      fields: { name: "displayName" },
      additionalFields: {
        role: { type: "string", input: false, defaultValue: "pengguna" },
        privacyConsentAt: { type: "date", input: false, required: false },
        privacyPolicyVersion: { type: "string", input: false, required: false },
      },
    },
    session: {
      modelName: "sessions",
      expiresIn: SESSION_IDLE_DAYS * DAY_SECONDS,
      updateAge: DAY_SECONDS,
    },
    account: {
      modelName: "accounts",
      // Login Google dan kode email dengan email yang sama masuk ke akun yang sama (ADR-0014).
      accountLinking: { enabled: true, trustedProviders: ["google", "email-otp"] },
      updateAccountOnSignIn: false,
    },
    verification: { modelName: "verifications" },
    databaseHooks: {
      // Data minimal (ADR-0029): sesi tanpa alamat IP dan user agent, dan token Google tidak dibutuhkan lagi setelah
      // ID token diperiksa.
      session: {
        create: { before: async (session) => ({ data: { ...session, ipAddress: null, userAgent: null } }) },
      },
      account: {
        create: { before: async (account) => ({ data: { ...account, ...NO_PROVIDER_TOKENS } }) },
        update: { before: async (account) => ({ data: { ...account, ...NO_PROVIDER_TOKENS } }) },
      },
    },
    advanced: {
      database: { generateId: "uuid" },
      ipAddress: { disableIpTracking: true },
    },
    socialProviders: googleClientId
      ? {
          google: {
            clientId: googleClientId,
            // Hanya ID token dari Google Identity Services yang dipakai, jadi client secret tidak dibutuhkan.
            clientSecret: "",
            // Nama dari Google hanya usulan untuk Lengkapi Akun; foto profil tidak disimpan.
            mapProfileToUser: (profile) => ({ name: (profile.name ?? "").slice(0, 60), image: undefined }),
          },
        }
      : {},
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: CODE_TTL_MINUTES * 60,
        allowedAttempts: CODE_ATTEMPTS,
        storeOTP: { hash: hashCode },
        // Route `/auth/code` membuat kode dengan `createVerificationOTP` dan mengirim emailnya sendiri, karena Better
        // Auth menelan galat dari callback ini sehingga route tidak bisa menjawab 502 saat email gagal terkirim.
        async sendVerificationOTP() {
          throw new Error("kode masuk dikirim lewat route /auth/code");
        },
      }),
      bearer({ requireSignature: true }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

/* -------------------------------------------------------------------------- */
/* Pengguna dan sesi                                                          */
/* -------------------------------------------------------------------------- */

type AuthUser = {
  id: string;
  name: string;
  email: string;
  role?: string | null;
  privacyConsentAt?: Date | null;
  privacyPolicyVersion?: string | null;
  createdAt: Date;
};

export const userSchema = z
  .object({
    id: z.uuid(),
    displayName: z.string().describe("Kosong sampai Lengkapi Akun diisi"),
    email: z.email(),
    role: z.enum(["pengguna", "verifikator", "admin"]),
    needsCompletion: z
      .boolean()
      .describe("Benar bila nama tampilan atau persetujuan Kebijakan Privasi versi terbaru belum ada (FR-11); arahkan ke Lengkapi Akun"),
    createdAt: z.iso.datetime(),
  })
  .describe("Akun yang sedang masuk");

export type User = z.infer<typeof userSchema>;

/** Akun belum lengkap bila belum ada persetujuan, atau persetujuannya untuk versi Kebijakan Privasi yang lama. */
export const needsCompletion = (user: Pick<AuthUser, "privacyConsentAt" | "privacyPolicyVersion">) =>
  !user.privacyConsentAt || user.privacyPolicyVersion !== PRIVACY_POLICY_VERSION;

export function toUser(user: AuthUser): User {
  return {
    id: user.id,
    displayName: user.name,
    email: user.email,
    role: (user.role ?? "pengguna") as User["role"],
    needsCompletion: needsCompletion(user),
    createdAt: new Date(user.createdAt).toISOString(),
  };
}

/** Batas paling lama sesi (ADR-0029). Sesi bisa berakhir lebih cepat bila tidak dipakai 30 hari. */
export const sessionDeadline = (createdAt: Date) => new Date(new Date(createdAt).getTime() + SESSION_MAX_DAYS * DAY_MS);

/** Better Auth hanya diatur di production bila `BETTER_AUTH_SECRET` ada; tanpa itu fitur akun menjawab 503. */
export function requireAuth(auth?: Auth) {
  if (!auth) {
    throw new HttpError(503, "akun_belum_diatur", "Fitur akun belum diatur di server.");
  }
  return auth;
}

/**
 * Sesi dari header `Authorization: Bearer` yang dikirim server web (ADR-0029), atau null. Sesi yang sudah lebih dari
 * 90 hari sejak masuk dihapus di sini, karena Better Auth hanya mengenal batas tidak dipakai.
 */
export async function currentSession(auth: Auth, db: Db, request: FastifyRequest, now: () => Date) {
  const authorization = request.headers.authorization;
  if (!authorization) return null;
  const result = await auth.api.getSession({ headers: new Headers({ authorization }) });
  if (!result) return null;
  if (sessionDeadline(result.session.createdAt) <= now()) {
    await db.delete(sessions).where(eq(sessions.id, result.session.id));
    return null;
  }
  return result;
}

export async function requireSession(auth: Auth, db: Db, request: FastifyRequest, now: () => Date) {
  const result = await currentSession(auth, db, request, now);
  if (!result) throw new HttpError(401, "belum_masuk", "Sesi Anda sudah berakhir. Silakan masuk lagi.");
  return result;
}

/**
 * Akun verifikator atau admin yang sudah dilengkapi (ADR-0035). Peran dibaca dari database di setiap permintaan, jadi
 * pencabutan peran langsung berlaku.
 */
export async function requireVerifier(auth: Auth, db: Db, request: FastifyRequest, now: () => Date) {
  const { user } = await requireSession(auth, db, request, now);
  if (needsCompletion(user)) throw new HttpError(403, "akun_belum_lengkap", "Lengkapi akun dulu.");
  if (!canVerify(user.role)) throw new HttpError(403, "bukan_verifikator", "Halaman ini hanya untuk verifikator AksesBogor.");
  return toUser(user);
}

export async function requireAdmin(auth: Auth, db: Db, request: FastifyRequest, now: () => Date) {
  const user = await requireVerifier(auth, db, request, now);
  if (user.role !== "admin") throw new HttpError(403, "bukan_admin", "Halaman ini hanya untuk admin AksesBogor.");
  return user;
}

/* -------------------------------------------------------------------------- */
/* Masuk dengan kode email dan Google                                         */
/* -------------------------------------------------------------------------- */

// Better Auth menyimpan kode email dengan identifier `sign-in-otp-<email>` dan nilai `<hash>:<percobaan>`.
const codeIdentifier = (address: string) => `sign-in-otp-${address}`;

const lockedCode = () =>
  new HttpError(
    400,
    "kode_terkunci",
    `Kode salah ${CODE_ATTEMPTS} kali, jadi kode ini tidak bisa dipakai lagi. Minta kode baru.`,
  );

const unverifiedGoogleEmail = () =>
  new HttpError(
    403,
    "email_google_belum_terverifikasi",
    "Email akun Google ini belum terverifikasi. Masuk dengan kode email.",
  );

/**
 * Better Auth baru melapor "terlalu banyak percobaan" pada percobaan keenam.
 * Di sini sisa percobaan dihitung dari baris kode, supaya percobaan salah
 * kelima langsung memberi tahu bahwa kodenya gugur.
 */
async function wrongCode(db: Db, address: string) {
  // Better Auth hanya memakai kode terbaru untuk email itu.
  const [row] = await db
    .select({ value: verifications.value })
    .from(verifications)
    .where(eq(verifications.identifier, codeIdentifier(address)))
    .orderBy(desc(verifications.createdAt))
    .limit(1);

  if (!row) {
    return new HttpError(400, "kode_tidak_berlaku", "Kode ini tidak berlaku lagi. Minta kode baru.");
  }

  const remaining = CODE_ATTEMPTS - Number(row.value.slice(row.value.lastIndexOf(":") + 1));
  if (remaining <= 0) {
    await db.delete(verifications).where(eq(verifications.identifier, codeIdentifier(address)));
    return lockedCode();
  }

  return new HttpError(400, "kode_salah", `Kode salah. Sisa ${remaining} kali percobaan.`);
}

/** Galat Better Auth menjadi `{ galat, pesan }`; galat lain diteruskan ke error handler (500). */
function authError(error: unknown) {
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

/**
 * Better Auth menerima ID token Google dengan `email_verified: false` dan bisa
 * menggabungkannya ke akun lain. ADR-0029 hanya menerima email terverifikasi,
 * jadi klaimnya dibaca dulu di sini. Tanda tangannya diperiksa Better Auth
 * sesudahnya, sehingga token palsu tetap ditolak.
 */
function googleEmailVerified(idToken: string) {
  try {
    const payload = JSON.parse(
      Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8"),
    ) as { email_verified?: unknown };
    return payload.email_verified === true;
  } catch {
    return false;
  }
}

/** Hasil masuk Better Auth menjadi respons route: token bertanda tangan dari plugin bearer. */
function signedInResponse(result: { headers: Headers; response: object }, now: () => Date) {
  const token = result.headers.get("set-auth-token");
  if (!token || !("user" in result.response)) {
    throw new Error("Better Auth tidak mengembalikan sesi");
  }

  return {
    token,
    expiresAt: sessionDeadline(now()).toISOString(),
    user: toUser(result.response.user as Parameters<typeof toUser>[0]),
  };
}

/** Membatalkan kode lama untuk email ini, membuat kode baru, lalu mengirimkannya. Batas per email dicek handler. */
export async function sendLoginCode({
  db,
  auth,
  mailer,
  email,
  log,
}: {
  db: Db;
  auth: Auth;
  mailer: Mailer;
  email: string;
  log: { warn: (obj: object, msg: string) => void };
}) {
  // Better Auth menyimpan kode baru sebagai HMAC dan mengembalikan kodenya.
  await db.delete(verifications).where(eq(verifications.identifier, codeIdentifier(email)));
  const code = await auth.api.createVerificationOTP({ body: { email, type: "sign-in" } });

  try {
    await mailer(codeEmail(email, code));
  } catch (error) {
    log.warn({ err: error }, "email kode gagal dikirim");
    throw new HttpError(502, "email_gagal_dikirim", "Kode belum bisa dikirim. Coba lagi sebentar lagi.");
  }
}

export async function signInWithCode({
  db,
  auth,
  email,
  code,
  now,
}: {
  db: Db;
  auth: Auth;
  email: string;
  code: string;
  now: () => Date;
}) {
  try {
    const result = await auth.api.signInEmailOTP({
      body: { email, otp: code },
      returnHeaders: true,
    });
    return signedInResponse(result, now);
  } catch (error) {
    if (isAPIError(error) && error.body?.code === "INVALID_OTP") {
      throw await wrongCode(db, email);
    }
    throw authError(error);
  }
}

export async function signInWithGoogle({
  auth,
  googleEnabled,
  idToken,
  now,
}: {
  auth: Auth;
  googleEnabled: boolean;
  idToken: string;
  now: () => Date;
}) {
  if (!googleEnabled) {
    throw new HttpError(503, "google_belum_diatur", "Masuk dengan Google belum diatur. Masuk dengan kode email.");
  }

  if (!googleEmailVerified(idToken)) {
    throw unverifiedGoogleEmail();
  }

  try {
    const result = await auth.api.signInSocial({
      body: { provider: "google", idToken: { token: idToken } },
      returnHeaders: true,
    });
    return signedInResponse(result, now);
  } catch (error) {
    throw authError(error);
  }
}

/** Mencabut sesi dari header Authorization. Tidak melakukan apa-apa bila sesinya sudah tidak berlaku. */
export async function signOut(auth: Auth, db: Db, request: FastifyRequest, now: () => Date) {
  if (await currentSession(auth, db, request, now)) {
    await auth.api.signOut({
      headers: new Headers({ authorization: request.headers.authorization! }),
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Hapus akun                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Menghapus akun beserta data pribadinya dalam satu transaksi (FR-13, ADR-0024):
 * - laporan yang belum terbit (menunggu, klarifikasi, ditolak) beserta fotonya;
 * - foto dari laporan terbit yang tidak lolos moderasi;
 * - foto yang sudah diunggah tetapi belum dipasang ke laporan (ADR-0031);
 * - akun, semua sesi, tautan Google, dan kode email yang tersisa.
 *
 * Laporan terbit dan fotonya yang tayang tetap ada; `reporter_id`, `reviewer_id`, penanya klarifikasi, dan pengubah di
 * log audit menjadi kosong lewat `ON DELETE SET NULL`. Klarifikasi dan antrean email laporan yang dihapus ikut terhapus
 * lewat `ON DELETE CASCADE`, termasuk foto dari jawaban klarifikasi. Berkas foto yang dihapus dicatat di
 * `photo_deletions` untuk dihapus dari R2.
 *
 * Mengembalikan email akun supaya email konfirmasi bisa dikirim, atau null bila akunnya sudah tidak ada.
 */
export async function deleteAccount(db: Db, userId: string): Promise<{ email: string } | null> {
  return db.transaction(async (tx) => {
    const [user] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId));
    if (!user) return null;

    const removedPhotos = await tx
      .select({ id: photos.id, storageKey: photos.storageKey })
      .from(photos)
      .innerJoin(reports, eq(photos.reportId, reports.id))
      .where(and(eq(reports.reporterId, userId), or(ne(reports.status, "diterbitkan"), ne(photos.moderation, "tayang"))));
    removedPhotos.push(...(await tx.select({ id: photos.id, storageKey: photos.storageKey }).from(photos).where(eq(photos.uploaderId, userId))));
    if (removedPhotos.length > 0) {
      await tx
        .insert(photoDeletions)
        .values(removedPhotos.map(({ storageKey }) => ({ storageKey })))
        .onConflictDoNothing();
      await tx.delete(photos).where(
        inArray(
          photos.id,
          removedPhotos.map(({ id }) => id),
        ),
      );
    }

    await tx.delete(reports).where(and(eq(reports.reporterId, userId), ne(reports.status, "diterbitkan")));
    await tx.delete(verifications).where(eq(verifications.identifier, codeIdentifier(user.email)));
    await tx.delete(users).where(eq(users.id, userId));
    return { email: user.email };
  });
}

/* -------------------------------------------------------------------------- */
/* Pembersihan berkala                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Pembersihan berkala (ADR-0029): akun yang tidak dilengkapi dalam 24 jam, sesi yang kedaluwarsa atau lebih dari 90
 * hari, dan kode email kedaluwarsa. Akun yang punya laporan tidak pernah dihapus di sini.
 */
export async function cleanUpAccounts(db: Db, now: Date) {
  const incompleteBefore = new Date(now.getTime() - INCOMPLETE_ACCOUNT_HOURS * HOUR_MS);
  const sessionsBefore = new Date(now.getTime() - SESSION_MAX_DAYS * DAY_MS);
  const [removedUsers, removedSessions, removedCodes] = [
    await db
      .delete(users)
      .where(
        and(
          isNull(users.privacyConsentAt),
          lt(users.createdAt, incompleteBefore),
          notExists(db.select({ one: sql`1` }).from(reports).where(sql`${reports.reporterId} = ${users.id}`)),
        ),
      )
      .returning({ id: users.id }),
    await db
      .delete(sessions)
      .where(or(lt(sessions.expiresAt, now), lt(sessions.createdAt, sessionsBefore)))
      .returning({ id: sessions.id }),
    await db.delete(verifications).where(lt(verifications.expiresAt, now)).returning({ id: verifications.id }),
  ];
  return { users: removedUsers.length, sessions: removedSessions.length, codes: removedCodes.length };
}

/** Menjalankan pembersihan saat server mulai lalu setiap jam. Mengembalikan fungsi untuk menghentikannya. */
export function scheduleCleanup(
  db: Db,
  now: () => Date,
  log: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void },
) {
  const run = async () => {
    try {
      const removed = await cleanUpAccounts(db, now());
      if (removed.users + removed.sessions + removed.codes > 0) log.info(removed, "pembersihan akun");
    } catch (error) {
      log.warn({ err: error }, "pembersihan akun gagal");
    }
  };
  void run();
  const timer = setInterval(() => void run(), HOUR_MS);
  timer.unref();
  return () => clearInterval(timer);
}