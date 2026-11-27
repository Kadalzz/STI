/**
 * Antarmuka basis data tipis (tanpa ORM; ADR menyusul): query berparameter dan
 * transaksi. Dipenuhi PGlite sekarang (pengembangan/uji) dan `pg` nanti.
 */
export interface HasilQuery<T> {
  rows: T[];
}

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<HasilQuery<T>>;
  /** Beberapa pernyataan tanpa parameter (migrasi). */
  exec(sql: string): Promise<void>;
  /** Jalankan `fn` dalam satu transaksi; galat → ROLLBACK. */
  transaksi<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
}
