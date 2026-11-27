/**
 * API web GB (GB-RINCI 5.d; tugas 9): sesi cookie, router tertutup, matriks izin per
 * sel (peran × rute) dengan audit, saring kolom nilai SG per titik GET, idempotensi,
 * kode galat, override kunci, pengguna/peran. Penangan tanpa soket di atas PGlite
 * (`gb_app`), satu server sungguhan untuk intake + statis + header keamanan.
 */
import { mkdtemp, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { konteksTunggal } from '../../src/http/intake.ts';
import { intake } from '../../src/layanan/intake.ts';
import { jalankan } from '../../src/layanan/dasar.ts';
import { galat } from '../../src/layanan/galat.ts';
import { MATRIKS_IZIN, type Aksi } from '../../src/layanan/izin.ts';
import { buatApiWeb, type ResponsWeb } from '../../src/web/api.ts';
import { TABEL_INDUK, TAMPILAN_KESEHATAN } from '../../src/web/baca.ts';
import { RUTE, type Rute } from '../../src/web/rute.ts';
import { kunciTerlarang } from '../../src/web/saring.ts';
import { PembatasLaju } from '../../src/web/laju.ts';
import { PenyimpanSesiDb, PenyimpanSesiMemori } from '../../src/web/sesi.ts';
import { imporWeb } from '../../src/impor/web.ts';
import { buatServerGb } from '../../src/web/server.ts';
import type { Laporan } from '../../src/web/titik-sambung.ts';
import { sisipDokumen } from '../db/bantu.ts';
import { badanPos, siapkan, uuidBaru, type Lingkungan } from '../layanan/bantu.ts';

const PERAN = ['SG', 'KG', 'AP', 'OW'] as const;
const PENGGUNA: Record<(typeof PERAN)[number], string> = { SG: 'sg1', KG: 'kg1', AP: 'ap1', OW: 'ow1' };

interface Hasil {
  status: number;
  header: Record<string, string>;
  teks: string;
  json: () => any;
}

function pembungkus(api: (r: Parameters<ReturnType<typeof buatApiWeb>>[0]) => Promise<ResponsWeb>) {
  return async (metode: string, url: string, o: { cookie?: string; badan?: unknown; header?: Record<string, string> } = {}): Promise<Hasil> => {
    const badan = o.badan === undefined ? Buffer.alloc(0) : Buffer.from(typeof o.badan === 'string' ? o.badan : JSON.stringify(o.badan));
    const r = await api({
      metode, url: `/api/v1${url}`, badan,
      header: { 'content-type': 'application/json', host: 'gb.lokal', ...(o.cookie ? { cookie: o.cookie } : {}), ...o.header },
    });
    const teks = String(r.badan);
    return { status: r.status, header: r.header, teks, json: () => JSON.parse(teks) };
  };
}

/** Semua kunci terlarang (rekursif) dalam nilai JSON. */
function kunciNilai(v: unknown, jalur = ''): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => kunciNilai(x, `${jalur}[${i}]`));
  if (v === null || typeof v !== 'object') return [];
  return Object.entries(v).flatMap(([k, x]) => [...(kunciTerlarang(k) ? [`${jalur}.${k}`] : []), ...kunciNilai(x, `${jalur}.${k}`)]);
}

const sel = (aksi: Aksi, peran: (typeof PERAN)[number]) => (MATRIKS_IZIN[aksi] as readonly string[])[PERAN.indexOf(peran)]!;

