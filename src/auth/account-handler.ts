// Lapisan handler akun yang sedang masuk (ADR-0060): urusan HTTP di antara route (`routes/account-route.ts`) dan
// service. Server web mengirim token sesi sebagai `Authorization: Bearer` (ADR-0029). Tipe params dan body dari skema
// Zod route.
import type { FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import type { Db } from "../db/client.js";
import type { Mailer } from "../email/mailer.js";
import { HttpError } from "../http/errors.js";
import { configuredAuth } from "../http/guards.js";
import { noStore } from "../http/reply.js";
import { answerClarification, getMyReport } from "../reports/clarification.js";
import { listMyReports } from "../reports/mine.js";
import type { clarificationBody } from "../reports/schemas.js";
import { closeAccount, completeAccount, renameAccount } from "./account-service.js";
import { type Auth, needsCompletion, requireSession, toUser } from "./auth-service.js";
import type { completeBody, myReportParams, renameBody } from "./schemas.js";

export type AccountHandlerOptions = { db: Db; auth?: Auth; mailer?: Mailer; now: () => Date };

const session = (opts: AccountHandlerOptions, request: FastifyRequest) => requireSession(configuredAuth(opts.auth), opts.db, request, opts.now);

export function createMeHandler(opts: AccountHandlerOptions) {
  return async function meHandler(request: FastifyRequest, reply: FastifyReply) {
    const { user } = await session(opts, request);
    noStore(reply);
    return toUser(user);
  };
}

export function createCompleteHandler(opts: AccountHandlerOptions) {
  return async function completeHandler(request: FastifyRequest<{ Body: z.infer<typeof completeBody> }>) {
    const { user } = await session(opts, request);
    return completeAccount(opts.db, user.id, request.body, opts.now);
  };
}

export function createRenameHandler(opts: AccountHandlerOptions) {
  return async function renameHandler(request: FastifyRequest<{ Body: z.infer<typeof renameBody> }>) {
    const { user } = await session(opts, request);
    return renameAccount(opts.db, user, request.body.displayName, opts.now);
  };
}

export function createMyReportsHandler(opts: AccountHandlerOptions) {
  return async function myReportsHandler(request: FastifyRequest, reply: FastifyReply) {
    const { user } = await session(opts, request);
    noStore(reply);
    return listMyReports(opts.db, user.id);
  };
}

export function createMyReportHandler(opts: AccountHandlerOptions) {
  return async function myReportHandler(request: FastifyRequest<{ Params: z.infer<typeof myReportParams> }>, reply: FastifyReply) {
    const { user } = await session(opts, request);
    noStore(reply);
    return getMyReport(opts.db, user.id, request.params.id);
  };
}

export function createAnswerClarificationHandler(opts: AccountHandlerOptions) {
  return async function answerClarificationHandler(request: FastifyRequest<{ Params: z.infer<typeof myReportParams>; Body: z.infer<typeof clarificationBody> }>) {
    const { user } = await session(opts, request);
    if (needsCompletion(user)) throw new HttpError(403, "akun_belum_lengkap", "Lengkapi akun dulu sebelum menjawab.");
    return answerClarification(opts.db, user.id, request.params.id, request.body, opts.now());
  };
}

export function createDeleteAccountHandler(opts: AccountHandlerOptions) {
  return async function deleteAccountHandler(request: FastifyRequest, reply: FastifyReply) {
    const { user } = await session(opts, request);
    await closeAccount(opts.db, opts.mailer, user.id, request.log);
    return reply.code(204).send(null);
  };
}
