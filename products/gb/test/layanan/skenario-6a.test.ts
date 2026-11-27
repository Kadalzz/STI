/**
 * Pelengkap skenario 6a (GB.md 8(c)): ekspektasi diturunkan dari kolom "hasil yang
 * diharapkan" tabel skenario. Tiap blok memakai basis data fixture sendiri agar
 * saldo awal sama dengan fixture (BHN-015 15/20/30, BHN-005 50, BHN-012 300, dst.).
 * Melengkapi distribusi.test.ts/stok.test.ts: G-S3, G-S5, G-S7, G-S9, G-S12, G-S13,
 * G-S15, G-S16, G-S17, G-S19 (6a), G-S32.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { putuskanUsulan, putusPermintaan, verifikasiSelisih } from '../../src/layanan/distribusi.ts';
import { bukaOpname, hitungOpname, setujuiOpname } from '../../src/layanan/gudang.ts';
import { simpanBahan, simpanHargaStandar, simpanVendor } from '../../src/layanan/induk.ts';
import { intake } from '../../src/layanan/intake.ts';
import { buatPo, simpanPenerimaan } from '../../src/layanan/pengadaan.ts';
import { tandaiTerlambat } from '../../src/layanan/distribusi.ts';
import { alur, fotoSaldo, hitungBaris } from './alur.ts';
import { LOT, badanPos, harapKode, mutasi, periksaM1, saldo, siapkan, status, uuidBaru, type Lingkungan } from './bantu.ts';

/** Bungkus siklus hidup basis data per blok. */
function lingkungan(): () => Lingkungan {
  let e: Lingkungan;
  beforeAll(async () => {
    e = await siapkan();
  });
  afterAll(() => e.tutup());
  return () => e;
}

// ===================================================================================
describe('G-S3: permintaan yang sama dikirim 3 kali, urutan diacak', () => {
  const lg = lingkungan();

  it('G-S3: satu permintaan, satu butir, satu status awal, satu baris kotak_masuk; tanpa dampak stok atau antrean', async () => {
    const e = lg();
    const isi = (bahan: string) => ({ outlet_id: 'OUT-P', item: [{ bahan_id: bahan, bahan_versi: 1, jumlah: '1', satuan_id: 'g' }] });
    const [a, b, c] = ['BHN-004', 'BHN-009', 'BHN-003'].map((bahan, i) => badanPos('permintaan', 20 + i, isi(bahan), { label: `gs3-${i}` }));
    const saldoAwal = await fotoSaldo(e);
    const urutan = [b, a, c, a, b, c, c, a, b]; // tiap dokumen 3×, tanpa pola berurutan
    const hasil = [];
    for (const d of urutan) hasil.push(await intake(e.k, { pengirim: 'pos', badan: d! }));
    expect(hasil.filter((h) => h.status === 'diterima')).toHaveLength(3);
    expect(hasil.filter((h) => h.status === 'duplikat')).toHaveLength(6);
    for (const d of [a, b, c]) {
      const uuid = d!.uuid;
      expect(await hitungBaris(e, 'SELECT count(*) n FROM gb.dokumen WHERE uuid = $1', [uuid]), 'dokumen').toBe(1);
      expect(await hitungBaris(e, 'SELECT count(*) n FROM gb.permintaan_item WHERE dokumen_uuid = $1', [uuid]), 'butir').toBe(1);
      expect(await hitungBaris(e, 'SELECT count(*) n FROM gb.riwayat_status WHERE dokumen_uuid = $1', [uuid]), 'status').toBe(1);
      expect(await hitungBaris(e, 'SELECT count(*) n FROM gb.kotak_masuk WHERE dokumen_uuid = $1', [uuid]), 'kotak_masuk').toBe(1);
      expect(await hitungBaris(e, "SELECT count(*) n FROM gb.pekerjaan WHERE isi ->> 'dokumen_uuid' = $1", [uuid]), 'antrean').toBe(0);
    }
    expect(await hitungBaris(e, "SELECT count(*) n FROM gb.dokumen WHERE jenis = 'permintaan'")).toBe(3);
    expect(await fotoSaldo(e)).toEqual(saldoAwal); // tidak ada duplikat stok
  });
});

