import type { FastifyReply, FastifyRequest } from "fastify";

import type { Auth } from "../auth/auth-service.js";
import { requireAuth, sendLoginCode, signInWithCode, signInWithGoogle, signOut } from "../auth/auth-service.js";
import { CODE_RESEND_SECONDS, CODE_TTL_MINUTES, CODES_PER_EMAIL_PER_HOUR } from "../auth/rules.js";
import type { Db } from "../db/client.js";
import type { Mailer } from "../email/mailer.js";
import { HttpError } from "../http/errors.js";

export type AuthHandlerOptions = {
  auth?: Auth;
  mailer?: Mailer;
  googleEnabled: boolean;
  now: () => Date;
};

type CodeRequestBody = { email: string };
type CodeCheckBody = { email: string; code: string };
type GoogleSignInBody = { idToken: string };


type EmailRateLimitResult = { isAllowed: true } | { isAllowed: false; isExceeded: boolean; ttl: number };

type EmailRateLimit = (request: FastifyRequest<{ Body: CodeRequestBody }>) => Promise<EmailRateLimitResult>;

const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

function tooManyRequests(reply: FastifyReply, ttlMs: number, message: (seconds: number) => string) {
  const wait = seconds(ttlMs);
  reply.header("retry-after", wait);
  return new HttpError(429, "kode_terlalu_sering", message(wait));
}

type SendCodeHandlerOptions = {
  db: Db;
  auth?: Auth;
  mailer?: Mailer;
  perEmailPause: EmailRateLimit;
  perEmailHour: EmailRateLimit;
};

export function createSendCodeHandler({ db, auth: authInstance, mailer, perEmailPause, perEmailHour }: SendCodeHandlerOptions) {
  return async function sendCodeHandler(request: FastifyRequest<{ Body: CodeRequestBody }>, reply: FastifyReply) {
    const auth = requireAuth(authInstance);

    if (!mailer) {
      throw new HttpError(
        503,
        "email_belum_diatur",
        "Kode email belum bisa dikirim. Masuk dengan Google, atau coba lagi nanti.",
      );
    }

    const pause = await perEmailPause(request);
    if (!pause.isAllowed && pause.isExceeded) {
      throw tooManyRequests(reply, pause.ttl, (wait) => `Tunggu ${wait} detik sebelum meminta kode baru.`);
    }

    const hour = await perEmailHour(request);
    if (!hour.isAllowed && hour.isExceeded) {
      throw tooManyRequests(
        reply,
        hour.ttl,
        (wait) => `Sudah ${CODES_PER_EMAIL_PER_HOUR} kode diminta untuk email ini. Coba lagi dalam ${Math.ceil(wait / 60)} menit.`,
      );
    }

    await sendLoginCode({ db, auth, mailer, email: request.body.email, log: request.log });

    return {
      resendAfterSeconds: CODE_RESEND_SECONDS,
      expiresInSeconds: CODE_TTL_MINUTES * 60,
    };
  };
}

type VerifyCodeHandlerOptions = {
  db: Db;
  auth?: Auth;
  now: () => Date;
};

export function createVerifyCodeHandler({ db, auth: authInstance, now }: VerifyCodeHandlerOptions) {
  return async function verifyCodeHandler(request: FastifyRequest<{ Body: CodeCheckBody }>) {
    const auth = requireAuth(authInstance);
    const { email, code } = request.body;
    return signInWithCode({ db, auth, email, code, now });
  };
}

type GoogleSignInHandlerOptions = {
  auth?: Auth;
  googleEnabled: boolean;
  now: () => Date;
};

export function createGoogleSignInHandler({ auth: authInstance, googleEnabled, now }: GoogleSignInHandlerOptions) {
  return async function googleSignInHandler(request: FastifyRequest<{ Body: GoogleSignInBody }>) {
    const auth = requireAuth(authInstance);
    return signInWithGoogle({ auth, googleEnabled, idToken: request.body.idToken, now });
  };
}

type LogoutHandlerOptions = {
  db: Db;
  auth?: Auth;
  now: () => Date;
};

export function createLogoutHandler({ db, auth: authInstance, now }: LogoutHandlerOptions) {
  return async function logoutHandler(request: FastifyRequest, reply: FastifyReply) {
    const auth = requireAuth(authInstance);
    await signOut(auth, db, request, now);
    return reply.code(204).send(null);
  };
}