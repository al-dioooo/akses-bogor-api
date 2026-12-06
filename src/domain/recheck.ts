// Batas cek ulang data tempat (FR-38), dipakai Detail (`needsRecheck`) dan antrean cek ulang verifikator.

/** 12 bulan sebelum `now`. Data yang terakhir diverifikasi sebelum waktu ini perlu dicek ulang. */
export const recheckBefore = (now: Date) => {
  const before = new Date(now);
  before.setUTCMonth(before.getUTCMonth() - 12);
  return before;
};