// ===================================================================================
describe('G-S5: saldo hanya cukup 50%', () => {
  const lg = lingkungan();

  it('G-S5: GB tidak membuat permintaan untuk sisa; outlet mengajukan ulang sebagai permintaan baru', async () => {
    const e = lg();
    const a = alur(e);
    const p = await a.permintaan([['BHN-005', '100', 'ml']]); // saldo fixture hanya 50
    await harapKode(putusPermintaan(e.k, { uuid: uuidBaru(), oleh: 'kg1', permintaan_uuid: p, item: [{ permintaan_baris: 1, jumlah_kirim: '100' }] }), 'STOK_KURANG');
    expect(await hitungBaris(e, "SELECT count(*) n FROM gb.dokumen WHERE jenis = 'keputusan_permintaan'")).toBe(0);
    const kp = await a.putus(p, ['50'], 'saldo hanya 50');
    // tanpa reservasi: saldo belum berkurang oleh keputusan
    expect(await saldo(e.db, LOT('L-005-A'))).toBe('50.000');
    const k1 = await a.kirimSemua(kp, ['50']);
    expect(await saldo(e.db, LOT('L-005-A'))).toBe('0.000');
    expect(k1.kurang).toEqual([]);
    // sisa 50 tidak otomatis menjadi permintaan oleh GB
    expect(await hitungBaris(e, "SELECT count(*) n FROM gb.dokumen WHERE jenis = 'permintaan' AND pengirim = 'gb'")).toBe(0);
    expect(await hitungBaris(e, "SELECT count(*) n FROM gb.dokumen WHERE jenis = 'permintaan'")).toBe(1);
    // outlet mengajukan ulang sisanya: dokumen permintaan baru dari POS, terpisah dari yang lama
    const ulang = await a.permintaan([['BHN-005', '50', 'ml']]);
    expect(ulang).not.toBe(p);
    expect(await status(e.db, ulang)).toBe('Diajukan');
    expect(await hitungBaris(e, "SELECT count(*) n FROM gb.dokumen WHERE jenis = 'permintaan'")).toBe(2);
    await periksaM1(e.db);
  });
});

// ===================================================================================
describe('G-S7: terima aditif setelah kiriman Terlambat', () => {
  const lg = lingkungan();

  it('G-S7: dua terima telat berjumlah 60% dan 40% dijumlahkan; kiriman akhirnya Diterima, sisa DP 0; tanda telat tersimpan', async () => {
    const e = lg();
    const a = alur(e);
    const k = await a.kirimPenuh('BHN-008', '100', 'g');
    e.setJam('2031-03-26T04:00:00.000Z'); // 25 jam setelah kirim: lewat batas terima 24 jam
    expect(await tandaiTerlambat(e.k)).toContain(k.kiriman);
    expect(await status(e.db, k.kiriman)).toBe('Terlambat');
    const t1 = await intake(e.k, { pengirim: 'pos', badan: a.terima(k.kiriman, [['BHN-008', '60', 'g']], { diterima_pada: '2031-03-26T03:20:00.000Z', label: 'gs7-a' }) });
    expect(t1.tanda).toEqual(['telat']);
    expect(await status(e.db, k.kiriman)).toBe('Ada selisih');
    expect(await a.sisaDp(k.kiriman)).toBe('40.000');
    const t2 = await intake(e.k, { pengirim: 'pos', badan: a.terima(k.kiriman, [['BHN-008', '40', 'g']], { diterima_pada: '2031-03-26T03:40:00.000Z', label: 'gs7-b' }) });
    expect(t2.tanda).toEqual(['telat']);
    expect(await status(e.db, k.kiriman)).toBe('Diterima');
    expect(await a.sisaDp(k.kiriman)).toBe('0.000');
    // tanda telat tersimpan pada dokumen terima, bukan hanya pada respons
    const tersimpan = await e.db.query<{ tanda: string[] }>('SELECT tanda FROM gb.dokumen WHERE uuid = ANY($1::uuid[]) ORDER BY nomor', [`{${t1.uuid},${t2.uuid}}`]);
    expect(tersimpan.rows.map((x) => x.tanda)).toEqual([['telat'], ['telat']]);
    // aditif: Σ mutasi terima = jumlah kiriman, bukan hanya terima terakhir
    const dp = await e.db.query<{ j: string }>(
      "SELECT sum(jumlah)::text j FROM gb.buku_mutasi WHERE dokumen_uuid = ANY($1::uuid[]) AND jenis_mutasi = 'dalam_perjalanan'", [`{${t1.uuid},${t2.uuid}}`]);
    expect(dp.rows[0]!.j).toBe('-100.000');
    await periksaM1(e.db);
  });
});

// ===================================================================================
describe('G-S9: kiriman 40 unit dari tiga lot', () => {
  const lg = lingkungan();

  it('G-S9: lot dekat habis 15, tengah 20, jauh 5; butir kiriman memuat tiga lot berurutan', async () => {
    const e = lg();
    const a = alur(e);
    const k = await a.kirimPenuh('BHN-015', '40', 'pcs');
    const butir = await e.db.query<{ lot_id: string; j: string }>('SELECT lot_id::text, jumlah_dasar::text j FROM gb.kiriman_item WHERE dokumen_uuid = $1 ORDER BY baris', [k.kiriman]);
    expect(butir.rows).toEqual([
      { lot_id: LOT('L-015-A'), j: '15.000' }, { lot_id: LOT('L-015-B'), j: '20.000' }, { lot_id: LOT('L-015-C'), j: '5.000' },
    ]);
    expect(await saldo(e.db, LOT('L-015-A'))).toBe('0.000');
    expect(await saldo(e.db, LOT('L-015-B'))).toBe('0.000');
    expect(await saldo(e.db, LOT('L-015-C'))).toBe('25.000');
    // 40 unit pindah ke dalam_perjalanan, per lot
    const dp = await e.db.query<{ lot_id: string; jumlah: string }>("SELECT lot_id::text, jumlah::text FROM gb.saldo_lot WHERE lokasi_id = 'DP' ORDER BY lot_id");
    expect(Object.fromEntries(dp.rows.map((x) => [x.lot_id, x.jumlah]))).toEqual({
      [LOT('L-015-A')]: '15.000', [LOT('L-015-B')]: '20.000', [LOT('L-015-C')]: '5.000',
    });
    await periksaM1(e.db);
  });
});