describe('sesi, router, matriks izin', () => {
  let e: Lingkungan;
  let minta: ReturnType<typeof pembungkus>;
  const cookie: Record<string, string> = {};

  async function masuk(id: string, sandi = `sandi:${id}`, m = minta): Promise<string> {
    const r = await m('POST', '/sesi', { badan: { pengguna_id: id, sandi } });
    expect(r.status, r.teks).toBe(200);
    return r.header['Set-Cookie']!.split(';')[0]!;
  }

  const audit = async (pengguna: string, aksi: string, kode: string) =>
    (await e.db.query<{ n: number }>("SELECT count(*)::int AS n FROM gb.audit_log WHERE pengguna_id = $1 AND aksi = $2 AND hasil = 'ditolak' AND kode = $3", [pengguna, aksi, kode])).rows[0]!.n;

  beforeAll(async () => {
    e = await siapkan();
    minta = pembungkus(buatApiWeb({ dengan: konteksTunggal(e.k), cookieAman: false }));
    for (const p of PERAN) cookie[p] = await masuk(PENGGUNA[p]);
  });
  afterAll(() => e.tutup());

  it('login: Set-Cookie HttpOnly SameSite=Strict, token 32 byte; GET /sesi; audit sesi.masuk', async () => {
    const r = await minta('POST', '/sesi', { badan: { pengguna_id: 'kg1', sandi: 'sandi:kg1' } });
    expect(r.status).toBe(200);
    expect(r.json()).toMatchObject({ pengguna_id: 'kg1', peran: ['KG'], lokasi_id: null });
    expect(r.json().aksi).toContain('permintaan.putus');
    expect(r.json().aksi).not.toContain('audit.lihat');
    const c = r.header['Set-Cookie']!;
    expect(c).toMatch(/^gb_sesi=[\w-]{43}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=43200$/);
    expect(r.header['Cache-Control']).toBe('no-store');
    const saya = await minta('GET', '/sesi', { cookie: c.split(';')[0] });
    expect(saya.json()).toMatchObject({ pengguna_id: 'kg1', peran: ['KG'] });
    const a = await e.db.query("SELECT 1 FROM gb.audit_log WHERE pengguna_id = 'kg1' AND aksi = 'sesi.masuk' AND hasil = 'diizinkan'");
    expect(a.rows.length).toBeGreaterThan(0);
  });

  it('login gagal → 401 SESI seragam + audit; nonaktif ditolak; badan rusak → 400', async () => {
    for (const [id, sandi] of [['sg1', 'salah'], ['tidak-ada', 'x'], ['sg-nonaktif', 'sandi:sg-nonaktif']]) {
      const r = await minta('POST', '/sesi', { badan: { pengguna_id: id, sandi } });
      expect(r.status, id).toBe(401);
      expect(r.json().galat).toEqual({ kode: 'SESI', pesan: 'pengguna atau sandi salah' });
      expect(r.header['Set-Cookie']).toBeUndefined();
    }
    expect(await audit('sg1', 'sesi.masuk', 'SESI')).toBeGreaterThan(0);
    const asing = await e.db.query("SELECT detail FROM gb.audit_log WHERE aksi = 'sesi.masuk' AND pengguna_id IS NULL ORDER BY id DESC LIMIT 1");
    expect(asing.rows[0]).toMatchObject({ detail: { pengguna_dilaporkan: 'tidak-ada' } });
    expect((await minta('POST', '/sesi', { badan: { pengguna_id: 'sg1' } })).status).toBe(400);
    expect((await minta('POST', '/sesi', { badan: '{rusak' })).status).toBe(400);
  });

  it('401 SESI: tanpa cookie, cookie asing, setelah logout, setelah kedaluwarsa', async () => {
    expect((await minta('GET', '/stok/lot')).json().galat.kode).toBe('SESI');
    expect((await minta('GET', '/stok/lot', { cookie: 'gb_sesi=palsu' })).status).toBe(401);
    const c = await masuk('ap1');
    expect((await minta('GET', '/po', { cookie: c })).status).toBe(200);
    const keluar = await minta('DELETE', '/sesi', { cookie: c });
    expect(keluar.header['Set-Cookie']).toMatch(/^gb_sesi=; .*Max-Age=0/);
    expect((await minta('GET', '/po', { cookie: c })).status).toBe(401);

    let kini = 1_000_000;
    const mJam = pembungkus(buatApiWeb({ dengan: konteksTunggal(e.k), cookieAman: false, umurSesiDetik: 60, jam: () => kini }));
    const cj = await masuk('ap1', 'sandi:ap1', mJam);
    expect((await mJam('GET', '/po', { cookie: cj })).status).toBe(200);
    kini += 60_001;
    expect((await mJam('GET', '/po', { cookie: cj })).status).toBe(401);
  });

  it('404 path, 405 metode, 400 Content-Type/JSON, 403 lintas asal', async () => {
    expect((await minta('GET', '/tidak-ada', { cookie: cookie.OW })).status).toBe(404);
    expect((await minta('GET', '/po/x/setujui', { cookie: cookie.OW })).status).toBe(405);
    const ct = await minta('POST', '/po', { cookie: cookie.OW, badan: '{}', header: { 'content-type': 'text/plain' } });
    expect([ct.status, ct.json().galat.kode]).toEqual([400, 'BENTUK_RUSAK']);
    expect((await minta('POST', '/po', { cookie: cookie.OW, badan: '[1]' })).status).toBe(400);
    const asal = await minta('POST', '/batas', { cookie: cookie.OW, badan: { kode: 'waste', nilai: '1' }, header: { origin: 'https://jahat.contoh' } });
    expect([asal.status, asal.json().galat.kode]).toEqual([403, 'IZIN']);
    expect((await minta('GET', '/stok/kartu', { cookie: cookie.SG })).status).toBe(400);
  });

  /** Path contoh untuk rute; `:id` diganti `id`. */
  const pathContoh = (r: Rute, id: string) =>
    r.pola.replace(':tabel', 'bahan').replace(':templat', 'bahan').replace(':tampilan', r.aksi === 'stok.lihat' ? 'lot' : 'kotak-keluar').replace(':id', id);

  for (const rute of RUTE) {
    it(`sel matriks ${rute.metode} ${rute.pola} (${rute.aksi})`, async () => {
      for (const peran of PERAN) {
        const p = PENGGUNA[peran];
        const s = sel(rute.aksi, peran);
        const acak = uuidBaru('web-acak');
        if (s === 'N') {
          const sebelum = await audit(p, rute.aksi, 'IZIN');
          const r = await minta(rute.metode, pathContoh(rute, acak), { cookie: cookie[peran], badan: rute.metode === 'POST' ? {} : undefined });
          expect([r.status, r.json().galat?.kode], `${peran} ${rute.aksi}`).toEqual([403, 'IZIN']);
          expect(await audit(p, rute.aksi, 'IZIN'), `audit ${peran} ${rute.aksi}`).toBe(sebelum + 1);
          continue;
        }
        if (s === 'B') {
          expect(rute.pola, 'sel ≠ butuh objek :id').toContain(':id');
          const milikSendiri = await e.pemilik((db) => sisipDokumen(db, 'waste', { oleh: p }));
          const sebelum = await audit(p, rute.aksi, 'PEMBUAT_SAMA');
          const r = await minta(rute.metode, pathContoh(rute, milikSendiri), { cookie: cookie[peran], badan: {} });
          expect([r.status, r.json().galat?.kode], `${peran} ${rute.aksi} atas dokumen sendiri`).toEqual([403, 'PEMBUAT_SAMA']);
          expect(await audit(p, rute.aksi, 'PEMBUAT_SAMA')).toBe(sebelum + 1);
        }
        // Y, atau ≠ atas objek orang lain: lolos pemeriksa izin (galat lain boleh, 500 tidak).
        const r = await minta(rute.metode, pathContoh(rute, acak), { cookie: cookie[peran], badan: rute.metode === 'POST' ? {} : undefined });
        expect([401, 403, 500], `${peran} ${rute.aksi}: ${r.status} ${r.teks}`).not.toContain(r.status);
      }
    });
  }

  it('pengguna_gb.lokasi_id membatasi aksi ke lokasinya; pencabutan peran berlaku seketika', async () => {
    const buat = await minta('POST', '/pengguna', { cookie: cookie.OW, badan: { pengguna_id: 'sg-lok', nama: 'SG Lokasi', sandi: 'sandi-lokasi-1', lokasi_id: 'GB-02', peran: ['SG'] } });
    expect(buat.status, buat.teks).toBe(201);
    const hash = await e.db.query<{ h: string }>("SELECT hash_sandi AS h FROM gb.pengguna_gb WHERE pengguna_id = 'sg-lok'");
    expect(hash.rows[0]!.h).toMatch(/^scrypt\$/);
    const c = await masuk('sg-lok', 'sandi-lokasi-1');
    expect((await minta('GET', '/stok/lot?lokasi_id=GB-02', { cookie: c })).status).toBe(200);
    const luar = await minta('GET', '/stok/lot?lokasi_id=GB-01', { cookie: c });
    expect([luar.status, luar.json().galat.kode]).toEqual([403, 'IZIN']);
    expect(await audit('sg-lok', 'stok.lihat', 'IZIN')).toBe(1);
    // tanpa ?lokasi_id: lokasi pengguna dipaksa (bukan semua lokasi)
    const tanpa = (await minta('GET', '/stok/lot', { cookie: c })).json().baris as Array<{ lokasi_id: string }>;
    expect(tanpa.filter((x) => x.lokasi_id !== 'GB-02')).toEqual([]);
    expect((await minta('GET', '/stok/stok', { cookie: c })).json().baris.filter((x: { lokasi_id: string }) => x.lokasi_id !== 'GB-02')).toEqual([]);
    // POST tanpa lokasi = gudang GB-01 (bawaan layanan) → ditolak untuk pengguna GB-02
    const w = await minta('POST', '/waste', { cookie: c, badan: { uuid: uuidBaru('waste-lok'), alasan: 'x', berkas_foto: uuidBaru('f'), item: [{ bahan_id: 'BHN-015', jumlah: '1' }] } });
    expect([w.status, w.json().galat.kode]).toEqual([403, 'IZIN']);
    expect(await audit('sg-lok', 'waste.catat', 'IZIN')).toBe(1);

    const cabut = await minta('POST', '/pengguna/sg-lok/peran', { cookie: cookie.OW, badan: { peran: 'SG', aksi: 'cabut', alasan: 'pindah' } });
    expect(cabut.json()).toEqual({ pengguna_id: 'sg-lok', peran: [] });
    expect((await minta('GET', '/stok/lot?lokasi_id=GB-02', { cookie: c })).status).toBe(403);
    expect((await minta('POST', '/pengguna/sg-lok/peran', { cookie: cookie.OW, badan: { peran: 'SG', aksi: 'cabut' } })).json().galat.kode).toBe('STATUS_TIDAK_SAH');

    const nonaktif = await minta('POST', '/pengguna/sg-lok', { cookie: cookie.OW, badan: { aktif: false } });
    expect(nonaktif.json()).toEqual({ pengguna_id: 'sg-lok', diubah: ['aktif'] });
    expect((await minta('GET', '/sesi', { cookie: c })).status).toBe(401);
  });

  it('lokasi efektif dihitung layanan, bukan klien: ?lokasi_id/badan milik sendiri tidak membuka aksi GB-01; opname lintas lokasi (dua arah); GET berlokasi tersaring', async () => {
    const buat = async (id: string, lokasi: string, peran: string[]) => {
      const r = await minta('POST', '/pengguna', { cookie: cookie.OW, badan: { pengguna_id: id, nama: id, sandi: `sandi-${id}-1`, lokasi_id: lokasi, peran } });
      expect(r.status, r.teks).toBe(201);
      return masuk(id, `sandi-${id}-1`);
    };
    const sg2 = await buat('sg-lok2', 'GB-02', ['SG']);
    const kg1 = await buat('kg-lok1', 'GB-01', ['KG']);
    const kg2 = await buat('kg-lok2', 'GB-02', ['KG']);
    // (a) aksi yang layanannya hanya GB-01: lokasi klien diabaikan
    const w = { uuid: uuidBaru('w-lok2'), alasan: 'x', berkas_foto: uuidBaru('f'), item: [{ bahan_id: 'BHN-015', jumlah: '1' }] };
    for (const [path, badan] of [['/waste?lokasi_id=GB-02', w], ['/waste', { ...w, lokasi_id: 'GB-02' }]] as const) {
      const r = await minta('POST', path, { cookie: sg2, badan });
      expect([r.status, r.json().galat.kode], path).toEqual([403, 'IZIN']);
    }
    expect((await e.db.query("SELECT count(*)::int AS n FROM gb.buku_mutasi m JOIN gb.dokumen d ON d.uuid = m.dokumen_uuid WHERE d.dibuat_oleh = 'sg-lok2'")).rows[0]!.n).toBe(0);
    // (b) opname: lokasi = draf
    // gudang kedua nyata (fixture hanya GB-01 + DP virtual): draf harus di gudang aktif non-virtual
    await e.pemilik((db) => db.query("INSERT INTO gb.lokasi_gudang (lokasi_id, versi, nama, virtual, dibuat_oleh) VALUES ('GB-02', 1, 'Gudang Besar 02', false, 'ap1') ON CONFLICT DO NOTHING"));
    const op1 = uuidBaru('op-gb01');
    const op2 = uuidBaru('op-gb02');
    expect((await minta('POST', '/opname', { cookie: cookie.OW, badan: { draf_id: op1, alasan: 'opname ulang uji' } })).status).toBe(201);
    expect((await minta('POST', '/opname', { cookie: cookie.OW, badan: { draf_id: op2, lokasi_id: 'GB-02', alasan: 'opname ulang uji' } })).status).toBe(201);
    const hitung = (c: string, id: string) => minta('POST', `/opname/${id}/hitung`, { cookie: c, badan: { item: [] } });
    expect((await hitung(kg1, op2)).json().galat.kode).toBe('IZIN');
    expect((await hitung(kg2, op1)).json().galat.kode).toBe('IZIN');
    expect((await hitung(kg2, op2)).json().galat?.kode).not.toBe('IZIN'); // drafnya sendiri: lolos izin
    expect((await hitung(kg1, op1)).json().galat?.kode).not.toBe('IZIN');
    expect((await minta('POST', `/opname/${op2}/tolak`, { cookie: kg1, badan: { alasan: 'x' } })).json().galat.kode).toBe('IZIN');
    // (c) GET tersaring
    const opKg2 = (await minta('GET', '/opname', { cookie: kg2 })).json().baris.map((x: { draf_id: string }) => x.draf_id);
    expect(opKg2).toContain(op2);
    expect(opKg2).not.toContain(op1);
    expect((await minta('GET', `/opname/${op1}`, { cookie: kg2 })).status).toBe(404);
    expect((await minta('GET', `/opname/${op1}`, { cookie: kg1 })).status).toBe(200);
    for (const p of ['/kiriman', '/retur', '/permintaan', '/penerimaan', '/po', '/persetujuan', '/saldo-awal']) {
      expect((await minta('GET', p, { cookie: kg2 })).json().baris, p).toEqual([]);
    }
    expect((await minta('GET', '/kesehatan/kotak-keluar', { cookie: kg2 })).status).toBe(403);
    expect((await minta('GET', '/kesehatan/kotak-keluar', { cookie: kg1 })).status).toBe(200);
    expect((await minta('GET', '/opname?lokasi_id=GB-01', { cookie: kg2 })).status).toBe(403);
    // P1/P2: lokasi_id kosong atau ganda tidak melepas filter (400 untuk semua pengguna), P3: rute berlingkup gudang → 403
    const kode = async (c: string, p: string) => { const r = await minta('GET', p, { cookie: c }); return [r.status, r.json().galat?.kode]; };
    for (const p of ['/stok/lot?lokasi_id=', '/stok/stok?lokasi_id=', '/laporan/nilai?lokasi_id=', '/kesehatan/nomor?lokasi_id=', `/opname/${op1}?lokasi_id=`,
      '/laporan/nilai?lokasi_id=GB-02&lokasi_id=GB-01', '/stok/lot?lokasi_id=GB-02&lokasi_id=GB-01&format=csv']) {
      expect(await kode(kg2, p), p).toEqual([400, 'BENTUK_RUSAK']);
      expect(await kode(cookie.OW!, p), `OW ${p}`).toEqual([400, 'BENTUK_RUSAK']);
    }
    for (const p of ['/po/saran', '/laporan/stok?periode=2031-03&per=jenis', '/laporan/waste-per-pengguna?periode=2031-03', '/pemulihan/ketik-ulang', '/kesehatan/nomor']) {
      expect(await kode(kg2, p), p).toEqual([403, 'IZIN']);
    }
    const ap2 = await buat('ap-lok2', 'GB-02', ['AP']);
    expect(await kode(ap2, '/po/saran')).toEqual([403, 'IZIN']);
    const coba = await minta('POST', '/kotak-keluar/1/coba-lagi', { cookie: ap2, badan: {} });
    expect([coba.status, coba.json().galat.kode]).toEqual([403, 'IZIN']);
    // M4: OW tidak boleh berlokasi (OW = pengelola lintas lokasi)
    const owLok = await minta('POST', '/pengguna', { cookie: cookie.OW, badan: { pengguna_id: 'ow-lok', nama: 'x', sandi: 'sandi-ow-lok-1', lokasi_id: 'GB-02', peran: ['OW'] } });
    expect([owLok.status, owLok.json().galat.kode]).toEqual([400, 'BENTUK_RUSAK']);
    expect((await minta('POST', '/pengguna/kg-lok2/peran', { cookie: cookie.OW, badan: { peran: 'OW', aksi: 'beri' } })).json().galat.kode).toBe('BENTUK_RUSAK');
    expect((await minta('POST', '/pengguna/ow1', { cookie: cookie.OW, badan: { lokasi_id: 'GB-02' } })).json().galat.kode).toBe('BENTUK_RUSAK');
  });

  it('P3 enumerasi: pengguna GB-02 (SG, KG, AP) di SETIAP rute → rute gudang 403; rute berlokasi tanpa data GB-01; rute tulis tanpa mutasi GB-01', async () => {
    const id = { SG: 'sg-enum2', KG: 'kg-enum2', AP: 'ap-enum2' } as const;
    const c: Record<string, string> = {};
    for (const [pr, u] of Object.entries(id)) {
      expect((await minta('POST', '/pengguna', { cookie: cookie.OW, badan: { pengguna_id: u, nama: u, sandi: `sandi-${u}-1`, lokasi_id: 'GB-02', peran: [pr] } })).status).toBe(201);
      c[pr] = await masuk(u, `sandi-${u}-1`) as string;
    }
    const mutasiGb01 = async () => (await e.db.query<{ n: number }>("SELECT count(*)::int AS n FROM gb.buku_mutasi WHERE lokasi_id IN ('GB-01', 'DP')")).rows[0]!.n;
    const awal = await mutasiGb01();
    const draf01 = (await e.db.query<{ d: string }>("SELECT draf_id::text AS d FROM gb.draf WHERE jenis = 'opname' AND isi ->> 'lokasi_id' = 'GB-01' LIMIT 1")).rows[0]?.d;
    for (const rute of RUTE) {
      for (const pr of ['SG', 'KG', 'AP'] as const) {
        if (sel(rute.aksi, pr) === 'N') continue;
        const path = pathContoh(rute, draf01 ?? uuidBaru('x'));
        const r = await minta(rute.metode, path, { cookie: c[pr], badan: rute.metode === 'POST' ? {} : undefined });
        expect(r.status, `${pr} ${rute.metode} ${path}: ${r.teks.slice(0, 200)}`).not.toBe(500);
        if (rute.lingkup === 'gudang') expect([r.status, r.json().galat?.kode], `${pr} ${path}`).toEqual([403, 'IZIN']);
        if (rute.lingkup === 'lokasi' && r.status === 200) expect(r.teks, `${pr} ${path}`).not.toContain('GB-01');
      }
    }
    expect(await mutasiGb01()).toBe(awal);
    expect(RUTE.filter((r) => !['gudang', 'lokasi', 'layanan', 'bebas'].includes(r.lingkup)).map((r) => r.pola)).toEqual([]);
  });

  it('minimal satu OW aktif; batas versi baru; pengguna ganda ditolak', async () => {
    const r = await minta('POST', '/pengguna/ow1', { cookie: cookie.OW, badan: { aktif: false } });
    expect([r.status, r.json().galat.kode]).toEqual([409, 'STATUS_TIDAK_SAH']);
    expect((await minta('POST', '/pengguna/ow1/peran', { cookie: cookie.OW, badan: { peran: 'OW', aksi: 'cabut' } })).status).toBe(409);
    const b = await minta('POST', '/batas', { cookie: cookie.OW, badan: { kode: 'waste', nilai: '750000' } });
    expect(b.json()).toEqual({ kode: 'waste', versi: 2, nilai: '750000', aktif: true });
    expect((await minta('POST', '/batas', { cookie: cookie.OW, badan: { kode: 'waste', nilai: '-1' } })).status).toBe(400);
    expect((await minta('POST', '/pengguna', { cookie: cookie.OW, badan: { pengguna_id: 'kg1', nama: 'x', sandi: '12345678' } })).status).toBe(409);
    expect((await minta('POST', '/pengguna', { cookie: cookie.OW, badan: { pengguna_id: 'Huruf Besar', nama: 'x', sandi: '12345678' } })).status).toBe(400);
  });

  it('laporan dan impor: 501 BELUM_ADA tanpa titik sambung; diteruskan bila disuntik', async () => {
    const r = await minta('GET', '/laporan/stok', { cookie: cookie.KG });
    expect([r.status, r.json().galat.kode]).toEqual([501, 'BELUM_ADA']);
    const lap: Laporan = {
      buat: async (_k, jenis, kueri, oleh) => ({ jenis, kueri, oleh: oleh.pengguna_id, ...(jenis === 'stok' ? { kolom: ['nama', 'bahan_id'] } : {}), baris: [{ bahan_id: 'B', nilai_rp: 5n, nama: 'N' }] }),
    };
    const dipanggil: unknown[] = [];
    const m = pembungkus(buatApiWeb({
      dengan: konteksTunggal(e.k), cookieAman: false, laporan: lap,
      impor: { impor: async (_k, x) => { dipanggil.push(x); return x.kueri.salah ? { berkas_sah: false, ditahan: null } : { baris: 1, ditahan: null }; } },
    }));
    const c = await masuk('ow1', 'sandi:ow1', m);
    const j = await m('GET', '/laporan/waste-per-pengguna?periode=2031-03', { cookie: c });
    expect(j.json()).toEqual({ jenis: 'waste_pengguna', kueri: { periode: '2031-03' }, oleh: 'ow1', baris: [{ bahan_id: 'B', nilai_rp: '5', nama: 'N' }] });
    const csv = await m('GET', '/laporan/nilai?format=csv', { cookie: c });
    expect(csv.header['Content-Type']).toMatch(/^text\/csv/);
    expect(csv.teks).toBe('bahan_id,nilai_rp,nama\r\nB,5,N\r\n');
    expect((await m('GET', '/laporan/stok?format=csv', { cookie: c })).teks).toBe('nama,bahan_id,nilai_rp\r\nN,B,5\r\n');
    const imp = await m('POST', '/impor/bahan?periksa=1', { cookie: c, badan: 'sku,nama\nA,B', header: { 'content-type': 'text/csv' } });
    expect([imp.status, imp.json()]).toEqual([200, { baris: 1, ditahan: null }]);
    expect((await m('POST', '/impor/bahan?salah=1', { cookie: c, badan: 'x', header: { 'content-type': 'text/csv' } })).status).toBe(422);
    expect(dipanggil[0]).toMatchObject({ templat: 'bahan', oleh: 'ow1', jenis_konten: 'text/csv', kueri: { periksa: '1' } });
  });
});

