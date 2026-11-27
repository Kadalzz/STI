/**
 * HTTP GB di PostgreSQL ASLI (embedded-postgres, port 54331): migrasi + fixture, kolam
 * `pg` nyata, peran LOGIN `gb_app` (hak minimum dari 0008, tanpa SET ROLE), server intake
 * nyata dengan permintaan paralel (satu klien per permintaan), CLI token, `mulaiGb`,
 * liveness, pemulihan (503), putaran pengantar, dan shutdown anggun.
 */
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { VERSI_KONTRAK } from '@sti/kontrak-dokumen';
import { muatFixtureGb, uuidDari } from '../../../db/seed/gb/muat.ts';
import { terapkanMigrasi } from '../src/db/migrasi.ts';
import { dbPg } from '../src/db/pgasli.ts';
import { hashToken } from '../src/http/token.ts';
import { simpanHargaStandar } from '../src/layanan/induk.ts';
import { pulihkanGb } from '../src/layanan/jalur.ts';
import { PenyimpanMemori } from '../src/layanan/penyimpan.ts';
import { GalatKonfigurasi, bacaKonfigurasi } from '../src/main/konfigurasi.ts';
import { periksaPeranAplikasi } from '../src/main/kolam.ts';
import { mulaiGb, type ProsesGb } from '../src/main/proses.ts';
import { jalankanTokenCli } from '../src/main/token-cli.ts';

const PORT = 54331;
const SANDI_APP = 'sandi-gb-app-uji';
const URL_PEMILIK = `postgres://postgres:x@localhost:${PORT}/postgres`;
const URL_APP = `postgres://gb_app:${SANDI_APP}@localhost:${PORT}/postgres`;
const dir = mkdtempSync(join(tmpdir(), 'gb-pg-http-'));
let server: EmbeddedPostgres;

async function klienPg(url: string): Promise<pg.Client> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  return c;
}

/** Jalankan fn sebagai pemilik (superuser embedded). */
async function pemilik<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = await klienPg(URL_PEMILIK);
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

const env = (tambah: Record<string, string> = {}) => bacaKonfigurasi({ GB_DATABASE_URL: URL_APP, GB_PORT: '0', GB_HOST: '127.0.0.1', GB_KOLAM_MAKS: '8', GB_BATAS_SHUTDOWN_MS: '3000', ...tambah });
const basis = (p: ProsesGb): string => `http://127.0.0.1:${p.alamat.port}`;

/** CLI token sebagai login gb_app; kembalikan kode keluar dan teks. */
async function cli(...argv: string[]): Promise<{ kode: number; keluar: string[]; galat: string[] }> {
  const c = await klienPg(URL_APP);
  const keluar: string[] = [], galat: string[] = [];
  try {
    const kode = await jalankanTokenCli(argv, dbPg(c), { keluar: (t) => keluar.push(t), galat: (t) => galat.push(t) });
    return { kode, keluar, galat };
  } finally {
    await c.end();
  }
}
const tokenDari = (h: { keluar: string[] }): string => h.keluar[h.keluar.length - 1]!;

// ---------------- badan intake ----------------
type Jenis = 'outlet' | 'permintaan' | 'retur' | 'usulan_data';
function isiUntuk(jenis: Jenis, pengirim: string, nomor: number, nama = 'Nama'): Record<string, unknown> {
  switch (jenis) {
    case 'outlet': return { outlet_id: `OUT-${pengirim}-${nomor}`, versi: 1, nama, badan_usaha: 'PT Uji', aktif: true };
    case 'permintaan': return { outlet_id: 'OUT-P', catatan: nama, item: [{ bahan_id: 'BHN-001', satuan_id: 'g', jumlah: '100.000' }] };
    case 'retur': return { outlet_id: 'OUT-P', alasan: 'berlebih', item: [{ bahan_id: 'BHN-001', satuan_id: 'g', jumlah: '5.000' }] };
    case 'usulan_data': return { outlet_id: 'OUT-P', tipe: 'bahan', usulan: { nama }, alasan: 'uji' };
  }
}

