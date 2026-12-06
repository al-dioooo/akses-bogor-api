import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  createAnswerClarificationHandler,
  createCompleteHandler,
  createDeleteAccountHandler,
  createMeHandler,
  createMyReportHandler,
  createMyReportsHandler,
  createRenameHandler,
  type AccountHandlerOptions,
} from "../auth/account-handler.js";
import { userSchema } from "../auth/auth-service.js";
import { PRIVACY_POLICY_VERSION } from "../auth/rules.js";
import { completeBody, myReportParams, renameBody } from "../auth/schemas.js";
import { errorSchema } from "../http/errors.js";
import { clarificationBody, myReport, myReports } from "../reports/schemas.js";

export type AccountRouteOptions = Omit<AccountHandlerOptions, "db">;

const TAG = "Akun";

/** Route untuk akun yang sedang masuk. Server web mengirim token sesi sebagai `Authorization: Bearer` (ADR-0029). */
export const accountRoutes: FastifyPluginAsyncZod<AccountRouteOptions> = async (app, opts) => {
  // Handler dibuat sekali, lalu dipasang ke masing-masing route (ADR-0060).
  const handlerOptions = { ...opts, db: app.db };

  app.get(
    "/me",
    {
      schema: {
        tags: [TAG],
        summary: "Akun yang sedang masuk",
        description: "Nama tampilan, email, dan peran (FR-12). `needsCompletion` benar berarti web mengarahkan ke Lengkapi Akun.",
        response: { 200: userSchema, 401: errorSchema, 503: errorSchema },
      },
    },
    createMeHandler(handlerOptions),
  );

  app.post(
    "/me/complete",
    {
      schema: {
        tags: [TAG],
        summary: "Lengkapi akun",
        description: `Menyimpan nama tampilan dan persetujuan Kebijakan Privasi beserta waktu dan versinya (FR-11, FR-12). Versi saat ini: ${PRIVACY_POLICY_VERSION}. Versi lain menjawab 409 \`versi_kebijakan_berbeda\`.`,
        body: completeBody,
        response: { 200: userSchema, 400: errorSchema, 401: errorSchema, 409: errorSchema, 503: errorSchema },
      },
    },
    createCompleteHandler(handlerOptions),
  );

  app.patch(
    "/me",
    {
      schema: {
        tags: [TAG],
        summary: "Ubah nama tampilan",
        description: "Email tidak bisa diubah di MVP (ADR-0029). Akun harus sudah dilengkapi.",
        body: renameBody,
        response: { 200: userSchema, 400: errorSchema, 401: errorSchema, 403: errorSchema, 503: errorSchema },
      },
    },
    createRenameHandler(handlerOptions),
  );

  app.get(
    "/me/reports",
    {
      schema: {
        tags: [TAG],
        summary: "Laporan saya",
        description: "Laporan milik akun ini dengan statusnya, alasan penolakan, dan pertanyaan klarifikasi, terbaru dulu (FR-14).",
        response: { 200: myReports, 401: errorSchema, 503: errorSchema },
      },
    },
    createMyReportsHandler(handlerOptions),
  );

  app.get(
    "/me/reports/:id",
    {
      schema: {
        tags: [TAG],
        summary: "Satu laporan saya",
        description: "Status, jumlah foto, serta pertanyaan klarifikasi dan jawaban untuk halaman jawab di Laporan saya (FR-41, ADR-0036). Laporan akun lain 404.",
        params: myReportParams,
        response: { 200: myReport, 400: errorSchema, 401: errorSchema, 404: errorSchema, 503: errorSchema },
      },
    },
    createMyReportHandler(handlerOptions),
  );

  app.post(
    "/me/reports/:id/clarification",
    {
      schema: {
        tags: [TAG],
        summary: "Jawab klarifikasi",
        description:
          "Menjawab pertanyaan verifikator yang terbuka, sekali, sebelum tenggat 7 hari, dengan teks dan foto baru dari `POST /reports/photos` (total foto laporan paling banyak 10). Laporan kembali ke antrean di posisi aslinya. Galat: 404 laporan akun lain, 409 `tidak_menunggu_jawaban` atau `tenggat_lewat`, 400 `foto_terlalu_banyak` atau `foto_tidak_ditemukan`.",
        params: myReportParams,
        body: clarificationBody,
        response: { 200: z.object({ status: z.literal("menunggu") }), 400: errorSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema, 503: errorSchema },
      },
    },
    createAnswerClarificationHandler(handlerOptions),
  );

  app.delete(
    "/me",
    {
      schema: {
        tags: [TAG],
        summary: "Hapus akun",
        description:
          "Langsung menghapus akun, semua sesi, dan laporan yang belum terbit beserta fotonya (FR-13, ADR-0024). Laporan terbit tetap tayang tanpa pelapor. Email konfirmasi dikirim ke alamat lama; galat pengiriman tidak membatalkan penghapusan.",
        response: { 204: z.null().describe("Akun dihapus"), 401: errorSchema, 503: errorSchema },
      },
    },
    createDeleteAccountHandler(handlerOptions),
  );
};
