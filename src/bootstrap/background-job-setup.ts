import { scheduleCleanup } from "../auth/auth-service.js";
import type { Env } from "../config/env.js";
import { schedulePhotoCleanup } from "../photos/cleanup.js";
import { scheduleVerificationJobs } from "../verification/jobs.js";
import type { Container } from "./container-setup.js";
import type { App } from "./server-setup.js";

export function jobsSetup(app: App, env: Env, c: Container) {
  if (env.NODE_ENV === "test") return;

  const stops = [
    schedulePhotoCleanup(app.db, c.photoStore, c.now, app.log),
    scheduleVerificationJobs(app.db, c.photoStore, c.reportEmail, c.now, app.log),
    ...(c.auth ? [scheduleCleanup(app.db, c.now, app.log)] : []),
  ];

  app.addHook("onClose", async () => {
    for (const stop of stops) stop();
  });
}