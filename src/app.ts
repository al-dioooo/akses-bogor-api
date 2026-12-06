import { backgroundJobSetup } from "./bootstrap/background-job-setup.js";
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
  backgroundJobSetup(app, env, c);

  return app;
}
