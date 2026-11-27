import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { Db, HasilQuery } from './db.ts';

type Klien = Pick<PGlite, 'query' | 'exec'> | Pick<Transaction, 'query' | 'exec'>;

function bungkus(klien: Klien, transaksi: Db['transaksi']): Db {
  return {
    async query<T>(sql: string, params: readonly unknown[] = []): Promise<HasilQuery<T>> {
      const hasil = await klien.query<T>(sql, params as unknown[]);
      return { rows: hasil.rows };
    },
    async exec(sql: string): Promise<void> {
      await klien.exec(sql);
    },
    transaksi,
  };
}

/** Adapter `Db` di atas PGlite (PostgreSQL WASM). Hanya untuk pengembangan dan uji. */
export function dbPglite(pg: PGlite): Db {
  const transaksi: Db['transaksi'] = (fn) =>
    pg.transaction((tx) =>
      fn(
        bungkus(tx, () => {
          throw new Error('transaksi bersarang tidak didukung; pakai SAVEPOINT');
        }),
      ),
    );
  return bungkus(pg, transaksi);
}

export async function bukaPglite(): Promise<{ pg: PGlite; db: Db }> {
  const pg = new PGlite();
  await pg.waitReady;
  return { pg, db: dbPglite(pg) };
}
