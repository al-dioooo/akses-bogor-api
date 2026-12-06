import type { Env } from "./config/env.js";
import type { Db } from "./db/client.js";
import { databaseSetup } from "./bootstrap/database-setup.js";
import { buildContainer, type Overrides } from "./bootstrap/container-setup.js";
import { jobsSetup } from "./bootstrap/background-job-setup.js";
import { pluginsSetup } from "./bootstrap/app-plugin-setup.js";
import { errorHandlerSetup, routesSetup } from "./bootstrap/routes-setup.js";
import { createServer } from "./bootstrap/server-setup.js";

export async function buildApp(env: Env, deps: Overrides & { db?: Db } = {}) {
  const app = createServer(env);

  databaseSetup(app, env, deps.db);
  const container = buildContainer(app, env, deps);

  await pluginsSetup(app, env, container.visitorKey);
  errorHandlerSetup(app);
  await routesSetup(app, env, container);
  jobsSetup(app, env, container);

  return app;
}