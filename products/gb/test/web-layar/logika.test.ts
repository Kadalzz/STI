/**
 * Logika murni layar web GB (`web/js/logika/*`, fungsi murni di `web/js/layar/*`):
 * angka format Indonesia + R11, waktu WIB, pemetaan galat 5.d, menu per peran (cermin
 * matriks izin server), idempotensi uuid, pembuat badan permintaan.
 */
import { GALAT_WEB } from '@sti/kontrak-dokumen';
import { describe, expect, it } from 'vitest';
import { MATRIKS_IZIN, type Aksi } from '../../src/layanan/izin.ts';
import { aksiPengguna } from '../../src/web/api.ts';
import { kunciTerlarang, perluSaring } from '../../src/web/saring.ts';
import { bulatkanMasukan } from '../../../../packages/inti/src/satuan.ts';
import {
  bandingkan, dariDasar, formatAngka, formatJumlah, formatRupiah, keDasar, kurangi, tambah, uraiMasukan,
} from '../../web/js/logika/angka.js';
import {
  badanBahan, badanBatas, badanBreakdown, badanGantiSandi, badanHarga, badanHitungOpname, badanKeluarManual, badanKeputusan, badanKiriman,
  badanPenerimaan, badanPenggunaBaru, badanPenyesuaian, badanPo, badanSaldoAwal, badanTerimaRetur, badanVendor, badanVerifikasi, badanWaste,
} from '../../web/js/logika/badan.js';
import { PESAN_KODE, galatDariRespons, pesanGalat } from '../../web/js/logika/galat.js';
import { PercobaanSimpan, golonganHasil, jsonStabil } from '../../web/js/logika/idempotensi.js';
import { denganKueri, jalur } from '../../web/js/logika/jalur.js';
import { LAYAR, boleh, grupMenu, kolomNilai, layarAwal, lihatNilai, menuUntuk } from '../../web/js/logika/menu.js';
import {
  formatDurasi, formatTanggal, formatWaktu, selisihHari, statusKedaluwarsa, tanggalWib, tingkatAntre, umurDetik,
} from '../../web/js/logika/waktu.js';
import {
  badanKetikUlang, diBawahPar, kodeOverride, periodeBerjalan, uraiKodeOverride, urutWaste,
} from '../../web/js/logika/turunan.js';

const HARI = '2031-03-25';
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('angka', () => {
  it('urai masukan format Indonesia', () => {
    const ok = (s: string, o = {}) => {
      const r = uraiMasukan(s, o);
      return r.ok ? r.nilai : `!${r.pesan}`;
    };
    expect(ok('1.234,5')).toBe('1234.5');
    expect(ok('1.500')).toBe('1500');
    expect(ok('12.345.678')).toBe('12345678');
    expect(ok('1.5')).toBe('1.5');
    expect(ok('0,250')).toBe('0.25');
    expect(ok(',5')).toBe('0.5');
    expect(ok('007')).toBe('7');
    expect(ok(' 2 500 ')).toBe('2500');
    expect(ok('')).toBe('!wajib diisi');
    expect(ok('-3')).toBe('!tidak boleh negatif');
    expect(ok('-3,5', { bolehNegatif: true })).toBe('-3.5');
    expect(ok('1,2345')).toMatch(/^!maksimal 3/);
    expect(ok('1,5', { maksDesimal: 0 })).toBe('!harus bilangan bulat');
    expect(ok('1,0', { maksDesimal: 0 })).toBe('1');
    expect(ok('1,2,3')).toMatch(/^!/);
    expect(ok('12.34,5')).toMatch(/^!pemisah ribuan/);
    expect(ok('abc')).toMatch(/^!/);
    expect(ok('1e5')).toMatch(/^!/);
  });

  it('format tampilan Indonesia dan Rupiah', () => {
    expect(formatAngka('1234.500')).toBe('1.234,5');
    expect(formatAngka('1000000')).toBe('1.000.000');
    expect(formatAngka('-1.000')).toBe('−1');
    expect(formatAngka('0.0005')).toBe('0,001');
    expect(formatAngka('2.5', { minDesimal: 2 })).toBe('2,50');
    expect(formatAngka(null)).toBe('–');
    expect(formatAngka('bukan')).toBe('bukan');
    expect(formatRupiah('1546500')).toBe('Rp 1.546.500');
    expect(formatRupiah(null)).toBe('–');
    expect(formatJumlah('1500.000', 'g')).toBe('1.500 g');
  });

  it('R11: masukan layar → satuan dasar 3 desimal sama dengan @sti/inti', () => {
    const konversi = [{ satuan_id: 'g', faktor: '1' }, { satuan_id: 'kg', faktor: '1000' }, { satuan_id: 'dus', faktor: '0.333333' }];
    for (const [j, s] of [['1.23456', 'kg'], ['2', 'kg'], ['0.0015', 'kg'], ['7', 'dus'], ['1.0005', 'g'], ['3.14159', 'dus']] as const) {
      expect(keDasar(j, konversi.find((k) => k.satuan_id === s)!.faktor), `${j} ${s}`).toBe(bulatkanMasukan(j, s, konversi));
    }
    expect(keDasar('1.23456', '1000')).toBe('1234.560');
    expect(dariDasar('1234.560', '1000')).toBe('1.235');
    expect(() => keDasar('1', '0')).toThrow();
  });

  it('aritmetika desimal tanpa float', () => {
    expect(tambah('0.1', '0.2')).toBe('0.3');
    expect(kurangi('5', '7.250')).toBe('-2.250');
    expect(bandingkan('1.000', '1')).toBe(0);
    expect(bandingkan('-0.5', '0')).toBe(-1);
  });
});

