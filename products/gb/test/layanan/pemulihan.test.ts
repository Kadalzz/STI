/**
 * Ketik ulang dokumen hilang (GB-RINCI 6, 3.5; G-S18/G-S23 gaya): klaster "asli" membuat
 * keputusan + kiriman lalu menulis `tanda_batas`; klaster "pulih" (cadangan sebelum
 * keduanya) menerima `terima_kiriman` POS yang `menunggu_asal`, menjalankan `pulihkanGb`,
 * lalu KG/OW mengetik ulang keduanya dengan uuid + nomor + epoch ASLI.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { kirim, putusPermintaan } from '../../src/layanan/distribusi.ts';
import { intake } from '../../src/layanan/intake.ts';
import { pulihkanGb, tulisTandaBatas } from '../../src/layanan/jalur.ts';
import { bacaDokumenHilang, ketikUlangDokumen } from '../../src/layanan/pemulihan.ts';
import { PenyimpanMemori } from '../../src/layanan/penyimpan.ts';
import { harapGalat } from '../db/bantu.ts';
import { badanPos, harapKode, hashEmas, penghitung, periksaM1, siapkan, status, uuidDari, type Lingkungan } from './bantu.ts';

const P = badanPos('permintaan', 1, { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-004', bahan_versi: 1, jumlah: '2', satuan_id: 'kg' }] }, { label: 'ketik-ulang-p' });
const KP = uuidDari('ketik-ulang:kp');
const KI = uuidDari('ketik-ulang:ki');
const T = badanPos('terima_kiriman', 1, {
  kiriman_uuid: KI, outlet_id: 'OUT-P', diterima_pada: '2031-03-25T05:00:00.000Z',
  item: [{ bahan_id: 'BHN-004', bahan_versi: 1, jumlah_diterima: '2', satuan_id: 'kg' }],
}, { label: 'ketik-ulang-t' });
const isiKp = { uuid: KP, permintaan_uuid: P.uuid, item: [{ permintaan_baris: 1, jumlah_kirim: '2000' }] };
const isiKi = { uuid: KI, keputusan_uuid: KP, item: [{ keputusan_baris: 1, jumlah: '2000' }] };

const penyimpan = new PenyimpanMemori();
let asli: Lingkungan;
let pulih: Lingkungan;
let nomorAsli: { kp: number; ki: number };
let payloadAsli: Record<string, unknown>;

beforeAll(async () => {
  asli = await siapkan();
  await intake(asli.k, { pengirim: 'pos', badan: P });
  nomorAsli = {
    kp: (await putusPermintaan(asli.k, { ...isiKp, oleh: 'kg1' })).nomor,
    ki: (await kirim(asli.k, { ...isiKi, oleh: 'sg1' })).nomor,
  };
  await tulisTandaBatas(asli.k, penyimpan);
  payloadAsli = (await asli.db.query<{ payload: Record<string, unknown> }>('SELECT payload FROM gb.kotak_keluar WHERE dokumen_uuid = $1', [KI])).rows[0]!.payload;
  await intake(asli.k, { pengirim: 'pos', badan: T });

  pulih = await siapkan();
  await intake(pulih.k, { pengirim: 'pos', badan: P });
}, 60_000);
afterAll(async () => {
  await asli.tutup();
  await pulih.tutup();
});

describe('ketik ulang dokumen hilang', () => {
  it('terima_kiriman menunggu_asal; pulihkanGb → nomor hilang terdeteksi (tanda_batas + bolong) dengan asal yang dirujuk', async () => {
    const r = await intake(pulih.k, { pengirim: 'pos', badan: T });
    expect(r.menunggu_asal).toBe(true);
    const h = await pulih.pemilik((db) => pulihkanGb(db, pulih.k, penyimpan, { alasan: 'uji ketik ulang' }));
    expect(h.hilang).toEqual({ keputusan_permintaan: [nomorAsli.kp], kiriman: [nomorAsli.ki] });
    const d = await bacaDokumenHilang({ ...pulih.k, penyimpan });
    expect(d.nomor_hilang).toEqual({ keputusan_permintaan: [nomorAsli.kp], kiriman: [nomorAsli.ki] });
    expect(d.tanda_batas?.nomor.kiriman).toBe(nomorAsli.ki);
    expect(d.menunggu_asal).toMatchObject([{ jenis: 'terima_kiriman', dokumen_uuid: T.uuid, asal_uuid: KI, asal_jenis: 'kiriman' }]);
    expect(d.jenis_boleh).toEqual(['keputusan_permintaan', 'kiriman', 'terima_retur']);
  });

  it('ditolak: SG (IZIN), jenis lain, nomor > penghitung, kiriman sebelum keputusannya ada', async () => {
    await harapKode(ketikUlangDokumen(pulih.k, { jenis: 'keputusan_permintaan', nomor: nomorAsli.kp, oleh: 'sg1', isi: isiKp }), 'IZIN');
    await harapKode(ketikUlangDokumen(pulih.k, { jenis: 'waste' as 'kiriman', nomor: 1, oleh: 'kg1', isi: { ...isiKi, uuid: uuidDari('ku:waste') } }), 'BENTUK_RUSAK');
    const lebih = await harapKode(ketikUlangDokumen(pulih.k, {
      jenis: 'keputusan_permintaan', nomor: (await penghitung(pulih.db)).keputusan_permintaan! + 1, oleh: 'kg1', isi: { ...isiKp, uuid: uuidDari('ku:lebih') },
    }), 'STATUS_TIDAK_SAH');
    expect(lebih.message).toMatch(/> penghitung/);
    await harapKode(ketikUlangDokumen(pulih.k, { jenis: 'kiriman', nomor: nomorAsli.ki, oleh: 'kg1', isi: isiKi }), 'TIDAK_ADA');
  });

  it('keputusan + kiriman diketik ulang dengan uuid/nomor/epoch asli; penghitung tetap; menunggu_asal diproses; payload terbit = aslinya', async () => {
    const sebelum = await penghitung(pulih.db);
    const kp = await ketikUlangDokumen(pulih.k, { jenis: 'keputusan_permintaan', nomor: nomorAsli.kp, oleh: 'kg1', isi: isiKp });
    expect(kp).toMatchObject({ uuid: KP, nomor: nomorAsli.kp, epoch_pengirim: 1 });
    // nomor sudah dipakai (uuid lain) ditolak; uuid sama + isi sama = idempoten
    const dipakai = await harapKode(ketikUlangDokumen(pulih.k, { jenis: 'keputusan_permintaan', nomor: nomorAsli.kp, oleh: 'kg1', isi: { ...isiKp, uuid: uuidDari('ku:ganda') } }), 'STATUS_TIDAK_SAH');
    expect(dipakai.message).toMatch(/sudah dipakai/);
    expect(await ketikUlangDokumen(pulih.k, { jenis: 'keputusan_permintaan', nomor: nomorAsli.kp, oleh: 'kg1', isi: isiKp })).toEqual(kp);
    await harapKode(ketikUlangDokumen(pulih.k, { jenis: 'keputusan_permintaan', nomor: nomorAsli.kp, oleh: 'ow1', isi: isiKp }), 'KONFLIK_ISI');

    const ki = await ketikUlangDokumen(pulih.k, { jenis: 'kiriman', nomor: nomorAsli.ki, oleh: 'ow1', isi: isiKi });
    expect(ki).toMatchObject({ uuid: KI, nomor: nomorAsli.ki, epoch_pengirim: 1 });
    expect(await penghitung(pulih.db)).toEqual(sebelum);
    expect((await pulih.db.query('SELECT status FROM gb.kotak_masuk WHERE dokumen_uuid = $1', [T.uuid])).rows).toEqual([{ status: 'diproses' }]);
    expect(await status(pulih.db, KI)).toBe('Diterima');
    const d = await pulih.db.query('SELECT epoch_pengirim::int AS e, nomor::int AS n, dibuat_oleh FROM gb.dokumen WHERE uuid = $1', [KI]);
    expect(d.rows).toEqual([{ e: 1, n: nomorAsli.ki, dibuat_oleh: 'ow1' }]);
    const keluar = (await pulih.db.query<{ nomor: number; payload: Record<string, unknown> }>('SELECT nomor::int, payload FROM gb.kotak_keluar WHERE dokumen_uuid = $1', [KI])).rows[0]!;
    expect(keluar.nomor).toBe(nomorAsli.ki);
    // jam sama → isi terbit identik dengan aslinya (POS menjawab duplikat, bukan KONFLIK_ISI)
    expect(keluar.payload).toEqual(payloadAsli);
    expect((await bacaDokumenHilang(pulih.k)).nomor_hilang).toEqual({});
    expect((await bacaDokumenHilang(pulih.k)).menunggu_asal).toEqual([]);
  });

  it('hasil = klaster asli (hash emas buku mutasi, M1); append-only tetap; dokumen baru tidak memakai ulang nomor', async () => {
    expect(await hashEmas(pulih.db)).toBe(await hashEmas(asli.db));
    await periksaM1(pulih.db);
    await harapGalat(pulih.db.query('UPDATE gb.dokumen SET nomor = nomor WHERE uuid = $1', [KI]), '42501');
    await harapGalat(pulih.db.query('DELETE FROM gb.kotak_keluar WHERE dokumen_uuid = $1', [KI]), '42501');
    const p2 = badanPos('permintaan', 2, { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-004', bahan_versi: 1, jumlah: '1', satuan_id: 'kg' }] }, { label: 'ketik-ulang-p2', epoch: 1 });
    await intake(pulih.k, { pengirim: 'pos', badan: p2 });
    const baru = await putusPermintaan(pulih.k, { uuid: uuidDari('ku:kp-baru'), oleh: 'kg1', permintaan_uuid: p2.uuid, item: [{ permintaan_baris: 1, jumlah_kirim: '1000' }] });
    expect(baru.nomor).toBe(nomorAsli.kp + 1);
    expect((await pulih.db.query('SELECT epoch_pengirim::int AS e FROM gb.dokumen WHERE uuid = $1', [baru.uuid])).rows).toEqual([{ e: 2 }]);
  });
});
