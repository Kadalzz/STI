/**
 * Lokasi efektif di layanan (tinjauan M2): draf opname/saldo awal harus gudang nyata aktif (bukan DP,
 * bukan lokasi tak dikenal); lokasi dokumen saldo_awal/opname dibaca dari kepala (pembalik saldo awal
 * GB-02 oleh OW diperiksa terhadap GB-02, bukan GB-01).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lokasiDokumen } from '../../src/layanan/dasar.ts';
import { ajukanSaldoAwal, bukaOpname, setujuiSaldoAwal } from '../../src/layanan/gudang.ts';
import { harapKode, siapkan, uuidBaru, type Lingkungan } from './bantu.ts';

let e: Lingkungan;
beforeAll(async () => {
  e = await siapkan();
  await e.pemilik((db) => db.query("INSERT INTO gb.lokasi_gudang (lokasi_id, versi, nama, virtual, dibuat_oleh) VALUES ('GB-02', 1, 'Gudang Besar 02', false, 'ap1')"));
});
afterAll(() => e.tutup());

describe('lokasi draf dan dokumen', () => {
  it('opname/saldo awal di DP atau lokasi tak dikenal → BENTUK_RUSAK', async () => {
    for (const l of ['DP', 'GB-99']) {
      await harapKode(bukaOpname(e.k, { draf_id: uuidBaru('op'), oleh: 'kg1', lokasi_id: l, alasan: 'uji' }), 'BENTUK_RUSAK');
      await harapKode(ajukanSaldoAwal(e.k, { draf_id: uuidBaru('sa'), oleh: 'kg1', lokasi_id: l, item: [] }), 'BENTUK_RUSAK');
    }
  });

  it('lokasiDokumen saldo_awal = kepala lokasi_id (GB-02), termasuk tanpa mutasi selain lokasi itu', async () => {
    const d = uuidBaru('sa-gb02');
    await ajukanSaldoAwal(e.k, { draf_id: d, oleh: 'kg1', lokasi_id: 'GB-02', item: [{ bahan_id: 'BHN-030', kode_lot: 'SA-L2', jumlah: '5', zona_id: 'Z-KERING', kedaluwarsa: '2031-09-01' }] as never });
    await setujuiSaldoAwal(e.k, { draf_id: d, oleh: 'ow1' });
    expect(await e.db.transaksi((tx) => lokasiDokumen(tx, d))).toBe('GB-02');
  });
});
