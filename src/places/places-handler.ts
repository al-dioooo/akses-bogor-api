// Lapisan handler lokasi dan kecamatan (ADR-0060): urusan HTTP di antara route (`routes/places-route.ts`,
// `routes/districts-route.ts`) dan service. Tipe query dan params diturunkan dari skema Zod route.
import type { FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { districtBoundaries } from "../contribute/priority.js";
import type { Db } from "../db/client.js";
import { candidateFeatures, districtDisability, districtPriority, requirePlace } from "./places-service.js";
import { listDistricts, listPlaces, mapPlaces, placeStats, type ReadOptions } from "./queries.js";
import type { candidateQuery, listQuery, mapQuery, placeIdParams } from "./schemas.js";

export type PlaceHandlerOptions = ReadOptions & { db: Db; now: () => Date };

export function createListPlacesHandler(opts: PlaceHandlerOptions) {
  return async function listPlacesHandler(request: FastifyRequest<{ Querystring: z.infer<typeof listQuery> }>) {
    return listPlaces(opts.db, request.query, { photoBaseUrl: opts.photoBaseUrl });
  };
}

export function createMapPlacesHandler(opts: PlaceHandlerOptions) {
  return async function mapPlacesHandler(request: FastifyRequest<{ Querystring: z.infer<typeof mapQuery> }>) {
    return mapPlaces(opts.db, request.query);
  };
}

export function createCandidatesHandler(opts: PlaceHandlerOptions) {
  return async function candidatesHandler(request: FastifyRequest<{ Querystring: z.infer<typeof candidateQuery> }>, reply: FastifyReply) {
    const features = await candidateFeatures(opts.db, request.query);
    reply.header("cache-control", "public, max-age=300");
    return features;
  };
}

export function createPlaceStatsHandler(opts: PlaceHandlerOptions) {
  return async function placeStatsHandler() {
    return placeStats(opts.db);
  };
}

export function createPlaceDetailHandler(opts: PlaceHandlerOptions) {
  return async function placeDetailHandler(request: FastifyRequest<{ Params: z.infer<typeof placeIdParams> }>) {
    return requirePlace(opts.db, request.params.id, opts.now(), { photoBaseUrl: opts.photoBaseUrl });
  };
}

export type DistrictHandlerOptions = {
  db: Db;
  /** `DISABILITY_DATA_ENABLED`. Mati sampai Diskominfo Kota Bogor mengizinkan pemakaian datanya (ADR-0043). */
  disabilityData: boolean;
};

export function createListDistrictsHandler(opts: DistrictHandlerOptions) {
  return async function listDistrictsHandler() {
    return listDistricts(opts.db);
  };
}

export function createBoundariesHandler(opts: DistrictHandlerOptions) {
  return async function boundariesHandler(_request: FastifyRequest, reply: FastifyReply) {
    reply.header("cache-control", "public, max-age=86400");
    return districtBoundaries(opts.db);
  };
}

export function createPriorityHandler(opts: DistrictHandlerOptions) {
  return async function priorityHandler() {
    return districtPriority(opts.db, opts.disabilityData);
  };
}

export function createDisabilityHandler(opts: DistrictHandlerOptions) {
  return async function disabilityHandler() {
    return districtDisability(opts.db, opts.disabilityData);
  };
}
