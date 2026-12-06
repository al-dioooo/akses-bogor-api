import Fastify from "fastify";
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import type { Env } from "../config/env.js";
import { WEB_SERVER_SECRET_HEADER } from "../http/rate-limit.js";

/** Instance Fastify dengan logger, batas body, dan compiler Zod. Belum ada plugin atau route. */
export function createServer(env: Env) {
  const app = Fastify({
    logger:
      env.NODE_ENV === "test"
        ? false
        : {
            level: env.NODE_ENV === "production" ? "info" : "debug",
            redact: ["req.headers.authorization", "req.headers.cookie", `req.headers["${WEB_SERVER_SECRET_HEADER}"]`],
          },
    trustProxy: true,
    bodyLimit: 1024 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  return app;
}

export type App = ReturnType<typeof createServer>;
