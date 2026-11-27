/**
 * Adaptor `Db` untuk PostgreSQL asli (klien `pg`). Satu klien = satu koneksi =
 * satu transaksi pada satu waktu. Dipakai uji `test-pg/` (embedded-postgres) dan
 * nanti layanan sungguhan dengan kolam koneksi (satu klien per permintaan).
 */
import type { Client, PoolClient } from 'pg';
import type { Db, HasilQuery } from './db.js';

export function dbPg(klien: Client | PoolClient): Db {
  const db: Db = {
    async query<T>(sql: string, params: readonly unknown[] = []): Promise<HasilQuery<T>> {
      const r = await klien.query(sql, params as unknown[]);
      return { rows: r.rows as T[] };
    },
    async exec(sql: string): Promise<void> {
      await klien.query(sql);
    },
    async transaksi<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
      await klien.query('BEGIN');
      try {
        const hasil = await fn(db);
        await klien.query('COMMIT');
        return hasil;
      } catch (e) {
        await klien.query('ROLLBACK').catch(() => undefined);
        throw e;
      }
    },
  };
  return db;
}
