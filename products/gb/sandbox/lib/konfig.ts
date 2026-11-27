/**
 * Jalur, port, dan berkas akses sandbox GB (SB3). Semua keadaan hidup di `products/gb/.sandbox-data/`
 * (diabaikan git); `SANDBOX_DIR_DATA` mengganti lokasinya (uji memakai direktori sementara).
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIR_GB = fileURLToPath(new URL('../../', import.meta.url));

/** Jam simulasi awal: H+1 10:00 WIB fixture 6a (transaksi fixture berakhir H+1 08:00 WIB). */
export const JAM_AWAL_SIM = '2031-03-26T03:00:00.000Z';

export interface Port {
  pg: number;
  gb: number;
  pos: number;
  kendali: number;
}

export interface JalurData {
  akar: string;
  pg: string;
  bucket: string;
  hasil: string;
  akses: string;
  jalan: string;
  logPg: string;
  statePos: string;
  /** Jam simulasi terakhir (agar nyala ulang tidak mundur dari data yang sudah ada). */
  jam: string;
}

export function jalurData(akar = process.env.SANDBOX_DIR_DATA ?? join(DIR_GB, '.sandbox-data')): JalurData {
  return {
    akar,
    pg: join(akar, 'pg'),
    bucket: join(akar, 'bucket'),
    hasil: join(akar, 'hasil'),
    akses: join(akar, 'akses.txt'),
    jalan: join(akar, 'jalan.json'),
    logPg: join(akar, 'pg.log'),
    statePos: join(akar, 'pos-tiruan-state.json'),
    jam: join(akar, 'jam.json'),
  };
}

function angka(env: NodeJS.ProcessEnv, nama: string, bawaan: number): number {
  const v = env[nama];
  if (v === undefined || v === '') return bawaan;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 65535) throw new Error(`${nama} harus port 0..65535, bukan "${v}"`);
  return n;
}

export function bacaPort(env: NodeJS.ProcessEnv = process.env): Port {
  return {
    pg: angka(env, 'SANDBOX_PORT_PG', 54340),
    gb: angka(env, 'SANDBOX_PORT_GB', 8780),
    pos: angka(env, 'SANDBOX_PORT_POS', 8781),
    kendali: angka(env, 'SANDBOX_PORT_KENDALI', 8782),
  };
}

/** Pengguna web uji (satu per peran; V2 5.5). Pengguna nonaktif fixture tidak diberi sandi baru. */
export const PENGGUNA_UJI = [
  { id: 'sg1', peran: 'SG' },
  { id: 'kg1', peran: 'KG' },
  { id: 'ap1', peran: 'AP' },
  { id: 'ow1', peran: 'OW' },
] as const;

export interface Akses {
  sandiPemilik: string;
  sandiApp: string;
  /** Token arah POS→GB (Bearer ke `/intake/v1`). */
  tokenPosMasuk: string;
  /** Token arah GB→POS (Bearer yang GB kirim ke POS tiruan). */
  tokenPosKeluar: string;
  /** Sandi web per `pengguna_id`. */
  pengguna: Record<string, string>;
}

const acak = (n = 18): string => randomBytes(n).toString('base64url');

export function bangkitkanAkses(): Akses {
  return {
    sandiPemilik: acak(), sandiApp: acak(), tokenPosMasuk: acak(32), tokenPosKeluar: acak(32),
    pengguna: Object.fromEntries(PENGGUNA_UJI.map((p) => [p.id, acak(12)])),
  };
}

export function tulisAkses(j: JalurData, a: Akses): void {
  mkdirSync(j.akar, { recursive: true });
  const baris = [
    '# Akses sandbox GB. Acak per reset. Diabaikan git; jangan disalin ke log, chat, atau tiket.',
    `PG_PEMILIK_SANDI=${a.sandiPemilik}`,
    `PG_GB_APP_SANDI=${a.sandiApp}`,
    `TOKEN_POS_MASUK=${a.tokenPosMasuk}`,
    `TOKEN_POS_KELUAR=${a.tokenPosKeluar}`,
    ...PENGGUNA_UJI.map((p) => `WEB_${p.id}=${a.pengguna[p.id]}   # peran ${p.peran}`),
    '',
  ];
  writeFileSync(j.akses, baris.join('\n'), { mode: 0o600 });
}

export function bacaAkses(j: JalurData): Akses {
  const peta = new Map<string, string>();
  for (const b of readFileSync(j.akses, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Za-z0-9_]+)=(\S+)/.exec(b);
    if (m) peta.set(m[1]!, m[2]!);
  }
  const ambil = (k: string): string => peta.get(k) ?? (() => { throw new Error(`${j.akses}: ${k} tidak ada`); })();
  return {
    sandiPemilik: ambil('PG_PEMILIK_SANDI'), sandiApp: ambil('PG_GB_APP_SANDI'),
    tokenPosMasuk: ambil('TOKEN_POS_MASUK'), tokenPosKeluar: ambil('TOKEN_POS_KELUAR'),
    pengguna: Object.fromEntries(PENGGUNA_UJI.map((p) => [p.id, ambil(`WEB_${p.id}`)])),
  };
}

export const NAMA_DB = 'gb_sandbox';

export function bacaJamTersimpan(j: JalurData): string | null {
  try {
    const iso = (JSON.parse(readFileSync(j.jam, 'utf8')) as { iso?: string }).iso;
    return iso && !Number.isNaN(Date.parse(iso)) ? iso : null;
  } catch {
    return null;
  }
}

export function simpanJam(j: JalurData, iso: string): void {
  try {
    writeFileSync(j.jam, JSON.stringify({ iso }));
  } catch {
    /* direktori sedang dihapus (reset) */
  }
}
