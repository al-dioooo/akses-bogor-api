import type { Env } from "../config/env.js";
import { adminRoutes } from "../routes/admin.js";
import { adminPlaceRoutes } from "../routes/admin-places.js";
import { agentRoutes } from "../routes/agent.js";
import { assistantRoutes } from "../routes/assistant.js";
import { authRoutes } from "../routes/auth-route.js";
import { districtRoutes } from "../routes/districts.js";
import { healthRoutes } from "../routes/health.js";
import { hintRoutes } from "../routes/hints.js";
import { mapRoutes } from "../routes/map.js";
import { meRoutes } from "../routes/me.js";
import { placeRoutes } from "../routes/places.js";
import { reportRoutes } from "../routes/reports.js";
import { verifierRoutes } from "../routes/verifier.js";
import type { Container } from "./container-setup.js";
import type { App } from "./server-setup.js";
import { FastifyError } from "fastify";
import { HttpError } from "../http/errors.js";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";

export async function routesSetup(app: App, env: Env, c: Container) {
  app.get("/openapi.json", { schema: { hide: true } }, async () => app.swagger());

  await app.register(healthRoutes);
  await app.register(districtRoutes, { disabilityData: env.DISABILITY_DATA_ENABLED });
  await app.register(placeRoutes, { photoBaseUrl: env.PHOTO_PUBLIC_URL, now: c.now });
  await app.register(mapRoutes, { mapToken: c.mapToken, search: c.search });
  await app.register(hintRoutes, { providers: c.hintProviders, stored: env.PROVIDER_HINTS_ENABLED, now: c.now });

  await app.register(authRoutes, { auth: c.auth, mailer: c.mailer, googleEnabled: Boolean(env.GOOGLE_CLIENT_ID), now: c.now });
  await app.register(meRoutes, { auth: c.auth, mailer: c.mailer, now: c.now });
  await app.register(adminRoutes, { auth: c.auth, now: c.now });

  await app.register(reportRoutes, { auth: c.auth, store: c.photoStore, now: c.now });
  await app.register(adminPlaceRoutes, { auth: c.auth, photoBaseUrl: env.PHOTO_PUBLIC_URL, store: c.photoStore, now: c.now });
  await app.register(verifierRoutes, { auth: c.auth, photoBaseUrl: env.PHOTO_PUBLIC_URL, store: c.photoStore, email: c.reportEmail, now: c.now });

  await app.register(agentRoutes, {
    auth: c.auth,
    enabled: env.ROUTE_AGENT_ENABLED,
    disabilityData: env.DISABILITY_DATA_ENABLED,
    walking: c.walking,
    accessible: c.accessible,
    model: c.agentModel,
    assistantEnabled: env.ROUTE_ASSISTANT_ENABLED,
    visitorKey: c.visitorKey,
    accountQuestions: c.accountQuestions,
    now: c.now,
  });
  await app.register(assistantRoutes, {
    auth: c.auth,
    enabled: env.ROUTE_ASSISTANT_ENABLED,
    contributorEnabled: env.ROUTE_AGENT_ENABLED,
    disabilityData: env.DISABILITY_DATA_ENABLED,
    model: c.assistantModel,
    questionsPerDay: env.ROUTE_ASSISTANT_QUESTIONS_PER_DAY,
    accountQuestions: c.accountQuestions,
    visitorKey: c.visitorKey,
    now: c.now,
  });
}


export function errorHandlerSetup(app: App) {
  app.setErrorHandler((error: FastifyError | HttpError, request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({ galat: error.code, pesan: error.message });
    }
    if (hasZodFastifySchemaValidationErrors(error)) {
      return reply.code(400).send({ galat: "input_tidak_valid", pesan: "Data yang dikirim tidak sesuai. Periksa lagi isiannya." });
    }
    if (error.statusCode === 429) {
      return reply.code(429).send({ galat: "terlalu_sering", pesan: "Terlalu banyak permintaan. Tunggu sebentar." });
    }
    if (error.statusCode && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ galat: "permintaan_tidak_valid", pesan: "Permintaan tidak bisa diproses." });
    }
    request.log.error({ err: error }, "galat tak terduga");
    return reply.code(500).send({ galat: "server", pesan: "Terjadi kesalahan di server. Coba lagi." });
  });

  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send({ galat: "tidak_ditemukan", pesan: "Alamat tidak ditemukan." }),
  );
}