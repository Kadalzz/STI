/**
 * Proses GB penuh di PostgreSQL ASLI (embedded-postgres, port 54332): `mulaiGb` dengan login
 * nyata `gb_app` (kolam) dan pemilik skema (kolam pekerja untuk DDL partisi), satu server
 * untuk intake + API web, sesi di tabel `sesi_web`, pekerja latar, bucket disk lokal.
 * Balapan 4.8 lewat HTTP dengan koneksi sungguhan paralel (bukan berurutan seperti PGlite).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { VERSI_KONTRAK } from '@sti/kontrak-dokumen';
import { muatFixtureGb, uuidDari } from '../../../db/seed/gb/muat.ts';
import { terapkanMigrasi } from '../src/db/migrasi.ts';
import { dbPg } from '../src/db/pgasli.ts';
import { hashToken } from '../src/http/token.ts';
import { bacaKonfigurasi } from '../src/main/konfigurasi.ts';
import { mulaiGb, type ProsesGb } from '../src/main/proses.ts';
import { jalankanPekerja } from '../src/pekerja/penjadwal.ts';
import { kunciTerlarang } from '../src/web/saring.ts';

const PORT = 54332;
const SANDI_APP = 'sandi-gb-app-web';
const URL_PEMILIK = `postgres://postgres:x@localhost:${PORT}/postgres`;
const URL_APP = `postgres://gb_app:${SANDI_APP}@localhost:${PORT}/postgres`;
const TOKEN_POS = 'token-pos-uji-web';
const dir = mkdtempSync(join(tmpdir(), 'gb-pg-web-'));
const bucket = join(dir, 'bucket');
let server: EmbeddedPostgres;

/** Jam proses: H0 10:00 WIB (fixture berharga/berlot 2031) + waktu nyata berjalan. */
const H0 = Date.parse('2031-03-25T03:00:00.000Z');
const mulaiNyata = Date.now();
const jam = () => new Date(H0 + (Date.now() - mulaiNyata));

async function pemilik<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: URL_PEMILIK });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}
const satu = async (sql: string, p: unknown[] = []) => (await pemilik((c) => c.query(sql, p))).rows;

const konf = () => bacaKonfigurasi({
  GB_DATABASE_URL: URL_APP, GB_DATABASE_URL_PEMILIK: URL_PEMILIK, GB_PORT: '0', GB_HOST: '127.0.0.1', GB_KOLAM_MAKS: '10',
  GB_BATAS_SHUTDOWN_MS: '3000', GB_DIREKTORI_BERKAS: bucket, GB_COOKIE_AMAN: 'tidak', GB_TERIMA_HASH_CONTOH: 'ya', GB_PEKERJA_JEDA_MS: '50',
});
const mulai = (log: string[] = []) => mulaiGb(konf(), { jam, log: (m) => log.push(m) });

interface Jawab { status: number; json: any; header: Headers }
async function api(p: ProsesGb, metode: string, path: string, o: { cookie?: string; badan?: unknown } = {}): Promise<Jawab> {
  const r = await fetch(`http://127.0.0.1:${p.alamat.port}/api/v1${path}`, {
    method: metode,
    headers: { ...(o.badan === undefined ? {} : { 'Content-Type': 'application/json' }), ...(o.cookie ? { Cookie: o.cookie } : {}) },
    body: o.badan === undefined ? undefined : JSON.stringify(o.badan),
  });
  const teks = await r.text();
  let json: unknown = null;
  try { json = JSON.parse(teks); } catch { json = teks; }
  return { status: r.status, json, header: r.headers };
}

