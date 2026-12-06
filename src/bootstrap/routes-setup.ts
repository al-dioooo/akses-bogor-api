import type { Env } from "../config/env.js";
import { adminRoutes } from "../routes/admin-route.js";
import { adminPlaceRoutes } from "../routes/admin-places-route.js";
import { agentRoutes } from "../routes/agent-route.js";
import { assistantRoutes } from "../routes/assistant-route.js";
import { authRoutes } from "../routes/auth-route.js";
import { districtRoutes } from "../routes/districts-route.js";
import { healthRoutes } from "../routes/health-route.js";
import { mapRoutes } from "../routes/map-route.js";
import { accountRoutes } from "../routes/account-route.js";
import { placeRoutes } from "../routes/places-route.js";
import { reportRoutes } from "../routes/reports-route.js";
import { verificationRoutes } from "../routes/verification-route.js";
import type { Container } from "./container-setup.js";
import { hintRoutesSetup } from "./hint-routes-setup.js";
import type { App } from "./server-setup.js";

/** Mendaftarkan semua route dengan urutan tetap. Objek yang dipakai bersama dibuat di `container-setup.ts`. */
export async function routesSetup(app: App, env: Env, c: Container) {
  const { now } = c;
  app.get("/openapi.json", { schema: { hide: true } }, async () => app.swagger());
  await app.register(healthRoutes);
  await app.register(districtRoutes, { disabilityData: env.DISABILITY_DATA_ENABLED });
  await app.register(placeRoutes, { photoBaseUrl: env.PHOTO_PUBLIC_URL, now });
  await app.register(mapRoutes, { mapToken: c.mapToken, search: c.search });
  await hintRoutesSetup(app, env, { now, fetch: c.fetch });

  const { auth, mailer, photoStore, reportEmail } = c;
  await app.register(authRoutes, { auth, mailer, googleEnabled: Boolean(env.GOOGLE_CLIENT_ID), now });
  await app.register(accountRoutes, { auth, mailer, now });
  await app.register(adminRoutes, { auth, now });
  await app.register(reportRoutes, { auth, store: photoStore, now });
  await app.register(adminPlaceRoutes, { auth, photoBaseUrl: env.PHOTO_PUBLIC_URL, store: photoStore, now });
  await app.register(verificationRoutes, { auth, photoBaseUrl: env.PHOTO_PUBLIC_URL, store: photoStore, email: reportEmail, now });
  await app.register(agentRoutes, {
    auth,
    enabled: env.ROUTE_AGENT_ENABLED,
    disabilityData: env.DISABILITY_DATA_ENABLED,
    walking: c.walking,
    accessible: c.accessible,
    model: c.agentModel,
    assistantEnabled: env.ROUTE_ASSISTANT_ENABLED,
    visitorKey: c.visitorKey,
    accountQuestions: c.accountQuestions,
    now,
  });
  await app.register(assistantRoutes, {
    auth,
    enabled: env.ROUTE_ASSISTANT_ENABLED,
    contributorEnabled: env.ROUTE_AGENT_ENABLED,
    disabilityData: env.DISABILITY_DATA_ENABLED,
    model: c.assistantModel,
    questionsPerDay: env.ROUTE_ASSISTANT_QUESTIONS_PER_DAY,
    accountQuestions: c.accountQuestions,
    visitorKey: c.visitorKey,
    now,
  });
}
