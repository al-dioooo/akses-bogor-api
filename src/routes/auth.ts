import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Auth } from "../auth/auth-service.js";
import { codeWaitSeconds, sendLoginCode, signInWithCode, signInWithGoogle, signOut } from "../auth/sign-in-service.js";
import { CODE_ATTEMPTS, CODE_RESEND_SECONDS, CODE_TTL_MINUTES, CODES_PER_EMAIL_PER_HOUR } from "../auth/rules.js";
import { codeCheck, codeRequest, codeSent, googleSignIn, signedIn } from "../auth/schemas.js";
import type { Mailer } from "../email/mailer.js";
import { HttpError, errorSchema } from "../http/errors.js";
import { configuredAuth } from "../http/guards.js";
import { HOUR_MS, throwIfLimited } from "../http/rate-limit.js";

export type AuthRouteOptions = {
  /** Kosong bila `BETTER_AUTH_SECRET` belum diatur di production. */
  auth?: Auth;
  /** Resend, atau log di development. Kosong berarti kode tidak bisa diminta (503). */
  mailer?: Mailer;
  googleEnabled: boolean;
  now: () => Date;
};

const TAG = "Akun";
const FIFTEEN_MINUTES = 15 * 60 * 1000;

export const authRoutes: FastifyPluginAsyncZod<AuthRouteOptions> = async (app, opts) => {
  const ready = () => configuredAuth(opts.auth);

  // Batas per email (ADR-0029). Satu permintaan hanya menjalankan satu hook rate limit, jadi batas per email dihitung
  // di dalam handler dengan store yang sama, setelah batas per klien di config route.
  const perEmailPause = app.createRateLimit({
    max: 1,
    timeWindow: CODE_RESEND_SECONDS * 1000,
    keyGenerator: (request) => `kode-jeda:${(request.body as { email: string }).email}`,
  });
  const perEmailHour = app.createRateLimit({
    max: CODES_PER_EMAIL_PER_HOUR,
    timeWindow: HOUR_MS,
    keyGenerator: (request) => `kode-jam:${(request.body as { email: string }).email}`,
  });

  /** Batas per klien, dihitung dengan kunci rate limit global (IP pengunjung bila dikirim server web). */
  const perClient = (max: number, what: string) => ({
    max,
    timeWindow: FIFTEEN_MINUTES,
    errorResponseBuilder: (_request: FastifyRequest, context: { ttl: number }) =>
      new HttpError(429, "terlalu_sering", `Terlalu banyak ${what} dari jaringan ini. Coba lagi dalam ${Math.ceil(context.ttl / 60_000)} menit.`),
  });

  app.post(
    "/auth/code",
    {
      config: { rateLimit: perClient(10, "permintaan kode") },
      schema: {
        tags: [TAG],
        summary: "Kirim kode masuk",
        description: `Mengirim kode 6 digit ke email (FR-10, ADR-0014). Sama untuk email baru dan yang sudah terdaftar. Kode baru untuk email yang sama bisa diminta setelah ${CODE_RESEND_SECONDS} detik, paling banyak ${CODES_PER_EMAIL_PER_HOUR} per jam; per klien 10 permintaan per 15 menit.`,
        body: codeRequest,
        response: { 200: codeSent, 400: errorSchema, 429: errorSchema, 502: errorSchema, 503: errorSchema },
      },
    },
    async (request, reply) => {
      const auth = ready();
      const { mailer } = opts;
      if (!mailer) throw new HttpError(503, "email_belum_diatur", "Kode email belum bisa dikirim. Masuk dengan Google, atau coba lagi nanti.");

      throwIfLimited(reply, await perEmailPause(request), "kode_terlalu_sering", (wait) => `Tunggu ${wait} detik sebelum meminta kode baru.`, codeWaitSeconds);
      throwIfLimited(
        reply,
        await perEmailHour(request),
        "kode_terlalu_sering",
        (wait) => `Sudah ${CODES_PER_EMAIL_PER_HOUR} kode diminta untuk email ini. Coba lagi dalam ${Math.ceil(wait / 60)} menit.`,
        codeWaitSeconds,
      );

      await sendLoginCode({ db: app.db, auth, mailer, email: request.body.email, log: request.log });
      return { resendAfterSeconds: CODE_RESEND_SECONDS, expiresInSeconds: CODE_TTL_MINUTES * 60 };
    },
  );

  app.post(
    "/auth/code/verify",
    {
      config: { rateLimit: perClient(30, "percobaan kode") },
      schema: {
        tags: [TAG],
        summary: "Masuk dengan kode",
        description: `Mencocokkan kode dan membuat sesi. Akun dibuat bila email belum terdaftar (ADR-0029). Kode gugur setelah ${CODE_ATTEMPTS} kali salah atau ${CODE_TTL_MINUTES} menit. Galat: \`kode_salah\` (dengan sisa percobaan), \`kode_terkunci\`, \`kode_kedaluwarsa\`, \`kode_tidak_berlaku\`.`,
        body: codeCheck,
        response: { 200: signedIn, 400: errorSchema, 429: errorSchema, 503: errorSchema },
      },
    },
    async (request) => {
      const { email, code } = request.body;
      return signInWithCode({ db: app.db, auth: ready(), email, code, now: opts.now() });
    },
  );

  app.post(
    "/auth/google",
    {
      config: { rateLimit: perClient(30, "percobaan masuk") },
      schema: {
        tags: [TAG],
        summary: "Masuk dengan Google",
        description:
          "Memeriksa ID token dari tombol Google Identity Services terhadap client ID AksesBogor dan membuat sesi. Email harus terverifikasi di Google. Akun dengan email yang sama dipakai bersama login kode email (ADR-0014).",
        body: googleSignIn,
        response: { 200: signedIn, 401: errorSchema, 403: errorSchema, 429: errorSchema, 503: errorSchema },
      },
    },
    async (request) => {
      return signInWithGoogle({ auth: ready(), googleEnabled: opts.googleEnabled, idToken: request.body.idToken, now: opts.now() });
    },
  );

  app.post(
    "/auth/logout",
    {
      schema: {
        tags: [TAG],
        summary: "Keluar",
        description: "Mencabut sesi dari header Authorization. Tetap 204 bila sesinya sudah tidak berlaku.",
        response: { 204: z.null().describe("Sesi dicabut"), 503: errorSchema },
      },
    },
    async (request, reply) => {
      await signOut(ready(), app.db, request, opts.now);
      return reply.code(204).send(null);
    },
  );
};
