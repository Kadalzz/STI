/** Impor data induk (GB-RINCI tugas 7): templat, pemeriksaan, penerapan idempoten, validasi. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { imporInduk, NAMA_TEMPLAT, TEMPLAT, tulisCsv, uraiCsv, type NamaTemplat } from '../../src/impor/index.ts';
import type { Db } from '../../src/db/db.ts';
import { harapKode, siapkan, type Lingkungan } from '../layanan/bantu.ts';

let env: Lingkungan;
const OLEH = 'ap1';

beforeAll(async () => {
  env = await siapkan();
}, 180_000);
afterAll(async () => {
  await env.tutup();
});

/** CSV dari kolom + baris (nilai sel apa adanya). */
const csv = (kolom: string[], ...baris: string[][]) => tulisCsv([kolom, ...baris]);
const periksa = (t: NamaTemplat, teks: string) => imporInduk.periksa(env.k, t, teks);
const terapkan = (t: NamaTemplat, teks: string, o: { lewati_salah?: boolean; semua_atau_tidak?: boolean; oleh?: string } = {}) =>
  imporInduk.terapkan(env.k, t, teks, { oleh: OLEH, ...o });

async function n(db: Db, sql: string, p: unknown[] = []): Promise<number> {
  return Number((await db.query<{ n: string }>(sql, p)).rows[0]!.n);
}
const jumlahBahan = () => n(env.db, 'SELECT count(*) n FROM gb.bahan');
const kotakKeluar = (jenis: string) => n(env.db, 'SELECT count(*) n FROM gb.kotak_keluar WHERE jenis = $1', [jenis]);
const adaMasalah = (l: { masalah: Array<{ baris: number; kolom: string | null; alasan: string }> }, baris: number, kolom: string | null, potongan: string) =>
  l.masalah.some((x) => x.baris === baris && x.kolom === kolom && x.alasan.includes(potongan));

const KOLOM_BAHAN = ['sku', 'nama', 'golongan', 'satuan_dasar', 'dimensi', 'berkedaluwarsa', 'zona_default', 'konversi'];

describe('templat', () => {
  it('semua templat: header = skema, satu baris contoh, bisa diurai kembali', () => {
    for (const t of NAMA_TEMPLAT) {
      const baris = uraiCsv(imporInduk.templatKosong(t));
      expect(baris).toHaveLength(2);
      expect(baris[0]!.sel).toEqual(TEMPLAT[t].kolom.map((c) => c.nama));
      expect(baris[1]!.sel).toEqual(TEMPLAT[t].kolom.map((c) => c.contoh));
      // setiap kolom kunci ada di skema
      for (const kc of TEMPLAT[t].kunci) expect(TEMPLAT[t].kolom.some((c) => c.nama === kc && c.wajib)).toBe(true);
    }
  });

  it('baris contoh lolos pemeriksaan (tidak ditolak) terhadap fixture', async () => {
    for (const t of NAMA_TEMPLAT) {
      const l = await periksa(t, imporInduk.templatKosong(t));
      expect(l.masalah, t).toEqual([]);
      expect(l.berkas_sah).toBe(true);
      expect(l.jumlah.ditolak).toBe(0);
    }
  });

  it('templat tak dikenal → TIDAK_ADA', async () => {
    expect(() => imporInduk.templatKosong('lot')).toThrowError(/tidak dikenal/);
    await harapKode(periksa('lot' as NamaTemplat, 'a\n1'), 'TIDAK_ADA');
  });
});

describe('periksa tidak menulis', () => {
  it('berkas campur: laporan lengkap, tanpa baris baru di tabel mana pun', async () => {
    const hitung = async () => [
      await jumlahBahan(), await n(env.db, 'SELECT count(*) n FROM gb.dokumen'), await n(env.db, 'SELECT count(*) n FROM gb.audit_log'),
      await n(env.db, 'SELECT count(*) n FROM gb.kotak_keluar'), await n(env.db, 'SELECT count(*) n FROM gb.id_bahan'),
    ];
    const sebelum = await hitung();
    const l = await periksa('bahan', csv(KOLOM_BAHAN,
      ['SKU-010', 'Ayam utuh', 'baku', 'g', 'massa', 'ya', 'Z-BEKU', 'kg=1000'], // sama
      ['SKU-010B', 'Ayam bakar', 'baku', 'g', 'massa', 'ya', 'Z-BEKU', 'kg=1000'], // baru
      ['SKU-001', 'Beras super', 'baku', 'g', 'massa', 'ya', 'Z-KERING', 'kg=1000;karung=25000'], // berubah (nama)
      ['SKU-X', 'Salah', 'baku', 'g', 'massa', 'ya', 'Z-KERING', 'kg=0'])); // ditolak
    expect(l.jumlah).toEqual({ total: 4, sama: 1, baru: 1, berubah: 1, ditolak: 1 });
    expect(l.dapat_diterapkan).toBe(false);
    expect(l.baris.map((b) => [b.baris, b.kunci, b.status])).toEqual([[2, 'SKU-010', 'sama'], [3, 'SKU-010B', 'baru'], [4, 'SKU-001', 'berubah'], [5, 'SKU-X', 'ditolak']]);
    expect(adaMasalah(l, 5, 'konversi', 'harus lebih dari 0')).toBe(true);
    expect(await hitung()).toEqual(sebelum);
  });
});

