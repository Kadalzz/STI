/**
 * Jalur keluar dan operasi (GB-RINCI 5.b, 2.6, 4.6, 4.8; tugas 16, 24, 29):
 * G-S8, G-S22, G-S23, G-S25, G-S30 (bagian GB), urutan kunci 4.8.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { kirim, putusPermintaan, terimaRetur } from '../../src/layanan/distribusi.ts';
import { simpanKeluarManual } from '../../src/layanan/gudang.ts';
import { simpanBahan, simpanHargaStandar, simpanVendor } from '../../src/layanan/induk.ts';
import { DRAF_PEMULIHAN, intake } from '../../src/layanan/intake.ts';
import { buatRingkasanHarian, jalankanPengantar, jedaUlang, pulihkanGb, rekonsiliasi, tulisTandaBatas, umurAntreTertua } from '../../src/layanan/jalur.ts';
import { PenyimpanMemori } from '../../src/layanan/penyimpan.ts';
import { PosTiruan, badanPos, harapKode, hashEmas, penghitung, periksaM1, siapkan, status, uuidDari, type Lingkungan } from './bantu.ts';

const nanti = (e: Lingkungan, menit: number) => e.setJam(new Date(Date.parse('2031-03-25T03:00:00.000Z') + menit * 60_000).toISOString());

/** Permintaan dari POS → keputusan → kiriman (uuid deterministik per label). */
async function alurKirim(e: Lingkungan, label: string, nomor: number, bahan: string, jumlah: string, satuan: string) {
  const p = badanPos('permintaan', nomor, { outlet_id: 'OUT-P', item: [{ bahan_id: bahan, bahan_versi: 1, jumlah, satuan_id: satuan }] }, { label: `p-${label}` });
  await intake(e.k, { pengirim: 'pos', badan: p });
  const kp = uuidDari(`kp-${label}`);
  const dasar = (await e.db.query<{ j: string }>('SELECT jumlah_dasar::text j FROM gb.permintaan_item WHERE dokumen_uuid = $1', [p.uuid])).rows[0]!.j;
  await putusPermintaan(e.k, { uuid: kp, oleh: 'kg1', permintaan_uuid: p.uuid, item: [{ permintaan_baris: 1, jumlah_kirim: dasar }] });
  const ki = uuidDari(`ki-${label}`);
  await kirim(e.k, { uuid: ki, oleh: 'sg1', keputusan_uuid: kp, item: [{ keputusan_baris: 1, jumlah: dasar }] });
  return { permintaan: p.uuid, keputusan: kp, kiriman: ki, dasar };
}

const bahanBaru = (uuid: string, versi: string) => ({
  uuid, oleh: 'ap1', bahan_id: 'BHN-044', sku: 'SKU-044', nama: `Bahan uji ${versi}`, golongan: 'baku' as const, satuan_dasar: 'g', dimensi: 'massa' as const,
  berkedaluwarsa: false, zona_default: 'Z-KERING', aktif: true, konversi: [{ satuan_id: 'g', faktor: '1' }, { satuan_id: 'kg', faktor: '1000' }],
});

