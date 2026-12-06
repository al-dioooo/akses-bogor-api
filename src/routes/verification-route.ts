import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { errorSchema } from "../http/errors.js";
import { guardedErrors } from "../http/guards.js";
import {
  createClarifyHandler,
  createModerationHandler,
  createPublishHandler,
  createQueueHandler,
  createRecheckHandler,
  createRejectHandler,
  createReviewHandler,
  createReviewPhotoHandler,
  type VerificationHandlerOptions,
} from "../verification/verification-handler.js";
import { clarifyBody, decision, moderationBody, photoIdParams, publishBody, rejectBody, photoVersionQuery, queue, queueQuery, recheckList, reportIdParams, reportPhotoParams, review, reviewPhoto } from "../verification/schemas.js";

export type VerificationRouteOptions = Omit<VerificationHandlerOptions, "db">;

const TAG = "Verifikasi";

/**
 * Panel verifikator (FR-30 sampai FR-38, ADR-0035). Setiap route memeriksa sesi dan peran verifikator atau admin,
 * dan tidak pernah mengembalikan laporan milik verifikator itu sendiri (FR-37).
 */
export const verificationRoutes: FastifyPluginAsyncZod<VerificationRouteOptions> = async (app, opts) => {
  // Handler dibuat sekali, lalu dipasang ke masing-masing route (ADR-0060).
  const handlerOptions = { ...opts, db: app.db };

  app.get(
    "/verifier/reports",
    {
      schema: {
        tags: [TAG],
        summary: "Antrean verifikasi",
        description:
          "Laporan baru, perubahan, dan kekurangan, terlama dulu (FR-30). `status=klarifikasi` berisi laporan yang menunggu jawaban pelapor. Laporan milik verifikator itu sendiri tidak ikut (FR-37); jumlahnya ada di `ownWaiting`, supaya antrean kosong tidak terbaca semua laporan sudah diperiksa.",
        querystring: queueQuery,
        response: { 200: queue, 400: errorSchema, ...guardedErrors },
      },
    },
    createQueueHandler(handlerOptions),
  );

  app.get(
    "/verifier/reports/:id",
    {
      schema: {
        tags: [TAG],
        summary: "Laporan untuk diperiksa",
        description:
          "Semua isian, foto (tanpa alamat; dibuka lewat `GET /verifier/photos/{id}`), titik, klarifikasi, data lokasi saat ini untuk dibandingkan, dan lokasi mirip di sekitar (FR-31). Pelapor hanya disebut dengan nama tampilan. Laporan sendiri menjawab 403 `laporan_sendiri` (FR-37).",
        params: reportIdParams,
        response: { 200: review, 400: errorSchema, 404: errorSchema, ...guardedErrors },
      },
    },
    createReviewHandler(handlerOptions),
  );

  app.get(
    "/verifier/photos/:id",
    {
      schema: {
        tags: [TAG],
        summary: "Foto laporan yang belum terbit",
        description:
          "Berkas WebP dari bucket privat, hanya untuk verifikator dan admin, dengan `Cache-Control: private, no-store` (ADR-0031, ADR-0037). `versi=kabur` memakai area kabur yang tersimpan, sama dengan hasil saat terbit. Foto laporan sendiri 403; foto yang sudah terbit 404 (pakai alamat publiknya).",
        params: photoIdParams,
        querystring: photoVersionQuery,
        produces: ["image/webp"],
        response: { 400: errorSchema, 404: errorSchema, 502: errorSchema, ...guardedErrors },
      },
    },
    createReviewPhotoHandler(handlerOptions),
  );

  app.patch(
    "/verifier/reports/:id/photos/:photoId",
    {
      schema: {
        tags: [TAG],
        summary: "Moderasi foto laporan",
        description:
          "Memperbaiki tag dan keterangan, menyembunyikan foto, atau mengganti area kabur (paling banyak 20, dalam pecahan 0 sampai 1) sebelum keputusan (FR-34, ADR-0037). Tersimpan langsung dan dicatat di log audit tanpa isi keterangan. Laporan yang sudah diputuskan 409 `sudah_diputuskan`.",
        params: reportPhotoParams,
        body: moderationBody,
        response: { 200: reviewPhoto, 400: errorSchema, 404: errorSchema, 409: errorSchema, ...guardedErrors },
      },
    },
    createModerationHandler(handlerOptions),
  );

  app.post(
    "/verifier/reports/:id/publish",
    {
      schema: {
        tags: [TAG],
        summary: "Terbitkan laporan",
        description:
          "Membuat lokasi baru, atau memperbarui lokasi yang sama untuk perubahan dan kekurangan (FR-27, FR-32, FR-33, ADR-0036). Jawaban tanpa bukti menjadi Belum tahu, dan status dihitung dengan aturan pintu masuk dulu. Foto yang tidak disembunyikan disalin ke bucket publik dengan area kabur; foto asli dan foto tersembunyi dihapus (ADR-0037). Galat: 400 `alasan_wajib` atau `isian_wajib`, 409 `sudah_diputuskan` atau `lokasi_berubah`, 422 `di_luar_kota_bogor`, 502 `foto_gagal_diterbitkan`. Pelapor mendapat email (FR-40).",
        params: reportIdParams,
        body: publishBody,
        response: { 200: decision, 400: errorSchema, 404: errorSchema, 409: errorSchema, 422: errorSchema, 502: errorSchema, ...guardedErrors },
      },
    },
    createPublishHandler(handlerOptions),
  );

  app.post(
    "/verifier/reports/:id/reject",
    {
      schema: {
        tags: [TAG],
        summary: "Tolak laporan",
        description:
          "Menolak dengan alasan baku R1 sampai R5 (FR-32). Semua foto laporan dihapus; isian tetap ada untuk Laporan saya. Pelapor mendapat email berisi pesan baku alasannya (FR-40). Laporan yang sudah diputuskan 409 `sudah_diputuskan`; laporan sendiri 403.",
        params: reportIdParams,
        body: rejectBody,
        response: { 200: decision, 400: errorSchema, 404: errorSchema, 409: errorSchema, ...guardedErrors },
      },
    },
    createRejectHandler(handlerOptions),
  );

  app.post(
    "/verifier/reports/:id/clarify",
    {
      schema: {
        tags: [TAG],
        summary: "Minta klarifikasi",
        description:
          "Mengirim pertanyaan ke pelapor lewat email dengan tenggat 7 × 24 jam (FR-32, FR-41, ADR-0036). Tanpa jawaban sampai tenggat, laporan ditolak otomatis dengan R6. Hanya dari status menunggu; laporan yang masih menunggu jawaban 409 `klarifikasi_terbuka`.",
        params: reportIdParams,
        body: clarifyBody,
        response: { 200: decision, 400: errorSchema, 404: errorSchema, 409: errorSchema, ...guardedErrors },
      },
    },
    createClarifyHandler(handlerOptions),
  );

  app.get(
    "/verifier/places/recheck",
    {
      schema: {
        tags: [TAG],
        summary: "Lokasi yang perlu dicek ulang",
        description: "Lokasi yang terakhir diverifikasi lebih dari 12 bulan lalu, terlama dulu, paling banyak 100 (FR-38). Pengecekan ulang memakai Edit lokasi.",
        response: { 200: recheckList, ...guardedErrors },
      },
    },
    createRecheckHandler(handlerOptions),
  );
};