describe('berkas rusak', () => {
  it('header salah: kolom tak dikenal, kolom wajib hilang, kolom ganda', async () => {
    let l = await periksa('bahan', csv(['sku', 'nama', 'warna'], ['A', 'B', 'C']));
    expect(l.berkas_sah).toBe(false);
    expect(adaMasalah(l, 1, 'warna', 'tidak dikenal')).toBe(true);
    expect(adaMasalah(l, 1, 'golongan', 'tidak ada di header')).toBe(true);
    l = await periksa('vendor', csv(['kode', 'nama', 'kirim_ke', 'nama'], ['A', 'B', 'gudang', 'C']));
    expect(adaMasalah(l, 1, 'nama', 'dua kali')).toBe(true);
  });

  it('berkas kosong, hanya header, kutip rusak, terlalu banyak baris', async () => {
    expect(adaMasalah(await periksa('bahan', ''), 0, null, 'berkas kosong')).toBe(true);
    expect(adaMasalah(await periksa('bahan', csv(KOLOM_BAHAN).replace(/\r\n$/, '')), 1, null, 'tidak memuat baris data')).toBe(true);
    const rusak = await periksa('vendor', 'kode,nama\n"V9,x');
    expect(rusak.berkas_sah).toBe(false);
    expect(rusak.masalah[0]).toMatchObject({ baris: 2, kolom: null });
    expect(rusak.masalah[0]!.alasan).toContain('CSV tidak sah');
    const banyak = csv(['kode', 'nama', 'kirim_ke'], ...Array.from({ length: 5001 }, (_, i) => [`K${i}`, 'x', 'gudang']));
    expect(adaMasalah(await periksa('vendor', banyak), 1, null, 'terlalu banyak baris')).toBe(true);
  });

  it('terapkan berkas rusak: ditahan, tidak menulis', async () => {
    const sebelum = await jumlahBahan();
    const h = await terapkan('bahan', csv(['sku'], ['X']));
    expect(h).toMatchObject({ diterapkan: false, ditahan: 'berkas_rusak' });
    expect(await jumlahBahan()).toBe(sebelum);
  });

  it('jumlah sel tidak sama dengan header → baris ditolak', async () => {
    const l = await periksa('vendor', 'kode,nama,kirim_ke\nV100,Satu,gudang\nV101,Dua\n');
    expect(l.baris.map((b) => b.status)).toEqual(['baru', 'ditolak']);
    expect(adaMasalah(l, 3, null, 'jumlah kolom 2, seharusnya 3')).toBe(true);
  });

  it('kolom opsional boleh hilang dan urutan kolom bebas; nama kolom tak peka huruf', async () => {
    const l = await periksa('vendor', 'Kirim_Ke,KODE,nama\ngudang,V200,Dua Ratus\n');
    expect(l.jumlah).toMatchObject({ baru: 1, ditolak: 0 });
  });
});

