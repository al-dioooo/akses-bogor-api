// Lapisan service agen kontributor (ADR-0060): jatah pertanyaan per akun dan putaran agen untuk `POST /agent/ask`
// (ADR-0042, ADR-0043). Model hanya menerima pertanyaan, giliran sebelumnya, data tempat, dan hasil alat, tidak pernah
// posisi pengguna atau rute; isi yang sampai ke model ditentukan `askAgent` dan `ToolContext`, bukan di sini.
import type { FastifyBaseLogger } from "fastify";
import type { z } from "zod";
import { HttpError } from "../http/errors.js";
import { askAgent } from "./ask.js";
import { QUESTIONS_PER_ACCOUNT_PER_DAY, type DailyLimit } from "./limits.js";
import { AgentBusyError, type AgentModel } from "./model.js";
import type { agentAskBody } from "./schemas.js";
import type { ToolContext } from "./tools.js";

export const agentBusy = () => new HttpError(503, "agen_sibuk", "Agen sedang sibuk, coba lagi nanti.");

export type ContributorQuestion = {
  /** Kosong bila OpenRouter dipilih tanpa API key: agen menjawab sibuk. */
  model?: AgentModel;
  ctx: ToolContext;
  /** Jatah pertanyaan per akun per hari, satu hitungan dengan asisten rute publik. */
  questions: DailyLimit;
  account: string;
  log: FastifyBaseLogger;
};

/** Pertanyaan kontributor; jatah akun dipakai hanya bila model menjawab. */
export async function askContributor({ model, ctx, questions, account, log }: ContributorQuestion, body: z.infer<typeof agentAskBody>) {
  if (!model) throw agentBusy();
  if (!questions.take(account)) {
    throw new HttpError(429, "agen_terlalu_sering", `Batas ${QUESTIONS_PER_ACCOUNT_PER_DAY} pertanyaan per hari untuk akun Anda tercapai. Coba lagi besok.`);
  }
  try {
    return await askAgent({ model, ctx }, body);
  } catch (error) {
    // Pertanyaan yang tidak terjawab tidak memakai jatah harian akun.
    questions.give(account);
    if (error instanceof AgentBusyError) {
      log.warn({ alasan: error.reason }, "agen rute sibuk");
      throw agentBusy();
    }
    throw error;
  }
}
