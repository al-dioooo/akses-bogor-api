import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import {
  createAccessibleHandler,
  createAskHandler,
  createObstaclesHandler,
  createToolHandler,
  createToolListHandler,
  createWalkingHandler,
  type AgentHandlerOptions,
} from "../agent/agent-handler.js";
import { QUESTIONS_PER_ACCOUNT_PER_DAY } from "../agent/limits.js";
import { AGENT_TOOLS } from "../agent/registry.js";
import { agentAskBody, agentAskResponse, toolList } from "../agent/schemas.js";
import { errorSchema } from "../http/errors.js";
import { HOUR_MS } from "../http/rate-limit.js";
import { accessibleBody, accessibleResponse, obstaclesBody, obstaclesResponse, walkingBody, walkingResponse } from "../map/schemas.js";

const TAG_AGENT = "Agen rute";
const TAG_ROUTE = "Rute jalan kaki";
/** Permintaan ke semua route agen dan rute per akun per jam: cukup untuk belasan pertanyaan dan beberapa rute. */
export const AGENT_CALLS_PER_HOUR = 120;
/** Rute jalan kaki per akun per jam; setiap rute memakai satu permintaan Mapbox Directions. */
export const WALKING_ROUTES_PER_HOUR = 30;
/** Rute OpenStreetMap per akun per jam; Valhalla berjalan di host sendiri, jadi batas ini menjaga beban server. */
export const ACCESSIBLE_ROUTES_PER_HOUR = 30;

export type AgentRouteOptions = Omit<AgentHandlerOptions, "db">;

const errors = { 400: errorSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema, 422: errorSchema, 429: errorSchema, 502: errorSchema, 503: errorSchema };
const COMMON =
  "Hanya untuk akun yang sudah masuk dan melengkapi akun (ADR-0042). Menjawab 503 `agen_rute_belum_aktif` selama `ROUTE_AGENT_ENABLED` mati. Semua route agen dan rute berbagi batas 120 permintaan per akun per jam. Data dikirim di badan permintaan supaya tidak tercatat di log.";
const VISITORS =
  "Selama `ROUTE_ASSISTANT_ENABLED` menyala, route ini juga untuk pengunjung tanpa akun asisten rute publik, untuk lokasi AksesBogor dan kandidat OpenStreetMap, dengan batas per IP (ADR-0050).";
const APP_ONLY = "Dipanggil browser pengguna sendiri dan hasilnya hanya ditampilkan kepadanya; tidak pernah dikirim ke model (Product Terms Mapbox §1.5).";

/**
 * Agen rute (ADR-0042) dengan dua jenis pemanggil. `/agent/tools/*` adalah alat untuk model, tanpa posisi pengguna.
 * `/route/*` adalah rute jalan kaki dan hambatan di dekatnya untuk browser pengguna, tidak pernah untuk model.
 */
