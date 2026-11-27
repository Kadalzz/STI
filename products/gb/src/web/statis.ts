/**
 * Berkas statis layar web GB dari direktori yang dikonfigurasi, dengan SPA
 * fallback ke `index.html` untuk path tanpa ekstensi. Path di luar direktori → 404.
 */
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import type { ResponsWeb } from './api.ts';

const JENIS: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const tidakAda = (): ResponsWeb => ({ status: 404, header: { 'Content-Type': 'text/plain; charset=utf-8' }, badan: 'tidak ada' });

/**
 * Baca berkas hanya bila PATH NYATA-nya (realpath native: nama panjang, ikuti junction/symlink,
 * nama pendek 8.3 Windows diuraikan) tetap di bawah realpath akar, tanpa segmen berawalan titik,
 * dan berekstensi di peta JENIS. Mengembalikan path nyata (penentu Content-Type) + isi.
 */
async function berkas(akar: string, path: string): Promise<{ nyata: string; isi: Buffer } | null> {
  try {
    const [akarNyata, nyata] = await Promise.all([realpath(akar), realpath(path)]);
    const rel = relative(akarNyata, nyata);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
    // pemisah '\' (Windows) DAN '/'; segmen berawalan titik di mana pun pada path nyata ditolak
    if (rel.split(/[\\/]/).some((seg) => seg.startsWith('.'))) return null;
    if (!(extname(nyata).toLowerCase() in JENIS)) return null;
    if (!(await stat(nyata)).isFile()) return null;
    return { nyata, isi: await readFile(nyata) };
  } catch {
    return null;
  }
}

function respons(path: string, isi: Buffer): ResponsWeb {
  return { status: 200, header: { 'Content-Type': JENIS[extname(path).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' }, badan: isi };
}

export async function layaniStatis(direktori: string | undefined, metode: string, pathUrl: string): Promise<ResponsWeb> {
  if (metode !== 'GET' && metode !== 'HEAD') return { status: 405, header: { 'Content-Type': 'text/plain; charset=utf-8' }, badan: 'metode tidak diizinkan' };
  if (!direktori) return tidakAda();
  let path: string;
  try {
    path = decodeURIComponent(pathUrl);
  } catch {
    return tidakAda();
  }
  // NUL, dan ':' (aliran data alternatif NTFS `berkas:aliran`, huruf drive) tidak pernah sah di path layar
  if (path.includes('\0') || path.includes(':')) return tidakAda();
  // dotfile/dot-direktori (mis. state alat .omc, .env) tidak pernah dilayani; dicek setelah decode (%2e)
  if (path.split(/[\\/]/).some((seg) => seg.startsWith('.'))) return tidakAda();
  // hanya jenis berkas layar yang dikenal (tsconfig.json, .md, sumber .ts, dsb. tidak)
  if (extname(path) !== '' && !(extname(path).toLowerCase() in JENIS)) return tidakAda();
  const akar = resolve(direktori);
  const penuh = resolve(akar, `.${path.endsWith('/') ? `${path}index.html` : path}`);
  const rel = relative(akar, penuh);
  if (rel.startsWith('..') || isAbsolute(rel)) return tidakAda();
  const b = await berkas(akar, penuh);
  if (b) return respons(b.nyata, b.isi);
  if (extname(path) === '') {
    const indeks = await berkas(akar, resolve(akar, 'index.html'));
    if (indeks) return respons(indeks.nyata, indeks.isi);
  }
  return tidakAda();
}
