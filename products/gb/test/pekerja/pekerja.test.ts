import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { muatTransaksi6a, U6A } from '../../../../db/seed/gb/transaksi-6a.ts';
import type { Db } from '../../src/db/db.ts';
import { intake, simpanBerkas } from '../../src/layanan/index.ts';
import { KUNCI_TANDA_BATAS } from '../../src/layanan/jalur.ts';
import {
  PEKERJAAN_REKONSILIASI, jalankanPekerja, kelolaPartisiDetak, mulaiPekerja, pengingatMenungguAsal, peringatanUmurVerifikasi,
  rekonsiliasiHarian, ringkasanTerjadwal, unggahTertunda, type HasilPekerja, type KeadaanPekerja, type SumberBerkas,
} from '../../src/pekerja/index.ts';
import { harapGalat } from '../db/bantu.ts';
import { LOT, badanPos, siapkan, status, uuidBaru, type Lingkungan } from '../layanan/bantu.ts';

let env: Lingkungan;
/** Koneksi pemilik skema di atas satu koneksi PGlite (RESET ROLE per panggilan). */
let dbPemilik: Db;

beforeAll(async () => {
  env = await siapkan();
  await muatTransaksi6a(env.db);
  dbPemilik = {
    query: (sql, p) => env.pemilik((db) => db.query(sql, p)),
    exec: (sql) => env.pemilik((db) => db.exec(sql)),
    transaksi: (fn) => env.pemilik((db) => db.transaksi(fn)),
  };
});
afterAll(() => env.tutup());

async function antrean(sebab: string): Promise<Array<Record<string, unknown>>> {
  return (await env.db.query<{ isi: Record<string, unknown> }>(
    "SELECT isi FROM gb.pekerjaan WHERE jenis = 'antrean_kg' AND isi ->> 'sebab' = $1 ORDER BY id", [sebab])).rows.map((r) => r.isi);
}

const hitungStatus = async (uuid: string, s: string) =>
  (await env.db.query<{ n: number }>('SELECT count(*)::int n FROM gb.riwayat_status WHERE dokumen_uuid = $1 AND status = $2', [uuid, s])).rows[0]!.n;

describe('rekonsiliasi harian M1/M8', () => {
  it('fixture 6a bersih; laporan tersimpan; sekali per tanggal', async () => {
    env.setJam('2031-03-26T20:00:00.000Z'); // 27 Maret 03:00 WIB
    const h = await rekonsiliasiHarian(env.k);
    expect(h).toEqual({ tanggal: '2031-03-27', sudah: false, m1: [], m8: [] });
    const lagi = await rekonsiliasiHarian(env.k);
    expect(lagi.sudah).toBe(true);
    const n = await env.db.query<{ n: number }>('SELECT count(*)::int n FROM gb.pekerjaan WHERE jenis = $1', [PEKERJAAN_REKONSILIASI]);
    expect(n.rows[0]!.n).toBe(1);
  });
});

describe('penanda Terlambat', () => {
  it('kiriman lewat batas tanpa terima → Terlambat, riwayat sekali saja', async () => {
    const k5 = U6A('kiriman-5');
    env.setJam('2031-03-27T01:00:00.000Z'); // sebelum batas (dikirim H+1 01:15Z + 24 jam)
    await jalankanPekerja(env.k, { hanya: ['terlambat'] });
    expect(await status(env.db, k5)).toBe('Dikirim');
    env.setJam('2031-03-27T03:00:00.000Z');
    const h = await jalankanPekerja(env.k, { hanya: ['terlambat'] });
    expect(h.hasil.terlambat).toEqual([k5]);
    await jalankanPekerja(env.k, { hanya: ['terlambat'] });
    expect(await hitungStatus(k5, 'Terlambat')).toBe(1);
    expect(await status(env.db, U6A('kiriman-2'))).toBe('Ada selisih');
    expect(await status(env.db, U6A('kiriman-1'))).toBe('Diterima');
  });
});

