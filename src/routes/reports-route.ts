import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { HttpError, errorSchema } from "../http/errors.js";
import { HOUR_MS } from "../http/rate-limit.js";
import { MAX_PHOTO_BYTES, photoTooLarge } from "../photos/process.js";
import {
  PHOTO_UPLOADS_PER_HOUR,
  createLocationCheckHandler,
  createPhotoUploadHandler,
  createSubmitReportHandler,
  type ReportHandlerOptions,
} from "../reports/reports-handler.js";
import { locationCheck, locationCheckBody, reportSubmission, submittedReport, uploadedPhoto } from "../reports/schemas.js";
import { REPORTS_PER_DAY, WAITING_REPORTS } from "../reports/submit.js";

const TAG = "Laporkan";
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

export type ReportRouteOptions = Omit<ReportHandlerOptions, "db">;

/** Route Laporkan (FR-20 sampai FR-27). Laporan masuk antrean verifikasi dan tidak menerbitkan apa pun (ADR-0006). */
export const reportRoutes: FastifyPluginAsyncZod<ReportRouteOptions> = async (app, opts) => {
  // Foto dikirim sebagai badan mentah; hanya berlaku di route dalam plugin ini.
  app.addContentTypeParser(PHOTO_TYPES, { parseAs: "buffer", bodyLimit: MAX_PHOTO_BYTES }, (_request, body, done) => done(null, body));

  const uploaderOf = new WeakMap<FastifyRequest, string>();
  const perAccountUploads = app.createRateLimit({
    max: PHOTO_UPLOADS_PER_HOUR,
    timeWindow: HOUR_MS,
    keyGenerator: (request) => `foto:${uploaderOf.get(request)}`,
  });

  // Handler dibuat sekali, lalu dipasang ke masing-masing route (ADR-0060).
  const handlerOptions = { ...opts, db: app.db };
  const locationCheckHandler = createLocationCheckHandler(handlerOptions);
  const photoUploadHandler = createPhotoUploadHandler(handlerOptions, { uploaderOf, perAccountUploads });
  const submitReportHandler = createSubmitReportHandler(handlerOptions);

  app.post(
    "/reports/location-check",
    {
      schema: {
        tags: [TAG],
        summary: "Cek titik laporan",
        description:
          "Kecamatan dari titik dan lokasi terbit dengan nama mirip dalam radius sekitar 50 m (FR-22, FR-23). Tanpa akun, karena hanya membaca data publik (ADR-0033). Titik dikirim di badan permintaan supaya tidak tercatat di log. Titik di luar Kota Bogor menjawab 422 `di_luar_kota_bogor`.",
        body: locationCheckBody,
        response: { 200: locationCheck, 400: errorSchema, 422: errorSchema },
      },
    },
    locationCheckHandler,
  );

  app.post(
    "/reports/photos",
    {
      schema: {
        tags: [TAG],
        summary: "Unggah satu foto laporan",
        description:
          "Badan permintaan berisi berkas foto mentah dengan `content-type` image/jpeg, image/png, atau image/webp, maksimal 3 MB (ADR-0023, ADR-0031). Jenis dibaca dari byte awal; foto lebih dari 40 megapiksel atau beranimasi ditolak. Foto disimpan sebagai WebP ≤2048 px tanpa metadata di bucket privat, lalu dipasang ke laporan lewat `POST /reports`. Foto yang tidak dipasang dalam 24 jam dihapus. 100 unggahan per akun per jam.",
        consumes: PHOTO_TYPES,
        response: { 201: uploadedPhoto, 400: errorSchema, 401: errorSchema, 403: errorSchema, 413: errorSchema, 415: errorSchema, 429: errorSchema, 502: errorSchema, 503: errorSchema },
      },
      errorHandler: (error) => {
        // Galat dari parser badan permintaan diberi kode dan pesan foto; galat lain diteruskan ke error handler utama.
        if (error.code === "FST_ERR_CTP_BODY_TOO_LARGE") throw photoTooLarge();
        if (error.code === "FST_ERR_CTP_INVALID_MEDIA_TYPE") throw new HttpError(415, "jenis_foto_tidak_didukung", "Foto harus berformat JPEG, PNG, atau WebP.");
        throw error;
      },
    },
    photoUploadHandler,
  );

  app.post(
    "/reports",
    {
      schema: {
        tags: [TAG],
        summary: "Kirim laporan",
        description: `Laporan baru, perubahan (Edit lokasi), atau kekurangan (Laporkan kekurangan) masuk antrean verifikasi dengan status menunggu (FR-20 sampai FR-27). Data lokasi tidak berubah sampai laporan diterbitkan. Kecamatan dihitung ulang dari titik; titik di luar Kota Bogor menjawab 422. Laporan kekurangan memakai nama, kategori, titik, dan patokan lokasi saat ini. Foto harus diunggah akun ini lewat \`POST /reports/photos\` dan belum terpasang; bila tidak, 400 \`foto_tidak_ditemukan\`. Kirim ulang dengan kunci draf yang sama menjawab 201 dengan laporan yang sudah ada, tanpa membuat laporan kedua. Per akun ${REPORTS_PER_DAY} laporan per 24 jam dan ${WAITING_REPORTS} laporan menunggu. Admin boleh mengirim \`publishDirectly\` dengan \`publishReason\`: laporan langsung diterbitkan lewat validasi yang sama dengan verifikasi, tempatnya berlabel admin, Tersedia dan Tidak perlu tanpa foto bertag fasilitas itu disimpan sebagai Belum tahu (\`downgraded\`), dan batas per akun tidak berlaku; akun lain 403 \`bukan_admin\` (ADR-0051). Untuk perubahan dan kekurangan, admin mengirim \`placeVersion\` dari draf; bila lokasi sudah berubah sejak draf dibuat, 409 \`draf_usang\` supaya draf lama tidak menimpa data yang lebih baru.`,
        body: reportSubmission,
        response: { 201: submittedReport, 400: errorSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema, 422: errorSchema, 429: errorSchema, 502: errorSchema, 503: errorSchema },
      },
    },
    submitReportHandler,
  );
};
