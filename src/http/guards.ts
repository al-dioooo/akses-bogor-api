import { HttpError } from "./errors.js";

/**
 * Konfigurasi akun untuk route yang butuh sesi. Kosong bila `BETTER_AUTH_SECRET` belum diatur di production, dan route
 * itu menjawab 503 `akun_belum_diatur`.
 */
export function configuredAuth<T>(auth: T | undefined): T {
  if (!auth) throw new HttpError(503, "akun_belum_diatur", "Fitur akun belum diatur di server.");
  return auth;
}