// ===================================================================================
describe('G-S12: opname tanggal 25', () => {
  const lg = lingkungan();

  it('G-S12: selisih pada 2 bahan di bawah batas disetujui kepala gudang → penyesuaian opname hanya pada 2 lot itu, kunci stok aktif', async () => {
    const e = lg();
    const sebelum = (await e.db.query<{ lot_id: string; bahan_id: string; jumlah: string }>(
      "SELECT lot_id::text, bahan_id, jumlah::text FROM gb.saldo_lot WHERE lokasi_id = 'GB-01' AND jumlah > 0 ORDER BY lot_id")).rows;
    expect(sebelum).toHaveLength(20);
    const draf = uuidBaru('opname');
    // pembuka sesi owner (kepala gudang absen) → penyetuju kepala gudang bukan pembuat
    await bukaOpname(e.k, { draf_id: draf, oleh: 'ow1', alasan: 'kepala gudang berhalangan membuka' });
    const fisik = (l: { lot_id: string; jumlah: string }) =>
      l.lot_id === LOT('L-012-A') ? '295' : l.lot_id === LOT('L-009-A') ? '4100' : l.jumlah;
    await hitungOpname(e.k, { draf_id: draf, oleh: 'sg1', item: sebelum.map((l) => ({ lot_id: l.lot_id, fisik: fisik(l) })) });
    const r = await setujuiOpname(e.k, { draf_id: draf, oleh: 'kg1' });
    expect(r.tanggal_kunci).toBe('2031-03-25');
    expect(r.selisih_berubah).toEqual([]);

    // dokumen opname: dibuat sesi pembuka, disetujui kepala gudang, tanpa tanda
    const d = await e.db.query<{ dibuat_oleh: string; disetujui_oleh: string; tanda: string[] }>('SELECT dibuat_oleh, disetujui_oleh, tanda FROM gb.dokumen WHERE uuid = $1', [r.uuid]);
    expect(d.rows).toEqual([{ dibuat_oleh: 'ow1', disetujui_oleh: 'kg1', tanda: [] }]);
    expect(await status(e.db, r.uuid)).toBe('Disetujui');

    // selisih tampil per lot: fisik − sistem; hanya dua lot berselisih
    const item = await e.db.query<{ lot_id: string; sistem: string; fisik: string; adj: string }>(
      'SELECT lot_id::text, saldo_saat_setuju::text sistem, fisik::text, adj::text FROM gb.opname_item WHERE dokumen_uuid = $1 ORDER BY lot_id', [r.uuid]);
    expect(item.rows).toHaveLength(20);
    const beda = item.rows.filter((x) => Number(x.adj) !== 0);
    expect(beda.map((x) => [x.lot_id, x.sistem, x.fisik, x.adj]).sort()).toEqual([
      [LOT('L-009-A'), '4000.000', '4100.000', '100.000'], [LOT('L-012-A'), '300.000', '295.000', '-5.000'],
    ].sort());

    // penyesuaian = mutasi bertanda opname, tepat dua baris
    expect((await mutasi(e.db, r.uuid)).map((m) => [m.jenis_mutasi, m.lokasi_id, m.lot_id, m.jumlah]).sort()).toEqual([
      ['opname_adj', 'GB-01', LOT('L-009-A'), '100.000'], ['opname_adj', 'GB-01', LOT('L-012-A'), '-5.000'],
    ].sort());
    const sesudah = (await e.db.query<{ lot_id: string; jumlah: string }>("SELECT lot_id::text, jumlah::text FROM gb.saldo_lot WHERE lokasi_id = 'GB-01' ORDER BY lot_id")).rows;
    const harap = sebelum.map((l) => ({ lot_id: l.lot_id, jumlah: l.lot_id === LOT('L-012-A') ? '295.000' : l.lot_id === LOT('L-009-A') ? '4100.000' : l.jumlah }));
    expect(sesudah).toEqual(harap);

    // kunci stok aktif: tepat satu kunci GB-01 pada tanggal opname, dan web H-1 ditolak
    expect((await e.db.query("SELECT lokasi_id, tanggal_kunci::text t, opname_uuid::text o FROM gb.kunci_stok")).rows).toEqual([{ lokasi_id: 'GB-01', t: '2031-03-25', o: r.uuid }]);
    await harapKode(simpanPenerimaan(e.k, {
      uuid: uuidBaru('telat'), oleh: 'sg1', vendor_id: 'VND-5', nomor_faktur: 'GS12-1', tanggal_faktur: '2031-03-24', tanggal_bisnis: '2031-03-24',
      item: [{ bahan_id: 'BHN-004', jumlah: '1', satuan_id: 'kg', harga_faktur_rp: '10', zona_id: 'Z-KERING' }], override: null,
    }), 'TANGGAL_TERKUNCI');
    await periksaM1(e.db);
  });
});

