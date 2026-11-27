/**
 * Penyediaan basis data sandbox: migrasi, fixture kanonik (muat.ts) + transaksi 6a, peran `gb_app` ber-LOGIN,
 * token mitra `pos` (dua arah) dan sandi web per pengguna uji. Semua rahasia berasal dari `Akses`.
 */
import { dbPg } from '../../src/db/pgasli.ts';
import { terapkanMigrasi } from '../../src/db/migrasi.ts';
import { hashToken } from '../../src/http/token.ts';
import { hashSandi } from '../../src/web/sandi.ts';
import { muatFixtureGb } from '../../../../db/seed/gb/muat.ts';
import { muatTransaksi6a } from '../../../../db/seed/gb/transaksi-6a.ts';
import { PENGGUNA_UJI, type Akses } from './konfig.ts';
import type { Klaster } from './klaster.ts';

export interface OpsiSediakan {
  db: string;
  akses: Akses;
  fixture6a?: boolean;
  log?: (pesan: string) => void;
}

/** Sudah disediakan bila token mitra `pos` kedua arah ada. */
export async function sudahDisediakan(klaster: Klaster, db: string): Promise<boolean> {
  const ada = await klaster.klien('postgres');
  try {
    if ((await ada.query('SELECT 1 FROM pg_database WHERE datname = $1', [db])).rowCount === 0) return false;
  } finally {
    await ada.end();
  }
  const c = await klaster.klien(db);
  try {
    const r = await c.query("SELECT count(DISTINCT arah)::int AS n FROM gb.token_mitra WHERE mitra = 'pos' AND dicabut_pada IS NULL").catch(() => null);
    return (r?.rows[0]?.n ?? 0) === 2;
  } finally {
    await c.end();
  }
}

export async function sediakanDatabase(klaster: Klaster, o: OpsiSediakan): Promise<void> {
  const log = o.log ?? (() => undefined);
  await klaster.buatDatabase(o.db);
  const c = await klaster.klien(o.db);
  try {
    const d = dbPg(c);
    const dipasang = await terapkanMigrasi(d);
    log(`migrasi dipasang: ${dipasang.length}`);
    await d.transaksi((tx) => muatFixtureGb(tx));
    log('fixture kanonik dimuat');
    // gb_app dibuat NOLOGIN oleh migrasi 0001; sandbox memberinya LOGIN + sandi acak.
    await c.query(`ALTER ROLE gb_app LOGIN PASSWORD '${o.akses.sandiApp.replace(/'/g, "''")}'`);
    if (o.fixture6a !== false) {
      await c.query('SET ROLE gb_app');
      try {
        const r = await muatTransaksi6a(d);
        log(`transaksi 6a dimuat: ${Object.values(r.dokumen).reduce((a, b) => a + b, 0)} dokumen, ${r.kotak_keluar_awal} baris kotak_keluar awal`);
      } finally {
        await c.query('RESET ROLE');
      }
    }
    for (const [arah, token] of [['masuk', o.akses.tokenPosMasuk], ['keluar', o.akses.tokenPosKeluar]] as const) {
      await c.query("INSERT INTO gb.token_mitra (mitra, arah, hash_token) VALUES ('pos', $1, $2)", [arah, hashToken(token)]);
    }
    for (const p of PENGGUNA_UJI) {
      const r = await c.query('UPDATE gb.pengguna_gb SET hash_sandi = $2 WHERE pengguna_id = $1 AND aktif', [p.id, await hashSandi(o.akses.pengguna[p.id]!)]);
      if (r.rowCount !== 1) throw new Error(`pengguna uji ${p.id} tidak ada di fixture`);
    }
    log('token mitra pos dan sandi pengguna uji dibuat');
  } finally {
    await c.end();
  }
}
