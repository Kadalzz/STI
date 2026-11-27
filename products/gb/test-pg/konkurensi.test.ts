/**
 * Bukti di PostgreSQL ASLI (embedded-postgres) untuk celah fase 2 no. 1 dan
 * konkurensi yang tak bisa diuji di PGlite (satu koneksi):
 *  (1) `SELECT ... FOR UPDATE` ditolak untuk `gb_app` pada tabel hanya-tambah;
 *  (2) `penghitung_nomor` tanpa bolong dan tanpa duplikat di bawah 40 transaksi
 *      paralel, termasuk yang di-rollback;
 *  (3) kunci advisory bernama berurutan tidak menimbulkan deadlock saat dua
 *      transaksi mengunci himpunan yang sama dalam urutan masukan berbeda.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { dbPg } from '../src/db/pgasli.js';
import { terapkanMigrasi } from '../src/db/migrasi.js';
import { kunciSaldo, type Konteks } from '../src/layanan/dasar.js';

const PORT = 54330;
const dir = mkdtempSync(join(tmpdir(), 'gb-pg-'));
let server: EmbeddedPostgres;

async function klien(): Promise<pg.Client> {
  const c = new pg.Client({ host: 'localhost', port: PORT, user: 'postgres', password: 'x', database: 'postgres' });
  await c.connect();
  return c;
}

beforeAll(async () => {
  server = new EmbeddedPostgres({ databaseDir: join(dir, 'data'), user: 'postgres', password: 'x', port: PORT, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'] });
  await server.initialise();
  await server.start();
  const c = await klien();
  await terapkanMigrasi(dbPg(c));
  await c.end();
}, 180_000);

afterAll(async () => {
  try { await server.stop(); } catch { /* sudah berhenti */ }
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); // Windows: berkas data dilepas proses postgres sesaat setelah stop
}, 60_000);

describe('PostgreSQL asli: celah fase 2 no. 1 dan konkurensi', () => {
  it('versi mesin tercatat (bukan PGlite)', async () => {
    const c = await klien();
    const v = (await c.query('select current_setting($1) as v', ['server_version'])).rows[0].v as string;
    await c.end();
    expect(Number(v.split('.')[0])).toBeGreaterThanOrEqual(15);
  });

  it('(1) gb_app tidak boleh SELECT ... FOR UPDATE pada tabel hanya-tambah (alasan memakai kunci advisory)', async () => {
    const c = await klien();
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE gb_app');
    // SELECT biasa boleh
    await c.query('SELECT count(*) FROM gb.dokumen');
    // FOR UPDATE butuh hak UPDATE: ditolak 42501
    await expect(c.query('SELECT uuid FROM gb.dokumen FOR UPDATE')).rejects.toMatchObject({ code: '42501' });
    await c.query('ROLLBACK');
    await c.end();
  });

  it('(1b) kunci advisory bernama tetap bisa dipakai gb_app dan saling mengecualikan antar-koneksi', async () => {
    const a = await klien(), b = await klien();
    await a.query('BEGIN'); await a.query('SET LOCAL ROLE gb_app');
    await b.query('BEGIN'); await b.query('SET LOCAL ROLE gb_app');
    await a.query("SELECT pg_advisory_xact_lock(hashtextextended('dokumen:uji', 0))");
    const dicoba = await b.query("SELECT pg_try_advisory_xact_lock(hashtextextended('dokumen:uji', 0)) AS ok");
    expect(dicoba.rows[0].ok).toBe(false); // dipegang koneksi a
    await a.query('COMMIT');
    const lagi = await b.query("SELECT pg_try_advisory_xact_lock(hashtextextended('dokumen:uji', 0)) AS ok");
    expect(lagi.rows[0].ok).toBe(true); // lepas saat a COMMIT
    await b.query('COMMIT');
    await a.end(); await b.end();
  });

  it('(2) penghitung_nomor: 40 transaksi paralel, sebagian rollback: tanpa duplikat dan tanpa bolong', async () => {
    const owner = await klien();
    const awal = (await owner.query("SELECT terakhir::int AS n FROM gb.penghitung_nomor WHERE jenis = 'kiriman'")).rows[0].n as number;
    await owner.end();
    const N = 40;
    const hasil = await Promise.all(Array.from({ length: N }, async (_, i) => {
      const c = await klien();
      try {
        await c.query('BEGIN'); await c.query('SET LOCAL ROLE gb_app');
        const r = await c.query("UPDATE gb.penghitung_nomor SET terakhir = terakhir + 1 WHERE jenis = 'kiriman' RETURNING terakhir::int AS n");
        const n = r.rows[0].n as number;
        if (i % 4 === 0) { await c.query('ROLLBACK'); return { n, ok: false }; }
        await c.query('COMMIT');
        return { n, ok: true };
      } finally { await c.end(); }
    }));
    const owner2 = await klien();
    const akhir = (await owner2.query("SELECT terakhir::int AS n FROM gb.penghitung_nomor WHERE jenis = 'kiriman'")).rows[0].n as number;
    await owner2.end();
    const komit = hasil.filter((h) => h.ok).length;
    // rollback mengembalikan penghitung (bukan sekuens): nilai akhir = jumlah yang commit, tanpa bolong
    expect(akhir - awal).toBe(komit);
    const nomorKomit = hasil.filter((h) => h.ok).map((h) => h.n);
    expect(new Set(nomorKomit).size).toBe(nomorKomit.length); // tanpa duplikat
  }, 120_000);

  it('(3) kunciSaldo berurutan: dua transaksi mengunci himpunan sama dalam urutan masukan berbeda tanpa deadlock (40P01)', async () => {
    const pasangan = [
      { lokasi_id: 'GB-01', lot_id: 'lot-b' },
      { lokasi_id: 'GB-01', lot_id: 'lot-a' },
      { lokasi_id: 'DP', lot_id: 'lot-a' },
    ];
    const kebalikan = [...pasangan].reverse();
    const k: Konteks = {} as Konteks;
    const jalankan = async (urutan: typeof pasangan): Promise<'ok' | string> => {
      const c = await klien();
      try {
        await c.query('BEGIN'); await c.query('SET LOCAL ROLE gb_app');
        await kunciSaldo(dbPg(c), k, urutan);
        await c.query('SELECT pg_sleep(0.3)'); // pegang kunci cukup lama agar bertumpuk
        await c.query('COMMIT');
        return 'ok';
      } catch (e) { await c.query('ROLLBACK').catch(() => undefined); return (e as { code?: string }).code ?? String(e); }
      finally { await c.end(); }
    };
    const hasil = await Promise.all([jalankan(pasangan), jalankan(kebalikan), jalankan(pasangan), jalankan(kebalikan)]);
    expect(hasil).toEqual(['ok', 'ok', 'ok', 'ok']);
  }, 60_000);

  it('(3b) kontrol negatif: tanpa urutan, dua transaksi dengan urutan berlawanan memang deadlock (uji bermakna)', async () => {
    const kunci = async (labels: string[]): Promise<'ok' | string> => {
      const c = await klien();
      try {
        await c.query('BEGIN');
        for (const l of labels) { await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [l]); await c.query('SELECT pg_sleep(0.3)'); }
        await c.query('COMMIT');
        return 'ok';
      } catch (e) { await c.query('ROLLBACK').catch(() => undefined); return (e as { code?: string }).code ?? String(e); }
      finally { await c.end(); }
    };
    const hasil = await Promise.all([kunci(['x:1', 'x:2']), kunci(['x:2', 'x:1'])]);
    expect(hasil).toContain('40P01');
  }, 60_000);
});