describe('waktu WIB', () => {
  it('tanggal dan jam tampil dalam WIB', () => {
    expect(tanggalWib('2031-03-24T17:00:00Z')).toBe('2031-03-25');
    expect(tanggalWib('2031-03-24T16:59:59Z')).toBe('2031-03-24');
    expect(formatWaktu('2031-03-25T03:00:00.000Z')).toBe('25 Mar 2031 10.00 WIB');
    expect(formatTanggal('2031-12-01')).toBe('1 Des 2031');
    expect(formatTanggal('2031-03-24T18:00:00Z')).toBe('25 Mar 2031');
    expect(formatTanggal(null)).toBe('–');
  });

  it('durasi, umur, antrean merah > 15 menit, kedaluwarsa', () => {
    expect(formatDurasi(45)).toBe('45 dtk');
    expect(formatDurasi(12 * 60)).toBe('12 mnt');
    expect(formatDurasi(3 * 3600 + 5 * 60)).toBe('3 j 5 mnt');
    expect(formatDurasi(50 * 3600)).toBe('2 h 2 j');
    expect(umurDetik('2031-03-25T03:00:00Z', Date.parse('2031-03-25T03:16:00Z'))).toBe(960);
    expect(tingkatAntre(null)).toBe('kosong');
    expect(tingkatAntre(900)).toBe('hijau');
    expect(tingkatAntre(901)).toBe('merah');
    expect(selisihHari('2031-03-25', '2031-04-01')).toBe(7);
    expect(statusKedaluwarsa(null, HARI)).toBe('tanpa');
    expect(statusKedaluwarsa(HARI, HARI)).toBe('lewat');
    expect(statusKedaluwarsa('2031-03-30', HARI)).toBe('dekat');
    expect(statusKedaluwarsa('2031-05-01', HARI)).toBe('aman');
  });
});

