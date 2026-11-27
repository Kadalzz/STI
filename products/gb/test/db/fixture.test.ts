import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BAHAN, KONVERSI_SENGAJA_SALAH, LOT_AWAL, TANGGAL } from '../../../../db/seed/gb/muat.ts';
import type { Db } from '../../src/db/db.ts';
import { LOT, siapkanDb } from './bantu.ts';

let db: Db;
let tutup: () => Promise<void>;

beforeAll(async () => {
  const s = await siapkanDb({ fixture: true });
  db = s.db;
  tutup = () => s.pg.close();
});
afterAll(() => tutup());

async function hitung(sql: string, params: unknown[] = []): Promise<number> {
  const r = await db.query<{ n: string | number }>(sql, params);
  return Number(r.rows[0]?.n);
}

/** Sidik jari kolom bisnis (tanpa xid8, nomor_baris, waktu tulis) untuk uji determinisme. */
async function sidik(d: Db): Promise<string> {
  const bagian: string[] = [];
  for (const sql of [
    'SELECT uuid, jenis, pengirim, nomor, tanggal_bisnis, dibuat_oleh FROM gb.dokumen ORDER BY uuid',
    'SELECT bahan_id, versi, nama, aktif FROM gb.bahan ORDER BY bahan_id, versi',
    'SELECT bahan_id, versi, harga_rp, berlaku_sejak FROM gb.harga_standar ORDER BY bahan_id, versi',
    'SELECT lot_id, kode_lot, bahan_id, kedaluwarsa FROM gb.lot ORDER BY lot_id',
    'SELECT jenis_dokumen, baris_dokumen, jenis_mutasi, lokasi_id, lot_id, jumlah, nilai_rp FROM gb.buku_mutasi ORDER BY dokumen_uuid, baris_dokumen',
    'SELECT bahan_id, par, ideal FROM gb.par_gudang ORDER BY bahan_id',
  ]) {
    bagian.push(JSON.stringify((await d.query(sql)).rows));
  }
  return createHash('sha256').update(bagian.join('\n')).digest('hex');
}

