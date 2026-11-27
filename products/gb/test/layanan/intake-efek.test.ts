/**
 * Intake: uuid bertabrakan dengan dokumen GB → 409 KONFLIK_ISI (bukan 500 permanen);
 * galat sementara di SAVEPOINT efek dilempar ulang (tx diulang / POS dapat 5xx), bukan
 * disimpan permanen sebagai `efek_gagal`; pembalik POS yang efeknya gagal tidak disimpan
 * sebagai salinan AKTIF (ditahan di kotak_masuk + antrean KG).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/db.ts';
import { SQL_AKTIF, type Konteks } from '../../src/layanan/dasar.ts';
import { kirim, putusPermintaan, turunkanStatusKiriman } from '../../src/layanan/distribusi.ts';
import { intake } from '../../src/layanan/intake.ts';
import { badanPos, harapKode, siapkan, status, uuidBaru, type Lingkungan } from './bantu.ts';

/** `Db` yang melempar galat ber-`code` pada SQL yang cocok pola (selama `aktif.pola` terisi). */
function dbGagal(base: Db, aktif: { pola: RegExp | null; kode: string }): Db {
  const bungkus = (d: Db): Db => ({
    async query(sql, p) {
      if (aktif.pola?.test(sql)) throw Object.assign(new Error(`uji ${aktif.kode}`), { code: aktif.kode });
      return d.query(sql, p);
    },
    exec: (sql) => d.exec(sql),
    transaksi: (fn) => d.transaksi((tx) => fn(bungkus(tx))),
  });
  return bungkus(base);
}

let e: Lingkungan;
let nomor = 500;
const aktif: { pola: RegExp | null; kode: string } = { pola: null, kode: '' };
let kGagal: Konteks;
beforeAll(async () => {
  e = await siapkan();
  kGagal = { ...e.k, db: dbGagal(e.db, aktif) };
});
afterAll(() => e.tutup());