describe('galat 5.d', () => {
  it('setiap kode web punya pesan Indonesia', () => {
    for (const kode of Object.keys(GALAT_WEB)) expect(PESAN_KODE, kode).toHaveProperty(kode);
    for (const kode of ['TERLALU_SERING', 'BELUM_ADA', 'JARINGAN', 'GALAT_INTERNAL', 'TERLALU_BESAR']) expect(PESAN_KODE).toHaveProperty(kode);
  });

  it('STOK_KURANG menampilkan tersedia per lot (tiga bentuk detail layanan)', () => {
    const nama = { namaLot: (id: string) => (id === 'L1' ? 'L-015-A' : null), namaBahan: (id: string) => (id === 'BHN-015' ? 'Ayam fillet' : null), satuan: 'g' };
    const a = pesanGalat({ status: 422, kode: 'STOK_KURANG', pesan: 'x', detail: { lot: [{ lot_id: 'L1', lokasi_id: 'GB-01', tersedia: '15.000', diminta: '20.000' }] } }, nama);
    expect(a.rincian).toEqual(['L-015-A, di GB-01, tersedia 15 g, diminta 20 g']);
    const b = pesanGalat({ status: 422, kode: 'STOK_KURANG', pesan: 'x', detail: { bahan_id: 'BHN-015', tersedia: '65.000', lot: [{ lot_id: 'L1', saldo: '15.000', kedaluwarsa: '2031-03-30' }] } }, nama);
    expect(b.rincian).toEqual(['Ayam fillet: tersedia 65 g', 'L-015-A, tersedia 15 g, kedaluwarsa 30 Mar 2031']);
    const c = pesanGalat({ status: 422, kode: 'STOK_KURANG', pesan: 'x', detail: { kurang: [{ keputusan_baris: 1, kurang: '5' }] } });
    expect(c.rincian).toEqual(['butir: kurang 5']);
    expect(a.judul).toBe('Stok tidak cukup');
  });

  it('tindakan: TANGGAL_TERKUNCI → override, KONFLIK_ISI/STATUS_TIDAK_SAH → muat ulang, SESI → masuk, FOTO_TERTUNDA peringatan', () => {
    const t = (kode: string) => pesanGalat({ status: 0, kode, pesan: '' });
    expect(t('TANGGAL_TERKUNCI').tindakan).toBe('override');
    expect(t('KONFLIK_ISI').tindakan).toBe('muat_ulang');
    expect(t('STATUS_TIDAK_SAH').tindakan).toBe('muat_ulang');
    expect(t('SESI').tindakan).toBe('masuk');
    expect(t('JARINGAN').tindakan).toBe('ulangi');
    expect(t('FOTO_TERTUNDA').peringatan).toBe(true);
    expect(pesanGalat({ status: 400, kode: 'BENTUK_RUSAK', pesan: 'jumlah harus > 0' }).rincian).toEqual(['Server: jumlah harus > 0']);
    expect(pesanGalat({ status: 418, kode: 'ANEH', pesan: 'apa' })).toMatchObject({ judul: 'Permintaan ditolak', pesan: 'apa' });
  });

  it('galat dari respons', () => {
    expect(galatDariRespons(422, { galat: { kode: 'STOK_KURANG', pesan: 'p', detail: { lot: [] } } })).toEqual({ status: 422, kode: 'STOK_KURANG', pesan: 'p', detail: { lot: [] } });
    expect(galatDariRespons(413, null).kode).toBe('TERLALU_BESAR');
    expect(galatDariRespons(429, null).kode).toBe('TERLALU_SERING');
    expect(galatDariRespons(404, 'teks').kode).toBe('BELUM_ADA');
    expect(galatDariRespons(502, null).kode).toBe('GALAT_INTERNAL');
  });
});

