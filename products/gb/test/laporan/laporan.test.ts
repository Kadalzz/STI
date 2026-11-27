import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { muatTransaksi6a, U6A } from '../../../../db/seed/gb/transaksi-6a.ts';
import { buatLaporan, buatLaporanWeb, keCsv, selCsv, type Laporan } from '../../src/laporan/index.ts';
import { muatPengguna } from '../../src/layanan/dasar.ts';
import { GalatLayanan } from '../../src/layanan/galat.ts';
import { periksaIzin } from '../../src/layanan/izin.ts';
import { balikStok, buatPo } from '../../src/layanan/index.ts';
import { harapKode, siapkan, uuidBaru, type Lingkungan } from '../layanan/bantu.ts';

/** H+1 13:00 WIB: semua transaksi 6a sudah ada. */
const SAAT = '2031-03-26T06:00:00.000Z';

let env: Lingkungan;
let lap: Laporan;

beforeAll(async () => {
  env = await siapkan();
  await muatTransaksi6a(env.db);
  env.setJam(SAAT);
  lap = buatLaporan(env.db, env.k.jam);
});
afterAll(() => env.tutup());

async function harga(bahan: string, versi: number): Promise<bigint> {
  const r = await env.db.query<{ h: string }>('SELECT harga_rp::text h FROM gb.harga_standar WHERE bahan_id = $1 AND versi = $2', [bahan, versi]);
  return BigInt(r.rows[0]!.h);
}

describe('laporan stok dan mutasi per periode', () => {
  it('stok 2031-03: awal/masuk/keluar/akhir per (bahan, lokasi), DP terpisah', async () => {
    const t = await lap.stok({ periode: '2031-03' });
    const cari = (b: string, l = 'GB-01') => t.baris.find((x) => x.bahan_id === b && x.lokasi_id === l);
    // BHN-015: saldo awal 65 + retur 5 − kiriman 40
    expect(cari('BHN-015')).toMatchObject({ nama: 'Roti tawar', satuan: 'pcs', awal: '0.000', masuk: '70.000', keluar: '40.000', akhir: '30.000' });
    expect(cari('BHN-015', 'DP')).toMatchObject({ masuk: '40.000', keluar: '40.000', akhir: '0.000' });
    // BHN-005: 50 − 30 dikirim; DP sisa 5 (terima 25)
    expect(cari('BHN-005')).toMatchObject({ akhir: '20.000' });
    expect(cari('BHN-005', 'DP')).toMatchObject({ masuk: '30.000', keluar: '25.000', akhir: '5.000' });
    expect(cari('BHN-004')).toMatchObject({ masuk: '5000.000', keluar: '10.000', akhir: '4990.000' });
    expect(t.catatan).toEqual([]);
  });

  it('stok 2031-04: awal = akhir periode lalu', async () => {
    const t = await lap.stok({ periode: '2031-04', lokasi_id: 'GB-01' });
    const ayam = t.baris.find((x) => x.bahan_id === 'BHN-010')!;
    // 10.000 awal + 10.000 terima − 10.000 breakdown (H0); H+1: +10.000 terima, −5.000 kiriman
    expect(ayam).toMatchObject({ awal: '10000.000', masuk: '10000.000', keluar: '5000.000', akhir: '15000.000' });
    expect(t.baris.every((x) => x.lokasi_id === 'GB-01')).toBe(true);
    // bahan tanpa gerak periode ini tetap tampil bila bersaldo
    expect(t.baris.find((x) => x.bahan_id === 'BHN-004')).toMatchObject({ awal: '4990.000', masuk: '0.000', keluar: '0.000', akhir: '4990.000' });
  });

  it('periode tanpa data dan bentuk salah', async () => {
    const t = await lap.stok({ periode: '2030-01' });
    expect(t.baris).toEqual([]);
    expect(t.catatan).toEqual(['Periode tanpa data']);
    await harapKode(lap.stok({ periode: '2031-3' }), 'BENTUK_RUSAK');
    await harapKode(lap.penggunaAktif({ bulan: '2031-13' }), 'BENTUK_RUSAK');
  });

  it('mutasi per jenis 2031-03', async () => {
    const t = await lap.mutasi({ periode: '2031-03' });
    const c = (j: string, b: string) => t.baris.find((x) => x.jenis_mutasi === j && x.bahan_id === b);
    expect(c('opname_adj', 'BHN-004')).toMatchObject({ baris: 1, jumlah: '-10.000' });
    expect(c('waste', 'BHN-017')).toMatchObject({ baris: 1, jumlah: '-1500.000' });
    expect(c('breakdown_keluar', 'BHN-010')).toMatchObject({ jumlah: '-10000.000' });
    expect(c('breakdown_masuk', 'BHN-041')).toMatchObject({ jumlah: '4000.000' });
    expect(c('kirim_keluar', 'BHN-015')).toMatchObject({ baris: 3, jumlah: '-40.000' });
    expect(c('kirim_keluar', 'BHN-010')).toBeUndefined(); // kiriman-5 di periode 2031-04
  });
});

