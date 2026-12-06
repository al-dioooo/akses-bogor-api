// Akun (ADR-0029): konfigurasi Better Auth dan sesi. Lapisan service (ADR-0060): tanpa Fastify, cukup header permintaan.
import { createHmac } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer, emailOTP } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { canVerify } from "../admin/roles.js";
import type { Db } from "../db/client.js";
import { accounts, sessions, users, verifications } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import { DAY_MS } from "../lib/time.js";
import { CODE_ATTEMPTS, CODE_TTL_MINUTES, PRIVACY_POLICY_VERSION, SESSION_IDLE_DAYS, SESSION_MAX_DAYS } from "./rules.js";

const DAY = 24 * 60 * 60;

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
 * Better Auth untuk akun AksesBogor (ADR-0029). Route bawaannya tidak dibuka; `sign-in-service.ts`, dipanggil dari `routes/auth-route.ts`,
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
      expiresIn: SESSION_IDLE_DAYS * DAY,
      updateAge: DAY,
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

/** Sumber header sesi; `FastifyRequest` memenuhinya, jadi route cukup mengoper `request`. */
export type HeaderSource = { headers: IncomingHttpHeaders };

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

/**
 * Sesi dari header `Authorization: Bearer` yang dikirim server web (ADR-0029), atau null. Sesi yang sudah lebih dari
 * 90 hari sejak masuk dihapus di sini, karena Better Auth hanya mengenal batas tidak dipakai.
 */
export async function currentSession(auth: Auth, db: Db, request: HeaderSource, now: () => Date) {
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

export async function requireSession(auth: Auth, db: Db, request: HeaderSource, now: () => Date) {
  const result = await currentSession(auth, db, request, now);
  if (!result) throw new HttpError(401, "belum_masuk", "Sesi Anda sudah berakhir. Silakan masuk lagi.");
  return result;
}

/**
 * Akun verifikator atau admin yang sudah dilengkapi (ADR-0035). Peran dibaca dari database di setiap permintaan, jadi
 * pencabutan peran langsung berlaku.
 */
export async function requireVerifier(auth: Auth, db: Db, request: HeaderSource, now: () => Date) {
  const { user } = await requireSession(auth, db, request, now);
  if (needsCompletion(user)) throw new HttpError(403, "akun_belum_lengkap", "Lengkapi akun dulu.");
  if (!canVerify(user.role)) throw new HttpError(403, "bukan_verifikator", "Halaman ini hanya untuk verifikator AksesBogor.");
  return toUser(user);
}

export async function requireAdmin(auth: Auth, db: Db, request: HeaderSource, now: () => Date) {
  const user = await requireVerifier(auth, db, request, now);
  if (user.role !== "admin") throw new HttpError(403, "bukan_admin", "Halaman ini hanya untuk admin AksesBogor.");
  return user;
}