describe('menu per peran = matriks izin server', () => {
  const sesi = (peran: string[]) => {
    const p = { pengguna_id: 'x', aktif: true, peran, lokasi_id: null };
    return { ...p, aksi: aksiPengguna(p) as string[] };
  };

  it('setiap aksi yang dirujuk layar ada di matriks', () => {
    for (const l of LAYAR) for (const a of l.aksi) expect(Object.keys(MATRIKS_IZIN), `${l.id}: ${a}`).toContain(a);
  });

  it('menu per peran fixture', () => {
    const id = (peran: string[]) => grupMenu(sesi(peran)).flatMap((g) => g.layar.map((l) => l.id));
    expect(id(['SG'])).toEqual(['dasbor', 'permintaan', 'kiriman', 'retur', 'po', 'penerimaan', 'breakdown', 'stok', 'opname', 'induk', 'vendor', 'waste', 'keluar-manual', 'kesehatan', 'sandi']);
    expect(id(['AP'])).toEqual(['dasbor', 'permintaan', 'po', 'stok', 'usulan', 'induk', 'vendor', 'laporan', 'kesehatan', 'sandi']);
    expect(id(['KG'])).not.toContain('pengguna');
    expect(id(['KG'])).toContain('override');
    expect(id(['OW'])).toContain('pengguna');
    expect(id(['OW'])).toContain('keluar-manual'); // OW boleh membalik keluar manual
    expect(menuUntuk(null)).toEqual([]);
    expect(menuUntuk(sesi(['KG'])).map((l) => l.id)).toContain('keputusan');
    expect(layarAwal(sesi(['SG']))).toBe('dasbor');
    expect(layarAwal(sesi([]))).toBe('sandi');
  });

  it('boleh() mengikuti sel matriks; lihatNilai = kebalikan perluSaring server', () => {
    const kolom = ['SG', 'KG', 'AP', 'OW'] as const;
    for (const [i, r] of kolom.entries()) {
      const s = sesi([r]);
      for (const a of Object.keys(MATRIKS_IZIN) as Aksi[]) expect(boleh(s, a), `${r} ${a}`).toBe(MATRIKS_IZIN[a][i] !== 'N');
      expect(lihatNilai(s)).toBe(!perluSaring({ peran: [r] }));
    }
    expect(lihatNilai(sesi(['SG', 'KG']))).toBe(true);
    for (const k of ['nilai_rp', 'total_rp', 'harga_rp', 'harga_beli_rp', 'harga_standar_versi', 'jumlah', 'nilai', 'bahan_id']) expect(kolomNilai(k), k).toBe(kunciTerlarang(k));
  });
});

describe('idempotensi', () => {
  it('uuid tetap untuk isi sama (ulang jaringan), baru bila isi berubah, sukses, atau konflik', () => {
    let n = 0;
    const p = new PercobaanSimpan(() => `u${++n}`);
    const isi = { a: 1, item: [{ x: '1' }] };
    const pertama = p.uuidUntuk(isi);
    p.catat(golonganHasil({ kode: 'JARINGAN' }));
    expect(p.uuidUntuk({ item: [{ x: '1' }], a: 1 })).toBe(pertama);
    p.catat(golonganHasil({ kode: 'STOK_KURANG' }));
    expect(p.uuidUntuk(isi)).toBe(pertama);
    const kedua = p.uuidUntuk({ ...isi, a: 2 });
    expect(kedua).not.toBe(pertama);
    p.catat(golonganHasil(null));
    const ketiga = p.uuidUntuk({ ...isi, a: 2 });
    expect(ketiga).not.toBe(kedua);
    p.catat(golonganHasil({ kode: 'KONFLIK_ISI' }));
    expect(p.uuidUntuk({ ...isi, a: 2 })).not.toBe(ketiga);
    expect(jsonStabil({ b: [1, { d: 1, c: undefined }], a: null })).toBe('{"a":null,"b":[1,{"d":1}]}');
  });
});

describe('jalur', () => {
  it('nilai sisipan di-encode; kueri kosong dilewati', () => {
    expect(jalur`/po/${'a/b c'}/setujui`).toBe('/po/a%2Fb%20c/setujui');
    expect(denganKueri(jalur`/stok/lot`, { lokasi_id: 'GB-01', bahan_id: '', x: null, f: false })).toBe('/stok/lot?lokasi_id=GB-01');
    expect(denganKueri('/po?status=A', { format: 'csv' })).toBe('/po?status=A&format=csv');
  });
});

