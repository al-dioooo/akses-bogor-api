import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { errorSchema } from "../http/errors.js";
import {
  createCandidatesHandler,
  createListPlacesHandler,
  createMapPlacesHandler,
  createPlaceDetailHandler,
  createPlaceStatsHandler,
  type PlaceHandlerOptions,
} from "../places/places-handler.js";
import { candidateMap, candidateQuery, listQuery, mapQuery, placeDetail, placeIdParams, placeList, placeMap, placeStats as placeStatsSchema } from "../places/schemas.js";

export type PlaceRouteOptions = Omit<PlaceHandlerOptions, "db">;

export const placeRoutes: FastifyPluginAsyncZod<PlaceRouteOptions> = async (app, opts) => {
  // Handler dibuat sekali, lalu dipasang ke masing-masing route (ADR-0060).
  const handlerOptions = { ...opts, db: app.db };

  app.get(
    "/places",
    {
      schema: {
        tags: ["Lokasi"],
        summary: "Daftar lokasi untuk Jelajahi",
        description: "Pencarian nama sebagian kata (FR-02) dan filter kategori, kecamatan, fasilitas, status (FR-03). Urut nama.",
        querystring: listQuery,
        response: { 200: placeList, 400: errorSchema },
      },
    },
    createListPlacesHandler(handlerOptions),
  );

  app.get(
    "/places/map",
    {
      schema: {
        tags: ["Lokasi"],
        summary: "Titik lokasi untuk peta",
        description: "GeoJSON FeatureCollection untuk sumber Mapbox, dengan filter yang sama seperti daftar (FR-05). Maksimal 2000 titik.",
        querystring: mapQuery,
        response: { 200: placeMap, 400: errorSchema },
      },
    },
    createMapPlacesHandler(handlerOptions),
  );

  app.get(
    "/places/candidates",
    {
      schema: {
        tags: ["Lokasi"],
        summary: "Kandidat Belum ada data dari OpenStreetMap",
        description:
          "Kampus, masjid, halte, dan rumah sakit di OpenStreetMap tanpa lokasi AksesBogor berkategori sama dalam 50 m, untuk lapisan \"Belum ada data\" di Peta (ADR-0049). Kandidat belum diperiksa tim: tanpa status, tidak terhitung sebagai lokasi terbit, dan `wheelchair` adalah nilai mentah tag OSM. Data © kontributor OpenStreetMap (ODbL); atribusi di `source` wajib tampil bersama datanya.",
        querystring: candidateQuery,
        response: { 200: candidateMap, 400: errorSchema },
      },
    },
    createCandidatesHandler(handlerOptions),
  );

  app.get(
    "/places/stats",
    {
      schema: {
        tags: ["Lokasi"],
        summary: "Angka untuk Beranda",
        description: "Jumlah lokasi per kategori dan statistik dampak, dihitung dari data (FR-01).",
        response: { 200: placeStatsSchema },
      },
    },
    createPlaceStatsHandler(handlerOptions),
  );

  app.get(
    "/places/:id",
    {
      schema: {
        tags: ["Lokasi"],
        summary: "Detail lokasi",
        description: "Fasilitas dengan alasan dan catatan, ringkasan X dari Y, fasilitas penentu status, foto, dan tanda perlu dicek ulang (FR-06, FR-07, FR-38).",
        params: placeIdParams,
        response: { 200: placeDetail, 400: errorSchema, 404: errorSchema },
      },
    },
    createPlaceDetailHandler(handlerOptions),
  );
};
