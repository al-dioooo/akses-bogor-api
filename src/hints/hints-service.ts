// Lapisan service petunjuk penyedia (ADR-0060, ADR-0052): mencari tempat lalu meminta petunjuk Mapbox dan Google.
// Hanya dipakai `hints-handler.ts`; agen dan asisten tidak pernah mengimpor modul ini (`test/hints-not-for-ai.test.ts`).
import type { FastifyBaseLogger } from "fastify";
import { getOsmPlace, type OsmTarget } from "../contribute/facilities.js";
import type { Db } from "../db/client.js";
import { HttpError } from "../http/errors.js";
import { getPlace } from "../places/queries.js";
import { lookupHints, type HintProvider } from "./provider.js";
import { storedHints, withStored } from "./stored.js";

/** Petunjuk untuk lokasi AksesBogor; kosong tanpa memeriksa tempat bila tidak ada penyedia yang menyala. */
export async function placeHints(db: Db, providers: readonly HintProvider[], id: string, now: () => Date, log: FastifyBaseLogger) {
  if (providers.length === 0) return { hints: [] };
  const place = await getPlace(db, id, now());
  if (!place) throw new HttpError(404, "lokasi_tidak_ditemukan", "Lokasi tidak ditemukan.");
  return { hints: await lookupHints({ name: place.name, location: place.location, category: place.category }, providers, log) };
}

/** Petunjuk untuk kandidat OpenStreetMap, ditambah salinan tersimpan selama `stored` menyala. */
export async function candidateHints(db: Db, providers: readonly HintProvider[], stored: boolean, target: OsmTarget, log: FastifyBaseLogger) {
  if (providers.length === 0 && !stored) return { hints: [] };
  const place = await getOsmPlace(db, target);
  if (!place) throw new HttpError(404, "kandidat_tidak_ditemukan", "Tempat tidak ditemukan.");
  const live = await lookupHints({ name: place.name, location: place.location, category: place.category }, providers, log);
  return { hints: stored ? withStored(live, await storedHints(db, target)) : live };
}
