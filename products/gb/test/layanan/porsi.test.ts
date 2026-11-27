/**
 * Pembaca porsi breakdown di `simpanBreakdown` (gudang.ts): porsi yang berlaku per
 * (asal, hasil) = versi TERTINGGI pasangan itu, lalu baru disaring `aktif`. Penonaktifan
 * ditulis pengimpor sebagai versi baru `aktif = false` (GB-RINCI 2.1), sehingga
 * menyaring `aktif` sebelum `DISTINCT ON` menghidupkan lagi versi lama yang aktif.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { simpanBreakdown } from '../../src/layanan/gudang.ts';
import { bagiBiayaBreakdown } from '../../src/rumus/index.ts';
import { siapkan, uuidBaru, type Lingkungan } from './bantu.ts';

let e: Lingkungan;
beforeAll(async () => { e = await siapkan(); });
afterAll(() => e.tutup());

describe('porsi breakdown: versi terakhir per pasangan, lalu aktif', () => {
  it('hasil yang dinonaktifkan di versi 2 tidak memakai porsi versi 1; porsi_versi = versi terkini', async () => {
    // fixture: BHN-010 → 041 0,40 / 042 0,35 / 043 0,25 (versi 1). Versi 2 (gaya pengimpor): 041 0,6, 042 0,4, 043 nonaktif.
    await e.pemilik(async (db) => {
      const sisip = 'INSERT INTO gb.porsi_breakdown (bahan_asal_id, bahan_hasil_id, versi, porsi, aktif, dibuat_pada, dibuat_oleh) VALUES ($1, $2, 2, $3, $4, now(), \'ap1\')';
      await db.query(sisip, ['BHN-010', 'BHN-041', '0.600000', true]);
      await db.query(sisip, ['BHN-010', 'BHN-042', '0.400000', true]);
      await db.query(sisip, ['BHN-010', 'BHN-043', '0.250000', false]);
    });
    const u = uuidBaru('bd-porsi');
    await simpanBreakdown(e.k, {
      uuid: u, oleh: 'sg1', bahan_asal_id: 'BHN-010', jumlah_asal: '10000',
      hasil: [{ bahan_hasil_id: 'BHN-041', jumlah_aktual: '5000' }, { bahan_hasil_id: 'BHN-042', jumlah_aktual: '3000' }, { bahan_hasil_id: 'BHN-043', jumlah_aktual: '1000' }],
    });
    const asal = (await e.db.query<{ n: string }>(
      "SELECT (-sum(nilai_rp))::text AS n FROM gb.buku_mutasi WHERE dokumen_uuid = $1 AND jenis_mutasi = 'breakdown_keluar'", [u])).rows[0]!.n;
    const hasil = (await e.db.query<{ n: string }>('SELECT nilai_rp::text AS n FROM gb.breakdown_hasil WHERE dokumen_uuid = $1 ORDER BY baris', [u])).rows.map((r) => r.n);
    const harap = bagiBiayaBreakdown(BigInt(asal), [
      { bahan_hasil_id: 'BHN-041', porsi: '0.600000' }, { bahan_hasil_id: 'BHN-042', porsi: '0.400000' }, { bahan_hasil_id: 'BHN-043', porsi: null },
    ]).map(String);
    expect(hasil).toEqual(harap);
    const kepala = await e.db.query<{ v: number }>('SELECT porsi_versi AS v FROM gb.breakdown WHERE uuid = $1', [u]);
    expect(kepala.rows[0]!.v).toBe(2);
  });
});