async function masuk(p: ProsesGb, id: string, sandi = `sandi:${id}`): Promise<string> {
  const r = await api(p, 'POST', '/sesi', { badan: { pengguna_id: id, sandi } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.header.get('set-cookie')!.split(';')[0]!;
}

let nomorPos = 0;
async function permintaanPos(p: ProsesGb, item: Array<{ bahan_id: string; jumlah: string; satuan_id: string }>): Promise<string> {
  const n = ++nomorPos;
  const b = {
    uuid: uuidDari(`pg-web:permintaan:${n}`), jenis: 'permintaan', nomor: n, pengirim: 'pos', epoch_pengirim: 1, versi_kontrak: VERSI_KONTRAK,
    dibuat_pada: '2031-03-25T02:00:00.000Z', tanggal_bisnis: '2031-03-25', membalik_uuid: null,
    isi: { outlet_id: 'OUT-P', catatan: `uji ${n}`, item: item.map((x) => ({ ...x, bahan_versi: 1 })) },
  };
  const r = await fetch(`http://127.0.0.1:${p.alamat.port}/intake/v1/dokumen`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN_POS}`, 'Idempotency-Key': b.uuid, 'X-Pengirim': 'pos', 'X-Jenis-Dokumen': 'permintaan',
      'X-Nomor-Dokumen': String(n), 'X-Versi-Kontrak': VERSI_KONTRAK, 'X-Epoch-Pengirim': '1',
    },
    body: JSON.stringify(b),
  });
  expect(r.status, await r.clone().text()).toBe(200);
  return b.uuid;
}

/** Pembalik permintaan dari POS (pembatalan) lewat intake HTTP; kembalikan status HTTP. */
async function batalPos(p: ProsesGb, asal: string): Promise<number> {
  const n = ++nomorPos;
  const b = {
    uuid: uuidDari(`pg-web:batal:${n}`), jenis: 'permintaan', nomor: n, pengirim: 'pos', epoch_pengirim: 1, versi_kontrak: VERSI_KONTRAK,
    dibuat_pada: '2031-03-25T02:00:00.000Z', tanggal_bisnis: '2031-03-25', membalik_uuid: asal, isi: { outlet_id: 'OUT-P' },
  };
  const r = await fetch(`http://127.0.0.1:${p.alamat.port}/intake/v1/dokumen`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN_POS}`, 'Idempotency-Key': b.uuid, 'X-Pengirim': 'pos', 'X-Jenis-Dokumen': 'permintaan',
      'X-Nomor-Dokumen': String(n), 'X-Versi-Kontrak': VERSI_KONTRAK, 'X-Epoch-Pengirim': '1',
    },
    body: JSON.stringify(b),
  });
  return r.status;
}

let urut = 0;
const uuidBaru = (l: string) => uuidDari(`pg-web:${l}:${++urut}`);

