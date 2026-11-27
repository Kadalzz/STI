/**
 * Alarm Kesehatan (`GET /kesehatan/alarm`, `bacaAlarm`): `tanda_batas` gagal (pekerja),
 * POS menjawab 401/403 (pengantar = konfigurasi token), `kotak_keluar` ditahan, antrean
 * keluar lama; merah > 15 menit; sukses berikutnya menutup alarm (baris `pekerjaan`).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { KirimanKeluar, KlienPenerima, ResponsPenerima } from '../../src/layanan/jalur.ts';
import { jalankanPengantar } from '../../src/layanan/jalur.ts';
import { simpanHargaStandar } from '../../src/layanan/induk.ts';
import { jalankanPekerja } from '../../src/pekerja/penjadwal.ts';
import { bacaAlarm } from '../../src/web/baca.ts';
import { siapkan, uuidBaru, type Lingkungan } from '../layanan/bantu.ts';

let e: Lingkungan;
beforeAll(async () => { e = await siapkan(); });
afterAll(() => e.tutup());

class PosStatus implements KlienPenerima {
  constructor(public status: number) {}
  async kirim(_k: KirimanKeluar): Promise<ResponsPenerima> { return { status: this.status }; }
  async nomorTerakhir() { return { nomor_berurutan: {}, epoch_penerima: 1 }; }
}

const sumber = async () => (await bacaAlarm(e.k)).map((a) => [a.sumber, a.merah, a.jumlah]);

describe('alarm Kesehatan', () => {
  it('tanda_batas gagal → alarm (jumlah kegagalan, merah > 15 menit); sukses → tertutup', async () => {
    e.setJam('2031-03-25T03:00:00.000Z');
    e.k.penyimpan.mati = true;
    await jalankanPekerja(e.k, { hanya: ['tanda_batas'] });
    expect(await sumber()).toEqual([['tanda_batas', false, 1]]);
    e.setJam('2031-03-25T03:16:00.000Z');
    await jalankanPekerja(e.k, { hanya: ['tanda_batas'] });
    const a = (await bacaAlarm(e.k))[0]!;
    expect(a).toMatchObject({ sumber: 'tanda_batas', sejak: '2031-03-25T03:00:00.000Z', umur_detik: 960, merah: true, jumlah: 2, pesan: 'bucket mati' });
    e.k.penyimpan.mati = false;
    await jalankanPekerja(e.k, { hanya: ['tanda_batas'] });
    expect(await sumber()).toEqual([]);
  });

  it('POS 401/403 → alarm konfigurasi; 422 → ditahan (alarm sendiri); 200 → konfigurasi tertutup; antrean > 15 menit → alarm', async () => {
    e.setJam('2031-03-25T04:00:00.000Z');
    const u = uuidBaru('harga-alarm');
    await simpanHargaStandar(e.k, { uuid: u, oleh: 'ap1', bahan_id: 'BHN-015', berlaku_sejak: '2031-03-25T04:00:00.000Z', harga_rp: '10' });
    const pos = new PosStatus(401);
    await jalankanPengantar(e.k, pos, { acak: () => 0.5 });
    expect(await sumber()).toEqual([['pengantar_konfigurasi', false, 1]]);
    pos.status = 403;
    e.setJam('2031-03-25T04:20:00.000Z');
    await jalankanPengantar(e.k, pos, { acak: () => 0.5 });
    // alarm konfigurasi merah (20 menit) dan antrean keluar tertua > 15 menit
    expect(await sumber()).toEqual([['pengantar_konfigurasi', true, 2], ['kotak_keluar_antre_lama', true, 1]]);
    pos.status = 422;
    e.setJam('2031-03-25T04:30:00.000Z');
    await jalankanPengantar(e.k, pos);
    expect((await sumber()).map((x) => x[0])).toEqual(['kotak_keluar_ditahan']);
    const audit = await e.db.query("SELECT status, percobaan FROM gb.pekerjaan WHERE jenis = 'alarm' AND isi ->> 'sumber' = 'pengantar_konfigurasi'");
    expect(audit.rows).toEqual([{ status: 'selesai', percobaan: 2 }]);
  });
});
