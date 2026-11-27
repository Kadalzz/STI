/**
 * Stok inti 5b (GB-RINCI 3.1-3.2, 3.8-3.11, 4.5; tugas 6, 10-14a, 22) dan skenario
 * G-S1, G-S2, G-S11, G-S12, G-S13 (bagian web), G-S14, G-S19 (5b), G-S24, G-S26, G-S27, G-S28.
 * Semua layanan berjalan sebagai `gb_app`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashObjek } from '../../src/layanan/dasar.ts';
import { ambilFefo, ajukanSaldoAwal, balikStok, bukaOpname, catatPenyesuaian, catatWaste, hitungOpname, putuskanPersetujuan, setujuiOpname, setujuiSaldoAwal, simpanBreakdown, simpanKeluarManual, tolakOpname } from '../../src/layanan/gudang.ts';
import { balikPenerimaan, buatPo, koreksiPenerimaan, simpanBerkas, simpanPenerimaan, ubahStatusPo } from '../../src/layanan/pengadaan.ts';
import { simpanHargaStandar } from '../../src/layanan/induk.ts';
import { intake } from '../../src/layanan/intake.ts';
import { LOT, badanPos, harapKode, mutasi, periksaM1, saldo, saldoBahan, siapkan, status, uuidBaru, type Lingkungan } from './bantu.ts';

let e: Lingkungan;
beforeAll(async () => {
  e = await siapkan();
});
afterAll(() => e.tutup());

async function audit(objek: string) {
  return (await e.db.query<{ hasil: string; kode: string | null; pengguna_id: string | null }>('SELECT hasil, kode, pengguna_id FROM gb.audit_log WHERE objek = $1 ORDER BY id', [objek])).rows;
}

async function foto(): Promise<string> {
  const id = uuidBaru('berkas');
  await simpanBerkas(e.k, { oleh: 'sg1', berkas_id: id, sha256: 'b'.repeat(64), kunci_bucket: `foto/${id}.jpg`, tertunda: true });
  return id;
}

/** PO (OW, setuju otomatis/di bawah batas) + penerimaan SG; kembalikan lot. */
async function terimaBarang(bahan: string, satuan: string, jumlah: string, o: { kedaluwarsa?: string | null; harga?: string } = {}) {
  const po = uuidBaru('po');
  await buatPo(e.k, { uuid: po, oleh: 'ow1', vendor_id: 'VND-1', item: [{ bahan_id: bahan, jumlah, satuan_id: satuan, harga_beli_rp: o.harga ?? '1000' }] });
  const p = uuidBaru('terima');
  const r = await simpanPenerimaan(e.k, {
    uuid: p, oleh: 'sg1', po_uuid: po, vendor_id: 'VND-1', nomor_faktur: `F-${p.slice(0, 6)}`, tanggal_faktur: '2031-03-25',
    item: [{ po_baris: 1, bahan_id: bahan, jumlah, satuan_id: satuan, kedaluwarsa: o.kedaluwarsa === undefined ? '2031-09-01' : o.kedaluwarsa, harga_faktur_rp: o.harga ?? '1000' }],
  });
  return { po, penerimaan: p, lot: r.lot[0]! };
}