describe('bahan + konversi', () => {
  const baru = (nama = 'Tepung roti', zona = 'Z-KERING', konv = 'kg=1000;karung=25000') =>
    csv(KOLOM_BAHAN, ['SKU-T1', nama, 'baku', 'g', 'massa', 'ya', zona, konv], ['SKU-T2', 'Susu bubuk', 'baku', 'g', 'massa', 'tidak', '', '']);

  it('baru → tertulis lewat layanan (versi 1, SKU, konversi dasar otomatis, terbit); impor ulang = sama, tidak menambah apa pun', async () => {
    const keluar0 = await kotakKeluar('bahan');
    const h = await terapkan('bahan', baru());
    expect(h).toMatchObject({ diterapkan: true, ditahan: null, mode: 'semua_atau_tidak' });
    expect(h.baris.map((b) => [b.baris, b.hasil, b.versi])).toEqual([[2, 'baru', 1], [3, 'baru', 1]]);
    const b1 = (await env.db.query<{ bahan_id: string; sku: string; versi: number; aktif: boolean; berkedaluwarsa: boolean; zona_default: string | null; uuid: string }>(
      `SELECT b.bahan_id, i.sku, b.versi, b.aktif, b.berkedaluwarsa, b.zona_default, b.uuid::text FROM gb.bahan b JOIN gb.id_bahan i USING (bahan_id) WHERE i.sku IN ('SKU-T1', 'SKU-T2') ORDER BY i.sku`)).rows;
    expect(b1).toMatchObject([
      { bahan_id: 'SKU-T1', sku: 'SKU-T1', versi: 1, aktif: true, berkedaluwarsa: true, zona_default: 'Z-KERING' },
      { bahan_id: 'SKU-T2', sku: 'SKU-T2', versi: 1, aktif: true, berkedaluwarsa: false, zona_default: null },
    ]);
    const konv = (await env.db.query<{ satuan_id: string; faktor: string }>(
      'SELECT satuan_id, faktor::text FROM gb.satuan_konversi WHERE dokumen_uuid = $1 ORDER BY baris', [b1[0]!.uuid])).rows;
    expect(konv.map((x) => x.satuan_id).sort()).toEqual(['g', 'karung', 'kg']);
    expect(konv.find((x) => x.satuan_id === 'g')!.faktor).toBe('1.000000');
    expect(await kotakKeluar('bahan')).toBe(keluar0 + 2); // satu salinan terbit per versi baru

    const sebelum = [await jumlahBahan(), await kotakKeluar('bahan'), await n(env.db, 'SELECT count(*) n FROM gb.dokumen')];
    const ulang = await terapkan('bahan', baru());
    expect(ulang.baris.map((b) => b.hasil)).toEqual(['sama', 'sama']);
    expect(ulang.jumlah.sama).toBe(2);
    expect([await jumlahBahan(), await kotakKeluar('bahan'), await n(env.db, 'SELECT count(*) n FROM gb.dokumen')]).toEqual(sebelum);
  });

  it('berubah → versi baru; A → B → A tetap versi baru (bukan memutar ulang versi lama)', async () => {
    const versi = async () => (await env.db.query<{ v: number }>("SELECT max(b.versi)::int v FROM gb.bahan b JOIN gb.id_bahan i USING (bahan_id) WHERE i.sku = 'SKU-T1'")).rows[0]!.v;
    expect(await versi()).toBe(1);
    const b = await terapkan('bahan', baru('Tepung roti halus'));
    expect(b.baris[0]).toMatchObject({ hasil: 'berubah', versi: 2 });
    const a = await terapkan('bahan', baru('Tepung roti'));
    expect(a.baris[0]).toMatchObject({ hasil: 'berubah', versi: 3 });
    expect(await versi()).toBe(3);
    // konversi yang berubah juga dianggap berubah
    const c = await terapkan('bahan', baru('Tepung roti', 'Z-KERING', 'kg=1000'));
    expect(c.baris[0]).toMatchObject({ hasil: 'berubah', versi: 4 });
    expect((await terapkan('bahan', baru('Tepung roti', 'Z-KERING', 'kg=1000'))).baris[0]!.hasil).toBe('sama');
  });

  it('baris fixture yang sama persis dibaca sebagai sama (faktor 1000.000000 = 1000)', async () => {
    const l = await periksa('bahan', csv(KOLOM_BAHAN, ['SKU-010', 'Ayam utuh', 'baku', 'g', 'massa', 'ya', 'Z-BEKU', 'kg=1000.000'], ['SKU-012', 'Telur ayam', 'baku', 'pcs', 'hitung', 'ya', 'Z-DINGIN', 'dus=30']));
    expect(l.baris.map((x) => x.status)).toEqual(['sama', 'sama']);
  });

  it('bahan_id eksplisit untuk bahan baru; nonaktifkan = versi baru aktif=false', async () => {
    const kolom = ['sku', 'bahan_id', 'nama', 'golongan', 'satuan_dasar', 'dimensi', 'berkedaluwarsa', 'aktif'];
    const h = await terapkan('bahan', csv(kolom, ['SKU-T3', 'BHN-T3', 'Garam halus', 'baku', 'g', 'massa', 'tidak', 'ya']));
    expect(h.diterapkan).toBe(true);
    expect((await env.db.query('SELECT 1 FROM gb.id_bahan WHERE bahan_id = $1 AND sku = $2', ['BHN-T3', 'SKU-T3'])).rows).toHaveLength(1);
    const off = await terapkan('bahan', csv(kolom, ['SKU-T3', '', 'Garam halus', 'baku', 'g', 'massa', 'tidak', 'tidak']));
    expect(off.baris[0]).toMatchObject({ hasil: 'berubah', versi: 2 });
    expect((await env.db.query<{ aktif: boolean }>("SELECT aktif FROM gb.bahan WHERE bahan_id = 'BHN-T3' ORDER BY versi DESC LIMIT 1")).rows[0]!.aktif).toBe(false);
  });

  it('validasi: SKU tetap, faktor, satuan, dimensi, zona, enum, duplikat, satuan dasar tetap', async () => {
    const l = await periksa('bahan', csv(['sku', 'bahan_id', ...KOLOM_BAHAN.slice(1)],
      ['SKU-010', 'BHN-001', 'Ayam utuh', 'baku', 'g', 'massa', 'ya', 'Z-BEKU', 'kg=1000'], // 2: bahan_id ≠ milik SKU-010
      ['SKU-BARU', 'BHN-010', 'Ayam palsu', 'baku', 'g', 'massa', 'ya', 'Z-BEKU', ''], // 3: bahan_id sudah ber-SKU lain
      ['SKU-U1', '', 'U1', 'baku', 'g', 'massa', 'ya', 'Z-KERING', 'kg=-5'], // 4: faktor negatif
      ['SKU-U2', '', 'U2', 'baku', 'g', 'massa', 'ya', 'Z-KERING', 'peti=10'], // 5: satuan tak dikenal
      ['SKU-U3', '', 'U3', 'baku', 'g', 'massa', 'ya', 'Z-KERING', 'ml=1'], // 6: ml berdimensi volume
      ['SKU-U4', '', 'U4', 'baku', 'g', 'massa', 'ya', 'Z-ANEH', ''], // 7: zona tak dikenal
      ['SKU-U5', '', 'U5', 'bahan_baku', 'g', 'berat', 'mungkin', 'Z-KERING', ''], // 8: golongan, dimensi, berkedaluwarsa
      ['SKU-U6', '', 'U6', 'baku', 'g', 'massa', 'ya', 'Z-KERING', 'g=2'], // 9: satuan dasar harus berfaktor 1
      ['SKU-U7', '', 'U7', 'baku', 'g', 'massa', 'ya', 'Z-KERING', ''], // 10: ok
      ['SKU-U7', '', 'U7 lagi', 'baku', 'g', 'massa', 'ya', 'Z-KERING', ''], // 11: SKU ganda
      ['SKU-010', '', 'Ayam utuh', 'baku', 'ml', 'volume', 'ya', 'Z-BEKU', ''], // 12: SKU-010 ganda dgn baris 2 + satuan dasar diubah
      ['SKU-U8', '', '', '', '', '', '', '', ''], // 13: wajib kosong
    ));
    const status = Object.fromEntries(l.baris.map((b) => [b.baris, b.status]));
    expect(status).toMatchObject({ 2: 'ditolak', 3: 'ditolak', 4: 'ditolak', 5: 'ditolak', 6: 'ditolak', 7: 'ditolak', 8: 'ditolak', 9: 'ditolak', 10: 'baru', 11: 'ditolak', 12: 'ditolak', 13: 'ditolak' });
    expect(adaMasalah(l, 2, 'bahan_id', 'sudah milik bahan BHN-010')).toBe(true);
    expect(adaMasalah(l, 3, 'bahan_id', 'sudah ber-SKU SKU-010')).toBe(true);
    expect(adaMasalah(l, 4, 'konversi', 'tidak boleh negatif')).toBe(true);
    expect(adaMasalah(l, 5, 'konversi', 'satuan "peti" tidak dikenal')).toBe(true);
    expect(adaMasalah(l, 6, 'konversi', 'berdimensi volume, bukan massa')).toBe(true);
    expect(adaMasalah(l, 7, 'zona_default', 'Z-ANEH')).toBe(true);
    expect(adaMasalah(l, 8, 'golongan', 'tidak sah')).toBe(true);
    expect(adaMasalah(l, 8, 'dimensi', 'tidak sah')).toBe(true);
    expect(adaMasalah(l, 8, 'berkedaluwarsa', 'ya atau tidak')).toBe(true);
    expect(adaMasalah(l, 9, 'konversi', 'harus 1')).toBe(true);
    expect(adaMasalah(l, 11, 'sku', 'sudah ada di baris 10')).toBe(true);
    expect(adaMasalah(l, 12, 'sku', 'sudah ada di baris 2')).toBe(true);
    expect(adaMasalah(l, 12, 'satuan_dasar', 'tidak bisa diubah')).toBe(true);
    expect(adaMasalah(l, 13, 'nama', 'wajib diisi')).toBe(true);
  });

  it('satuan dasar bahan yang sudah ada tidak bisa diubah (dimensi juga)', async () => {
    const l = await periksa('bahan', csv(KOLOM_BAHAN, ['SKU-T1', 'Tepung roti', 'baku', 'ml', 'volume', 'ya', 'Z-KERING', '']));
    expect(adaMasalah(l, 2, 'satuan_dasar', 'tidak bisa diubah')).toBe(true);
    expect(adaMasalah(l, 2, 'dimensi', 'tidak bisa diubah')).toBe(true);
  });
});

