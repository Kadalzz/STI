import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/db.ts';
import { harapGalat, LOT, sebagai, siapkanDb, sisipDokumen, uuidDari } from './bantu.ts';

let db: Db;
let tutup: () => Promise<void>;

beforeAll(async () => {
  const s = await siapkanDb({ fixture: true });
  db = s.db;
  tutup = () => s.pg.close();
});
afterAll(() => tutup());

interface Mutasi {
  dok: string;
  jenisDok: string;
  baris?: number;
  jenisMutasi: string;
  lokasi?: string;
  bahan: string;
  lot: string;
  jumlah: string | number;
  kiriman?: string | null;
  membalik?: string | null;
}

async function mutasi(d: Db, m: Mutasi): Promise<string> {
  const r = await d.query<{ id: string }>(
    `INSERT INTO gb.buku_mutasi (dokumen_uuid, jenis_dokumen, baris_dokumen, jenis_mutasi, lokasi_id, bahan_id, lot_id,
       jumlah, kiriman_uuid, membalik_mutasi_id, tanggal_bisnis, periode_stok)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, '2031-03-25', '2031-03') RETURNING mutasi_id::text id`,
    [m.dok, m.jenisDok, m.baris ?? 1, m.jenisMutasi, m.lokasi ?? 'GB-01', m.bahan, m.lot, m.jumlah, m.kiriman ?? null, m.membalik ?? null],
  );
  return r.rows[0]!.id;
}

async function saldo(lokasi: string, lot: string): Promise<string | undefined> {
  const r = await db.query<{ jumlah: string }>('SELECT jumlah FROM gb.saldo_lot WHERE lokasi_id = $1 AND lot_id = $2', [lokasi, lot]);
  return r.rows[0]?.jumlah;
}

async function berkas(): Promise<string> {
  const id = uuidDari(`berkas:${Math.random()}`);
  await db.query('INSERT INTO gb.berkas (berkas_id, kunci_bucket, sha256) VALUES ($1, $2, $3)', [id, `foto/${id}.jpg`, 'b'.repeat(64)]);
  return id;
}

