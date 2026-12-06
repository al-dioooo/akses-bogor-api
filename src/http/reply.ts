import type { FastifyReply } from "fastify";

/** Jawaban milik satu akun atau satu permintaan yang tidak boleh disimpan cache browser maupun Cloudflare. */
export const noStore = (reply: FastifyReply) => reply.header("cache-control", "no-store");