describe('fixture kanonik GB (KONTRAK 2, GB-RINCI 9.1)', () => {
  it('jumlah baris sesuai subset GB', async () => {
    expect(await hitung('SELECT count(*) n FROM gb.id_outlet')).toBe(3);
    expect(await hitung('SELECT count(*) n FROM gb.outlet')).toBe(3);
    expect(await hitung("SELECT count(DISTINCT badan_usaha) n FROM gb.outlet")).toBe(1);
    expect(await hitung('SELECT count(*) n FROM gb.satuan')).toBe(6);
    expect(await hitung('SELECT count(*) n FROM gb.id_bahan')).toBe(43);
    expect(await hitung('SELECT count(*) n FROM gb.bahan')).toBe(44);
    expect(await hitung("SELECT count(*) n FROM gb.bahan WHERE versi = 1 AND golongan IN ('baku', 'kemasan')")).toBe(40);
    expect(await hitung("SELECT count(*) n FROM gb.bahan WHERE versi = 1 AND golongan = 'kemasan'")).toBe(8);
    expect(await hitung("SELECT count(*) n FROM gb.bahan WHERE golongan = 'hasil_breakdown'")).toBe(3);
    expect(await hitung('SELECT count(*) n FROM gb.satuan_konversi')).toBeGreaterThanOrEqual(86);
    expect(await hitung('SELECT count(*) n FROM gb.vendor')).toBe(7);
    expect(await hitung("SELECT count(*) n FROM gb.vendor WHERE kirim_ke = 'gudang'")).toBe(4);
    expect(await hitung('SELECT count(*) n FROM gb.vendor WHERE npwp IS NULL')).toBe(1);
    expect(await hitung('SELECT count(*) n FROM gb.harga_standar')).toBe(86);
    expect(await hitung('SELECT count(*) n FROM gb.lokasi_gudang')).toBe(2);
    expect(await hitung('SELECT count(*) n FROM gb.zona')).toBe(3);
    expect(await hitung('SELECT count(*) n FROM gb.periode_stok')).toBe(3);
    expect(await hitung('SELECT count(*) n FROM gb.par_gudang')).toBe(43);
    expect(await hitung('SELECT count(*) n FROM gb.batas_persetujuan')).toBe(5);
    expect(await hitung('SELECT count(*) n FROM gb.porsi_breakdown')).toBe(3);
    expect(await hitung('SELECT count(*) n FROM gb.saldo_awal')).toBe(1);
    expect(await hitung('SELECT count(*) n FROM gb.lot')).toBe(20);
    expect(await hitung('SELECT count(*) n FROM gb.pengguna_gb')).toBe(6);
  });

  it('zona kering/dingin/beku di GB-01; DP virtual', async () => {
    const zona = await db.query<{ suhu: string; lokasi_id: string }>('SELECT suhu, lokasi_id FROM gb.zona ORDER BY suhu');
    expect(zona.rows).toEqual([
      { suhu: 'beku', lokasi_id: 'GB-01' }, { suhu: 'dingin', lokasi_id: 'GB-01' }, { suhu: 'kering', lokasi_id: 'GB-01' },
    ]);
    expect((await db.query('SELECT lokasi_id, virtual FROM gb.lokasi_gudang ORDER BY lokasi_id')).rows).toEqual([
      { lokasi_id: 'DP', virtual: true }, { lokasi_id: 'GB-01', virtual: false },
    ]);
  });

  it('pengguna per peran SG/KG/AP/OW + satu nonaktif tanpa peran aktif', async () => {
    const aktif = await db.query<{ pengguna_id: string; peran: string }>('SELECT pengguna_id, peran FROM gb.peran_aktif ORDER BY peran');
    expect(aktif.rows.map((r) => r.peran).sort()).toEqual(['AP', 'KG', 'OW', 'SG', 'SYS']);
    expect(aktif.rows.find((r) => r.pengguna_id === 'sg-nonaktif')).toBeUndefined();
    expect(await hitung("SELECT count(*) n FROM gb.pengguna_gb WHERE NOT aktif")).toBe(1);
  });

  it('lot: 3 mendekati, 2 lewat, 3 tanpa kedaluwarsa (relatif H0); BHN-015 15/20/30 urut FEFO', async () => {
    const h0 = TANGGAL.H0;
    expect(await hitung(`SELECT count(*) n FROM gb.lot WHERE kedaluwarsa > $1::date AND kedaluwarsa <= $1::date + 3`, [h0])).toBe(3);
    expect(await hitung(`SELECT count(*) n FROM gb.lot WHERE kedaluwarsa <= $1::date`, [h0])).toBe(2);
    expect(await hitung('SELECT count(*) n FROM gb.lot WHERE kedaluwarsa IS NULL')).toBe(3);
    const fefo = await db.query<{ jumlah: string }>(
      `SELECT s.jumlah FROM gb.lot l JOIN gb.saldo_lot s ON s.lot_id = l.lot_id
       WHERE l.bahan_id = 'BHN-015' ORDER BY l.kedaluwarsa NULLS LAST, l.masuk_pada, l.lot_id`,
    );
    expect(fefo.rows.map((r) => r.jumlah)).toEqual(['15.000', '20.000', '30.000']);
    const tanpa = await db.query<{ bahan_id: string }>("SELECT l.bahan_id FROM gb.lot l JOIN gb.bahan b ON b.bahan_id = l.bahan_id AND b.versi = 1 WHERE l.kedaluwarsa IS NULL AND NOT b.berkedaluwarsa");
    expect(tanpa.rows).toHaveLength(3);
  });

  it('M1: saldo_lot = Σ buku_mutasi; semua di GB-01, tanpa DP', async () => {
    const beda = await db.query(
      `SELECT m.lokasi_id, m.lot_id FROM gb.buku_mutasi m GROUP BY m.lokasi_id, m.lot_id
       HAVING sum(m.jumlah) <> (SELECT s.jumlah FROM gb.saldo_lot s WHERE s.lokasi_id = m.lokasi_id AND s.lot_id = m.lot_id)`,
    );
    expect(beda.rows).toEqual([]);
    expect(await hitung('SELECT count(*) n FROM gb.saldo_lot')).toBe(20);
    expect(await hitung("SELECT count(*) n FROM gb.saldo_lot WHERE lokasi_id <> 'GB-01'")).toBe(0);
    expect(await hitung('SELECT sum(jumlah) n FROM gb.saldo_lot')).toBe(LOT_AWAL.reduce((a, l) => a + l.jumlah, 0));
    expect((await db.query("SELECT jumlah FROM gb.saldo_lot WHERE lot_id = $1", [LOT('L-005-A')])).rows).toEqual([{ jumlah: '50.000' }]);
  });

  it('kasus uji: BHN-007 v2 nonaktif, BHN-012 v2 berlaku H+1, porsi ayam Σ=1, konversi sengaja salah', async () => {
    expect((await db.query("SELECT aktif FROM gb.bahan WHERE bahan_id = 'BHN-007' ORDER BY versi")).rows).toEqual([{ aktif: true }, { aktif: false }]);
    const h = await db.query<{ berlaku_sejak: Date }>("SELECT berlaku_sejak FROM gb.harga_standar WHERE bahan_id = 'BHN-012' AND versi = 2");
    expect(new Date(h.rows[0]!.berlaku_sejak).toISOString()).toBe('2031-03-25T17:00:00.000Z');
    expect((await db.query("SELECT sum(porsi)::text s FROM gb.porsi_breakdown WHERE bahan_asal_id = 'BHN-010'")).rows).toEqual([{ s: '1.000000' }]);
    const salah = await db.query<{ faktor: string }>(
      `SELECT k.faktor FROM gb.satuan_konversi k JOIN gb.bahan b ON b.uuid = k.dokumen_uuid
       WHERE b.bahan_id = $1 AND k.satuan_id = $2`, [KONVERSI_SENGAJA_SALAH.bahan_id, KONVERSI_SENGAJA_SALAH.satuan_id]);
    expect(salah.rows).toEqual([{ faktor: '2500.000000' }]);
    expect(BAHAN.find((b) => b.id === 'BHN-010')?.nama).toBe('Ayam utuh');
  });

  it('penghitung nomor = jumlah dokumen GB per jenis, tanpa bolong', async () => {
    const r = await db.query<{ jenis: string; terakhir: string; n: string; maks: string }>(
      `SELECT p.jenis, p.terakhir::text, count(d.uuid)::text n, coalesce(max(d.nomor), 0)::text maks
       FROM gb.penghitung_nomor p LEFT JOIN gb.dokumen d ON d.jenis = p.jenis AND d.pengirim = 'gb'
       GROUP BY p.jenis, p.terakhir`,
    );
    for (const b of r.rows) {
      expect(b.terakhir, b.jenis).toBe(b.n);
      expect(b.maks, b.jenis).toBe(b.n);
    }
  });

  it('deterministik: dua pemuatan menghasilkan kolom bisnis identik', async () => {
    const lain = await siapkanDb({ fixture: true });
    try {
      expect(await sidik(lain.db)).toBe(await sidik(db));
    } finally {
      await lain.pg.close();
    }
  });
});
