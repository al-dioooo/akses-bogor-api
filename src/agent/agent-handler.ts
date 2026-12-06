// Lapisan handler agen rute (ADR-0060): urusan HTTP di antara route (`routes/agent-route.ts`) dan service. Akses
// (fitur menyala, sesi, akun lengkap, atau pengunjung asisten rute publik) dan batas per akun atau per IP diperiksa di
// sini. Rute jalan kaki dan hambatan (`map/walking-route.ts`) serta rute OSM (`map/accessible-route.ts`) hanya untuk
// browser pengguna dan tidak pernah dikirim ke model. Tipe body dari skema Zod route.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { type Auth, currentSession, needsCompletion, requireSession } from "../auth/auth-service.js";
import type { Db } from "../db/client.js";
import { HttpError } from "../http/errors.js";
import { configuredAuth } from "../http/guards.js";
import { throwIfLimited } from "../http/rate-limit.js";
import { noStore } from "../http/reply.js";
import { accessibleRoute, type AccessibleRouteContext } from "../map/accessible-route.js";
import type { WayFlagsSource } from "../map/accessible-ways.js";
import type { WalkingRouter } from "../map/directions.js";
import type { accessibleBody, obstaclesBody, walkingBody } from "../map/schemas.js";
import type { AccessibleRouter } from "../map/valhalla.js";
import { routeObstacles, walkingRoute, type RouteContext } from "../map/walking-route.js";
import { askContributor } from "./agent-service.js";
import { QUESTIONS_PER_ACCOUNT_PER_DAY, dailyLimit, type DailyLimit } from "./limits.js";
import type { AgentModel } from "./model.js";
import { toolDefinitions, type AgentTool } from "./registry.js";
import type { agentAskBody } from "./schemas.js";
import type { ToolContext } from "./tools.js";

export type AgentHandlerOptions = {
  db: Db;
  /** Kosong bila `BETTER_AUTH_SECRET` belum diatur di production. */
  auth?: Auth;
  /** `ROUTE_AGENT_ENABLED`. Mati sampai syarat peluncuran di ADR-0042 terpenuhi. */
  enabled: boolean;
  /** Kosong bila `MAPBOX_SECRET_TOKEN` belum diatur. */
  walking?: WalkingRouter;
  /** Kosong bila `ACCESSIBLE_ROUTER_URL` belum diatur: `POST /route/accessible` menjawab 503 (ADR-0055). */
  accessible?: { router: AccessibleRouter; ways?: WayFlagsSource };
  /** `DISABILITY_DATA_ENABLED`: alat prioritas kecamatan boleh memakai data disabilitas (ADR-0043). */
  disabilityData?: boolean;
  /** Model agen (`provider.ts`); kosong bila OpenRouter dipilih tanpa API key, dan `POST /agent/ask` menjawab sibuk. */
  model?: AgentModel;
  /**
   * `ROUTE_ASSISTANT_ENABLED` (ADR-0050): rute jalan kaki ke lokasi AksesBogor dan hambatannya boleh dipakai tanpa akun,
   * dengan batas per IP dari `visitorKey`.
   */
  assistantEnabled?: boolean;
  visitorKey?: (request: FastifyRequest) => string;
  /** Jatah pertanyaan per akun per hari, satu hitungan dengan asisten rute publik. */
  accountQuestions?: DailyLimit;
  now: () => Date;
};

/** Pemeriksa batas dari `app.createRateLimit`. */
type Limiter = ReturnType<FastifyInstance["createRateLimit"]>;

/**
 * Batas yang dibuat route di plugin agen. Kuncinya `<nama>:<akun>` atau `<nama>:ip:<ip>`, dari `accountOf` yang diisi
 * handler setelah pemanggil diketahui.
 */
export type AgentLimits = { accountOf: WeakMap<FastifyRequest, string>; agentLimit: Limiter; walkingLimit: Limiter; accessibleLimit: Limiter };

const toolContext = (opts: AgentHandlerOptions): ToolContext => ({ db: opts.db, now: opts.now, disabilityData: opts.disabilityData });

/** Batas per akun, atau per IP untuk pengunjung asisten rute publik. */
async function checkLimits(request: FastifyRequest, reply: FastifyReply, limits: Limiter[]) {
  for (const check of limits) {
    throwIfLimited(reply, await check(request), "agen_terlalu_sering", "Batas pemakaian agen rute untuk akun Anda tercapai. Coba lagi nanti.");
  }
  noStore(reply);
}

