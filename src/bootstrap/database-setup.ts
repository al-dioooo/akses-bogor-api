import type { Env } from "../config/env.js";
import { createDb, type Db } from "../db/client.js";
import type { App } from "./server-setup.js";

declare module "fastify" {
  interface FastifyInstance {
    db: Db;
  }
}

/** Memasang `app.db`: database dari tes bila ada, selain itu pool ke `DATABASE_URL` yang ditutup bersama aplikasi. */
export function databaseSetup(app: App, env: Env, injected?: Db) {
  if (injected) {
    app.decorate("db", injected);
    return;
  }
  const { db, pool } = createDb(env.DATABASE_URL, (error) =>
    app.log.warn({ err: error }, "koneksi database terputus; dibuka ulang saat dibutuhkan"),
  );
  app.decorate("db", db);
  app.addHook("onClose", async () => {
    await pool.end();
  });
}
