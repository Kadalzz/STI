import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db } from './db.ts';

export const DIREKTORI_MIGRASI_GB = fileURLToPath(new URL('../../../../db/migrations/gb/', import.meta.url));

const POLA_BERKAS = /^\d{4}_[a-z0-9_]+\.sql$/;

export function daftarMigrasi(direktori = DIREKTORI_MIGRASI_GB): string[] {
  return readdirSync(direktori).filter((f) => POLA_BERKAS.test(f)).sort();
}

/**
 * Terapkan migrasi SQL polos berurutan; tiap berkas satu transaksi dan dicatat
 * di `gb.migrasi_terpasang`. Berkas yang sudah tercatat dilewati.
 */
export async function terapkanMigrasi(db: Db, direktori = DIREKTORI_MIGRASI_GB): Promise<string[]> {
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS gb;
    CREATE TABLE IF NOT EXISTS gb.migrasi_terpasang (
      nama text PRIMARY KEY,
      dipasang_pada timestamptz NOT NULL DEFAULT now()
    );`);
  const sudah = new Set(
    (await db.query<{ nama: string }>('SELECT nama FROM gb.migrasi_terpasang')).rows.map((r) => r.nama),
  );
  const dipasang: string[] = [];
  for (const berkas of daftarMigrasi(direktori)) {
    if (sudah.has(berkas)) continue;
    const sql = readFileSync(join(direktori, berkas), 'utf8');
    await db.transaksi(async (tx) => {
      await tx.exec(sql);
      await tx.query('INSERT INTO gb.migrasi_terpasang (nama) VALUES ($1)', [berkas]);
    });
    dipasang.push(berkas);
  }
  return dipasang;
}
