import { scheduleCleanup } from "./auth/cleanup.js";
import { containerSetup } from "./bootstrap/container-setup.js";
import { databaseSetup } from "./bootstrap/database-setup.js";
import { errorHandlerSetup } from "./bootstrap/error-handler-setup.js";
import { appPluginSetup } from "./bootstrap/app-plugin-setup.js";
import { serverSetup } from "./bootstrap/server-setup.js";
import type { Env } from "./config/env.js";
import type { Db } from "./db/client.js";
import type { Mailer } from "./email/mailer.js";
import type { PhotoStore } from "./photos/storage.js";
import { googleHints } from "./hints/google.js";
import { mapboxHints } from "./hints/mapbox.js";
import { schedulePhotoCleanup } from "./photos/cleanup.js";
import { scheduleVerificationJobs } from "./verification/jobs.js";
import { adminRoutes } from "./routes/admin.js";
import { adminPlaceRoutes } from "./routes/admin-places.js";
import { agentRoutes } from "./routes/agent.js";
import { assistantRoutes } from "./routes/assistant.js";
import { authRoutes } from "./routes/auth.js";
import { districtRoutes } from "./routes/districts.js";
import { healthRoutes } from "./routes/health.js";
import { mapRoutes } from "./routes/map.js";
import { meRoutes } from "./routes/me.js";
import { placeRoutes } from "./routes/places.js";
import { hintRoutes } from "./routes/hints.js";
import { reportRoutes } from "./routes/reports.js";
import { verifierRoutes } from "./routes/verifier.js";

/**
 * `deps` dipakai tes: `db` (PGlite), `now` (jam tetap), `fetch` (Mapbox tiruan), `mailer` (email ditampung), dan
 * `photoStore` (penyimpanan foto tiruan). Tanpa `db`, aplikasi membuka pool ke `DATABASE_URL`.
 */
export async function buildApp(env: Env, deps: { db?: Db; now?: () => Date; fetch?: typeof fetch; mailer?: Mailer; photoStore?: PhotoStore } = {}) {
  const app = serverSetup(env);

  databaseSetup(app, env, deps.db);
  const c = containerSetup(app, env, deps);

  await appPluginSetup(app, env, c.visitorKey);

  errorHandlerSetup(app);

  const { now } = c;
  app.get("/openapi.json", { schema: { hide: true } }, async () => app.swagger());
  await app.register(healthRoutes);
  await app.register(districtRoutes, { disabilityData: env.DISABILITY_DATA_ENABLED });
  await app.register(placeRoutes, { photoBaseUrl: env.PHOTO_PUBLIC_URL, now });
  await app.register(mapRoutes, { mapToken: c.mapToken, search: c.search });
  const { MAPBOX_SECRET_TOKEN: secretToken } = env;
  // Petunjuk aksesibilitas langsung dari penyedia (ADR-0052): mati bawaan, Google hanya dengan kuncinya sendiri.
  const hintProviders = env.PROVIDER_HINTS_ENABLED
    ? [
        ...(secretToken ? [mapboxHints({ token: secretToken, now, fetch: deps.fetch, perDay: env.PROVIDER_HINTS_MAPBOX_PER_DAY })] : []),
        ...(env.GOOGLE_MAPS_API_KEY ? [googleHints({ apiKey: env.GOOGLE_MAPS_API_KEY, now, fetch: deps.fetch, perDay: env.PROVIDER_HINTS_GOOGLE_PER_DAY })] : []),
      ]
    : [];
  await app.register(hintRoutes, { providers: hintProviders, stored: env.PROVIDER_HINTS_ENABLED, now });

  const { auth, mailer, photoStore, reportEmail } = c;
  await app.register(authRoutes, { auth, mailer, googleEnabled: Boolean(env.GOOGLE_CLIENT_ID), now });
  await app.register(meRoutes, { auth, mailer, now });
  await app.register(adminRoutes, { auth, now });
  await app.register(reportRoutes, { auth, store: photoStore, now });
  await app.register(adminPlaceRoutes, { auth, photoBaseUrl: env.PHOTO_PUBLIC_URL, store: photoStore, now });
  await app.register(verifierRoutes, { auth, photoBaseUrl: env.PHOTO_PUBLIC_URL, store: photoStore, email: reportEmail, now });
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
  if (env.NODE_ENV !== "test") {
    const stop = schedulePhotoCleanup(app.db, photoStore, now, app.log);
    app.addHook("onClose", async () => stop());
  }
  if (env.NODE_ENV !== "test") {
    const stop = scheduleVerificationJobs(app.db, photoStore, reportEmail, now, app.log);
    app.addHook("onClose", async () => stop());
  }
  if (auth && env.NODE_ENV !== "test") {
    const stop = scheduleCleanup(app.db, now, app.log);
    app.addHook("onClose", async () => stop());
  }

  return app;
}
