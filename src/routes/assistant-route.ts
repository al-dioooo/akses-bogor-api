import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { createAskHandler, createStatusHandler, type AssistantHandlerOptions } from "../agent/assistant-handler.js";
import { QUESTIONS_PER_ACCOUNT_PER_DAY, QUESTIONS_PER_VISITOR_PER_DAY } from "../agent/limits.js";
import { assistantAskBody, assistantAskResponse, assistantStatus } from "../agent/schemas.js";
import { errorSchema } from "../http/errors.js";
import { HOUR_MS } from "../http/rate-limit.js";

const TAG = "Asisten rute publik";
/** Permintaan ke route asisten per akun atau per IP per jam, sama dengan batas route agen (ADR-0042). */
export const ASSISTANT_CALLS_PER_HOUR = 120;

export type AssistantRouteOptions = Omit<AssistantHandlerOptions, "db">;

/**
 * Asisten rute publik (ADR-0050): siapa pun, dengan atau tanpa akun, bertanya cara ke lokasi AksesBogor dan mendapat
 * jawaban beserta kartu rute. Akun yang sudah lengkap memakai jatah akun; yang lain memakai jatah per IP.
 */
export const assistantRoutes: FastifyPluginAsyncZod<AssistantRouteOptions> = async (app, opts) => {
  const keyOf = new WeakMap<FastifyRequest, string>();
  const hourly = app.createRateLimit({ max: ASSISTANT_CALLS_PER_HOUR, timeWindow: HOUR_MS, keyGenerator: (request) => `asisten:${keyOf.get(request)}` });

  // Handler dibuat sekali, lalu dipasang ke masing-masing route (ADR-0060).
  const handlerOptions = { ...opts, db: app.db };

  app.get(
    "/route-assistant/status",
    {
      schema: {
        tags: [TAG],
        summary: "Apakah asisten rute publik dibuka",
        description: "Dipakai web untuk menampilkan halaman Tanya rute atau pesan belum dibuka. Tanpa sesi.",
        response: { 200: assistantStatus },
      },
    },
    createStatusHandler(handlerOptions),
  );

  app.post(
    "/route-assistant/ask",
    {
      schema: {
        tags: [TAG],
        summary: "Bertanya rute kepada asisten AksesBogor",
        description: `Pertanyaan siapa pun tentang cara ke lokasi AksesBogor, lokasi terdekat, dan data aksesibilitasnya (ADR-0050). Model hanya menerima pertanyaan, giliran sebelumnya, data lokasi, hasil alat, dan apakah titik awal ada; tidak pernah titik awal itu sendiri, koordinat, atau rute. Titik awal dibulatkan ke 4 desimal untuk jarak garis lurus ke lokasi terdekat, tidak disimpan, dan tidak dicatat. Tidak ada percakapan yang disimpan.\n\nAkun yang sudah masuk dan lengkap memakai jatah ${QUESTIONS_PER_ACCOUNT_PER_DAY} pertanyaan per akun per hari WIB, satu hitungan dengan \`POST /agent/ask\`; penanya lain ${QUESTIONS_PER_VISITOR_PER_DAY} pertanyaan per IP per hari WIB. Jatah habis dijawab 429 \`kuota_habis\`. Menjawab 503 \`agen_sibuk\` bila batas harian semua penanya (\`ROUTE_ASSISTANT_QUESTIONS_PER_DAY\`) habis, API key belum diatur, atau model gagal, dan 503 \`asisten_rute_belum_aktif\` selama \`ROUTE_ASSISTANT_ENABLED\` mati. Batas tambahan ${ASSISTANT_CALLS_PER_HOUR} permintaan per akun atau per IP per jam.\n\nAgen AI (ADR-0054): dengan \`contributorTools\`, akun yang sudah lengkap juga mendapat alat agen kontributor (\`find_places_to_contribute\`, \`kecamatan_priority\`, \`show_place_card\`) selama \`ROUTE_AGENT_ENABLED\` menyala, dan jawabannya boleh memuat kartu tempat dan prioritas. Penanya lain tetap mendapat asisten rute publik dan kartu rute saja.`,
        body: assistantAskBody,
        response: { 200: assistantAskResponse, 400: errorSchema, 404: errorSchema, 429: errorSchema, 503: errorSchema },
      },
    },
    createAskHandler(handlerOptions, { keyOf, hourly }),
  );
};