describe('pengantar dan rekonsiliasi (5.b)', () => {
  let e: Lingkungan;
  beforeAll(async () => {
    e = await siapkan();
  });
  afterAll(() => e.tutup());

  it('G-S8: POS mati → kotak_keluar menumpuk, GB tetap jalan; POS hidup → terkirim sekali per dokumen; saldo tidak berubah', async () => {
    const pos = new PosTiruan(await penghitung(e.db));
    pos.mati = true;
    const a = await alurKirim(e, 'gs8', 1, 'BHN-015', '5', 'pcs');
    await simpanBahan(e.k, bahanBaru(uuidDari('bahan-gs8'), 'v1'));
    const sebelum = await e.db.query('SELECT lokasi_id, lot_id, jumlah FROM gb.saldo_lot ORDER BY 1, 2');
    for (let i = 0; i < 3; i++) {
      const h = await jalankanPengantar(e.k, pos, { acak: () => 0.5 });
      expect(h).toMatchObject({ terkirim: 0, gagal: 1 });
      nanti(e, 10 * (i + 1));
    }
    expect(await umurAntreTertua(e.k)).toBeGreaterThan(15 * 60); // > 15 menit = peringatan
    const antre = await e.db.query<{ n: number; p: number }>("SELECT count(*)::int n, max(percobaan)::int p FROM gb.kotak_keluar WHERE status = 'antre'");
    expect(antre.rows[0]).toEqual({ n: 3, p: 3 });
    pos.mati = false;
    nanti(e, 60);
    expect(await jalankanPengantar(e.k, pos)).toMatchObject({ terkirim: 3, gagal: 0, dikembalikan: 0 });
    expect(await jalankanPengantar(e.k, pos)).toMatchObject({ terkirim: 0 });
    expect(pos.salinan.size).toBe(3);
    expect([...pos.salinan.values()].map((s) => s.jenis).sort()).toEqual(['bahan', 'keputusan_permintaan', 'kiriman']);
    expect(pos.salinan.get(a.kiriman)!.header['Idempotency-Key']).toBe(a.kiriman);
    expect((await e.db.query('SELECT lokasi_id, lot_id, jumlah FROM gb.saldo_lot ORDER BY 1, 2')).rows).toEqual(sebelum.rows);
    expect(jedaUlang(1, () => 0.5)).toBe(1000);
    expect(jedaUlang(50, () => 1)).toBe(360_000);
    e.setJam('2031-03-25T03:00:00.000Z');
  });

  it('penolakan 422 → ditahan, tidak menghalangi baris lain', async () => {
    const pos = new PosTiruan(await penghitung(e.db));
    const h1 = uuidDari('harga-ditahan');
    await simpanHargaStandar(e.k, { uuid: h1, oleh: 'ap1', bahan_id: 'BHN-044', berlaku_sejak: '2031-03-25T00:00:00Z', harga_rp: '10' });
    await simpanHargaStandar(e.k, { uuid: uuidDari('harga-lolos'), oleh: 'ap1', bahan_id: 'BHN-044', berlaku_sejak: '2031-03-26T00:00:00Z', harga_rp: '11' });
    pos.tolak.add(h1);
    expect(await jalankanPengantar(e.k, pos)).toMatchObject({ terkirim: 1, ditahan: 1 });
    expect((await e.db.query("SELECT status, galat_terakhir FROM gb.kotak_keluar WHERE dokumen_uuid = $1", [h1])).rows).toEqual([{ status: 'ditahan', galat_terakhir: 'HTTP 422' }]);
  });

  it('G-S25: POS pulih mundur 6 jenis → hanya nomor > nomor_berurutan dikirim ulang; satu salinan per dokumen; saldo GB tetap', async () => {
    const pos = new PosTiruan(await penghitung(e.db));
    const a = await alurKirim(e, 'gs25', 2, 'BHN-015', '3', 'pcs');
    const r = badanPos('retur', 1, { outlet_id: 'OUT-P', alasan: 'berlebih', kiriman_uuid: null, item: [{ bahan_id: 'BHN-004', lot_id: null, kedaluwarsa: null, jumlah: '1', satuan_id: 'kg' }] }, { label: 'r-gs25' });
    await intake(e.k, { pengirim: 'pos', badan: r });
    await terimaRetur(e.k, { uuid: uuidDari('tr-gs25'), oleh: 'sg1', retur_uuid: r.uuid, item: [{ retur_baris: 1, jumlah_fisik: '1000' }] });
    await simpanBahan(e.k, bahanBaru(uuidDari('bahan-gs25'), 'v2'));
    await simpanVendor(e.k, { uuid: uuidDari('vendor-gs25'), oleh: 'ap1', vendor_id: 'VND-1', nama: 'Vendor Beras Sejahtera 2', npwp: null, kirim_ke: 'gudang', termin_default_hari: 30, aktif: true });
    await simpanHargaStandar(e.k, { uuid: uuidDari('harga-gs25'), oleh: 'ap1', bahan_id: 'BHN-044', berlaku_sejak: '2031-03-27T00:00:00Z', harga_rp: '12' });
    // POS baru ini sudah menerima semua yang terkirim sebelumnya (dasar = penghitung saat dibuat)
    await jalankanPengantar(e.k, pos);
    const jenis = ['keputusan_permintaan', 'kiriman', 'terima_retur', 'bahan', 'vendor', 'harga_standar'];
    for (const j of jenis) expect([...pos.salinan.values()].some((s) => s.jenis === j), j).toBe(true);
    const sebelum = await e.db.query('SELECT lokasi_id, lot_id, jumlah FROM gb.saldo_lot ORDER BY 1, 2');
    const kirimanAwal = pos.log.length;
    pos.pulihMundur(jenis);
    pos.epoch = 2;
    expect(await rekonsiliasi(e.k, pos)).toBe(6);
    expect(await jalankanPengantar(e.k, pos)).toMatchObject({ terkirim: 6, dikembalikan: 0 });
    expect(pos.log.length - kirimanAwal).toBe(6);
    expect(pos.salinan.has(a.kiriman)).toBe(true);
    expect(new Set([...pos.salinan.keys()]).size).toBe(pos.salinan.size);
    expect(await rekonsiliasi(e.k, pos)).toBe(0);
    expect((await e.db.query("SELECT epoch::int e FROM gb.epoch_penerima WHERE mitra = 'pos'")).rows).toEqual([{ e: 2 }]);
    expect((await e.db.query('SELECT lokasi_id, lot_id, jumlah FROM gb.saldo_lot ORDER BY 1, 2')).rows).toEqual(sebelum.rows);
  });

  it('4.8 urutan kunci dalam satu tx: induk (urut uuid) → saldo lot (urut lokasi, lot) → penghitung', async () => {
    e.label.length = 0;
    await alurKirim(e, 'kunci', 3, 'BHN-015', '4', 'pcs');
    const mulai = e.label.lastIndexOf('nomor:keputusan_permintaan') + 1;
    const l = e.label.slice(mulai);
    const iNomor = l.indexOf('nomor:kiriman');
    const induk = l.map((x, i) => [x, i] as const).filter(([x]) => x.startsWith('dokumen:'));
    const saldoL = l.map((x, i) => [x, i] as const).filter(([x]) => x.startsWith('saldo:'));
    // permintaan, keputusan, dan uuid kiriman sendiri (menunggu_asal diproses di akhir tx tanpa kunci induk baru)
    expect(induk.length).toBe(3);
    expect(induk.map(([x]) => x)).toEqual([...induk.map(([x]) => x)].sort());
    expect(Math.max(...induk.map(([, i]) => i))).toBeLessThan(Math.min(...saldoL.map(([, i]) => i)));
    expect(Math.max(...saldoL.map(([, i]) => i))).toBeLessThan(iNomor);
    const kunciSaldoTx = saldoL.slice(-2).map(([x]) => x); // pra-kunci simpan: GB-01 dan DP
    expect(kunciSaldoTx).toEqual([...kunciSaldoTx].sort());
  });
});