async function kirimanBaru(): Promise<string> {
  const p = badanPos('permintaan', ++nomor, { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-012', bahan_versi: 1, jumlah: '10', satuan_id: 'pcs' }] });
  await intake(e.k, { pengirim: 'pos', badan: p });
  const kp = uuidBaru('kp');
  await putusPermintaan(e.k, { uuid: kp, oleh: 'kg1', permintaan_uuid: p.uuid, item: [{ permintaan_baris: 1, jumlah_kirim: '10' }] });
  const ki = uuidBaru('ki');
  await kirim(e.k, { uuid: ki, oleh: 'sg1', keputusan_uuid: kp, item: [{ keputusan_baris: 1, jumlah: '10' }] });
  return ki;
}
const terima = (ki: string, o: { membalik?: string; label?: string } = {}) => badanPos('terima_kiriman', ++nomor, {
  kiriman_uuid: ki, outlet_id: 'OUT-P', diterima_pada: '2031-03-25T05:00:00.000Z', item: [{ bahan_id: 'BHN-012', bahan_versi: 1, jumlah_diterima: '10', satuan_id: 'pcs' }],
}, { membalik: o.membalik ?? null, label: o.label });

describe('intake: tabrakan uuid, galat sementara, pembalik efek gagal', () => {
  it('uuid POS = uuid dokumen GB (bukan kotak_masuk) → KONFLIK_ISI 409, tidak 500; tidak ada kotak_masuk', async () => {
    const ki = await kirimanBaru();
    const b = { ...badanPos('permintaan', ++nomor, { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-012', bahan_versi: 1, jumlah: '1', satuan_id: 'pcs' }] }), uuid: ki };
    const g = await harapKode(intake(e.k, { pengirim: 'pos', badan: b }), 'KONFLIK_ISI');
    expect(g.status).toBe(409);
    expect((await e.db.query('SELECT 1 FROM gb.kotak_masuk WHERE dokumen_uuid = $1', [ki])).rows).toEqual([]);
  });

  it.each(['40001', '40P01', '57014', '08006'])('galat sementara %s di efek → dilempar (bukan efek_gagal permanen); dokumen dan kotak_masuk tidak tersimpan; ulang sukses', async (kode) => {
    const ki = await kirimanBaru();
    const t = terima(ki, { label: `sementara-${kode}` });
    aktif.pola = /INSERT INTO gb\.buku_mutasi/;
    aktif.kode = kode;
    try {
      const janji = intake(kGagal, { pengirim: 'pos', badan: t });
      // 40P01 diulang sekali oleh jalankan lalu dipetakan COBA_LAGI (503); lainnya → 500, POS mengulang
      if (kode === '40P01') expect((await harapKode(janji, 'COBA_LAGI')).status).toBe(503);
      else await expect(janji).rejects.toMatchObject({ code: kode });
    } finally {
      aktif.pola = null;
    }
    expect((await e.db.query('SELECT 1 FROM gb.dokumen WHERE uuid = $1', [t.uuid])).rows).toEqual([]);
    expect((await e.db.query('SELECT 1 FROM gb.kotak_masuk WHERE dokumen_uuid = $1', [t.uuid])).rows).toEqual([]);
    const r = await intake(e.k, { pengirim: 'pos', badan: t });
    expect(r.tanda).not.toContain('efek_gagal');
    expect(await status(e.db, ki)).toBe('Diterima');
  });

  it('pembalik POS dengan efek gagal → TIDAK disimpan sebagai salinan aktif; ditahan di kotak_masuk + antrean KG; status kiriman tidak dobel', async () => {
    const ki = await kirimanBaru();
    const t = terima(ki, { label: 'asal-balik' });
    await intake(e.k, { pengirim: 'pos', badan: t });
    const balik = terima(ki, { membalik: t.uuid, label: 'balik-gagal' });
    aktif.pola = /INSERT INTO gb\.buku_mutasi/;
    aktif.kode = '23514';
    try {
      const r = await intake(kGagal, { pengirim: 'pos', badan: balik });
      expect(r.tanda).toContain('efek_gagal');
    } finally {
      aktif.pola = null;
    }
    const terimaAktif = await e.db.query(
      `SELECT d.uuid FROM gb.terima_kiriman t JOIN gb.dokumen d ON d.uuid = t.uuid WHERE t.kiriman_uuid = $1 AND d.membalik_uuid IS NULL
         AND NOT EXISTS (SELECT 1 FROM gb.dokumen p WHERE p.membalik_uuid = d.uuid)`, [ki]);
    expect(terimaAktif.rows).toHaveLength(1);
    expect((await e.db.query('SELECT 1 FROM gb.dokumen WHERE uuid = $1', [balik.uuid])).rows).toEqual([]);
    expect((await e.db.query('SELECT status, tanda FROM gb.kotak_masuk WHERE dokumen_uuid = $1', [balik.uuid])).rows).toEqual([{ status: 'menunggu_asal', tanda: ['efek_gagal'] }]);
    expect((await e.db.query("SELECT 1 FROM gb.pekerjaan WHERE jenis = 'antrean_kg' AND isi ->> 'sebab' = 'pembalik_efek_gagal' AND isi ->> 'dokumen_uuid' = $1", [balik.uuid])).rows).toHaveLength(1);
    await e.db.transaksi((tx) => turunkanStatusKiriman(tx, e.k, ki));
    expect(await status(e.db, ki)).toBe('Diterima');
  });
  it('pembalik kedua atas asal yang sudah dibalik → rujukan_asing, disimpan tetapi tidak aktif (tidak terhitung)', async () => {
    const ki = await kirimanBaru();
    const t = terima(ki, { label: 'asal-dua' });
    await intake(e.k, { pengirim: 'pos', badan: t });
    await intake(e.k, { pengirim: 'pos', badan: terima(ki, { membalik: t.uuid, label: 'balik-1' }) });
    const dua = await intake(e.k, { pengirim: 'pos', badan: terima(ki, { membalik: t.uuid, label: 'balik-2' }) });
    expect(dua.tanda).toContain('rujukan_asing');
    const aktifN = await e.db.query(`SELECT 1 FROM gb.terima_kiriman t JOIN gb.dokumen d ON d.uuid = t.uuid WHERE t.kiriman_uuid = $1 AND ${SQL_AKTIF('d')}`, [ki]);
    expect(aktifN.rows).toEqual([]);
    await e.db.transaksi((tx) => turunkanStatusKiriman(tx, e.k, ki));
    expect(await status(e.db, ki)).toBe('Dikirim');
  });
});
