// Lapisan handler panel verifikator (ADR-0060): urusan HTTP di antara route (`routes/verification-route.ts`) dan
// service. Logika verifikasi tetap di modul yang sudah ada: antrean (`queue.ts`), keputusan (`decide.ts`), terbit
// (`publish.ts`), foto (`photos.ts`), dan email status (`emails.ts`). Tipe params, query, dan body dari skema Zod route.
import type { FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { type Auth, requireVerifier } from "../auth/auth-service.js";
import type { Db } from "../db/client.js";
import { configuredAuth } from "../http/guards.js";
import { noStore } from "../http/reply.js";
import type { PhotoStore } from "../photos/storage.js";
import { rejectReport, requestClarification } from "./decide.js";
import { sendReportEmails, type EmailOptions } from "./emails.js";
import { moderatePhoto, reviewPhotoFile } from "./photos.js";
import { publishReport } from "./publish.js";
import { getReview, listQueue, listRecheck } from "./queue.js";
import type { clarifyBody, decision, moderationBody, photoIdParams, photoVersionQuery, publishBody, queueQuery, rejectBody, reportIdParams, reportPhotoParams } from "./schemas.js";

export type VerificationHandlerOptions = {
  db: Db;
  auth?: Auth;
  /** Alamat publik bucket foto, untuk foto lokasi yang sudah tayang. */
  photoBaseUrl?: string;
  /** R2 atau folder lokal; kosong di production tanpa R2. */
  store?: PhotoStore;
  /** Pengirim dan alamat web untuk email status laporan (ADR-0039). */
  email: EmailOptions;
  now: () => Date;
};

type ReportRequest<T = unknown> = FastifyRequest<{ Params: z.infer<typeof reportIdParams>; Body: T }>;

/** Sesi verifikator atau admin; setiap route memeriksanya (FR-30 sampai FR-38, ADR-0035). */
const verifier = (opts: VerificationHandlerOptions, request: FastifyRequest) => requireVerifier(configuredAuth(opts.auth), opts.db, request, opts.now);

/** Mengirim email keputusan setelah transaksi selesai; yang gagal dicoba lagi tugas berkala (ADR-0039). */
async function notify(opts: VerificationHandlerOptions, request: FastifyRequest, reportId: string) {
  try {
    await sendReportEmails(opts.db, opts.email, opts.now(), { reportId, log: request.log });
  } catch (error) {
    request.log.warn({ err: error, reportId }, "email status laporan gagal dikirim");
  }
}

export function createQueueHandler(opts: VerificationHandlerOptions) {
  return async function queueHandler(request: FastifyRequest<{ Querystring: z.infer<typeof queueQuery> }>, reply: FastifyReply) {
    const user = await verifier(opts, request);
    noStore(reply);
    return listQueue(opts.db, user.id, request.query.status);
  };
}

export function createReviewHandler(opts: VerificationHandlerOptions) {
  return async function reviewHandler(request: ReportRequest, reply: FastifyReply) {
    const user = await verifier(opts, request);
    noStore(reply);
    return getReview(opts.db, user.id, request.params.id, { photoBaseUrl: opts.photoBaseUrl });
  };
}

export function createReviewPhotoHandler(opts: VerificationHandlerOptions) {
  return async function reviewPhotoHandler(
    request: FastifyRequest<{ Params: z.infer<typeof photoIdParams>; Querystring: z.infer<typeof photoVersionQuery> }>,
    reply: FastifyReply,
  ) {
    const user = await verifier(opts, request);
    const data = await reviewPhotoFile(opts.db, opts.store, user.id, request.params.id, request.query.versi, request.log);
    // Berkas biner tanpa skema 200, jadi Fastify mengirimnya apa adanya; tipe reply hanya mengenal skema galat.
    return reply.header("cache-control", "private, no-store").type("image/webp").send(Buffer.from(data) as never);
  };
}

export function createModerationHandler(opts: VerificationHandlerOptions) {
  return async function moderationHandler(request: FastifyRequest<{ Params: z.infer<typeof reportPhotoParams>; Body: z.infer<typeof moderationBody> }>) {
    const user = await verifier(opts, request);
    return moderatePhoto(opts.db, user.id, request.params.id, request.params.photoId, request.body, opts.now());
  };
}

export function createPublishHandler(opts: VerificationHandlerOptions) {
  return async function publishHandler(request: ReportRequest<z.infer<typeof publishBody>>): Promise<z.infer<typeof decision>> {
    const user = await verifier(opts, request);
    const result = await publishReport(opts.db, opts.store, user.id, request.params.id, request.body, opts.now(), request.log);
    await notify(opts, request, request.params.id);
    return { status: "diterbitkan" as const, placeId: result.placeId };
  };
}

export function createRejectHandler(opts: VerificationHandlerOptions) {
  return async function rejectHandler(request: ReportRequest<z.infer<typeof rejectBody>>): Promise<z.infer<typeof decision>> {
    const user = await verifier(opts, request);
    await rejectReport(opts.db, opts.store, user.id, request.params.id, request.body, opts.now());
    await notify(opts, request, request.params.id);
    return { status: "ditolak" as const, rejectionReason: request.body.reason };
  };
}

export function createClarifyHandler(opts: VerificationHandlerOptions) {
  return async function clarifyHandler(request: ReportRequest<z.infer<typeof clarifyBody>>): Promise<z.infer<typeof decision>> {
    const user = await verifier(opts, request);
    const result = await requestClarification(opts.db, user.id, request.params.id, request.body, opts.now());
    await notify(opts, request, request.params.id);
    return { status: result.status, clarificationDueAt: result.dueAt };
  };
}

export function createRecheckHandler(opts: VerificationHandlerOptions) {
  return async function recheckHandler(request: FastifyRequest, reply: FastifyReply) {
    await verifier(opts, request);
    noStore(reply);
    return listRecheck(opts.db, opts.now());
  };
}