describe('dua tahap: terapkan, lewati_salah, semua-atau-tidak', () => {
  const kolom = ['kode', 'nama', 'kirim_ke', 'termin_default_hari'];
  const campur = csv(kolom, ['V300', 'Vendor Tiga Ratus', 'gudang', '7'], ['V301', 'Vendor Salah', 'kapal', '7'], ['V302', 'Vendor Tiga Nol Dua', 'outlet', '0']);
  const jumlahVendor = () => n(env.db, 'SELECT count(*) n FROM gb.vendor');

  it('ada baris ditolak tanpa lewati_salah → tidak menulis apa pun', async () => {
    const sebelum = await jumlahVendor();
    const h = await terapkan('vendor', campur);
    expect(h).toMatchObject({ diterapkan: false, ditahan: 'ada_baris_ditolak' });
    expect(h.baris.map((b) => b.hasil)).toEqual(['dibatalkan', 'ditolak', 'dibatalkan']);
    expect(h.laporan.jumlah.ditolak).toBe(1);
    expect(await jumlahVendor()).toBe(sebelum);
  });

  it('lewati_salah: baris sah tertulis, baris ditolak dilewati', async () => {
    const h = await terapkan('vendor', campur, { lewati_salah: true });
    expect(h).toMatchObject({ diterapkan: true, ditahan: null });
    expect(h.baris.map((b) => b.hasil)).toEqual(['baru', 'ditolak', 'baru']);
    expect(h.jumlah).toMatchObject({ baru: 2, ditolak: 1 });
    expect(await n(env.db, "SELECT count(*) n FROM gb.id_vendor WHERE kode IN ('V300', 'V302')")).toBe(2);
    expect(await n(env.db, "SELECT count(*) n FROM gb.id_vendor WHERE kode = 'V301'")).toBe(0);
  });

  it('semua-atau-tidak (bawaan): baris kedua gagal di tengah → seluruh impor batal, hasil per baris menjelaskan', async () => {
    let panggilan = 0;
    const k = { ...env.k, lacakKunci: (l: string) => { if (l === 'nomor:vendor' && ++panggilan === 2) throw new Error('gagal buatan'); } };
    const sebelum = [await jumlahVendor(), await kotakKeluar('vendor')];
    const h = await imporInduk.terapkan(k, 'vendor', csv(kolom, ['V310', 'A', 'gudang', '1'], ['V311', 'B', 'gudang', '1'], ['V312', 'C', 'gudang', '1']), { oleh: OLEH });
    expect(h).toMatchObject({ diterapkan: false, ditahan: null, mode: 'semua_atau_tidak' });
    expect(h.baris.map((b) => b.hasil)).toEqual(['dibatalkan', 'gagal', 'dibatalkan']);
    expect(h.baris[1]).toMatchObject({ baris: 3, pesan: 'gagal buatan' });
    expect([await jumlahVendor(), await kotakKeluar('vendor')]).toEqual(sebelum);
    expect(await n(env.db, "SELECT count(*) n FROM gb.id_vendor WHERE kode LIKE 'V31%'")).toBe(0);
    expect(await n(env.db, "SELECT count(*) n FROM gb.audit_log WHERE aksi = 'induk.impor' AND hasil = 'galat'")).toBe(1);
  });

  it('per baris: baris gagal tidak membatalkan yang lain; hasil per baris', async () => {
    let panggilan = 0;
    const k = { ...env.k, lacakKunci: (l: string) => { if (l === 'nomor:vendor' && ++panggilan === 2) throw new Error('gagal buatan'); } };
    const h = await imporInduk.terapkan(k, 'vendor', csv(kolom, ['V320', 'A', 'gudang', '1'], ['V321', 'B', 'gudang', '1'], ['V322', 'C', 'gudang', '1']), { oleh: OLEH, semua_atau_tidak: false });
    expect(h).toMatchObject({ diterapkan: false, mode: 'per_baris' });
    expect(h.baris.map((b) => b.hasil)).toEqual(['baru', 'gagal', 'baru']);
    expect(await n(env.db, "SELECT count(*) n FROM gb.id_vendor WHERE kode IN ('V320', 'V322')")).toBe(2);
    expect(await n(env.db, "SELECT count(*) n FROM gb.id_vendor WHERE kode = 'V321'")).toBe(0);
    // ulang tanpa gangguan: yang sudah tertulis = sama, yang gagal kini tertulis
    const ulang = await imporInduk.terapkan(env.k, 'vendor', csv(kolom, ['V320', 'A', 'gudang', '1'], ['V321', 'B', 'gudang', '1'], ['V322', 'C', 'gudang', '1']), { oleh: OLEH, semua_atau_tidak: false });
    expect(ulang.baris.map((b) => b.hasil)).toEqual(['sama', 'baru', 'sama']);
    expect(ulang.diterapkan).toBe(true);
  });

  it('izin dan audit: oleh tanpa izin induk.impor ditolak; ringkasan audit tercatat', async () => {
    await harapKode(terapkan('vendor', campur, { oleh: 'sg1' }), 'IZIN');
    await harapKode(terapkan('vendor', campur, { oleh: 'tidak-ada' }), 'SESI');
    const a = await n(env.db, "SELECT count(*) n FROM gb.audit_log WHERE aksi = 'induk.impor' AND hasil = 'diizinkan' AND pengguna_id = 'ap1'");
    expect(a).toBeGreaterThanOrEqual(2);
    // OW juga boleh
    expect((await terapkan('vendor', csv(kolom, ['V330', 'OW', 'gudang', '0']), { oleh: 'ow1' })).diterapkan).toBe(true);
  });
});

describe('vendor', () => {
  const kolom = ['kode', 'vendor_id', 'nama', 'npwp', 'kirim_ke', 'termin_default_hari', 'aktif'];

  it('baris fixture persis = sama; ubah termin = versi 2; vendor_id default = kode; NPWP kosong = null', async () => {
    const keluar0 = await kotakKeluar('vendor');
    const asli = ['V001', '', 'Vendor Beras Sejahtera', '01.000.000.1-001.000', 'gudang', '30', ''];
    expect((await periksa('vendor', csv(kolom, asli))).baris[0]!.status).toBe('sama');
    const h = await terapkan('vendor', csv(kolom, [asli[0]!, '', asli[2]!, asli[3]!, 'gudang', '45', 'ya']));
    expect(h.baris[0]).toMatchObject({ hasil: 'berubah', versi: 2 });
    expect((await terapkan('vendor', csv(kolom, ['V400', '', 'Vendor Empat Ratus', '', 'outlet', '', '']))).baris[0]).toMatchObject({ hasil: 'baru', versi: 1 });
    const v = (await env.db.query<{ vendor_id: string; npwp: string | null; termin_default_hari: number }>(
      "SELECT vendor_id, npwp, termin_default_hari FROM gb.vendor WHERE vendor_id = 'V400'")).rows;
    expect(v).toEqual([{ vendor_id: 'V400', npwp: null, termin_default_hari: 0 }]);
    expect(await kotakKeluar('vendor')).toBe(keluar0 + 2); // versi 2 V001 dan V400
  });

  it('validasi: kode tetap, kirim_ke, termin, wajib, duplikat', async () => {
    const l = await periksa('vendor', csv(kolom,
      ['V001', 'VND-2', 'X', '', 'gudang', '1', ''], // 2: kode milik VND-1
      ['V500', 'VND-1', 'Y', '', 'gudang', '1', ''], // 3: vendor_id sudah berkode V001
      ['V501', '', 'Z', '', 'kapal', '1', ''], // 4: kirim_ke
      ['V502', '', 'Z', '', 'gudang', '-1', ''], // 5: termin negatif
      ['V503', '', '', '', 'gudang', '1', ''], // 6: nama kosong
      ['V504', '', 'Z', '', 'gudang', 'tujuh', ''], // 7: termin bukan angka
      ['V505', '', 'Z', '', 'gudang', '1', 'mungkin'], // 8: aktif
      ['V506', '', 'Z', '', 'gudang', '1', ''], // 9: ok
      ['V506', '', 'Z2', '', 'gudang', '1', '']));
    expect(l.baris.map((b) => b.status)).toEqual(['ditolak', 'ditolak', 'ditolak', 'ditolak', 'ditolak', 'ditolak', 'ditolak', 'baru', 'ditolak']);
    expect(adaMasalah(l, 2, 'vendor_id', 'sudah milik vendor VND-1')).toBe(true);
    expect(adaMasalah(l, 3, 'vendor_id', 'sudah berkode V001')).toBe(true);
    expect(adaMasalah(l, 4, 'kirim_ke', 'pilihan: gudang, outlet')).toBe(true);
    expect(adaMasalah(l, 5, 'termin_default_hari', 'tidak boleh negatif')).toBe(true);
    expect(adaMasalah(l, 6, 'nama', 'wajib diisi')).toBe(true);
    expect(adaMasalah(l, 7, 'termin_default_hari', 'bilangan bulat')).toBe(true);
    expect(adaMasalah(l, 8, 'aktif', 'ya atau tidak')).toBe(true);
    expect(adaMasalah(l, 10, 'kode', 'sudah ada di baris 9')).toBe(true);
  });
});