describe('peringatan antrean KG', () => {
  it('umur verifikasi > verifikasi_hari (7) → antrean KG sekali per kiriman', async () => {
    env.setJam('2031-04-02T00:00:00.000Z'); // kiriman-2 Ada selisih sejak H0 ±02:00Z → 7 hari penuh
    expect(await peringatanUmurVerifikasi(env.k)).toEqual([]);
    env.setJam('2031-04-02T03:00:00.000Z');
    expect(await peringatanUmurVerifikasi(env.k)).toEqual([U6A('kiriman-2')]); // kiriman-5 Terlambat baru 6 hari
    expect(await peringatanUmurVerifikasi(env.k)).toEqual([]);
    expect(await antrean('umur_verifikasi')).toEqual([
      { dokumen_uuid: U6A('kiriman-2'), sebab: 'umur_verifikasi', status: 'Ada selisih', umur_hari: 8, batas_hari: 7 },
    ]);
  });

  it('menunggu_asal > 1 jam → antrean KG sekali', async () => {
    env.setJam('2031-04-03T03:00:00.000Z');
    const r = await intake(env.k, { pengirim: 'pos', badan: badanPos('terima_kiriman', 5, {
      kiriman_uuid: uuidBaru('kiriman-tak-ada'), outlet_id: 'OUT-P', diterima_pada: '2031-04-03T02:00:00.000Z',
      item: [{ bahan_id: 'BHN-015', bahan_versi: 1, jumlah_diterima: '1', satuan_id: 'pcs' }],
    }, { label: 'menunggu-lama', tanggal: '2031-04-03' }) });
    expect(r.menunggu_asal).toBe(true);
    env.setJam('2031-04-03T03:30:00.000Z');
    expect(await pengingatMenungguAsal(env.k)).toEqual([]);
    env.setJam('2031-04-03T04:00:01.000Z');
    expect(await pengingatMenungguAsal(env.k)).toEqual([r.uuid]);
    expect(await pengingatMenungguAsal(env.k)).toEqual([]);
    expect(await antrean('menunggu_asal_lama')).toMatchObject([{ dokumen_uuid: r.uuid, jenis: 'terima_kiriman', nomor: 5, pengirim: 'pos' }]);
  });
});

describe('unggah foto tertunda', () => {
  it('bucket mati → coba ulang dengan jeda; hidup → terunggah dan baris dihapus', async () => {
    env.setJam('2031-04-04T03:00:00.000Z');
    const berkas = uuidBaru('berkas-tertunda');
    await simpanBerkas(env.k, { oleh: 'sg1', berkas_id: berkas, sha256: 'a'.repeat(64), kunci_bucket: 'foto/uji/tertunda.jpg', tertunda: true });
    const sumber: SumberBerkas = { baca: async (kunci) => (kunci === 'foto/uji/tertunda.jpg' ? 'ISI-FOTO' : null) };
    const p = env.k.penyimpan;
    p.mati = true;
    const acak = () => 0.5; // jeda tepat 1 s, 2 s, ...
    expect(await unggahTertunda(env.k, sumber, p, { acak })).toEqual({ terunggah: [], gagal: [berkas] });
    const baris = async () => (await env.db.query<{ percobaan: number; c: Date }>('SELECT percobaan, coba_lagi_pada c FROM gb.unggah_tertunda WHERE berkas_id = $1', [berkas])).rows;
    expect((await baris())[0]).toMatchObject({ percobaan: 1, c: new Date('2031-04-04T03:00:01.000Z') });
    // belum jatuh tempo → tidak dicoba
    expect(await unggahTertunda(env.k, sumber, p, { acak })).toEqual({ terunggah: [], gagal: [] });
    env.setJam('2031-04-04T03:00:01.000Z');
    await unggahTertunda(env.k, sumber, p, { acak });
    expect((await baris())[0]).toMatchObject({ percobaan: 2, c: new Date('2031-04-04T03:00:03.000Z') });
    p.mati = false;
    env.setJam('2031-04-04T03:00:05.000Z');
    expect(await unggahTertunda(env.k, sumber, p, { acak })).toEqual({ terunggah: [berkas], gagal: [] });
    expect(await baris()).toEqual([]);
    expect(p.isi.get('foto/uji/tertunda.jpg')).toBe('ISI-FOTO');
  });
});

