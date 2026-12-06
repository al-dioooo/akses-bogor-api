// Lapisan handler petunjuk penyedia (ADR-0060): urusan HTTP di antara route (`routes/hints-route.ts`) dan service.
// Jawaban tidak disimpan browser atau Cloudflare (ADR-0052). Tipe params dari skema Zod route.
import type { FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import type { Db } from "../db/client.js";
import type { placeIdParams } from "../places/schemas.js";
import { districtAccessibility } from "./districts.js";
import { candidateHints, placeHints } from "./hints-service.js";
import type { HintProvider } from "./provider.js";
import type { candidateHintParams } from "./schemas.js";

export type HintHandlerOptions = {
  db: Db;
  /** Penyedia yang menyala; kosong bila `PROVIDER_HINTS_ENABLED` mati (ADR-0052). */
  providers: readonly HintProvider[];
  /** Salinan tersimpan di baris kandidat OSM ikut ditampilkan; mengikuti `PROVIDER_HINTS_ENABLED`. */
  stored: boolean;
  now: () => Date;
};

export function createPlaceHintsHandler(opts: HintHandlerOptions) {
  return async function placeHintsHandler(request: FastifyRequest<{ Params: z.infer<typeof placeIdParams> }>, reply: FastifyReply) {
    reply.header("cache-control", "private, no-store");
    return placeHints(opts.db, opts.providers, request.params.id, opts.now, request.log);
  };
}

export function createCandidateHintsHandler(opts: HintHandlerOptions) {
  return async function candidateHintsHandler(request: FastifyRequest<{ Params: z.infer<typeof candidateHintParams> }>, reply: FastifyReply) {
    reply.header("cache-control", "private, no-store");
    return candidateHints(opts.db, opts.providers, opts.stored, request.params, request.log);
  };
}

export function createDistrictAccessibilityHandler(opts: HintHandlerOptions) {
  return async function districtAccessibilityHandler(_request: FastifyRequest, reply: FastifyReply) {
    reply.header("cache-control", "private, no-store");
    return districtAccessibility(opts.db, { stored: opts.stored });
  };
}
