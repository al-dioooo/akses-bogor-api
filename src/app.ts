import { scheduleCleanup } from "./auth/cleanup.js";
import { containerSetup } from "./bootstrap/container-setup.js";
import { databaseSetup } from "./bootstrap/database-setup.js";
import { errorHandlerSetup } from "./bootstrap/error-handler-setup.js";
import { appPluginSetup } from "./bootstrap/app-plugin-setup.js";
import { routesSetup } from "./bootstrap/routes-setup.js";
import { serverSetup } from "./bootstrap/server-setup.js";
import type { Env } from "./config/env.js";
import type { Db } from "./db/client.js";
import type { Mailer } from "./email/mailer.js";
import type { PhotoStore } from "./photos/storage.js";
import { schedulePhotoCleanup } from "./photos/cleanup.js";
import { scheduleVerificationJobs } from "./verification/jobs.js";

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

  await routesSetup(app, env, c);
  const { now, auth, photoStore, reportEmail } = c;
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
