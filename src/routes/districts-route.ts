import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { boundariesSchema, disabilitySchema, prioritySchema } from "../contribute/schemas.js";
import { errorSchema } from "../http/errors.js";
import {
  createBoundariesHandler,
  createDisabilityHandler,
  createListDistrictsHandler,
  createPriorityHandler,
  type DistrictHandlerOptions,
} from "../places/places-handler.js";
import { districtList } from "../places/schemas.js";

export type DistrictRouteOptions = Omit<DistrictHandlerOptions, "db">;

const TAG = "Lokasi";

export const districtRoutes: FastifyPluginAsyncZod<DistrictRouteOptions> = async (app, opts) => {
  const handlerOptions = { ...opts, db: app.db };

  app.get(
    "/districts",
    {
      schema: {
        tags: [TAG],
        summary: "Daftar kecamatan",
        description: "Enam kecamatan Kota Bogor (ADR-0010) dengan jumlah lokasi terbit, untuk filter kecamatan.",
        response: { 200: districtList },
      },
    },
    createListDistrictsHandler(handlerOptions),
  );

  app.get(
    "/districts/boundaries",
    {
      schema: {
        tags: [TAG],
        summary: "Batas kecamatan",
        description: "Batas keenam kecamatan (ADR-0034) sebagai GeoJSON yang disederhanakan, untuk lapisan peta. Data © kontributor OpenStreetMap (ODbL).",
        response: { 200: boundariesSchema },
      },
    },
    createBoundariesHandler(handlerOptions),
  );

  app.get(
    "/districts/priority",
    {
      schema: {
        tags: [TAG],
        summary: "Prioritas kecamatan untuk kontributor",
        description:
          "Skor 0–100 per kecamatan dari jumlah penyandang disabilitas terdaftar di Dinas Sosial (Open Data Kota Bogor, tahun terbaru) dan kekurangan data AksesBogor (ADR-0043). Menjawab 503 `data_disabilitas_belum_aktif` selama `DISABILITY_DATA_ENABLED` mati, karena syarat portal membatasi pemakaian untuk pihak ketiga tanpa izin Diskominfo.",
        response: { 200: prioritySchema, 503: errorSchema },
      },
    },
    createPriorityHandler(handlerOptions),
  );

  app.get(
    "/districts/disability",
    {
      schema: {
        tags: [TAG],
        summary: "Penyandang disabilitas terdaftar per kecamatan, jenis, dan tahun",
        description:
          "Jumlah penyandang disabilitas yang terdaftar di Dinas Sosial Kota Bogor (Open Data Kota Bogor) per kecamatan, jenis, dan tahun, untuk lapisan Persebaran disabilitas di Peta (ADR-0053). Bukan jumlah seluruh penyandang disabilitas; kalimat batas data dan sumbernya selalu ikut. Menjawab 503 `data_disabilitas_belum_aktif` selama `DISABILITY_DATA_ENABLED` mati.",
        response: { 200: disabilitySchema, 503: errorSchema },
      },
    },
    createDisabilityHandler(handlerOptions),
  );
};
