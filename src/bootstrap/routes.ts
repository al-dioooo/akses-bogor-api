import { createAuth } from "../auth/auth.js";
import type { Env } from "../config/env.js";
import { logMailer, resendMailer, type Mailer } from "../email/mailer.js";
import type { createRateLimitKey } from "../http/rate-limit.js";
import { QUESTIONS_PER_ACCOUNT_PER_DAY, dailyLimit } from "../agent/limits.js";
import { agentModel } from "../agent/provider.js";
import { wayFlagsFile } from "../map/accessible-ways.js";
import { mapboxWalking } from "../map/directions.js";
import { valhallaRouter } from "../map/valhalla.js";
import { mapboxSearch } from "../map/search.js";
import { mapTokenSource } from "../map/token.js";
import { photoStoreFromEnv, type PhotoStore } from "../photos/storage.js";
import { adminRoutes } from "../routes/admin.js";
import { adminPlaceRoutes } from "../routes/admin-places.js";
import { agentRoutes } from "../routes/agent.js";
import { assistantRoutes } from "../routes/assistant.js";
import { authRoutes } from "../routes/auth.js";
import { districtRoutes } from "../routes/districts.js";
import { healthRoutes } from "../routes/health.js";
import { mapRoutes } from "../routes/map.js";
import { meRoutes } from "../routes/me.js";
import { placeRoutes } from "../routes/places.js";
import { reportRoutes } from "../routes/reports.js";
import { verifierRoutes } from "../routes/verifier.js";
import { setupHintRoutes } from "./hint-routes.js";
import type { App } from "./server.js";

// Hanya untuk pengembangan lokal tanpa BETTER_AUTH_SECRET. Production tanpa secret mematikan route akun (503).
const DEVELOPMENT_AUTH_SECRET = "rahasia-pengembangan-lokal-aksesbogor-jangan-dipakai-di-production";

type RouteDeps = {
  now: () => Date;
  fetch?: typeof fetch;
  mailer?: Mailer;
  photoStore?: PhotoStore;
  visitorKey: ReturnType<typeof createRateLimitKey>;
};

/**
 * Mendaftarkan semua route dengan urutan tetap. Mengembalikan akun, penyimpanan foto, dan email laporan, yang juga
 * dipakai penjadwal latar belakang.
 */
export async function setupRoutes(app: App, env: Env, deps: RouteDeps) {
  const { now, visitorKey } = deps;
  app.get("/openapi.json", { schema: { hide: true } }, async () => app.swagger());
  await app.register(healthRoutes);
  await app.register(districtRoutes, { disabilityData: env.DISABILITY_DATA_ENABLED });
  await app.register(placeRoutes, { photoBaseUrl: env.PHOTO_PUBLIC_URL, now });
  const { MAPBOX_SECRET_TOKEN: secretToken, MAPBOX_USERNAME: username } = env;
  await app.register(mapRoutes, {
    mapToken: secretToken && username ? mapTokenSource({ secretToken, username, now, fetch: deps.fetch }) : undefined,
    search: secretToken ? mapboxSearch({ token: secretToken, now, fetch: deps.fetch }) : undefined,
  });
  await setupHintRoutes(app, env, { now, fetch: deps.fetch });

  // Akun (ADR-0029) dan email (ADR-0030).
  const development = env.NODE_ENV === "development";
  const mailer =
    deps.mailer ??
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
  await app.register(authRoutes, { auth, mailer, googleEnabled: Boolean(env.GOOGLE_CLIENT_ID), now });
  await app.register(meRoutes, { auth, mailer, now });
  await app.register(adminRoutes, { auth, now });
  // Foto laporan (ADR-0031): R2 bila diatur, folder lokal di development, dan tidak ada di production tanpa R2.
  const photoStore = deps.photoStore ?? photoStoreFromEnv(env);
  await app.register(reportRoutes, { auth, store: photoStore, now });
  await app.register(adminPlaceRoutes, { auth, photoBaseUrl: env.PHOTO_PUBLIC_URL, store: photoStore, now });
  // Tautan di email status laporan memakai origin web pertama (ADR-0039).
  const reportEmail = { mailer, webUrl: env.FRONTEND_ORIGINS[0] ?? "http://localhost:3000" };
  await app.register(verifierRoutes, { auth, photoBaseUrl: env.PHOTO_PUBLIC_URL, store: photoStore, email: reportEmail, now });
  // Agen rute (ADR-0042, ADR-0043, ADR-0047): rute jalan kaki memakai token Mapbox yang sama dengan pencarian tempat,
  // dan model dari Claude API (bawaan) atau OpenRouter dengan batas harian untuk semua pengguna.
  const agentBudget = dailyLimit(env.AGENT_REQUESTS_PER_DAY, now, 0);
  const accountQuestions = dailyLimit(QUESTIONS_PER_ACCOUNT_PER_DAY, now, 7);
  await app.register(agentRoutes, {
    auth,
    enabled: env.ROUTE_AGENT_ENABLED,
    disabilityData: env.DISABILITY_DATA_ENABLED,
    walking: secretToken ? mapboxWalking({ token: secretToken, now, fetch: deps.fetch }) : undefined,
    // Rute OpenStreetMap lewat Valhalla di host yang sama (ADR-0055); mati bila alamatnya kosong.
    accessible: env.ACCESSIBLE_ROUTER_URL
      ? { router: valhallaRouter({ url: env.ACCESSIBLE_ROUTER_URL, fetch: deps.fetch }), ways: env.ACCESSIBLE_ROUTER_WAYS_FILE ? wayFlagsFile(env.ACCESSIBLE_ROUTER_WAYS_FILE) : undefined }
      : undefined,
    model: agentModel(env, { fetch: deps.fetch, budget: agentBudget, log: app.log }),
    assistantEnabled: env.ROUTE_ASSISTANT_ENABLED,
    visitorKey,
    accountQuestions,
    now,
  });
  // Asisten rute publik (ADR-0050) dan Agen AI (ADR-0054): model dengan hitungan sendiri, jadi tidak memakai
  // `AGENT_REQUESTS_PER_DAY`; biayanya dibatasi `ROUTE_ASSISTANT_QUESTIONS_PER_DAY`, juga untuk pertanyaan kontributor.
  await app.register(assistantRoutes, {
    auth,
    enabled: env.ROUTE_ASSISTANT_ENABLED,
    contributorEnabled: env.ROUTE_AGENT_ENABLED,
    disabilityData: env.DISABILITY_DATA_ENABLED,
    model: agentModel(env, { fetch: deps.fetch, log: app.log }),
    questionsPerDay: env.ROUTE_ASSISTANT_QUESTIONS_PER_DAY,
    accountQuestions,
    visitorKey,
    now,
  });

  return { auth, photoStore, reportEmail };
}