describe('pembuat badan permintaan', () => {
  it('keputusan: R11 ke dasar, alasan wajib bila < diminta, bahan tak dikenal 0', () => {
    const ok = badanKeputusan({ permintaan_uuid: U(1), item: [{ permintaan_baris: 1, diminta: '1000.000', jumlah_kirim: '1', faktor: '1000' }, { permintaan_baris: 2, diminta: null, jumlah_kirim: '0' }] });
    expect(ok).toEqual({ ok: true, badan: { permintaan_uuid: U(1), item: [{ permintaan_baris: 1, jumlah_kirim: '1000.000' }, { permintaan_baris: 2, jumlah_kirim: '0.000' }] } });
    const kurang = badanKeputusan({ permintaan_uuid: U(1), item: [{ permintaan_baris: 1, diminta: '1000.000', jumlah_kirim: '500' }] });
    expect(kurang).toEqual({ ok: false, galat: { 'item.0.alasan': 'alasan wajib bila kurang dari diminta' } });
    expect(badanKeputusan({ permintaan_uuid: 'x', item: [] })).toMatchObject({ ok: false, galat: { permintaan_uuid: expect.any(String), item: 'tidak ada butir' } });
  });

  it('kiriman: butir 0 dilewati; minimal satu', () => {
    expect(badanKiriman({ keputusan_uuid: U(2), item: [{ keputusan_baris: 1, jumlah: '1.000' }, { keputusan_baris: 2, jumlah: '0' }] }))
      .toEqual({ ok: true, badan: { keputusan_uuid: U(2), item: [{ keputusan_baris: 1, jumlah: '1000.000' }] } });
    expect(badanKiriman({ keputusan_uuid: U(2), item: [{ keputusan_baris: 1, jumlah: '' }] })).toEqual({ ok: false, galat: { item: 'isi minimal satu butir' } });
  });

  it('po dan penerimaan', () => {
    expect(badanPo({ vendor_id: 'VND-1', item: [{ bahan_id: 'BHN-001', jumlah: '2', satuan_id: 'karung', harga_beli_rp: '100.000' }] }))
      .toEqual({ ok: true, badan: { vendor_id: 'VND-1', item: [{ bahan_id: 'BHN-001', jumlah: '2', satuan_id: 'karung', harga_beli_rp: '100000' }] } });
    const f = { vendor_id: 'VND-1', nomor_faktur: 'F-1', tanggal_faktur: HARI, termin_hari: '30', item: [{ bahan_id: 'BHN-001', jumlah: '1', satuan_id: 'karung', harga_faktur_rp: '1.000', berkedaluwarsa: true }] };
    expect(badanPenerimaan(f, HARI)).toMatchObject({ ok: false, galat: { 'item.0.kedaluwarsa': 'tanggal wajib diisi' } });
    const ok = badanPenerimaan({ ...f, item: [{ ...f.item[0]!, kedaluwarsa: '2031-09-01' }] }, HARI);
    expect(ok).toMatchObject({ ok: true, badan: { termin_hari: 30, jatuh_tempo: null, tanggal_bisnis: HARI, item: [{ harga_faktur_rp: '1000', kedaluwarsa: '2031-09-01', zona_id: null }] } });
    expect(badanPenerimaan({ ...f, termin_hari: '', tanggal_bisnis: '2031-03-26' }, HARI)).toMatchObject({ ok: false, galat: { jatuh_tempo: expect.any(String), tanggal_bisnis: 'tidak boleh di masa depan' } });
  });

  it('waste: foto dan alasan wajib; tanggal mundur dikirim; penyesuaian bertanda', () => {
    expect(badanWaste({ alasan: '', item: [{ bahan_id: 'B', jumlah: '1' }] }, HARI)).toMatchObject({ ok: false, galat: { alasan: 'alasan wajib', berkas_foto: 'foto wajib' } });
    expect(badanWaste({ alasan: 'rusak', berkas_foto: U(3), tanggal_bisnis: '2031-03-20', item: [{ bahan_id: 'B', jumlah: '1,5' }] }, HARI))
      .toEqual({ ok: true, badan: { alasan: 'rusak', berkas_foto: U(3), tanggal_bisnis: '2031-03-20', item: [{ bahan_id: 'B', jumlah: '1.500' }] } });
    expect(badanWaste({ alasan: 'rusak', berkas_foto: U(3), tanggal_bisnis: HARI, item: [{ bahan_id: 'B', jumlah: '1' }] }, HARI)).toMatchObject({ ok: true, badan: { item: [{ jumlah: '1.000' }] } });
    expect(badanPenyesuaian({ alasan: 'hitung', item: [{ lot_id: U(4), jumlah: '-2' }] })).toEqual({ ok: true, badan: { alasan: 'hitung', rujukan_uuid: null, item: [{ lot_id: U(4), jumlah: '-2.000' }] } });
    expect(badanPenyesuaian({ alasan: 'x', item: [{ lot_id: U(4), jumlah: '0' }] })).toMatchObject({ ok: false });
  });

  it('breakdown Σ hasil ≤ asal; opname; saldo awal; retur; verifikasi; keluar manual', () => {
    expect(badanBreakdown({ bahan_asal_id: 'A', jumlah_asal: '10', hasil: [{ bahan_hasil_id: 'H', jumlah_aktual: '11' }] })).toEqual({ ok: false, galat: { hasil: 'jumlah hasil melebihi jumlah asal' } });
    expect(badanBreakdown({ bahan_asal_id: 'A', jumlah_asal: '10', hasil: [{ bahan_hasil_id: 'H', jumlah_aktual: '9,5' }] })).toMatchObject({ ok: true, badan: { jumlah_asal: '10', hasil: [{ jumlah_aktual: '9.5' }] } });
    expect(badanHitungOpname({ item: [{ lot_id: U(5), fisik: '0' }, { bahan_id: 'B', fisik: '3', berkedaluwarsa: true }] })).toMatchObject({ ok: false, galat: { 'item.1.kedaluwarsa': expect.any(String) } });
    expect(badanHitungOpname({ item: [{ lot_id: U(5), fisik: '1.250' }] })).toEqual({ ok: true, badan: { item: [{ lot_id: U(5), fisik: '1250' }] } });
    expect(badanSaldoAwal({ item: [{ bahan_id: 'B', kode_lot: 'L', jumlah: '5', zona_id: 'Z', berkedaluwarsa: false }] })).toEqual({ ok: true, badan: { item: [{ bahan_id: 'B', kode_lot: 'L', kedaluwarsa: null, jumlah: '5.000', zona_id: 'Z' }] } });
    expect(badanTerimaRetur({ retur_uuid: U(6), item: [{ retur_baris: 1, jumlah_fisik: '0', lot_baru: true, berkedaluwarsa: true }] })).toMatchObject({ ok: false, galat: { 'item.0.kedaluwarsa': expect.any(String) } });
    expect(badanTerimaRetur({ retur_uuid: U(6), item: [{ retur_baris: 1, jumlah_fisik: '0' }] })).toMatchObject({ ok: true, badan: { item: [{ jumlah_fisik: '0', kedaluwarsa: null }] } });
    expect(badanVerifikasi({ kiriman_uuid: U(7), item: [{ bahan_id: 'B', lot_id: U(8), hasil: 'lebih_dicatat', alasan: '' }] })).toMatchObject({ ok: false, galat: { 'item.0.hasil': expect.any(String), 'item.0.alasan': 'alasan wajib' } });
    expect(badanKeluarManual({ outlet_id: 'OUT-P', item: [{ bahan_id: 'B', jumlah: '2', faktor: '1000' }] })).toMatchObject({ ok: true, badan: { item: [{ jumlah: '2000.000' }] } });
  });

  it('data induk, harga, pengguna, sandi, batas', () => {
    const b = badanBahan({ bahan_id: 'B', nama: 'N', golongan: 'baku', satuan_dasar: 'g', dimensi: 'massa', berkedaluwarsa: true, aktif: true, konversi: [{ satuan_id: 'kg', faktor: '1.000' }] });
    expect(b).toMatchObject({ ok: true, badan: { konversi: [{ satuan_id: 'g', faktor: '1' }, { satuan_id: 'kg', faktor: '1000' }], zona_default: null } });
    expect(badanBahan({ bahan_id: 'B', nama: 'N', golongan: 'baku', satuan_dasar: 'g', dimensi: 'massa', berkedaluwarsa: true, aktif: true, konversi: [{ satuan_id: 'kg', faktor: '0' }] })).toMatchObject({ ok: false });
    expect(badanVendor({ vendor_id: 'V', nama: 'N', kirim_ke: 'gudang', termin_default_hari: '', aktif: true })).toMatchObject({ ok: true, badan: { termin_default_hari: 0, npwp: null } });
    expect(badanHarga({ bahan_id: 'B', berlaku_sejak: '2031-04-01', harga_rp: '1.500' })).toEqual({ ok: true, badan: { bahan_id: 'B', berlaku_sejak: '2031-04-01T00:00:00+07:00', harga_rp: '1500', alasan: null } });
    expect(badanPenggunaBaru({ pengguna_id: 'Huruf', nama: 'x', sandi: 'pendek', peran: ['SG', 'XX'] })).toMatchObject({ ok: false, galat: { pengguna_id: expect.any(String), sandi: expect.any(String) } });
    expect(badanPenggunaBaru({ pengguna_id: 'sg9', nama: 'x', sandi: '12345678', peran: ['SG', 'XX'] })).toMatchObject({ ok: true, badan: { peran: ['SG'], lokasi_id: null } });
    expect(badanGantiSandi({ sandi_lama: 'a', sandi_baru: 'b', ulangi: 'b' })).toMatchObject({ ok: false, galat: { sandi_baru: expect.any(String) } });
    expect(badanGantiSandi({ sandi_lama: 'lama-123', sandi_baru: 'baru-1234', ulangi: 'baru-1234' })).toEqual({ ok: true, badan: { sandi_lama: 'lama-123', sandi_baru: 'baru-1234' } });
    expect(badanBatas({ kode: 'waste', nilai: '750.000', aktif: true })).toEqual({ ok: true, badan: { kode: 'waste', nilai: '750000', aktif: true } });
  });
});

