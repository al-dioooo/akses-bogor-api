import { scheduleCleanup } from "./auth/cleanup.js";
import { setupDatabase } from "./bootstrap/database.js";
import { setupErrorHandler } from "./bootstrap/error-handler.js";
import { setupPlugins } from "./bootstrap/plugins.js";
import { setupRoutes } from "./bootstrap/routes.js";
import { createServer } from "./bootstrap/server.js";
import type { Env } from "./config/env.js";
import type { Db } from "./db/client.js";
import type { Mailer } from "./email/mailer.js";
import { createRateLimitKey } from "./http/rate-limit.js";
import type { PhotoStore } from "./photos/storage.js";
import { schedulePhotoCleanup } from "./photos/cleanup.js";
import { scheduleVerificationJobs } from "./verification/jobs.js";

/**
 * `deps` dipakai tes: `db` (PGlite), `now` (jam tetap), `fetch` (Mapbox tiruan), `mailer` (email ditampung), dan
 * `photoStore` (penyimpanan foto tiruan). Tanpa `db`, aplikasi membuka pool ke `DATABASE_URL`.
 */
export async function buildApp(env: Env, deps: { db?: Db; now?: () => Date; fetch?: typeof fetch; mailer?: Mailer; photoStore?: PhotoStore } = {}) {
  const now = deps.now ?? (() => new Date());
  const app = createServer(env);

  setupDatabase(app, env, deps.db);

  const visitorKey = createRateLimitKey(env.WEB_SERVER_SECRET);
  await setupPlugins(app, env, visitorKey);

  setupErrorHandler(app);

  const { auth, photoStore, reportEmail } = await setupRoutes(app, env, { now, fetch: deps.fetch, mailer: deps.mailer, photoStore: deps.photoStore, visitorKey });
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
