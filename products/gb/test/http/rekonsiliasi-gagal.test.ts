/**
 * Putaran pengantar: rekonsiliasi (`GET nomor-terakhir`) yang gagal tidak boleh menghentikan pengantaran dokumen.
 * (Ditemukan di sandbox GB: POS yang menjawab 5xx hanya di `nomor-terakhir` membuat seluruh antrean macet selamanya.)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mulaiPutaranPengantar } from '../../src/http/putaran-pengantar.ts';
import { simpanHargaStandar } from '../../src/layanan/induk.ts';
import type { KirimanKeluar, KlienPenerima, ResponsPenerima } from '../../src/layanan/jalur.ts';
import { siapkan, uuidDari, type Lingkungan } from '../layanan/bantu.ts';

class PosRekonsiliasiRusak implements KlienPenerima {
  readonly diterima: string[] = [];
  nomorDipanggil = 0;

  async kirim(k: KirimanKeluar): Promise<ResponsPenerima> {
    this.diterima.push(k.payload.uuid as string);
    return { status: 200, nomor_berurutan: { harga_standar: 1_000_000 }, epoch_penerima: 1 };
  }

  async nomorTerakhir(): Promise<{ nomor_berurutan: Record<string, number>; epoch_penerima: number }> {
    this.nomorDipanggil++;
    throw new Error('nomor-terakhir POS: HTTP 500');
  }
}

describe('putaran pengantar: rekonsiliasi gagal', () => {
  let e: Lingkungan;
  beforeAll(async () => { e = await siapkan(); });
  afterAll(() => e.tutup());

  it('dokumen tetap terkirim walau rekonsiliasi selalu gagal; galat dilaporkan lewat saatGalat', async () => {
    const pos = new PosRekonsiliasiRusak();
    const uuid = uuidDari('rek-gagal-1');
    await simpanHargaStandar(e.k, { uuid, oleh: 'ap1', bahan_id: 'BHN-001', berlaku_sejak: '2031-03-25T00:00:00Z', harga_rp: '10' });
    const galat: string[] = [];
    const putaran = mulaiPutaranPengantar(e.k, pos, { saatGalat: (x) => galat.push((x as Error).message), tidur: async () => { await new Promise((r) => setTimeout(r, 5)); } });
    const batas = Date.now() + 5000;
    while (pos.diterima.length === 0 && Date.now() < batas) await new Promise((r) => setTimeout(r, 10));
    await putaran.henti();
    expect(pos.diterima).toEqual([uuid]);
    expect(pos.nomorDipanggil).toBeGreaterThanOrEqual(1);
    expect(galat).toContain('nomor-terakhir POS: HTTP 500');
    const s = await e.db.query<{ status: string }>('SELECT status FROM gb.kotak_keluar WHERE dokumen_uuid = $1', [uuid]);
    expect(s.rows).toEqual([{ status: 'terkirim' }]);
  });
});
