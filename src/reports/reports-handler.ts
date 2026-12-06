// Lapisan handler Laporkan (ADR-0060): urusan HTTP di antara route (`routes/reports-route.ts`) dan service. Tipe body
// diturunkan dari skema Zod route.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { type Auth, needsCompletion, requireSession } from "../auth/auth-service.js";
import type { Db } from "../db/client.js";
import { HttpError } from "../http/errors.js";
import { configuredAuth } from "../http/guards.js";
import { throwIfLimited } from "../http/rate-limit.js";
import { noStore } from "../http/reply.js";
import type { PhotoStore } from "../photos/storage.js";
import { nearbyPlaces, requireDistrict } from "./location.js";
import { savePhoto, sendReport } from "./reports-service.js";
import type { locationCheckBody, reportSubmission } from "./schemas.js";

/** Unggahan foto per akun per jam (ADR-0033): cukup untuk 10 laporan penuh. */
export const PHOTO_UPLOADS_PER_HOUR = 100;

export type ReportHandlerOptions = {
  db: Db;
  /** Kosong bila `BETTER_AUTH_SECRET` belum diatur di production. */
  auth?: Auth;
  /** R2 atau folder lokal; kosong di production tanpa R2. */
  store?: PhotoStore;
  now: () => Date;
};

/** Pemeriksa batas dari `app.createRateLimit`. */
type Limiter = ReturnType<FastifyInstance["createRateLimit"]>;

/** Akun yang boleh mengirim laporan: sudah masuk dan sudah melengkapi akun (FR-11). */
async function reporter(opts: ReportHandlerOptions, request: FastifyRequest) {
  const { user } = await requireSession(configuredAuth(opts.auth), opts.db, request, opts.now);
  if (needsCompletion(user)) throw new HttpError(403, "akun_belum_lengkap", "Lengkapi akun dulu sebelum mengirim laporan.");
  return user;
}

/** Cek titik laporan (FR-22, FR-23): kecamatan dari titik dan lokasi terbit bernama mirip, dari `location.ts`. */
export function createLocationCheckHandler(opts: ReportHandlerOptions) {
  return async function locationCheckHandler(request: FastifyRequest<{ Body: z.infer<typeof locationCheckBody> }>, reply: FastifyReply) {
    const { location, name, placeId } = request.body;
    const district = await requireDistrict(opts.db, location);
    noStore(reply);
    return { district, nearby: await nearbyPlaces(opts.db, location, name, placeId) };
  };
}

/** Unggah foto: batas per akun dihitung di sini dengan kunci `foto:<akun>` dari `uploaderOf`, setelah sesi diperiksa. */
export function createPhotoUploadHandler(opts: ReportHandlerOptions, limits: { uploaderOf: WeakMap<FastifyRequest, string>; perAccountUploads: Limiter }) {
  return async function photoUploadHandler(request: FastifyRequest, reply: FastifyReply) {
    const user = await reporter(opts, request);
    if (!opts.store) throw new HttpError(503, "foto_belum_diatur", "Unggah foto belum diatur di server. Laporan tetap bisa dikirim tanpa foto.");
    limits.uploaderOf.set(request, user.id);
    throwIfLimited(reply, await limits.perAccountUploads(request), "foto_terlalu_sering", `Sudah ${PHOTO_UPLOADS_PER_HOUR} foto diunggah dalam satu jam. Coba lagi nanti.`);
    // Content-Type lain (mis. text/plain) dibaca parser bawaan Fastify sebagai teks, bukan berkas.
    if (!Buffer.isBuffer(request.body)) throw new HttpError(415, "jenis_foto_tidak_didukung", "Foto harus berformat JPEG, PNG, atau WebP.");
    const saved = await savePhoto(opts.db, opts.store, user.id, request.body, opts.now(), request.log);
    return reply.code(201).send(saved);
  };
}

export function createSubmitReportHandler(opts: ReportHandlerOptions) {
  return async function submitReportHandler(request: FastifyRequest<{ Body: z.infer<typeof reportSubmission> }>, reply: FastifyReply) {
    const user = await reporter(opts, request);
    const report = await sendReport(opts.db, opts.store, user, request.body, opts.now(), request.log);
    return reply.code(201).send(report);
  };
}
