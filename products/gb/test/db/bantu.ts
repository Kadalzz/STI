import type { PGlite } from '@electric-sql/pglite';
import { expect } from 'vitest';
import { muatFixtureGb, uuidDari } from '../../../../db/seed/gb/muat.ts';
import type { Db } from '../../src/db/db.ts';
import { terapkanMigrasi } from '../../src/db/migrasi.ts';
import { bukaPglite } from '../../src/db/pglite.ts';

export { uuidDari };

export async function siapkanDb(opsi: { fixture?: boolean } = {}): Promise<{ pg: PGlite; db: Db }> {
  const { pg, db } = await bukaPglite();
  await terapkanMigrasi(db);
  if (opsi.fixture) await db.transaksi((tx) => muatFixtureGb(tx));
  return { pg, db };
}

/** Pastikan janji gagal dengan SQLSTATE tertentu; kembalikan galatnya. */
export async function harapGalat(janji: Promise<unknown>, sqlstate: string): Promise<Error & { code?: string }> {
  try {
    await janji;
  } catch (e) {
    const g = e as Error & { code?: string };
    expect(g.code, g.message).toBe(sqlstate);
    return g;
  }
  throw new Error(`diharapkan galat ${sqlstate}, tetapi berhasil`);
}

/** Jalankan `fn` sebagai peran lain (SET ROLE), lalu kembali ke pemilik. */
export async function sebagai<T>(db: Db, peran: string, fn: () => Promise<T>): Promise<T> {
  await db.exec(`SET ROLE ${peran}`);
  try {
    return await fn();
  } finally {
    await db.exec('RESET ROLE');
  }
}

let urut = 0;
/** Sisip dokumen minimal (sebagai peran aktif) dan kembalikan uuid-nya. */
export async function sisipDokumen(
  db: Db,
  jenis: string,
  o: { pengirim?: string; epoch?: number; nomor?: number; membalik?: string | null; tanda?: string[]; oleh?: string | null; tanggal?: string } = {},
): Promise<string> {
  urut += 1;
  const uuid = uuidDari(`uji:${jenis}:${urut}:${Math.random()}`);
  const pengirim = o.pengirim ?? 'gb';
  await db.query(
    `INSERT INTO gb.dokumen (uuid, jenis, pengirim, epoch_pengirim, nomor, versi_kontrak, tanggal_bisnis, dibuat_oleh, membalik_uuid, tanda)
     VALUES ($1, $2, $3, $4, $5, '1.0.0', $6, $7, $8, $9)`,
    [uuid, jenis, pengirim, o.epoch ?? 1, o.nomor ?? 100000 + urut, o.tanggal ?? '2031-03-25',
      o.oleh === undefined ? (pengirim === 'gb' ? 'kg1' : null) : o.oleh, o.membalik ?? null, `{${(o.tanda ?? []).join(',')}}`],
  );
  return uuid;
}

export const LOT = (kode: string) => uuidDari(`lot:${kode}`);