describe('detak dan partisi', () => {
  const partisi = async () => (await env.db.query<{ n: string }>(
    "SELECT c.relname n FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = 'gb.detak'::regclass ORDER BY 1")).rows.map((r) => r.n);

  it('gb_app tidak bisa membuat partisi (butuh dbPemilik)', async () => {
    await harapGalat(env.db.query("SELECT gb.buat_partisi_detak('2031-06-01')"), '42501');
  });

  it('buat partisi ke depan; detak masuk partisi harinya; lewat retensi dibuang; bawaan tidak disentuh', async () => {
    await dbPemilik.query("SELECT gb.buat_partisi_detak('2031-02-01')");
    env.setJam('2031-02-01T05:00:00.000Z');
    await jalankanPekerja(env.k, { hanya: ['detak'] });
    env.setJam('2031-03-26T20:00:00.000Z'); // 27 Maret WIB
    const h = await kelolaPartisiDetak(dbPemilik, env.k.jam, { hariKeDepan: 2, retensiHari: 30 });
    expect(h).toEqual({ dibuat: ['detak_20310327', 'detak_20310328', 'detak_20310329'], dibuang: ['detak_20310201'], gagal: [] });
    expect(await partisi()).toEqual(['detak_20310327', 'detak_20310328', 'detak_20310329', 'detak_bawaan']);
    await jalankanPekerja(env.k, { hanya: ['detak'] });
    const d = await env.db.query<{ p: string }>("SELECT tableoid::regclass::text p FROM gb.detak WHERE pada = $1", [env.k.jam()]);
    expect(d.rows).toEqual([{ p: 'gb.detak_20310327' }]);
    // idempoten
    expect(await kelolaPartisiDetak(dbPemilik, env.k.jam, { hariKeDepan: 2, retensiHari: 30 })).toEqual({ dibuat: [], dibuang: [], gagal: [] });
  });

  it('hari yang barisnya sudah di partisi bawaan → dilaporkan gagal, tidak melempar', async () => {
    env.setJam('2031-05-01T05:00:00.000Z');
    await jalankanPekerja(env.k, { hanya: ['detak'] }); // tanpa dbPemilik: partisi dilewati, baris ke detak_bawaan
    const h = await jalankanPekerja(env.k, { hanya: ['partisi_detak', 'detak'], dbPemilik, partisiKeDepanHari: 1 });
    expect(h.galat).toEqual([]);
    expect(h.hasil.partisi_detak).toMatchObject({ dibuat: ['detak_20310502'], gagal: [{ nama: 'detak_20310501' }] });
  });
});

describe('ringkasan harian terjadwal', () => {
  it('D dibuat setelah D+1 02:00 WIB; ulang tanpa versi baru; dokumen telat → versi baru', async () => {
    env.setJam('2031-03-26T18:30:00.000Z'); // 27 Maret 01:30 WIB: 26 Maret belum siap
    const a = await ringkasanTerjadwal(env.k);
    expect(a).toEqual([{ tanggal: '2031-03-24', versi: 1, baru: true }, { tanggal: '2031-03-25', versi: 1, baru: true }]);
    expect((await ringkasanTerjadwal(env.k)).map((x) => x.baru)).toEqual([false, false]);
    env.setJam('2031-03-26T19:00:00.000Z');
    expect((await ringkasanTerjadwal(env.k)).find((x) => x.tanggal === '2031-03-26')).toEqual({ tanggal: '2031-03-26', versi: 1, baru: true });
    // permintaan bertanggal H0 tiba telat
    env.setJam('2031-03-26T19:30:00.000Z');
    await intake(env.k, { pengirim: 'pos', badan: badanPos('permintaan', 5, {
      outlet_id: 'OUT-2', item: [{ bahan_id: 'BHN-005', bahan_versi: 1, jumlah: '1', satuan_id: 'ml' }],
    }, { label: 'permintaan-telat', tanggal: '2031-03-25' }) });
    const c = await ringkasanTerjadwal(env.k);
    expect(c.find((x) => x.tanggal === '2031-03-25')).toEqual({ tanggal: '2031-03-25', versi: 2, baru: true });
    const isi = (await env.db.query<{ isi: { dokumen: Record<string, number> } }>(
      "SELECT isi FROM gb.ringkasan_harian WHERE tanggal_bisnis = '2031-03-25' AND versi = 2")).rows[0]!.isi;
    expect(isi.dokumen.permintaan).toBe(4);
  });
});

describe('rekonsiliasi: pelanggaran → antrean KG', () => {
  it('M1 (saldo ≠ Σ buku) dan M8 (Diterima dengan sisa DP) dilaporkan', async () => {
    env.setJam('2031-04-10T03:00:00.000Z');
    await env.pemilik((db) => db.query("UPDATE gb.saldo_lot SET jumlah = jumlah + 1 WHERE lokasi_id = 'GB-01' AND lot_id = $1", [LOT('L-004-A')]));
    await env.db.query("INSERT INTO gb.riwayat_status (dokumen_uuid, status, pada, oleh) VALUES ($1, 'Diterima', $2, 'sys')", [U6A('kiriman-2'), env.k.jam()]);
    try {
      const h = await rekonsiliasiHarian(env.k);
      expect(h.m1).toEqual([{ lokasi_id: 'GB-01', lot_id: LOT('L-004-A'), saldo: '4991.000', buku: '4990.000' }]);
      expect(h.m8).toEqual([{ aturan: 'sisa_dp', kiriman_uuid: U6A('kiriman-2'), status: 'Diterima', sisa: '5.000' }]);
      expect(await antrean('pelanggaran_m1')).toHaveLength(1);
      expect(await antrean('pelanggaran_m8')).toMatchObject([{ dokumen_uuid: U6A('kiriman-2'), aturan: 'sisa_dp', tanggal: '2031-04-10' }]);
    } finally {
      await env.pemilik((db) => db.query("UPDATE gb.saldo_lot SET jumlah = jumlah - 1 WHERE lokasi_id = 'GB-01' AND lot_id = $1", [LOT('L-004-A')]));
      await env.db.query("INSERT INTO gb.riwayat_status (dokumen_uuid, status, pada, oleh) VALUES ($1, 'Ada selisih', $2, 'sys')", [U6A('kiriman-2'), env.k.jam()]);
    }
  });
});