describe('dokumen: nomor, FK, pembalik (GB-RINCI 2.0)', () => {
  it('nomor unik per (pengirim, epoch_pengirim, jenis); nomor_ganda dan epoch/pengirim lain boleh', async () => {
    await sisipDokumen(db, 'permintaan', { pengirim: 'pos', nomor: 101 });
    await harapGalat(sisipDokumen(db, 'permintaan', { pengirim: 'pos', nomor: 101 }), '23505');
    await sisipDokumen(db, 'permintaan', { pengirim: 'pos', nomor: 101, tanda: ['nomor_ganda'] });
    await sisipDokumen(db, 'permintaan', { pengirim: 'pos', nomor: 101, epoch: 2 });
    await sisipDokumen(db, 'permintaan', { pengirim: 'pos-2', nomor: 101 });
    await sisipDokumen(db, 'retur', { pengirim: 'pos', nomor: 101 });
  });

  it('CHECK dokumen: jenis, tanda, pembuat web, override berdua, penyetuju ≠ pembuat', async () => {
    await harapGalat(sisipDokumen(db, 'tidak_ada'), '23514');
    await harapGalat(sisipDokumen(db, 'po', { tanda: ['tanda_liar'] }), '23514');
    await harapGalat(sisipDokumen(db, 'po', { oleh: null }), '23514');
    await harapGalat(sisipDokumen(db, 'penerimaan', { tanda: ['override_kunci'] }), '23514');
    await sisipDokumen(db, 'outlet', { pengirim: 'pos', oleh: null });
    await harapGalat(
      db.query(`INSERT INTO gb.dokumen (uuid, jenis, pengirim, epoch_pengirim, nomor, versi_kontrak, tanggal_bisnis, dibuat_oleh, disetujui_oleh)
                VALUES ($1, 'po', 'gb', 1, 990001, '1.0.0', '2031-03-25', 'ow1', 'ow1')`, [uuidDari('po-sendiri')]),
      '23514',
    );
  });

  it('FK ke dokumen: rujukan tak ada ditolak; FK bertipe (uuid, jenis) menolak kepala salah jenis', async () => {
    await sebagai(db, 'gb_app', async () => {
      const kep = await sisipDokumen(db, 'keputusan_permintaan');
      await harapGalat(db.query('INSERT INTO gb.keputusan_permintaan (uuid, permintaan_uuid) VALUES ($1, $2)', [kep, uuidDari('tidak-ada')]), '23503');
      const waste = await sisipDokumen(db, 'waste');
      await harapGalat(
        db.query("INSERT INTO gb.po (uuid, vendor_id, vendor_versi, lokasi_id, total_rp) VALUES ($1, 'VND-1', 1, 'GB-01', 0)", [waste]),
        '23503',
      );
      await harapGalat(db.query("INSERT INTO gb.po (uuid, jenis, vendor_id, vendor_versi, lokasi_id, total_rp) VALUES ($1, 'waste', 'VND-1', 1, 'GB-01', 0)", [waste]), '23514');
    });
  });

  it('pembalik: sejenis, satu per dokumen', async () => {
    const asal = await sisipDokumen(db, 'penyesuaian');
    await harapGalat(sisipDokumen(db, 'waste', { membalik: asal }), '23503');
    await sisipDokumen(db, 'penyesuaian', { membalik: asal });
    await harapGalat(sisipDokumen(db, 'penyesuaian', { membalik: asal }), '23505');
  });

  it('SKU tidak bisa diganti (ganti = bahan baru)', async () => {
    await sebagai(db, 'gb_app', async () => {
      await harapGalat(db.query("UPDATE gb.id_bahan SET sku = 'SKU-X' WHERE bahan_id = 'BHN-001'"), '42501');
      await harapGalat(db.query("INSERT INTO gb.id_bahan (bahan_id, sku) VALUES ('BHN-901', 'SKU-001')"), '23505');
      await db.query("INSERT INTO gb.id_bahan (bahan_id, sku) VALUES ('BHN-901', 'SKU-901')");
    });
    await harapGalat(db.query("UPDATE gb.id_bahan SET sku = 'SKU-X' WHERE bahan_id = 'BHN-001'"), 'P0001');
    const bahan = await sisipDokumen(db, 'bahan');
    await harapGalat(
      db.query(`INSERT INTO gb.bahan (uuid, bahan_id, versi, nama, golongan, satuan_dasar, dimensi, berkedaluwarsa)
                VALUES ($1, 'BHN-001', 1, 'duplikat', 'baku', 'g', 'massa', true)`, [bahan]),
      '23505',
    );
  });

  it('satuan dasar wajib berfaktor 1', async () => {
    const r = await db.query<{ uuid: string }>("SELECT uuid FROM gb.bahan WHERE bahan_id = 'BHN-001'");
    await harapGalat(db.query("INSERT INTO gb.satuan_konversi (dokumen_uuid, baris, satuan_id, faktor) VALUES ($1, 1, 'pcs', 2)", [r.rows[0]!.uuid]), '23505');
    const baru = await sisipDokumen(db, 'bahan');
    await db.query("INSERT INTO gb.id_bahan (bahan_id, sku) VALUES ('BHN-902', 'SKU-902')");
    await db.query(`INSERT INTO gb.bahan (uuid, bahan_id, versi, nama, golongan, satuan_dasar, dimensi, berkedaluwarsa)
                    VALUES ($1, 'BHN-902', 1, 'uji', 'baku', 'g', 'massa', true)`, [baru]);
    await harapGalat(db.query("INSERT INTO gb.satuan_konversi (dokumen_uuid, baris, satuan_id, faktor) VALUES ($1, 1, 'g', 2)", [baru]), '23514');
    await harapGalat(db.query("INSERT INTO gb.satuan_konversi (dokumen_uuid, baris, satuan_id, faktor) VALUES ($1, 1, 'kg', 0)", [baru]), '23514');
  });
});