describe('fungsi murni layar', () => {
  it('urutan lot mode waste: kedaluwarsa dulu', () => {
    const lot = [{ lot_id: 'c', kedaluwarsa: null }, { lot_id: 'b', kedaluwarsa: '2031-04-10' }, { lot_id: 'a', kedaluwarsa: '2031-03-20' }, { lot_id: 'd', kedaluwarsa: '2031-03-25' }];
    expect(urutWaste(lot, HARI).map((l) => l.lot_id)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('di bawah par, periode stok, ketik ulang, kode override', () => {
    expect(diBawahPar([{ bahan_id: 'A', lokasi_id: 'GB-01', par: '500', aktif: true }, { bahan_id: 'B', lokasi_id: 'GB-01', par: '10', aktif: true }, { bahan_id: 'C', lokasi_id: 'GB-01', par: '5', aktif: false }],
      [{ bahan_id: 'A', jumlah: '180.000' }, { bahan_id: 'B', jumlah: '10.000' }])).toEqual([{ bahan_id: 'A', par: '500', saldo: '180.000' }]);
    expect(periodeBerjalan('2031-03-25')).toBe('2031-03');
    expect(periodeBerjalan('2031-03-26')).toBe('2031-04');
    expect(periodeBerjalan('2031-12-31')).toBe('2032-01');
    expect(badanKetikUlang({ jenis: 'kiriman', nomor: '7', uuid: U(9), rujukan: U(10), item: '[{"keputusan_baris":1,"jumlah":"1"}]' }))
      .toEqual({ ok: true, badan: { jenis: 'kiriman', nomor: 7, isi: { uuid: U(9), keputusan_uuid: U(10), item: [{ keputusan_baris: 1, jumlah: '1' }] } } });
    expect(badanKetikUlang({ jenis: 'x', nomor: '0', uuid: '', rujukan: '', item: '{' })).toMatchObject({ ok: false });
    const kode = kodeOverride('waste', { uuid: U(11), alasan: 'a' }, 'sg1');
    expect(uraiKodeOverride(kode)).toEqual({ jenis: 'waste', pembuat: 'sg1', isi: { uuid: U(11), alasan: 'a' } });
    expect(uraiKodeOverride('{"jenis":"po"}')).toBeNull();
    expect(uraiKodeOverride('bukan json')).toBeNull();
  });
});