describe('G-S22: dokumen intake × 3 urutan acak, pengantar mati di tengah → hasil sama', () => {
  async function jalan(benih: number) {
    const e = await siapkan();
    try {
      const pos = new PosTiruan(await penghitung(e.db));
      const kiriman = [];
      for (let i = 0; i < 4; i++) kiriman.push(await alurKirim(e, `gs22-${i}`, 200 + i, ['BHN-015', 'BHN-009', 'BHN-013', 'BHN-026'][i]!, ['5', '0.3', '1', '0.2'][i]!, ['pcs', 'kg', 'dus', 'kg'][i]!));
      await buatRingkasanHarian(e.k, '2031-03-24');
      const docs: unknown[] = [];
      for (let i = 0; i < 12; i++) docs.push(badanPos('permintaan', 300 + i, { outlet_id: 'OUT-2', item: [{ bahan_id: `BHN-0${String(10 + i).padStart(2, '0')}`, bahan_versi: 1, jumlah: String(i + 1), satuan_id: 'g' }] }, { label: `gs22-p${i}`, tanggal: i % 4 === 0 ? '2031-03-24' : '2031-03-25' }));
      for (let i = 0; i < 4; i++) docs.push(badanPos('retur', 400 + i, { outlet_id: 'OUT-3', alasan: 'berlebih', kiriman_uuid: null, item: [{ bahan_id: 'BHN-004', lot_id: null, kedaluwarsa: null, jumlah: String(i + 1), satuan_id: 'g' }] }, { label: `gs22-r${i}` }));
      for (let i = 0; i < 3; i++) docs.push(badanPos('usulan_data', 500 + i, { outlet_id: 'OUT-P', tipe: 'bahan', usulan: { nama: `u${i}` }, alasan: 'x' }, { label: `gs22-u${i}` }));
      docs.push(badanPos('outlet', 600, { outlet_id: 'OUT-5', versi: 1, nama: 'Lima', badan_usaha: 'BU-1', alamat_kirim: 'z', aktif: true }, { label: 'gs22-o' }));
      kiriman.forEach((k, i) => {
        const t = badanPos('terima_kiriman', 700 + i, { kiriman_uuid: k.kiriman, outlet_id: 'OUT-P', diterima_pada: '2031-03-25T05:00:00.000Z', item: [{ bahan_id: ['BHN-015', 'BHN-009', 'BHN-013', 'BHN-026'][i], bahan_versi: 1, jumlah_diterima: k.dasar, satuan_id: ['pcs', 'g', 'ml', 'g'][i] }] }, { label: `gs22-t${i}` });
        docs.push(t);
        if (i % 2 === 0) docs.push(badanPos('terima_kiriman', 800 + i, { kiriman_uuid: k.kiriman, outlet_id: 'OUT-P' }, { label: `gs22-tb${i}`, membalik: t.uuid }));
      });
      // 3 salinan, urutan acak berbenih
      const antre = docs.flatMap((d) => [d, d, d]);
      let a = benih;
      const acak = () => ((a = (a * 1103515245 + 12345) % 2147483648) / 2147483648);
      for (let i = antre.length - 1; i > 0; i--) {
        const j = Math.floor(acak() * (i + 1));
        [antre[i], antre[j]] = [antre[j], antre[i]];
      }
      for (const [i, d] of antre.entries()) {
        pos.mati = i > antre.length / 3 && i < (2 * antre.length) / 3; // pengantar mati di tengah
        if (i % 10 === 0) {
          await jalankanPengantar(e.k, pos);
          nanti(e, i); // jeda ulang lewat
        }
        await intake(e.k, { pengirim: 'pos', badan: d });
      }
      pos.mati = false;
      nanti(e, 1000);
      await jalankanPengantar(e.k, pos);
      const v = await buatRingkasanHarian(e.k, '2031-03-24');
      await periksaM1(e.db);
      const km = (await e.db.query<{ n: number; m: number }>("SELECT count(*)::int n, count(*) FILTER (WHERE status = 'menunggu_asal')::int m FROM gb.kotak_masuk")).rows[0]!;
      const sl = (await e.db.query("SELECT lokasi_id, lot_id::text, jumlah::text FROM gb.saldo_lot ORDER BY 1, 2")).rows;
      const ringkasan = (await e.db.query<{ versi: number }>("SELECT versi FROM gb.ringkasan_harian WHERE tanggal_bisnis = '2031-03-24' ORDER BY versi")).rows;
      const st = await Promise.all(kiriman.map((k) => status(e.db, k.kiriman)));
      return { emas: await hashEmas(e.db), km, unik: docs.length + 4, sl, v, ringkasan, st, posSalinan: pos.salinan.size, keluar: (await e.db.query<{ n: number }>('SELECT count(*)::int n FROM gb.kotak_keluar')).rows[0]!.n };
    } finally {
      await e.tutup();
    }
  }

  it('kotak_masuk = dokumen unik; saldo dan hash emas sama untuk dua urutan acak; ringkasan v2 tanpa menghapus v1; POS 1 salinan', async () => {
    const x = await jalan(7);
    const y = await jalan(424242);
    expect(x.km).toEqual({ n: x.unik, m: 0 });
    expect(y.km).toEqual(x.km);
    expect(y.emas).toBe(x.emas);
    expect(y.sl).toEqual(x.sl);
    expect(y.st).toEqual(x.st);
    expect(x.st).toEqual(['Dikirim', 'Diterima', 'Dikirim', 'Diterima']);
    expect(x.v).toEqual({ versi: 2, baru: true });
    expect(x.ringkasan).toEqual([{ versi: 1 }, { versi: 2 }]);
    expect(x.posSalinan).toBe(x.keluar);
  });
});