function badan(pengirim: string, jenis: Jenis, nomor: number, o: { uuid?: string; nama?: string } = {}) {
  return {
    uuid: o.uuid ?? uuidDari(`pg-http:${pengirim}:${jenis}:${nomor}`), jenis, nomor, pengirim, epoch_pengirim: 1, versi_kontrak: VERSI_KONTRAK,
    dibuat_pada: '2031-03-25T02:00:00.000Z', tanggal_bisnis: '2031-03-25', membalik_uuid: null, isi: isiUntuk(jenis, pengirim, nomor, o.nama),
  };
}

async function kirim(p: ProsesGb, token: string, b: ReturnType<typeof badan>): Promise<{ status: number; json: Record<string, any> }> {
  const r = await fetch(`${basis(p)}/intake/v1/dokumen`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': b.uuid, 'X-Pengirim': b.pengirim, 'X-Jenis-Dokumen': b.jenis,
      'X-Nomor-Dokumen': String(b.nomor), 'X-Versi-Kontrak': b.versi_kontrak, 'X-Epoch-Pengirim': String(b.epoch_pengirim),
    },
    body: JSON.stringify(b),
  });
  return { status: r.status, json: (await r.json()) as Record<string, any> };
}

const acak = <T>(a: T[]): T[] => a.map((x) => [Math.random(), x] as const).sort((p, q) => p[0] - q[0]).map(([, x]) => x);