describe('harga standar', () => {
  const kolom = ['sku', 'berlaku_sejak', 'harga_rp', 'alasan'];
  const versiTertinggi = async (bahan: string) => (await env.db.query<{ v: number }>('SELECT max(versi)::int v FROM gb.harga_standar WHERE bahan_id = $1', [bahan])).rows[0]!.v;

  it('baris fixture persis = sama (tanggal 00:00 WIB = UTC 17:00 hari sebelumnya)', async () => {
    const asli = (await env.db.query<{ harga_rp: string }>("SELECT harga_rp::text FROM gb.harga_standar WHERE bahan_id = 'BHN-001' AND versi = 1")).rows[0]!.harga_rp;
    const l = await periksa('harga_standar', csv(kolom, ['SKU-001', '2031-03-24', asli, '[contoh]'], ['SKU-001', '2031-03-24T00:00:00+07:00', asli, '[contoh]']));
    // baris kedua = kunci sama dengan baris pertama → ditolak sebagai ganda; baris pertama = sama
    expect(l.baris.map((b) => b.status)).toEqual(['sama', 'ditolak']);
    expect(adaMasalah(l, 3, 'berlaku_sejak', 'sudah ada di baris 2')).toBe(true);
  });

  it('baru → versi berikut; ulang = sama; harga/alasan berubah = versi baru; A → B → A', async () => {
    const dasar = await versiTertinggi('BHN-003');
    const keluar0 = await kotakKeluar('harga_standar');
    const h = await terapkan('harga_standar', csv(kolom, ['SKU-003', '2031-05-01', '120', 'naik'], ['SKU-003', '2031-06-01T00:00:00+07:00', '130', '']));
    expect(h.baris.map((b) => [b.hasil, b.versi])).toEqual([['baru', dasar + 1], ['baru', dasar + 2]]);
    const tersimpan = (await env.db.query<{ berlaku_sejak: Date; harga_rp: string }>(
      "SELECT berlaku_sejak, harga_rp::text FROM gb.harga_standar WHERE bahan_id = 'BHN-003' AND versi > $1 ORDER BY versi", [dasar])).rows;
    expect(tersimpan.map((x) => [new Date(x.berlaku_sejak).toISOString(), x.harga_rp])).toEqual([['2031-04-30T17:00:00.000Z', '120'], ['2031-05-31T17:00:00.000Z', '130']]);
    expect(await kotakKeluar('harga_standar')).toBe(keluar0 + 2);

    const sama = await terapkan('harga_standar', csv(kolom, ['SKU-003', '2031-05-01', '120', 'naik']));
    expect(sama.baris[0]!.hasil).toBe('sama');
    expect(await versiTertinggi('BHN-003')).toBe(dasar + 2);

    const b = await terapkan('harga_standar', csv(kolom, ['SKU-003', '2031-05-01', '125', 'naik']));
    const a = await terapkan('harga_standar', csv(kolom, ['SKU-003', '2031-05-01', '120', 'naik']));
    expect([b.baris[0]!.hasil, a.baris[0]!.hasil]).toEqual(['berubah', 'berubah']);
    expect(await versiTertinggi('BHN-003')).toBe(dasar + 4);
    const alasan = await terapkan('harga_standar', csv(kolom, ['SKU-003', '2031-05-01', '120', 'naik lagi']));
    expect(alasan.baris[0]!.hasil).toBe('berubah');
  });

  it('validasi: SKU, tanggal, harga (bulat, ≥ 0), wajib', async () => {
    const l = await periksa('harga_standar', csv(kolom,
      ['SKU-GAIB', '2031-05-01', '1', ''], // 2
      ['SKU-001', '2031-02-30', '1', ''], // 3
      ['SKU-001', '01/05/2031', '1', ''], // 4
      ['SKU-001', '2031-07-01', '-5', ''], // 5
      ['SKU-001', '2031-07-02', '1.5', ''], // 6
      ['SKU-001', '2031-07-03', '1.000', ''], // 7: bukan bulat bila ada titik
      ['SKU-001', '2031-07-04', '', ''], // 8
      ['SKU-001', '2031-07-05', '1000000000000000000000', ''], // 9
      ['SKU-001', '2031-07-06', '0', ''])); // 10: harga 0 sah
    expect(l.baris.map((b) => b.status)).toEqual(['ditolak', 'ditolak', 'ditolak', 'ditolak', 'ditolak', 'ditolak', 'ditolak', 'ditolak', 'baru']);
    expect(adaMasalah(l, 2, 'sku', 'tidak dikenal')).toBe(true);
    expect(adaMasalah(l, 3, 'berlaku_sejak', 'tidak ada di kalender')).toBe(true);
    expect(adaMasalah(l, 4, 'berlaku_sejak', 'format')).toBe(true);
    expect(adaMasalah(l, 5, 'harga_rp', 'tidak boleh negatif')).toBe(true);
    expect(adaMasalah(l, 6, 'harga_rp', 'bilangan bulat')).toBe(true);
    expect(adaMasalah(l, 8, 'harga_rp', 'wajib diisi')).toBe(true);
    expect(adaMasalah(l, 9, 'harga_rp', 'terlalu besar')).toBe(true);
  });
});

