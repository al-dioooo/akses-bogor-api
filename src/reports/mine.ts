import { desc, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Db } from "../db/client.js";
import { places, reports } from "../db/schema.js";
import { iso } from "../lib/time.js";
import type { myReports } from "./schemas.js";

/** Laporan milik satu akun, terbaru dulu, paling banyak 100 (FR-14). */
export async function listMyReports(db: Db, userId: string): Promise<z.infer<typeof myReports>> {
  const rows = await db
    .select({
      id: reports.id,
      kind: reports.kind,
      status: reports.status,
      placeId: reports.placeId,
      // Laporkan menyimpan nama tempat di `submission.name`.
      placeName: sql<string | null>`coalesce(${places.name}, ${reports.submission}->>'name')`,
      submittedAt: reports.submittedAt,
      decidedAt: reports.decidedAt,
      rejectionReason: reports.rejectionReason,
      clarificationQuestion: reports.clarificationQuestion,
      clarificationDueAt: reports.clarificationDueAt,
    })
    .from(reports)
    .leftJoin(places, eq(places.id, reports.placeId))
    .where(eq(reports.reporterId, userId))
    .orderBy(desc(reports.submittedAt))
    .limit(100);
  return {
    items: rows.map((row) => ({
      ...row,
      submittedAt: new Date(row.submittedAt).toISOString(),
      decidedAt: iso(row.decidedAt),
      clarificationDueAt: iso(row.clarificationDueAt),
    })),
  };
}
