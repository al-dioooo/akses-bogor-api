// Lapisan handler Peta (ADR-0060): urusan HTTP di antara route (`routes/map-route.ts`) dan service. Tipe body
// diturunkan dari skema Zod route.
import type { FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import type { Db } from "../db/client.js";
import { noStore } from "../http/reply.js";
import { placesNamed } from "../places/queries.js";
import { issueMapToken, searchMapbox, type PlaceSearch } from "./map-service.js";
import type { searchBody } from "./schemas.js";
import type { MapToken } from "./token.js";

export type MapHandlerOptions = {
  db: Db;
  /** Kosong bila MAPBOX_SECRET_TOKEN belum diatur. */
  mapToken?: () => Promise<MapToken>;
  /** Pencarian Mapbox Search Box; kosong bila MAPBOX_SECRET_TOKEN belum diatur. */
  search?: PlaceSearch;
};

export function createMapTokenHandler(opts: MapHandlerOptions) {
  return async function mapTokenHandler(request: FastifyRequest, reply: FastifyReply) {
    const token = await issueMapToken(opts.mapToken, request.log);
    noStore(reply);
    return token;
  };
}

export function createSearchHandler(opts: MapHandlerOptions) {
  return async function searchHandler(request: FastifyRequest<{ Body: z.infer<typeof searchBody> }>, reply: FastifyReply) {
    const { q, near } = request.body;
    const results = await searchMapbox(opts.search, q, near, request.log);
    noStore(reply);
    // Lokasi AksesBogor bernama mirip ditampilkan sebelum hasil Mapbox.
    return { places: await placesNamed(opts.db, q), results };
  };
}