// ===================================================================================
describe('G-S13: dokumen bertanggal sebelum kunci', () => {
  const lg = lingkungan();

  it('G-S13: terima_kiriman POS bertanggal sebelum kunci diterima, ditandai telat dan berefek ke periode stok berikut; penerimaan web ditolak, lolos hanya dengan override beralasan berjenis penerimaan', async () => {
    const e = lg();
    const a = alur(e);
    const k = await a.kirimPenuh('BHN-015', '5', 'pcs'); // DP berisi 5 sebelum opname
    // opname H0 (fisik = sistem) → kunci 2031-03-25
    const draf = uuidBaru('opname');
    await bukaOpname(e.k, { draf_id: draf, oleh: 'kg1' });
    const lot = (await e.db.query<{ lot_id: string; jumlah: string }>("SELECT lot_id::text, jumlah::text FROM gb.saldo_lot WHERE lokasi_id = 'GB-01' AND jumlah > 0")).rows;
    await hitungOpname(e.k, { draf_id: draf, oleh: 'sg1', item: lot.map((l) => ({ lot_id: l.lot_id, fisik: l.jumlah })) });
    await setujuiOpname(e.k, { draf_id: draf, oleh: 'ow1' });
    e.setJam('2031-03-26T02:00:00.000Z'); // H+1: periode stok 2031-04 sudah berjalan

    // POS tiruan: terima_kiriman bertanggal H-1 (sebelum kunci)
    const badan = a.terima(k.kiriman, [['BHN-015', '5', 'pcs']], { tanggal: '2031-03-24', label: 'gs13-terima' });
    const hasil = await intake(e.k, { pengirim: 'pos', badan });
    expect(hasil.status).toBe('diterima');
    expect(hasil.tanda).toEqual(['telat']);
    expect(await status(e.db, k.kiriman)).toBe('Diterima'); // tidak ditolak: efek tetap diterapkan
    const mt = await e.db.query<{ jenis_mutasi: string; jumlah: string; periode_stok: string; tanda: string[] }>(
      'SELECT jenis_mutasi, jumlah::text, periode_stok, tanda FROM gb.buku_mutasi WHERE dokumen_uuid = $1', [hasil.uuid]);
    expect(mt.rows.length).toBeGreaterThan(0);
    for (const m of mt.rows) {
      expect(m.jenis_mutasi).toBe('dalam_perjalanan');
      expect(m.periode_stok, 'efek ke periode stok berikut').toBe('2031-04');
      expect(m.tanda).toEqual(['telat']);
    }

    // web: penerimaan bertanggal H-1 ditolak; override KG tanpa alasan/oleh SG ditolak; override KG beralasan lolos
    const masukan = (o?: { oleh: string; alasan: string }) => ({
      uuid: uuidBaru('web'), oleh: 'sg1', vendor_id: 'VND-5', nomor_faktur: 'GS13-1', tanggal_faktur: '2031-03-24', tanggal_bisnis: '2031-03-24',
      item: [{ bahan_id: 'BHN-004', jumlah: '1', satuan_id: 'kg', harga_faktur_rp: '10', zona_id: 'Z-KERING' }], override: o ?? null,
    });
    const dokSebelum = await hitungBaris(e, 'SELECT count(*) n FROM gb.dokumen');
    await harapKode(simpanPenerimaan(e.k, masukan()), 'TANGGAL_TERKUNCI');
    await harapKode(simpanPenerimaan(e.k, masukan({ oleh: 'kg1', alasan: '' })), 'ALASAN_WAJIB');
    await harapKode(simpanPenerimaan(e.k, masukan({ oleh: 'sg1', alasan: 'saya sendiri' })), 'IZIN');
    expect(await hitungBaris(e, 'SELECT count(*) n FROM gb.dokumen')).toBe(dokSebelum); // semua penolakan tanpa dokumen
    const lolos = await simpanPenerimaan(e.k, masukan({ oleh: 'kg1', alasan: 'faktur susulan' }));
    const dk = await e.db.query<{ jenis: string; tanda: string[]; dibuat_oleh: string; override_oleh: string; override_alasan: string }>(
      'SELECT jenis, tanda, dibuat_oleh, override_oleh, override_alasan FROM gb.dokumen WHERE uuid = $1', [lolos.uuid]);
    expect(dk.rows).toHaveLength(1);
    expect(dk.rows[0]).toMatchObject({ jenis: 'penerimaan', dibuat_oleh: 'sg1', override_oleh: 'kg1', override_alasan: 'faktur susulan' });
    expect(dk.rows[0]!.tanda).toContain('override_kunci');
    // bukan dokumen penyesuaian: tidak ada dokumen berjenis penyesuaian sama sekali
    expect(await hitungBaris(e, "SELECT count(*) n FROM gb.dokumen WHERE jenis = 'penyesuaian'")).toBe(0);
    // dokumen bertanggal H0 (hari kunci) tidak terkunci
    await simpanPenerimaan(e.k, { ...masukan(), uuid: uuidBaru('web'), nomor_faktur: 'GS13-2', tanggal_bisnis: '2031-03-25' });
    await periksaM1(e.db);
  });
});

