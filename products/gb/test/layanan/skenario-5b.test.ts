/**
 * Pelengkap skenario 5b (GB.md 8(c)): ekspektasi diturunkan dari kolom "hasil yang
 * diharapkan" tabel skenario, bukan dari kode. Melengkapi stok.test.ts pada klausa
 * yang tadinya tidak diperiksa: harga standar efektif dan satu lot per butir (G-S1),
 * hasil breakdown sebagai lot baru dan FEFO bahan asal (G-S11).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { simpanBreakdown } from '../../src/layanan/gudang.ts';
import { buatPo, simpanBerkas, simpanPenerimaan, ubahStatusPo } from '../../src/layanan/pengadaan.ts';
import { LOT, mutasi, periksaM1, saldo, saldoBahan, siapkan, status, uuidBaru, type Lingkungan } from './bantu.ts';

let e: Lingkungan;
beforeAll(async () => {
  e = await siapkan();
});
afterAll(() => e.tutup());

describe('G-S1: PO 3 butir → penerimaan penuh', () => {
  it('G-S1: tiap butir menjadi tepat satu lot dengan kedaluwarsa dari faktur, bernilai jumlah × harga standar efektif saat terima', async () => {
    const po = uuidBaru('po');
    await buatPo(e.k, {
      uuid: po, oleh: 'ap1', vendor_id: 'VND-1',
      item: [
        { bahan_id: 'BHN-001', jumlah: '2', satuan_id: 'karung', harga_beli_rp: '3000000' },
        { bahan_id: 'BHN-003', jumlah: '1', satuan_id: 'karung', harga_beli_rp: '2000000' },
        { bahan_id: 'BHN-004', jumlah: '5', satuan_id: 'kg', harga_beli_rp: '500000' },
      ],
    });
    await ubahStatusPo(e.k, 'setujui', { uuid: po, oleh: 'ow1' });
    const foto = uuidBaru('berkas');
    await simpanBerkas(e.k, { oleh: 'sg1', berkas_id: foto, sha256: 'd'.repeat(64), kunci_bucket: `foto/${foto}.jpg`, tertunda: true });
    const sebelum = await e.db.query<{ n: string }>('SELECT count(*)::text n FROM gb.lot');
    const t = uuidBaru('terima');
    const r = await simpanPenerimaan(e.k, {
      uuid: t, oleh: 'sg1', po_uuid: po, vendor_id: 'VND-1', nomor_faktur: 'GS1-INV', tanggal_faktur: '2031-03-25', jatuh_tempo: '2031-04-24',
      berkas_surat_jalan: foto,
      item: [
        { po_baris: 1, bahan_id: 'BHN-001', jumlah: '2', satuan_id: 'karung', kedaluwarsa: '2031-09-25', harga_faktur_rp: '3000000' },
        { po_baris: 2, bahan_id: 'BHN-003', jumlah: '1', satuan_id: 'karung', harga_faktur_rp: '2000000' },
        { po_baris: 3, bahan_id: 'BHN-004', jumlah: '5', satuan_id: 'kg', harga_faktur_rp: '500000' },
      ],
    });
    expect(r.status_po).toBe('Selesai');
    expect(await status(e.db, po)).toBe('Selesai');

    // satu lot per butir: tiga lot baru, bahan berbeda, semuanya terhubung ke dokumen penerimaan
    const lotBaru = await e.db.query<{ n: string }>('SELECT count(*)::text n FROM gb.lot');
    expect(Number(lotBaru.rows[0]!.n) - Number(sebelum.rows[0]!.n)).toBe(3);
    const butir = await e.db.query<{ bahan_id: string; lot_id: string; kedaluwarsa: string | null }>(
      `SELECT pi.bahan_id, pi.lot_id::text, l.kedaluwarsa::text FROM gb.penerimaan_item pi JOIN gb.lot l ON l.lot_id = pi.lot_id
       WHERE pi.dokumen_uuid = $1 ORDER BY pi.baris`, [t]);
    expect(butir.rows.map((x) => x.bahan_id)).toEqual(['BHN-001', 'BHN-003', 'BHN-004']);
    expect(new Set(butir.rows.map((x) => x.lot_id)).size).toBe(3);
    expect(butir.rows.map((x) => x.kedaluwarsa)).toEqual(['2031-09-25', null, null]);

    // stok naik sebesar penerimaan (satuan dasar: 1 karung BHN-001 = 25.000 g)
    expect(await saldo(e.db, r.lot[0]!)).toBe('50000.000');
    expect(await saldo(e.db, r.lot[1]!)).toBe('25000.000');
    expect(await saldo(e.db, r.lot[2]!)).toBe('5000.000');

    // harga standar efektif = versi berlaku terbaru pada H0 10:00 WIB menurut tabel harga, nilai = jumlah dasar × harga
    const m = (await mutasi(e.db, t)).filter((x) => x.jenis_mutasi === 'penerimaan');
    expect(m).toHaveLength(3);
    for (const x of m) {
      const bahan = (await e.db.query<{ bahan_id: string }>('SELECT bahan_id FROM gb.lot WHERE lot_id = $1', [x.lot_id])).rows[0]!.bahan_id;
      const efektif = (await e.db.query<{ versi: number; harga_rp: string }>(
        'SELECT versi, harga_rp::text FROM gb.harga_standar WHERE bahan_id = $1 AND berlaku_sejak <= $2 ORDER BY berlaku_sejak DESC LIMIT 1',
        [bahan, '2031-03-25T03:00:00.000Z'])).rows[0]!;
      const baris = (await e.db.query<{ harga_standar_versi: number; nilai_rp: string }>(
        'SELECT harga_standar_versi, nilai_rp::text FROM gb.buku_mutasi WHERE dokumen_uuid = $1 AND lot_id = $2', [t, x.lot_id])).rows[0]!;
      expect(baris.harga_standar_versi, bahan).toBe(efektif.versi);
      expect(BigInt(baris.nilai_rp), bahan).toBe(BigInt(x.jumlah.split('.')[0]!) * BigInt(efektif.harga_rp));
    }
    await periksaM1(e.db);
  });
});

describe('G-S11: breakdown ayam utuh', () => {
  it('G-S11: hasil aktual masuk sebagai lot baru (bukan lot yang sudah ada), saldo hasil = jumlah aktual; susut = asal − Σ hasil', async () => {
    const lotSebelum = new Set((await e.db.query<{ l: string }>('SELECT lot_id::text l FROM gb.lot')).rows.map((x) => x.l));
    const u = uuidBaru('bd');
    const r = await simpanBreakdown(e.k, {
      uuid: u, oleh: 'sg1', bahan_asal_id: 'BHN-010', jumlah_asal: '10000',
      hasil: [{ bahan_hasil_id: 'BHN-041', jumlah_aktual: '4000' }, { bahan_hasil_id: 'BHN-042', jumlah_aktual: '3000' }, { bahan_hasil_id: 'BHN-043', jumlah_aktual: '2200' }],
    });
    expect(r.susut).toBe('800.000');
    const masuk = (await mutasi(e.db, u)).filter((x) => x.jenis_mutasi === 'breakdown_masuk');
    expect(masuk).toHaveLength(3);
    for (const x of masuk) expect(lotSebelum.has(x.lot_id), `lot ${x.lot_id} seharusnya baru`).toBe(false);
    const hasil = await e.db.query<{ bahan_id: string; saldo: string }>(
      `SELECT l.bahan_id, s.jumlah::text saldo FROM gb.saldo_lot s JOIN gb.lot l ON l.lot_id = s.lot_id
       WHERE s.lokasi_id = 'GB-01' AND s.lot_id = ANY($1::uuid[]) ORDER BY l.bahan_id`, [`{${masuk.map((x) => x.lot_id).join(',')}}`]);
    expect(hasil.rows).toEqual([
      { bahan_id: 'BHN-041', saldo: '4000.000' }, { bahan_id: 'BHN-042', saldo: '3000.000' }, { bahan_id: 'BHN-043', saldo: '2200.000' },
    ]);
    // ayam utuh −10 kg dari lot fixture (satu-satunya lot BHN-010)
    expect(await saldo(e.db, LOT('L-010-A'))).toBe('0.000');
    await periksaM1(e.db);
  });
});

describe('G-S11: FEFO bahan asal breakdown', () => {
  let f: Lingkungan;
  beforeAll(async () => {
    f = await siapkan();
  });
  afterAll(() => f.tutup());

  it('G-S11: bila ayam utuh punya dua lot, lot yang lebih dekat kedaluwarsa habis lebih dulu', async () => {
    // lot fixture L-010-A kedaluwarsa H0+7; lot kedua 10 kg dengan kedaluwarsa H0+60 → lot fixture yang dipakai
    const po = uuidBaru('po');
    await buatPo(f.k, { uuid: po, oleh: 'ow1', vendor_id: 'VND-1', item: [{ bahan_id: 'BHN-010', jumlah: '10', satuan_id: 'kg', harga_beli_rp: '1000' }] });
    const r = await simpanPenerimaan(f.k, {
      uuid: uuidBaru('terima'), oleh: 'sg1', po_uuid: po, vendor_id: 'VND-1', nomor_faktur: 'GS11-INV', tanggal_faktur: '2031-03-25',
      item: [{ po_baris: 1, bahan_id: 'BHN-010', jumlah: '10', satuan_id: 'kg', kedaluwarsa: '2031-05-24', harga_faktur_rp: '1000' }],
    });
    const lotJauh = r.lot[0]!;
    expect(await saldoBahan(f.db, 'BHN-010')).toBe('20000.000');
    await simpanBreakdown(f.k, {
      uuid: uuidBaru('bd'), oleh: 'sg1', bahan_asal_id: 'BHN-010', jumlah_asal: '10000',
      hasil: [{ bahan_hasil_id: 'BHN-041', jumlah_aktual: '9000' }],
    });
    expect(await saldo(f.db, LOT('L-010-A'))).toBe('0.000');
    expect(await saldo(f.db, lotJauh)).toBe('10000.000');
    await periksaM1(f.db);
  });
});