describe('tanda_batas, prosedur pulih (G-S23), POS pulih (G-S30 bagian GB)', () => {
  it('G-S23: dokumen web terakhir hilang di klaster pulih terdeteksi dari tanda_batas; nomor tidak dipakai ulang; epoch naik; intake 503 selama pulih', async () => {
    const penyimpan = new PenyimpanMemori();
    const kerja = async (e: Lingkungan, lengkap: boolean) => {
      await simpanKeluarManual(e.k, { uuid: uuidDari('km-1'), oleh: 'sg1', outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-033', jumlah: '5' }] });
      if (lengkap) await simpanKeluarManual(e.k, { uuid: uuidDari('km-2'), oleh: 'sg1', outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-033', jumlah: '7' }] });
    };
    const asli = await siapkan();
    await kerja(asli, true);
    const tb = await tulisTandaBatas(asli.k, penyimpan);
    expect(tb.nomor.keluar_manual).toBe(2);
    await asli.tutup();
    // klaster hasil pulih (cadangan sebelum dokumen terakhir)
    const pulih = await siapkan();
    try {
      await kerja(pulih, false);
      await pulih.pemilik((db) => db.query("INSERT INTO gb.draf (draf_id, jenis, isi, pemilik, status) VALUES ($1, 'pemulihan', '{}', 'sys', 'berjalan')", [DRAF_PEMULIHAN]));
      await harapKode(intake(pulih.k, { pengirim: 'pos', badan: badanPos('permintaan', 1, { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-004', bahan_versi: 1, jumlah: '1', satuan_id: 'kg' }] }) }), 'PEMULIHAN');
      const h = await pulih.pemilik((db) => pulihkanGb(db, pulih.k, penyimpan, { alasan: 'uji pulih', nomor_terakhir_pos: { kiriman: 9 } }));
      expect(h.epoch).toBe(2);
      expect(h.hilang).toEqual({ keluar_manual: [2] });
      expect(h.baris_buku_mutasi_hilang).toBe(1);
      expect(h.nomor_awal_epoch).toMatchObject({ keluar_manual: 3, kiriman: 10 });
      expect(await penyimpan.daftar('epoch/')).toEqual(['epoch/2.json']);
      const r = await simpanKeluarManual(pulih.k, { uuid: uuidDari('km-3'), oleh: 'sg1', outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-033', jumlah: '1' }] });
      expect(r.nomor).toBe(3);
      expect((await pulih.db.query('SELECT epoch_pengirim::int e FROM gb.dokumen WHERE uuid = $1', [r.uuid])).rows).toEqual([{ e: 2 }]);
      expect((await intake(pulih.k, { pengirim: 'pos', badan: badanPos('permintaan', 1, { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-004', bahan_versi: 1, jumlah: '1', satuan_id: 'kg' }] }) })).epoch_penerima).toBe(2);
      // pengantar membawa X-Nomor-Awal-Epoch setelah pemulihan
      const p = await alurKirim(pulih, 'pulih', 2, 'BHN-015', '1', 'pcs');
      const pos = new PosTiruan();
      await jalankanPengantar(pulih.k, pos);
      expect(JSON.parse(pos.salinan.get(p.kiriman)!.header['X-Nomor-Awal-Epoch']!)).toMatchObject({ kiriman: 10 });
      expect(pos.salinan.get(p.kiriman)!.nomor).toBe(10);
      // pulih kedua: epoch dari prefiks bucket bila lebih tinggi
      await penyimpan.tulis('epoch/5.json', '{}');
      expect((await pulih.pemilik((db) => pulihkanGb(db, pulih.k, penyimpan, { alasan: 'lagi' }))).epoch).toBe(6);
    } finally {
      await pulih.tutup();
    }
  });

  it('G-S30: POS pulih dengan epoch naik + nomor_awal_epoch → nomor_berurutan maju; nomor dipakai ulang tanpa naik epoch → nomor_ganda', async () => {
    const e = await siapkan();
    try {
      const isi = { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-004', bahan_versi: 1, jumlah: '1', satuan_id: 'kg' }] };
      for (let n = 101; n <= 103; n++) await intake(e.k, { pengirim: 'pos', badan: badanPos('permintaan', n, isi, { label: `e1-${n}` }) });
      // epoch 1 awal: nomor_awal_epoch 101
      await e.pemilik((db) => db.query(`UPDATE gb.epoch_mitra SET nomor_awal_epoch = '{"permintaan": 101}' WHERE mitra = 'pos'`));
      // POS pulih: 104-105 hilang, epoch 2 mulai 106
      const r = await intake(e.k, { pengirim: 'pos', badan: badanPos('permintaan', 106, isi, { label: 'e2-106', epoch: 2 }), nomor_awal_epoch: { permintaan: 106 } });
      expect(r.nomor_berurutan.permintaan).toBe(106);
      const r2 = await intake(e.k, { pengirim: 'pos', badan: badanPos('permintaan', 107, isi, { label: 'e2-107', epoch: 2 }) });
      expect(r2.nomor_berurutan.permintaan).toBe(107);
      // POS lain kali memakai ulang 107 di epoch 2 tanpa naik epoch
      const g = await intake(e.k, { pengirim: 'pos', badan: badanPos('permintaan', 107, isi, { label: 'e2-107-ulang', epoch: 2 }) });
      expect(g).toMatchObject({ status: 'diterima', tanda: ['nomor_ganda'] });
    } finally {
      await e.tutup();
    }
  });
  it('G-S30 variasi: rekonsiliasi (GB sebagai pengirim ke POS) lebih dulu tidak memakan epoch POS sebagai pengirim; epoch penerima tidak turun', async () => {
    const e = await siapkan();
    try {
      const isi = { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-004', bahan_versi: 1, jumlah: '1', satuan_id: 'kg' }] };
      for (let n = 1; n <= 3; n++) await intake(e.k, { pengirim: 'pos', badan: badanPos('permintaan', n, isi, { label: `v-e1-${n}` }) });
      // POS pulih ke epoch 2; GB merekonsiliasi lebih dulu (POS = penerima)
      const pos = new PosTiruan();
      pos.epoch = 2;
      await rekonsiliasi(e.k, pos);
      const r = await intake(e.k, { pengirim: 'pos', badan: badanPos('permintaan', 6, isi, { label: 'v-e2-6', epoch: 2 }), nomor_awal_epoch: { permintaan: 6 } });
      expect(r.nomor_berurutan.permintaan).toBe(6);
      expect((await intake(e.k, { pengirim: 'pos', badan: badanPos('permintaan', 7, isi, { label: 'v-e2-7', epoch: 2 }) })).nomor_berurutan.permintaan).toBe(7);
      // epoch penerima tidak pernah turun
      pos.epoch = 1;
      await rekonsiliasi(e.k, pos);
      expect((await e.db.query("SELECT epoch::int e FROM gb.epoch_penerima WHERE mitra = 'pos'")).rows).toEqual([{ e: 2 }]);
      // epoch sama, peta awal datang belakangan (header pertama hilang) → tetap dipakai
      await intake(e.k, { pengirim: 'pos-b', badan: { ...badanPos('permintaan', 10, isi, { label: 'b-10', epoch: 3 }), pengirim: 'pos-b' } });
      const b = await intake(e.k, { pengirim: 'pos-b', badan: { ...badanPos('permintaan', 11, isi, { label: 'b-11', epoch: 3 }), pengirim: 'pos-b' }, nomor_awal_epoch: { permintaan: 10 } });
      expect(b.nomor_berurutan.permintaan).toBe(11);
    } finally {
      await e.tutup();
    }
  });
});