// ===================================================================================
describe('G-S15: perubahan harga standar', () => {
  const lg = lingkungan();

  it('G-S15: kiriman hari ini memakai versi harga yang berlaku saat kirim (v1); versi baru terbit; nilai mutasi lama tidak berubah; sesudah berlaku, kiriman memakai v2', async () => {
    const e = lg();
    const a = alur(e);
    const harga = async (versi: number) => (await e.db.query<{ harga_rp: string; berlaku: string }>(
      'SELECT harga_rp::text, berlaku_sejak::text berlaku FROM gb.harga_standar WHERE bahan_id = $1 AND versi = $2', ['BHN-012', versi])).rows[0]!;
    const v1 = BigInt((await harga(1)).harga_rp);
    const v2 = BigInt((await harga(2)).harga_rp);
    expect(v2).not.toBe(v1); // fixture: BHN-012 v2 berlaku besok (H+1)

    // hari ini (H0 10:00 WIB): v1 berlaku
    const k1 = await a.kirimPenuh('BHN-012', '10', 'pcs');
    const ki = await e.db.query<{ harga_standar_versi: number; nilai_rp: string }>('SELECT harga_standar_versi, nilai_rp::text FROM gb.kiriman_item WHERE dokumen_uuid = $1', [k1.kiriman]);
    expect(ki.rows).toEqual([{ harga_standar_versi: 1, nilai_rp: (10n * v1).toString() }]);
    const nilaiMutasi = async () => (await e.db.query(
      "SELECT dokumen_uuid::text, jenis_mutasi, lot_id::text, jumlah::text, harga_standar_versi, nilai_rp::text FROM gb.buku_mutasi WHERE bahan_id = 'BHN-012' ORDER BY mutasi_id")).rows;
    const lama = await nilaiMutasi();
    expect(lama.length).toBeGreaterThanOrEqual(3); // saldo awal + kirim_keluar + dalam_perjalanan

    // admin menerbitkan versi harga berikutnya (berlaku lusa)
    const baru = uuidBaru('harga');
    const h = await simpanHargaStandar(e.k, { uuid: baru, oleh: 'ap1', bahan_id: 'BHN-012', berlaku_sejak: '2031-03-27T00:00:00+07:00', harga_rp: '9999', alasan: 'naik' });
    expect(h.versi).toBe(3);
    const keluar = await e.db.query<{ jenis: string; payload: { isi?: Record<string, unknown> } & Record<string, unknown> }>('SELECT jenis, payload FROM gb.kotak_keluar WHERE dokumen_uuid = $1', [baru]);
    expect(keluar.rows.map((x) => x.jenis)).toEqual(['harga_standar']);
    expect(JSON.stringify(keluar.rows[0]!.payload)).toContain('9999');
    // nilai stok lama tidak berubah oleh versi baru
    expect(await nilaiMutasi()).toEqual(lama);

    // besok (H+1 10:00 WIB): v2 berlaku; v3 belum; kiriman lama tetap v1
    e.setJam('2031-03-26T03:00:00.000Z');
    const k2 = await a.kirimPenuh('BHN-012', '10', 'pcs');
    const ki2 = await e.db.query<{ harga_standar_versi: number; nilai_rp: string }>('SELECT harga_standar_versi, nilai_rp::text FROM gb.kiriman_item WHERE dokumen_uuid = $1', [k2.kiriman]);
    expect(ki2.rows).toEqual([{ harga_standar_versi: 2, nilai_rp: (10n * v2).toString() }]);
    expect((await e.db.query('SELECT harga_standar_versi, nilai_rp::text FROM gb.kiriman_item WHERE dokumen_uuid = $1', [k1.kiriman])).rows).toEqual(ki.rows);
    // peran lain tidak boleh mengubah harga
    await harapKode(simpanHargaStandar(e.k, { uuid: uuidBaru('harga'), oleh: 'kg1', bahan_id: 'BHN-012', berlaku_sejak: '2031-03-28T00:00:00+07:00', harga_rp: '1' }), 'IZIN');
    await periksaM1(e.db);
  });
});