describe('par gudang', () => {
  const kolom = ['sku', 'lokasi_id', 'par', 'ideal', 'aktif'];

  it('fixture persis = sama; berubah = versi 2 (hanya-tambah); ulang = sama; A → B → A', async () => {
    const asli = (await env.db.query<{ par: string; ideal: string }>("SELECT par::text, ideal::text FROM gb.par_gudang WHERE bahan_id = 'BHN-002' AND lokasi_id = 'GB-01' AND versi = 1")).rows[0]!;
    expect((await periksa('par_gudang', csv(kolom, ['SKU-002', 'GB-01', asli.par, asli.ideal, '']))).baris[0]!.status).toBe('sama');
    const ubah = (par: string) => terapkan('par_gudang', csv(kolom, ['SKU-002', 'GB-01', par, '9000.5', 'ya']));
    expect((await ubah('4500')).baris[0]).toMatchObject({ hasil: 'berubah', versi: 2 });
    expect((await ubah('4500')).baris[0]!.hasil).toBe('sama');
    expect((await ubah(asli.par)).baris[0]).toMatchObject({ hasil: 'berubah', versi: 3 });
    const baris = (await env.db.query<{ versi: number; par: string; ideal: string; dibuat_oleh: string }>(
      "SELECT versi, par::text, ideal::text, dibuat_oleh FROM gb.par_gudang WHERE bahan_id = 'BHN-002' ORDER BY versi")).rows;
    expect(baris.map((x) => [x.versi, x.dibuat_oleh])).toEqual([[1, 'ap1'], [2, 'ap1'], [3, 'ap1']]);
    expect(baris[1]).toMatchObject({ par: '4500.000', ideal: '9000.500' });
    // jejak audit per baris tertulis dengan uuid turunan sebagai objek
    expect(await n(env.db, "SELECT count(*) n FROM gb.audit_log WHERE aksi = 'induk.impor' AND objek ~ '^[0-9a-f-]{36}$'")).toBeGreaterThanOrEqual(2);
  });

  it('validasi: lokasi virtual/tak dikenal, negatif, pecahan > 3, SKU, duplikat', async () => {
    const l = await periksa('par_gudang', csv(kolom,
      ['SKU-001', 'DP', '1', '2', ''], // 2
      ['SKU-001', 'GB-99', '1', '2', ''], // 3
      ['SKU-001', 'GB-01', '-1', '2', ''], // 4
      ['SKU-001', 'GB-01', '1.0005', '2', ''], // 5
      ['SKU-GAIB', 'GB-01', '1', '2', ''], // 6
      ['SKU-004', 'GB-01', '1', '', ''], // 7
      ['SKU-005', 'GB-01', '1', '2', ''], // 8: ok
      ['SKU-005', 'GB-01', '3', '4', ''])); // 9: ganda
    expect(l.baris.map((b) => b.status)).toEqual(['ditolak', 'ditolak', 'ditolak', 'ditolak', 'ditolak', 'ditolak', 'berubah', 'ditolak']);
    expect(adaMasalah(l, 2, 'lokasi_id', 'virtual')).toBe(true);
    expect(adaMasalah(l, 3, 'lokasi_id', 'GB-99')).toBe(true);
    expect(adaMasalah(l, 4, 'par', 'tidak boleh negatif')).toBe(true);
    expect(adaMasalah(l, 5, 'par', 'maksimal 3 angka')).toBe(true);
    expect(adaMasalah(l, 6, 'sku', 'tidak dikenal')).toBe(true);
    expect(adaMasalah(l, 7, 'ideal', 'wajib diisi')).toBe(true);
    expect(adaMasalah(l, 9, 'lokasi_id', 'sudah ada di baris 8')).toBe(true);
  });
});