describe('jalankanPekerja dan mulaiPekerja', () => {
  const jumlahDetak = async () => (await env.db.query<{ n: number }>('SELECT count(*)::int n FROM gb.detak')).rows[0]!.n;

  it('hanya tugas jatuh tempo; galat satu tugas tidak menghentikan yang lain', async () => {
    env.setJam('2031-04-20T03:00:00.000Z');
    const keadaan: KeadaanPekerja = { terakhir: {} };
    env.k.penyimpan.mati = true;
    try {
      const n0 = await jumlahDetak();
      const a = await jalankanPekerja(env.k, { keadaan, hanya: ['detak', 'tanda_batas', 'periode'] });
      expect(a.dijalankan).toEqual(['periode', 'detak', 'tanda_batas']);
      expect(a.galat.map((g) => g.tugas)).toEqual(['tanda_batas']);
      expect(a.hasil.periode).toEqual(['2031-04', '2031-05']);
      expect(await jumlahDetak()).toBe(n0 + 1);
      expect((await jalankanPekerja(env.k, { keadaan, hanya: ['detak', 'tanda_batas'] })).dijalankan).toEqual([]);
      env.setJam('2031-04-20T03:00:10.000Z');
      expect((await jalankanPekerja(env.k, { keadaan, hanya: ['detak', 'tanda_batas'] })).dijalankan).toEqual(['detak']);
      env.k.penyimpan.mati = false;
      env.setJam('2031-04-20T03:05:00.000Z');
      const c = await jalankanPekerja(env.k, { keadaan, hanya: ['detak', 'tanda_batas'] });
      expect(c.galat).toEqual([]);
      expect(JSON.parse(env.k.penyimpan.isi.get(KUNCI_TANDA_BATAS)!)).toMatchObject({ epoch: 1, dibuat_pada: '2031-04-20T03:05:00.000Z' });
    } finally {
      env.k.penyimpan.mati = false;
    }
  });

  it('tanpa prasyarat (sumber berkas, dbPemilik) tugasnya dilewati', async () => {
    const h = await jalankanPekerja({ ...env.k, penyimpan: undefined }, { hanya: ['unggah_tertunda', 'partisi_detak', 'tanda_batas'] });
    expect(h.dijalankan).toEqual([]);
    expect(h.dilewati).toContain('unggah_tertunda');
  });

  it('mulaiPekerja: putaran berlanjut walau ada galat; henti bersih', async () => {
    env.setJam('2031-04-21T03:00:00.000Z');
    const n0 = await jumlahDetak();
    const galat: Array<string | null> = [];
    const putaran: HasilPekerja[] = [];
    let selesai!: () => void;
    const tigaKali = new Promise<void>((r) => { selesai = r; });
    env.k.penyimpan.mati = true;
    const p = mulaiPekerja(env.k, {
      hanya: ['detak', 'tanda_batas'], jeda: { tanda_batas: 0 },
      saatGalat: (_e, t) => galat.push(t),
      saatPutaran: (h) => putaran.push(h),
      tidur: async () => {
        env.setJam(new Date(env.k.jam().getTime() + 10_000).toISOString());
        if (putaran.length >= 3) selesai();
        await new Promise((r) => setTimeout(r, 0));
      },
    });
    await tigaKali;
    await p.henti();
    env.k.penyimpan.mati = false;
    expect(putaran.length).toBeGreaterThanOrEqual(3);
    expect(await jumlahDetak()).toBe(n0 + putaran.length);
    expect(galat.slice(0, 3)).toEqual(['tanda_batas', 'tanda_batas', 'tanda_batas']);
    expect(p.keadaan.terakhir.detak).toBeDefined();
  });
});
