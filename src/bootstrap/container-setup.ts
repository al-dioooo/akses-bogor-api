import type { Env } from "../config/env.js";
import { createAuth } from "../auth/auth-service.js";
import { logMailer, resendMailer, type Mailer } from "../email/mailer.js";
import { createRateLimitKey } from "../http/rate-limit.js";
import { QUESTIONS_PER_ACCOUNT_PER_DAY, dailyLimit } from "../agent/limits.js";
import { agentModel } from "../agent/provider.js";
import { wayFlagsFile } from "../map/accessible-ways.js";
import { mapboxWalking } from "../map/directions.js";
import { valhallaRouter } from "../map/valhalla.js";
import { mapboxSearch } from "../map/search.js";
import { mapTokenSource } from "../map/token.js";
import { googleHints } from "../hints/google.js";
import { mapboxHints } from "../hints/mapbox.js";
import { photoStoreFromEnv, type PhotoStore } from "../photos/storage.js";
import type { App } from "./server-setup.js";

const DEVELOPMENT_AUTH_SECRET =
  "rahasia-pengembangan-lokal-aksesbogor-jangan-dipakai-di-production";

export type Overrides = {
  now?: () => Date;
  fetch?: typeof fetch;
  mailer?: Mailer;
  photoStore?: PhotoStore;
};

export type Container = ReturnType<typeof buildContainer>;

export function buildContainer(app: App, env: Env, overrides: Overrides = {}) {
  const now = overrides.now ?? (() => new Date());
  const fetchImpl = overrides.fetch;
  const development = env.NODE_ENV === "development";
  const { MAPBOX_SECRET_TOKEN: secretToken, MAPBOX_USERNAME: username } = env;

  const visitorKey = createRateLimitKey(env.WEB_SERVER_SECRET);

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

  const photoStore = overrides.photoStore ?? photoStoreFromEnv(env);

  const mapToken =
    secretToken && username
      ? mapTokenSource({ secretToken, username, now, fetch: fetchImpl })
      : undefined;
  const search = secretToken ? mapboxSearch({ token: secretToken, now, fetch: fetchImpl }) : undefined;
  const walking = secretToken ? mapboxWalking({ token: secretToken, now, fetch: fetchImpl }) : undefined;
  const accessible = env.ACCESSIBLE_ROUTER_URL
    ? {
        router: valhallaRouter({ url: env.ACCESSIBLE_ROUTER_URL, fetch: fetchImpl }),
        ways: env.ACCESSIBLE_ROUTER_WAYS_FILE ? wayFlagsFile(env.ACCESSIBLE_ROUTER_WAYS_FILE) : undefined,
      }
    : undefined;

  const hintProviders = env.PROVIDER_HINTS_ENABLED
    ? [
        ...(secretToken
          ? [mapboxHints({ token: secretToken, now, fetch: fetchImpl, perDay: env.PROVIDER_HINTS_MAPBOX_PER_DAY })]
          : []),
        ...(env.GOOGLE_MAPS_API_KEY
          ? [googleHints({ apiKey: env.GOOGLE_MAPS_API_KEY, now, fetch: fetchImpl, perDay: env.PROVIDER_HINTS_GOOGLE_PER_DAY })]
          : []),
      ]
    : [];

  const agentBudget = dailyLimit(env.AGENT_REQUESTS_PER_DAY, now, 0);
  const accountQuestions = dailyLimit(QUESTIONS_PER_ACCOUNT_PER_DAY, now, 7);
  const agentModelWithBudget = agentModel(env, { fetch: fetchImpl, budget: agentBudget, log: app.log });
  const assistantModel = agentModel(env, { fetch: fetchImpl, log: app.log });

  const reportEmail = {
    mailer,
    webUrl: env.FRONTEND_ORIGINS[0] ?? "http://localhost:3000",
  };

  return {
    now, visitorKey, mailer, auth, photoStore,
    mapToken, search, walking, accessible,
    hintProviders, accountQuestions,
    agentModel: agentModelWithBudget,
    assistantModel,
    reportEmail,
  };
}