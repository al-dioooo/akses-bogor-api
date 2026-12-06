import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { createAddVerifierHandler, createRevokeVerifierHandler, createTeamHandler, type AdminHandlerOptions } from "../admin/admin-handler.js";
import { teamList, teamMember, teamMemberBody, teamMemberParams } from "../admin/schemas.js";
import { errorSchema } from "../http/errors.js";

export type AdminRouteOptions = Omit<AdminHandlerOptions, "db">;

const TAG = "Admin";

/** Tim verifikator (FR-36, ADR-0035): admin memberi dan mencabut peran verifikator. Peran admin hanya lewat skrip. */
export const adminRoutes: FastifyPluginAsyncZod<AdminRouteOptions> = async (app, opts) => {
  // Handler dibuat sekali, lalu dipasang ke masing-masing route (ADR-0060).
  const handlerOptions = { ...opts, db: app.db };

  app.get(
    "/admin/team",
    {
      schema: {
        tags: [TAG],
        summary: "Tim verifikasi",
        description: "Verifikator dan admin, urut nama. Khusus admin. Tidak ada daftar atau pencarian pengguna lain (ADR-0035).",
        response: { 200: teamList, 401: errorSchema, 403: errorSchema, 503: errorSchema },
      },
    },
    createTeamHandler(handlerOptions),
  );

  app.post(
    "/admin/team",
    {
      schema: {
        tags: [TAG],
        summary: "Jadikan verifikator",
        description:
          "Memberi peran verifikator ke akun dengan email yang tepat. Akun harus sudah ada dan sudah dilengkapi; bila tidak, 404 `akun_tidak_ditemukan` atau 409 `akun_belum_lengkap`. Admin tetap admin. Dicatat di log audit.",
        body: teamMemberBody,
        response: { 200: teamMember, 400: errorSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema, 503: errorSchema },
      },
    },
    createAddVerifierHandler(handlerOptions),
  );

  app.delete(
    "/admin/team/:userId",
    {
      schema: {
        tags: [TAG],
        summary: "Cabut peran verifikator",
        description: "Akun kembali menjadi pengguna biasa dan langsung tidak bisa membuka panel. Peran admin tidak bisa dicabut di sini (409 `admin_lewat_skrip`).",
        params: teamMemberParams,
        response: { 204: z.null(), 400: errorSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema, 409: errorSchema, 503: errorSchema },
      },
    },
    createRevokeVerifierHandler(handlerOptions),
  );
};
