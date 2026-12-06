import { scheduleCleanup } from "../auth/cleanup.js";
import type { Env } from "../config/env.js";
import { schedulePhotoCleanup } from "../photos/cleanup.js";
import type { PhotoStore } from "../photos/storage.js";
import type { EmailOptions } from "../verification/emails.js";
import { scheduleVerificationJobs } from "../verification/jobs.js";
import type { App } from "./server.js";

type JobDeps = { now: () => Date; photoStore?: PhotoStore; reportEmail: EmailOptions; authEnabled: boolean };

/**
 * Penjadwal latar belakang: pembersihan foto, tugas verifikasi, dan pembersihan akun (hanya bila akun diatur).
 * Tidak berjalan saat tes, dan berhenti saat aplikasi ditutup.
 */
export function setupJobs(app: App, env: Env, deps: JobDeps) {
  if (env.NODE_ENV === "test") return;
  const { now, photoStore, reportEmail } = deps;
  const stops = [
    schedulePhotoCleanup(app.db, photoStore, now, app.log),
    scheduleVerificationJobs(app.db, photoStore, reportEmail, now, app.log),
    ...(deps.authEnabled ? [scheduleCleanup(app.db, now, app.log)] : []),
  ];
  app.addHook("onClose", async () => {
    for (const stop of stops) stop();
  });
}
