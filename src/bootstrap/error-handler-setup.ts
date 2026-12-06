import type { FastifyError } from "fastify";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import { HttpError } from "../http/errors.js";
import type { App } from "./server-setup.js";

/** Bentuk galat seragam `{ galat, pesan }` untuk semua route, termasuk 404 alamat yang tidak ada. */
export function errorHandlerSetup(app: App) {
  app.setErrorHandler((error: FastifyError | HttpError, request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({ galat: error.code, pesan: error.message });
    }
    if (hasZodFastifySchemaValidationErrors(error)) {
      return reply.code(400).send({ galat: "input_tidak_valid", pesan: "Data yang dikirim tidak sesuai. Periksa lagi isiannya." });
    }
    if (error.statusCode === 429) {
      return reply.code(429).send({ galat: "terlalu_sering", pesan: "Terlalu banyak permintaan. Tunggu sebentar." });
    }
    if (error.statusCode && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ galat: "permintaan_tidak_valid", pesan: "Permintaan tidak bisa diproses." });
    }
    request.log.error({ err: error }, "galat tak terduga");
    return reply.code(500).send({ galat: "server", pesan: "Terjadi kesalahan di server. Coba lagi." });
  });

  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ galat: "tidak_ditemukan", pesan: "Alamat tidak ditemukan." }));
}