export const agentRoutes: FastifyPluginAsyncZod<AgentRouteOptions> = async (app, opts) => {
  const accountOf = new WeakMap<FastifyRequest, string>();
  const limit = (name: string, max: number) => app.createRateLimit({ max, timeWindow: HOUR_MS, keyGenerator: (request) => `${name}:${accountOf.get(request)}` });
  const agentLimit = limit("agen", AGENT_CALLS_PER_HOUR);
  const walkingLimit = limit("agen-rute", WALKING_ROUTES_PER_HOUR);
  const accessibleLimit = limit("rute-aksesibel", ACCESSIBLE_ROUTES_PER_HOUR);

  // Handler dibuat sekali, lalu dipasang ke masing-masing route (ADR-0060).
  const handlerOptions = { ...opts, db: app.db };
  const access = { accountOf, agentLimit, walkingLimit, accessibleLimit };

  app.get(
    "/agent/tools",
    {
      schema: {
        tags: [TAG_AGENT],
        summary: "Daftar alat untuk model",
        description: `Larik \`tools\` format OpenAI (type, nama, deskripsi, dan JSON Schema parameter) untuk alat yang boleh dipanggil model. ${COMMON}`,
        response: { 200: toolList, 401: errorSchema, 403: errorSchema, 429: errorSchema, 503: errorSchema },
      },
    },
    createToolListHandler(handlerOptions, access),
  );

  for (const tool of AGENT_TOOLS) {
    app.post(
      `/agent/tools/${tool.name}`,
      {
        schema: { tags: [TAG_AGENT], summary: tool.name, description: `${tool.description}\n\n${COMMON}`, body: tool.input, response: { 200: tool.output, ...errors } },
      },
      createToolHandler(handlerOptions, access, tool),
    );
  }

  app.post(
    "/route/walking",
    {
      schema: {
        tags: [TAG_ROUTE],
        summary: "Rute jalan kaki ke pin lokasi",
        description: `Rute jalan kaki Mapbox dari posisi pengguna ke pin lokasi (biasanya pintu masuk utama): jarak, waktu, langkah, garis rute, kalimat peringatan tetap, dan atribusi. Profil jalan kaki tidak memperhitungkan tangga, kerb, atau kemiringan, jadi antarmuka selalu menampilkan \`warning\`. Posisi dibulatkan ke 4 desimal sebelum dikirim ke Mapbox Directions, harus di dalam Kota Bogor dan paling jauh 10 km dari tujuan, dan jawaban Mapbox tidak disimpan. ${APP_ONLY}\n\n${COMMON} ${VISITORS} Batas tambahan 30 rute per akun atau per IP per jam dan 1.000 rute per hari untuk semua pengguna.`,
        body: walkingBody,
        response: { 200: walkingResponse, ...errors },
      },
    },
    createWalkingHandler(handlerOptions, access),
  );

  app.post(
    "/route/accessible",
    {
      schema: {
        tags: [TAG_ROUTE],
        summary: "Rute pejalan kaki dari data OpenStreetMap",
        description: `Rute dari Valhalla di server AksesBogor sendiri, dengan data OpenStreetMap Kota Bogor (ADR-0055): profil \`kursi_roda\` (tanpa tangga, lebih memilih trotoar dan jalur pejalan kaki) atau \`jalan_kaki\`. Jawabannya memuat jarak, waktu, langkah dalam bahasa Indonesia, garis rute, cakupan data trotoar, permukaan, dan kerb, peringatan, label tetap \`note\`, dan atribusi OSM. Rute tidak pernah dijamin bisa dilewati. Menjawab 503 \`rute_aksesibel_belum_aktif\` selama \`ACCESSIBLE_ROUTER_URL\` kosong; API tidak menggantinya dengan rute Mapbox. 422 \`tanpa_rute_kursi_roda\` bila profil kursi roda tidak menemukan jalur. Posisi dibulatkan ke 4 desimal, harus di dalam Kota Bogor dan paling jauh 10 km dari tujuan, dan tidak disimpan. Dipanggil browser pengguna sendiri dan hasilnya hanya ditampilkan kepadanya; tidak pernah dikirim ke model.\n\n${COMMON} ${VISITORS} Batas tambahan ${ACCESSIBLE_ROUTES_PER_HOUR} rute per akun atau per IP per jam.`,
        body: accessibleBody,
        response: { 200: accessibleResponse, ...errors },
      },
    },
    createAccessibleHandler(handlerOptions, access),
  );

  app.post(
    "/route/obstacles",
    {
      schema: {
        tags: [TAG_ROUTE],
        summary: "Hambatan OpenStreetMap di dekat rute",
        description: `Tangga, kerb, ramp, lift, pintu masuk, dan guiding block yang tercatat di OpenStreetMap dalam 20 m (paling jauh 50 m) dari garis rute, urut dari awal rute, dengan tautan ke OSM. Data OSM bisa tidak lengkap; daftar kosong bukan berarti jalannya bebas hambatan. ${APP_ONLY}\n\n${COMMON} ${VISITORS}`,
        body: obstaclesBody,
        response: { 200: obstaclesResponse, ...errors },
      },
    },
    createObstaclesHandler(handlerOptions, access),
  );

  app.post(
    "/agent/ask",
    {
      schema: {
        tags: [TAG_AGENT],
        summary: "Bertanya kepada agen AksesBogor untuk kontributor",
        description: `Pertanyaan kontributor: tempat yang perlu dipetakan, jawaban fasilitas terverifikasi, regulasi, aturan AksesBogor, dan cara melapor (ADR-0043). Penyandang disabilitas yang menanyakan rute aksesibel atau tempat tanpa data terverifikasi mendapat jawaban bahwa datanya belum tersedia. Model hanya menerima pertanyaan, giliran sebelumnya, data tempat, dan hasil alat, tidak pernah posisi pengguna atau rute. Tidak ada percakapan yang disimpan. Menjawab 503 \`agen_sibuk\` bila batas harian semua pengguna atau saldo penyedia model habis, API key belum diatur, atau model gagal, dan 429 setelah ${QUESTIONS_PER_ACCOUNT_PER_DAY} pertanyaan per akun per hari WIB.\n\n${COMMON}`,
        body: agentAskBody,
        response: { 200: agentAskResponse, ...errors },
      },
    },
    createAskHandler(handlerOptions, access),
  );
};