describe('nilai informatif (R4)', () => {
  it('saldo GB-01 × harga efektif hari ini; tidak termasuk DP; berlabel informatif', async () => {
    const t = await lap.nilai();
    expect(t.label).toBe('informatif');
    expect(t.saat).toBe(SAAT);
    const garam = t.baris.find((x) => x.bahan_id === 'BHN-004')!;
    expect(garam).toMatchObject({ saldo: '4990.000', harga_versi: 2 });
    expect(garam.nilai_rp).toBe((4990n * (await harga('BHN-004', 2))).toString());
    expect(t.baris.find((x) => x.bahan_id === 'BHN-005')?.saldo).toBe('20.000');
    expect(BigInt(t.total_rp)).toBe(t.baris.reduce((a, x) => a + BigInt(x.nilai_rp ?? '0'), 0n));
    expect(t.catatan.some((c) => c.startsWith('Informatif'))).toBe(true);
  });

  it('tidak disimpan: tidak ada tulis ke basis data', async () => {
    const sebelum = (await env.db.query<{ n: number }>('SELECT (SELECT count(*) FROM gb.buku_mutasi) + (SELECT count(*) FROM gb.audit_log) + (SELECT count(*) FROM gb.pekerjaan) AS n')).rows[0]!.n;
    await lap.nilai();
    const sesudah = (await env.db.query<{ n: number }>('SELECT (SELECT count(*) FROM gb.buku_mutasi) + (SELECT count(*) FROM gb.audit_log) + (SELECT count(*) FROM gb.pekerjaan) AS n')).rows[0]!.n;
    expect(sesudah).toBe(sebelum);
  });

  it('harga belum berlaku → nilai kosong dan dicatat', async () => {
    const t = await buatLaporan(env.db, () => new Date('2031-03-20T00:00:00Z')).nilai();
    expect(t.baris.every((x) => x.nilai_rp === null)).toBe(true);
    expect(t.total_rp).toBe('0');
    expect(t.catatan.some((c) => c.startsWith('Tanpa harga efektif'))).toBe(true);
  });
});

