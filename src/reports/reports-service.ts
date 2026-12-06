// Lapisan service Laporkan (ADR-0060): simpan foto dan kirim laporan, tanpa HTTP. Aturan laporan tetap di
// `submit.ts` dan `location.ts`; terbit langsung oleh admin di `admin/edit.ts` (ADR-0051).
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { z } from "zod";
import { publishSubmission } from "../admin/edit.js";
import type { Db } from "../db/client.js";
import { photos } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import { processPhoto } from "../photos/process.js";
import { reportPhotoKey, type PhotoStore } from "../photos/storage.js";
import type { reportSubmission } from "./schemas.js";
import { submitReport } from "./submit.js";

/** Memproses dan menyimpan satu foto laporan yang belum terpasang (ADR-0023, ADR-0031). */
export async function savePhoto(db: Db, store: PhotoStore, uploaderId: string, body: Buffer, now: Date, log: FastifyBaseLogger) {
  const photo = await processPhoto(body);
  const id = randomUUID();
  const storageKey = reportPhotoKey(id);
  // Baris dulu, lalu berkas: bila menyimpan berkas gagal, barisnya dibuang sehingga tidak ada berkas tanpa baris.
  await db.insert(photos).values({ id, uploaderId, storageKey, altText: "", width: photo.width, height: photo.height, bytes: photo.bytes, createdAt: now });
  try {
    await store.put(storageKey, photo.data, photo.contentType);
  } catch (error) {
    await db.delete(photos).where(eq(photos.id, id));
    log.warn({ err: error }, "foto gagal disimpan");
    throw new HttpError(502, "foto_gagal_disimpan", "Foto gagal disimpan. Coba unggah lagi.");
  }
  return { id, width: photo.width, height: photo.height, bytes: photo.bytes };
}

/** Laporan masuk antrean verifikasi, atau langsung terbit bila admin memintanya (ADR-0051). */
export async function sendReport(
  db: Db,
  store: PhotoStore | undefined,
  reporter: { id: string; role: string },
  submission: z.infer<typeof reportSubmission>,
  now: Date,
  log: FastifyBaseLogger,
) {
  const { publishDirectly, publishReason, placeVersion, ...body } = submission;
  if (publishDirectly) {
    // Pengecualian FR-37 khusus admin (ADR-0051); verifikator dan pengguna tetap lewat antrean.
    if (reporter.role !== "admin") throw new HttpError(403, "bukan_admin", "Hanya admin AksesBogor yang bisa menerbitkan langsung.");
    const { report, downgraded } = await publishSubmission(db, store, reporter.id, body, { reason: publishReason!, placeVersion }, now, log);
    return { ...report, downgraded };
  }
  const { report } = await submitReport(db, reporter.id, body, now);
  return report;
}