// ===================================================================================
describe('G-S16: bahan dinonaktifkan', () => {
  const lg = lingkungan();

  it('G-S16: PO baru dengan bahan nonaktif ditolak layar; permintaan POS memuat bahan itu diterima dan ditandai, tidak ditolak', async () => {
    const e = lg();
    const bahan = (await e.db.query<{ uuid: string; nama: string; golongan: 'baku'; satuan_dasar: string; dimensi: 'massa'; berkedaluwarsa: boolean; zona_default: string | null }>(
      "SELECT uuid::text, nama, golongan, satuan_dasar, dimensi, berkedaluwarsa, zona_default FROM gb.bahan WHERE bahan_id = 'BHN-004' AND versi = 1")).rows[0]!;
    const konversi = (await e.db.query<{ satuan_id: string; faktor: string }>('SELECT satuan_id, faktor::text FROM gb.satuan_konversi WHERE dokumen_uuid = $1 ORDER BY baris', [bahan.uuid])).rows;
    // admin menonaktifkan = versi baru aktif=false
    const v = await simpanBahan(e.k, {
      uuid: uuidBaru('bahan'), oleh: 'ap1', bahan_id: 'BHN-004', nama: bahan.nama, golongan: bahan.golongan, satuan_dasar: bahan.satuan_dasar,
      dimensi: bahan.dimensi, berkedaluwarsa: bahan.berkedaluwarsa, zona_default: bahan.zona_default, aktif: false, konversi,
    });
    expect(v.versi).toBe(2);

    // layar GB: PO baru dengan bahan itu ditolak; tidak ada dokumen PO
    const po = uuidBaru('po');
    await harapKode(buatPo(e.k, { uuid: po, oleh: 'ap1', vendor_id: 'VND-1', item: [{ bahan_id: 'BHN-004', jumlah: '1', satuan_id: 'kg', harga_beli_rp: '1000' }] }), 'INDUK_NONAKTIF');
    expect(await hitungBaris(e, 'SELECT count(*) n FROM gb.dokumen WHERE uuid = $1', [po])).toBe(0);
    const audit = await e.db.query<{ hasil: string; kode: string }>('SELECT hasil, kode FROM gb.audit_log WHERE objek = $1', [po]);
    expect(audit.rows).toEqual([{ hasil: 'ditolak', kode: 'INDUK_NONAKTIF' }]);
    // PO dengan bahan aktif lain tetap bisa dibuat
    await buatPo(e.k, { uuid: uuidBaru('po'), oleh: 'ap1', vendor_id: 'VND-1', item: [{ bahan_id: 'BHN-009', jumlah: '1', satuan_id: 'kg', harga_beli_rp: '1000' }] });

    // POS tiruan: permintaan memuat bahan nonaktif → diterima + ditandai
    const dokSebelum = await hitungBaris(e, "SELECT count(*) n FROM gb.dokumen WHERE jenis = 'permintaan'");
    const b = badanPos('permintaan', 1, { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-004', bahan_versi: 1, jumlah: '2', satuan_id: 'kg' }] }, { label: 'gs16' });
    const r = await intake(e.k, { pengirim: 'pos', badan: b });
    expect(r.status).toBe('diterima');
    expect(r.tanda).toEqual(['ditandai_nonaktif']);
    expect(await hitungBaris(e, "SELECT count(*) n FROM gb.dokumen WHERE jenis = 'permintaan'")).toBe(dokSebelum + 1);
    expect(await status(e.db, b.uuid)).toBe('Diajukan');
    expect((await e.db.query('SELECT bahan_id, jumlah_dasar::text j FROM gb.permintaan_item WHERE dokumen_uuid = $1', [b.uuid])).rows).toEqual([{ bahan_id: 'BHN-004', j: '2000.000' }]);
    expect((await e.db.query('SELECT tanda FROM gb.dokumen WHERE uuid = $1', [b.uuid])).rows).toEqual([{ tanda: ['ditandai_nonaktif'] }]);
    expect((await e.db.query("SELECT status FROM gb.kotak_masuk WHERE dokumen_uuid = $1", [b.uuid])).rows).toEqual([{ status: 'diproses' }]);
  });
});

// ===================================================================================
describe('G-S17: usulan data vendor baru', () => {
  const lg = lingkungan();

  it('G-S17: usulan dikirim 3 kali menjadi 1 usulan; setuju → versi vendor baru terbit; tolak → alasan tersimpan, tanpa versi baru', async () => {
    const e = lg();
    const a = alur(e);
    const usul = badanPos('usulan_data', a.berikut(), { outlet_id: 'OUT-P', tipe: 'vendor', usulan: { nama: 'Vendor Baru' }, alasan: 'lebih murah' }, { label: 'gs17-vendor' });
    const lain = badanPos('usulan_data', a.berikut(), { outlet_id: 'OUT-P', tipe: 'bahan', usulan: { nama: 'Bahan Baru' }, alasan: 'dibutuhkan' }, { label: 'gs17-bahan' });
    const hasil = [];
    for (const d of [usul, lain, usul, usul, lain, lain]) hasil.push((await intake(e.k, { pengirim: 'pos', badan: d })).status);
    expect(hasil).toEqual(['diterima', 'diterima', 'duplikat', 'duplikat', 'duplikat', 'duplikat']);
    for (const d of [usul, lain]) {
      expect(await hitungBaris(e, 'SELECT count(*) n FROM gb.usulan_data WHERE uuid = $1', [d.uuid])).toBe(1);
      expect(await hitungBaris(e, 'SELECT count(*) n FROM gb.kotak_masuk WHERE dokumen_uuid = $1', [d.uuid])).toBe(1);
      expect(await status(e.db, d.uuid)).toBe('Baru');
    }

    // setuju → versi vendor baru terbit (tepat satu dokumen vendor baru + satu baris kotak_keluar vendor)
    const vendorAwal = await hitungBaris(e, 'SELECT count(*) n FROM gb.vendor');
    const keluarVendorAwal = await hitungBaris(e, "SELECT count(*) n FROM gb.kotak_keluar WHERE jenis = 'vendor'");
    await putuskanUsulan(e.k, 'setujui', { uuid: usul.uuid, oleh: 'ap1' });
    expect(await status(e.db, usul.uuid)).toBe('Disetujui');
    const dok = uuidBaru('vendor');
    const v = await simpanVendor(e.k, { uuid: dok, oleh: 'ap1', vendor_id: 'VND-8', kode: 'V008', nama: 'Vendor Baru', npwp: null, kirim_ke: 'gudang', termin_default_hari: 7, aktif: true, usulan_uuid: usul.uuid });
    expect(v.versi).toBe(1);
    expect(await hitungBaris(e, 'SELECT count(*) n FROM gb.vendor')).toBe(vendorAwal + 1);
    expect(await hitungBaris(e, "SELECT count(*) n FROM gb.kotak_keluar WHERE jenis = 'vendor'")).toBe(keluarVendorAwal + 1);
    expect((await e.db.query("SELECT jenis FROM gb.kotak_keluar WHERE dokumen_uuid = $1", [dok])).rows).toEqual([{ jenis: 'vendor' }]);

    // tolak: wajib beralasan, alasan tersimpan, tidak ada versi baru bahan/vendor dan tidak ada penerbitan
    const dokumenAwal = await hitungBaris(e, "SELECT count(*) n FROM gb.dokumen WHERE jenis IN ('bahan', 'vendor')");
    const keluarAwal = await hitungBaris(e, 'SELECT count(*) n FROM gb.kotak_keluar');
    await harapKode(putuskanUsulan(e.k, 'tolak', { uuid: lain.uuid, oleh: 'ow1' }), 'ALASAN_WAJIB');
    await putuskanUsulan(e.k, 'tolak', { uuid: lain.uuid, oleh: 'ow1', alasan: 'sudah ada di katalog' });
    expect(await status(e.db, lain.uuid)).toBe('Ditolak');
    const alasan = await e.db.query<{ alasan: string }>("SELECT alasan FROM gb.riwayat_status WHERE dokumen_uuid = $1 AND status = 'Ditolak'", [lain.uuid]);
    expect(alasan.rows).toEqual([{ alasan: 'sudah ada di katalog' }]);
    expect(await hitungBaris(e, "SELECT count(*) n FROM gb.dokumen WHERE jenis IN ('bahan', 'vendor')")).toBe(dokumenAwal);
    expect(await hitungBaris(e, 'SELECT count(*) n FROM gb.kotak_keluar')).toBe(keluarAwal);
    // usulan yang sudah ditolak tidak bisa disetujui lagi
    await harapKode(putuskanUsulan(e.k, 'setujui', { uuid: lain.uuid, oleh: 'ap1' }), 'STATUS_TIDAK_SAH');
  });
});

// ===================================================================================
describe('G-S19 (6a): aksi di luar peran', () => {
  const lg = lingkungan();

  it('G-S19: staf gudang dan admin memutuskan permintaan → ditolak, diaudit atas nama pelaku, tanpa perubahan data', async () => {
    const e = lg();
    const a = alur(e);
    const p = await a.permintaan([['BHN-005', '10', 'ml']]);
    const dokSebelum = await hitungBaris(e, 'SELECT count(*) n FROM gb.dokumen');
    const keluarSebelum = await hitungBaris(e, 'SELECT count(*) n FROM gb.kotak_keluar');
    const saldoSebelum = await fotoSaldo(e);
    const statusSebelum = await hitungBaris(e, 'SELECT count(*) n FROM gb.riwayat_status');
    const percobaan: Array<[string, string]> = [['sg1', uuidBaru('kp')], ['ap1', uuidBaru('kp')]];
    for (const [oleh, uuid] of percobaan) {
      await harapKode(putusPermintaan(e.k, { uuid, oleh, permintaan_uuid: p, item: [{ permintaan_baris: 1, jumlah_kirim: '10' }] }), 'IZIN');
    }
    // tidak ada perubahan data
    expect(await hitungBaris(e, 'SELECT count(*) n FROM gb.dokumen')).toBe(dokSebelum);
    expect(await hitungBaris(e, 'SELECT count(*) n FROM gb.kotak_keluar')).toBe(keluarSebelum);
    expect(await hitungBaris(e, 'SELECT count(*) n FROM gb.riwayat_status')).toBe(statusSebelum);
    expect(await fotoSaldo(e)).toEqual(saldoSebelum);
    expect(await status(e.db, p)).toBe('Diajukan');
    // audit mencatat tiap percobaan: pelaku, aksi, ditolak/IZIN
    const audit = await e.db.query<{ pengguna_id: string; aksi: string; objek: string; hasil: string; kode: string }>(
      "SELECT pengguna_id, aksi, objek, hasil, kode FROM gb.audit_log WHERE aksi = 'permintaan.putus' ORDER BY id");
    expect(audit.rows).toEqual(percobaan.map(([oleh, uuid]) => ({ pengguna_id: oleh, aksi: 'permintaan.putus', objek: uuid, hasil: 'ditolak', kode: 'IZIN' })));
    // kontrol positif: kepala gudang yang sama boleh
    await a.putus(p, ['10']);
    expect(await status(e.db, p)).toBe('Diputuskan');
  });
});

// ===================================================================================
describe('G-S32: terima telat setelah verifikasi', () => {
  const lg = lingkungan();

  it('G-S32: terima telat seluruhnya kelebihan: tanpa mutasi, saldo tidak bergerak, masuk antrean kepala gudang; kiriman tetap Terverifikasi dengan sisa DP 0', async () => {
    const e = lg();
    const a = alur(e);
    const k = await a.kirimPenuh('BHN-011', '100', 'g');
    e.setJam('2031-03-26T04:00:00.000Z');
    await tandaiTerlambat(e.k);
    expect(await status(e.db, k.kiriman)).toBe('Terlambat');
    expect(await a.sisaDp(k.kiriman)).toBe('100.000');
    const lot = (await e.db.query<{ bahan_id: string; lot_id: string }>('SELECT bahan_id, lot_id::text FROM gb.kiriman_item WHERE dokumen_uuid = $1', [k.kiriman])).rows;
    await verifikasiSelisih(e.k, {
      uuid: uuidBaru('vs'), oleh: 'kg1', kiriman_uuid: k.kiriman,
      item: lot.map((l) => ({ bahan_id: l.bahan_id, lot_id: l.lot_id, hasil: 'diterima' as const, alasan: 'outlet konfirmasi lisan' })),
    });
    expect(await status(e.db, k.kiriman)).toBe('Terverifikasi');
    expect(await a.sisaDp(k.kiriman)).toBe('0.000');
    const saldoSebelum = await fotoSaldo(e);

    const t = await intake(e.k, { pengirim: 'pos', badan: a.terima(k.kiriman, [['BHN-011', '100', 'g']], { diterima_pada: '2031-03-26T03:30:00.000Z', label: 'gs32-telat' }) });
    expect(t.tanda).toEqual(['kelebihan', 'telat']);
    const butir = await e.db.query<{ diterima: string; diterapkan: string; lebih: string }>(
      'SELECT jumlah_diterima::text diterima, jumlah_diterapkan::text diterapkan, jumlah_kelebihan::text lebih FROM gb.terima_kiriman_item WHERE dokumen_uuid = $1', [t.uuid]);
    expect(butir.rows).toEqual([{ diterima: '100.000', diterapkan: '0.000', lebih: '100.000' }]);
    expect(await mutasi(e.db, t.uuid)).toEqual([]); // kelebihan tanpa mutasi
    expect(await fotoSaldo(e)).toEqual(saldoSebelum);
    expect(await status(e.db, k.kiriman)).toBe('Terverifikasi');
    expect(await a.sisaDp(k.kiriman)).toBe('0.000');
    // antrean kepala gudang memuat dokumen terima telat itu
    const antre = await e.db.query<{ sebab: string }>("SELECT isi ->> 'sebab' sebab FROM gb.pekerjaan WHERE jenis = 'antrean_kg' AND isi ->> 'dokumen_uuid' = $1", [t.uuid]);
    expect(antre.rows).toEqual([{ sebab: 'kelebihan' }]);
    await periksaM1(e.db);
  });
});