describe('saring nilai SG per titik, alur, idempotensi, override', () => {
  let e: Lingkungan;
  let minta: ReturnType<typeof pembungkus>;
  const c: Record<string, string> = {};
  const fotoSg = uuidBaru('foto-sg');
  const fotoKg = uuidBaru('foto-kg');

  const masuk = async (id: string, sandi = `sandi:${id}`) => {
    const r = await minta('POST', '/sesi', { badan: { pengguna_id: id, sandi } });
    expect(r.status, r.teks).toBe(200);
    return r.header['Set-Cookie']!.split(';')[0]!;
  };

  beforeAll(async () => {
    e = await siapkan();
    minta = pembungkus(buatApiWeb({ dengan: konteksTunggal(e.k), cookieAman: false }));
    for (const p of PERAN) c[p] = await masuk(PENGGUNA[p]);
    expect((await minta('POST', '/pengguna', { cookie: c.OW, badan: { pengguna_id: 'sgkg', nama: 'SG+KG', sandi: 'sandi-sgkg-1', peran: ['SG', 'KG'] } })).status).toBe(201);
    c.SGKG = await masuk('sgkg', 'sandi-sgkg-1');

    // Data bernilai: PO, harga standar ditahan di kotak keluar, permintaan → keputusan → siapkan → kiriman, waste.
    const po = await minta('POST', '/po', { cookie: c.AP, badan: { uuid: uuidBaru('po'), vendor_id: 'VND-1', item: [{ bahan_id: 'BHN-001', jumlah: '1', satuan_id: 'karung', harga_beli_rp: '100000' }] } });
    expect(po.status, po.teks).toBe(201);
    const harga = uuidBaru('harga');
    expect((await minta('POST', '/harga-standar', { cookie: c.AP, badan: { uuid: harga, bahan_id: 'BHN-001', berlaku_sejak: '2031-04-01T00:00:00Z', harga_rp: '99' } })).status).toBe(201);
    await e.db.query("UPDATE gb.kotak_keluar SET status = 'ditahan', galat_terakhir = 'HTTP 422' WHERE dokumen_uuid = $1", [harga]);
    for (const [foto, p] of [[fotoSg, 'SG'], [fotoKg, 'KG']] as const) {
      const b = await minta('POST', '/berkas', { cookie: c[p], badan: { berkas_id: foto, isi_base64: Buffer.from(`foto ${p}`).toString('base64') } });
      expect(b.status, b.teks).toBe(201);
      expect(b.json()).toEqual({ berkas_id: foto, kode: null });
    }
    // penerimaan (faktur) + waste besar menunggu persetujuan OW, untuk rute baca
    const poTerima = uuidBaru('po-terima');
    expect((await minta('POST', '/po', { cookie: c.OW, badan: { uuid: poTerima, vendor_id: 'VND-1', item: [{ bahan_id: 'BHN-001', jumlah: '40', satuan_id: 'karung', harga_beli_rp: '100000' }] } })).status).toBe(201);
    expect((await minta('POST', `/po/${poTerima}/kirim`, { cookie: c.OW, badan: {} })).status).toBe(200);
    const terima = await minta('POST', '/penerimaan', { cookie: c.SG, badan: { uuid: uuidBaru('terima'), po_uuid: poTerima, vendor_id: 'VND-1', nomor_faktur: 'F-001', tanggal_faktur: '2031-03-25', termin_hari: 30,
      item: [{ po_baris: 1, bahan_id: 'BHN-001', jumlah: '40', satuan_id: 'karung', kedaluwarsa: '2031-12-31', harga_faktur_rp: '100000' }] } });
    expect(terima.status, terima.teks).toBe(201);
    const w = await minta('POST', '/waste', { cookie: c.SG, badan: { uuid: uuidBaru('waste-besar'), alasan: 'banjir', berkas_foto: fotoSg, item: [{ bahan_id: 'BHN-001', jumlah: '1000000' }] } });
    expect(w.json(), w.teks).toMatchObject({ status: 'Menunggu persetujuan' });
  });
  afterAll(() => e.tutup());

  it('alur permintaan → keputusan (KG) → siapkan + kirim (SG): respons SG tanpa kolom nilai', async () => {
    const b = badanPos('permintaan', 1, { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-004', bahan_versi: 1, jumlah: '1', satuan_id: 'kg' }] }, { label: 'web-1' });
    await intake(e.k, { pengirim: 'pos', badan: b });
    const daftar = await minta('GET', '/permintaan?status=Diajukan', { cookie: c.SG });
    expect(daftar.json().baris).toMatchObject([{ uuid: b.uuid, outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-004', jumlah_dasar: '1000.000', tersedia: '5000.000' }] }]);
    const kp = uuidBaru('kp');
    const putus = await minta('POST', '/keputusan', { cookie: c.KG, badan: { uuid: kp, permintaan_uuid: b.uuid, item: [{ permintaan_baris: 1, jumlah_kirim: '1000' }] } });
    expect(putus.status, putus.teks).toBe(201);
    const ki = uuidBaru('ki');
    const siap = await minta('POST', '/kiriman/draf', { cookie: c.SG, badan: { uuid: ki, keputusan_uuid: kp, item: [{ keputusan_baris: 1, jumlah: '1000' }] } });
    expect(siap.status, siap.teks).toBe(200);
    expect(siap.json()).toMatchObject({ draf_id: ki, status: 'Disiapkan', usulan: [{ bahan_id: 'BHN-004', lot: [{ jumlah: '1000.000' }] }] });
    const kirim = await minta('POST', '/kiriman', { cookie: c.SG, badan: { uuid: ki, keputusan_uuid: kp, item: [{ keputusan_baris: 1, jumlah: '1000' }] } });
    expect(kirim.status, kirim.teks).toBe(201);
    expect(kunciNilai(kirim.json())).toEqual([]);
    expect((await minta('POST', '/kiriman/draf', { cookie: c.SG, badan: { uuid: ki, keputusan_uuid: kp, item: [{ keputusan_baris: 1, jumlah: '1' }] } })).json().galat.kode).toBe('STATUS_TIDAK_SAH');
  });

  it('respons POST: waste SG tanpa nilai_rp, KG dengan nilai_rp', async () => {
    const badan = (foto: string) => ({ uuid: uuidBaru('waste'), alasan: 'rusak', berkas_foto: foto, item: [{ bahan_id: 'BHN-015', jumlah: '1' }] });
    const sg = await minta('POST', '/waste', { cookie: c.SG, badan: badan(fotoSg) });
    expect(sg.status, sg.teks).toBe(201);
    expect(sg.json()).not.toHaveProperty('nilai_rp');
    expect(sg.json()).toMatchObject({ status: 'Dicatat' });
    const kg = await minta('POST', '/waste', { cookie: c.KG, badan: badan(fotoKg) });
    expect(kg.json()).toHaveProperty('nilai_rp');
  });

  it('rute baca layar: kiriman (status, batas, sisa jam, pembuat), keputusan aktif per permintaan, retur, persetujuan, opname/saldo awal, pengguna, batas, periode, saran PO, faktur, harga lot', async () => {
    const kiriman = (await minta('GET', '/kiriman?status=Dikirim', { cookie: c.KG })).json().baris;
    expect(kiriman.length).toBeGreaterThan(0);
    expect(kiriman[0]).toMatchObject({ status: 'Dikirim', dibuat_oleh: 'sg1', dibalik: false, outlet_id: 'OUT-P' });
    expect(Number(kiriman[0].sisa_jam)).toBeGreaterThan(0);
    expect(kiriman[0].item[0]).toHaveProperty('nilai_rp');
    expect(kiriman[0].item[0]).not.toHaveProperty('xid8');
    const kSg = (await minta('GET', '/kiriman', { cookie: c.SG })).json().baris;
    expect(kunciNilai(kSg)).toEqual([]);
    expect((await minta('GET', '/kiriman?tanggal=2031-03-24', { cookie: c.SG })).json().baris).toEqual([]);
    expect((await minta('GET', '/kiriman?tanggal=kemarin', { cookie: c.SG })).status).toBe(400);
    expect((await minta('GET', `/kiriman?permintaan_uuid=${kiriman[0].permintaan_uuid}`, { cookie: c.SG })).json().baris).toHaveLength(1);

    const perm = (await minta('GET', '/permintaan', { cookie: c.SG })).json().baris.find((x: { uuid: string }) => x.uuid === kiriman[0].permintaan_uuid);
    expect(perm.keputusan_aktif).toMatchObject({ uuid: kiriman[0].keputusan_uuid, item: [{ baris: 1, bahan_id: 'BHN-004', jumlah_kirim: '1000.000', dikirim: '1000.000' }] });

    const r = badanPos('retur', 7, { outlet_id: 'OUT-P', alasan: 'berlebih', kiriman_uuid: null, item: [{ bahan_id: 'BHN-013', jumlah: '5', satuan_id: 'ml' }] }, { label: 'web-retur' });
    await intake(e.k, { pengirim: 'pos', badan: r });
    const retur = (await minta('GET', '/retur?status=Menunggu hitung', { cookie: c.SG })).json().baris;
    expect(retur).toMatchObject([{ uuid: r.uuid, outlet_id: 'OUT-P', status: 'Menunggu hitung', terima_retur_uuid: null, item: [{ baris: 1, bahan_id: 'BHN-013' }] }]);

    const setuju = (await minta('GET', '/persetujuan', { cookie: c.OW })).json().baris;
    expect(setuju).toMatchObject([{ jenis: 'waste', status: 'Menunggu persetujuan', dibuat_oleh: 'sg1', alasan: 'banjir' }]);
    expect(Number(setuju[0].nilai_rp)).toBeLessThan(0);
    expect(kunciNilai((await minta('GET', '/persetujuan', { cookie: c.SG })).json())).toEqual([]);

    const op = uuidBaru('opname');
    expect((await minta('POST', '/opname', { cookie: c.KG, badan: { draf_id: op } })).status).toBe(201);
    expect((await minta('GET', `/opname/${op}`, { cookie: c.SG })).json()).toMatchObject({ draf_id: op, jenis: 'opname', status: 'Dibuka', pemilik: 'kg1', nomor: null });
    expect((await minta('GET', '/opname?status=Dibuka', { cookie: c.OW })).json().baris.map((x: { draf_id: string }) => x.draf_id)).toContain(op);
    expect((await minta('GET', `/opname/${uuidBaru('x')}`, { cookie: c.KG })).status).toBe(404);
    expect((await minta('GET', '/saldo-awal', { cookie: c.KG })).json()).toEqual({ baris: [] });
    expect((await minta('GET', `/saldo-awal/${uuidBaru('x')}`, { cookie: c.KG })).status).toBe(404);

    const peng = await minta('GET', '/pengguna', { cookie: c.OW });
    expect(peng.json().baris.find((x: { pengguna_id: string }) => x.pengguna_id === 'sg1')).toEqual({ pengguna_id: 'sg1', nama: expect.any(String), aktif: true, lokasi_id: null, peran: ['SG'] });
    expect(peng.teks).not.toMatch(/hash_sandi|contoh\$|scrypt\$/);
    expect(peng.json().baris.map((x: { pengguna_id: string }) => x.pengguna_id)).not.toContain('sys');
    expect((await minta('GET', '/pengguna', { cookie: c.KG })).status).toBe(403);

    const bts = (await minta('GET', '/induk/batas', { cookie: c.SG })).json().baris;
    expect(bts.map((x: { kode: string }) => x.kode).sort()).toEqual(['opname', 'penyesuaian', 'po_nominal', 'verifikasi_hari', 'waste']);
    expect((await minta('GET', '/induk/periode', { cookie: c.SG })).json().baris[0]).toMatchObject({ periode: expect.stringMatching(/^\d{4}-\d{2}$/), tanggal_opname: expect.any(String) });

    const saran = (await minta('GET', '/po/saran', { cookie: c.AP })).json();
    expect(saran).toMatchObject({ judul: expect.stringContaining('Saran PO'), kolom: expect.arrayContaining(['bahan_id', 'saran']) });

    const fak = (await minta('GET', '/penerimaan?vendor_id=VND-1&nomor_faktur=%20f-001%20', { cookie: c.KG })).json().baris;
    expect(fak).toMatchObject([{ vendor_id: 'VND-1', nomor_faktur: 'F-001', aktif: true, dibuat_oleh: 'sg1' }]);
    expect((await minta('GET', '/penerimaan?vendor_id=VND-2&nomor_faktur=F-001', { cookie: c.KG })).json().baris).toEqual([]);

    const lotKg = (await minta('GET', '/stok/lot?bahan_id=BHN-004', { cookie: c.KG })).json().baris;
    expect(lotKg[0].harga_rp).toMatch(/^\d+$/);
    expect((await minta('GET', '/stok/lot?bahan_id=BHN-004', { cookie: c.SG })).json().baris[0]).not.toHaveProperty('harga_rp');
  });

  /** Setiap rute GET yang boleh dibaca SG, dengan semua tampilan/tabel dan varian CSV. */
  const titikSg = (): string[] => {
    const varian: Partial<Record<Aksi, string[]>> = {
      'induk.lihat': TABEL_INDUK.flatMap((t) => [`/induk/${t}`, `/induk/${t}?riwayat=1`]),
      'po.lihat': ['/po', '/po?format=csv', '/po/saran', '/po/saran?format=csv', '/penerimaan', '/penerimaan?format=csv'],
      'permintaan.lihat': ['/permintaan', '/permintaan?format=csv', '/kiriman', '/kiriman?tanggal=2031-03-25', '/kiriman?format=csv', '/retur'],
      'stok.lihat': ['/persetujuan', '/opname', '/saldo-awal', '/stok/stok', '/stok/lot', '/stok/kartu?bahan_id=BHN-015', '/stok/lot?format=csv', '/stok/kartu?bahan_id=BHN-004&format=csv', '/stok/stok?format=csv'],
      'kesehatan.lihat': TAMPILAN_KESEHATAN.map((t) => `/kesehatan/${t}`),
    };
    const rute = RUTE.filter((r) => r.metode === 'GET' && sel(r.aksi, 'SG') !== 'N');
    expect(rute.filter((r) => !varian[r.aksi]).map((r) => r.pola), 'rute GET SG tanpa uji saring').toEqual([]);
    return rute.flatMap((r) => varian[r.aksi]!);
  };

  const kunciRespons = (r: Hasil): string[] =>
    r.header['Content-Type']!.startsWith('text/csv') ? r.teks.split('\r\n')[0]!.split(',').filter(kunciTerlarang) : kunciNilai(r.json());

  it('setiap titik GET: SG tanpa kunci terlarang; KG/OW/SG+KG memuatnya bila data ada', async () => {
    const adaNilai = new Set(['/po', '/po?format=csv', '/kiriman', '/kiriman?tanggal=2031-03-25', '/persetujuan', '/penerimaan', '/stok/stok', '/stok/lot', '/stok/kartu?bahan_id=BHN-015', '/stok/lot?format=csv',
      '/stok/kartu?bahan_id=BHN-004&format=csv', '/stok/stok?format=csv', '/kesehatan/kotak-keluar']);
    const titik = titikSg();
    for (const t of adaNilai) expect(titik, t).toContain(t);
    for (const t of titik) {
      const sg = await minta('GET', t, { cookie: c.SG });
      expect(sg.status, `${t}: ${sg.teks}`).toBe(200);
      expect(kunciRespons(sg), `SG ${t}`).toEqual([]);
      for (const p of ['KG', 'OW', 'SGKG']) {
        const r = await minta('GET', t, { cookie: c[p] });
        expect(r.status, `${p} ${t}`).toBe(200);
        if (adaNilai.has(t)) expect(kunciRespons(r).length, `${p} ${t} memuat kolom nilai`).toBeGreaterThan(0);
      }
    }
    const kg = (await minta('GET', '/kesehatan/kotak-keluar', { cookie: c.KG })).json();
    expect(kg.ditahan[0].payload.isi.harga_rp).toBe('99');
    const sg = (await minta('GET', '/kesehatan/kotak-keluar', { cookie: c.SG })).json();
    expect(sg.ditahan[0].payload.isi).not.toHaveProperty('harga_rp');
    expect(sg.ditahan[0].payload.isi.bahan_id).toBe('BHN-001');
    const kartu = (await minta('GET', '/stok/kartu?bahan_id=BHN-015', { cookie: c.KG })).json().baris;
    expect(kartu[0]).toHaveProperty('harga_standar_versi');
    expect(kartu.at(-1)).toMatchObject({ jenis_mutasi: 'waste', jumlah: '-1.000' });
  });

  it('idempotensi 3(c): uuid sama + isi sama = respons pertama; isi beda → 409 KONFLIK_ISI', async () => {
    const badan = { uuid: uuidBaru('po-idem'), vendor_id: 'VND-2', item: [{ bahan_id: 'BHN-010', jumlah: '2', satuan_id: 'kg', harga_beli_rp: '50000' }] };
    const a = await minta('POST', '/po', { cookie: c.KG, badan });
    const b = await minta('POST', '/po', { cookie: c.KG, badan });
    expect(a.status).toBe(201);
    expect(b.json()).toEqual(a.json());
    const beda = await minta('POST', '/po', { cookie: c.KG, badan: { ...badan, item: [{ ...badan.item[0], jumlah: '3' }] } });
    expect([beda.status, beda.json().galat.kode]).toEqual([409, 'KONFLIK_ISI']);
    const n = await e.db.query('SELECT 1 FROM gb.dokumen WHERE uuid = $1', [badan.uuid]);
    expect(n.rows).toHaveLength(1);
  });

  it('kode galat 5.d dari layanan: PEMBUAT_SAMA lewat router, ALASAN_WAJIB, TIDAK_ADA, STATUS_TIDAK_SAH', async () => {
    const po = { uuid: uuidBaru('po-ow'), vendor_id: 'VND-1', item: [{ bahan_id: 'BHN-001', jumlah: '100', satuan_id: 'karung', harga_beli_rp: '9000000' }] };
    const dibuatOw = await minta('POST', '/po', { cookie: c.OW, badan: po });
    expect(dibuatOw.json()).toMatchObject({ status: 'Disetujui' });
    const sendiri = await minta('POST', `/po/${po.uuid}/setujui`, { cookie: c.OW, badan: {} });
    expect([sendiri.status, sendiri.json().galat.kode]).toEqual([403, 'PEMBUAT_SAMA']);
    const poKg = { ...po, uuid: uuidBaru('po-kg') };
    expect((await minta('POST', '/po', { cookie: c.KG, badan: poKg })).json()).toMatchObject({ status: 'Diajukan' });
    expect((await minta('POST', `/po/${poKg.uuid}/tolak`, { cookie: c.OW, badan: {} })).json().galat.kode).toBe('ALASAN_WAJIB');
    expect((await minta('POST', `/po/${poKg.uuid}/setujui`, { cookie: c.OW, badan: {} })).json()).toEqual({ uuid: poKg.uuid, status: 'Disetujui' });
    expect((await minta('POST', `/po/${poKg.uuid}/setujui`, { cookie: c.OW, badan: {} })).json().galat.kode).toBe('STATUS_TIDAK_SAH');
    expect((await minta('POST', `/po/${uuidBaru('x')}/kirim`, { cookie: c.KG, badan: {} })).status).toBe(404);
    expect((await minta('POST', '/po/bukan-uuid/kirim', { cookie: c.KG, badan: {} })).json().galat.kode).toBe('BENTUK_RUSAK');
  });

  it('antrean coba lagi (AP/OW): ditahan → antre', async () => {
    const id = (await e.db.query<{ id: number }>("SELECT id::int FROM gb.kotak_keluar WHERE status = 'ditahan' LIMIT 1")).rows[0]!.id;
    expect((await minta('POST', `/kotak-keluar/${id}/coba-lagi`, { cookie: c.AP, badan: {} })).json()).toEqual({ id, status: 'antre' });
    expect((await minta('POST', '/kotak-keluar/999999/coba-lagi', { cookie: c.AP, badan: {} })).status).toBe(404);
  });

  it('override kunci: override dari badan diabaikan; KG menyimpan ulang isi yang sama atas nama SG', async () => {
    await e.pemilik(async (db) => {
      const op = await sisipDokumen(db, 'opname');
      await db.query("INSERT INTO gb.kunci_stok (lokasi_id, tanggal_kunci, opname_uuid) VALUES ('GB-01', '2031-03-25', $1)", [op]);
    });
    const badan = { uuid: uuidBaru('waste-telat'), alasan: 'lupa input', berkas_foto: fotoSg, tanggal_bisnis: '2031-03-24', item: [{ bahan_id: 'BHN-015', jumlah: '1' }] };
    const tolak = await minta('POST', '/waste', { cookie: c.SG, badan: { ...badan, override: { oleh: 'kg1', alasan: 'palsu' } } });
    expect([tolak.status, tolak.json().galat.kode]).toEqual([422, 'TANGGAL_TERKUNCI']);
    const sgSendiri = await minta('POST', '/override-kunci', { cookie: c.SG, badan: { jenis: 'waste', isi: badan, alasan: 'x' } });
    expect([sgSendiri.status, sgSendiri.json().galat.kode]).toEqual([403, 'IZIN']);
    const ubah = await minta('POST', '/override-kunci', { cookie: c.KG, badan: { jenis: 'waste', isi: { ...badan, item: [{ bahan_id: 'BHN-015', jumlah: '2' }] }, alasan: 'telat' } });
    expect([ubah.status, ubah.json().galat.kode]).toEqual([409, 'KONFLIK_ISI']);
    expect((await minta('POST', '/override-kunci', { cookie: c.KG, badan: { jenis: 'waste', isi: badan } })).json().galat.kode).toBe('ALASAN_WAJIB');
    const ok = await minta('POST', '/override-kunci', { cookie: c.KG, badan: { jenis: 'waste', isi: { ...badan, override: { oleh: 'ow1', alasan: 'x' } }, alasan: 'telat input' } });
    expect(ok.status, ok.teks).toBe(201);
    const d = await e.db.query('SELECT dibuat_oleh, override_oleh, override_alasan, tanda FROM gb.dokumen WHERE uuid = $1', [badan.uuid]);
    expect(d.rows[0]).toEqual({ dibuat_oleh: 'sg1', override_oleh: 'kg1', override_alasan: 'telat input', tanda: ['override_kunci'] });
  });
});

describe('server gabungan (intake + API + statis)', () => {
  let e: Lingkungan;
  let s: Server;
  let base: string;
  beforeAll(async () => {
    e = await siapkan();
    const dir = await mkdtemp(join(tmpdir(), 'gb-statis-'));
    await writeFile(join(dir, 'index.html'), '<!doctype html><title>GB</title>');
    await writeFile(join(dir, 'app.js'), 'export {};');
    s = buatServerGb({ dengan: konteksTunggal(e.k), direktoriStatis: dir, cookieAman: false });
    await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>((ok) => { s.closeAllConnections(); s.close(() => ok()); });
    await e.tutup();
  });

  it('laju di belakang proxy: X-Forwarded-For dipakai hanya bila soket = proxy tepercaya', async () => {
    const coba = async (proksi: string[], xff: string[]) => {
      const sv = buatServerGb({ dengan: konteksTunggal(e.k), cookieAman: false, proksiTepercaya: proksi, laju: new PembatasLaju({ maks: 1, jendelaMs: 60_000 }) });
      await new Promise<void>((ok) => sv.listen(0, '127.0.0.1', ok));
      try {
        const hasil: number[] = [];
        for (const x of xff) {
          const r = await fetch(`http://127.0.0.1:${(sv.address() as AddressInfo).port}/api/v1/sesi`, {
            method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': x }, body: JSON.stringify({ pengguna_id: 'ap1', sandi: 'salah' }),
          });
          hasil.push(r.status);
        }
        return hasil;
      } finally {
        await new Promise<void>((ok) => { sv.closeAllConnections(); sv.close(() => ok()); });
      }
    };
    expect(await coba(['127.0.0.1'], ['1.1.1.1', '2.2.2.2', '1.1.1.1'])).toEqual([401, 401, 429]); // ember per klien asli
    expect(await coba([], ['1.1.1.1', '2.2.2.2'])).toEqual([401, 429]); // header diabaikan: satu ember soket
  });

  it('sesi diperiksa sekali per permintaan (server → router); token bukan base64url 43 karakter tidak sampai ke penyimpan', async () => {
    let ambil = 0;
    const hitung = new (class extends PenyimpanSesiMemori { override async ambil(k: string) { ambil++; return super.ambil(k); } })();
    const sv = buatServerGb({ dengan: konteksTunggal(e.k), cookieAman: false, sesi: hitung });
    await new Promise<void>((ok) => sv.listen(0, '127.0.0.1', ok));
    const b = `http://127.0.0.1:${(sv.address() as AddressInfo).port}`;
    try {
      const login = await fetch(`${b}/api/v1/sesi`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pengguna_id: 'kg1', sandi: 'sandi:kg1' }) });
      const ck = login.headers.get('set-cookie')!.split(';')[0]!;
      ambil = 0;
      expect((await fetch(`${b}/api/v1/stok/lot`, { headers: { cookie: ck } })).status).toBe(200);
      expect(ambil).toBe(1);
      ambil = 0;
      for (const palsu of ['gb_sesi=pendek', `gb_sesi=${'a'.repeat(42)}!`, `gb_sesi=${'a'.repeat(44)}`]) {
        expect((await fetch(`${b}/api/v1/stok/lot`, { headers: { cookie: palsu } })).status, palsu).toBe(401);
      }
      expect(ambil).toBe(0);
    } finally {
      await new Promise<void>((ok) => { sv.closeAllConnections(); sv.close(() => ok()); });
    }
  });

  it('login: audit "diizinkan" dan sesi atomik (penyimpan sesi gagal → 500 tanpa audit sukses)', async () => {
    const rusak = new (class extends PenyimpanSesiMemori { override async simpan() { throw new Error('penyimpan sesi mati'); } })();
    const api = buatApiWeb({ dengan: konteksTunggal(e.k), cookieAman: false, sesi: rusak });
    const sebelum = (await e.db.query<{ n: number }>("SELECT count(*)::int AS n FROM gb.audit_log WHERE aksi = 'sesi.masuk' AND hasil = 'diizinkan' AND pengguna_id = 'ap1'")).rows[0]!.n;
    const r = await api({ metode: 'POST', url: '/api/v1/sesi', header: { 'content-type': 'application/json', host: 'gb.lokal' }, badan: Buffer.from(JSON.stringify({ pengguna_id: 'ap1', sandi: 'sandi:ap1' })), ip: '10.2.2.2' });
    expect(r.status).toBe(500);
    expect((await e.db.query<{ n: number }>("SELECT count(*)::int AS n FROM gb.audit_log WHERE aksi = 'sesi.masuk' AND hasil = 'diizinkan' AND pengguna_id = 'ap1'")).rows[0]!.n).toBe(sebelum);
  });

  it('batas badan dipilih dari path ternormalkan dan sesi sebelum badan dibaca: /./sesi 4 KiB, tanpa sesi 4 KiB, unggah besar hanya bersesi', async () => {
    const kirim = (path: string, n: number, cookie?: string) => fetch(`${base}${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify({ x: 'y'.repeat(n) }),
    });
    for (const p of ['/api/v1/./sesi', '/api/v1/x/../sesi', '/api/v1//sesi/sandi', '/api/v1/po', '/api/v1/berkas']) {
      const r = await kirim(p, 5000);
      expect(r.status, p).toBe(413);
    }
    const login = await fetch(`${base}/api/v1/sesi`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pengguna_id: 'kg1', sandi: 'sandi:kg1' }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    expect((await kirim('/api/v1/berkas', 2_000_000, cookie)).status).toBe(400); // terbaca; ditolak bentuk, bukan 413
    // JSON biasa ≤ 1 MiB: 413 lalu koneksi ditutup sebelum badan habis terkirim (fetch bisa gagal reset)
    expect(await kirim('/api/v1/po', 2_000_000, cookie).then((r) => r.status, () => 413)).toBe(413);
    expect((await kirim('/api/v1/po', 5000, cookie)).status).toBe(400);
  });

  it('header keamanan, statis + SPA fallback, intake diteruskan, API dengan cookie', async () => {
    const indeks = await fetch(`${base}/`);
    expect(indeks.status).toBe(200);
    expect(indeks.headers.get('content-security-policy')).toMatch(/default-src 'self'.*frame-ancestors 'none'/);
    expect(indeks.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await fetch(`${base}/app.js`)).headers.get('content-type')).toMatch(/javascript/);
    expect(await (await fetch(`${base}/kiriman/berjalan`)).text()).toContain('<title>GB</title>');
    expect((await fetch(`${base}/..%2fpackage.json`)).status).toBe(404);

    const intakeR = await fetch(`${base}/intake/v1/nomor-terakhir`);
    expect([intakeR.status, ((await intakeR.json()) as { galat: { kode: string } }).galat.kode]).toEqual([401, 'TOKEN']);

    const login = await fetch(`${base}/api/v1/sesi`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pengguna_id: 'sg1', sandi: 'sandi:sg1' }) });
    expect(login.status).toBe(200);
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const lot = await fetch(`${base}/api/v1/stok/lot`, { headers: { cookie } });
    expect(lot.status).toBe(200);
    expect(lot.headers.get('x-frame-options')).toBe('DENY');
    const badan = (await lot.json()) as { baris: unknown[] };
    expect(badan.baris.length).toBeGreaterThan(0);
    expect(kunciNilai(badan)).toEqual([]);
  });
});

describe('pembatas laju login, ganti sandi sendiri, templat impor', () => {
  let e: Lingkungan;
  let minta: ReturnType<typeof pembungkus>;
  let kini = 5_000_000;
  const sesi = new PenyimpanSesiMemori(() => kini);

  /** Permintaan dengan IP klien (pembatas laju per IP + pengguna). */
  const dariIp = (api: ReturnType<typeof buatApiWeb>, ip: string) => pembungkus((r) => api({ ...r, ip }));

  beforeAll(async () => {
    e = await siapkan();
    const api = buatApiWeb({ dengan: konteksTunggal(e.k), cookieAman: false, jam: () => kini, sesi, laju: new PembatasLaju({ maks: 3, jendelaMs: 60_000 }), impor: imporWeb });
    minta = dariIp(api, '10.0.0.1');
    lain = dariIp(api, '10.0.0.2');
  });
  let lain: ReturnType<typeof pembungkus>;
  afterAll(() => e.tutup());

  const login = (m: ReturnType<typeof pembungkus>, id: string, sandi: string) => m('POST', '/sesi', { badan: { pengguna_id: id, sandi } });
  const auditKode = async (aksi: string, kode: string) =>
    (await e.db.query<{ n: number }>("SELECT count(*)::int AS n FROM gb.audit_log WHERE aksi = $1 AND kode = $2", [aksi, kode])).rows[0]!.n;

  it('3 gagal per (IP, pengguna) → 429 TERLALU_SERING + Retry-After, sandi benar pun ditahan; IP lain/pengguna lain tidak terdampak; jendela geser', async () => {
    for (let i = 0; i < 3; i++) expect((await login(minta, 'kg1', 'salah')).status).toBe(401);
    const tahan = await login(minta, 'kg1', 'sandi:kg1');
    expect([tahan.status, tahan.json().galat.kode]).toEqual([429, 'TERLALU_SERING']);
    expect(Number(tahan.header['Retry-After'])).toBeGreaterThan(0);
    expect(tahan.header['Set-Cookie']).toBeUndefined();
    expect(await auditKode('sesi.masuk', 'TERLALU_SERING')).toBe(1);
    expect((await login(lain, 'kg1', 'sandi:kg1')).status).toBe(200);
    expect((await login(minta, 'ap1', 'sandi:ap1')).status).toBe(200);
    kini += 60_001;
    expect((await login(minta, 'kg1', 'sandi:kg1')).status).toBe(200);
    // sukses menghapus hitungan
    for (let i = 0; i < 2; i++) await login(minta, 'kg1', 'salah');
    expect((await login(minta, 'kg1', 'sandi:kg1')).status).toBe(200);
    for (let i = 0; i < 2; i++) await login(minta, 'kg1', 'salah');
    expect((await login(minta, 'kg1', 'salah')).status).toBe(401);
    expect((await login(minta, 'kg1', 'sandi:kg1')).status).toBe(429);
    kini += 60_001;
  });

  it('POST /sesi/sandi: tanpa sesi 401; badan rusak 400; sandi lama salah 403 IZIN (+laju); sukses mencabut sesi lain, sesi ini tetap; hash scrypt; audit', async () => {
    expect((await minta('POST', '/sesi/sandi', { badan: { sandi_lama: 'x', sandi_baru: '12345678' } })).json().galat.kode).toBe('SESI');
    const c1 = (await login(minta, 'sg1', 'sandi:sg1')).header['Set-Cookie']!.split(';')[0]!;
    const c2 = (await login(lain, 'sg1', 'sandi:sg1')).header['Set-Cookie']!.split(';')[0]!;
    const cAp = (await login(minta, 'ap1', 'sandi:ap1')).header['Set-Cookie']!.split(';')[0]!;
    expect((await minta('POST', '/sesi/sandi', { cookie: c1, badan: { sandi_lama: 'sandi:sg1' } })).status).toBe(400);
    expect((await minta('POST', '/sesi/sandi', { cookie: c1, badan: { sandi_lama: 'sandi:sg1', sandi_baru: 'pendek' } })).status).toBe(400);
    expect((await minta('GET', '/sesi/sandi', { cookie: c1 })).status).toBe(405);
    const salah = await minta('POST', '/sesi/sandi', { cookie: c1, badan: { sandi_lama: 'bukan', sandi_baru: 'sandi-baru-sg1' } });
    expect([salah.status, salah.json().galat.kode]).toEqual([403, 'IZIN']);
    expect((await minta('GET', '/sesi', { cookie: c1 })).status).toBe(200); // sesi tetap
    const ok = await minta('POST', '/sesi/sandi', { cookie: c1, badan: { sandi_lama: 'sandi:sg1', sandi_baru: 'sandi-baru-sg1' } });
    expect([ok.status, ok.json()]).toEqual([200, { diubah: true }]);
    expect((await minta('GET', '/sesi', { cookie: c1 })).status).toBe(200);
    expect((await lain('GET', '/sesi', { cookie: c2 })).status).toBe(401);
    expect((await minta('GET', '/sesi', { cookie: cAp })).status).toBe(200); // pengguna lain tidak terdampak
    expect((await e.db.query<{ h: string }>("SELECT hash_sandi AS h FROM gb.pengguna_gb WHERE pengguna_id = 'sg1'")).rows[0]!.h).toMatch(/^scrypt\$16384\$/);
    expect((await login(minta, 'sg1', 'sandi:sg1')).status).toBe(401);
    expect((await login(minta, 'sg1', 'sandi-baru-sg1')).status).toBe(200);
    expect(await auditKode('sesi.sandi', 'IZIN')).toBe(1);
    const a = await e.db.query("SELECT detail FROM gb.audit_log WHERE aksi = 'sesi.sandi' AND hasil = 'diizinkan'");
    expect(a.rows).toHaveLength(1);
    expect(JSON.stringify(a.rows[0])).not.toMatch(/scrypt|sandi-baru/);
    // laju ganti sandi: sukses tadi mengosongkan hitungan; 3 kali sandi lama salah → 429 meski sandi lama kini benar
    for (let i = 0; i < 3; i++) expect((await minta('POST', '/sesi/sandi', { cookie: c1, badan: { sandi_lama: 'bukan', sandi_baru: 'sandi-baru-sg2' } })).status).toBe(403);
    const t = await minta('POST', '/sesi/sandi', { cookie: c1, badan: { sandi_lama: 'sandi-baru-sg1', sandi_baru: 'sandi-baru-sg2' } });
    expect([t.status, t.json().galat.kode]).toEqual([429, 'TERLALU_SERING']);
  });

  it('OW reset sandi / nonaktifkan pengguna → semua sesi pengguna itu dicabut dari penyimpan', async () => {
    const cOw = (await login(lain, 'ow1', 'sandi:ow1')).header['Set-Cookie']!.split(';')[0]!;
    const sesiKg = () => [...sesi.isi.values()].filter((x) => x.pengguna_id === 'kg1').length;
    const ck = (await login(lain, 'kg1', 'sandi:kg1')).header['Set-Cookie']!.split(';')[0]!;
    expect(sesiKg()).toBeGreaterThan(0);
    expect((await lain('POST', '/pengguna/kg1', { cookie: cOw, badan: { sandi: 'sandi-kg1-reset' } })).status).toBe(200);
    expect(sesiKg()).toBe(0);
    expect((await lain('GET', '/sesi', { cookie: ck })).status).toBe(401);
    await login(lain, 'kg1', 'sandi-kg1-reset');
    expect(sesiKg()).toBe(1);
    expect((await lain('POST', '/pengguna/kg1', { cookie: cOw, badan: { aktif: false } })).status).toBe(200);
    expect(sesiKg()).toBe(0);
    expect((await lain('POST', '/pengguna/kg1', { cookie: cOw, badan: { aktif: true, nama: 'KG' } })).status).toBe(200);
  });

  it('hash fixture contoh$ hanya diterima bila terimaHashContoh (produksi: tidak); scrypt selalu', async () => {
    const prod = dariIp(buatApiWeb({ dengan: konteksTunggal(e.k), cookieAman: false, terimaHashContoh: false }), '10.7.7.7');
    expect((await login(prod, 'ap1', 'sandi:ap1')).status).toBe(401);
    expect((await login(prod, 'sg1', 'sandi-baru-sg1')).status).toBe(200); // sg1 sudah ganti sandi (scrypt) di uji sebelumnya
    const { bacaKonfigurasi } = await import('../../src/main/konfigurasi.ts');
    expect(bacaKonfigurasi({ GB_DATABASE_URL: 'postgres://x@h/db' }).terimaHashContoh).toBe(false);
  });

  it('reset sandi: pencabutan sesi di tx yang sama — pencabutan gagal → sandi TIDAK berubah (tidak ada 500 setelah sandi berubah); sesi DB tercabut atomik', async () => {
    const hash = async () => (await e.db.query<{ h: string }>("SELECT hash_sandi AS h FROM gb.pengguna_gb WHERE pengguna_id = 'ap1'")).rows[0]!.h;
    const rusak = Object.assign(new PenyimpanSesiMemori(() => kini), { cabutSemuaKecuali: async () => { throw new Error('penyimpan sesi mati'); } });
    const m = dariIp(buatApiWeb({ dengan: konteksTunggal(e.k), cookieAman: false, jam: () => kini, sesi: rusak }), '10.3.3.3');
    const cOw = (await login(m, 'ow1', 'sandi:ow1')).header['Set-Cookie']!.split(';')[0]!;
    const sebelum = await hash();
    expect((await m('POST', '/pengguna/ap1', { cookie: cOw, badan: { sandi: 'sandi-ap1-x' } })).status).toBe(500);
    expect(await hash()).toBe(sebelum);
    // penyimpan DB: sesi ap1 tercabut dalam tx yang sama dengan UPDATE sandi
    const db = new PenyimpanSesiDb(e.db, () => kini);
    const md = dariIp(buatApiWeb({ dengan: konteksTunggal(e.k), cookieAman: false, jam: () => kini, sesi: db }), '10.3.3.4');
    const cOw2 = (await login(md, 'ow1', 'sandi:ow1')).header['Set-Cookie']!.split(';')[0]!;
    const cAp = (await login(md, 'ap1', 'sandi:ap1')).header['Set-Cookie']!.split(';')[0]!;
    expect((await md('POST', '/pengguna/ap1', { cookie: cOw2, badan: { sandi: 'sandi:ap1' } })).status).toBe(200);
    expect((await md('GET', '/sesi', { cookie: cAp })).status).toBe(401);
    expect((await e.db.query("SELECT count(*)::int AS n FROM gb.sesi_web WHERE pengguna_id = 'ap1'")).rows[0]).toEqual({ n: 0 });
  });

  it('batas per IP lintas pengguna (penyemprotan sandi): 4 id berbeda gagal → id ke-5 dari IP sama 429; IP lain bebas', async () => {
    const api = buatApiWeb({ dengan: konteksTunggal(e.k), cookieAman: false, jam: () => kini, sesi, lajuIp: new PembatasLaju({ maks: 4, jendelaMs: 60_000 }) });
    const m = dariIp(api, '10.6.6.6');
    for (const id of ['ow1', 'kg1', 'ap1', 'sg1']) expect((await login(m, id, 'salah-sembur')).status, id).toBe(401);
    expect((await login(m, 'sg-nonaktif', 'salah-sembur')).status).toBe(429);
    expect((await login(dariIp(api, '10.6.6.7'), 'ow1', 'sandi:ow1')).status).toBe(200);
  });

  it('galat DB saat login (bukan kegagalan autentikasi) tidak memakan jatah laju', async () => {
    let gagal = 3;
    const dengan: typeof konteksTunggal extends (k: infer K) => infer R ? R : never = (fn) => fn({
      ...e.k,
      db: { ...e.k.db, query: async (sql: string, p?: readonly unknown[]) => {
        if (gagal > 0 && /SELECT hash_sandi, aktif/.test(sql)) { gagal--; throw Object.assign(new Error('putus'), { code: '08006' }); }
        return e.k.db.query(sql, p);
      } } as typeof e.k.db,
    });
    const m = dariIp(buatApiWeb({ dengan, cookieAman: false, jam: () => kini, sesi, laju: new PembatasLaju({ maks: 2, jendelaMs: 60_000 }) }), '10.4.4.4');
    for (let i = 0; i < 3; i++) expect((await login(m, 'ow1', 'sandi:ow1')).status).toBe(500);
    expect((await login(m, 'ow1', 'sandi:ow1')).status).toBe(200);
  });

  it('laju tidak bisa ditembus paralel: 10 login salah serentak (batas 3) → tepat 3 × 401, 7 × 429', async () => {
    const api = buatApiWeb({ dengan: konteksTunggal(e.k), cookieAman: false, jam: () => kini, sesi, laju: new PembatasLaju({ maks: 3, jendelaMs: 60_000 }) });
    const m = dariIp(api, '10.9.9.9');
    const h = await Promise.all(Array.from({ length: 10 }, (_, i) => login(m, 'ow1', `salah-${i}`)));
    expect(h.map((x) => x.status).sort()).toEqual([...Array(3).fill(401), ...Array(7).fill(429)]);
    // galat non-autentikasi (badan rusak) tidak memakan jatah; sesudah jendela, sandi benar lulus
    kini += 60_001;
    expect((await login(m, 'ow1', 'sandi:ow1')).status).toBe(200);
  });

  it('login: pengguna_id/sandi divalidasi sebelum DB/laju/audit; badan > 4 KiB → 413; pengguna_dilaporkan di audit dipotong', async () => {
    const sebelum = (await e.db.query<{ n: number }>("SELECT count(*)::int AS n FROM gb.audit_log WHERE aksi = 'sesi.masuk'")).rows[0]!.n;
    for (const id of ['x'.repeat(65), 'Huruf Besar', '../x', '']) expect((await login(minta, id, 'x')).status, id).toBe(400);
    expect((await login(minta, 'kg1', 'x'.repeat(1025))).status).toBe(400);
    const besar = await minta('POST', '/sesi', { badan: { pengguna_id: 'kg1', sandi: 'x', isi: 'y'.repeat(5000) } });
    expect([besar.status, besar.json().galat.kode]).toEqual([413, 'TERLALU_BESAR']);
    const cS = (await login(lain, 'ap1', 'sandi:ap1')).header['Set-Cookie']!.split(';')[0]!;
    expect((await lain('POST', '/sesi/sandi', { cookie: cS, badan: { sandi_lama: 'x', sandi_baru: 'y'.repeat(5000) } })).status).toBe(413);
    expect((await e.db.query<{ n: number }>("SELECT count(*)::int AS n FROM gb.audit_log WHERE aksi = 'sesi.masuk'")).rows[0]!.n).toBe(sebelum + 1); // hanya login ap1
    const id64 = `a${'b'.repeat(63)}`;
    expect((await login(minta, id64, 'x')).status).toBe(401);
    await jalankan(e.k, { aksi: 'uji.audit', oleh: 'z'.repeat(500) }, async () => galat('IZIN')).catch(() => undefined);
    const d = (await e.db.query<{ d: { pengguna_dilaporkan: string } }>("SELECT detail AS d FROM gb.audit_log WHERE aksi = 'uji.audit'")).rows[0]!.d;
    expect(d.pengguna_dilaporkan).toHaveLength(64);
  });

  it('GET /impor/:templat: CSV templat kosong (AP/OW), templat asing 404, SG 403', async () => {
    const cAp = (await login(minta, 'ap1', 'sandi:ap1')).header['Set-Cookie']!.split(';')[0]!;
    const r = await minta('GET', '/impor/bahan', { cookie: cAp });
    expect(r.status, r.teks).toBe(200);
    expect(r.header['Content-Type']).toMatch(/^text\/csv/);
    expect(r.header['Content-Disposition']).toBe('attachment; filename="templat-bahan.csv"');
    expect(r.teks.split('\r\n')[0]).toContain('sku');
    expect((await minta('GET', '/impor/tidak-ada', { cookie: cAp })).status).toBe(404);
    const cSg = (await login(lain, 'sg1', 'sandi-baru-sg1')).header['Set-Cookie']!.split(';')[0]!;
    const sg = await lain('GET', '/impor/bahan', { cookie: cSg });
    expect([sg.status, sg.json().galat.kode]).toEqual([403, 'IZIN']);
  });
});
