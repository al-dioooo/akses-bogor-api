// Lapisan handler asisten rute publik (ADR-0060): urusan HTTP di antara route (`routes/assistant-route.ts`) dan
// service. Siapa pun, dengan atau tanpa akun, boleh bertanya (ADR-0050): akun yang sudah lengkap memakai jatah akun,
// yang lain jatah per IP. Tipe body dari skema Zod route.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { type Auth, currentSession, needsCompletion } from "../auth/auth-service.js";
import type { Db } from "../db/client.js";
import { HttpError } from "../http/errors.js";
import { throwIfLimited } from "../http/rate-limit.js";
import { noStore } from "../http/reply.js";
import { askAssistant } from "./assistant-service.js";
import { QUESTIONS_PER_VISITOR_PER_DAY, dailyLimit, type DailyLimit } from "./limits.js";
import type { AgentModel } from "./model.js";
import type { assistantAskBody, assistantStatus } from "./schemas.js";

export type AssistantHandlerOptions = {
  db: Db;
  /** Kosong bila `BETTER_AUTH_SECRET` belum diatur; semua penanya dianggap pengunjung tanpa akun. */
  auth?: Auth;
  /** `ROUTE_ASSISTANT_ENABLED` (ADR-0050). */
  enabled: boolean;
  /** `ROUTE_AGENT_ENABLED`: akun yang sudah lengkap boleh meminta alat kontributor (Agen AI, ADR-0054). */
  contributorEnabled?: boolean;
  /** `DISABILITY_DATA_ENABLED`: prioritas kecamatan untuk alat kontributor (ADR-0043). */
  disabilityData?: boolean;
  /** Model asisten, tanpa hitungan `AGENT_REQUESTS_PER_DAY` milik Bantu memetakan. Kosong berarti sibuk. */
  model?: AgentModel;
  /** `ROUTE_ASSISTANT_QUESTIONS_PER_DAY`: pertanyaan untuk semua penanya per hari WIB. */
  questionsPerDay: number;
  /** Jatah harian per akun, satu hitungan dengan `POST /agent/ask`. */
  accountQuestions: DailyLimit;
  /** Kunci rate limit pengunjung (IP dari server web atau Cloudflare), dari `createRateLimitKey`. */
  visitorKey: (request: FastifyRequest) => string;
  now: () => Date;
};

/** Pemeriksa batas dari `app.createRateLimit`. */
type Limiter = ReturnType<FastifyInstance["createRateLimit"]>;

export function createStatusHandler(opts: AssistantHandlerOptions) {
  return async function statusHandler(): Promise<z.infer<typeof assistantStatus>> {
    return { enabled: opts.enabled, questionsPerDay: QUESTIONS_PER_VISITOR_PER_DAY };
  };
}

/** Batas per jam dihitung di sini dengan kunci `asisten:akun:<id>` atau `asisten:ip:<ip>` dari `keyOf`. */
export function createAskHandler(opts: AssistantHandlerOptions, limits: { keyOf: WeakMap<FastifyRequest, string>; hourly: Limiter }) {
  const visitorQuestions = dailyLimit(QUESTIONS_PER_VISITOR_PER_DAY, opts.now, 7);
  const everyone = dailyLimit(opts.questionsPerDay, opts.now, 7);
  return async function askHandler(request: FastifyRequest<{ Body: z.infer<typeof assistantAskBody> }>, reply: FastifyReply) {
    if (!opts.enabled) throw new HttpError(503, "asisten_rute_belum_aktif", "Asisten rute belum dibuka.");
    const session = opts.auth && request.headers.authorization ? await currentSession(opts.auth, opts.db, request, opts.now) : null;
    const account = session && !needsCompletion(session.user) ? session.user.id : undefined;
    const key = account ?? opts.visitorKey(request);
    limits.keyOf.set(request, account ? `akun:${account}` : `ip:${key}`);
    throwIfLimited(reply, await limits.hourly(request), "agen_terlalu_sering", "Terlalu banyak permintaan ke asisten. Coba lagi nanti.");
    noStore(reply);
    const quota = account ? opts.accountQuestions : visitorQuestions;
    return askAssistant(
      { db: opts.db, now: opts.now, model: opts.model, contributorEnabled: opts.contributorEnabled, disabilityData: opts.disabilityData, account, key, quota, everyone, log: request.log },
      request.body,
    );
  };
}