async function putus(p: ProsesGb, cookie: string, permintaan: string, jumlah: string): Promise<string> {
  const u = uuidBaru('kp');
  const r = await api(p, 'POST', '/keputusan', { cookie, badan: { uuid: u, permintaan_uuid: permintaan, item: [{ permintaan_baris: 1, jumlah_kirim: jumlah }] } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return u;
}

/** M1 di klaster nyata: saldo_lot = Σ buku_mutasi per (lokasi, lot). */
async function periksaM1(): Promise<void> {
  const r = await satu(
    `SELECT coalesce(s.lokasi_id, m.lokasi_id) l FROM gb.saldo_lot s
     FULL JOIN (SELECT lokasi_id, lot_id, sum(jumlah) j FROM gb.buku_mutasi GROUP BY 1, 2) m ON m.lokasi_id = s.lokasi_id AND m.lot_id = s.lot_id
     WHERE coalesce(s.jumlah, 0) <> coalesce(m.j, 0)`);
  expect(r).toEqual([]);
}

function kunciNilai(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(kunciNilai);
  if (v === null || typeof v !== 'object') return [];
  return Object.entries(v).flatMap(([k, x]) => [...(kunciTerlarang(k) ? [k] : []), ...kunciNilai(x)]);
}

let p: ProsesGb;
const log: string[] = [];
const c: Record<string, string> = {};

beforeAll(async () => {
  server = new EmbeddedPostgres({ databaseDir: join(dir, 'data'), user: 'postgres', password: 'x', port: PORT, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'] });
  await server.initialise();
  await server.start();
  await pemilik(async (cl) => {
    const db = dbPg(cl);
    await terapkanMigrasi(db);
    await db.transaksi((tx) => muatFixtureGb(tx));
    await cl.query(`ALTER ROLE gb_app LOGIN PASSWORD '${SANDI_APP}'`);
    await cl.query("INSERT INTO gb.token_mitra (mitra, arah, hash_token) VALUES ('pos', 'masuk', $1)", [hashToken(TOKEN_POS)]);
  });
  p = await mulai(log);
  for (const id of ['sg1', 'kg1', 'ap1', 'ow1']) c[id] = await masuk(p, id);
}, 240_000);

afterAll(async () => {
  await p?.hentikan();
  try { await server.stop(); } catch { /* sudah berhenti */ }
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); // Windows: berkas data dilepas proses postgres sesaat setelah stop
}, 60_000);

describe('mulaiGb penuh di PostgreSQL asli', () => {
  it('kolam = gb_app (bukan superuser), kolam pekerja = pemilik; sesi db; peringatan tanpa pemilik tidak muncul', async () => {
    const app = await p.kolam.db.query<{ u: string }>('SELECT current_user::text AS u');
    expect(app.rows[0]!.u).toBe('gb_app');
    const own = await p.kolamPemilik!.db.query<{ u: string }>('SELECT current_user::text AS u');
    expect(own.rows[0]!.u).toBe('postgres');
    expect(log.join('\n')).toMatch(/sesi web: tabel gb.sesi_web/);
    expect(log.join('\n')).toMatch(/pekerja latar menyala/);
    expect(log.join('\n')).not.toMatch(/GB_DATABASE_URL_PEMILIK tidak diisi/);
    expect((await satu('SELECT count(*)::int AS n FROM gb.sesi_web'))[0].n).toBeGreaterThanOrEqual(4);
  });

  it('alur HTTP: intake permintaan → keputusan (KG) → siapkan + kirim (SG): status, kotak_keluar, SG tanpa kolom nilai', async () => {
    const perm = await permintaanPos(p, [{ bahan_id: 'BHN-012', jumlah: '10', satuan_id: 'pcs' }]);
    const daftar = await api(p, 'GET', '/permintaan?status=Diajukan', { cookie: c.sg1 });
    expect(daftar.json.baris.map((x: { uuid: string }) => x.uuid)).toContain(perm);
    const kp = await putus(p, c.kg1!, perm, '10');
    const ki = uuidBaru('ki');
    const siap = await api(p, 'POST', '/kiriman/draf', { cookie: c.sg1, badan: { uuid: ki, keputusan_uuid: kp, item: [{ keputusan_baris: 1, jumlah: '10' }] } });
    expect(siap.status, JSON.stringify(siap.json)).toBe(200);
    const kirim = await api(p, 'POST', '/kiriman', { cookie: c.sg1, badan: { uuid: ki, keputusan_uuid: kp, item: [{ keputusan_baris: 1, jumlah: '10' }] } });
    expect(kirim.status, JSON.stringify(kirim.json)).toBe(201);
    expect(kunciNilai(kirim.json)).toEqual([]);
    expect(await satu("SELECT jenis, nomor::int, status FROM gb.kotak_keluar WHERE dokumen_uuid = $1", [ki])).toEqual([{ jenis: 'kiriman', nomor: 1, status: 'antre' }]);
    expect((await satu('SELECT status FROM gb.riwayat_status WHERE dokumen_uuid = $1 ORDER BY id DESC LIMIT 1', [perm]))[0].status).toBe('Selesai');
    // dua pembalik paralel (KG dan OW) atas kiriman ini: satu lulus, satu SUDAH_DIBALIK; tidak ada 500
    const [a, b] = await Promise.all([
      api(p, 'POST', `/kiriman/${ki}/balik`, { cookie: c.kg1, badan: { alasan: 'salah kirim' } }),
      api(p, 'POST', `/kiriman/${ki}/balik`, { cookie: c.ow1, badan: { alasan: 'salah kirim' } }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a, b].find((x) => x.status === 409)!.json.galat.kode).toBe('SUDAH_DIBALIK');
    expect((await satu('SELECT count(*)::int AS n FROM gb.dokumen WHERE membalik_uuid = $1', [ki]))[0].n).toBe(1);
    await periksaM1();
  });

  it('20 kiriman web paralel berebut satu lot (BHN-004, 5 kg): tepat 5 lulus, 15 STOK_KURANG, tanpa 500; saldo 0; M1', async () => {
    const lot = (await satu("SELECT lot_id::text AS l, jumlah::text AS j FROM gb.saldo_lot WHERE lokasi_id = 'GB-01' AND bahan_id = 'BHN-004' AND jumlah > 0"));
    expect(lot).toEqual([{ l: expect.any(String), j: '5000.000' }]);
    const kp: string[] = [];
    for (let i = 0; i < 20; i++) kp.push(await putus(p, c.kg1!, await permintaanPos(p, [{ bahan_id: 'BHN-004', jumlah: '1', satuan_id: 'kg' }]), '1000'));
    const hasil = await Promise.all(kp.map((k) => api(p, 'POST', '/kiriman', { cookie: c.sg1, badan: { uuid: uuidBaru('ki-rebut'), keputusan_uuid: k, item: [{ keputusan_baris: 1, jumlah: '1000' }] } })));
    expect(hasil.filter((h) => h.status >= 500).map((h) => h.json)).toEqual([]);
    const lulus = hasil.filter((h) => h.status === 201);
    expect(lulus).toHaveLength(5);
    for (const h of lulus) expect(h.json.kurang).toEqual([]);
    const tolak = hasil.filter((h) => h.status !== 201);
    expect(tolak.map((h) => [h.status, h.json.galat.kode])).toEqual(Array(15).fill([422, 'STOK_KURANG']));
    expect((await satu('SELECT jumlah::text AS j FROM gb.saldo_lot WHERE lokasi_id = $1 AND lot_id = $2', ['GB-01', lot[0].l]))[0].j).toBe('0.000');
    expect((await satu("SELECT sum(jumlah)::text AS j FROM gb.saldo_lot WHERE lokasi_id = 'DP' AND lot_id = $1", [lot[0].l]))[0].j).toBe('5000.000');
    const nomor = (await satu("SELECT array_agg(nomor::int ORDER BY nomor) AS n FROM gb.dokumen WHERE jenis = 'kiriman' AND pengirim = 'gb'"))[0].n;
    expect(nomor).toEqual(Array.from({ length: nomor.length }, (_, i) => i + 1)); // penghitung tanpa bolong walau 15 tx gagal
    expect((await satu("SELECT count(*)::int AS n FROM gb.audit_log WHERE aksi = 'kiriman.kirim' AND hasil = 'ditolak' AND kode = 'STOK_KURANG'"))[0].n).toBe(15);
    await periksaM1();
  });

  it('dua keputusan paralel untuk satu permintaan: satu 201, satu 409 STATUS_TIDAK_SAH; tepat satu keputusan aktif', async () => {
    const perm = await permintaanPos(p, [{ bahan_id: 'BHN-012', jumlah: '5', satuan_id: 'pcs' }]);
    const badan = () => ({ uuid: uuidBaru('kp-paralel'), permintaan_uuid: perm, item: [{ permintaan_baris: 1, jumlah_kirim: '5' }] });
    const h = await Promise.all([api(p, 'POST', '/keputusan', { cookie: c.kg1, badan: badan() }), api(p, 'POST', '/keputusan', { cookie: c.ow1, badan: badan() })]);
    expect(h.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(h.find((x) => x.status === 409)!.json.galat.kode).toBe('STATUS_TIDAK_SAH');
    expect((await satu('SELECT count(*)::int AS n FROM gb.keputusan_permintaan WHERE permintaan_uuid = $1', [perm]))[0].n).toBe(1);
  });

  it('kirim vs koreksi keputusan paralel (×5): tepat satu lulus; tidak pernah Σ kiriman aktif > jumlah_kirim keputusan aktif', async () => {
    for (let i = 0; i < 5; i++) {
      const perm = await permintaanPos(p, [{ bahan_id: 'BHN-012', jumlah: '10', satuan_id: 'pcs' }]);
      const kp = await putus(p, c.kg1!, perm, '10');
      const [ki, ko] = await Promise.all([
        api(p, 'POST', '/kiriman', { cookie: c.sg1, badan: { uuid: uuidBaru('ki-vs'), keputusan_uuid: kp, item: [{ keputusan_baris: 1, jumlah: '10' }] } }),
        api(p, 'POST', `/keputusan/${kp}/koreksi`, { cookie: c.kg1, badan: { uuid: uuidBaru('kp-koreksi'), permintaan_uuid: perm, alasan: 'stok dipakai', item: [{ permintaan_baris: 1, jumlah_kirim: '4', alasan: 'stok dipakai' }] } }),
      ]);
      expect([ki.status, ko.status].sort(), JSON.stringify([ki.json, ko.json])).toEqual([201, 409]);
      expect([ki, ko].find((x) => x.status === 409)!.json.galat.kode).toBe('STATUS_TIDAK_SAH');
      const r = (await satu(
        `SELECT (SELECT coalesce(sum(i.jumlah_kirim), 0) FROM gb.keputusan_permintaan k JOIN gb.dokumen d ON d.uuid = k.uuid
                 JOIN gb.keputusan_permintaan_item i ON i.dokumen_uuid = k.uuid
                 WHERE k.permintaan_uuid = $1 AND d.membalik_uuid IS NULL AND NOT EXISTS (SELECT 1 FROM gb.dokumen x WHERE x.membalik_uuid = d.uuid))::text AS putus,
                (SELECT coalesce(sum(i.jumlah_dasar), 0) FROM gb.kiriman k JOIN gb.dokumen d ON d.uuid = k.uuid JOIN gb.kiriman_item i ON i.dokumen_uuid = k.uuid
                 WHERE k.permintaan_uuid = $1 AND d.membalik_uuid IS NULL AND NOT EXISTS (SELECT 1 FROM gb.dokumen x WHERE x.membalik_uuid = d.uuid))::text AS kirim`, [perm]))[0];
      expect(Number(r.kirim)).toBeLessThanOrEqual(Number(r.putus));
    }
    await periksaM1();
  });

  it('pengguna berlokasi GB-02: stok GB-02 boleh, GB-01 403 IZIN (audit)', async () => {
    const b = await api(p, 'POST', '/pengguna', { cookie: c.ow1, badan: { pengguna_id: 'sg-lok-pg', nama: 'SG Lokasi', sandi: 'sandi-lokasi-pg', lokasi_id: 'GB-02', peran: ['SG'] } });
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    const cl = await masuk(p, 'sg-lok-pg', 'sandi-lokasi-pg');
    expect((await api(p, 'GET', '/stok/lot?lokasi_id=GB-02', { cookie: cl })).status).toBe(200);
    const luar = await api(p, 'GET', '/stok/lot?lokasi_id=GB-01', { cookie: cl });
    expect([luar.status, luar.json.galat.kode]).toEqual([403, 'IZIN']);
    expect((await satu("SELECT count(*)::int AS n FROM gb.audit_log WHERE pengguna_id = 'sg-lok-pg' AND kode = 'IZIN'"))[0].n).toBe(1);
    // tanpa ?lokasi_id: dipaksa ke lokasi pengguna; POST tanpa lokasi (gudang GB-01) ditolak
    const tanpa = await api(p, 'GET', '/stok/lot', { cookie: cl });
    expect(tanpa.json.baris.filter((x: { lokasi_id: string }) => x.lokasi_id !== 'GB-02')).toEqual([]);
    const w = await api(p, 'POST', '/waste', { cookie: cl, badan: { uuid: uuidBaru('w-lok'), alasan: 'x', berkas_foto: uuidBaru('f'), item: [{ bahan_id: 'BHN-015', jumlah: '1' }] } });
    expect([w.status, w.json.galat.kode]).toEqual([403, 'IZIN']);
    // lokasi klien diabaikan untuk aksi tulis (lokasi efektif dari layanan = GB-01)
    const w2 = await api(p, 'POST', '/waste?lokasi_id=GB-02', { cookie: cl, badan: { uuid: uuidBaru('w-lok2'), alasan: 'x', berkas_foto: uuidBaru('f'), lokasi_id: 'GB-02', item: [{ bahan_id: 'BHN-015', jumlah: '1' }] } });
    expect([w2.status, w2.json.galat.kode]).toEqual([403, 'IZIN']);
    for (const path of ['/kiriman', '/permintaan', '/opname', '/po']) expect((await api(p, 'GET', path, { cookie: cl })).json.baris, path).toEqual([]);
    expect((await api(p, 'GET', '/kesehatan/alarm', { cookie: cl })).status).toBe(403);
    // P1/P2/P3: lokasi_id kosong/ganda → 400; rute gudang → 403
    for (const path of ['/stok/lot?lokasi_id=', '/stok/lot?lokasi_id=GB-02&lokasi_id=GB-01', '/kesehatan/nomor?lokasi_id=']) {
      expect((await api(p, 'GET', path, { cookie: cl })).status, path).toBe(400);
    }
    expect((await api(p, 'GET', '/po/saran', { cookie: cl })).status).toBe(403);
  });

  it('4.8: kiriman berbutir [A,B] vs [B,A] paralel (×8 pasang): semua 201, tanpa deadlock/503; M1', async () => {
    const kp: Array<{ kp: string; urut: string[] }> = [];
    for (let i = 0; i < 8; i++) {
      for (const urut of [['BHN-012', 'BHN-033'], ['BHN-033', 'BHN-012']]) {
        const perm = await permintaanPos(p, urut.map((b) => ({ bahan_id: b, jumlah: '1', satuan_id: 'pcs' })));
        const u = uuidBaru('kp-ab');
        const r = await api(p, 'POST', '/keputusan', { cookie: c.kg1, badan: { uuid: u, permintaan_uuid: perm, item: [{ permintaan_baris: 1, jumlah_kirim: '1' }, { permintaan_baris: 2, jumlah_kirim: '1' }] } });
        expect(r.status, JSON.stringify(r.json)).toBe(201);
        kp.push({ kp: u, urut });
      }
    }
    const h = await Promise.all(kp.map((x) => api(p, 'POST', '/kiriman', { cookie: c.sg1, badan: { uuid: uuidBaru('ki-ab'), keputusan_uuid: x.kp, item: [{ keputusan_baris: 1, jumlah: '1' }, { keputusan_baris: 2, jumlah: '1' }] } })));
    expect(h.filter((x) => x.status !== 201).map((x) => x.json)).toEqual([]);
    expect((await satu("SELECT count(*)::int AS n FROM gb.audit_log WHERE kode IN ('COBA_LAGI', '40P01')"))[0].n).toBe(0);
    await periksaM1();
  });

  it('4.8: pembatalan permintaan POS (membalik keputusan aktif) vs kirim paralel (×6): tanpa 5xx/deadlock; tidak pernah kiriman aktif atas keputusan dibalik', async () => {
    for (let i = 0; i < 6; i++) {
      const perm = await permintaanPos(p, [{ bahan_id: 'BHN-012', jumlah: '1', satuan_id: 'pcs' }]);
      const kp = await putus(p, c.kg1!, perm, '1');
      const [st, ki] = await Promise.all([
        batalPos(p, perm),
        api(p, 'POST', '/kiriman', { cookie: c.sg1, badan: { uuid: uuidBaru('ki-batal'), keputusan_uuid: kp, item: [{ keputusan_baris: 1, jumlah: '1' }] } }),
      ]);
      expect(st).toBe(200);
      expect([201, 409], JSON.stringify(ki.json)).toContain(ki.status);
      const r = (await satu(`SELECT (SELECT count(*) FROM gb.dokumen WHERE membalik_uuid = $1)::int AS kp_dibalik,
        (SELECT count(*) FROM gb.kiriman k JOIN gb.dokumen d ON d.uuid = k.uuid WHERE k.keputusan_uuid = $1 AND d.membalik_uuid IS NULL)::int AS kiriman`, [kp]))[0];
      // kiriman lebih dulu → pembatalan ditahan (keputusan tetap); pembatalan lebih dulu → kirim ditolak
      expect(r.kp_dibalik + r.kiriman).toBe(1);
    }
    expect((await satu("SELECT count(*)::int AS n FROM gb.audit_log WHERE kode IN ('COBA_LAGI', '40P01') OR hasil = 'galat'"))[0].n).toBe(0);
  });

  it('idempotensi web: 6 POST identik serentak → semua 201 dengan badan sama, satu dokumen', async () => {
    const badan = { uuid: uuidBaru('po-idem'), vendor_id: 'VND-2', item: [{ bahan_id: 'BHN-010', jumlah: '2', satuan_id: 'kg', harga_beli_rp: '50000' }] };
    const h = await Promise.all(Array.from({ length: 6 }, () => api(p, 'POST', '/po', { cookie: c.kg1, badan })));
    expect(h.map((x) => x.status)).toEqual(Array(6).fill(201));
    for (const x of h) expect(x.json).toEqual(h[0]!.json);
    expect((await satu('SELECT count(*)::int AS n FROM gb.dokumen WHERE uuid = $1', [badan.uuid]))[0].n).toBe(1);
  });

  it('pengantar antarproses: dua proses dengan POS → satu pemimpin (kunci advisory), dokumen terkirim sekali; GB_PENGANTAR=tidak tidak mengirim', async () => {
    const diterima: string[] = [];
    // POS tiruan menjawab nomor_berurutan = nomor tertinggi yang pernah diterima per jenis (tanpa ini rekonsiliasi mengantre ulang)
    const tertinggi: Record<string, number> = {};
    const pos: Server = createServer((req, res) => {
      const potong: Buffer[] = [];
      req.on('data', (x: Buffer) => potong.push(x));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (req.url === '/intake/v1/nomor-terakhir') { res.end(JSON.stringify({ nomor_berurutan: tertinggi, epoch_penerima: 1 })); return; }
        const d = JSON.parse(Buffer.concat(potong).toString('utf8')) as { uuid: string; jenis: string; nomor: number };
        diterima.push(d.uuid);
        tertinggi[d.jenis] = Math.max(tertinggi[d.jenis] ?? 0, d.nomor);
        res.end(JSON.stringify({ status: 'diterima', nomor_berurutan: tertinggi, epoch_penerima: 1 }));
      });
    });
    await new Promise<void>((ok) => pos.listen(0, '127.0.0.1', ok));
    const alamatPos = `http://127.0.0.1:${(pos.address() as AddressInfo).port}`;
    const env = (tambah: Record<string, string>) => bacaKonfigurasi({
      GB_DATABASE_URL: URL_APP, GB_PORT: '0', GB_HOST: '127.0.0.1', GB_KOLAM_MAKS: '4', GB_PEKERJA: 'tidak', GB_TERIMA_HASH_CONTOH: 'ya',
      GB_POS_ALAMAT: alamatPos, GB_POS_TOKEN_KELUAR: 'token-keluar', GB_PUTARAN_JEDA_MS: '20', ...tambah,
    });
    const logMati: string[] = [];
    const a = await mulaiGb(env({}), { jam });
    const b = await mulaiGb(env({}), { jam });
    const mati = await mulaiGb(env({ GB_PENGANTAR: 'tidak' }), { jam, log: (m) => logMati.push(m) });
    // kolam minimum (2) + pengantar menyala: klien pemimpin di LUAR kolam, permintaan paralel tetap terlayani
    expect(() => env({ GB_KOLAM_MAKS: '1' })).toThrow(/GB_KOLAM_MAKS/);
    const sempit = await mulaiGb(env({ GB_KOLAM_MAKS: '2' }), { jam });
    try {
      await new Promise((r2) => setTimeout(r2, 200));
      const ctl = AbortSignal.timeout(5000);
      expect((await fetch(`http://127.0.0.1:${sempit.alamat.port}/kesehatan/hidup`, { signal: ctl })).status).toBe(200);
      const masukSerentak = await Promise.all(['kg1', 'ap1', 'ow1'].map((id) => fetch(`http://127.0.0.1:${sempit.alamat.port}/api/v1/sesi`, {
        method: 'POST', signal: ctl, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pengguna_id: id, sandi: `sandi:${id}` }) })));
      expect(masukSerentak.map((r2) => r2.status)).toEqual([200, 200, 200]);
      expect((await satu("SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = 'gb-pemimpin'"))[0].n).toBeGreaterThanOrEqual(3);
      expect(logMati.join('\n')).toMatch(/GB_PENGANTAR=tidak/);
      const pemegang = async () => (await satu(
        "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND granted AND objid = (hashtextextended('pengantar:pos', 0) & 4294967295)::oid"))[0].n;
      const batas = Date.now() + 10_000;
      while ((await pemegang()) === 0 && Date.now() < batas) await new Promise((r) => setTimeout(r, 50));
      expect(await pemegang()).toBe(1);
      const u = uuidBaru('harga-antarproses');
      const r = await api(p, 'POST', '/harga-standar', { cookie: c.ap1, badan: { uuid: u, bahan_id: 'BHN-015', berlaku_sejak: jam().toISOString(), harga_rp: '11' } });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      while (!diterima.includes(u) && Date.now() < batas) await new Promise((r2) => setTimeout(r2, 50));
      await new Promise((r2) => setTimeout(r2, 300));
      expect(diterima.filter((x) => x === u)).toHaveLength(1);
      // pemimpin berhenti → yang lain mengambil alih
      await a.hentikan();
      const u2 = uuidBaru('harga-antarproses-2');
      expect((await api(p, 'POST', '/harga-standar', { cookie: c.ap1, badan: { uuid: u2, bahan_id: 'BHN-015', berlaku_sejak: jam().toISOString(), harga_rp: '12' } })).status).toBe(201);
      const batas2 = Date.now() + 10_000;
      while (!diterima.includes(u2) && Date.now() < batas2) await new Promise((r2) => setTimeout(r2, 50));
      expect(diterima.filter((x) => x === u2)).toHaveLength(1);
    } finally {
      await a.hentikan();
      await b.hentikan();
      await mati.hentikan();
      await sempit.hentikan();
      await new Promise<void>((ok) => { pos.closeAllConnections(); pos.close(() => ok()); });
    }
  });

  it('pekerja di data nyata: rekonsiliasi M1/M8 bersih, partisi detak dibuat pemilik, detak tertulis, tanda_batas ke bucket disk, sesi kedaluwarsa dibuang', async () => {
    const besok = () => new Date(jam().getTime() + 86_400_000);
    await satu("INSERT INTO gb.sesi_web (kunci, pengguna_id, dibuat_pada, kedaluwarsa_pada) VALUES (repeat('a', 64), 'sg1', '2031-01-01', '2031-01-02')");
    const h = await jalankanPekerja({ db: p.kolam.db, jam: besok, penyimpan: p.penyimpan }, {
      dbPemilik: p.kolamPemilik!.db, hanya: ['partisi_detak', 'detak', 'rekonsiliasi', 'tanda_batas'],
    });
    // sesi dengan jam proses (jam besok akan membuang sesi 12 jam yang masih dipakai uji berikut)
    const hs = await jalankanPekerja({ db: p.kolam.db, jam, penyimpan: p.penyimpan }, { hanya: ['sesi'] });
    expect(h.galat.map((g) => `${g.tugas}: ${(g.galat as Error).message}`)).toEqual([]);
    expect(h.dijalankan).toEqual(['partisi_detak', 'detak', 'rekonsiliasi', 'tanda_batas']);
    expect(h.hasil.rekonsiliasi).toMatchObject({ sudah: false, m1: [], m8: [] });
    expect(hs.hasil.sesi).toBe(1);
    // partisi hari ini dibuat pekerja proses (pemilik), besok + 2 oleh panggilan ini
    for (const t of ['20310325', '20310326', '20310327', '20310328']) expect((await satu('SELECT to_regclass($1)::text AS r', [`gb.detak_${t}`]))[0].r, t).not.toBeNull();
    expect((await satu('SELECT count(*)::int AS n FROM gb.detak_20310326'))[0].n).toBeGreaterThanOrEqual(1);
    expect((await satu('SELECT count(*)::int AS n FROM gb.detak'))[0].n).toBeGreaterThan(1); // pekerja proses juga berdetak
    const tb = JSON.parse((await p.penyimpan!.baca('tanda-batas/gb/terbaru.json'))!);
    expect(tb.nomor.kiriman).toBeGreaterThanOrEqual(6);
    const alarm = await api(p, 'GET', '/kesehatan/alarm', { cookie: c.kg1 });
    expect(alarm.json.alarm.filter((a: { sumber: string }) => a.sumber === 'tanda_batas')).toEqual([]);
    expect(log.filter((m) => /galat/.test(m))).toEqual([]);
  });

  it('ganti sandi di satu proses mencabut sesi lain di tabel; sesi DB selamat dari restart mulaiGb', async () => {
    const lain = await masuk(p, 'ap1');
    const ganti = await api(p, 'POST', '/sesi/sandi', { cookie: c.ap1, badan: { sandi_lama: 'sandi:ap1', sandi_baru: 'sandi-ap1-baru' } });
    expect([ganti.status, ganti.json]).toEqual([200, { diubah: true }]);
    expect((await api(p, 'GET', '/sesi', { cookie: lain })).status).toBe(401);
    await p.hentikan();
    p = await mulai(log);
    for (const id of ['kg1', 'ap1']) {
      const r = await api(p, 'GET', '/sesi', { cookie: c[id] });
      expect([r.status, r.json.pengguna_id], id).toEqual([200, id]);
    }
    expect((await api(p, 'GET', '/sesi', { cookie: lain })).status).toBe(401);
    expect((await api(p, 'GET', '/po', { cookie: c.ap1 })).status).toBe(200);
  });
});