describe('porsi breakdown', () => {
  const kolom = ['sku_asal', 'sku_hasil', 'porsi'];
  const aktifSet = async () =>
    (await env.db.query<{ h: string; porsi: string; aktif: boolean; versi: number }>(
      `SELECT DISTINCT ON (bahan_hasil_id) bahan_hasil_id h, porsi::text, aktif, versi FROM gb.porsi_breakdown WHERE bahan_asal_id = 'BHN-010' ORDER BY bahan_hasil_id, versi DESC`)).rows;

  it('set fixture persis (0.4/0.35/0.25) = sama untuk semua baris', async () => {
    const l = await periksa('porsi_breakdown', csv(kolom, ['SKU-010', 'SKU-041', '0.40'], ['SKU-010', 'SKU-042', '0.35'], ['SKU-010', 'SKU-043', '0.25']));
    expect(l.baris.map((b) => [b.kunci, b.status])).toEqual([['SKU-010|SKU-041', 'sama'], ['SKU-010|SKU-042', 'sama'], ['SKU-010|SKU-043', 'sama']]);
  });

  it('set baru menggantikan seluruh set (versi 2); ulang = sama; hasil yang hilang dinonaktifkan (versi 3)', async () => {
    const dua = csv(kolom, ['SKU-010', 'SKU-041', '0.5'], ['SKU-010', 'SKU-042', '0.3'], ['SKU-010', 'SKU-043', '0.2']);
    const h = await terapkan('porsi_breakdown', dua);
    expect(h.diterapkan).toBe(true);
    expect(h.baris.map((b) => [b.hasil, b.versi])).toEqual([['berubah', 2], ['berubah', 2], ['berubah', 2]]);
    expect(new Set(h.baris.map((b) => b.uuid)).size).toBe(1);
    expect((await terapkan('porsi_breakdown', dua)).baris.map((b) => b.hasil)).toEqual(['sama', 'sama', 'sama']);

    const kurang = await terapkan('porsi_breakdown', csv(kolom, ['SKU-010', 'SKU-041', '0.6'], ['SKU-010', 'SKU-042', '0.4']));
    expect(kurang.baris.map((b) => [b.hasil, b.versi])).toEqual([['berubah', 3], ['berubah', 3]]);
    const s = await aktifSet();
    expect(s.filter((x) => x.aktif).map((x) => [x.h, x.porsi]).sort()).toEqual([['BHN-041', '0.600000'], ['BHN-042', '0.400000']]);
    expect(s.find((x) => x.h === 'BHN-043')).toMatchObject({ aktif: false, versi: 3 });
    expect((await terapkan('porsi_breakdown', csv(kolom, ['SKU-010', 'SKU-041', '0.6'], ['SKU-010', 'SKU-042', '0.4']))).baris.map((b) => b.hasil)).toEqual(['sama', 'sama']);
  });

  it('validasi: jumlah ≠ 1, dimensi beda, asal = hasil, ganda, porsi di luar (0,1], SKU tak dikenal; satu set rusak menolak semua barisnya', async () => {
    const l = await periksa('porsi_breakdown', csv(kolom,
      ['SKU-011', 'SKU-041', '0.5'], // 2-3: jumlah 0.9
      ['SKU-011', 'SKU-042', '0.4'],
      ['SKU-012', 'SKU-005', '1'], // 4: dimensi pcs ≠ ml
      ['SKU-013', 'SKU-013', '1'], // 5: asal = hasil
      ['SKU-014', 'SKU-041', '0.5'], // 6-7: ganda
      ['SKU-014', 'SKU-041', '0.5'],
      ['SKU-015', 'SKU-041', '0'], // 8: porsi 0
      ['SKU-016', 'SKU-041', '1.5'], // 9: > 1
      ['SKU-GAIB', 'SKU-041', '1'], // 10
      ['SKU-017', 'SKU-GAIB', '1'], // 11
      ['SKU-018', 'SKU-042', '1']));// 12: ok (g → g)
    const st = Object.fromEntries(l.baris.map((b) => [b.baris, b.status]));
    expect(st).toMatchObject({ 2: 'ditolak', 3: 'ditolak', 4: 'ditolak', 5: 'ditolak', 6: 'ditolak', 7: 'ditolak', 8: 'ditolak', 9: 'ditolak', 10: 'ditolak', 11: 'ditolak', 12: 'baru' });
    expect(adaMasalah(l, 2, 'porsi', 'jumlah porsi bahan asal SKU-011 = 0.9; harus tepat 1')).toBe(true);
    expect(l.baris[1]!.masalah.length).toBeGreaterThan(0); // baris 3 ikut ditolak dengan keterangan
    expect(adaMasalah(l, 4, 'sku_hasil', 'dimensi hasil')).toBe(true);
    expect(adaMasalah(l, 5, 'sku_hasil', 'tidak boleh sama')).toBe(true);
    expect(adaMasalah(l, 7, 'sku_hasil', 'sudah ada di baris 6')).toBe(true);
    expect(adaMasalah(l, 8, 'porsi', 'lebih dari 0')).toBe(true);
    expect(adaMasalah(l, 9, 'porsi', 'tidak boleh lebih dari 1')).toBe(true);
    expect(adaMasalah(l, 10, 'sku_asal', 'tidak dikenal')).toBe(true);
    expect(adaMasalah(l, 11, 'sku_hasil', 'tidak dikenal')).toBe(true);
  });

  it('jumlah porsi memakai aritmetika tepat (0.1 + 0.2 + 0.7 = 1)', async () => {
    const l = await periksa('porsi_breakdown', csv(kolom, ['SKU-019', 'SKU-041', '0.1'], ['SKU-019', 'SKU-042', '0.2'], ['SKU-019', 'SKU-043', '0.7']));
    expect(l.jumlah).toMatchObject({ baru: 3, ditolak: 0 });
  });
});

describe('uuid dokumen deterministik', () => {
  it('impor isi yang sama di basis data lain menghasilkan uuid dokumen yang sama; isi lain, uuid lain', async () => {
    const lain = await siapkan();
    try {
      const teks = csv(KOLOM_BAHAN, ['SKU-DET', 'Bahan deterministik', 'baku', 'g', 'massa', 'ya', 'Z-KERING', 'kg=1000']);
      const a = await terapkan('bahan', teks);
      const b = await imporInduk.terapkan(lain.k, 'bahan', teks, { oleh: OLEH });
      expect(a.baris[0]!.uuid).toBeDefined();
      expect(a.baris[0]!.uuid).toBe(b.baris[0]!.uuid);
      const c = await terapkan('bahan', csv(KOLOM_BAHAN, ['SKU-DET', 'Bahan deterministik 2', 'baku', 'g', 'massa', 'ya', 'Z-KERING', 'kg=1000']));
      expect(c.baris[0]!.uuid).not.toBe(a.baris[0]!.uuid);
    } finally {
      await lain.tutup();
    }
  });
});

describe('adaptor web', () => {
  it('tanpa terapkan = periksa saja; terapkan=ya menulis; badan bukan UTF-8 ditolak', async () => {
    const { imporWeb } = await import('../../src/impor/index.ts');
    const isi = Buffer.from(csv(['kode', 'nama', 'kirim_ke'], ['VWEB', 'Vendor Web', 'gudang']), 'utf8');
    const m = { templat: 'vendor', oleh: OLEH, isi, jenis_konten: 'text/csv', kueri: {} as Record<string, string> };
    const sebelum = await n(env.db, 'SELECT count(*) n FROM gb.vendor');
    expect(await imporWeb.impor(env.k, m)).toMatchObject({ jumlah: { baru: 1 } });
    expect(await n(env.db, 'SELECT count(*) n FROM gb.vendor')).toBe(sebelum);
    expect(await imporWeb.impor(env.k, { ...m, kueri: { terapkan: 'ya' } })).toMatchObject({ diterapkan: true });
    expect(await n(env.db, 'SELECT count(*) n FROM gb.vendor')).toBe(sebelum + 1);
    await harapKode(imporWeb.impor(env.k, { ...m, isi: Buffer.from([0xff, 0xfe, 0x41]) }), 'BENTUK_RUSAK');
  });
});

