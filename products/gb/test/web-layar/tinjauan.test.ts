/**
 * Perbaikan tinjauan frontend: masukan ribuan (0.500 bukan 500), pratinjau terbilang, masuk ulang
 * hanya untuk pengguna yang sama, catatan perangkat per pengguna tanpa kolom nilai, faktor satuan
 * tak dikenal, hasil simpan tak pasti, lokasi sesi.
 */
import { describe, expect, it } from 'vitest';
import { formatAngka, keDasar, pratinjauMasukan, terbilang, uraiMasukan } from '../../web/js/logika/angka.js';
import { badanKiriman, badanWaste } from '../../web/js/logika/badan.js';
import { AWALAN_CATATAN, bersihkanNilai, buatBukuCatatan, hapusSemuaCatatan } from '../../web/js/logika/catatan.js';
import { PercobaanSimpan, golonganHasil } from '../../web/js/logika/idempotensi.js';
import { lokasiSesi } from '../../web/js/logika/menu.js';
import { hasilMasukUlang } from '../../web/js/logika/sesi.js';
import { diBawahPar, kodeOverride, lengkapiHargaFaktur, uraiKodeOverride } from '../../web/js/logika/turunan.js';

const HARI = '2031-03-25';
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('masukan angka: kelompok ribuan', () => {
  const urai = (s: string) => {
    const r = uraiMasukan(s);
    return r.ok ? `${r.nilai}${r.ribuan ? ' (ribuan)' : ''}` : '!';
  };

  it('kelompok ribuan wajib diawali 1-9; 0.500 = desimal (tabel kasus)', () => {
    const kasus: Array<[string, string]> = [
      ['0.500', '0.5'], ['1.500', '1500 (ribuan)'], ['1.500,25', '1500.25'], ['0,5', '0.5'], ['12.345.678', '12345678 (ribuan)'],
      ['0.5', '0.5'], ['.5', '0.5'], ['1.5.5', '!'], ['0.500,25', '!'], ['00.500', '0.5'], ['1.5', '1.5'], ['123.4567', '!'],
    ];
    for (const [masuk, harap] of kasus) expect(urai(masuk), masuk).toBe(harap);
    expect(uraiMasukan('1.5.5')).toMatchObject({ ok: false, pesan: expect.stringMatching(/koma untuk desimal/) });
    expect(uraiMasukan('0.500,25')).toMatchObject({ ok: false, pesan: expect.stringMatching(/pemisah ribuan/) });
  });

  it('terbilang; pratinjau menuliskan bacaan ribuan agar 1.500 tidak disangka 1,5', () => {
    expect(terbilang('0')).toBe('nol');
    expect(terbilang('1500')).toBe('seribu lima ratus');
    expect(terbilang('11')).toBe('sebelas');
    expect(terbilang('115')).toBe('seratus lima belas');
    expect(terbilang('2001')).toBe('dua ribu satu');
    expect(terbilang('1000000')).toBe('satu juta');
    expect(terbilang('12345678')).toBe('dua belas juta tiga ratus empat puluh lima ribu enam ratus tujuh puluh delapan');
    expect(pratinjauMasukan('1.500', { satuan: 'kg' }).teks).toBe('= 1.500 kg (dibaca seribu lima ratus; untuk desimal pakai koma)');
    expect(pratinjauMasukan('1,5', { satuan: 'kg' }).teks).toBe('= 1,5 kg');
    expect(pratinjauMasukan('0.500', { satuan: 'kg' }).teks).toBe('= 0,5 kg');
    expect(pratinjauMasukan('1.500', { satuan: 'g', nilaiTampil: (n) => formatAngka(keDasar(n, '1000')) }).teks)
      .toBe('= 1.500.000 g (dibaca seribu lima ratus; untuk desimal pakai koma)');
    expect(pratinjauMasukan('1,2,3').ok).toBe(false);
  });
});

