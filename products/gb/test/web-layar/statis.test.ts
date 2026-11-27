/**
 * Integrasi layar web GB: `buatServerGb` + fixture PGlite + direktori `web/`.
 * - Semua berkas yang dirujuk `index.html` dan semua impor relatif modul JS terlayani (200, MIME benar).
 * - Tanpa skrip/gaya inline, tanpa URL eksternal, tanpa innerHTML/eval (CSP default-src 'self').
 * - Setiap path API yang dipanggil klien (tag `jalur`) ada di tabel RUTE server (cegah drift),
 *   dengan metode yang cocok bila bisa ditentukan dari pemanggil.
 * - Per peran fixture: data awal tiap layar di menu tidak ditolak 401/403.
 * - Badan dari pembuat badan klien diterima server (alur permintaan → keputusan → kiriman, waste, PO).
 */
import { readdirSync, readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { konteksTunggal } from '../../src/http/intake.ts';
import { imporWeb } from '../../src/impor/web.ts';
import { buatLaporanWeb } from '../../src/laporan/index.ts';
import { intake } from '../../src/layanan/intake.ts';
import { RUTE } from '../../src/web/rute.ts';
import { buatServerGb } from '../../src/web/server.ts';
import type { HasilLaporan, Laporan } from '../../src/web/titik-sambung.ts';
import { badanKeputusan, badanKiriman, badanPo, badanWaste } from '../../web/js/logika/badan.js';
import { LAYAR, aksesPusat, menuUntuk } from '../../web/js/logika/menu.js';
import { badanPos, siapkan, uuidBaru, type Lingkungan } from '../layanan/bantu.ts';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '../../web');
const MIME: Record<string, RegExp> = { '.html': /^text\/html/, '.js': /^text\/javascript/, '.css': /^text\/css/, '.svg': /^image\/svg\+xml/ };

function semuaBerkas(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? semuaBerkas(join(dir, d.name)) : [join(dir, d.name)]));
}
const relWeb = (p: string) => relative(WEB, p).split('\\').join('/');
const BERKAS = semuaBerkas(WEB).filter((p) => !p.endsWith('tsconfig.json'));
const JS = BERKAS.filter((p) => p.endsWith('.js'));
const teks = (p: string) => readFileSync(p, 'utf8');