describe('satuan, lokasi_gudang, zona, batas_persetujuan', () => {
  it('satuan: fixture persis = sama; baru; nama berubah = versi 2; dimensi tetap; validasi; dipakai bahan', async () => {
    const kolom = ['satuan_id', 'nama', 'dimensi', 'aktif'];
    expect((await periksa('satuan', csv(kolom, ['g', 'gram', 'massa', '']))).baris[0]!.status).toBe('sama');
    const h = await terapkan('satuan', csv(kolom, ['ltr', 'liter', 'volume', '']));
    expect(h.baris[0]).toMatchObject({ hasil: 'baru', versi: 1 });
    expect((await terapkan('satuan', csv(kolom, ['ltr', 'liter', 'volume', '']))).baris[0]!.hasil).toBe('sama');
    expect((await terapkan('satuan', csv(kolom, ['ltr', 'Liter', 'volume', 'ya']))).baris[0]).toMatchObject({ hasil: 'berubah', versi: 2 });
    const l = await periksa('satuan', csv(kolom, ['ltr', 'x', 'massa', ''], ['xx', 'x', 'berat', ''], ['', 'x', 'massa', ''], ['yy', 'y', 'massa', ''], ['yy', 'z', 'massa', '']));
    expect(l.baris.map((b) => b.status)).toEqual(['ditolak', 'ditolak', 'ditolak', 'baru', 'ditolak']);
    expect(adaMasalah(l, 2, 'dimensi', 'tidak bisa diubah')).toBe(true);
    expect(adaMasalah(l, 3, 'dimensi', 'tidak sah')).toBe(true);
    expect(adaMasalah(l, 4, 'satuan_id', 'wajib diisi')).toBe(true);
    expect(adaMasalah(l, 6, 'satuan_id', 'sudah ada di baris 5')).toBe(true);
    // satuan baru langsung bisa dipakai templat bahan
    const b = await periksa('bahan', csv(KOLOM_BAHAN, ['SKU-L1', 'Minyak', 'baku', 'ml', 'volume', 'ya', '', 'ltr=1000']));
    expect(b.baris[0]!.status).toBe('baru');
  });

  it('lokasi_gudang: fixture persis = sama (DP virtual); virtual tetap; baru; nonaktifkan', async () => {
    const kolom = ['lokasi_id', 'nama', 'virtual', 'aktif'];
    const l = await periksa('lokasi_gudang', csv(kolom, ['GB-01', 'Gudang Besar 01', 'tidak', ''], ['DP', 'Dalam perjalanan', 'ya', ''], ['GB-01', 'Gudang Besar 01', 'ya', '']));
    expect(l.baris.map((b) => b.status)).toEqual(['sama', 'sama', 'ditolak']);
    const dup = await periksa('lokasi_gudang', csv(kolom, ['GB-01', 'Gudang Besar 01', 'ya', '']));
    expect(adaMasalah(dup, 2, 'virtual', 'tidak bisa diubah')).toBe(true);
    expect((await terapkan('lokasi_gudang', csv(kolom, ['GB-02', 'Gudang Besar 02', '', '']))).baris[0]).toMatchObject({ hasil: 'baru', versi: 1 });
    expect((await terapkan('lokasi_gudang', csv(kolom, ['GB-02', 'Gudang Besar 02', 'tidak', 'tidak']))).baris[0]).toMatchObject({ hasil: 'berubah', versi: 2 });
    // lokasi nonaktif tidak bisa dipakai par
    const par = await periksa('par_gudang', csv(['sku', 'lokasi_id', 'par', 'ideal'], ['SKU-001', 'GB-02', '1', '2']));
    expect(adaMasalah(par, 2, 'lokasi_id', 'nonaktif')).toBe(true);
  });

  it('zona: fixture persis = sama; baru di lokasi fisik; lokasi virtual/tak dikenal/ubah lokasi ditolak; suhu', async () => {
    const kolom = ['zona_id', 'lokasi_id', 'nama', 'suhu', 'aktif'];
    const l = await periksa('zona', csv(kolom,
      ['Z-KERING', 'GB-01', 'Zona kering', 'kering', ''], // sama
      ['Z-BARU', 'DP', 'x', 'kering', ''], // virtual
      ['Z-B2', 'GB-99', 'x', 'kering', ''], // tak dikenal
      ['Z-B3', 'GB-01', 'x', 'panas', ''], // suhu
      ['Z-DINGIN', 'GB-02', 'Zona dingin', 'dingin', ''])); // lokasi nonaktif
    expect(l.baris.map((b) => b.status)).toEqual(['sama', 'ditolak', 'ditolak', 'ditolak', 'ditolak']);
    expect(adaMasalah(l, 3, 'lokasi_id', 'virtual')).toBe(true);
    expect(adaMasalah(l, 5, 'suhu', 'tidak sah')).toBe(true);
    const h = await terapkan('zona', csv(kolom, ['Z-BARU', 'GB-01', 'Zona baru', 'beku', '']));
    expect(h.baris[0]).toMatchObject({ hasil: 'baru', versi: 1 });
    expect((await terapkan('zona', csv(kolom, ['Z-BARU', 'GB-01', 'Zona baru', 'dingin', '']))).baris[0]).toMatchObject({ hasil: 'berubah', versi: 2 });
    expect((await terapkan('zona', csv(kolom, ['Z-BARU', 'GB-01', 'Zona baru', 'dingin', '']))).baris[0]!.hasil).toBe('sama');
    // zona baru langsung bisa jadi zona_default bahan
    expect((await periksa('bahan', csv(KOLOM_BAHAN, ['SKU-Z1', 'Es', 'baku', 'g', 'massa', 'ya', 'Z-BARU', '']))).baris[0]!.status).toBe('baru');
  });

  it('batas_persetujuan: hanya OW (batas.ubah); fixture persis = sama; berubah = versi baru; validasi', async () => {
    const kolom = ['kode', 'nilai', 'aktif'];
    const asli = csv(kolom, ['waste', '500000', ''], ['po_nominal', '5000000', ''], ['verifikasi_hari', '7', '']);
    expect((await periksa('batas_persetujuan', asli)).baris.map((b) => b.status)).toEqual(['sama', 'sama', 'sama']);
    const ubah = csv(kolom, ['waste', '750000', 'ya']);
    await harapKode(terapkan('batas_persetujuan', ubah, { oleh: 'ap1' }), 'IZIN');
    expect(await n(env.db, "SELECT count(*) n FROM gb.batas_persetujuan WHERE kode = 'waste'")).toBe(1);
    const h = await terapkan('batas_persetujuan', ubah, { oleh: 'ow1' });
    expect(h.baris[0]).toMatchObject({ hasil: 'berubah', versi: 2 });
    expect((await terapkan('batas_persetujuan', ubah, { oleh: 'ow1' })).baris[0]!.hasil).toBe('sama');
    const l = await periksa('batas_persetujuan', csv(kolom, ['lain', '1', ''], ['waste', '-5', ''], ['opname', '1.5', ''], ['opname', '', '']));
    expect(l.baris.map((b) => b.status)).toEqual(['ditolak', 'ditolak', 'ditolak', 'ditolak']);
    expect(adaMasalah(l, 2, 'kode', 'pilihan')).toBe(true);
    expect(adaMasalah(l, 3, 'nilai', 'tidak boleh negatif')).toBe(true);
    expect(adaMasalah(l, 4, 'nilai', 'bilangan bulat')).toBe(true);
    expect((await env.db.query<{ nilai: string }>("SELECT nilai::text FROM gb.batas_persetujuan WHERE kode = 'waste' AND aktif ORDER BY versi DESC LIMIT 1")).rows[0]!.nilai).toBe('750000');
  });
});