describe('saran PO (R13)', () => {
  it('bahan tanpa saldo tersedia → ideal; lot lewat tidak dihitung; PO terbuka mengurangi', async () => {
    const par = async (b: string) => (await env.db.query<{ par: string; ideal: string }>(
      "SELECT par::text, ideal::text FROM gb.par_gudang WHERE bahan_id = $1 AND lokasi_id = 'GB-01' ORDER BY versi DESC LIMIT 1", [b])).rows[0]!;
    const kol = await par('BHN-020');
    await buatPo(env.k, { uuid: uuidBaru('po-saran'), oleh: 'ap1', vendor_id: 'VND-3', item: [{ bahan_id: 'BHN-020', jumlah: kol.par, satuan_id: 'g', harga_beli_rp: '1000' }] });
    const t = await lap.saranPo();
    const c = (b: string) => t.baris.find((x) => x.bahan_id === b);
    const p017 = await par('BHN-017');
    expect(c('BHN-017')).toMatchObject({ saldo_tersedia: '0.000', po_terbuka: '0.000', saran: p017.ideal }); // lot lewat dibuang waste
    expect(c('BHN-019')).toMatchObject({ saldo_tersedia: '0.000', saran: (await par('BHN-019')).ideal }); // lot ada tetapi kedaluwarsa H0
    expect(c('BHN-020')).toMatchObject({ po_terbuka: kol.par, saran: kol.par });
    expect(c('BHN-001')).toBeUndefined(); // saldo 90.000 g > par
    expect(t.baris.every((x) => Number(x.saran) > 0)).toBe(true);
  });
});

describe('waste per pengguna dan pengguna aktif', () => {
  it('waste per pembuat per bahan; nilai = fakta saat kejadian', async () => {
    const t = await lap.wastePerPengguna({ periode: '2031-03' });
    expect(t.baris.map((x) => [x.pengguna_id, x.bahan_id, x.dokumen, x.jumlah])).toEqual([
      ['kg1', 'BHN-019', 1, '500.000'], ['sg1', 'BHN-017', 1, '1500.000'],
    ]);
    expect(t.baris[0]!.nilai_rp).toBe((500n * (await harga('BHN-019', 2))).toString());
  });

  it('pengguna aktif bulan WIB dari audit diizinkan; sys dan ditolak tidak dihitung', async () => {
    // Mei 2031: audit layanan memakai jam konteks (Maret 2031, transaksi 6a), jadi bulan uji harus bebas dari audit itu.
    const audit = (p: string, hasil: string, pada: string) =>
      env.db.query('INSERT INTO gb.audit_log (pengguna_id, aksi, objek, hasil, pada) VALUES ($1, $2, NULL, $3, $4)', [p, 'laporan.stok', hasil, pada]);
    await audit('ow1', 'diizinkan', '2031-04-30T17:00:00Z'); // 1 Mei 00:00 WIB
    await audit('ow1', 'diizinkan', '2031-05-10T00:00:00Z');
    await audit('kg1', 'diizinkan', '2031-05-31T16:59:59Z'); // 31 Mei 23:59:59 WIB
    await audit('sg1', 'diizinkan', '2031-05-31T17:00:00Z'); // 1 Juni WIB
    await audit('ap1', 'ditolak', '2031-05-15T00:00:00Z');
    await audit('sys', 'diizinkan', '2031-05-15T00:00:00Z');
    const t = await lap.penggunaAktif({ bulan: '2031-05' });
    expect(t.baris).toEqual([
      { pengguna_id: 'kg1', nama: 'Kepala Gudang 1', peran: 'KG', aksi: 1, pertama: '2031-05-31T16:59:59Z', terakhir: '2031-05-31T16:59:59Z' },
      { pengguna_id: 'ow1', nama: 'Owner 1', peran: 'OW', aksi: 2, pertama: '2031-04-30T17:00:00Z', terakhir: '2031-05-10T00:00:00Z' },
    ]);
    expect((await lap.penggunaAktif({ bulan: '2031-06' })).baris.map((x) => x.pengguna_id)).toEqual(['sg1']);
  });

  it('waste yang dibalik tidak dihitung', async () => {
    env.setJam(SAAT);
    await balikStok(env.k, 'waste', { uuid: U6A('waste-2'), oleh: 'ow1', alasan: 'salah catat' });
    const t = await lap.wastePerPengguna({ periode: '2031-03' });
    expect(t.baris.map((x) => x.pengguna_id)).toEqual(['sg1']);
    expect((await lap.wastePerPengguna({ periode: '2031-04' })).baris).toEqual([]); // pembalik bukan waste aktif
  });
});