describe('sesi dan catatan perangkat', () => {
  it('masuk ulang: hanya pengguna yang sama yang mengulang permintaan tertunda', () => {
    expect(hasilMasukUlang({ pengguna_id: 'sg1' }, { pengguna_id: 'sg1' })).toBe('ulang');
    expect(hasilMasukUlang({ pengguna_id: 'sg1' }, { pengguna_id: 'kg1' })).toBe('ganti_pengguna');
    expect(hasilMasukUlang(null, { pengguna_id: 'kg1' })).toBe('ganti_pengguna');
  });

  it('catatan: kunci per pengguna, tanpa kolom nilai, tidak lintas pengguna, hapus semua', () => {
    const m = new Map<string, string>();
    const p = {
      getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k),
      key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; },
    };
    let siapa: string | null = 'sg1';
    const b = buatBukuCatatan(p, () => siapa);
    b.catat('override', { uuid: 'u1', ringkas: 'x', data: { isi: { item: [{ bahan_id: 'B', harga_faktur_rp: '9000', nilai_rp: '1' }], total_rp: '5' }, nilai_rp: '7' } });
    expect(JSON.stringify([...m.values()])).not.toMatch(/harga_|nilai_rp|total_rp/);
    expect(b.daftar('override')[0]!.data).toEqual({ isi: { item: [{ bahan_id: 'B' }] } });
    expect([...m.keys()]).toEqual([`${AWALAN_CATATAN}sg1:override`]);
    siapa = 'kg1';
    expect(b.daftar('override'), 'tidak lintas pengguna').toEqual([]);
    siapa = null;
    expect(b.daftar('override')).toEqual([]);
    b.catat('override', { uuid: 'u2', ringkas: 'y' });
    expect(m.size, 'tanpa pengguna tidak menulis').toBe(1);
    m.set('gb:catatan:lama-tanpa-pengguna', '[]');
    m.set('gb:lain', '1');
    hapusSemuaCatatan(p);
    expect([...m.keys()]).toEqual(['gb:lain']);
    expect(bersihkanNilai([{ harga_rp: 1, a: { total_rp: 2, b: 3 } }])).toEqual([{ a: { b: 3 } }]);
  });

  it('kode override tanpa harga; total faktur penerimaan diketik ulang', () => {
    const isi = { uuid: U(20), nomor_faktur: 'F', item: [{ bahan_id: 'B', jumlah: '1', harga_faktur_rp: '9000' }, { bahan_id: 'C', jumlah: '2' }] };
    const kode = kodeOverride('penerimaan', isi, 'sg1');
    expect(kode).not.toMatch(/harga_/);
    const v = uraiKodeOverride(kode)!;
    expect(lengkapiHargaFaktur(v.isi, ['9.000', ''])).toEqual({ ok: false, galat: { 'harga.1': 'wajib diisi' } });
    expect(lengkapiHargaFaktur(v.isi, ['9.000', '1.200'])).toEqual({
      ok: true, isi: { uuid: U(20), nomor_faktur: 'F', item: [{ bahan_id: 'B', jumlah: '1', harga_faktur_rp: '9000' }, { bahan_id: 'C', jumlah: '2', harga_faktur_rp: '1200' }] },
    });
  });
});

describe('faktor, hasil tak pasti, lokasi', () => {
  it('faktor satuan tak dikenal (null) → galat medan, bukan 1 diam-diam', () => {
    expect(badanKiriman({ keputusan_uuid: U(2), item: [{ keputusan_baris: 1, jumlah: '2', faktor: null }] }))
      .toEqual({ ok: false, galat: { 'item.0.jumlah': 'satuan ini tidak punya konversi untuk bahan tersebut' } });
    expect(badanWaste({ alasan: 'a', berkas_foto: U(3), item: [{ bahan_id: 'B', jumlah: '1', faktor: null }] }, HARI))
      .toMatchObject({ ok: false, galat: { 'item.0.jumlah': expect.any(String) } });
    expect(badanKiriman({ keputusan_uuid: U(2), item: [{ keputusan_baris: 1, jumlah: '2' }] })).toMatchObject({ ok: true, badan: { item: [{ jumlah: '2.000' }] } });
  });

  it('hasil tak pasti: isi berbeda butuh konfirmasi; galat tak terduga mempertahankan uuid', () => {
    let n = 0;
    const p = new PercobaanSimpan(() => `u${++n}`);
    const u1 = p.uuidUntuk({ a: 1 });
    expect(p.perluKonfirmasi({ a: 2 })).toBe(false);
    p.catat(golonganHasil({ kode: 'JARINGAN' }));
    expect(p.perluKonfirmasi({ a: 1 }), 'isi sama aman').toBe(false);
    expect(p.perluKonfirmasi({ a: 2 })).toBe(true);
    expect(p.uuidUntuk({ a: 1 })).toBe(u1);
    p.catat(golonganHasil({ kode: 'GALAT_INTERNAL' }));
    expect(p.uuidUntuk({ a: 1 }), 'GALAT_INTERNAL tidak memutar uuid').toBe(u1);
    expect(p.perluKonfirmasi({ a: 3 })).toBe(true);
    p.catat(golonganHasil({ kode: 'STOK_KURANG' }));
    expect(p.perluKonfirmasi({ a: 3 }), 'server menjawab = pasti tidak tersimpan').toBe(false);
  });

  it('lokasi sesi untuk saringan; par per lokasi', () => {
    expect(lokasiSesi({ lokasi_id: 'GB-02' })).toBe('GB-02');
    expect(lokasiSesi({ lokasi_id: null })).toBe('GB-01');
    expect(lokasiSesi(null)).toBe('GB-01');
    expect(diBawahPar([{ bahan_id: 'A', lokasi_id: 'GB-02', par: '5' }, { bahan_id: 'B', lokasi_id: 'GB-01', par: '5' }], [], 'GB-02'))
      .toEqual([{ bahan_id: 'A', par: '5', saldo: '0' }]);
  });
});
