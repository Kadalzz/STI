import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { muatKotakKeluarAwal, muatTransaksi6a, U6A } from '../../../../db/seed/gb/transaksi-6a.ts';
import { jalankanPengantar } from '../../src/layanan/jalur.ts';
import { PosTiruan, hashEmas, periksaM1, siapkan, status, type Lingkungan } from '../layanan/bantu.ts';

/**
 * Emas fixture 6a (GB-RINCI 9.3): hash buku mutasi (kunci alami, kode lot) dan saldo
 * per (lokasi, kode lot). Di-rebase bila R5b/fixture berubah dengan sengaja.
 */
const HASH_EMAS_6A = 'a28c01071ea2ad0f26c7e8ef6a385a8a';
const SALDO_EMAS_6A = [
  'DP|L-005-A|5.000', 'DP|P-24c7340b-1|5000.000',
  'GB-01|B-f404bb76-1|4000.000', 'GB-01|B-f404bb76-2|3500.000', 'GB-01|B-f404bb76-3|1700.000',
  'GB-01|L-001-A|40000.000', 'GB-01|L-002-A|25000.000', 'GB-01|L-003-A|25000.000', 'GB-01|L-004-A|4990.000',
  'GB-01|L-005-A|20.000', 'GB-01|L-008-A|2000.000', 'GB-01|L-009-A|4000.000', 'GB-01|L-011-A|5000.000',
  'GB-01|L-012-A|300.000', 'GB-01|L-013-A|12000.000', 'GB-01|L-015-A|5.000', 'GB-01|L-015-C|25.000',
  'GB-01|L-016-A|2000.000', 'GB-01|L-019-A|2000.000', 'GB-01|L-021-A|3000.000', 'GB-01|L-026-A|2000.000',
  'GB-01|L-033-A|500.000', 'GB-01|P-24c7340b-1|5000.000', 'GB-01|P-4f6f326a-1|10000.000', 'GB-01|P-4f6f326a-2|10000.000',
  'GB-01|P-79519b1c-1|50000.000', 'GB-01|P-79519b1c-2|25000.000',
];

let env: Lingkungan;
let ringkasan: Awaited<ReturnType<typeof muatTransaksi6a>>;

beforeAll(async () => {
  env = await siapkan();
  ringkasan = await muatTransaksi6a(env.db);
});
afterAll(() => env.tutup());

async function saldoEmas(e: Lingkungan): Promise<string[]> {
  const r = await e.db.query<{ b: string }>(
    `SELECT concat_ws('|', s.lokasi_id, l.kode_lot, s.jumlah) AS b FROM gb.saldo_lot s JOIN gb.lot l ON l.lot_id = s.lot_id
     WHERE s.jumlah <> 0 ORDER BY s.lokasi_id, l.kode_lot`);
  return r.rows.map((x) => x.b);
}

describe('fixture transaksi 6a (tugas 14b, GB-RINCI 9.1)', () => {
  it('jumlah dokumen H0-H+1 persis 9.1', () => {
    expect(ringkasan.dokumen).toEqual({
      po: 2, penerimaan: 3, permintaan: 4, keputusan_permintaan: 4, kiriman: 5, terima_kiriman: 4,
      retur: 1, terima_retur: 1, breakdown: 1, waste: 2, opname: 1,
    });
  });

  it('saldo = emas; hash emas buku mutasi; M1', async () => {
    expect(await saldoEmas(env)).toEqual(SALDO_EMAS_6A);
    expect(await hashEmas(env.db)).toBe(HASH_EMAS_6A);
    await periksaM1(env.db);
  });

  it('M6 per kiriman dan breakdown; M8: kiriman Diterima sisa DP 0; opname H0 mengunci', async () => {
    const m6 = await env.db.query(
      `SELECT dokumen_uuid FROM gb.buku_mutasi WHERE jenis_dokumen = 'kiriman' GROUP BY dokumen_uuid HAVING sum(jumlah) <> 0`);
    expect(m6.rows).toEqual([]);
    const status5 = await Promise.all([1, 2, 3, 4, 5].map((n) => status(env.db, U6A(`kiriman-${n}`))));
    expect(status5).toEqual(['Diterima', 'Ada selisih', 'Diterima', 'Diterima', 'Dikirim']);
    for (const n of [1, 3, 4]) {
      const s = await env.db.query<{ s: string }>('SELECT coalesce(sum(sisa), 0)::text AS s FROM gb.sisa_dp WHERE kiriman_uuid = $1', [U6A(`kiriman-${n}`)]);
      expect(Number(s.rows[0]!.s), `kiriman-${n}`).toBe(0);
    }
    expect((await env.db.query("SELECT tanggal_kunci::text t FROM gb.kunci_stok WHERE lokasi_id = 'GB-01'")).rows).toEqual([{ t: '2031-03-25' }]);
    expect(await status(env.db, U6A('po-2'))).toBe('Selesai');
    expect(await status(env.db, U6A('retur-1'))).toBe('Diterima');
  });

  it('kotak_keluar awal: satu baris per bahan/vendor/harga, diantar lebih dulu dari dokumen 6a; idempoten', async () => {
    expect(ringkasan.kotak_keluar_awal).toBe(44 + 7 + 86);
    const r = await env.db.query<{ jenis: string; n: number }>("SELECT jenis, count(*)::int n FROM gb.kotak_keluar WHERE status = 'antre' GROUP BY 1 ORDER BY 1");
    expect(r.rows).toEqual([
      { jenis: 'bahan', n: 44 }, { jenis: 'harga_standar', n: 86 }, { jenis: 'keputusan_permintaan', n: 4 },
      { jenis: 'kiriman', n: 5 }, { jenis: 'terima_retur', n: 1 }, { jenis: 'vendor', n: 7 },
    ]);
    expect(await muatKotakKeluarAwal(env.db)).toBe(0);
    // nomor per jenis berurutan dari 1 tanpa bolong
    const nomor = await env.db.query<{ jenis: string; n: number; maks: number }>('SELECT jenis, count(*)::int n, max(nomor)::int maks FROM gb.kotak_keluar GROUP BY jenis');
    for (const x of nomor.rows) expect(x.maks, x.jenis).toBe(x.n);
    const pos = new PosTiruan();
    env.setJam('2031-03-26T06:00:00.000Z'); // sesudah dokumen H+1
    const h = await jalankanPengantar(env.k, pos, { batas: 1000 });
    expect(h).toMatchObject({ terkirim: 147, ditahan: 0, gagal: 0, dikembalikan: 0 });
    expect(pos.log.slice(0, 1).map((x) => x.jenis)).toEqual(['bahan']);
    const jenis = pos.log.map((x) => x.jenis);
    expect(jenis.indexOf('keputusan_permintaan')).toBeGreaterThan(jenis.lastIndexOf('harga_standar'));
    expect(pos.salinan.size).toBe(147);
  });

  it('deterministik: pemuatan kedua menghasilkan emas yang sama', async () => {
    const lain = await siapkan();
    try {
      await muatTransaksi6a(lain.db);
      expect(await hashEmas(lain.db)).toBe(HASH_EMAS_6A);
      expect(await saldoEmas(lain)).toEqual(SALDO_EMAS_6A);
    } finally {
      await lain.tutup();
    }
  });
});
