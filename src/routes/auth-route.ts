import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  createGoogleSignInHandler,
  createLogoutHandler,
  createSendCodeHandler,
  createVerifyCodeHandler,
  type AuthHandlerOptions,
} from "../auth/auth-handler.js";
import { CODE_ATTEMPTS, CODE_RESEND_SECONDS, CODE_TTL_MINUTES, CODES_PER_EMAIL_PER_HOUR } from "../auth/rules.js";
import { codeCheck, codeRequest, codeSent, googleSignIn, signedIn } from "../auth/schemas.js";
import { HttpError, errorSchema } from "../http/errors.js";
import { HOUR_MS } from "../http/rate-limit.js";

export type AuthRouteOptions = Omit<AuthHandlerOptions, "db">;

const TAG = "Akun";
const FIFTEEN_MINUTES = 15 * 60 * 1000;

export const authRoutes: FastifyPluginAsyncZod<AuthRouteOptions> = async (app, opts) => {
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

  // Handler dibuat sekali, lalu dipasang ke masing-masing route (ADR-0060).
  const handlerOptions = { ...opts, db: app.db };
  const sendCodeHandler = createSendCodeHandler(handlerOptions, { perEmailPause, perEmailHour });
  const verifyCodeHandler = createVerifyCodeHandler(handlerOptions);
  const googleSignInHandler = createGoogleSignInHandler(handlerOptions);
  const logoutHandler = createLogoutHandler(handlerOptions);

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
    sendCodeHandler,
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
    verifyCodeHandler,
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
    googleSignInHandler,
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
    logoutHandler,
  );
};
