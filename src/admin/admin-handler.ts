// Lapisan handler admin (ADR-0060): urusan HTTP di antara route (`routes/admin-route.ts` untuk tim verifikasi,
// `routes/admin-places-route.ts` untuk kelola tempat) dan service. Logika tetap di modul yang sudah ada: peran
// (`roles.ts`), baca tempat untuk admin (`places.ts`), dan ubah tempat (`edit.ts`). Setiap handler memeriksa sesi dan
// peran admin di sini, bukan di web; verifikator dan pengguna mendapat 403. Tipe params, query, dan body dari skema Zod.
import type { FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { type Auth, requireAdmin } from "../auth/auth-service.js";
import type { Db } from "../db/client.js";
import { configuredAuth } from "../http/guards.js";
import { noStore } from "../http/reply.js";
import type { PhotoStore } from "../photos/storage.js";
import type { placeIdParams } from "../places/schemas.js";
import { createPlace, restorePlace, unpublishPlace, updatePlace } from "./edit.js";
import { getAdminPlace, listAdminPlaces, listCandidates, placeHistory } from "./places.js";
import { listTeam, revokeVerifier, setRoleByEmail } from "./roles.js";
import type { adminPlaceBody, adminPlaceQuery, adminPlaceUpdateBody, candidateQuery, reasonBody, saveResult, teamList, teamMember, teamMemberBody, teamMemberParams } from "./schemas.js";

export type AdminHandlerOptions = { db: Db; auth?: Auth; now: () => Date };
export type AdminPlaceHandlerOptions = AdminHandlerOptions & { photoBaseUrl?: string; store?: PhotoStore };

const admin = (opts: AdminHandlerOptions, request: FastifyRequest) => requireAdmin(configuredAuth(opts.auth), opts.db, request, opts.now);

type PlaceRequest<T = unknown> = FastifyRequest<{ Params: z.infer<typeof placeIdParams>; Body: T }>;

// Tim verifikasi (FR-36, ADR-0035): admin memberi dan mencabut peran verifikator. Peran admin hanya lewat skrip.

export function createTeamHandler(opts: AdminHandlerOptions) {
  return async function teamHandler(request: FastifyRequest, reply: FastifyReply): Promise<z.infer<typeof teamList>> {
    await admin(opts, request);
    noStore(reply);
    return { items: (await listTeam(opts.db)) as z.infer<typeof teamMember>[] };
  };
}

export function createAddVerifierHandler(opts: AdminHandlerOptions) {
  return async function addVerifierHandler(request: FastifyRequest<{ Body: z.infer<typeof teamMemberBody> }>): Promise<z.infer<typeof teamMember>> {
    const user = await admin(opts, request);
    const { member: found } = await setRoleByEmail(opts.db, request.body.email, "verifikator", { userId: user.id }, opts.now(), { keepAdmin: true });
    return found as z.infer<typeof teamMember>;
  };
}

export function createRevokeVerifierHandler(opts: AdminHandlerOptions) {
  return async function revokeVerifierHandler(request: FastifyRequest<{ Params: z.infer<typeof teamMemberParams> }>, reply: FastifyReply) {
    const user = await admin(opts, request);
    await revokeVerifier(opts.db, request.params.userId, { userId: user.id }, opts.now());
    return reply.code(204).send(null);
  };
}

// Kelola tempat (ADR-0051).

export function createListAdminPlacesHandler(opts: AdminPlaceHandlerOptions) {
  return async function listAdminPlacesHandler(request: FastifyRequest<{ Querystring: z.infer<typeof adminPlaceQuery> }>, reply: FastifyReply) {
    await admin(opts, request);
    noStore(reply);
    return listAdminPlaces(opts.db, request.query);
  };
}

export function createAdminPlaceHandler(opts: AdminPlaceHandlerOptions) {
  return async function adminPlaceHandler(request: PlaceRequest, reply: FastifyReply) {
    await admin(opts, request);
    noStore(reply);
    return getAdminPlace(opts.db, request.params.id, { photoBaseUrl: opts.photoBaseUrl });
  };
}

export function createPlaceHistoryHandler(opts: AdminPlaceHandlerOptions) {
  return async function placeHistoryHandler(request: PlaceRequest, reply: FastifyReply) {
    await admin(opts, request);
    noStore(reply);
    return placeHistory(opts.db, request.params.id);
  };
}

export function createCandidatesHandler(opts: AdminPlaceHandlerOptions) {
  return async function candidatesHandler(request: FastifyRequest<{ Querystring: z.infer<typeof candidateQuery> }>, reply: FastifyReply) {
    await admin(opts, request);
    noStore(reply);
    return listCandidates(opts.db, request.query);
  };
}

export function createAddPlaceHandler(opts: AdminPlaceHandlerOptions) {
  return async function addPlaceHandler(request: FastifyRequest<{ Body: z.infer<typeof adminPlaceBody> }>, reply: FastifyReply) {
    const user = await admin(opts, request);
    const saved = await createPlace(opts.db, opts.store, user.id, request.body, opts.now(), request.log);
    return reply.code(201).send({ placeId: saved.placeId, status: saved.status, downgraded: saved.downgraded });
  };
}

export function createUpdatePlaceHandler(opts: AdminPlaceHandlerOptions) {
  return async function updatePlaceHandler(request: PlaceRequest<z.infer<typeof adminPlaceUpdateBody>>): Promise<z.infer<typeof saveResult>> {
    const user = await admin(opts, request);
    const saved = await updatePlace(opts.db, opts.store, user.id, request.params.id, request.body, opts.now(), request.log);
    return { placeId: saved.placeId, status: saved.status, downgraded: saved.downgraded };
  };
}

export function createUnpublishPlaceHandler(opts: AdminPlaceHandlerOptions) {
  return async function unpublishPlaceHandler(request: PlaceRequest<z.infer<typeof reasonBody>>, reply: FastifyReply) {
    const user = await admin(opts, request);
    await unpublishPlace(opts.db, { userId: user.id }, request.params.id, request.body.reason, opts.now());
    return reply.code(204).send(null);
  };
}

export function createRestorePlaceHandler(opts: AdminPlaceHandlerOptions) {
  return async function restorePlaceHandler(request: PlaceRequest<z.infer<typeof reasonBody>>, reply: FastifyReply) {
    const user = await admin(opts, request);
    await restorePlace(opts.db, { userId: user.id }, request.params.id, request.body.reason, opts.now());
    return reply.code(204).send(null);
  };
}