describe('izin laporan (pemeriksaan oleh pemanggil, matriks 5.d)', () => {
  it('SG tidak punya aksi laporan; pengguna aktif hanya OW', async () => {
    const sg = await muatPengguna(env.db, 'sg1');
    for (const a of ['laporan.stok', 'laporan.nilai', 'laporan.waste_pengguna', 'laporan.pengguna_aktif'] as const) {
      expect(() => periksaIzin(sg, a)).toThrow(GalatLayanan);
    }
    expect(() => periksaIzin(sg, 'po.lihat')).not.toThrow();
    for (const p of ['KG', 'AP']) expect(() => periksaIzin({ ...sg, peran: [p] }, 'laporan.pengguna_aktif')).toThrow(GalatLayanan);
    expect(() => periksaIzin({ ...sg, pengguna_id: 'ow1', peran: ['OW'] }, 'laporan.pengguna_aktif')).not.toThrow();
  });
});

describe('adaptor titik sambung API web', () => {
  it('buat(k, jenis, kueri) memetakan kueri ke laporan; kueri salah → BENTUK_RUSAK', async () => {
    const w = buatLaporanWeb();
    const stok = await w.buat(env.k, 'stok', { periode: '2031-03', lokasi_id: 'DP' });
    expect(stok.baris.every((x) => (x as { lokasi_id: string }).lokasi_id === 'DP')).toBe(true);
    expect((await w.buat(env.k, 'stok', { periode: '2031-03', per: 'jenis' })).kolom[0]).toBe('jenis_mutasi');
    expect(await w.buat(env.k, 'nilai', {})).toMatchObject({ label: 'informatif', lokasi_id: 'GB-01', saat: env.k.jam().toISOString() });
    expect((await w.buat(env.k, 'waste_pengguna', { periode: '2031-03' })).baris.length).toBeGreaterThan(0);
    expect((await w.buat(env.k, 'pengguna_aktif', { periode: '2031-03' })).judul).toBe('Pengguna aktif 2031-03');
    await harapKode(w.buat(env.k, 'stok', {}), 'BENTUK_RUSAK');
  });
});

describe('CSV aman injeksi rumus', () => {
  it('awalan = + - @ TAB CR diberi apostrof; angka murni tidak; kutip RFC 4180', () => {
    expect(selCsv('=SUM(A1:A9)')).toBe("'=SUM(A1:A9)");
    expect(selCsv('+1+1')).toBe("'+1+1");
    expect(selCsv('-2+3+cmd|x')).toBe("'-2+3+cmd|x");
    expect(selCsv('@SUM(1)')).toBe("'@SUM(1)");
    expect(selCsv('\t=1')).toBe("'\t=1");
    expect(selCsv('=1,2')).toBe(`"'=1,2"`);
    expect(selCsv('-10.000')).toBe('-10.000');
    expect(selCsv('+5')).toBe('+5');
    expect(selCsv('kata "kutip"')).toBe('"kata ""kutip"""');
    expect(selCsv('dua\nbaris')).toBe('"dua\nbaris"');
    expect(selCsv(null)).toBe('');
    expect(selCsv(12n)).toBe('12');
    expect(selCsv(-3)).toBe('-3');
    expect(selCsv('biasa')).toBe('biasa');
  });

  it('keCsv: header + baris CRLF, urut kolom', async () => {
    const csv = keCsv({ kolom: ['a', 'b'], baris: [{ a: '=x', b: 1 }, { a: null, b: 'p,q' }] });
    expect(csv).toBe("a,b\r\n'=x,1\r\n,\"p,q\"\r\n");
    const stok = keCsv(await lap.stok({ periode: '2031-03' }));
    expect(stok.split('\r\n')[0]).toBe('bahan_id,nama,satuan,lokasi_id,awal,masuk,keluar,akhir');
    expect(stok).toContain('BHN-004,Garam,g,GB-01,0.000,5000.000,10.000,4990.000\r\n');
  });
});
