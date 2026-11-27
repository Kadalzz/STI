/** Uji unit API web GB: serializer saring nilai SG, CSV, hash sandi, sesi, berkas statis. */
import { ipKlien, periksaDaftarProksi, tepercaya } from '../../src/web/proksi.ts';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MATRIKS_IZIN } from '../../src/layanan/izin.ts';
import { RUTE } from '../../src/web/rute.ts';
import { keCsv, kunciTerlarang, perluSaring, saringNilai } from '../../src/web/saring.ts';
import { cocokSandi, hashSandi } from '../../src/web/sandi.ts';
import { PenyimpanSesiMemori, bacaCookie, cookieSesi, kunciToken, tokenBaru } from '../../src/web/sesi.ts';
import { layaniStatis } from '../../src/web/statis.ts';

describe('saring kolom nilai SG (5.d)', () => {
  it('kunci terlarang: persis nilai_rp/total_rp, atau berawalan harga_', () => {
    for (const k of ['nilai_rp', 'total_rp', 'harga_rp', 'harga_beli_rp', 'harga_standar_versi', 'harga_']) expect(kunciTerlarang(k), k).toBe(true);
    for (const k of ['nilai', 'total', 'harga', 'nilai_rp_x', 'subtotal_rp', 'xharga_rp', 'jumlah']) expect(kunciTerlarang(k), k).toBe(false);
  });

  it('rekursif pada objek bersarang dan larik; nilai lain utuh; masukan tidak diubah', () => {
    const asal = {
      uuid: 'u', total_rp: '9', nilai: 1, harga: 'tetap',
      item: [{ bahan_id: 'B', harga_beli_rp: '5', jumlah: '1.000', lot: [{ lot_id: 'L', nilai_rp: 10n, harga_standar_versi: 2 }] }],
      payload: { isi: { harga_rp: '7', bahan_id: 'B', dalam: [[{ total_rp: 1, ok: true }]] } },
      kosong: null, tanggal: new Date('2031-03-25T00:00:00Z'),
    };
    const salinan = structuredClone(asal);
    expect(saringNilai(asal)).toEqual({
      uuid: 'u', nilai: 1, harga: 'tetap',
      item: [{ bahan_id: 'B', jumlah: '1.000', lot: [{ lot_id: 'L' }] }],
      payload: { isi: { bahan_id: 'B', dalam: [[{ ok: true }]] } },
      kosong: null, tanggal: new Date('2031-03-25T00:00:00Z'),
    });
    expect(asal).toEqual(salinan);
    expect(saringNilai([{ nilai_rp: 1 }, 2, 'x'])).toEqual([{}, 2, 'x']);
  });

  it('perluSaring: hanya SG (atau tanpa peran nilai); SG + peran lain tidak disaring', () => {
    expect(perluSaring({ peran: ['SG'] })).toBe(true);
    expect(perluSaring({ peran: [] })).toBe(true);
    expect(perluSaring({ peran: ['SG', 'SYS'] })).toBe(true);
    for (const r of ['KG', 'AP', 'OW']) {
      expect(perluSaring({ peran: [r] })).toBe(false);
      expect(perluSaring({ peran: ['SG', r] })).toBe(false);
    }
  });

  it('CSV: kolom dari kunci yang tersisa setelah saring; escape RFC 4180; cegah injeksi rumus', () => {
    const baris = [
      { lot_id: 'L1', jumlah: '-2.000', nilai_rp: '100', catatan: 'a,"b"\nc' },
      { lot_id: 'L2', jumlah: '3.000', harga_standar_versi: 1, catatan: '=SUM(A1)', item: { x: 1 } },
    ];
    const kg = keCsv(baris);
    expect(kg.split('\r\n')[0]).toBe('lot_id,jumlah,nilai_rp,catatan,harga_standar_versi,item');
    expect(kg).toContain('"a,""b""\nc"');
    expect(kg).toContain(",'=SUM(A1),");
    expect(kg).toContain('L1,-2.000,100,');
    expect(kg).toContain('"{""x"":1}"');
    const sg = keCsv(saringNilai(baris) as Array<Record<string, unknown>>);
    expect(sg.split('\r\n')[0]).toBe('lot_id,jumlah,catatan,item');
    expect(sg).not.toMatch(/nilai_rp|harga_/);
    expect(keCsv([])).toBe('\r\n');
  });
});

describe('sandi dan sesi', () => {
  it('scrypt$ untuk sandi baru; contoh$ (format fixture) dibaca hanya dengan terimaContoh; format lain ditolak', async () => {
    const h = await hashSandi('rahasia-panjang');
    expect(h).toMatch(/^scrypt\$16384\$8\$1\$[\w-]+\$[\w-]+$/);
    expect(await cocokSandi('rahasia-panjang', h)).toBe(true);
    expect(await cocokSandi('rahasia-lain', h)).toBe(false);
    expect(h).not.toBe(await hashSandi('rahasia-panjang'));
    const contoh = `contoh$${createHash('sha256').update('sandi:sg1').digest('hex')}`;
    expect(await cocokSandi('sandi:sg1', contoh, { terimaContoh: true })).toBe(true);
    expect(await cocokSandi('sandi:kg1', contoh, { terimaContoh: true })).toBe(false);
    expect(await cocokSandi('sandi:sg1', contoh)).toBe(false); // bawaan (produksi): ditolak
    for (const salah of ['', 'polos', 'contoh$zz', 'scrypt$1$1$1$a$b', `md5$${'0'.repeat(32)}`]) expect(await cocokSandi('x', salah)).toBe(false);
  });

  it('token 32 byte acak; penyimpan memegang hash token; kedaluwarsa → null', async () => {
    const t = tokenBaru();
    expect(Buffer.from(t, 'base64url')).toHaveLength(32);
    expect(tokenBaru()).not.toBe(t);
    let kini = 1000;
    const s = new PenyimpanSesiMemori(() => kini);
    await s.simpan(kunciToken(t), { pengguna_id: 'sg1', dibuat_pada: kini, kedaluwarsa_pada: kini + 500 });
    expect([...s.isi.keys()]).toEqual([kunciToken(t)]);
    expect([...s.isi.keys()][0]).not.toContain(t);
    expect(await s.ambil(kunciToken(t))).toMatchObject({ pengguna_id: 'sg1' });
    kini = 1500;
    expect(await s.ambil(kunciToken(t))).toBeNull();
    expect(s.isi.size).toBe(0);
  });

  it('cookie HttpOnly, SameSite=Strict, Secure; baca cookie dari header', () => {
    expect(cookieSesi('abc', 60, true)).toBe('gb_sesi=abc; Path=/; HttpOnly; SameSite=Strict; Max-Age=60; Secure');
    expect(cookieSesi('abc', 60, false)).not.toContain('Secure');
    expect(bacaCookie('a=1; gb_sesi=xyz; b=2', 'gb_sesi')).toBe('xyz');
    expect(bacaCookie('gb_sesi_lain=1', 'gb_sesi')).toBeUndefined();
    expect(bacaCookie(undefined, 'gb_sesi')).toBeUndefined();
  });
});

