import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import { jsonSchemaTransform } from "fastify-type-provider-zod";
import type { Env } from "../config/env.js";
import type { App } from "./server-setup.js";
import { createRateLimitKey } from "../http/rate-limit.js";

export type VisitorKey = ReturnType<typeof createRateLimitKey>;
export async function pluginsSetup(app: App, env: Env, visitorKey: VisitorKey) {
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
    !origin ||
    allowedOrigins.has(origin) ||
    (env.NODE_ENV !== "production" && /^http:\/\/localhost:\d+$/.test(origin));

  await app.register(cors, {
    credentials: true,
    origin: (origin, cb) => cb(null, originAllowed(origin)),
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  });

  await app.register(rateLimit, {
    max: 120,
    timeWindow: "1 minute",
    keyGenerator: visitorKey,
    allowList: (request) => request.url === "/healthz",
  });
}