beforeAll(async () => {
  server = new EmbeddedPostgres({ databaseDir: join(dir, 'data'), user: 'postgres', password: 'x', port: PORT, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'] });
  await server.initialise();
  await server.start();
  await pemilik(async (c) => {
    const db = dbPg(c);
    await terapkanMigrasi(db);
    await db.transaksi((tx) => muatFixtureGb(tx));
    // gb_app dibuat NOLOGIN oleh 0001; operator memberinya LOGIN + sandi.
    await c.query(`ALTER ROLE gb_app LOGIN PASSWORD '${SANDI_APP}'`);
  });
}, 240_000);

afterAll(async () => {
  try { await server.stop(); } catch { /* sudah berhenti */ }
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); // Windows: berkas data dilepas proses postgres sesaat setelah stop
}, 60_000);

describe('konfigurasi', () => {
  it('galat dikumpulkan sekaligus dan jelas', () => {
    let g: unknown;
    try {
      bacaKonfigurasi({ GB_PORT: 'abc', GB_MIGRASI: 'otomatis', GB_POS_ALAMAT: 'ftp://x' });
    } catch (e) { g = e; }
    expect(g).toBeInstanceOf(GalatKonfigurasi);
    const m = (g as GalatKonfigurasi).masalah.join('\n');
    expect(m).toMatch(/GB_DATABASE_URL wajib/);
    expect(m).toMatch(/GB_PORT harus bilangan/);
    expect(m).toMatch(/GB_MIGRASI=otomatis butuh GB_DATABASE_URL_PEMILIK/);
    expect(m).toMatch(/GB_POS_ALAMAT bukan URL/);
  });

  it('bawaan dan nilai valid', () => {
    const k = bacaKonfigurasi({ GB_DATABASE_URL: URL_APP });
    expect(k).toMatchObject({ host: '127.0.0.1', port: 8080, migrasi: 'nonaktif', posAlamat: null, posTokenKeluar: null, kolamMaks: 10 });
  });
});

describe('peran login gb_app benar-benar dipakai', () => {
  let p: ProsesGb;
  beforeAll(async () => { p = await mulaiGb(env()); });
  afterAll(async () => { await p.hentikan(); });

  it('koneksi kolam = gb_app tanpa SET ROLE, bukan superuser; hak minimum berlaku (UPDATE dokumen ditolak 42501)', async () => {
    const r = await p.kolam.denganKonteks((k) => k.db.query<{ cu: string; su: string; sup: boolean }>(
      'SELECT current_user::text AS cu, session_user::text AS su, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS sup'));
    expect(r.rows[0]).toEqual({ cu: 'gb_app', su: 'gb_app', sup: false });
    await expect(p.kolam.denganKonteks((k) => k.db.query("UPDATE gb.dokumen SET tanda = '{}'"))).rejects.toMatchObject({ code: '42501' });
    await expect(p.kolam.denganKonteks((k) => k.db.query('SELECT uuid FROM gb.dokumen FOR UPDATE'))).rejects.toMatchObject({ code: '42501' });
  });

  it('GB_DATABASE_URL sebagai pemilik/superuser ditolak saat mulai (kolam ditutup)', async () => {
    await expect(mulaiGb(env({ GB_DATABASE_URL: URL_PEMILIK }))).rejects.toThrow(/harus login sebagai peran gb_app/);
  });

  it('periksaPeranAplikasi menerima gb_app', async () => {
    await expect(p.kolam.denganKonteks((k) => periksaPeranAplikasi(k.db))).resolves.toBeUndefined();
  });
});

describe('CLI token di PostgreSQL asli', () => {
  it('buat/daftar/cabut; batas dua token aktif (23514) → pesan jelas; rotasi setelah cabut', async () => {
    const t1 = await cli('buat', '--mitra', 'cli-uji', '--arah', 'masuk');
    expect(t1.kode).toBe(0);
    const token1 = tokenDari(t1);
    expect(token1).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 byte base64url
    const t2 = await cli('buat', '--mitra=cli-uji', '--arah=masuk');
    expect(t2.kode).toBe(0);
    const t3 = await cli('buat', '--mitra', 'cli-uji', '--arah', 'masuk');
    expect(t3.kode).toBe(3);
    expect(t3.galat.join('\n')).toMatch(/cabut salah satu dulu/);
    // arah lain tidak terhitung
    expect((await cli('buat', '--mitra', 'cli-uji', '--arah', 'keluar')).kode).toBe(0);

    const d = await cli('daftar');
    expect(d.kode).toBe(0);
    const teks = d.keluar.join('\n');
    expect(teks).toContain('cli-uji');
    expect(teks).not.toContain(token1);
    expect(teks).not.toContain(hashToken(token1)); // hash penuh tidak ditampilkan
    expect(teks).toContain(hashToken(token1).slice(0, 8));

    const id = Number(/id (\d+)/.exec(t1.keluar[0]!)![1]);
    const c = await cli('cabut', '--id', String(id));
    expect(c.kode).toBe(0);
    expect((await cli('cabut', '--id', String(id))).kode).toBe(4); // sudah dicabut
    expect((await cli('cabut', '--id', '999999')).kode).toBe(4); // tidak ada
    expect((await cli('buat', '--mitra', 'cli-uji', '--arah', 'masuk')).kode).toBe(0); // slot kosong lagi

    // yang tersimpan hanya hash
    const simpan = await pemilik((cl) => cl.query('SELECT hash_token FROM gb.token_mitra WHERE id = $1', [id]));
    expect(simpan.rows[0].hash_token).toBe(hashToken(token1));
  });

  it('argumen salah → kode 1 dengan bantuan', async () => {
    expect((await cli('buat', '--mitra', 'X Y', '--arah', 'masuk')).kode).toBe(1);
    expect((await cli('buat', '--mitra', 'pos', '--arah', 'samping')).kode).toBe(1);
    expect((await cli('cabut')).kode).toBe(1);
    expect((await cli('tidakada')).kode).toBe(1);
  });
});

describe('intake HTTP paralel di PostgreSQL asli', () => {
  let p: ProsesGb;
  let tokenA: string, tokenB: string, tokenB2: string;

  beforeAll(async () => {
    tokenA = tokenDari(await cli('buat', '--mitra', 'pos-a', '--arah', 'masuk'));
    tokenB = tokenDari(await cli('buat', '--mitra', 'pos-b', '--arah', 'masuk'));
    tokenB2 = tokenDari(await cli('buat', '--mitra', 'pos-b', '--arah', 'masuk'));
    p = await mulaiGb(env());
  });
  afterAll(async () => { await p.hentikan(); });

  it('24 permintaan paralel, 4 jenis, 2 pengirim, urutan acak: semua 200, tanpa 500, nomor tanpa bolong/duplikat, kotak_masuk unik', async () => {
    const jenis: Jenis[] = ['outlet', 'permintaan', 'retur', 'usulan_data'];
    const kerja: Array<{ token: string; b: ReturnType<typeof badan> }> = [];
    for (const [pengirim, token] of [['pos-a', tokenA], ['pos-b', tokenB]] as const) {
      for (const j of jenis) for (const n of [1, 2, 3]) kerja.push({ token, b: badan(pengirim, j, n) });
    }
    expect(kerja.length).toBeGreaterThanOrEqual(20);
    const hasil = await Promise.all(acak(kerja).map(({ token, b }) => kirim(p, token, b)));
    expect(hasil.filter((h) => h.status >= 500).map((h) => h.json)).toEqual([]);
    expect(hasil.map((h) => h.status)).toEqual(hasil.map(() => 200));
    expect(hasil.every((h) => h.json.status === 'diterima')).toBe(true);

    const dok = await pemilik((c) => c.query(
      "SELECT pengirim, jenis, array_agg(nomor::int ORDER BY nomor) AS nomor FROM gb.dokumen WHERE pengirim IN ('pos-a','pos-b') GROUP BY 1, 2 ORDER BY 1, 2"));
    expect(dok.rows).toHaveLength(8);
    for (const r of dok.rows) expect(r.nomor, `${r.pengirim}/${r.jenis}`).toEqual([1, 2, 3]);

    const nd = await pemilik((c) => c.query("SELECT pengirim, jenis, nomor_berurutan::int AS b, nomor_tertinggi::int AS t FROM gb.nomor_diterima WHERE pengirim IN ('pos-a','pos-b')"));
    expect(nd.rows).toHaveLength(8);
    for (const r of nd.rows) expect([r.b, r.t], `${r.pengirim}/${r.jenis}`).toEqual([3, 3]);

    const km = await pemilik((c) => c.query(
      `SELECT count(*)::int AS n, count(DISTINCT (pengirim, dokumen_uuid))::int AS u, count(*) FILTER (WHERE status <> 'diproses')::int AS belum
         FROM gb.kotak_masuk WHERE pengirim IN ('pos-a','pos-b')`));
    expect(km.rows[0]).toEqual({ n: 24, u: 24, belum: 0 });

    const ganda = await pemilik((c) => c.query("SELECT count(*)::int AS n FROM gb.dokumen WHERE pengirim IN ('pos-a','pos-b') AND tanda @> ARRAY['nomor_ganda']::text[]"));
    expect(ganda.rows[0].n).toBe(0);
    const epoch = await pemilik((c) => c.query("SELECT mitra, epoch::int FROM gb.epoch_mitra WHERE mitra IN ('pos-a','pos-b') ORDER BY mitra"));
    expect(epoch.rows).toEqual([{ mitra: 'pos-a', epoch: 1 }, { mitra: 'pos-b', epoch: 1 }]);
  });

  it('10 permintaan paralel uuid SAMA isi sama: satu diterima, sisanya duplikat, tepat satu dokumen', async () => {
    const b = badan('pos-a', 'usulan_data', 100, { nama: 'sama' });
    const hasil = await Promise.all(Array.from({ length: 10 }, () => kirim(p, tokenA, b)));
    expect(hasil.map((h) => h.status)).toEqual(Array(10).fill(200));
    expect(hasil.filter((h) => h.json.status === 'diterima')).toHaveLength(1);
    expect(hasil.filter((h) => h.json.status === 'duplikat')).toHaveLength(9);
    const n = await pemilik((c) => c.query(
      'SELECT (SELECT count(*)::int FROM gb.dokumen WHERE uuid = $1) AS dok, (SELECT count(*)::int FROM gb.kotak_masuk WHERE dokumen_uuid = $1) AS km', [b.uuid]));
    expect(n.rows[0]).toEqual({ dok: 1, km: 1 });
  });

  it('uuid sama isi BEDA, 10 paralel: tepat satu 200, sisanya 409 KONFLIK_ISI, tepat satu dokumen', async () => {
    const uuid = uuidDari('pg-http:konflik');
    const hasil = await Promise.all(Array.from({ length: 10 }, (_, i) => kirim(p, tokenA, badan('pos-a', 'usulan_data', 101, { uuid, nama: `isi ${i}` }))));
    expect(hasil.filter((h) => h.status === 200)).toHaveLength(1);
    const lain = hasil.filter((h) => h.status !== 200);
    expect(lain).toHaveLength(9);
    for (const h of lain) expect([h.status, h.json.galat.kode]).toEqual([409, 'KONFLIK_ISI']);
    const n = await pemilik((c) => c.query('SELECT count(*)::int AS n FROM gb.dokumen WHERE uuid = $1', [uuid]));
    expect(n.rows[0].n).toBe(1);
  });

  it('dua token aktif satu mitra dipakai paralel; token dicabut → 401, token lain tetap berlaku', async () => {
    const b1 = badan('pos-b', 'outlet', 10), b2 = badan('pos-b', 'outlet', 11), b3 = badan('pos-b', 'outlet', 12);
    const [r1, r2] = await Promise.all([kirim(p, tokenB, b1), kirim(p, tokenB2, b2)]);
    expect([r1.status, r2.status]).toEqual([200, 200]);

    const daftar = await cli('daftar');
    const baris = daftar.keluar.find((l) => l.includes(`${hashToken(tokenB2).slice(0, 8)}`))!;
    expect((await cli('cabut', '--id', baris.split('\t')[0]!)).kode).toBe(0);
    const palsu = await Promise.all([kirim(p, tokenB2, b3), kirim(p, tokenB2, b3), kirim(p, 'token-asing', b3)]);
    for (const h of palsu) expect([h.status, h.json.galat.kode]).toEqual([401, 'TOKEN']);
    expect((await kirim(p, tokenB, b3)).status).toBe(200);
    expect((await pemilik((c) => c.query('SELECT count(*)::int AS n FROM gb.dokumen WHERE uuid = $1', [b3.uuid]))).rows[0].n).toBe(1);
  });

  it('pool: koneksi diputus server (klien menganggur dan klien yang sedang bekerja) tidak merusak permintaan berikutnya', async () => {
    const putus = () => pemilik((c) => c.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'gb_app' AND application_name = 'gb' AND pid <> pg_backend_pid()"));
    // klien yang sedang bekerja: diputus di tengah query
    const bekerja = p.kolam.denganKonteks((k) => k.db.query('SELECT pg_sleep(5)')).then(() => 'selesai', (e: unknown) => e as { code?: string });
    await new Promise((r) => setTimeout(r, 300));
    await putus();
    expect(await bekerja).toMatchObject({ code: '57P01' }); // diputus server, bukan selesai
    // klien menganggur yang sudah mati tidak boleh dipinjamkan lagi
    await putus();
    await new Promise((r) => setTimeout(r, 200));
    const hasil = await Promise.all(Array.from({ length: 6 }, (_, i) => kirim(p, tokenA, badan('pos-a', 'outlet', 200 + i))));
    expect(hasil.map((h) => h.status)).toEqual(Array(6).fill(200));
    const hidup = await fetch(`${basis(p)}/kesehatan/hidup`);
    expect(hidup.status).toBe(200);
  });

  it('liveness: GET /kesehatan/hidup 200 tanpa autentikasi; metode lain 405', async () => {
    const r = await fetch(`${basis(p)}/kesehatan/hidup`);
    expect([r.status, await r.json()]).toEqual([200, { status: 'hidup' }]);
    expect((await fetch(`${basis(p)}/kesehatan/hidup`, { method: 'POST' })).status).toBe(405);
  });

  it('503 PEMULIHAN selama pulih (paralel, tanpa tersimpan); setelah pulihkanGb nyata intake dibuka dengan epoch naik', async () => {
    const draf = '00000000-0000-4000-8000-00000000a001';
    await pemilik((c) => c.query("INSERT INTO gb.draf (draf_id, jenis, isi, pemilik, status, diubah_pada) VALUES ($1, 'pemulihan', '{}', 'sys', 'berjalan', now())", [draf]));
    const b = Array.from({ length: 6 }, (_, i) => badan('pos-a', 'outlet', 300 + i));
    const hasil = await Promise.all(b.map((x) => kirim(p, tokenA, x)));
    for (const h of hasil) expect([h.status, h.json.galat.kode]).toEqual([503, 'PEMULIHAN']);
    expect((await pemilik((c) => c.query('SELECT count(*)::int AS n FROM gb.dokumen WHERE uuid = ANY($1)', [b.map((x) => x.uuid)]))).rows[0].n).toBe(0);

    const pulih = await pemilik((c) => pulihkanGb(dbPg(c), { jam: () => new Date() }, new PenyimpanMemori(), { alasan: 'uji PostgreSQL asli' }));
    expect(pulih.epoch).toBeGreaterThanOrEqual(2);
    const r = await kirim(p, tokenA, b[0]!);
    expect(r.status).toBe(200);
    expect(r.json.epoch_penerima).toBe(pulih.epoch);
  });
});

describe('mulaiGb: migrasi otomatis, putaran pengantar, shutdown anggun', () => {
  it('GB_MIGRASI=otomatis memakai koneksi pemilik dan idempoten (sudah terkini)', async () => {
    const log: string[] = [];
    const p = await mulaiGb(env({ GB_MIGRASI: 'otomatis', GB_DATABASE_URL_PEMILIK: URL_PEMILIK }), { log: (m) => log.push(m) });
    try {
      expect(log.join('\n')).toMatch(/migrasi: sudah terkini/);
      expect((await fetch(`${basis(p)}/kesehatan/hidup`)).status).toBe(200);
    } finally {
      await p.hentikan();
    }
  });

  it('putaran pengantar memakai kolam nyata: dokumen keluar terkirim ke POS tiruan; berhenti bersih', async () => {
    const diterima: Array<{ auth: string | undefined; uuid: string }> = [];
    const pos: Server = createServer((req, res) => {
      const potong: Buffer[] = [];
      req.on('data', (c: Buffer) => potong.push(c));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (req.url === '/intake/v1/nomor-terakhir') { res.end(JSON.stringify({ nomor_berurutan: { harga_standar: 0 }, epoch_penerima: 1 })); return; }
        diterima.push({ auth: req.headers.authorization, uuid: (JSON.parse(Buffer.concat(potong).toString('utf8')) as { uuid: string }).uuid });
        res.end(JSON.stringify({ status: 'diterima', nomor_berurutan: { harga_standar: 1_000_000 }, epoch_penerima: 1 }));
      });
    });
    await new Promise<void>((ok) => pos.listen(0, '127.0.0.1', ok));
    const alamatPos = `http://127.0.0.1:${(pos.address() as AddressInfo).port}`;
    const galat: string[] = [];
    const p = await mulaiGb(env({ GB_POS_ALAMAT: alamatPos, GB_POS_TOKEN_KELUAR: 'token-gb-ke-pos', GB_PUTARAN_JEDA_MS: '50' }), { log: (m) => { if (/galat/.test(m)) galat.push(m); } });
    try {
      const uuid = uuidDari('pg-http:harga');
      await p.kolam.denganKonteks((k) => simpanHargaStandar(k, { uuid, oleh: 'ap1', bahan_id: 'BHN-015', berlaku_sejak: new Date().toISOString(), harga_rp: '10' }));
      const batas = Date.now() + 15_000;
      while (diterima.length === 0 && Date.now() < batas) await new Promise((r) => setTimeout(r, 50));
      expect(diterima).toEqual([{ auth: 'Bearer token-gb-ke-pos', uuid }]);
      while (Date.now() < batas) {
        const s = await pemilik((c) => c.query('SELECT status FROM gb.kotak_keluar WHERE dokumen_uuid = $1', [uuid]));
        if (s.rows[0]?.status === 'terkirim') break;
        await new Promise((r) => setTimeout(r, 50));
      }
      expect((await pemilik((c) => c.query('SELECT status FROM gb.kotak_keluar WHERE dokumen_uuid = $1', [uuid]))).rows[0].status).toBe('terkirim');
    } finally {
      await p.hentikan();
      await new Promise<void>((ok) => { pos.closeAllConnections(); pos.close(() => ok()); });
    }
    expect(galat).toEqual([]);
  });

  it('shutdown anggun: permintaan berjalan diselesaikan, tidak menerima lagi, kolam ditutup, idempoten', async () => {
    const tokenS = tokenDari(await cli('buat', '--mitra', 'pos-henti', '--arah', 'masuk'));
    const p = await mulaiGb(env());
    const b = badan('pos-henti', 'outlet', 1);
    const teks = JSON.stringify(b);
    const separuh = Math.floor(teks.length / 2);
    // permintaan dengan badan yang sengaja diselesaikan terlambat
    const selesai = new Promise<{ status: number; badan: string }>((ok, gagal) => {
      const req = httpRequest({
        host: '127.0.0.1', port: p.alamat.port, path: '/intake/v1/dokumen', method: 'POST', agent: false,
        headers: {
          'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(teks), Authorization: `Bearer ${tokenS}`, 'Idempotency-Key': b.uuid, 'X-Pengirim': b.pengirim,
          'X-Jenis-Dokumen': b.jenis, 'X-Nomor-Dokumen': '1', 'X-Versi-Kontrak': b.versi_kontrak, 'X-Epoch-Pengirim': '1',
        },
      }, (res) => {
        const potong: Buffer[] = [];
        res.on('data', (c: Buffer) => potong.push(c));
        res.on('end', () => ok({ status: res.statusCode ?? 0, badan: Buffer.concat(potong).toString('utf8') }));
      });
      req.on('error', gagal);
      req.write(teks.slice(0, separuh));
      setTimeout(() => req.end(teks.slice(separuh)), 600);
    });
    await new Promise((r) => setTimeout(r, 150)); // permintaan sudah masuk, badan belum lengkap
    let berhenti = false;
    const henti = p.hentikan().then(() => { berhenti = true; });
    await new Promise((r) => setTimeout(r, 300));
    expect(berhenti).toBe(false); // menunggu permintaan berjalan
    const hasil = await selesai;
    expect(hasil.status).toBe(200);
    expect(JSON.parse(hasil.badan)).toMatchObject({ status: 'diterima', uuid: b.uuid });
    await henti;
    expect(berhenti).toBe(true);
    await p.hentikan(); // idempoten
    expect((p.kolam.pool as unknown as { ended: boolean }).ended).toBe(true);
    await expect(fetch(`${basis(p)}/kesehatan/hidup`)).rejects.toBeTruthy(); // tidak menerima lagi
    expect((await pemilik((c) => c.query('SELECT count(*)::int AS n FROM gb.dokumen WHERE uuid = $1', [b.uuid]))).rows[0].n).toBe(1);
  });

  it('shutdown: permintaan yang menggantung dipaksa tutup setelah batas waktu; tidak menggantung selamanya', async () => {
    const p = await mulaiGb(env({ GB_BATAS_SHUTDOWN_MS: '400' }));
    const req = httpRequest({ host: '127.0.0.1', port: p.alamat.port, path: '/intake/v1/dokumen', method: 'POST', agent: false, headers: { 'Content-Length': '1000' } });
    const putus = new Promise<string>((ok) => { req.on('error', (e) => ok(String((e as NodeJS.ErrnoException).code))); req.on('response', () => ok('respons')); });
    req.write('{"x":');
    await new Promise((r) => setTimeout(r, 150));
    const t0 = Date.now();
    await p.hentikan();
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(['ECONNRESET', 'respons']).toContain(await putus);
  });
});

