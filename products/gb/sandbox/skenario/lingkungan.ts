/**
 * Lingkungan skenario: hanya berbicara HTTP (GB, POS tiruan, kendali sandbox) dan SQL baca/tulis sebagai pemilik
 * untuk pemeriksaan. Sama untuk skenario terhadap sandbox yang dinyalakan `pnpm sandbox:up` dan untuk uji vitest.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import type { Akses } from '../lib/konfig.ts';

export interface Respons<T = any> {
  status: number;
  json: T;
  header: Headers;
}

export interface Lingkungan {
  urlGb: string;
  urlPos: string;
  urlKendali: string;
  akses: Akses;
  /** URL koneksi pemilik ke basis data GB (pemeriksaan). */
  urlPemilik: string;
  /** Direktori hasil JSON. */
  dirHasil: string;
  benih: number;
  /** Untuk skenario yang membangun lingkungan tambahan (G-S22 dua kali): akses ke klaster. */
  buatLingkungan?: (nama: string) => Promise<{ lingkungan: Lingkungan; tutup(): Promise<void> }>;
}

export const tidur = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

async function ambilJson(url: string, o: { metode?: string; badan?: unknown; cookie?: string; header?: Record<string, string>; timeoutMs?: number } = {}): Promise<Respons> {
  const r = await fetch(url, {
    method: o.metode ?? (o.badan === undefined ? 'GET' : 'POST'),
    headers: { ...(o.badan === undefined ? {} : { 'Content-Type': 'application/json' }), ...(o.cookie ? { Cookie: o.cookie } : {}), ...(o.header ?? {}) },
    body: o.badan === undefined ? undefined : JSON.stringify(o.badan),
    signal: AbortSignal.timeout(o.timeoutMs ?? 60_000),
  });
  const teks = await r.text();
  let json: unknown = teks;
  try { json = JSON.parse(teks); } catch { /* bukan JSON */ }
  return { status: r.status, json, header: r.headers };
}

// ---------------- akses ke bagian-bagian ----------------
export const pos = (e: Lingkungan, metode: 'GET' | 'POST', path: string, badan?: unknown, timeoutMs?: number): Promise<Respons> =>
  ambilJson(`${e.urlPos}/kendali${path}`, { metode, badan: metode === 'POST' ? (badan ?? {}) : undefined, timeoutMs });

export const gb = (e: Lingkungan, cookie: string | null, metode: 'GET' | 'POST', path: string, badan?: unknown): Promise<Respons> =>
  ambilJson(`${e.urlGb}/api/v1${path}`, { metode, badan: metode === 'POST' ? (badan ?? {}) : undefined, cookie: cookie ?? undefined });

export async function masuk(e: Lingkungan, id: string): Promise<string> {
  const sandi = e.akses.pengguna[id];
  if (!sandi) throw new Error(`pengguna uji ${id} tidak punya sandi di akses`);
  const r = await gb(e, null, 'POST', '/sesi', { pengguna_id: id, sandi });
  if (r.status !== 200) throw new Error(`login ${id} gagal: HTTP ${r.status}`);
  return r.header.get('set-cookie')!.split(';')[0]!;
}

export async function pemilik<T>(e: Lingkungan, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: e.urlPemilik });
  c.on('error', () => undefined);
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

export async function sql<T = Record<string, any>>(e: Lingkungan, teks: string, param: unknown[] = []): Promise<T[]> {
  return pemilik(e, async (c) => (await c.query(teks, param)).rows as T[]);
}

/** Majukan jam simulasi GB dan POS tiruan bersamaan. */
export async function majukanJam(e: Lingkungan, ms: number): Promise<void> {
  const [a, b] = await Promise.all([
    ambilJson(`${e.urlKendali}/sandbox/jam`, { badan: { maju_ms: ms } }),
    pos(e, 'POST', '/jam', { maju_ms: ms }),
  ]);
  if (a.status !== 200 || b.status !== 200) throw new Error(`jam tidak bisa dimajukan: GB ${a.status}, POS ${b.status}`);
}

export async function jamGb(e: Lingkungan): Promise<Date> {
  return new Date((await ambilJson(`${e.urlKendali}/sandbox/status`)).json.jam as string);
}

export async function tunggu<T>(nama: string, fn: () => Promise<T | null | undefined | false>, o: { batasMs?: number; jedaMs?: number } = {}): Promise<T> {
  const batas = Date.now() + (o.batasMs ?? 30_000);
  let terakhir: unknown;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      terakhir = e;
    }
    if (Date.now() > batas) throw new Error(`menunggu "${nama}" melewati ${o.batasMs ?? 30_000} ms${terakhir ? `: ${(terakhir as Error).message}` : ''}`);
    await tidur(o.jedaMs ?? 100);
  }
}

// ---------------- hasil skenario ----------------
export interface Langkah {
  nama: string;
  lulus: boolean;
  detail?: unknown;
}

export interface HasilSkenario {
  id: string;
  judul: string;
  lulus: boolean;
  benih: number;
  langkah: Langkah[];
  /** Angka dan digest yang harus sama di setiap pengulangan (setelah reset). */
  ringkas: Record<string, unknown>;
  durasi_ms: number;
  galat?: string;
}

export class Catatan {
  readonly langkah: Langkah[] = [];
  readonly ringkas: Record<string, unknown> = {};

  periksa(nama: string, kondisi: boolean, detail?: unknown): boolean {
    this.langkah.push({ nama, lulus: !!kondisi, ...(detail === undefined ? {} : { detail }) });
    return !!kondisi;
  }

  sama(nama: string, dapat: unknown, harap: unknown): boolean {
    const ok = JSON.stringify(dapat) === JSON.stringify(harap);
    this.langkah.push({ nama, lulus: ok, ...(ok ? {} : { detail: { dapat, harap } }) });
    return ok;
  }
}

export interface Skenario {
  id: string;
  judul: string;
  /** Skenario yang mengubah keadaan POS (epoch dsb.) dan sebaiknya berjalan sendiri-sendiri. */
  jalankan(e: Lingkungan, c: Catatan): Promise<void>;
}

export async function jalankanSkenario(s: Skenario, e: Lingkungan): Promise<HasilSkenario> {
  const c = new Catatan();
  const t0 = Date.now();
  let galat: string | undefined;
  // keadaan gangguan POS tiruan tidak boleh bocor antar skenario
  const bersih = () => Promise.all([pos(e, 'POST', '/gangguan', { reset: true }), pos(e, 'POST', '/jaringan', { putus: false })]).catch(() => undefined);
  await bersih();
  try {
    await s.jalankan(e, c);
  } catch (err) {
    galat = (err as Error).stack ?? String(err);
    c.langkah.push({ nama: 'skenario berjalan tanpa galat', lulus: false, detail: (err as Error).message });
  }
  await bersih();
  const hasil: HasilSkenario = {
    id: s.id, judul: s.judul, lulus: c.langkah.every((l) => l.lulus) && !galat, benih: e.benih, langkah: c.langkah, ringkas: c.ringkas,
    durasi_ms: Date.now() - t0, ...(galat ? { galat } : {}),
  };
  mkdirSync(e.dirHasil, { recursive: true });
  writeFileSync(join(e.dirHasil, `${s.id}.json`), JSON.stringify(hasil, null, 2));
  return hasil;
}
