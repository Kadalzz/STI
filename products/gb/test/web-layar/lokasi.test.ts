/**
 * Aturan lokasi di klien: kueri tanpa parameter kosong/ganda (server 400), menu dan fitur
 * lintas gudang disembunyikan bagi pengguna berlokasi selain GB-01 (server 403), 403 bukan
 * "sesi habis", Owner tidak boleh berlokasi.
 */
import { describe, expect, it } from 'vitest';
import { aksiPengguna } from '../../src/web/api.ts';
import { badanPenggunaBaru, cekLokasiOwner, LOKASI_OW } from '../../web/js/logika/badan.js';
import { pesanGalat } from '../../web/js/logika/galat.js';
import { denganKueri, jalur, kueriBersih } from '../../web/js/logika/jalur.js';
import { aksesPusat, menuUntuk } from '../../web/js/logika/menu.js';

const sesi = (peran: string[], lokasi_id: string | null) => {
  const p = { pengguna_id: 'x', aktif: true, peran, lokasi_id };
  return { ...p, aksi: aksiPengguna(p) as string[] };
};

describe('helper kueri', () => {
  it('kueriBersih membuang null/undefined/false/kosong/spasi dan memangkas', () => {
    expect(kueriBersih({ a: 'x', b: '', c: '  ', d: null, e: undefined, f: false, g: 0, h: ' GB-02 ', i: true }))
      .toEqual({ a: 'x', g: '0', h: 'GB-02', i: 'true' });
  });

  it('denganKueri: tanpa parameter kosong dan tanpa ganda', () => {
    expect(denganKueri(jalur`/stok/lot`, { lokasi_id: '', bahan_id: null })).toBe('/stok/lot');
    expect(denganKueri(jalur`/stok/lot`, { lokasi_id: ' ' })).toBe('/stok/lot');
    expect(denganKueri('/stok/lot?lokasi_id=GB-01', { lokasi_id: 'GB-02' })).toBe('/stok/lot?lokasi_id=GB-02');
    expect(denganKueri('/stok/lot?lokasi_id=GB-01', { lokasi_id: '' })).toBe('/stok/lot?lokasi_id=GB-01');
    expect(denganKueri('/laporan/stok?lokasi_id=&periode=2031-03', { format: 'csv' })).toBe('/laporan/stok?periode=2031-03&format=csv');
    expect(denganKueri(jalur`/stok/lot?lokasi_id=${''}`, {})).toBe('/stok/lot');
    const q = new URLSearchParams(denganKueri('/po?status=A', { status: 'B', format: 'csv' }).split('?')[1]);
    expect(q.getAll('status')).toEqual(['B']);
  });
});

describe('menu dan fitur per lokasi', () => {
  it('aksesPusat: tanpa lokasi atau GB-01', () => {
    expect(aksesPusat({ lokasi_id: null })).toBe(true);
    expect(aksesPusat({ lokasi_id: 'GB-01' })).toBe(true);
    expect(aksesPusat({ lokasi_id: 'GB-02' })).toBe(false);
    expect(aksesPusat(null)).toBe(true);
  });

  it('KG berlokasi GB-02 tidak melihat Kesehatan dan Ketik ulang; KG tanpa lokasi dan GB-01 melihatnya', () => {
    const id = (s: ReturnType<typeof sesi>) => menuUntuk(s).map((l) => l.id);
    expect(id(sesi(['KG'], 'GB-02'))).not.toEqual(expect.arrayContaining(['kesehatan']));
    expect(id(sesi(['KG'], 'GB-02'))).not.toContain('ketik-ulang');
    expect(id(sesi(['KG'], 'GB-02'))).toContain('stok');
    for (const l of [null, 'GB-01']) expect(id(sesi(['KG'], l))).toEqual(expect.arrayContaining(['kesehatan', 'ketik-ulang']));
  });

  it('403 tampil sebagai "Tidak berhak" dengan alasan server, bukan sesi habis', () => {
    const p = pesanGalat({ status: 403, kode: 'IZIN', pesan: 'di luar lokasi pengguna' });
    expect(p).toMatchObject({ judul: 'Tidak berhak', tindakan: null, rincian: ['Server: di luar lokasi pengguna'] });
    expect(p.pesan).toMatch(/bukan sesi habis/);
  });
});

describe('Owner tidak boleh berlokasi', () => {
  it('pengguna baru OW + lokasi ditolak di formulir', () => {
    expect(badanPenggunaBaru({ pengguna_id: 'ow9', nama: 'x', sandi: '12345678', lokasi_id: 'GB-02', peran: ['OW'] }))
      .toEqual({ ok: false, galat: { lokasi_id: LOKASI_OW } });
    expect(badanPenggunaBaru({ pengguna_id: 'sg9', nama: 'x', sandi: '12345678', lokasi_id: 'GB-02', peran: ['SG'] })).toMatchObject({ ok: true });
  });

  it('ubah lokasi Owner atau beri OW ke pengguna berlokasi ditolak', () => {
    expect(cekLokasiOwner({ peran: ['OW'], lokasi_id: null }, { lokasi_id: 'GB-02' })).toBe(LOKASI_OW);
    expect(cekLokasiOwner({ peran: ['SG'], lokasi_id: 'GB-02' }, { beriPeran: 'OW' })).toBe(LOKASI_OW);
    expect(cekLokasiOwner({ peran: ['SG'], lokasi_id: 'GB-02' }, { beriPeran: 'KG' })).toBeNull();
    expect(cekLokasiOwner({ peran: ['OW'], lokasi_id: null }, {})).toBeNull();
    expect(cekLokasiOwner(undefined, { lokasi_id: 'GB-02' })).toBeNull();
  });
});
