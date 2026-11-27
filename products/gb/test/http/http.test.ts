/**
 * API HTTP GB (GB-RINCI 5.a, 5.b; tugas 15-17): intake dengan token per arah, kode
 * 400/401/403/404/405/409/413/422, `nomor-terakhir`, klien dan putaran pengantar ke POS.
 * Memakai soket sungguhan (server GB di port acak; POS tiruan berupa server `http` terpisah).
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VERSI_KONTRAK } from '@sti/kontrak-dokumen';
import { buatServerIntake } from '../../src/http/server.ts';
import { konteksTunggal, tanganiIntake } from '../../src/http/intake.ts';
import { hashToken } from '../../src/http/token.ts';
import { KlienHttpPos } from '../../src/http/klien-pos.ts';
import { mulaiPutaranPengantar } from '../../src/http/putaran-pengantar.ts';
import { simpanHargaStandar } from '../../src/layanan/induk.ts';
import { jalankanPengantar } from '../../src/layanan/jalur.ts';
import { badanPos, siapkan, uuidDari, type Lingkungan } from '../layanan/bantu.ts';

const TOKEN_A = 'token-pos-a';
const TOKEN_B = 'token-pos-b';
const TOKEN_KELUAR = 'token-gb-ke-pos';
const PENGIRIM = 'pos-uji';

const alamat = (s: Server): string => `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
const dengar = (s: Server): Promise<void> => new Promise((ok) => s.listen(0, '127.0.0.1', ok));
const tutup = (s: Server): Promise<void> => new Promise((ok) => { s.closeAllConnections(); s.close(() => ok()); });

const outlet = (nomor: number, o: { uuid?: string; nama?: string } = {}) => ({ ...outletDasar(nomor, o), pengirim: PENGIRIM });
const outletDasar = (nomor: number, o: { uuid?: string; nama?: string } = {}) =>
  badanPos('outlet', nomor, { outlet_id: `OUT-H${nomor}`, versi: 1, nama: o.nama ?? `Outlet ${nomor}`, badan_usaha: 'PT Uji', aktif: true }, { uuid: o.uuid ?? uuidDari(`http:outlet:${nomor}`) });

function headerDari(b: ReturnType<typeof badanPos>, tambah: Record<string, string> = {}): Record<string, string> {
  return {
    'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN_A}`, 'Idempotency-Key': b.uuid, 'X-Pengirim': PENGIRIM, 'X-Jenis-Dokumen': b.jenis,
    'X-Nomor-Dokumen': String(b.nomor), 'X-Versi-Kontrak': b.versi_kontrak, 'X-Waktu-Kirim': '2031-03-25T03:00:00Z', 'X-Epoch-Pengirim': String(b.epoch_pengirim), ...tambah,
  };
}

describe('intake HTTP (5.a)', () => {
  let e: Lingkungan;
  let gb: Server;
  let base: string;
  beforeAll(async () => {
    e = await siapkan();
    for (const t of [TOKEN_A, TOKEN_B]) await e.db.query("INSERT INTO gb.token_mitra (mitra, arah, hash_token) VALUES ('pos-uji', 'masuk', $1)", [hashToken(t)]);
    await e.db.query("INSERT INTO gb.token_mitra (mitra, arah, hash_token) VALUES ('pos-uji', 'keluar', $1)", [hashToken('hanya-arah-keluar')]);
    gb = buatServerIntake({ dengan: konteksTunggal(e.k) });
    await dengar(gb);
    base = alamat(gb);
  });
  afterAll(async () => {
    await tutup(gb);
    await e.tutup();
  });

  const kirim = (b: unknown, h: Record<string, string>, teks?: string) =>
    fetch(`${base}/intake/v1/dokumen`, { method: 'POST', headers: h, body: teks ?? JSON.stringify(b) });
  const kode = async (r: Response) => ((await r.json()) as { galat?: { kode: string } }).galat?.kode;

  it('200 diterima: bentuk respons 5.a; ulang sama → 200 duplikat; isi beda → 409 KONFLIK_ISI', async () => {
    const b = outlet(1);
    const r = await kirim(b, headerDari(b));
    expect(r.status).toBe(200);
    const j = (await r.json()) as Record<string, unknown>;
    expect(j).toMatchObject({ status: 'diterima', uuid: b.uuid, tanda: [], nomor_terakhir: { outlet: 1 }, nomor_berurutan: { outlet: 1 }, epoch_penerima: expect.any(Number) });
    expect(j).not.toHaveProperty('menunggu_asal');

    const ulang = await kirim(b, headerDari(b));
    expect(ulang.status).toBe(200);
    expect(await ulang.json()).toMatchObject({ status: 'duplikat', uuid: b.uuid });
    expect((await e.db.query('SELECT count(*)::int n FROM gb.dokumen WHERE uuid = $1', [b.uuid])).rows[0]).toEqual({ n: 1 });

    const beda = outlet(1, { uuid: b.uuid, nama: 'Nama lain' });
    const k = await kirim(beda, headerDari(beda));
    expect(k.status).toBe(409);
    expect(await kode(k)).toBe('KONFLIK_ISI');
  });

  it('401 TOKEN: tanpa header, token asing, token arah keluar, token dicabut', async () => {
    const b = outlet(2);
    const { Authorization: _a, ...tanpa } = headerDari(b);
    expect((await kirim(b, tanpa)).status).toBe(401);
    expect(await kode(await kirim(b, headerDari(b, { Authorization: 'Bearer asing' })))).toBe('TOKEN');
    expect((await kirim(b, headerDari(b, { Authorization: 'Bearer hanya-arah-keluar' }))).status).toBe(401);
    expect((await kirim(b, headerDari(b, { Authorization: 'Basic abc' }))).status).toBe(401);
    expect((await fetch(`${base}/intake/v1/nomor-terakhir`)).status).toBe(401);

    await e.db.query('UPDATE gb.token_mitra SET dicabut_pada = $1 WHERE hash_token = $2', [e.k.jam(), hashToken(TOKEN_B)]);
    expect((await kirim(b, headerDari(b, { Authorization: `Bearer ${TOKEN_B}` }))).status).toBe(401);
    expect((await kirim(b, headerDari(b))).status).toBe(200); // token A tetap berlaku (rotasi)
  });

  it('X-Pengirim ≠ token → 403 PENGIRIM; badan.pengirim ≠ token (header ≠ badan, 5.a) → 400 BENTUK_RUSAK', async () => {
    const b = outlet(3);
    const r1 = await kirim(b, headerDari(b, { 'X-Pengirim': 'lain' }));
    expect(r1.status).toBe(403);
    expect(await kode(r1)).toBe('PENGIRIM');
    const palsu = { ...outlet(3, { uuid: uuidDari('http:palsu') }), pengirim: 'lain' };
    const r2 = await kirim(palsu, headerDari(palsu, { 'X-Pengirim': PENGIRIM }));
    expect(r2.status).toBe(400);
    expect(await kode(r2)).toBe('BENTUK_RUSAK');
    expect((await e.db.query('SELECT count(*)::int n FROM gb.dokumen WHERE uuid = $1', [palsu.uuid])).rows[0]).toEqual({ n: 0 });
  });

  it('400 BENTUK_RUSAK: header ≠ badan, header wajib hilang, bukan JSON, waktu rusak, nomor awal epoch rusak', async () => {
    const b = outlet(4);
    for (const rusak of <Array<Record<string, string>>>[
      { 'X-Nomor-Dokumen': '99' }, { 'X-Jenis-Dokumen': 'retur' }, { 'Idempotency-Key': uuidDari('lain') },
      { 'X-Versi-Kontrak': '1.9.0' }, { 'X-Epoch-Pengirim': '7' }, { 'X-Waktu-Kirim': 'kemarin' }, { 'X-Nomor-Awal-Epoch': 'bukan json' }, { 'X-Nomor-Awal-Epoch': '{"outlet":0}' },
    ]) {
      const r = await kirim(b, headerDari(b, rusak));
      expect([r.status, await kode(r)], JSON.stringify(rusak)).toEqual([400, 'BENTUK_RUSAK']);
    }
    const { 'X-Epoch-Pengirim': _x, ...kurang } = headerDari(b);
    expect((await kirim(b, kurang)).status).toBe(400);
    expect((await kirim(b, headerDari(b), '{rusak')).status).toBe(400);
    expect((await kirim(b, headerDari(b), '[]')).status).toBe(400);
    expect((await e.db.query('SELECT count(*)::int n FROM gb.dokumen WHERE uuid = $1', [b.uuid])).rows[0]).toEqual({ n: 0 });
  });

  it('422: jenis tidak dikenal dan versi mayor beda; tidak ada yang tersimpan', async () => {
    const j = { ...outlet(5), jenis: 'kiriman' };
    const r1 = await kirim(j, headerDari(j));
    expect([r1.status, await kode(r1)]).toEqual([422, 'JENIS_TIDAK_DIKENAL']);
    const mayor = `${Number(VERSI_KONTRAK.split('.')[0]) + 1}.0.0`;
    const v = { ...outlet(6), versi_kontrak: mayor };
    const r2 = await kirim(v, headerDari(v));
    expect([r2.status, await kode(r2)]).toEqual([422, 'VERSI_MAYOR']);
    expect((await e.db.query('SELECT count(*)::int n FROM gb.dokumen WHERE uuid = ANY($1)', [[j.uuid, v.uuid]])).rows[0]).toEqual({ n: 0 });
  });

  it('versi minor lebih baru dan field tambahan diterima (tidak ditolak karena aturan bisnis)', async () => {
    const [mayor] = VERSI_KONTRAK.split('.');
    const b = { ...outlet(7), versi_kontrak: `${mayor}.9.0`, isi: { ...outlet(7).isi, field_masa_depan: 'x' } };
    const r = await kirim(b, headerDari(b));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ status: 'diterima', tanda: ['versi_baru'] });
  });

  it('GET /nomor-terakhir: nomor tertinggi vs berurutan per jenis, untuk pengirim dari token', async () => {
    // sudah masuk: nomor 1, 2 (uji 401), dan 7 (minor baru); kirim 8 dan 10 → bolong di 3-6 dan 9
    for (const n of [8, 10]) {
      const b = outlet(n);
      expect((await kirim(b, headerDari(b))).status).toBe(200);
    }
    const r = await fetch(`${base}/intake/v1/nomor-terakhir`, { headers: { Authorization: `Bearer ${TOKEN_A}` } });
    expect(r.status).toBe(200);
    const j = (await r.json()) as { nomor_terakhir: Record<string, number>; nomor_berurutan: Record<string, number>; epoch_penerima: number };
    expect(j.nomor_terakhir.outlet).toBe(10);
    expect(j.nomor_berurutan.outlet).toBe(2);
    expect(j.epoch_penerima).toBeGreaterThanOrEqual(0);
  });

  it('404 path asing, 405 metode salah', async () => {
    expect((await fetch(`${base}/tidak/ada`)).status).toBe(404);
    expect((await fetch(`${base}/intake/v1/dokumen`)).status).toBe(405);
    expect((await fetch(`${base}/intake/v1/nomor-terakhir`, { method: 'POST' })).status).toBe(405);
  });

  it('tanganiIntake memakai batas konfigurasi (GB_BATAS_BADAN_BYTE), bukan konstanta 1 MiB', async () => {
    const b = outlet(21, { nama: 'y'.repeat(2000) });
    const header: Record<string, string> = {};
    for (const [n, v] of Object.entries(headerDari(b))) header[n.toLowerCase()] = v;
    const r = await tanganiIntake(konteksTunggal(e.k), { metode: 'POST', path: '/intake/v1/dokumen', header, badan: Buffer.from(JSON.stringify(b)) }, 1024);
    expect([r.status, (r.badan as { galat: { kode: string } }).galat.kode]).toEqual([413, 'TERLALU_BESAR']);
  });

  it('413 TERLALU_BESAR: badan melewati batas, ditolak sebelum diproses', async () => {
    const kecil = buatServerIntake({ dengan: konteksTunggal(e.k), batasBadan: 512 });
    await dengar(kecil);
    try {
      const b = outlet(20, { nama: 'x'.repeat(2000) });
      const r = await fetch(`${alamat(kecil)}/intake/v1/dokumen`, { method: 'POST', headers: headerDari(b), body: JSON.stringify(b) });
      expect([r.status, await kode(r)]).toEqual([413, 'TERLALU_BESAR']);
      expect((await e.db.query('SELECT count(*)::int n FROM gb.dokumen WHERE uuid = $1', [b.uuid])).rows[0]).toEqual({ n: 0 });
    } finally {
      await tutup(kecil);
    }
  });

  it('503 PEMULIHAN: intake ditutup selama prosedur pulih', async () => {
    await e.pemilik((db) => db.query("INSERT INTO gb.draf (draf_id, jenis, isi, pemilik, status, diubah_pada) VALUES ('00000000-0000-4000-8000-00000000a001', 'pemulihan', '{}', 'sys', 'berjalan', $1)", [e.k.jam()]));
    const b = outlet(30);
    const r = await kirim(b, headerDari(b));
    expect([r.status, await kode(r)]).toEqual([503, 'PEMULIHAN']);
    await e.pemilik((db) => db.query("UPDATE gb.draf SET status = 'selesai' WHERE draf_id = '00000000-0000-4000-8000-00000000a001'"));
    expect((await kirim(b, headerDari(b))).status).toBe(200);
  });
});

describe('pengantar keluar HTTP ke POS (5.b)', () => {
  let e: Lingkungan;
  let pos: Server;
  let respons: number;
  let terima: Array<{ header: Record<string, string | string[] | undefined>; badan: Record<string, unknown> }>;
  const harga = (label: string, tgl: string) => simpanHargaStandar(e.k, { uuid: uuidDari(label), oleh: 'ap1', bahan_id: 'BHN-015', berlaku_sejak: tgl, harga_rp: '10' });

  beforeAll(async () => {
    e = await siapkan();
    terima = [];
    respons = 200;
    pos = createServer((req, res) => {
      const potong: Buffer[] = [];
      req.on('data', (c: Buffer) => potong.push(c));
      req.on('end', () => {
        if (req.url === '/intake/v1/nomor-terakhir') {
          res.writeHead(respons === 200 ? 200 : respons, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ nomor_berurutan: { harga_standar: 0 }, epoch_penerima: 3 }));
          return;
        }
        terima.push({ header: req.headers, badan: JSON.parse(Buffer.concat(potong).toString('utf8')) as Record<string, unknown> });
        res.writeHead(respons, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(respons === 200 ? { status: 'diterima', nomor_berurutan: { harga_standar: 10 ** 6 }, epoch_penerima: 3 } : { galat: { kode: 'X' } }));
      });
    });
    await dengar(pos);
  });
  afterAll(async () => {
    await tutup(pos);
    await e.tutup();
  });

  const klien = () => new KlienHttpPos({ alamat: alamat(pos), token: TOKEN_KELUAR, timeoutMs: 2000 });

  it('2xx → terkirim; header kontrak dan Bearer dikirim; badan = payload dokumen', async () => {
    await harga('http-h1', '2031-03-25T00:00:00Z');
    expect(await jalankanPengantar(e.k, klien())).toMatchObject({ terkirim: 1, gagal: 0, ditahan: 0 });
    expect(terima).toHaveLength(1);
    const t = terima[0]!;
    expect(t.header.authorization).toBe(`Bearer ${TOKEN_KELUAR}`);
    expect(t.header['idempotency-key']).toBe(uuidDari('http-h1'));
    expect(t.header['x-pengirim']).toBe('gb');
    expect(t.header['x-jenis-dokumen']).toBe('harga_standar');
    expect(t.badan.uuid).toBe(uuidDari('http-h1'));
  });

  it('422 → ditahan; 5xx → ulang dengan jeda (tidak ditahan); 401 → ulang bertanda konfigurasi', async () => {
    await harga('http-h2', '2031-03-26T00:00:00Z');
    respons = 422;
    expect(await jalankanPengantar(e.k, klien())).toMatchObject({ ditahan: 1 });
    await harga('http-h3', '2031-03-27T00:00:00Z');
    respons = 503;
    expect(await jalankanPengantar(e.k, klien(), { acak: () => 0.5 })).toMatchObject({ gagal: 1, terkirim: 0 });
    respons = 401;
    e.setJam('2031-03-25T03:10:00.000Z');
    expect(await jalankanPengantar(e.k, klien())).toMatchObject({ gagal: 1 });
    expect((await e.db.query("SELECT status, galat_terakhir FROM gb.kotak_keluar WHERE dokumen_uuid = $1", [uuidDari('http-h3')])).rows).toEqual([{ status: 'antre', galat_terakhir: 'konfigurasi HTTP 401' }]);
  });

  it('timeout/koneksi putus → ulang; POS mati tidak melempar keluar dari pengantar', async () => {
    const mati = new KlienHttpPos({ alamat: 'http://127.0.0.1:1', token: 'x', timeoutMs: 500 });
    e.setJam('2031-03-25T05:00:00.000Z');
    expect(await jalankanPengantar(e.k, mati)).toMatchObject({ gagal: 1, terkirim: 0 });
  });

  it('nomorTerakhir: 200 → hasil; non-200 → galat', async () => {
    respons = 200;
    expect(await klien().nomorTerakhir()).toEqual({ nomor_berurutan: { harga_standar: 0 }, epoch_penerima: 3 });
    respons = 500;
    await expect(klien().nomorTerakhir()).rejects.toThrow(/HTTP 500/);
  });

  it('putaran pengantar: rekonsiliasi lalu antar; berhenti bersih', async () => {
    respons = 200;
    e.setJam('2031-03-25T08:00:00.000Z');
    const galat: unknown[] = [];
    let putaran = 0;
    const p = mulaiPutaranPengantar(e.k, klien(), {
      saatGalat: (x) => galat.push(x),
      tidur: async () => { putaran++; await new Promise((r) => setTimeout(r, 5)); },
    });
    while (putaran < 3) await new Promise((r) => setTimeout(r, 5));
    await p.henti();
    expect(galat).toEqual([]);
    const sisa = await e.db.query<{ status: string }>("SELECT status FROM gb.kotak_keluar WHERE status = 'antre'");
    expect(sisa.rows).toEqual([]);
  });
});