describe('buku mutasi dan saldo lot (GB-RINCI 4.1 M1-M8)', () => {
  it('M1/M2: saldo diperbarui trigger; tidak boleh < 0 (23514), transaksi batal utuh', async () => {
    const lot = LOT('L-005-A');
    await sebagai(db, 'gb_app', async () => {
      const foto = await berkas();
      const w = await sisipDokumen(db, 'waste');
      await db.query("INSERT INTO gb.waste (uuid, alasan, berkas_foto) VALUES ($1, 'rusak', $2)", [w, foto]);
      await db.query("INSERT INTO gb.waste_item (dokumen_uuid, baris, lot_id, bahan_id, jumlah_dasar) VALUES ($1, 1, $2, 'BHN-005', 10)", [w, lot]);
      await mutasi(db, { dok: w, jenisDok: 'waste', jenisMutasi: 'waste', bahan: 'BHN-005', lot, jumlah: -10 });
    });
    expect(await saldo('GB-01', lot)).toBe('40.000');
    const g = await harapGalat(
      db.transaksi(async (tx) => {
        const w2 = await sisipDokumen(tx, 'waste');
        await mutasi(tx, { dok: w2, jenisDok: 'waste', jenisMutasi: 'waste', bahan: 'BHN-005', lot, jumlah: -41 });
      }),
      '23514',
    );
    expect(g.message).toContain('saldo_lot_tidak_negatif');
    expect(await saldo('GB-01', lot)).toBe('40.000');
    const m1 = await db.query<{ beda: string }>(
      `SELECT count(*)::text beda FROM gb.saldo_lot s
       WHERE s.jumlah <> (SELECT sum(jumlah) FROM gb.buku_mutasi m WHERE m.lokasi_id = s.lokasi_id AND m.lot_id = s.lot_id)`,
    );
    expect(m1.rows[0]!.beda).toBe('0');
  });

  it('M5: jenis mutasi tidak sesuai jenis dokumen ditolak (FK 23503); jumlah 0 ditolak', async () => {
    const p = await sisipDokumen(db, 'penerimaan');
    await harapGalat(mutasi(db, { dok: p, jenisDok: 'penerimaan', jenisMutasi: 'waste', bahan: 'BHN-001', lot: LOT('L-001-A'), jumlah: -1 }), '23503');
    await harapGalat(mutasi(db, { dok: p, jenisDok: 'waste', jenisMutasi: 'waste', bahan: 'BHN-001', lot: LOT('L-001-A'), jumlah: -1 }), '23503');
    await harapGalat(mutasi(db, { dok: p, jenisDok: 'penerimaan', jenisMutasi: 'penerimaan', bahan: 'BHN-001', lot: LOT('L-001-A'), jumlah: 0 }), '23514');
  });

  it('M7: lot milik bahan lain ditolak; M3: mutasi tanpa dokumen ditolak', async () => {
    const p = await sisipDokumen(db, 'penyesuaian');
    await harapGalat(mutasi(db, { dok: p, jenisDok: 'penyesuaian', jenisMutasi: 'penyesuaian', bahan: 'BHN-002', lot: LOT('L-001-A'), jumlah: 1 }), '23503');
    await harapGalat(mutasi(db, { dok: uuidDari('hantu'), jenisDok: 'penyesuaian', jenisMutasi: 'penyesuaian', bahan: 'BHN-001', lot: LOT('L-001-A'), jumlah: 1 }), '23503');
  });

  it('M6 + DP: kiriman seimbang lulus; tidak seimbang gagal saat COMMIT; DP wajib kiriman_uuid; sisa_dp', async () => {
    const lot = LOT('L-015-A');
    const kir = await db.transaksi(async (tx) => {
      const k = await sisipDokumen(tx, 'kiriman');
      await mutasi(tx, { dok: k, jenisDok: 'kiriman', jenisMutasi: 'kirim_keluar', bahan: 'BHN-015', lot, jumlah: -15 });
      await mutasi(tx, { dok: k, jenisDok: 'kiriman', jenisMutasi: 'dalam_perjalanan', lokasi: 'DP', bahan: 'BHN-015', lot, jumlah: 15, kiriman: k });
      return k;
    });
    expect(await saldo('GB-01', lot)).toBe('0.000');
    expect(await saldo('DP', lot)).toBe('15.000');
    await harapGalat(
      db.transaksi(async (tx) => {
        const k = await sisipDokumen(tx, 'kiriman');
        await mutasi(tx, { dok: k, jenisDok: 'kiriman', jenisMutasi: 'kirim_keluar', bahan: 'BHN-001', lot: LOT('L-001-A'), jumlah: -5 });
      }),
      '23514',
    );
    await harapGalat(
      db.transaksi(async (tx) => {
        const k = await sisipDokumen(tx, 'kiriman');
        await mutasi(tx, { dok: k, jenisDok: 'kiriman', jenisMutasi: 'kirim_keluar', bahan: 'BHN-001', lot: LOT('L-001-A'), jumlah: -5 });
        await mutasi(tx, { dok: k, jenisDok: 'kiriman', jenisMutasi: 'dalam_perjalanan', lokasi: 'DP', bahan: 'BHN-001', lot: LOT('L-001-A'), jumlah: 5 });
      }),
      '23514',
    );
    // terima 10 dari 15: DP sisa 5; DP tidak boleh negatif
    const t = await sisipDokumen(db, 'terima_kiriman', { pengirim: 'pos' });
    await mutasi(db, { dok: t, jenisDok: 'terima_kiriman', jenisMutasi: 'dalam_perjalanan', lokasi: 'DP', bahan: 'BHN-015', lot, jumlah: -10, kiriman: kir });
    const t2 = await sisipDokumen(db, 'terima_kiriman', { pengirim: 'pos' });
    await harapGalat(mutasi(db, { dok: t2, jenisDok: 'terima_kiriman', jenisMutasi: 'dalam_perjalanan', lokasi: 'DP', bahan: 'BHN-015', lot, jumlah: -6, kiriman: kir }), '23514');
    const sisa = await db.query('SELECT dikirim, diterapkan, sisa FROM gb.sisa_dp WHERE kiriman_uuid = $1', [kir]);
    expect(sisa.rows).toEqual([{ dikirim: '15.000', diterapkan: '10.000', sisa: '5.000' }]);
    // verifikasi tulis lepas: penyesuaian −5 di DP → sisa 0
    const v = await sisipDokumen(db, 'verifikasi_selisih');
    await mutasi(db, { dok: v, jenisDok: 'verifikasi_selisih', jenisMutasi: 'penyesuaian', lokasi: 'DP', bahan: 'BHN-015', lot, jumlah: -5, kiriman: kir });
    expect((await db.query('SELECT sisa, ditulis_lepas FROM gb.sisa_dp WHERE kiriman_uuid = $1', [kir])).rows).toEqual([{ sisa: '0.000', ditulis_lepas: '5.000' }]);
  });

  it('M6 breakdown: −asal + Σ hasil + susut = 0 lulus; dimensi hasil ≠ asal ditolak', async () => {
    const asal = LOT('L-010-A');
    const b = await db.transaksi(async (tx) => {
      const b = await sisipDokumen(tx, 'breakdown');
      await tx.query("INSERT INTO gb.breakdown (uuid, bahan_asal_id, jumlah_asal, dimensi, susut) VALUES ($1, 'BHN-010', 10000, 'massa', 800)", [b]);
      await tx.query("INSERT INTO gb.breakdown_asal (dokumen_uuid, baris, lot_id, bahan_id, jumlah) VALUES ($1, 1, $2, 'BHN-010', 10000)", [b, asal]);
      await mutasi(tx, { dok: b, jenisDok: 'breakdown', jenisMutasi: 'breakdown_keluar', bahan: 'BHN-010', lot: asal, jumlah: -10000 });
      for (const [i, [bahan, j]] of ([['BHN-041', 4000], ['BHN-042', 3200], ['BHN-043', 2000]] as const).entries()) {
        const lot = uuidDari(`hasil:${bahan}`);
        await tx.query("INSERT INTO gb.lot (lot_id, kode_lot, bahan_id, masuk_pada, asal_dokumen_uuid, asal_jenis, lot_asal_id) VALUES ($1, $2, $3, now(), $4, 'breakdown', $5)", [lot, `H-${bahan}`, bahan, b, asal]);
        await tx.query("INSERT INTO gb.breakdown_hasil (dokumen_uuid, baris, bahan_hasil_id, dimensi, jumlah_aktual, lot_id) VALUES ($1, $2, $3, 'massa', $4, $5)", [b, i + 1, bahan, j, lot]);
        await mutasi(tx, { dok: b, jenisDok: 'breakdown', baris: i + 1, jenisMutasi: 'breakdown_masuk', bahan, lot, jumlah: j });
      }
      return b;
    });
    expect(await saldo('GB-01', asal)).toBe('0.000');
    expect(await saldo('GB-01', uuidDari('hasil:BHN-042'))).toBe('3200.000');
    await harapGalat(
      db.query("INSERT INTO gb.breakdown_hasil (dokumen_uuid, baris, bahan_hasil_id, dimensi, jumlah_aktual, lot_id) VALUES ($1, 9, 'BHN-041', 'volume', 1, $2)", [b, uuidDari('hasil:BHN-041')]),
      '23503',
    );
  });

  it('M6 breakdown tidak seimbang gagal saat COMMIT', async () => {
    await harapGalat(
      db.transaksi(async (tx) => {
        const b = await sisipDokumen(tx, 'breakdown');
        await tx.query("INSERT INTO gb.breakdown (uuid, bahan_asal_id, jumlah_asal, dimensi, susut) VALUES ($1, 'BHN-001', 1000, 'massa', 0)", [b]);
        await mutasi(tx, { dok: b, jenisDok: 'breakdown', jenisMutasi: 'breakdown_keluar', bahan: 'BHN-001', lot: LOT('L-001-A'), jumlah: -1000 });
      }),
      '23514',
    );
  });

  it('pembalik mutasi: harus berlawanan persis dan dari dokumen pembalik; satu kali', async () => {
    const lot = LOT('L-002-A');
    const p = await sisipDokumen(db, 'penyesuaian');
    const m = await mutasi(db, { dok: p, jenisDok: 'penyesuaian', jenisMutasi: 'penyesuaian', bahan: 'BHN-002', lot, jumlah: 7 });
    const lain = await sisipDokumen(db, 'penyesuaian');
    await harapGalat(mutasi(db, { dok: lain, jenisDok: 'penyesuaian', jenisMutasi: 'penyesuaian', bahan: 'BHN-002', lot, jumlah: -7, membalik: m }), '23514');
    const balik = await sisipDokumen(db, 'penyesuaian', { membalik: p });
    await harapGalat(mutasi(db, { dok: balik, jenisDok: 'penyesuaian', jenisMutasi: 'penyesuaian', bahan: 'BHN-002', lot, jumlah: -6, membalik: m }), '23514');
    await mutasi(db, { dok: balik, jenisDok: 'penyesuaian', jenisMutasi: 'penyesuaian', bahan: 'BHN-002', lot, jumlah: -7, membalik: m });
    await harapGalat(mutasi(db, { dok: balik, jenisDok: 'penyesuaian', baris: 2, jenisMutasi: 'penyesuaian', bahan: 'BHN-002', lot, jumlah: -7, membalik: m }), '23505');
    expect(await saldo('GB-01', lot)).toBe('25000.000');
  });
});