/** Path API klien: isi tag `jalur` → segmen; `${...}` → parameter. Metode dari pemanggil langsung bila ada. */
function jalurKlien(): Array<{ berkas: string; path: string; metode: string | null }> {
  const hasil: Array<{ berkas: string; path: string; metode: string | null }> = [];
  for (const f of JS.filter((x) => !relWeb(x).endsWith('logika/jalur.js'))) {
    const s = teks(f);
    for (const m of s.matchAll(/(?:api\.(get|post|postMentah|hapus|unduh)\(\s*(?:denganKueri\(\s*)?)?jalur`([^`]*)`/g)) {
      const metode = m[1] === undefined ? null : m[1] === 'hapus' ? 'DELETE' : m[1].startsWith('post') ? 'POST' : 'GET';
      const path = m[2]!.split('?')[0]!.replace(/\$\{[^}]*\}/g, ':p');
      hasil.push({ berkas: relWeb(f), path, metode });
    }
  }
  return hasil;
}

/** Rute sesi di luar tabel RUTE (ditangani `api.ts` langsung). */
const RUTE_SESI: Record<string, string[]> = { '/sesi': ['GET', 'POST', 'DELETE'], '/sesi/sandi': ['POST'] };

function cocokRute(path: string, metode: string | null): boolean {
  if (RUTE_SESI[path]) return metode === null || RUTE_SESI[path]!.includes(metode);
  const seg = path.split('/').slice(1);
  return RUTE.some((r) => {
    const pola = r.pola.split('/').slice(1);
    if (pola.length !== seg.length || (metode && r.metode !== metode)) return false;
    return pola.every((p, i) => (p.startsWith(':') ? seg[i] !== '' : seg[i] === p));
  });
}

describe('berkas statis web: CSP, tanpa inline, tanpa URL eksternal', () => {
  it('index.html: hanya rujukan lokal, tanpa skrip/gaya inline', () => {
    const html = teks(join(WEB, 'index.html'));
    expect(html).not.toMatch(/<style\b/i);
    expect(html).not.toMatch(/\sstyle\s*=/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      expect(m[1], 'skrip wajib src').toMatch(/\bsrc="/);
      expect(m[2]!.trim(), 'skrip inline').toBe('');
    }
  });

  it('semua berkas: tanpa URL eksternal; JS tanpa innerHTML/eval/gaya inline; semua JS // @ts-check', () => {
    for (const f of BERKAS) {
      // namespace XML SVG adalah pengenal, bukan muatan jaringan
      const s = teks(f).replace('xmlns="http://www.w3.org/2000/svg"', '');
      expect(s, relWeb(f)).not.toMatch(/https?:\/\/|(["'(\s])\/\/[a-z0-9.-]+\.[a-z]{2,}\//i);
      expect(s, relWeb(f)).not.toMatch(/@import/);
    }
    for (const f of JS) {
      const s = teks(f);
      expect(s.startsWith('// @ts-check'), `${relWeb(f)} @ts-check`).toBe(true);
      expect(s, relWeb(f)).not.toMatch(/\.innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\(/);
      expect(s, relWeb(f)).not.toMatch(/\.style\.|setAttribute\(\s*['"]style|cssText/);
      if (!relWeb(f).endsWith('klien.js')) expect(s, `${relWeb(f)}: fetch hanya di klien.js`).not.toMatch(/\bfetch\(/);
      if (!relWeb(f).endsWith('logika/jalur.js')) expect(s, `${relWeb(f)}: path API mentah`).not.toMatch(/['"`]\/api\/v1/);
    }
    expect(teks(join(WEB, 'js/logika/jalur.js'))).toMatch(/PREFIKS_API = '\/api\/v1'/);
  });

  it('modul logika murni tidak menyentuh DOM', () => {
    for (const f of JS.filter((x) => relWeb(x).startsWith('js/logika/'))) {
      expect(teks(f), relWeb(f)).not.toMatch(/\bdocument\b|\bwindow\b|localStorage|\bfetch\(/);
    }
  });

  it('kontrak API: setiap path klien ada di tabel RUTE (metode cocok)', () => {
    const j = jalurKlien();
    expect(j.length).toBeGreaterThan(60);
    const salah = j.filter((x) => !cocokRute(x.path, x.metode)).map((x) => `${x.berkas}: ${x.metode ?? '?'} ${x.path}`);
    expect(salah).toEqual([]);
    // Setiap pola yang dipakai klien di luar sesi memang rute nyata (bukan hanya parameter).
    expect(j.filter((x) => x.path.startsWith('/:p'))).toEqual([]);
  });
});

