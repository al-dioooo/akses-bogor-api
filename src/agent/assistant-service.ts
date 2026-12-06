// Lapisan service asisten rute publik dan Agen AI (ADR-0060): jatah pertanyaan per akun atau per IP, batas harian
// semua penanya, dan putaran agen untuk `POST /route-assistant/ask` (ADR-0050, ADR-0054). Model hanya menerima
// pertanyaan, giliran sebelumnya, data lokasi, hasil alat, dan apakah titik awal ada; titik awal sendiri hanya masuk
// `ToolContext.position` untuk jarak garis lurus dan tidak pernah sampai ke model.
import type { FastifyBaseLogger } from "fastify";
import type { z } from "zod";
import type { Db } from "../db/client.js";
import { HttpError } from "../http/errors.js";
import { askAgent } from "./ask.js";
import { ASSISTANT_PROFILE } from "./assistant-prompt.js";
import { CONTRIBUTOR_ASSISTANT_PROFILE } from "./contributor-assistant.js";
import { QUESTIONS_PER_ACCOUNT_PER_DAY, QUESTIONS_PER_VISITOR_PER_DAY, type DailyLimit } from "./limits.js";
import { AgentBusyError, type AgentModel } from "./model.js";
import type { assistantAskBody } from "./schemas.js";
import type { ToolContext } from "./tools.js";

export const assistantBusy = () => new HttpError(503, "agen_sibuk", "Asisten sedang sibuk. Coba lagi nanti.");

export type AssistantQuestion = {
  db: Db;
  now: () => Date;
  /** Kosong berarti sibuk. */
  model?: AgentModel;
  /** `ROUTE_AGENT_ENABLED`: akun yang sudah lengkap boleh meminta alat kontributor (Agen AI, ADR-0054). */
  contributorEnabled?: boolean;
  /** `DISABILITY_DATA_ENABLED`: prioritas kecamatan untuk alat kontributor (ADR-0043). */
  disabilityData?: boolean;
  /** Id akun yang sudah lengkap; kosong untuk pengunjung. */
  account?: string;
  /** Kunci jatah: id akun, atau kunci IP pengunjung. */
  key: string;
  /** Jatah per akun (satu hitungan dengan `POST /agent/ask`) atau per IP. */
  quota: DailyLimit;
  /** `ROUTE_ASSISTANT_QUESTIONS_PER_DAY`: pertanyaan untuk semua penanya per hari WIB. */
  everyone: DailyLimit;
  log: FastifyBaseLogger;
};

/** Pertanyaan ke asisten; jatah dipakai hanya bila model menjawab. */
export async function askAssistant(q: AssistantQuestion, body: z.infer<typeof assistantAskBody>) {
  const { account, key, quota, everyone } = q;
  if (!q.model) throw assistantBusy();

  if (!quota.take(key)) {
    const limit = account ? QUESTIONS_PER_ACCOUNT_PER_DAY : QUESTIONS_PER_VISITOR_PER_DAY;
    const hint = account ? "" : ", atau masuk untuk memakai jatah akun Anda";
    throw new HttpError(429, "kuota_habis", `Jatah ${limit} pertanyaan hari ini sudah habis. Coba lagi besok${hint}.`);
  }
  if (!everyone.take()) {
    quota.give(key);
    throw assistantBusy();
  }
  const { from, contributorTools, ...question } = body;
  // Alat kontributor hanya untuk akun yang sudah lengkap, dan hanya bila web memintanya: halaman Tanya rute di web
  // lama tidak mengenal kartu tempat dan prioritas.
  const contributor = Boolean(contributorTools && account && q.contributorEnabled);
  const ctx: ToolContext = { db: q.db, now: q.now, position: from, ...(contributor ? { disabilityData: q.disabilityData } : {}) };
  try {
    const result = await askAgent({ model: q.model, ctx, profile: contributor ? CONTRIBUTOR_ASSISTANT_PROFILE : ASSISTANT_PROFILE }, question);
    return contributor ? result : { ...result, cards: result.cards.filter((card) => card.type === "rute") };
  } catch (error) {
    // Pertanyaan yang tidak terjawab tidak memakai jatah.
    quota.give(key);
    everyone.give();
    if (error instanceof AgentBusyError) {
      q.log.warn({ alasan: error.reason }, "asisten rute sibuk");
      throw assistantBusy();
    }
    throw error;
  }
}