describe('G-S1 / G-S19 (5b) / G-S28: PO → setujui OW → penerimaan penuh', () => {
  it('PO 3 butir di atas batas: Diajukan; KG setujui → IZIN; OW setujui; SG terima penuh → 3 lot, PO Selesai, terbit memuat faktur', async () => {
    const po = uuidBaru('po');
    const isi = {
      uuid: po, oleh: 'ap1', vendor_id: 'VND-1',
      item: [
        { bahan_id: 'BHN-001', jumlah: '2', satuan_id: 'karung', harga_beli_rp: '3000000' },
        { bahan_id: 'BHN-003', jumlah: '1', satuan_id: 'karung', harga_beli_rp: '2000000' },
        { bahan_id: 'BHN-004', jumlah: '5', satuan_id: 'kg', harga_beli_rp: '500000' },
      ],
    };
    const h = await buatPo(e.k, isi);
    expect(h.status).toBe('Diajukan');
    // idempotensi web 3(c): uuid sama isi sama = respons pertama; isi beda = KONFLIK_ISI
    expect(await buatPo(e.k, isi)).toEqual(h);
    await harapKode(buatPo(e.k, { ...isi, item: isi.item.slice(0, 1) }), 'KONFLIK_ISI');
    // G-S19 5b: KG menyetujui PO, SG mengubah harga → ditolak, diaudit, tanpa perubahan
    await harapKode(ubahStatusPo(e.k, 'setujui', { uuid: po, oleh: 'kg1' }), 'IZIN');
    const hargaUuid = uuidBaru('harga');
    await harapKode(simpanHargaStandar(e.k, { uuid: hargaUuid, oleh: 'sg1', bahan_id: 'BHN-001', berlaku_sejak: '2031-03-26T00:00:00Z', harga_rp: '1' }), 'IZIN');
    expect(await status(e.db, po)).toBe('Diajukan');
    expect((await e.db.query('SELECT 1 FROM gb.dokumen WHERE uuid = $1', [hargaUuid])).rows).toEqual([]);
    expect((await audit(po)).map((a) => [a.hasil, a.kode])).toEqual([['diizinkan', null], ['ditolak', 'KONFLIK_ISI'], ['ditolak', 'IZIN']]);
    expect((await audit(hargaUuid))).toEqual([{ hasil: 'ditolak', kode: 'IZIN', pengguna_id: 'sg1' }]);
    await ubahStatusPo(e.k, 'setujui', { uuid: po, oleh: 'ow1' });
    await harapKode(simpanPenerimaan(e.k, {
      uuid: uuidBaru(), oleh: 'sg1', po_uuid: po, vendor_id: 'VND-1', nomor_faktur: 'INV-1', tanggal_faktur: '2031-03-25',
      item: [{ po_baris: 1, bahan_id: 'BHN-001', jumlah: '2', satuan_id: 'karung', harga_faktur_rp: '3000000' }],
    }), 'BENTUK_RUSAK'); // kedaluwarsa wajib untuk bahan berkedaluwarsa
    const t = uuidBaru('terima');
    const r = await simpanPenerimaan(e.k, {
      uuid: t, oleh: 'sg1', po_uuid: po, vendor_id: 'VND-1', nomor_faktur: 'INV-1', tanggal_faktur: '2031-03-25', jatuh_tempo: '2031-04-24',
      berkas_surat_jalan: await foto(),
      item: [
        { po_baris: 1, bahan_id: 'BHN-001', jumlah: '2', satuan_id: 'karung', kedaluwarsa: '2031-09-25', harga_faktur_rp: '3000000' },
        { po_baris: 2, bahan_id: 'BHN-003', jumlah: '1', satuan_id: 'karung', harga_faktur_rp: '2000000' },
        { po_baris: 3, bahan_id: 'BHN-004', jumlah: '5', satuan_id: 'kg', harga_faktur_rp: '500000' },
      ],
    });
    expect(r.status_po).toBe('Selesai');
    expect(r.lot).toHaveLength(3);
    expect(await saldo(e.db, r.lot[0]!)).toBe('50000.000');
    expect(await saldo(e.db, r.lot[1]!)).toBe('25000.000');
    expect(await saldo(e.db, r.lot[2]!)).toBe('5000.000');
    // harga standar efektif pada dibuat_pada (H0 → v2)
    const hv = await e.db.query<{ v: number }>('SELECT DISTINCT harga_standar_versi AS v FROM gb.buku_mutasi WHERE dokumen_uuid = $1', [t]);
    expect(hv.rows).toEqual([{ v: 2 }]);
    const terbit = await e.pemilik((db) => db.query('SELECT nomor_faktur, jatuh_tempo::text FROM gb.terbit_penerimaan WHERE uuid = $1', [t]));
    expect(terbit.rows).toEqual([{ nomor_faktur: 'INV-1', jatuh_tempo: '2031-04-24' }]);
    // faktur ganda = peringatan, bukan penolakan; MELEBIHI_SISA bila PO selesai
    await harapKode(simpanPenerimaan(e.k, {
      uuid: uuidBaru(), oleh: 'sg1', po_uuid: po, vendor_id: 'VND-1', nomor_faktur: 'INV-1', tanggal_faktur: '2031-03-25',
      item: [{ po_baris: 3, bahan_id: 'BHN-004', jumlah: '1', satuan_id: 'kg', harga_faktur_rp: '1' }],
    }), 'STATUS_TIDAK_SAH');
    await periksaM1(e.db);
  });

  it('G-S2: penerimaan sebagian 60% → Diterima sebagian → tutup manual → Selesai', async () => {
    const po = uuidBaru('po');
    await buatPo(e.k, { uuid: po, oleh: 'kg1', vendor_id: 'VND-1', item: [{ bahan_id: 'BHN-004', jumlah: '100', satuan_id: 'kg', harga_beli_rp: '100000' }] });
    expect(await status(e.db, po)).toBe('Disetujui'); // di bawah batas: SYS
    await ubahStatusPo(e.k, 'kirim', { uuid: po, oleh: 'ap1' });
    const sebelum = await saldoBahan(e.db, 'BHN-004');
    await harapKode(simpanPenerimaan(e.k, {
      uuid: uuidBaru(), oleh: 'sg1', po_uuid: po, vendor_id: 'VND-1', nomor_faktur: 'INV-2', tanggal_faktur: '2031-03-25',
      item: [{ po_baris: 1, bahan_id: 'BHN-004', jumlah: '101', satuan_id: 'kg', harga_faktur_rp: '1' }],
    }), 'MELEBIHI_SISA');
    const r = await simpanPenerimaan(e.k, {
      uuid: uuidBaru(), oleh: 'sg1', po_uuid: po, vendor_id: 'VND-1', nomor_faktur: 'INV-2', tanggal_faktur: '2031-03-25',
      item: [{ po_baris: 1, bahan_id: 'BHN-004', jumlah: '60', satuan_id: 'kg', harga_faktur_rp: '60000' }],
    });
    expect(r.status_po).toBe('Diterima sebagian');
    expect(r.peringatan).toContain('FOTO_TERTUNDA');
    await harapKode(ubahStatusPo(e.k, 'tutup', { uuid: po, oleh: 'kg1' }), 'ALASAN_WAJIB');
    await ubahStatusPo(e.k, 'tutup', { uuid: po, oleh: 'kg1', alasan: 'sisa tidak datang' });
    expect(await status(e.db, po)).toBe('Selesai');
    expect(await saldoBahan(e.db, 'BHN-004')).toBe((Number(sebelum) + 60000).toFixed(3));
  });

  it('G-S28 + 4.8 (berurutan): PO ditolak OW; batal vs penerimaan — yang kedua STATUS_TIDAK_SAH', async () => {
    const ditolak = uuidBaru('po');
    await buatPo(e.k, { uuid: ditolak, oleh: 'ap1', vendor_id: 'VND-2', item: [{ bahan_id: 'BHN-010', jumlah: '100', satuan_id: 'kg', harga_beli_rp: '9000000' }] });
    await harapKode(ubahStatusPo(e.k, 'tolak', { uuid: ditolak, oleh: 'ow1' }), 'ALASAN_WAJIB');
    await ubahStatusPo(e.k, 'tolak', { uuid: ditolak, oleh: 'ow1', alasan: 'terlalu mahal' });
    expect(await status(e.db, ditolak)).toBe('Ditolak');
    // batal dulu → penerimaan kalah
    const a = uuidBaru('po');
    await buatPo(e.k, { uuid: a, oleh: 'ap1', vendor_id: 'VND-1', item: [{ bahan_id: 'BHN-004', jumlah: '1', satuan_id: 'kg', harga_beli_rp: '1000' }] });
    await ubahStatusPo(e.k, 'batal', { uuid: a, oleh: 'ap1' });
    await harapKode(simpanPenerimaan(e.k, {
      uuid: uuidBaru(), oleh: 'sg1', po_uuid: a, vendor_id: 'VND-1', nomor_faktur: 'X', tanggal_faktur: '2031-03-25',
      item: [{ po_baris: 1, bahan_id: 'BHN-004', jumlah: '1', satuan_id: 'kg', harga_faktur_rp: '1' }],
    }), 'STATUS_TIDAK_SAH');
    // penerimaan dulu → batal kalah
    const b = await terimaBarang('BHN-004', 'kg', '1');
    await harapKode(ubahStatusPo(e.k, 'batal', { uuid: b.po, oleh: 'ow1' }), 'STATUS_TIDAK_SAH');
  });

  it('koreksi faktur: satu tx, lot dipakai ulang, saldo bersih tetap; pembalik penerimaan yang lotnya terpakai → STOK_KURANG + antrean', async () => {
    const b = await terimaBarang('BHN-004', 'kg', '10');
    await harapKode(koreksiPenerimaan(e.k, { asal: b.penerimaan, oleh: 'sg1', baru: {} as never }), 'IZIN');
    const baru = uuidBaru('koreksi');
    const po = b.po;
    const r = await koreksiPenerimaan(e.k, {
      asal: b.penerimaan, oleh: 'kg1',
      baru: { uuid: baru, po_uuid: po, vendor_id: 'VND-1', nomor_faktur: 'F-BENAR', tanggal_faktur: '2031-03-25', item: [{ po_baris: 1, bahan_id: 'BHN-004', jumlah: '10', satuan_id: 'kg', harga_faktur_rp: '999' }] },
    });
    expect(await saldo(e.db, b.lot)).toBe('10000.000');
    expect(await status(e.db, b.penerimaan)).toBe('Dikoreksi');
    expect((await e.db.query<{ l: string }>('SELECT lot_id::text l FROM gb.penerimaan_item WHERE dokumen_uuid = $1', [r.baru])).rows[0]!.l).toBe(b.lot);
    // lot terpakai → pembalik minus ditolak, antrean KG
    const c = await terimaBarang('BHN-020', 'kg', '1');
    await catatWaste(e.k, { uuid: uuidBaru(), oleh: 'sg1', alasan: 'busuk', berkas_foto: await foto(), item: [{ bahan_id: 'BHN-020', jumlah: '500', lot_id: c.lot }] });
    const g = await harapKode(balikPenerimaan(e.k, { uuid: c.penerimaan, oleh: 'ow1' }), 'STOK_KURANG');
    expect(g.detail).toMatchObject({ lot: [{ lot_id: c.lot, tersedia: '500.000', diminta: '1000.000' }] });
    const antre = await e.db.query("SELECT isi ->> 'sebab' s FROM gb.pekerjaan WHERE jenis = 'antrean_kg' AND isi ->> 'dokumen_uuid' = $1", [c.penerimaan]);
    expect(antre.rows).toEqual([{ s: 'pembalik_stok_kurang' }]);
    // dua pembalik dokumen sama (berurutan): kedua SUDAH_DIBALIK
    const d = await terimaBarang('BHN-020', 'kg', '1');
    await balikPenerimaan(e.k, { uuid: d.penerimaan, oleh: 'ow1' });
    await harapKode(balikPenerimaan(e.k, { uuid: d.penerimaan, oleh: 'ow1' }), 'SUDAH_DIBALIK');
    expect(await saldo(e.db, d.lot)).toBe('0.000');
    await periksaM1(e.db);
  });
});

