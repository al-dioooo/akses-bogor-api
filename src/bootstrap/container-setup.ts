import { createAuth } from "../auth/auth-service.js";
import { QUESTIONS_PER_ACCOUNT_PER_DAY, dailyLimit } from "../agent/limits.js";
import { agentModel } from "../agent/provider.js";
import type { Env } from "../config/env.js";
import { logMailer, resendMailer, type Mailer } from "../email/mailer.js";
import { createRateLimitKey } from "../http/rate-limit.js";
import { wayFlagsFile } from "../map/accessible-ways.js";
import { mapboxWalking } from "../map/directions.js";
import { mapboxSearch } from "../map/search.js";
import { mapTokenSource } from "../map/token.js";
import { valhallaRouter } from "../map/valhalla.js";
import { photoStoreFromEnv, type PhotoStore } from "../photos/storage.js";
import type { App } from "./server-setup.js";

// Hanya untuk pengembangan lokal tanpa BETTER_AUTH_SECRET. Production tanpa secret mematikan route akun (503).
const DEVELOPMENT_AUTH_SECRET = "rahasia-pengembangan-lokal-aksesbogor-jangan-dipakai-di-production";

/** Pengganti dari tes; lihat docblock `buildApp`. */
export type ContainerOverrides = { now?: () => Date; fetch?: typeof fetch; mailer?: Mailer; photoStore?: PhotoStore };

export type Container = ReturnType<typeof containerSetup>;

/**
 * Objek yang dipakai lebih dari satu route atau penjadwal. Penyedia petunjuk Mapbox dan Google sengaja tidak ada di
 * sini, karena container ini juga memegang model AI (ADR-0052); lihat `hint-routes-setup.ts`.
 */
export function containerSetup(app: App, env: Env, overrides: ContainerOverrides = {}) {
  const now = overrides.now ?? (() => new Date());
  const { fetch } = overrides;
  const { MAPBOX_SECRET_TOKEN: secretToken, MAPBOX_USERNAME: username } = env;
  const visitorKey = createRateLimitKey(env.WEB_SERVER_SECRET);

  const mapToken = secretToken && username ? mapTokenSource({ secretToken, username, now, fetch }) : undefined;
  const search = secretToken ? mapboxSearch({ token: secretToken, now, fetch }) : undefined;

  // Akun (ADR-0029) dan email (ADR-0030).
  const development = env.NODE_ENV === "development";
  const mailer =
    overrides.mailer ??
    (env.RESEND_API_KEY && env.EMAIL_FROM
      ? resendMailer({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM })
      : development
        ? logMailer((message) => app.log.info(message))
        : undefined);
  const authSecret = env.BETTER_AUTH_SECRET ?? (development ? DEVELOPMENT_AUTH_SECRET : undefined);
  const auth = authSecret
    ? createAuth({
        db: app.db,
        secret: authSecret,
        baseURL: env.BETTER_AUTH_URL ?? `http://localhost:${env.PORT}`,
        googleClientId: env.GOOGLE_CLIENT_ID,
      })
    : undefined;
  // Foto laporan (ADR-0031): R2 bila diatur, folder lokal di development, dan tidak ada di production tanpa R2.
  const photoStore = overrides.photoStore ?? photoStoreFromEnv(env);
  // Tautan di email status laporan memakai origin web pertama (ADR-0039).
  const reportEmail = { mailer, webUrl: env.FRONTEND_ORIGINS[0] ?? "http://localhost:3000" };

  // Agen rute (ADR-0042, ADR-0043, ADR-0047): rute jalan kaki memakai token Mapbox yang sama dengan pencarian tempat,
  // dan model dari Claude API (bawaan) atau OpenRouter dengan batas harian untuk semua pengguna.
  const agentBudget = dailyLimit(env.AGENT_REQUESTS_PER_DAY, now, 0);
  const accountQuestions = dailyLimit(QUESTIONS_PER_ACCOUNT_PER_DAY, now, 7);
  const walking = secretToken ? mapboxWalking({ token: secretToken, now, fetch }) : undefined;
  // Rute OpenStreetMap lewat Valhalla di host yang sama (ADR-0055); mati bila alamatnya kosong.
  const accessible = env.ACCESSIBLE_ROUTER_URL
    ? { router: valhallaRouter({ url: env.ACCESSIBLE_ROUTER_URL, fetch }), ways: env.ACCESSIBLE_ROUTER_WAYS_FILE ? wayFlagsFile(env.ACCESSIBLE_ROUTER_WAYS_FILE) : undefined }
    : undefined;
  const contributorModel = agentModel(env, { fetch, budget: agentBudget, log: app.log });
  // Asisten rute publik (ADR-0050) dan Agen AI (ADR-0054): model dengan hitungan sendiri, jadi tidak memakai
  // `AGENT_REQUESTS_PER_DAY`; biayanya dibatasi `ROUTE_ASSISTANT_QUESTIONS_PER_DAY`, juga untuk pertanyaan kontributor.
  const assistantModel = agentModel(env, { fetch, log: app.log });

  return { now, fetch, visitorKey, mapToken, search, mailer, auth, photoStore, reportEmail, accountQuestions, walking, accessible, agentModel: contributorModel, assistantModel };
}
