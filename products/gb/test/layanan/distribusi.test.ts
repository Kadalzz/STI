/**
 * Alur POS↔GB 6a (GB-RINCI 3.3-3.7, 5.a; tugas 17a, 17-21, 23): POS tiruan = pemanggil
 * `intake`; GB tidak membaca data POS. Skenario G-S3..G-S10, G-S18, G-S19 (6a),
 * G-S29, G-S31, G-S32 dan balapan 4.8 berurutan.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { balikKiriman, balikTerimaRetur, balikVerifikasi, kirim, koreksiKeputusan, putuskanUsulan, putusPermintaan, tandaiTerlambat, terimaRetur, verifikasiSelisih } from '../../src/layanan/distribusi.ts';
import { catatWaste, simpanKeluarManual } from '../../src/layanan/gudang.ts';
import { simpanVendor } from '../../src/layanan/induk.ts';
import { intake } from '../../src/layanan/intake.ts';
import { simpanBerkas } from '../../src/layanan/pengadaan.ts';
import { LOT, badanPos, harapKode, mutasi, periksaM1, saldo, saldoBahan, siapkan, status, uuidBaru, uuidDari, type Lingkungan } from './bantu.ts';

let e: Lingkungan;
let nomor = 100;
beforeAll(async () => {
  e = await siapkan();
});
afterAll(() => e.tutup());

const masuk = (badan: unknown, o: { nomor_awal_epoch?: Record<string, number> } = {}) => intake(e.k, { pengirim: 'pos', badan, ...o });

async function permintaan(item: Array<[bahan: string, jumlah: string, satuan: string]>, outlet = 'OUT-P') {
  const b = badanPos('permintaan', ++nomor, { outlet_id: outlet, item: item.map(([bahan_id, jumlah, satuan_id]) => ({ bahan_id, bahan_versi: 1, jumlah, satuan_id })) });
  await masuk(b);
  return b.uuid;
}

async function putus(p: string, jumlah: string[], alasan?: string) {
  const u = uuidBaru('kp');
  await putusPermintaan(e.k, { uuid: u, oleh: 'kg1', permintaan_uuid: p, item: jumlah.map((j, i) => ({ permintaan_baris: i + 1, jumlah_kirim: j, alasan: alasan ?? null })) });
  return u;
}

async function kirimSemua(kp: string, jumlah: string[]) {
  const u = uuidBaru('ki');
  const r = await kirim(e.k, { uuid: u, oleh: 'sg1', keputusan_uuid: kp, item: jumlah.map((j, i) => ({ keputusan_baris: i + 1, jumlah: j })) });
  return r;
}

function terima(kiriman: string, item: Array<[bahan: string, jumlah: string, satuan: string]>, o: { diterima_pada?: string; membalik?: string; label?: string; tanggal?: string } = {}) {
  return badanPos('terima_kiriman', ++nomor, {
    kiriman_uuid: kiriman, outlet_id: 'OUT-P', diterima_pada: o.diterima_pada ?? '2031-03-25T05:00:00.000Z',
    item: item.map(([bahan_id, j, satuan_id]) => ({ bahan_id, bahan_versi: 1, jumlah_diterima: j, satuan_id })),
  }, { membalik: o.membalik ?? null, label: o.label, tanggal: o.tanggal });
}

async function sisaDp(kiriman: string): Promise<string> {
  return (await e.db.query<{ s: string }>('SELECT coalesce(sum(sisa), 0)::numeric(18,3)::text s FROM gb.sisa_dp WHERE kiriman_uuid = $1', [kiriman])).rows[0]!.s;
}

describe('intake inti (5.a, tugas 17a)', () => {
  it('G-S3: permintaan sama 3× urutan acak → 1 baris kotak_masuk, 1 dokumen; respons memuat nomor_berurutan', async () => {
    const docs = [1, 2, 3].map((i) => badanPos('permintaan', 10 + i, { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-004', bahan_versi: 1, jumlah: '1', satuan_id: 'kg' }] }, { label: `gs3-${i}` }));
    const urutan = [2, 0, 1, 0, 2, 1, 1, 2, 0]; // tetap, "acak"
    const hasil = [];
    for (const i of urutan) hasil.push(await masuk(docs[i]!));
    expect(hasil.map((h) => h.status)).toEqual(['diterima', 'diterima', 'diterima', 'duplikat', 'duplikat', 'duplikat', 'duplikat', 'duplikat', 'duplikat']);
    const n = await e.db.query<{ n: number }>("SELECT count(*)::int n FROM gb.kotak_masuk WHERE dokumen_uuid = ANY($1::uuid[])", [`{${docs.map((d) => d.uuid).join(',')}}`]);
    expect(n.rows[0]!.n).toBe(3);
    expect(hasil.at(-1)!.nomor_terakhir.permintaan).toBe(13);
    expect(hasil.at(-1)!.nomor_berurutan.permintaan).toBe(0); // 1..10 belum pernah datang
    expect(hasil.at(-1)!.epoch_penerima).toBe(1);
    expect(await status(e.db, docs[0]!.uuid)).toBe('Diajukan');
  });

  it('409 KONFLIK_ISI (audit dua hash), 422 VERSI_MAYOR, 422 JENIS_TIDAK_DIKENAL, 400 BENTUK_RUSAK (termasuk pengirim badan ≠ token); minor baru → versi_baru', async () => {
    const b = badanPos('permintaan', 50, { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-004', bahan_versi: 1, jumlah: '1', satuan_id: 'kg' }] }, { label: 'konflik' });
    await masuk(b);
    await harapKode(masuk({ ...b, isi: { ...b.isi, item: [{ bahan_id: 'BHN-004', bahan_versi: 1, jumlah: '2', satuan_id: 'kg' }] } }), 'KONFLIK_ISI');
    const a = await e.db.query<{ d: { detail: { hash_lama: string; hash_baru: string } } }>("SELECT detail d FROM gb.audit_log WHERE objek = $1 AND kode = 'KONFLIK_ISI'", [b.uuid]);
    expect(a.rows[0]!.d.detail.hash_lama).not.toBe(a.rows[0]!.d.detail.hash_baru);
    await harapKode(masuk(badanPos('permintaan', 51, b.isi, { versi: '2.0.0', label: 'mayor' })), 'VERSI_MAYOR');
    await harapKode(masuk({ ...badanPos('permintaan', 52, b.isi, { label: 'jenis' }), jenis: 'kiriman' }), 'JENIS_TIDAK_DIKENAL');
    await harapKode(intake(e.k, { pengirim: 'pos-lain', badan: badanPos('permintaan', 53, b.isi, { label: 'pengirim' }) }), 'BENTUK_RUSAK'); // badan.pengirim ≠ token (5.a)
    await harapKode(masuk({ ...badanPos('permintaan', 54, b.isi, { label: 'rusak' }), uuid: 'bukan-uuid' }), 'BENTUK_RUSAK');
    // field tambahan + minor lebih baru: disimpan, bertanda, field tambahan tidak ikut hash
    const baru = { ...badanPos('permintaan', 55, b.isi, { versi: '1.4.0', label: 'minor' }), field_baru: 'x' };
    expect((await masuk(baru)).tanda).toEqual(['versi_baru']);
    expect((await masuk({ ...baru, field_baru: 'y' })).status).toBe('duplikat');
  });

  it('tidak pernah ditolak karena: bahan/outlet tak dikenal, konversi gagal, nonaktif, nomor ganda (bertanda + antrean)', async () => {
    const r = await masuk(badanPos('permintaan', 60, {
      outlet_id: 'OUT-9', item: [
        { bahan_id: 'BHN-999', bahan_versi: 1, jumlah: '1', satuan_id: 'pcs' },
        { bahan_id: 'BHN-015', bahan_versi: 1, jumlah: '1', satuan_id: 'karung' },
        { bahan_id: 'BHN-007', bahan_versi: 2, jumlah: '1', satuan_id: 'ml' },
      ],
    }, { label: 'aneh' }));
    expect(r.tanda).toEqual(['bahan_tak_dikenal', 'ditandai_nonaktif', 'konversi_gagal', 'outlet_tak_dikenal']);
    const id = await e.db.query("SELECT dikenal_dari FROM gb.id_outlet WHERE outlet_id = 'OUT-9'");
    expect(id.rows).toEqual([{ dikenal_dari: 'rujukan_intake' }]);
    const butir = await e.db.query('SELECT bahan_id, bahan_dilaporkan, jumlah_dasar::text j FROM gb.permintaan_item WHERE dokumen_uuid = $1 ORDER BY baris', [r.uuid]);
    expect(butir.rows).toEqual([
      { bahan_id: null, bahan_dilaporkan: 'BHN-999', j: null }, { bahan_id: 'BHN-015', bahan_dilaporkan: null, j: null }, { bahan_id: 'BHN-007', bahan_dilaporkan: null, j: '1.000' },
    ]);
    // nomor 60 dipakai ulang uuid lain (POS pulih tanpa naik epoch) → 200, nomor_ganda, antrean
    const g = await masuk(badanPos('permintaan', 60, { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-004', bahan_versi: 1, jumlah: '1', satuan_id: 'kg' }] }, { label: 'ganda' }));
    expect(g).toMatchObject({ status: 'diterima', tanda: ['nomor_ganda'] });
    const antre = await e.db.query("SELECT isi ->> 'sebab' s FROM gb.pekerjaan WHERE isi ->> 'dokumen_uuid' = $1", [g.uuid]);
    expect(antre.rows).toEqual([{ s: 'nomor_ganda' }]);
    // outlet versi ganda
    const o1 = await masuk(badanPos('outlet', 10, { outlet_id: 'OUT-4', versi: 1, nama: 'Empat', badan_usaha: 'BU-1', alamat_kirim: 'x', aktif: true }, { label: 'o1' }));
    const o2 = await masuk(badanPos('outlet', 11, { outlet_id: 'OUT-4', versi: 1, nama: 'Empat B', badan_usaha: 'BU-1', alamat_kirim: 'y', aktif: true }, { label: 'o2' }));
    expect([o1.tanda, o2.tanda]).toEqual([[], ['versi_ganda']]);
  });

  it('efek gagal → dokumen tetap disimpan bertanda efek_gagal + antrean (SAVEPOINT); rujukan_asing tidak diterapkan', async () => {
    const p = await permintaan([['BHN-004', '1', 'kg']]);
    // terima_kiriman merujuk dokumen yang bukan kiriman: efek gagal di savepoint
    const r = await masuk(terima(p, [['BHN-004', '1', 'kg']], { label: 'efek-gagal' }));
    expect(r.tanda).toContain('efek_gagal');
    expect((await e.db.query('SELECT 1 FROM gb.dokumen WHERE uuid = $1', [r.uuid])).rows).toHaveLength(1);
    expect(await mutasi(e.db, r.uuid)).toEqual([]);
    // pembalik permintaan yang merujuk dokumen jenis lain
    const kp = await putus(p, ['1000']);
    const asing = await masuk(badanPos('permintaan', ++nomor, { outlet_id: 'OUT-P' }, { membalik: kp, label: 'asing' }));
    expect(asing.tanda).toEqual(['rujukan_asing']);
    expect(await status(e.db, kp)).toBe('Diputuskan');
  });
});

describe('keputusan dan kiriman (3.3, 3.4)', () => {
  it('G-S4: 3 butir → putus penuh → kirim → terima lengkap → Diterima; stok turun; selisih 0; keduanya terbit', async () => {
    const p = await permintaan([['BHN-015', '10', 'pcs'], ['BHN-013', '1', 'dus'], ['BHN-009', '0.5', 'kg']]);
    const kp = await putus(p, ['10', '12000', '500']);
    const awal = await saldoBahan(e.db, 'BHN-013');
    const k1 = await kirimSemua(kp, ['10', '12000', '500']);
    expect(await status(e.db, p)).toBe('Selesai');
    expect(await saldoBahan(e.db, 'BHN-013')).toBe((Number(awal) - 12000).toFixed(3));
    expect(await sisaDp(k1.uuid)).toBe('12510.000');
    const r = await masuk(terima(k1.uuid, [['BHN-015', '10', 'pcs'], ['BHN-013', '1', 'dus'], ['BHN-009', '500', 'g']]));
    expect(r.tanda).toEqual([]);
    expect(await status(e.db, k1.uuid)).toBe('Diterima');
    expect(await sisaDp(k1.uuid)).toBe('0.000');
    const keluar = await e.db.query<{ jenis: string }>('SELECT jenis FROM gb.kotak_keluar WHERE dokumen_uuid IN ($1, $2) ORDER BY id', [kp, k1.uuid]);
    expect(keluar.rows.map((x) => x.jenis)).toEqual(['keputusan_permintaan', 'kiriman']);
    await periksaM1(e.db);
  });

  it('G-S5 + G-S31 + G-S19 (6a): ≤ saldo, tanpa reservasi, dua keputusan → satu, kirim sebisanya, koreksi pengganti terbit', async () => {
    const p = await permintaan([['BHN-005', '100', 'ml']]);
    await harapKode(putusPermintaan(e.k, { uuid: uuidBaru(), oleh: 'sg1', permintaan_uuid: p, item: [{ permintaan_baris: 1, jumlah_kirim: '50', alasan: 'x' }] }), 'IZIN');
    await harapKode(putusPermintaan(e.k, { uuid: uuidBaru(), oleh: 'ap1', permintaan_uuid: p, item: [{ permintaan_baris: 1, jumlah_kirim: '50', alasan: 'x' }] }), 'IZIN');
    await harapKode(putusPermintaan(e.k, { uuid: uuidBaru(), oleh: 'kg1', permintaan_uuid: p, item: [{ permintaan_baris: 1, jumlah_kirim: '100' }] }), 'STOK_KURANG');
    await harapKode(putusPermintaan(e.k, { uuid: uuidBaru(), oleh: 'kg1', permintaan_uuid: p, item: [{ permintaan_baris: 1, jumlah_kirim: '50' }] }), 'ALASAN_WAJIB');
    const kp = await putus(p, ['50'], 'saldo hanya 50');
    expect(await saldo(e.db, LOT('L-005-A'))).toBe('50.000'); // tanpa reservasi
    await harapKode(putus(p, ['10'], 'x'), 'STATUS_TIDAK_SAH'); // G-S31 berurutan
    // lot habis sebagian sebelum kirim → kirim sebisanya
    await simpanKeluarManual(e.k, { uuid: uuidBaru(), oleh: 'sg1', outlet_id: 'OUT-2', item: [{ bahan_id: 'BHN-005', jumlah: '20' }] });
    await harapKode(kirimSemua(kp, ['51']), 'MELEBIHI_SISA');
    const k1 = await kirimSemua(kp, ['50']);
    expect(k1.kurang).toEqual([{ keputusan_baris: 1, kurang: '20.000' }]);
    expect(await status(e.db, p)).toBe('Dalam kiriman');
    // kirim vs koreksi (berurutan): koreksi di bawah Σ kiriman ditolak; = Σ kiriman lulus
    await harapKode(koreksiKeputusan(e.k, { uuid: uuidBaru(), oleh: 'kg1', keputusan_uuid: kp, permintaan_uuid: p, alasan: 'stok habis', item: [{ permintaan_baris: 1, jumlah_kirim: '20', alasan: 'stok habis' }] }), 'STATUS_TIDAK_SAH');
    const ganti = uuidBaru('kp');
    const r = await koreksiKeputusan(e.k, { uuid: ganti, oleh: 'kg1', keputusan_uuid: kp, permintaan_uuid: p, alasan: 'stok habis', item: [{ permintaan_baris: 1, jumlah_kirim: '30', alasan: 'stok habis' }] });
    expect(await status(e.db, kp)).toBe('Dikoreksi');
    expect(await status(e.db, p)).toBe('Selesai');
    const keluar = await e.db.query<{ dokumen_uuid: string }>('SELECT dokumen_uuid::text FROM gb.kotak_keluar WHERE dokumen_uuid IN ($1, $2)', [r.pembalik, ganti]);
    expect(keluar.rows).toHaveLength(2);
    await harapKode(kirimSemua(kp, ['1']), 'STATUS_TIDAK_SAH'); // keputusan lama tidak aktif
  });

  it('G-S9: kirim 40 BHN-015 → tiga butir berurutan 15, 20, 5 (FEFO)', async () => {
    // lot A/B/C 15/20/30 di DB ini; G-S4 mengambil 10 dari A
    await simpanKeluarManual(e.k, { uuid: uuidBaru(), oleh: 'sg1', outlet_id: 'OUT-2', item: [{ bahan_id: 'BHN-015', jumlah: '0' }] }).catch(() => undefined);
    const sisaA = Number(await saldo(e.db, LOT('L-015-A')));
    const p = await permintaan([['BHN-015', '40', 'pcs']]);
    const kp = await putus(p, ['40']);
    const k1 = await kirimSemua(kp, ['40']);
    const butir = await e.db.query<{ lot_id: string; j: string }>('SELECT lot_id::text, jumlah_dasar::text j FROM gb.kiriman_item WHERE dokumen_uuid = $1 ORDER BY baris', [k1.uuid]);
    expect(butir.rows).toEqual([
      { lot_id: LOT('L-015-A'), j: sisaA.toFixed(3) }, { lot_id: LOT('L-015-B'), j: '20.000' }, { lot_id: LOT('L-015-C'), j: (40 - sisaA - 20).toFixed(3) },
    ]);
    // R5b: terima 32 → isi baris berurutan
    const r = await masuk(terima(k1.uuid, [['BHN-015', '32', 'pcs']]));
    const dp = await e.db.query<{ lot_id: string; sisa: string }>('SELECT lot_id::text, sisa::text FROM gb.sisa_dp WHERE kiriman_uuid = $1 ORDER BY lot_id', [k1.uuid]);
    expect(dp.rows.reduce((a, x) => a + Number(x.sisa), 0)).toBe(8);
    expect(await status(e.db, k1.uuid)).toBe('Ada selisih');
    expect(r.tanda).toEqual([]);
  });

  it('dua kiriman berebut lot (berurutan): yang kedua kirim sebisanya, yang ketiga STOK_KURANG; balik kiriman terbit', async () => {
    const p1 = await permintaan([['BHN-016', '1500', 'g']]);
    const p2 = await permintaan([['BHN-016', '1500', 'g']]);
    const kp1 = await putus(p1, ['1500']);
    const kp2 = await putus(p2, ['1500']); // tanpa reservasi: keduanya ≤ saldo 2000
    await kirimSemua(kp1, ['1500']);
    const k2 = await kirimSemua(kp2, ['1500']);
    expect(k2.kurang).toEqual([{ keputusan_baris: 1, kurang: '1000.000' }]);
    await harapKode(kirimSemua(kp2, ['1000']), 'STOK_KURANG');
    expect(await saldo(e.db, LOT('L-016-A'))).toBe('0.000');
    await harapKode(balikKiriman(e.k, { uuid: k2.uuid, oleh: 'sg1' }), 'IZIN');
    const b = await balikKiriman(e.k, { uuid: k2.uuid, oleh: 'kg1' });
    expect(await saldo(e.db, LOT('L-016-A'))).toBe('500.000');
    expect(await sisaDp(k2.uuid)).toBe('0.000');
    expect((await e.db.query('SELECT 1 FROM gb.kotak_keluar WHERE dokumen_uuid = $1', [b.uuid])).rows).toHaveLength(1);
    await harapKode(balikKiriman(e.k, { uuid: k2.uuid, oleh: 'kg1' }), 'SUDAH_DIBALIK');
    // terima untuk kiriman yang sudah dibalik: disimpan, diterapkan 0, tanda
    const t = await masuk(terima(k2.uuid, [['BHN-016', '500', 'g']]));
    expect(t.tanda).toEqual(['kelebihan', 'kiriman_dibalik']);
    await periksaM1(e.db);
  });
});

describe('terima aditif, verifikasi selisih, M8 (3.5, 3.7)', () => {
  it('G-S6: kirim 50, terima 40 → Ada selisih, sisa DP 10; tulis lepas = penyesuaian −10 di DP; kasus kedua diterima = dalam_perjalanan −10', async () => {
    for (const [bahan, hasil, jenisMutasi] of [['BHN-026', 'tulis_lepas', 'penyesuaian'], ['BHN-021', 'diterima', 'dalam_perjalanan']] as const) {
      const p = await permintaan([[bahan, '50', 'g']]);
      const k1 = await kirimSemua(await putus(p, ['50']), ['50']);
      await masuk(terima(k1.uuid, [[bahan, '40', 'g']]));
      expect(await status(e.db, k1.uuid)).toBe('Ada selisih');
      expect(await sisaDp(k1.uuid)).toBe('10.000');
      const lot = (await e.db.query<{ l: string }>('SELECT lot_id::text l FROM gb.kiriman_item WHERE dokumen_uuid = $1', [k1.uuid])).rows[0]!.l;
      await harapKode(verifikasiSelisih(e.k, { uuid: uuidBaru(), oleh: 'kg1', kiriman_uuid: k1.uuid, item: [] }), 'BENTUK_RUSAK');
      const v = uuidBaru('vs');
      await verifikasiSelisih(e.k, { uuid: v, oleh: 'kg1', kiriman_uuid: k1.uuid, item: [{ bahan_id: bahan, lot_id: lot, hasil, alasan: 'hilang di jalan' }] });
      expect(await mutasi(e.db, v)).toEqual([{ jenis_mutasi: jenisMutasi, lokasi_id: 'DP', lot_id: lot, jumlah: '-10.000' }]);
      expect(await sisaDp(k1.uuid)).toBe('0.000');
      expect(await status(e.db, k1.uuid)).toBe('Terverifikasi');
      if (hasil === 'diterima') {
        await harapKode(balikVerifikasi(e.k, { uuid: v, oleh: 'kg1' }), 'PEMBUAT_SAMA');
        const b = await balikVerifikasi(e.k, { uuid: v, oleh: 'ow1' });
        expect(b.status_kiriman).toBe('Ada selisih');
        expect(await sisaDp(k1.uuid)).toBe('10.000');
      }
    }
    await periksaM1(e.db);
  });

  it('G-S7 + G-S32: tanpa terima lewat batas → Terlambat; verifikasi diterima → sisa DP 0; terima telat seluruhnya kelebihan (antrean)', async () => {
    const p = await permintaan([['BHN-008', '100', 'g'], ['BHN-011', '100', 'g']]);
    const k1 = await kirimSemua(await putus(p, ['100', '100']), ['100', '100']);
    const kOther = await kirimSemua(await putus(await permintaan([['BHN-011', '50', 'g']]), ['50']), ['50']);
    e.setJam('2031-03-26T04:00:00.000Z'); // +25 jam
    try {
      const terlambat = await tandaiTerlambat(e.k);
      expect(terlambat).toEqual(expect.arrayContaining([k1.uuid, kOther.uuid]));
      expect(await status(e.db, k1.uuid)).toBe('Terlambat');
      // G-S7: terima telat untuk kOther tetap diterima, tanda telat, aditif
      const t7 = await masuk(terima(kOther.uuid, [['BHN-011', '50', 'g']], { diterima_pada: '2031-03-26T03:20:00.000Z' }));
      expect(t7.tanda).toEqual(['telat']);
      expect(await status(e.db, kOther.uuid)).toBe('Diterima');
      // G-S32
      const lot = await e.db.query<{ bahan_id: string; lot_id: string }>('SELECT bahan_id, lot_id::text FROM gb.kiriman_item WHERE dokumen_uuid = $1 ORDER BY baris', [k1.uuid]);
      await verifikasiSelisih(e.k, {
        uuid: uuidBaru('vs'), oleh: 'ow1', kiriman_uuid: k1.uuid,
        item: lot.rows.map((l) => ({ bahan_id: l.bahan_id, lot_id: l.lot_id, hasil: 'diterima' as const, alasan: 'outlet konfirmasi lisan' })),
      });
      expect(await sisaDp(k1.uuid)).toBe('0.000');
      const telat = await masuk(terima(k1.uuid, [['BHN-008', '100', 'g'], ['BHN-011', '100', 'g']], { diterima_pada: '2031-03-26T03:30:00.000Z' }));
      expect(telat.tanda).toEqual(['kelebihan', 'telat']);
      const b = await e.db.query<{ a: string; l: string }>('SELECT sum(jumlah_diterapkan)::text a, sum(jumlah_kelebihan)::text l FROM gb.terima_kiriman_item WHERE dokumen_uuid = $1', [telat.uuid]);
      expect(b.rows[0]).toEqual({ a: '0.000', l: '200.000' });
      expect(await status(e.db, k1.uuid)).toBe('Terverifikasi');
      expect(await sisaDp(k1.uuid)).toBe('0.000'); // M8
    } finally {
      e.setJam('2031-03-25T03:00:00.000Z');
    }
  });

  it('G-S18: pembalik terima tiba sebelum asal → menunggu_asal; saldo akhir = urutan normal; terima sebelum kiriman (ketik ulang)', async () => {
    const p = await permintaan([['BHN-012', '10', 'pcs']]);
    const kp = await putus(p, ['20']);
    const k1 = await kirimSemua(kp, ['10']);
    const asal = terima(k1.uuid, [['BHN-012', '10', 'pcs']], { label: 'gs18-asal' });
    const balik = terima(k1.uuid, [['BHN-012', '10', 'pcs']], { label: 'gs18-balik', membalik: asal.uuid });
    const r1 = await masuk(balik);
    expect(r1.menunggu_asal).toBe(true);
    expect((await e.db.query("SELECT status FROM gb.kotak_masuk WHERE dokumen_uuid = $1", [balik.uuid])).rows).toEqual([{ status: 'menunggu_asal' }]);
    await masuk(asal);
    expect((await e.db.query("SELECT status FROM gb.kotak_masuk WHERE dokumen_uuid = $1", [balik.uuid])).rows).toEqual([{ status: 'diproses' }]);
    expect(await sisaDp(k1.uuid)).toBe('10.000'); // sama dengan asal lalu pembalik
    expect(await status(e.db, k1.uuid)).toBe('Dikirim');
    // terima datang sebelum kiriman ada (GB dipulihkan; KG ketik ulang kiriman dengan uuid asli)
    const kiUlang = uuidDari('kiriman-ketik-ulang');
    const tUlang = await masuk(terima(kiUlang, [['BHN-012', '10', 'pcs']], { label: 'ketik-ulang' }));
    expect(tUlang.menunggu_asal).toBe(true);
    await kirim(e.k, { uuid: kiUlang, oleh: 'sg1', keputusan_uuid: kp, item: [{ keputusan_baris: 1, jumlah: '10' }] });
    expect(await status(e.db, kiUlang)).toBe('Diterima');
    expect(await sisaDp(kiUlang)).toBe('0.000');
    await periksaM1(e.db);
  });
});

describe('retur, usulan, pembatalan pengirim (3.3, 3.6, 3.12)', () => {
  it('G-S10: retur 5 dikirim 3× → 1 retur; terima fisik 4 di lot asal; Tidak lengkap; terima_retur terbit', async () => {
    const lot = LOT('L-013-A');
    const awal = Number(await saldo(e.db, lot));
    const r = badanPos('retur', ++nomor, { outlet_id: 'OUT-P', alasan: 'berlebih', kiriman_uuid: null, item: [{ bahan_id: 'BHN-013', lot_id: lot, kedaluwarsa: '2031-03-28', jumlah: '5', satuan_id: 'ml' }] });
    for (let i = 0; i < 3; i++) await masuk(r);
    expect((await e.db.query('SELECT count(*)::int n FROM gb.kotak_masuk WHERE dokumen_uuid = $1', [r.uuid])).rows).toEqual([{ n: 1 }]);
    expect(await status(e.db, r.uuid)).toBe('Menunggu hitung');
    const t = uuidBaru('tr');
    const h = await terimaRetur(e.k, { uuid: t, oleh: 'sg1', retur_uuid: r.uuid, item: [{ retur_baris: 1, jumlah_fisik: '4' }] });
    expect(h).toMatchObject({ status_retur: 'Tidak lengkap', lot: [lot] });
    expect(Number(await saldo(e.db, lot))).toBe(awal + 4);
    const b = await e.db.query('SELECT jumlah_dikirim::text d, jumlah_fisik::text f FROM gb.terima_retur_item WHERE dokumen_uuid = $1', [t]);
    expect(b.rows).toEqual([{ d: '5.000', f: '4.000' }]);
    expect((await e.db.query("SELECT jenis FROM gb.kotak_keluar WHERE dokumen_uuid = $1", [t])).rows).toEqual([{ jenis: 'terima_retur' }]);
    await harapKode(terimaRetur(e.k, { uuid: uuidBaru(), oleh: 'sg1', retur_uuid: r.uuid, item: [{ retur_baris: 1, jumlah_fisik: '4' }] }), 'STATUS_TIDAK_SAH');
  });

  it('G-S29: lot tak dikenal → lot baru, kedaluwarsa wajib dari label; pembalik terbit; lot terpakai → STOK_KURANG + antrean', async () => {
    const r = badanPos('retur', ++nomor, { outlet_id: 'OUT-P', alasan: 'salah_kirim', kiriman_uuid: null, item: [{ bahan_id: 'BHN-025', lot_id: uuidDari('lot-pos'), kedaluwarsa: '2031-04-01', jumlah: '1', satuan_id: 'dus' }] });
    await masuk(r);
    await harapKode(terimaRetur(e.k, { uuid: uuidBaru(), oleh: 'sg1', retur_uuid: r.uuid, item: [{ retur_baris: 1, jumlah_fisik: '12000' }] }), 'BENTUK_RUSAK');
    const t = uuidBaru('tr');
    const h = await terimaRetur(e.k, { uuid: t, oleh: 'sg1', retur_uuid: r.uuid, item: [{ retur_baris: 1, jumlah_fisik: '12000', kedaluwarsa: '2031-03-30' }] });
    expect(h.status_retur).toBe('Diterima');
    expect(h.lot[0]).not.toBe(uuidDari('lot-pos'));
    // simpan → balik → simpan pengganti lulus (tanpa indeks "satu aktif")
    await harapKode(balikTerimaRetur(e.k, { uuid: t, oleh: 'sg1' }), 'IZIN');
    const b = await balikTerimaRetur(e.k, { uuid: t, oleh: 'ow1' });
    expect((await e.db.query('SELECT 1 FROM gb.kotak_keluar WHERE dokumen_uuid = $1', [b.uuid])).rows).toHaveLength(1);
    expect(await status(e.db, r.uuid)).toBe('Menunggu hitung');
    const t2 = uuidBaru('tr');
    await terimaRetur(e.k, { uuid: t2, oleh: 'sg1', retur_uuid: r.uuid, item: [{ retur_baris: 1, jumlah_fisik: '12000', kedaluwarsa: '2031-03-30' }] });
    const lot2 = (await e.db.query<{ l: string }>('SELECT lot_id::text l FROM gb.terima_retur_item WHERE dokumen_uuid = $1', [t2])).rows[0]!.l;
    const foto = uuidBaru('berkas');
    await simpanBerkas(e.k, { oleh: 'sg1', berkas_id: foto, sha256: 'c'.repeat(64), kunci_bucket: `foto/${foto}`, tertunda: false });
    await catatWaste(e.k, { uuid: uuidBaru(), oleh: 'sg1', alasan: 'tumpah', berkas_foto: foto, item: [{ bahan_id: 'BHN-025', jumlah: '1', lot_id: lot2 }] });
    await harapKode(balikTerimaRetur(e.k, { uuid: t2, oleh: 'ow1' }), 'STOK_KURANG');
    expect((await e.db.query("SELECT 1 FROM gb.pekerjaan WHERE isi ->> 'dokumen_uuid' = $1", [t2])).rows).toHaveLength(1);
  });

  it('G-S17 (bagian): usulan_data 3× → 1 usulan; tolak beralasan; setujui → versi vendor membawa usulan_uuid dan terbit', async () => {
    const u = badanPos('usulan_data', ++nomor, { outlet_id: 'OUT-P', tipe: 'vendor', usulan: { nama: 'Vendor Baru' }, alasan: 'lebih murah' });
    for (let i = 0; i < 3; i++) await masuk(u);
    expect(await status(e.db, u.uuid)).toBe('Baru');
    await harapKode(simpanVendor(e.k, { uuid: uuidBaru(), oleh: 'ap1', vendor_id: 'VND-8', kode: 'V008', nama: 'Vendor Baru', npwp: null, kirim_ke: 'gudang', termin_default_hari: 7, aktif: true, usulan_uuid: u.uuid }), 'STATUS_TIDAK_SAH');
    await harapKode(putuskanUsulan(e.k, 'setujui', { uuid: u.uuid, oleh: 'kg1' }), 'IZIN');
    await putuskanUsulan(e.k, 'setujui', { uuid: u.uuid, oleh: 'ap1' });
    const v = uuidBaru('vendor');
    await simpanVendor(e.k, { uuid: v, oleh: 'ap1', vendor_id: 'VND-8', kode: 'V008', nama: 'Vendor Baru', npwp: null, kirim_ke: 'gudang', termin_default_hari: 7, aktif: true, usulan_uuid: u.uuid });
    expect((await e.db.query('SELECT usulan_uuid::text u FROM gb.vendor WHERE uuid = $1', [v])).rows).toEqual([{ u: u.uuid }]);
    expect((await e.db.query('SELECT jenis FROM gb.kotak_keluar WHERE dokumen_uuid = $1', [v])).rows).toEqual([{ jenis: 'vendor' }]);
    const u2 = badanPos('usulan_data', ++nomor, { outlet_id: 'OUT-P', tipe: 'bahan', usulan: { nama: 'x' }, alasan: 'y' });
    await masuk(u2);
    await harapKode(putuskanUsulan(e.k, 'tolak', { uuid: u2.uuid, oleh: 'ow1' }), 'ALASAN_WAJIB');
    await putuskanUsulan(e.k, 'tolak', { uuid: u2.uuid, oleh: 'ow1', alasan: 'sudah ada' });
    expect(await status(e.db, u2.uuid)).toBe('Ditolak');
  });

  it('dibatalkan pengirim: tanpa kiriman → keputusan aktif dibalik SYS (terbit); dengan kiriman → disimpan + antrean', async () => {
    const p = await permintaan([['BHN-004', '1', 'kg']]);
    const kp = await putus(p, ['1000']);
    await masuk(badanPos('permintaan', ++nomor, { outlet_id: 'OUT-P' }, { membalik: p, label: 'batal-1' }));
    expect(await status(e.db, p)).toBe('Dibatalkan pengirim');
    const pb = await e.db.query<{ oleh: string; ada: boolean }>('SELECT d.dibuat_oleh oleh, EXISTS (SELECT 1 FROM gb.kotak_keluar k WHERE k.dokumen_uuid = d.uuid) ada FROM gb.dokumen d WHERE d.membalik_uuid = $1', [kp]);
    expect(pb.rows).toEqual([{ oleh: 'sys', ada: true }]);
    await harapKode(putus(p, ['1'], 'x'), 'STATUS_TIDAK_SAH');
    const p2 = await permintaan([['BHN-004', '1', 'kg']]);
    const kp2 = await putus(p2, ['1000']);
    await kirimSemua(kp2, ['1000']);
    const r = await masuk(badanPos('permintaan', ++nomor, { outlet_id: 'OUT-P' }, { membalik: p2, label: 'batal-2' }));
    expect(r.status).toBe('diterima');
    expect(await status(e.db, kp2)).toBe('Diputuskan');
    expect((await e.db.query("SELECT isi ->> 'sebab' s FROM gb.pekerjaan WHERE isi ->> 'dokumen_uuid' = $1", [r.uuid])).rows).toEqual([{ s: 'pembatalan_permintaan_dengan_kiriman' }]);
    await periksaM1(e.db);
  });
});
