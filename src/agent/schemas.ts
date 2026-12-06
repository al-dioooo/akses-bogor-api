// Skema Zod untuk agen rute kontributor (ADR-0042, ADR-0043). Skema ini juga menjadi API spec (docs/openapi.json).
import { z } from "zod";
import { prioritySchema } from "../contribute/schemas.js";
import { placeCardSchema, routeCardSchema } from "./cards.js";

/** Giliran sebelumnya dari browser. */
const history = z
  .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(1000) }))
  .max(6)
  .optional()
  .describe("Giliran sebelumnya yang disimpan browser selama halaman terbuka; server tidak menyimpannya");

/** Satu sumber jawaban: lokasi AksesBogor atau potongan basis pengetahuan. */
const source = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("lokasi"),
    placeId: z.uuid(),
    name: z.string(),
    lastVerifiedAt: z.iso.datetime(),
    verifiedBy: z.enum(["tim", "admin"]).describe("`admin`: diterbitkan langsung oleh admin, web tidak menyebutnya terverifikasi (ADR-0051)"),
  }),
  z.object({ type: z.literal("pengetahuan"), citation: z.string(), title: z.string(), url: z.url(), license: z.string(), attribution: z.string().nullable() }),
]);

/** Kartu prioritas kecamatan di bawah jawaban. */
const priorityCard = prioritySchema.extend({ type: z.literal("prioritas") });

/** Larik `tools` format OpenAI untuk `GET /agent/tools`. */
export const toolList = z.object({
  tools: z.array(
    z.object({
      type: z.literal("function"),
      function: z.object({ name: z.string(), description: z.string(), parameters: z.record(z.string(), z.unknown()).describe("JSON Schema parameter alat") }),
    }),
  ),
});

export const agentAskBody = z.object({
  placeId: z.uuid().optional().describe("Id lokasi AksesBogor bila pengguna bertanya dari halaman tempat itu"),
  question: z.string().trim().min(2).max(500).describe("Pertanyaan pengguna"),
  history,
});
export const agentAskResponse = z.object({
  answer: z.string().describe("Jawaban agen dalam bahasa Indonesia"),
  sources: z.array(source).describe("Data terverifikasi AksesBogor dan potongan basis pengetahuan yang dibaca agen untuk jawaban ini"),
  model: z.string().nullable().describe("Model yang menjawab, mis. claude-haiku-5-5"),
  cards: z
    .array(z.union([placeCardSchema, routeCardSchema, priorityCard]))
    .describe("Kartu untuk ditampilkan web di bawah jawaban: tempat, rute (dihitung web dari posisi pengguna), atau prioritas kecamatan. Isinya tidak dikirim ke model"),
});