describe('server gabungan melayani layar web per peran', () => {
  let e: Lingkungan;
  let s: Server;
  let dasar: string;
  const cookie: Record<string, string> = {};
  const sesi: Record<string, { pengguna_id: string; peran: string[]; lokasi_id: string | null; aksi: string[] }> = {};

  async function minta(metode: string, path: string, o: { peran?: string; badan?: unknown; jenis?: string } = {}) {
    const r = await fetch(`${dasar}/api/v1${path}`, {
      method: metode,
      headers: { ...(o.peran ? { cookie: cookie[o.peran]! } : {}), ...(o.badan !== undefined ? { 'content-type': o.jenis ?? 'application/json' } : {}) },
      body: o.badan === undefined ? undefined : typeof o.badan === 'string' ? o.badan : JSON.stringify(o.badan),
    });
    const t = await r.text();
    let json: any = null;
    try {
      json = JSON.parse(t);
    } catch {
      json = null;
    }
    return { status: r.status, json, teks: t, tipe: r.headers.get('content-type') ?? '' };
  }

  beforeAll(async () => {
    e = await siapkan();
    const lap = buatLaporanWeb();
    const laporan: Laporan = { buat: async (kk, jenis, kueri) => (await lap.buat(kk, jenis, kueri)) as unknown as HasilLaporan };
    s = buatServerGb({ dengan: konteksTunggal(e.k), direktoriStatis: WEB, cookieAman: false, impor: imporWeb, laporan });
    await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
    dasar = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    for (const [p, id] of [['SG', 'sg1'], ['KG', 'kg1'], ['AP', 'ap1'], ['OW', 'ow1']] as const) {
      const r = await fetch(`${dasar}/api/v1/sesi`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pengguna_id: id, sandi: `sandi:${id}` }) });
      expect(r.status, id).toBe(200);
      cookie[p] = r.headers.get('set-cookie')!.split(';')[0]!;
      sesi[p] = (await r.json()) as (typeof sesi)[string];
    }
    // Pengguna berlokasi selain GB-01 (aturan lokasi server).
    const buat = await fetch(`${dasar}/api/v1/pengguna`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookie.OW! }, body: JSON.stringify({ pengguna_id: 'kg-gb02', nama: 'KG GB-02', sandi: 'sandi-gb02-1', lokasi_id: 'GB-02', peran: ['KG'] }) });
    expect(buat.status, await buat.clone().text()).toBe(201);
    const r2 = await fetch(`${dasar}/api/v1/sesi`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pengguna_id: 'kg-gb02', sandi: 'sandi-gb02-1' }) });
    expect(r2.status).toBe(200);
    cookie.KG2 = r2.headers.get('set-cookie')!.split(';')[0]!;
    sesi.KG2 = (await r2.json()) as (typeof sesi)[string];
  });
  afterAll(async () => {
    await new Promise<void>((ok) => { s.closeAllConnections(); s.close(() => ok()); });
    await e.tutup();
  });

  it('index.html, CSS, ikon, dan seluruh graf impor modul terlayani dengan MIME benar; SPA fallback', async () => {
    const indeks = await fetch(`${dasar}/`);
    expect(indeks.status).toBe(200);
    expect(indeks.headers.get('content-type')).toMatch(MIME['.html']!);
    expect(indeks.headers.get('content-security-policy')).toMatch(/default-src 'self'/);
    const html = await indeks.text();
    const rujukan = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]!);
    expect(rujukan).toEqual(expect.arrayContaining(['/css/token.css', '/css/dasar.css', '/css/komponen.css', '/js/app.js', '/ikon.svg']));
    const antre = [...rujukan];
    const sudah = new Set<string>();
    while (antre.length) {
      const url = antre.shift()!;
      if (sudah.has(url)) continue;
      sudah.add(url);
      const r = await fetch(`${dasar}${url}`);
      expect(r.status, url).toBe(200);
      const ext = posix.extname(url);
      expect(r.headers.get('content-type'), url).toMatch(MIME[ext]!);
      if (ext === '.js') {
        const isi = await r.text();
        for (const m of isi.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+'([^']+)'|import\(\s*'([^']+)'\s*\)/g)) {
          const spes = (m[1] ?? m[2])!;
          expect(spes, `${url}: impor relatif`).toMatch(/^\.\.?\//);
          antre.push(posix.join(posix.dirname(url), spes));
        }
      }
    }
    const tercapai = [...sudah].filter((u) => u.endsWith('.js')).map((u) => u.slice(1)).sort();
    expect(tercapai, 'semua modul JS dipakai').toEqual(JS.map(relWeb).sort());
    expect(await (await fetch(`${dasar}/permintaan/apa-saja`)).text()).toContain('<script type="module" src="/js/app.js">');
  });

  it('rute sesi di luar RUTE ada di server: GET/DELETE /sesi, POST /sesi/sandi', async () => {
    expect((await minta('GET', '/sesi', { peran: 'KG' })).json).toMatchObject({ pengguna_id: 'kg1' });
    const sandi = await minta('POST', '/sesi/sandi', { badan: { sandi_lama: 'x', sandi_baru: 'y' } });
    expect(sandi.status, sandi.teks).toBe(401);
    expect(sandi.json.galat.kode).toBe('SESI');
    const salah = await minta('POST', '/sesi/sandi', { peran: 'AP', badan: { sandi_lama: 'bukan-sandi', sandi_baru: 'sandi-baru-123' } });
    expect([salah.status, salah.json?.galat?.kode]).toEqual([403, 'IZIN']);
  });

  /** Data awal tiap layar (GET yang dipanggil saat layar dibuka). */
  const DATA_LAYAR: Record<string, string[]> = {
    dasbor: ['/kiriman?tanggal=2031-03-25&batas=1000', '/induk/par'], permintaan: ['/permintaan?status=Diajukan'], keputusan: ['/permintaan?batas=200'],
    kiriman: ['/kiriman?batas=500'], verifikasi: ['/kiriman?status=Terlambat&batas=500', '/stok/lot?lokasi_id=DP'], retur: ['/retur?status=Menunggu%20hitung&batas=500', '/induk/zona'],
    'keluar-manual': ['/induk/outlet'], po: ['/po', '/induk/vendor', '/po/saran'], penerimaan: ['/po?batas=500', '/penerimaan?batas=50'],
    breakdown: ['/induk/porsi'], stok: ['/stok/lot', '/stok/stok', '/stok/kartu?bahan_id=BHN-015'],
    opname: ['/opname', '/induk/periode'], waste: ['/persetujuan'], 'saldo-awal': ['/saldo-awal', '/induk/zona'], override: [],
    'ketik-ulang': ['/pemulihan/ketik-ulang'], induk: ['/induk/bahan', '/induk/satuan', '/induk/lokasi', '/induk/par', '/induk/batas', '/induk/periode'],
    vendor: ['/induk/vendor'], usulan: ['/usulan?status=Baru'], laporan: [],
    kesehatan: ['/kesehatan/alarm', '/kesehatan/kotak-keluar', '/kesehatan/nomor', '/kesehatan/antrean', '/kesehatan/detak'],
    pengguna: [], sandi: [],
  };


  it('per peran: data awal setiap layar di menu terbaca (bukan 401/403); SG tanpa kolom nilai', async () => {
    for (const l of LAYAR) expect(DATA_LAYAR, l.id).toHaveProperty(l.id);
    for (const peran of ['SG', 'KG', 'AP', 'OW', 'KG2']) {
      const s0 = sesi[peran]!;
      for (const l of menuUntuk(s0)) {
        // Klien tidak meminta DP / saran PO bagi pengguna berlokasi (lihat stok.js, verifikasi.js, po.js).
        const jalurLayar = DATA_LAYAR[l.id]!.filter((p) => !(s0.lokasi_id && (p.includes('lokasi_id=DP') || (!aksesPusat(s0) && p === '/po/saran'))));
        for (const p of jalurLayar) {
          const r = await minta('GET', p, { peran });
          expect(r.status, `${peran} ${l.id} ${p}: ${r.teks.slice(0, 200)}`).toBe(200);
          if (peran === 'SG') expect(r.teks, `${p} SG`).not.toMatch(/"(nilai_rp|total_rp|harga_[a-z_]+)":/);
        }
      }
    }
    // Fitur yang disembunyikan untuk lokasi selain GB-01 memang ditolak server; kueri kosong ditolak 400.
    expect(sesi.KG2!.lokasi_id).toBe('GB-02');
    for (const p of ['/kesehatan/alarm', '/po/saran', '/pemulihan/ketik-ulang']) expect((await minta('GET', p, { peran: 'KG2' })).status, p).toBe(403);
    expect(menuUntuk(sesi.KG2).map((l) => l.id)).not.toContain('kesehatan');
    expect((await minta('GET', '/stok/lot?lokasi_id=', { peran: 'KG' })).status).toBe(400);
    // Laporan per jenis yang boleh; pengguna aktif hanya OW.
    expect((await minta('GET', '/laporan/stok?periode=2031-03', { peran: 'KG' })).status).toBe(200);
    expect((await minta('GET', '/laporan/nilai?lokasi_id=GB-01', { peran: 'AP' })).status).toBe(200);
    expect((await minta('GET', '/laporan/pengguna-aktif?bulan=2031-03', { peran: 'OW' })).status).toBe(200);
    expect((await minta('GET', '/audit?batas=200', { peran: 'OW' })).status).toBe(200);
    expect((await minta('GET', '/pengguna', { peran: 'OW' })).json.baris).toEqual(expect.arrayContaining([expect.objectContaining({ pengguna_id: 'sg1', peran: ['SG'] })]));
    const templat = await minta('GET', '/impor/bahan', { peran: 'AP' });
    expect([templat.status, templat.tipe]).toEqual([200, expect.stringMatching(/^text\/csv/)]);
    const periksa = await minta('POST', '/impor/bahan', { peran: 'AP', badan: templat.teks, jenis: 'text/csv; charset=utf-8' });
    expect([200, 422]).toContain(periksa.status);
    expect(periksa.json).toHaveProperty('berkas_sah');
  });

  it('badan dari pembuat badan klien diterima server: permintaan → keputusan → siapkan → kirim; waste; PO', async () => {
    const b = badanPos('permintaan', 1, { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-004', bahan_versi: 1, jumlah: '1', satuan_id: 'kg' }] }, { label: 'layar-1' });
    await intake(e.k, { pengirim: 'pos', badan: b });
    const daftar = (await minta('GET', '/permintaan?status=Diajukan', { peran: 'KG' })).json.baris;
    const p = daftar.find((x: any) => x.uuid === b.uuid);
    const kp = badanKeputusan({ permintaan_uuid: p.uuid, item: p.item.map((it: any) => ({ permintaan_baris: it.baris, diminta: it.jumlah_dasar, jumlah_kirim: '0,5', faktor: '1000', alasan: 'stok dijaga' })) });
    if (!kp.ok) throw new Error(JSON.stringify(kp.galat));
    const uuidKp = uuidBaru('layar-kp');
    const putus = await minta('POST', '/keputusan', { peran: 'KG', badan: { ...kp.badan, uuid: uuidKp } });
    expect(putus.status, putus.teks).toBe(201);
    const ki = badanKiriman({ keputusan_uuid: uuidKp, item: [{ keputusan_baris: 1, jumlah: '500' }] });
    if (!ki.ok) throw new Error(JSON.stringify(ki.galat));
    const uuidKi = uuidBaru('layar-ki');
    expect((await minta('POST', '/kiriman/draf', { peran: 'SG', badan: { ...ki.badan, uuid: uuidKi } })).status).toBe(200);
    const kirim = await minta('POST', '/kiriman', { peran: 'SG', badan: { ...ki.badan, uuid: uuidKi } });
    expect(kirim.status, kirim.teks).toBe(201);
    const pAktif = (await minta('GET', '/permintaan?batas=1000', { peran: 'SG' })).json.baris.find((x: any) => x.uuid === p.uuid);
    expect(pAktif.keputusan_aktif).toMatchObject({ uuid: uuidKp, item: [{ baris: 1, jumlah_kirim: '500.000', dikirim: expect.stringMatching(/^500/) }] });
    const kiriman = (await minta('GET', `/kiriman?permintaan_uuid=${p.uuid}`, { peran: 'SG' })).json.baris;
    expect(kiriman).toMatchObject([{ uuid: uuidKi, status: 'Dikirim', dibalik: false }]);
    expect(JSON.stringify(kiriman)).not.toMatch(/"nilai_rp":/);
    const ulang = await minta('POST', '/kiriman', { peran: 'SG', badan: { ...ki.badan, uuid: uuidKi } });
    expect(ulang.json, 'ulang dengan uuid sama = respons pertama').toEqual(kirim.json);

    const foto = uuidBaru('layar-foto');
    expect((await minta('POST', '/berkas', { peran: 'SG', badan: { berkas_id: foto, isi_base64: Buffer.from('foto').toString('base64') } })).status).toBe(201);
    const w = badanWaste({ alasan: 'rusak', berkas_foto: foto, item: [{ bahan_id: 'BHN-015', jumlah: '1' }] }, '2031-03-25');
    if (!w.ok) throw new Error(JSON.stringify(w.galat));
    const waste = await minta('POST', '/waste', { peran: 'SG', badan: { ...w.badan, uuid: uuidBaru('layar-waste') } });
    expect(waste.status, waste.teks).toBe(201);
    expect(waste.json).not.toHaveProperty('nilai_rp');

    const po = badanPo({ vendor_id: 'VND-1', item: [{ bahan_id: 'BHN-001', jumlah: '1', satuan_id: 'karung', harga_beli_rp: '100.000' }] });
    if (!po.ok) throw new Error(JSON.stringify(po.galat));
    const rpo = await minta('POST', '/po', { peran: 'AP', badan: { ...po.badan, uuid: uuidBaru('layar-po') } });
    expect(rpo.status, rpo.teks).toBe(201);
  });
});
