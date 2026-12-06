// Lapisan handler akun (ADR-0060): urusan HTTP di antara route (`routes/auth-route.ts`) dan service. Tipe body dan
// jawaban diturunkan dari skema Zod route, jadi perubahan skema tetap tertangkap typecheck.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import type { Db } from "../db/client.js";
import type { Mailer } from "../email/mailer.js";
import { HttpError } from "../http/errors.js";
import { configuredAuth } from "../http/guards.js";
import { throwIfLimited } from "../http/rate-limit.js";
import type { Auth } from "./auth-service.js";
import { CODE_RESEND_SECONDS, CODE_TTL_MINUTES, CODES_PER_EMAIL_PER_HOUR } from "./rules.js";
import type { codeCheck, codeRequest, codeSent, googleSignIn, signedIn } from "./schemas.js";
import { codeWaitSeconds, sendLoginCode, signInWithCode, signInWithGoogle, signOut } from "./sign-in-service.js";

export type AuthHandlerOptions = {
  db: Db;
  /** Kosong bila `BETTER_AUTH_SECRET` belum diatur di production. */
  auth?: Auth;
  /** Resend, atau log di development. Kosong berarti kode tidak bisa diminta (503). */
  mailer?: Mailer;
  googleEnabled: boolean;
  now: () => Date;
};

/** Pemeriksa batas dari `app.createRateLimit`. */
type Limiter = ReturnType<FastifyInstance["createRateLimit"]>;

/** Kirim kode masuk: batas per email (jeda dan per jam) diperiksa di sini, setelah batas per klien di config route. */
export function createSendCodeHandler(opts: AuthHandlerOptions, limits: { perEmailPause: Limiter; perEmailHour: Limiter }) {
  return async function sendCodeHandler(
    request: FastifyRequest<{ Body: z.infer<typeof codeRequest> }>,
    reply: FastifyReply,
  ): Promise<z.infer<typeof codeSent>> {
    const auth = configuredAuth(opts.auth);
    const { mailer } = opts;
    if (!mailer) throw new HttpError(503, "email_belum_diatur", "Kode email belum bisa dikirim. Masuk dengan Google, atau coba lagi nanti.");

    throwIfLimited(reply, await limits.perEmailPause(request), "kode_terlalu_sering", (wait) => `Tunggu ${wait} detik sebelum meminta kode baru.`, codeWaitSeconds);
    throwIfLimited(
      reply,
      await limits.perEmailHour(request),
      "kode_terlalu_sering",
      (wait) => `Sudah ${CODES_PER_EMAIL_PER_HOUR} kode diminta untuk email ini. Coba lagi dalam ${Math.ceil(wait / 60)} menit.`,
      codeWaitSeconds,
    );

    await sendLoginCode({ db: opts.db, auth, mailer, email: request.body.email, log: request.log });
    return { resendAfterSeconds: CODE_RESEND_SECONDS, expiresInSeconds: CODE_TTL_MINUTES * 60 };
  };
}

export function createVerifyCodeHandler(opts: AuthHandlerOptions) {
  return async function verifyCodeHandler(request: FastifyRequest<{ Body: z.infer<typeof codeCheck> }>): Promise<z.infer<typeof signedIn>> {
    const auth = configuredAuth(opts.auth);
    const { email, code } = request.body;
    return signInWithCode({ db: opts.db, auth, email, code, now: opts.now() });
  };
}

export function createGoogleSignInHandler(opts: AuthHandlerOptions) {
  return async function googleSignInHandler(request: FastifyRequest<{ Body: z.infer<typeof googleSignIn> }>): Promise<z.infer<typeof signedIn>> {
    const auth = configuredAuth(opts.auth);
    return signInWithGoogle({ auth, googleEnabled: opts.googleEnabled, idToken: request.body.idToken, now: opts.now() });
  };
}

export function createLogoutHandler(opts: AuthHandlerOptions) {
  return async function logoutHandler(request: FastifyRequest, reply: FastifyReply) {
    await signOut(configuredAuth(opts.auth), opts.db, request, opts.now);
    return reply.code(204).send(null);
  };
}
