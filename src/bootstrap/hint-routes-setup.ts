import type { Env } from "../config/env.js";
import { googleHints } from "../hints/google.js";
import { mapboxHints } from "../hints/mapbox.js";
import { hintRoutes } from "../routes/hints-route.js";
import type { App } from "./server-setup.js";

/**
 * Penyedia petunjuk dibuat dan dipakai hanya di berkas ini, tidak pernah lewat container yang juga memegang model AI
 * (ADR-0052; Product Terms Mapbox §1.5). `test/hints-not-for-ai.test.ts` hanya mengizinkan berkas ini di antara modul
 * bootstrap.
 */
export async function hintRoutesSetup(app: App, env: Env, deps: { now: () => Date; fetch?: typeof fetch }) {
  const { now } = deps;
  const { MAPBOX_SECRET_TOKEN: secretToken } = env;
  // Petunjuk aksesibilitas langsung dari penyedia (ADR-0052): mati bawaan, Google hanya dengan kuncinya sendiri.
  const hintProviders = env.PROVIDER_HINTS_ENABLED
    ? [
        ...(secretToken ? [mapboxHints({ token: secretToken, now, fetch: deps.fetch, perDay: env.PROVIDER_HINTS_MAPBOX_PER_DAY })] : []),
        ...(env.GOOGLE_MAPS_API_KEY ? [googleHints({ apiKey: env.GOOGLE_MAPS_API_KEY, now, fetch: deps.fetch, perDay: env.PROVIDER_HINTS_GOOGLE_PER_DAY })] : []),
      ]
    : [];
  await app.register(hintRoutes, { providers: hintProviders, stored: env.PROVIDER_HINTS_ENABLED, now });
}