describe('tabel rute tertutup (tugas 9)', () => {
  it('setiap aksi matriks punya rute, setiap rute punya baris matriks, (metode, pola) unik', () => {
    const aksiRute = new Set(RUTE.map((r) => r.aksi));
    expect(Object.keys(MATRIKS_IZIN).filter((a) => !aksiRute.has(a as never)), 'aksi tanpa rute').toEqual([]);
    expect(RUTE.filter((r) => !(r.aksi in MATRIKS_IZIN)).map((r) => r.pola), 'rute tanpa baris matriks').toEqual([]);
    const kunci = RUTE.map((r) => `${r.metode} ${r.pola.replace(/:\w+/g, ':')}`);
    expect(kunci.length).toBe(new Set(kunci).size);
  });
});

describe('berkas statis', () => {
  it('berkas, SPA fallback, traversal ditolak, tanpa direktori → 404', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gb-web-'));
    await mkdir(join(dir, 'aset'));
    await writeFile(join(dir, 'index.html'), '<!doctype html><title>GB</title>');
    await writeFile(join(dir, 'aset', 'app.js'), 'export {};');
    expect((await layaniStatis(dir, 'GET', '/')).status).toBe(200);
    const js = await layaniStatis(dir, 'GET', '/aset/app.js');
    expect(js.header['Content-Type']).toMatch(/javascript/);
    const spa = await layaniStatis(dir, 'GET', '/po/123');
    expect(spa.status).toBe(200);
    expect(String(spa.badan)).toContain('<title>GB</title>');
    expect((await layaniStatis(dir, 'GET', '/aset/hilang.js')).status).toBe(404);
    for (const p of ['/../package.json', '/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/x', '/a%00b']) expect((await layaniStatis(dir, 'GET', p)).status, p).toBe(404);
    expect((await layaniStatis(dir, 'POST', '/')).status).toBe(405);
    expect((await layaniStatis(undefined, 'GET', '/')).status).toBe(404);
  });
});

describe('alamat klien di belakang proxy (GB_PROXY_TEPERCAYA)', () => {
  it('X-Forwarded-For hanya dari proxy tepercaya; kanan ke kiri melewati proxy; CIDR IPv4; ::ffff:', () => {
    expect(ipKlien('10.0.0.9', '1.2.3.4', [])).toBe('10.0.0.9'); // bawaan: header diabaikan
    expect(ipKlien('10.0.0.9', '1.2.3.4', ['10.0.0.0/8'])).toBe('1.2.3.4');
    expect(ipKlien('::ffff:10.0.0.9', '6.6.6.6, 1.2.3.4', ['10.0.0.0/8'])).toBe('1.2.3.4'); // klien memalsukan kiri
    expect(ipKlien('10.0.0.9', '1.2.3.4, 10.0.0.7', ['10.0.0.0/8'])).toBe('1.2.3.4'); // proxy berantai
    expect(ipKlien('192.168.1.5', '1.2.3.4', ['10.0.0.0/8'])).toBe('192.168.1.5'); // bukan proxy tepercaya
    expect(ipKlien('::1', '1.2.3.4', ['::1'])).toBe('1.2.3.4');
    // D1: port/kurung siku dibuang; entri paling kanan rusak → gagal-tertutup ke IP soket (tidak lanjut ke kiri)
    expect(ipKlien('10.0.0.9', '1.2.3.4:5678', ['10.0.0.0/8'])).toBe('1.2.3.4');
    expect(ipKlien('10.0.0.9', '[2001:db8::1]:443', ['10.0.0.0/8'])).toBe('2001:db8::1');
    expect(ipKlien('10.0.0.9', '1.2.3.4, bukan-ip', ['10.0.0.0/8'])).toBe('10.0.0.9');
    expect(ipKlien('10.0.0.9', '1.2.3.4, ', ['10.0.0.0/8'])).toBe('10.0.0.9');
    // CIDR rusak di daftar tidak pernah mempercayai apa pun
    for (const d of ['10.0.0.0/33', '10.0.0.0/abc', '1.2.3.4/8/9', '10.0.0.0/']) expect(tepercaya('10.0.0.9', [d]), d).toBe(false);
    expect(periksaDaftarProksi(['10.0.0.0/8', '::1', '1.2.3.4', 'x', '10.0.0.0/33', '::1/64'])).toEqual(['x', '10.0.0.0/33', '::1/64']);
  });
});
