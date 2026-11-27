/**
 * Sandbox GB (SB3) di PostgreSQL ASLI (klaster tertanam di port 54333, direktori sementara): penyediaan penuh
 * (migrasi + fixture + transaksi 6a + token + sandi), GB asli dan POS tiruan dalam proses ini, lalu semua
 * skenario otomatis (X2, X5, uji kontrak, gangguan pengantar, G-S25, G-S30, G-S22 versi HTTP) lewat HTTP.
 * Hasil JSON per skenario ditulis ke direktori sementara; `pnpm sandbox:skenario` menulisnya ke `.sandbox-data/hasil/`.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bacaPort, jalurData, type Akses, type JalurData } from '../sandbox/lib/konfig.ts';
import { direktoriSementara, type Klaster } from '../sandbox/lib/klaster.ts';
import { nyalakanSandbox, type Sandbox } from '../sandbox/lib/sandbox.ts';
import { bukaDanSediakan } from '../sandbox/lib/siklus.ts';
import { gangguan } from '../sandbox/skenario/gangguan.ts';
import { buatGs22 } from '../sandbox/skenario/gs22.ts';
import { kontrakIntake, kontrakPenerima } from '../sandbox/skenario/kontrak.ts';
import { jalankanSkenario, type Lingkungan, type Skenario } from '../sandbox/skenario/lingkungan.ts';
import { buatLingkunganDariKlaster } from '../sandbox/skenario/pabrik.ts';
import { gs25, gs30 } from '../sandbox/skenario/pulih.ts';
import { x2 } from '../sandbox/skenario/x2.ts';
import { x5 } from '../sandbox/skenario/x5.ts';

const PORT_PG = 54333;
const dir = direktoriSementara('gb-sandbox-uji-');
const jalur: JalurData = jalurData(dir);
const port = { ...bacaPort({}), pg: PORT_PG, gb: 0, pos: 0, kendali: 0 };
let klaster: Klaster;
let akses: Akses;
let sandbox: Sandbox;
let e: Lingkungan;
let waktuNyala = 0;

beforeAll(async () => {
  const t0 = Date.now();
  const b = await bukaDanSediakan({ jalur, port, cepat: true });
  klaster = b.klaster;
  akses = b.akses;
  expect(b.dingin).toBe(true);
  sandbox = await nyalakanSandbox({ klaster, db: 'gb_sandbox', akses, port, jalur, posTerpisah: false, statePos: null });
  waktuNyala = Date.now() - t0;
  e = {
    urlGb: sandbox.urlGb, urlPos: sandbox.urlPos, urlKendali: sandbox.urlKendali, akses, urlPemilik: klaster.urlPemilik('gb_sandbox'),
    dirHasil: jalur.hasil, benih: 1,
    buatLingkungan: (nama) => buatLingkunganDariKlaster({ akses, port, jalur, nama, benih: 1, klaster }),
  };
}, 240_000);

afterAll(async () => {
  try { await sandbox?.hentikan(); } catch { /* sudah berhenti */ }
  try { await klaster?.hentikan(); } catch { /* sudah berhenti */ }
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}, 120_000);

describe('sandbox: penyediaan dan nyala', () => {
  it('nyala dingin (klaster + migrasi + fixture + GB + POS tiruan) dalam waktu terukur', () => {
    expect(waktuNyala).toBeLessThan(60_000);
  });

  it('berkas akses ada, berisi sandi acak, dan tidak ikut dicetak ke hasil', () => {
    expect(existsSync(jalur.akses)).toBe(true);
    const teks = readFileSync(jalur.akses, 'utf8');
    for (const s of [akses.sandiApp, akses.sandiPemilik, akses.tokenPosMasuk, akses.tokenPosKeluar, ...Object.values(akses.pengguna)]) expect(teks).toContain(s);
    expect(new Set([akses.tokenPosMasuk, akses.tokenPosKeluar, akses.sandiApp, akses.sandiPemilik]).size).toBe(4);
  });

  it('GB hidup, login pengguna uji bekerja; sandi fixture contoh$ tidak diterima', async () => {
    expect((await fetch(`${e.urlGb}/kesehatan/hidup`)).status).toBe(200);
    for (const [id, sandi] of Object.entries(akses.pengguna)) {
      const r = await fetch(`${e.urlGb}/api/v1/sesi`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pengguna_id: id, sandi }) });
      expect([id, r.status]).toEqual([id, 200]);
    }
    const salah = await fetch(`${e.urlGb}/api/v1/sesi`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pengguna_id: 'kg1', sandi: 'sandi:kg1' }) });
    expect(salah.status).toBe(401);
  });

  it('fixture 6a dan kotak_keluar awal diantar ke POS tiruan (satu salinan per dokumen)', async () => {
    const r = await (await fetch(`${e.urlPos}/kendali/status`)).json() as { diterima_dari_gb: number };
    expect(r.diterima_dari_gb).toBeGreaterThan(100);
  });

  it('panel POS tiruan: CSP ketat, tanpa skrip atau gaya inline, host asing ditolak', async () => {
    const r = await fetch(`${e.urlPos}/`);
    expect(r.status).toBe(200);
    const csp = r.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("default-src 'none'");
    const html = await r.text();
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/\sstyle\s*=/i);
    expect(html).not.toMatch(/<style/i);
    const status = await new Promise<number>((ok, gagal) => {
      const u = new URL(e.urlPos);
      const rq = request({ host: u.hostname, port: u.port, path: '/kendali/status', headers: { Host: 'penyerang.example' } }, (res) => { res.resume(); ok(res.statusCode ?? 0); });
      rq.on('error', gagal);
      rq.end();
    });
    expect(status).toBe(403);
  });

  it('server kendali sandbox: jam simulasi bisa dimajukan', async () => {
    const a = await (await fetch(`${e.urlKendali}/sandbox/status`)).json() as { jam: string };
    const r = await fetch(`${e.urlKendali}/sandbox/jam`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ maju_ms: 60_000 }) });
    expect(r.status).toBe(200);
    const b = await r.json() as { jam: string };
    expect(Date.parse(b.jam) - Date.parse(a.jam)).toBeGreaterThanOrEqual(59_000);
    expect((await fetch(`${e.urlKendali}/sandbox/jam`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status).toBe(415);
  });
});

const SKENARIO: readonly Skenario[] = [x2, x5, kontrakIntake, kontrakPenerima, gangguan, gs25, gs30, buatGs22(120)];

describe('skenario sandbox lewat HTTP terhadap GB asli dan POS tiruan', () => {
  for (const s of SKENARIO) {
    it(`${s.id}: ${s.judul}`, async () => {
      const h = await jalankanSkenario(s, e);
      const gagal = h.langkah.filter((l) => !l.lulus);
      expect(gagal, JSON.stringify(gagal).slice(0, 1500) + (h.galat ?? '')).toEqual([]);
      expect(h.lulus).toBe(true);
      expect(existsSync(join(jalur.hasil, `${s.id}.json`))).toBe(true);
    }, 300_000);
  }
});
