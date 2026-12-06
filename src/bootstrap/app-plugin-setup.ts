import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import { jsonSchemaTransform } from "fastify-type-provider-zod";
import type { Env } from "../config/env.js";
import type { createRateLimitKey } from "../http/rate-limit.js";
import type { App } from "./server-setup.js";

/** Plugin bersama, berurutan: swagger, CORS, lalu rate limit umum per pengunjung (`visitorKey`). */
export async function appPluginSetup(app: App, env: Env, visitorKey: ReturnType<typeof createRateLimitKey>) {
  await app.register(swagger, {
    openapi: {
      info: {
        title: "AksesBogor API",
        version: "0.1.0",
        description: "API AksesBogor. Dibuat otomatis dari skema Zod di setiap route.",
      },
    },
    transform: jsonSchemaTransform,
  });

  const allowedOrigins = new Set(env.FRONTEND_ORIGINS);
  const originAllowed = (origin?: string) =>
    !origin || allowedOrigins.has(origin) || (env.NODE_ENV !== "production" && /^http:\/\/localhost:\d+$/.test(origin));
  await app.register(cors, {
    credentials: true,
    origin: (origin, callback) => callback(null, originAllowed(origin)),
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  });
  await app.register(rateLimit, {
    max: 120,
    timeWindow: "1 minute",
    keyGenerator: visitorKey,
    allowList: (request) => request.url === "/healthz",
  });
}