describe('terima_retur: simpan → balik → simpan pengganti lulus (3(e), tanpa indeks "satu aktif")', () => {
  it('sebagai gb_app', async () => {
    let lotPertama = '';
    await sebagai(db, 'gb_app', async () => {
      const retur = await sisipDokumen(db, 'retur', { pengirim: 'pos' });
      await db.query("INSERT INTO gb.retur_dok (uuid, outlet_id, alasan) VALUES ($1, 'OUT-P', 'berlebih')", [retur]);
      await db.query("INSERT INTO gb.retur_item (dokumen_uuid, baris, bahan_id, jumlah_asal, satuan_id, jumlah_dasar) VALUES ($1, 1, 'BHN-012', 30, 'pcs', 30)", [retur]);

      const simpan = async (membalik: string | null, jumlah: number, lot: string, mutasiAsal: string | null) => {
        return db.transaksi(async (tx) => {
          const t = await sisipDokumen(tx, 'terima_retur', { membalik });
          await tx.query('INSERT INTO gb.terima_retur (uuid, retur_uuid) VALUES ($1, $2)', [t, retur]);
          if (!membalik) {
            await tx.query("INSERT INTO gb.lot (lot_id, kode_lot, bahan_id, kedaluwarsa, masuk_pada, asal_dokumen_uuid, asal_jenis) VALUES ($1, $2, 'BHN-012', '2031-04-10', now(), $3, 'terima_retur')", [lot, `R-${t.slice(0, 8)}`, t]);
          }
          await tx.query(
            "INSERT INTO gb.terima_retur_item (dokumen_uuid, baris, retur_baris, bahan_id, lot_id, kedaluwarsa, jumlah_dikirim, jumlah_fisik, zona_id) VALUES ($1, 1, 1, 'BHN-012', $2, '2031-04-10', 30, $3, 'Z-DINGIN')",
            [t, lot, Math.abs(jumlah)],
          );
          const m = await mutasi(tx, { dok: t, jenisDok: 'terima_retur', jenisMutasi: 'retur_masuk', bahan: 'BHN-012', lot, jumlah, membalik: mutasiAsal });
          return { t, m };
        });
      };
      const lot1 = uuidDari(`retur-lot-1:${retur}`);
      lotPertama = lot1;
      const pertama = await simpan(null, 28, lot1, null);
      await simpan(pertama.t, -28, lot1, pertama.m);
      const lot2 = uuidDari(`retur-lot-2:${retur}`);
      await simpan(null, 30, lot2, null);
      const r = await db.query<{ n: string }>('SELECT count(*)::text n FROM gb.terima_retur WHERE retur_uuid = $1', [retur]);
      expect(r.rows[0]!.n).toBe('3');
    });
    expect(await saldo('GB-01', lotPertama)).toBe('0.000');
  });
});
