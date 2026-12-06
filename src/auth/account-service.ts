// Siklus hidup akun (ADR-0029): lengkapi dan ubah akun, hapus akun atas permintaan, dan pembersihan berkala. Lapisan
// service (ADR-0060).
import { and, eq, inArray, isNull, lt, ne, notExists, or, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../db/client.js";
import { photoDeletions, photos, reports, sessions, users, verifications } from "../db/schema.js";
import { accountDeletedEmail, type Mailer } from "../email/mailer.js";
import { HttpError } from "../http/errors.js";
import { HOUR_MS } from "../lib/time.js";
import { needsCompletion, toUser } from "./auth-service.js";
import { INCOMPLETE_ACCOUNT_HOURS, PRIVACY_POLICY_VERSION, SESSION_MAX_DAYS } from "./rules.js";
import { codeIdentifier } from "./sign-in-service.js";

async function updateUser(db: Db, id: string, values: Partial<typeof users.$inferInsert>, now: () => Date) {
  const [row] = await db
    .update(users)
    .set({ ...values, updatedAt: now() })
    .where(eq(users.id, id))
    .returning();
  return toUser({ ...row!, name: row!.displayName });
}

/** Lengkapi akun: nama tampilan dan persetujuan Kebijakan Privasi beserta waktu dan versinya (FR-11, FR-12). */
export async function completeAccount(db: Db, userId: string, body: { displayName: string; privacyPolicyVersion: string }, now: () => Date) {
  if (body.privacyPolicyVersion !== PRIVACY_POLICY_VERSION) {
    throw new HttpError(409, "versi_kebijakan_berbeda", "Kebijakan Privasi baru saja diperbarui. Muat ulang halaman, baca versi terbaru, lalu setujui lagi.");
  }
  return updateUser(db, userId, { displayName: body.displayName, privacyConsentAt: now(), privacyPolicyVersion: PRIVACY_POLICY_VERSION }, now);
}

/** Ubah nama tampilan; email tidak bisa diubah di MVP (ADR-0029). Akun harus sudah dilengkapi. */
export async function renameAccount(db: Db, user: Parameters<typeof needsCompletion>[0] & { id: string }, displayName: string, now: () => Date) {
  if (needsCompletion(user)) throw new HttpError(403, "akun_belum_lengkap", "Lengkapi akun dulu sebelum mengubah nama.");
  return updateUser(db, user.id, { displayName }, now);
}

/** Hapus akun, lalu kirim email konfirmasi ke alamat lama; galat pengiriman tidak membatalkan penghapusan (FR-13). */
export async function closeAccount(db: Db, mailer: Mailer | undefined, userId: string, log: FastifyBaseLogger) {
  const deleted = await deleteAccount(db, userId);
  // Alamat email hanya ada di memori untuk email terakhir ini; di database sudah terhapus.
  if (deleted && mailer) {
    try {
      await mailer(accountDeletedEmail(deleted.email));
    } catch (error) {
      log.warn({ err: error }, "email konfirmasi akun dihapus gagal dikirim");
    }
  }
}

/**
 * Menghapus akun beserta data pribadinya dalam satu transaksi (FR-13, ADR-0024):
 * - laporan yang belum terbit (menunggu, klarifikasi, ditolak) beserta fotonya;
 * - foto dari laporan terbit yang tidak lolos moderasi;
 * - foto yang sudah diunggah tetapi belum dipasang ke laporan (ADR-0031);
 * - akun, semua sesi, tautan Google, dan kode email yang tersisa.
 *
 * Laporan terbit dan fotonya yang tayang tetap ada; `reporter_id`, `reviewer_id`, penanya klarifikasi, dan pengubah di
 * log audit menjadi kosong lewat `ON DELETE SET NULL`. Klarifikasi dan antrean email laporan yang dihapus ikut terhapus
 * lewat `ON DELETE CASCADE`, termasuk foto dari jawaban klarifikasi. Berkas foto yang dihapus dicatat di
 * `photo_deletions` untuk dihapus dari R2.
 *
 * Mengembalikan email akun supaya email konfirmasi bisa dikirim, atau null bila akunnya sudah tidak ada.
 */
export async function deleteAccount(db: Db, userId: string): Promise<{ email: string } | null> {
  return db.transaction(async (tx) => {
    const [user] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId));
    if (!user) return null;

    const removedPhotos = await tx
      .select({ id: photos.id, storageKey: photos.storageKey })
      .from(photos)
      .innerJoin(reports, eq(photos.reportId, reports.id))
      .where(and(eq(reports.reporterId, userId), or(ne(reports.status, "diterbitkan"), ne(photos.moderation, "tayang"))));
    removedPhotos.push(...(await tx.select({ id: photos.id, storageKey: photos.storageKey }).from(photos).where(eq(photos.uploaderId, userId))));
    if (removedPhotos.length > 0) {
      await tx
        .insert(photoDeletions)
        .values(removedPhotos.map(({ storageKey }) => ({ storageKey })))
        .onConflictDoNothing();
      await tx.delete(photos).where(
        inArray(
          photos.id,
          removedPhotos.map(({ id }) => id),
        ),
      );
    }

    await tx.delete(reports).where(and(eq(reports.reporterId, userId), ne(reports.status, "diterbitkan")));
    await tx.delete(verifications).where(eq(verifications.identifier, codeIdentifier(user.email)));
    await tx.delete(users).where(eq(users.id, userId));
    return { email: user.email };
  });
}

/**
 * Pembersihan berkala (ADR-0029): akun yang tidak dilengkapi dalam 24 jam, sesi yang kedaluwarsa atau lebih dari 90
 * hari, dan kode email kedaluwarsa. Akun yang punya laporan tidak pernah dihapus di sini.
 */
export async function cleanUpAccounts(db: Db, now: Date) {
  const incompleteBefore = new Date(now.getTime() - INCOMPLETE_ACCOUNT_HOURS * HOUR_MS);
  const sessionsBefore = new Date(now.getTime() - SESSION_MAX_DAYS * 24 * HOUR_MS);
  const [removedUsers, removedSessions, removedCodes] = [
    await db
      .delete(users)
      .where(
        and(
          isNull(users.privacyConsentAt),
          lt(users.createdAt, incompleteBefore),
          notExists(db.select({ one: sql`1` }).from(reports).where(sql`${reports.reporterId} = ${users.id}`)),
        ),
      )
      .returning({ id: users.id }),
    await db
      .delete(sessions)
      .where(or(lt(sessions.expiresAt, now), lt(sessions.createdAt, sessionsBefore)))
      .returning({ id: sessions.id }),
    await db.delete(verifications).where(lt(verifications.expiresAt, now)).returning({ id: verifications.id }),
  ];
  return { users: removedUsers.length, sessions: removedSessions.length, codes: removedCodes.length };
}

/** Menjalankan pembersihan saat server mulai lalu setiap jam. Mengembalikan fungsi untuk menghentikannya. */
export function scheduleCleanup(db: Db, now: () => Date, log: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void }) {
  const run = async () => {
    try {
      const removed = await cleanUpAccounts(db, now());
      if (removed.users + removed.sessions + removed.codes > 0) log.info(removed, "pembersihan akun");
    } catch (error) {
      log.warn({ err: error }, "pembersihan akun gagal");
    }
  };
  void run();
  const timer = setInterval(() => void run(), HOUR_MS);
  timer.unref();
  return () => clearInterval(timer);
}