describe('FEFO, keluar_manual (G-S24), breakdown (G-S11)', () => {
  it('G-S24: keluar_manual 20 BHN-015 → lot A habis 15, B 5 (FEFO); melebihi saldo ditolak; bendera mati → IZIN', async () => {
    const u = uuidBaru('km');
    const r = await simpanKeluarManual(e.k, { uuid: u, oleh: 'sg1', outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-015', jumlah: '20' }] });
    expect(r.lot).toEqual([{ lot_id: LOT('L-015-A'), jumlah: '15.000' }, { lot_id: LOT('L-015-B'), jumlah: '5.000' }]);
    expect((await mutasi(e.db, u)).map((m) => [m.jenis_mutasi, m.lot_id, m.jumlah]).sort()).toEqual(
      [['kirim_keluar', LOT('L-015-A'), '-15.000'], ['kirim_keluar', LOT('L-015-B'), '-5.000']].sort());
    expect((await e.db.query('SELECT 1 FROM gb.kotak_keluar WHERE dokumen_uuid = $1', [u])).rows).toEqual([]); // tidak terbit
    await harapKode(simpanKeluarManual(e.k, { uuid: uuidBaru(), oleh: 'sg1', outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-015', jumlah: '1000' }] }), 'STOK_KURANG');
    await harapKode(simpanKeluarManual({ ...e.k, bendera: { keluarManual: false } }, { uuid: uuidBaru(), oleh: 'sg1', outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-015', jumlah: '1' }] }), 'IZIN');
    // pembalik: KG ≠ pembuat
    await harapKode(balikStok(e.k, 'keluar_manual', { uuid: u, oleh: 'sg1' }), 'IZIN');
    await balikStok(e.k, 'keluar_manual', { uuid: u, oleh: 'kg1' });
    expect(await saldo(e.db, LOT('L-015-A'))).toBe('15.000');
  });

  it('lot kedaluwarsa tidak pernah keluar lewat mode kirim; mode waste mendahulukan lot lewat', async () => {
    await e.db.transaksi(async (tx) => {
      expect(await ambilFefo(tx, e.k, 'BHN-017', '1', 'kirim', false)).toEqual([]);
      const w = await ambilFefo(tx, e.k, 'BHN-017', '1', 'waste');
      expect(w.map((x) => x.lot_id)).toEqual([LOT('L-017-A')]);
    });
    await harapKode(simpanKeluarManual(e.k, { uuid: uuidBaru(), oleh: 'sg1', outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-019', jumlah: '1' }] }), 'STOK_KURANG');
  });

  it('G-S11: breakdown 10 kg ayam utuh → 3 hasil 9,2 kg; susut 0,8 kg; dimensi sama; M6', async () => {
    const u = uuidBaru('bd');
    await harapKode(simpanBreakdown(e.k, { uuid: uuidBaru(), oleh: 'sg1', bahan_asal_id: 'BHN-010', jumlah_asal: '10000', hasil: [{ bahan_hasil_id: 'BHN-012', jumlah_aktual: '1' }] }), 'BENTUK_RUSAK');
    await harapKode(simpanBreakdown(e.k, { uuid: uuidBaru(), oleh: 'sg1', bahan_asal_id: 'BHN-010', jumlah_asal: '100', hasil: [{ bahan_hasil_id: 'BHN-041', jumlah_aktual: '101' }] }), 'BENTUK_RUSAK');
    const r = await simpanBreakdown(e.k, {
      uuid: u, oleh: 'sg1', bahan_asal_id: 'BHN-010', jumlah_asal: '10000',
      hasil: [{ bahan_hasil_id: 'BHN-041', jumlah_aktual: '4000' }, { bahan_hasil_id: 'BHN-042', jumlah_aktual: '3000' }, { bahan_hasil_id: 'BHN-043', jumlah_aktual: '2200' }],
    });
    expect(r.susut).toBe('800.000');
    const m = await mutasi(e.db, u);
    expect(m.filter((x) => x.jenis_mutasi === 'breakdown_keluar').map((x) => x.jumlah)).toEqual(['-10000.000']);
    expect(m.filter((x) => x.jenis_mutasi === 'breakdown_masuk').map((x) => x.jumlah).sort()).toEqual(['2200.000', '3000.000', '4000.000']);
    expect(await saldo(e.db, LOT('L-010-A'))).toBe('0.000');
    // R6: Σ nilai hasil = nilai asal tepat rupiah; R7: kedaluwarsa hasil ≤ asal
    const nilai = await e.db.query<{ asal: string; hasil: string }>(
      `SELECT (SELECT -sum(nilai_rp) FROM gb.buku_mutasi WHERE dokumen_uuid = $1 AND jenis_mutasi = 'breakdown_keluar')::text asal,
              (SELECT sum(nilai_rp) FROM gb.breakdown_hasil WHERE dokumen_uuid = $1)::text hasil`, [u]);
    expect(nilai.rows[0]!.hasil).toBe(nilai.rows[0]!.asal);
    const kd = await e.db.query<{ ok: boolean }>(`SELECT bool_and(h.kedaluwarsa <= '2031-04-01') ok FROM gb.breakdown_hasil h WHERE dokumen_uuid = $1`, [u]);
    expect(kd.rows[0]!.ok).toBe(true);
    await balikStok(e.k, 'breakdown', { uuid: u, oleh: 'kg1' });
    expect(await saldo(e.db, LOT('L-010-A'))).toBe('10000.000');
    await periksaM1(e.db);
  });
});

describe('waste (G-S14) dan penyesuaian (G-S26)', () => {
  it('G-S14: tanpa foto ditolak; di atas batas: stok turun saat dicatat, Menunggu; level OW; ditolak → pembalik otomatis; melebihi saldo ditolak', async () => {
    await harapKode(catatWaste(e.k, { uuid: uuidBaru(), oleh: 'sg1', alasan: 'rusak', item: [{ bahan_id: 'BHN-015', jumlah: '1' }] }), 'BENTUK_RUSAK');
    const kecil = await catatWaste(e.k, { uuid: uuidBaru(), oleh: 'sg1', alasan: 'rusak', berkas_foto: await foto(), item: [{ bahan_id: 'BHN-017', jumlah: '10' }] });
    expect(kecil.status).toBe('Dicatat');
    const b = await terimaBarang('BHN-001', 'karung', '40'); // 1.000.000 g; nilai ≥ 5 jt > 2× batas → OW
    const u = uuidBaru('waste');
    const r = await catatWaste(e.k, { uuid: u, oleh: 'sg1', alasan: 'banjir', berkas_foto: await foto(), item: [{ bahan_id: 'BHN-001', jumlah: '1000000', lot_id: b.lot }] });
    expect(r).toMatchObject({ status: 'Menunggu persetujuan', level: 'OW' });
    expect(await saldo(e.db, b.lot)).toBe('0.000');
    await harapKode(putuskanPersetujuan(e.k, 'waste', 'setujui', { uuid: u, oleh: 'sg1' }), 'IZIN');
    await harapKode(putuskanPersetujuan(e.k, 'waste', 'setujui', { uuid: u, oleh: 'kg1' }), 'IZIN'); // level OW
    await harapKode(putuskanPersetujuan(e.k, 'waste', 'tolak', { uuid: u, oleh: 'ow1' }), 'ALASAN_WAJIB');
    const t = await putuskanPersetujuan(e.k, 'waste', 'tolak', { uuid: u, oleh: 'ow1', alasan: 'tidak wajar' });
    expect(t).toMatchObject({ status: 'Ditolak', tertunda: false });
    expect(await saldo(e.db, b.lot)).toBe('1000000.000');
    const pembalik = await e.db.query<{ oleh: string }>('SELECT dibuat_oleh oleh FROM gb.dokumen WHERE membalik_uuid = $1', [u]);
    expect(pembalik.rows).toEqual([{ oleh: 'sys' }]);
    await harapKode(catatWaste(e.k, { uuid: uuidBaru(), oleh: 'sg1', alasan: 'x', berkas_foto: await foto(), item: [{ bahan_id: 'BHN-001', jumlah: '1000001', lot_id: b.lot }] }), 'STOK_KURANG');
    await periksaM1(e.db);
  });

  it('G-S26: KG +5 dan −3 mandiri; −(saldo+1) ditolak; di atas batas → OW; OW sendiri → setuju_otomatis; ditolak minus → pembalik tertunda', async () => {
    const lot = LOT('L-015-C');
    const awal = Number(await saldo(e.db, lot));
    await catatPenyesuaian(e.k, { uuid: uuidBaru(), oleh: 'kg1', alasan: 'hitung ulang', item: [{ lot_id: lot, jumlah: '5' }] });
    await catatPenyesuaian(e.k, { uuid: uuidBaru(), oleh: 'kg1', alasan: 'hitung ulang', item: [{ lot_id: lot, jumlah: '-3' }] });
    expect(Number(await saldo(e.db, lot))).toBe(awal + 2);
    await harapKode(catatPenyesuaian(e.k, { uuid: uuidBaru(), oleh: 'kg1', alasan: 'x', item: [{ lot_id: lot, jumlah: String(-(awal + 3)) }] }), 'STOK_KURANG');
    await harapKode(catatPenyesuaian(e.k, { uuid: uuidBaru(), oleh: 'sg1', alasan: 'x', item: [{ lot_id: lot, jumlah: '1' }] }), 'IZIN');
    const b = await terimaBarang('BHN-003', 'karung', '40'); // gula tanpa kedaluwarsa
    const besar = uuidBaru('adj');
    const r = await catatPenyesuaian(e.k, { uuid: besar, oleh: 'kg1', alasan: 'temuan', item: [{ lot_id: b.lot, jumlah: '1000000' }] });
    expect(r.status).toBe('Menunggu persetujuan');
    const ow = await catatPenyesuaian(e.k, { uuid: uuidBaru(), oleh: 'ow1', alasan: 'temuan', item: [{ lot_id: b.lot, jumlah: '1000000' }] });
    expect(ow).toMatchObject({ status: 'Disetujui', tanda: ['setuju_otomatis'] });
    // lot terpakai sebelum ditolak → pembalik +1.000.000 jadi minus → status Ditolak tetap, pembalik di antrean
    await catatWaste(e.k, { uuid: uuidBaru(), oleh: 'kg1', alasan: 'tumpah', berkas_foto: await foto(), item: [{ bahan_id: 'BHN-003', jumlah: '2500000', lot_id: b.lot }] });
    const t = await putuskanPersetujuan(e.k, 'penyesuaian', 'tolak', { uuid: besar, oleh: 'ow1', alasan: 'tidak berdasar' });
    expect(t).toMatchObject({ status: 'Ditolak', pembalik: null, tertunda: true });
    expect(await status(e.db, besar)).toBe('Ditolak');
    await periksaM1(e.db);
  });
});

describe('saldo_awal (G-S27) dan opname + kunci (G-S12, G-S13 web)', () => {
  it('G-S27: KG ajukan, KG coba setujui sendiri → IZIN, OW setujui → dokumen dibuat saat Disetujui; bahan bermutasi ditolak', async () => {
    const df = uuidBaru('sa');
    await harapKode(ajukanSaldoAwal(e.k, { draf_id: uuidBaru(), oleh: 'ow1', item: [] }), 'IZIN');
    await ajukanSaldoAwal(e.k, { draf_id: df, oleh: 'kg1', item: [{ bahan_id: 'BHN-020', kode_lot: 'L-020-A', kedaluwarsa: '2031-04-10', jumlah: '700', zona_id: 'Z-DINGIN' }] });
    expect((await e.db.query('SELECT 1 FROM gb.dokumen WHERE uuid = $1', [df])).rows).toEqual([]);
    await harapKode(setujuiSaldoAwal(e.k, { draf_id: df, oleh: 'kg1' }), 'IZIN');
    const dfLain = uuidBaru('sa');
    await ajukanSaldoAwal(e.k, { draf_id: dfLain, oleh: 'kg1', item: [{ bahan_id: 'BHN-015', kode_lot: 'X', kedaluwarsa: '2031-04-10', jumlah: '1', zona_id: 'Z-DINGIN' }] });
    await harapKode(setujuiSaldoAwal(e.k, { draf_id: dfLain, oleh: 'ow1' }), 'STATUS_TIDAK_SAH');
    // BHN-020 sudah bermutasi di uji sebelumnya? pakai bahan bersih
    const dfBersih = uuidBaru('sa');
    await ajukanSaldoAwal(e.k, { draf_id: dfBersih, oleh: 'kg1', item: [{ bahan_id: 'BHN-024', kode_lot: 'L-024-A', kedaluwarsa: '2031-04-10', jumlah: '700', zona_id: 'Z-DINGIN' }] });
    const r = await setujuiSaldoAwal(e.k, { draf_id: dfBersih, oleh: 'ow1' });
    const d = await e.db.query('SELECT dibuat_oleh, disetujui_oleh FROM gb.dokumen WHERE uuid = $1', [r.uuid]);
    expect(d.rows).toEqual([{ dibuat_oleh: 'kg1', disetujui_oleh: 'ow1' }]);
    expect(await saldoBahan(e.db, 'BHN-024')).toBe('700.000');
    await harapKode(balikStok(e.k, 'saldo_awal', { uuid: r.uuid, oleh: 'kg1' }), 'IZIN');
  });

  it('G-S12/G-S13: opname H0 → selisih_berubah, kunci; web H-1 TANGGAL_TERKUNCI, override KG atas SG; intake H-1 telat; H0 tidak terkunci', async () => {
    const df = uuidBaru('opname');
    await harapKode(bukaOpname(e.k, { draf_id: uuidBaru(), oleh: 'ow1' }), 'ALASAN_WAJIB');
    await bukaOpname(e.k, { draf_id: df, oleh: 'kg1' });
    const lot = (await e.db.query<{ lot_id: string; jumlah: string; bahan_id: string }>("SELECT lot_id::text, jumlah::text, bahan_id FROM gb.saldo_lot WHERE lokasi_id = 'GB-01' AND jumlah > 0 ORDER BY lot_id")).rows;
    await harapKode(hitungOpname(e.k, { draf_id: df, oleh: 'sg1', item: lot.slice(1).map((l) => ({ lot_id: l.lot_id, fisik: l.jumlah })) }), 'BENTUK_RUSAK');
    // fisik berbeda pada dua bahan (L-015-C −1, L-004-A +2)
    const fisik = (l: { lot_id: string; jumlah: string }) =>
      l.lot_id === LOT('L-015-C') ? String(Number(l.jumlah) - 1) : l.lot_id === LOT('L-004-A') ? String(Number(l.jumlah) + 2) : l.jumlah;
    await hitungOpname(e.k, { draf_id: df, oleh: 'sg1', item: lot.map((l) => ({ lot_id: l.lot_id, fisik: fisik(l) })) });
    // saldo berubah sejak hitung → minta hitung ulang/alasan
    await simpanKeluarManual(e.k, { uuid: uuidBaru(), oleh: 'sg1', outlet_id: 'OUT-2', item: [{ bahan_id: 'BHN-033', jumlah: '10' }] });
    await harapKode(setujuiOpname(e.k, { draf_id: df, oleh: 'kg1' }), 'PEMBUAT_SAMA');
    const g = await harapKode(setujuiOpname(e.k, { draf_id: df, oleh: 'ow1' }), 'STATUS_TIDAK_SAH');
    expect(g.detail).toEqual({ lot: [LOT('L-033-A')] });
    const r = await setujuiOpname(e.k, { draf_id: df, oleh: 'ow1', alasan: 'keluar saat opname, fisik sudah dihitung' });
    expect(r.tanggal_kunci).toBe('2031-03-25');
    const adj = await e.db.query<{ lot_id: string; jumlah: string }>("SELECT lot_id::text, jumlah::text FROM gb.buku_mutasi WHERE dokumen_uuid = $1 ORDER BY lot_id", [r.uuid]);
    expect(Object.fromEntries(adj.rows.map((x) => [x.lot_id, x.jumlah]))).toEqual({ [LOT('L-015-C')]: '-1.000', [LOT('L-004-A')]: '2.000', [LOT('L-033-A')]: '10.000' });
    expect((await e.db.query<{ tanda: string[] }>('SELECT tanda FROM gb.dokumen WHERE uuid = $1', [r.uuid])).rows[0]!.tanda).toEqual(['selisih_berubah']);
    await harapKode(tolakOpname(e.k, { draf_id: df, oleh: 'ow1', alasan: 'x' }), 'STATUS_TIDAK_SAH');
    // web H-1 terkunci; override: SG tidak boleh, OW atas dokumen SG tidak (KG), KG boleh
    const masukan = (o?: { oleh: string; alasan: string }) => ({
      uuid: uuidBaru('telat'), oleh: 'sg1', vendor_id: 'VND-5', nomor_faktur: 'O-1', tanggal_faktur: '2031-03-24', tanggal_bisnis: '2031-03-24',
      item: [{ bahan_id: 'BHN-004', jumlah: '1', satuan_id: 'kg', harga_faktur_rp: '10', zona_id: 'Z-KERING' }], override: o ?? null,
    });
    await harapKode(simpanPenerimaan(e.k, masukan()), 'TANGGAL_TERKUNCI');
    await harapKode(simpanPenerimaan(e.k, masukan({ oleh: 'kg1', alasan: '' })), 'ALASAN_WAJIB');
    await harapKode(simpanPenerimaan(e.k, masukan({ oleh: 'sg1', alasan: 'x' })), 'IZIN');
    const ov = await simpanPenerimaan(e.k, masukan({ oleh: 'kg1', alasan: 'faktur susulan' }));
    expect(ov.tanda).toContain('override_kunci');
    const dd = await e.db.query<{ jenis: string; dibuat_oleh: string; override_oleh: string; periode: string }>(
      'SELECT d.jenis, d.dibuat_oleh, d.override_oleh, (SELECT DISTINCT periode_stok FROM gb.buku_mutasi WHERE dokumen_uuid = d.uuid) periode FROM gb.dokumen d WHERE uuid = $1', [ov.uuid]);
    expect(dd.rows).toEqual([{ jenis: 'penerimaan', dibuat_oleh: 'sg1', override_oleh: 'kg1', periode: '2031-03' }]);
    // tanggal masa depan / web selain penerimaan-waste tidak boleh mundur
    await harapKode(simpanPenerimaan(e.k, { ...masukan(), tanggal_bisnis: '2031-03-26' }), 'TANGGAL_TIDAK_SAH');
    // dokumen H0 tidak terkunci
    await simpanPenerimaan(e.k, { ...masukan(), tanggal_bisnis: '2031-03-25' });
    // intake H-1 → telat, periode berjalan
    const pm = badanPos('permintaan', 900, { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-005', bahan_versi: 1, jumlah: '1', satuan_id: 'ml' }] }, { tanggal: '2031-03-24', label: 'telat-1' });
    const hi = await intake(e.k, { pengirim: 'pos', badan: pm });
    expect(hi.tanda).toContain('telat');
    await periksaM1(e.db);
  });

  it('hash idempotensi stabil (kanonik)', () => {
    expect(hashObjek({ b: 1, a: [1, 2] })).toBe(hashObjek({ a: [1, 2], b: 1 }));
  });
});
