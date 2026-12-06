// Pembantu untuk kueri SQL mentah lewat `db.execute`.

/** node-postgres dan PGlite sama-sama mengembalikan `{ rows }`; tipe `Db` yang umum tidak mengetahuinya. */
export const rowsOf = <T>(result: unknown) => (result as { rows: T[] }).rows;

/** Meloloskan `\`, `%`, dan `_` supaya teks pencarian dicocokkan apa adanya di `LIKE`/`ILIKE`. */
export const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);