/** Akun yang boleh memakai agen rute, lalu batas per akun. */
async function member(opts: AgentHandlerOptions, access: AgentLimits, request: FastifyRequest, reply: FastifyReply, limits: Limiter[]) {
  if (!opts.enabled) throw new HttpError(503, "agen_rute_belum_aktif", "Agen rute belum dibuka.");
  const { user } = await requireSession(configuredAuth(opts.auth), opts.db, request, opts.now);
  if (needsCompletion(user)) throw new HttpError(403, "akun_belum_lengkap", "Lengkapi akun dulu sebelum memakai agen rute.");
  access.accountOf.set(request, user.id);
  await checkLimits(request, reply, limits);
}

/**
 * Pemanggil rute jalan kaki dan hambatan. Selama asisten rute publik dibuka (ADR-0050), siapa pun boleh meminta rute
 * ke lokasi AksesBogor atau kandidat OpenStreetMap (ADR-0049): akun yang lengkap dihitung per akun, yang lain per IP.
 */
async function routeCaller(opts: AgentHandlerOptions, access: AgentLimits, request: FastifyRequest, reply: FastifyReply, limits: Limiter[]) {
  if (!opts.assistantEnabled || !opts.visitorKey) return member(opts, access, request, reply, limits);
  const session = opts.auth && request.headers.authorization ? await currentSession(opts.auth, opts.db, request, opts.now) : null;
  access.accountOf.set(request, session && !needsCompletion(session.user) ? session.user.id : `ip:${opts.visitorKey(request)}`);
  await checkLimits(request, reply, limits);
}

export function createToolListHandler(opts: AgentHandlerOptions, access: AgentLimits) {
  return async function toolListHandler(request: FastifyRequest, reply: FastifyReply) {
    await member(opts, access, request, reply, [access.agentLimit]);
    return { tools: toolDefinitions() };
  };
}

export function createToolHandler(opts: AgentHandlerOptions, access: AgentLimits, tool: AgentTool) {
  const toolCtx = toolContext(opts);
  return async function toolHandler(request: FastifyRequest, reply: FastifyReply) {
    await member(opts, access, request, reply, [access.agentLimit]);
    // Setiap alat dipasangkan dengan skema input dan output-nya di registry; serializer Zod memeriksa jawabannya.
    const run = tool.run as (ctx: ToolContext, input: unknown) => Promise<never>;
    return run(toolCtx, request.body);
  };
}

export function createWalkingHandler(opts: AgentHandlerOptions, access: AgentLimits) {
  const routeCtx: RouteContext = { db: opts.db, now: opts.now, walking: opts.walking };
  return async function walkingHandler(request: FastifyRequest<{ Body: z.infer<typeof walkingBody> }>, reply: FastifyReply) {
    await routeCaller(opts, access, request, reply, [access.agentLimit, access.walkingLimit]);
    return walkingRoute(routeCtx, request.body);
  };
}

export function createAccessibleHandler(opts: AgentHandlerOptions, access: AgentLimits) {
  const accessibleCtx: AccessibleRouteContext = { db: opts.db, now: opts.now, router: opts.accessible?.router, ways: opts.accessible?.ways };
  return async function accessibleHandler(request: FastifyRequest<{ Body: z.infer<typeof accessibleBody> }>, reply: FastifyReply) {
    // Diperiksa sebelum batas pemakaian, supaya web bisa tahu fitur ini mati tanpa memakai jatah.
    if (!opts.accessible) throw new HttpError(503, "rute_aksesibel_belum_aktif", "Rute dari data OpenStreetMap belum diatur di server.");
    await routeCaller(opts, access, request, reply, [access.agentLimit, access.accessibleLimit]);
    return accessibleRoute(accessibleCtx, request.body);
  };
}

export function createObstaclesHandler(opts: AgentHandlerOptions, access: AgentLimits) {
  const routeCtx: RouteContext = { db: opts.db, now: opts.now, walking: opts.walking };
  return async function obstaclesHandler(request: FastifyRequest<{ Body: z.infer<typeof obstaclesBody> }>, reply: FastifyReply) {
    await routeCaller(opts, access, request, reply, [access.agentLimit]);
    return routeObstacles(routeCtx, request.body);
  };
}

export function createAskHandler(opts: AgentHandlerOptions, access: AgentLimits) {
  const toolCtx = toolContext(opts);
  const questions = opts.accountQuestions ?? dailyLimit(QUESTIONS_PER_ACCOUNT_PER_DAY, opts.now, 7);
  return async function askHandler(request: FastifyRequest<{ Body: z.infer<typeof agentAskBody> }>, reply: FastifyReply) {
    await member(opts, access, request, reply, [access.agentLimit]);
    return askContributor({ model: opts.model, ctx: toolCtx, questions, account: access.accountOf.get(request)!, log: request.log }, request.body);
  };
}