describe('titik masuk bin.ts (proses nyata)', () => {
  it('menyala dari variabel lingkungan, melayani liveness, galat konfigurasi keluar kode 1', async () => {
    const bin = fileURLToPath(new URL('../src/main/bin.ts', import.meta.url));
    const bendera = ['--experimental-transform-types', '--disable-warning=ExperimentalWarning', bin];

    const gagal = spawn(process.execPath, bendera, { env: { PATH: process.env.PATH ?? '', GB_PORT: 'abc' } });
    let galatTeks = '';
    gagal.stderr.on('data', (c: Buffer) => { galatTeks += c.toString(); });
    const kode = await new Promise<number | null>((ok) => gagal.on('exit', ok));
    expect(kode).toBe(1);
    expect(galatTeks).toMatch(/GB_DATABASE_URL wajib/);

    const anak = spawn(process.execPath, bendera, { env: { PATH: process.env.PATH ?? '', GB_DATABASE_URL: URL_APP, GB_PORT: '54399', GB_HOST: '127.0.0.1' } });
    try {
      let keluar = '';
      anak.stdout.on('data', (c: Buffer) => { keluar += c.toString(); });
      anak.stderr.on('data', (c: Buffer) => { keluar += c.toString(); });
      const batas = Date.now() + 30_000;
      while (!/mendengar di/.test(keluar) && Date.now() < batas) await new Promise((r) => setTimeout(r, 100));
      expect(keluar).toMatch(/mendengar di http:\/\/127\.0\.0\.1:54399/);
      expect((await fetch('http://127.0.0.1:54399/kesehatan/hidup')).status).toBe(200);
    } finally {
      anak.kill();
      await new Promise((ok) => anak.on('exit', ok));
    }
  });
});
