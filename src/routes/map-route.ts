import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { HttpError, errorSchema } from "../http/errors.js";
import { createMapTokenHandler, createSearchHandler, type MapHandlerOptions } from "../map/map-handler.js";
import { mapToken, searchBody, searchResult } from "../map/schemas.js";

const TAG = "Peta";

export type MapRouteOptions = Omit<MapHandlerOptions, "db">;

export const mapRoutes: FastifyPluginAsyncZod<MapRouteOptions> = async (app, opts) => {
  // Handler dibuat sekali, lalu dipasang ke masing-masing route (ADR-0060).
  const handlerOptions = { ...opts, db: app.db };

  app.get(
    "/map/token",
    {
      schema: {
        tags: [TAG],
        summary: "Token peta untuk browser",
        description:
          "Token Mapbox sementara untuk halaman Peta (FR-05, ADR-0016). Satu token dipakai bersama dan diberikan selama sisa umurnya lebih dari 15 menit. Token rahasia tidak pernah dikirim.",
        response: { 200: mapToken, 502: errorSchema, 503: errorSchema },
      },
    },
    createMapTokenHandler(handlerOptions),
  );

  app.post(
    "/map/search",
    {
      schema: {
        tags: [TAG],
        summary: "Cari tempat untuk pemilih lokasi",
        description:
          "Lokasi AksesBogor bernama mirip, lalu hasil Mapbox Search Box di sekitar Kota Bogor (FR-21, ADR-0032). Tanpa akun. Kata kunci dikirim di badan permintaan supaya tidak tercatat di log. 30 pencarian per menit per klien dan 1.500 per hari untuk semua pengguna; setelah itu 503 `pencarian_penuh`.",
        body: searchBody,
        response: { 200: searchResult, 400: errorSchema, 429: errorSchema, 502: errorSchema, 503: errorSchema },
      },
      config: {
        rateLimit: {
          max: 30,
          timeWindow: 60_000,
          errorResponseBuilder: () => new HttpError(429, "terlalu_sering", "Terlalu banyak pencarian. Tunggu sebentar, lalu coba lagi."),
        },
      },
    },
    createSearchHandler(handlerOptions),
  );
};
