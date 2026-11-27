/**
 * Siklus hidup sandbox: buka atau sediakan klaster, catat proses berjalan (`jalan.json`), henti, reset.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NAMA_DB, bacaAkses, bangkitkanAkses, tulisAkses, type Akses, type JalurData, type Port } from './konfig.ts';
import { bukaKlaster, hapusData, hentikanYatim, type Klaster } from './klaster.ts';
import { sediakanDatabase, sudahDisediakan } from './sediakan.ts';

export interface HasilBuka {
  klaster: Klaster;
  akses: Akses;
  /** true: klaster dibuat dan diisi dari nol pada panggilan ini. */
  dingin: boolean;
  detik: { klaster: number; sediakan: number };
}

const detik = (t0: number): number => Math.round((Date.now() - t0) / 100) / 10;

/** Buka klaster yang ada bila sudah disediakan; selain itu hapus semuanya dan sediakan dari nol. */
export async function bukaDanSediakan(o: { jalur: JalurData; port: Port; log?: (p: string) => void; cepat?: boolean; db?: string }): Promise<HasilBuka> {
  const log = o.log ?? (() => undefined);
  const db = o.db ?? NAMA_DB;
  const j = o.jalur;
  const t0 = Date.now();
  if (existsSync(j.akses) && existsSync(join(j.pg, 'PG_VERSION'))) {
    try {
      const akses = bacaAkses(j);
      const klaster = await bukaKlaster({ dir: j.pg, port: o.port.pg, sandiPemilik: akses.sandiPemilik, logFile: j.logPg, log, cepat: o.cepat });
      if (await sudahDisediakan(klaster, db)) return { klaster, akses, dingin: false, detik: { klaster: detik(t0), sediakan: 0 } };
      await klaster.hentikan();
      log('penyediaan sebelumnya tidak tuntas: mulai dari nol');
    } catch (e) {
      log(`klaster lama tidak bisa dipakai (${(e as Error).message.split('\n')[0]}): mulai dari nol`);
    }
  }
  await hentikanYatim(j.pg, log);
  hapusData(j.akar);
  mkdirSync(j.akar, { recursive: true });
  const akses = bangkitkanAkses();
  tulisAkses(j, akses);
  const klaster = await bukaKlaster({ dir: j.pg, port: o.port.pg, sandiPemilik: akses.sandiPemilik, logFile: j.logPg, log, cepat: o.cepat });
  const t1 = Date.now();
  try {
    await sediakanDatabase(klaster, { db, akses, log });
  } catch (e) {
    await klaster.hentikan();
    throw e;
  }
  mkdirSync(j.bucket, { recursive: true });
  mkdirSync(j.hasil, { recursive: true });
  return { klaster, akses, dingin: true, detik: { klaster: Math.round((t1 - t0) / 100) / 10, sediakan: detik(t1) } };
}

// ---------------- jalan.json ----------------
export interface InfoJalan {
  pid: number;
  mulai: string;
  urlGb: string;
  urlPos: string;
  urlKendali: string;
  portPg: number;
}

export function tulisJalan(j: JalurData, info: InfoJalan): void {
  writeFileSync(j.jalan, JSON.stringify(info, null, 2));
}

export function bacaJalan(j: JalurData): InfoJalan | null {
  try {
    return JSON.parse(readFileSync(j.jalan, 'utf8')) as InfoJalan;
  } catch {
    return null;
  }
}

export function hapusJalan(j: JalurData): void {
  rmSync(j.jalan, { force: true });
}

export function prosesHidup(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

const tidur = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/** Hentikan sandbox yang berjalan (anggun lewat server kendali; paksa bila perlu) dan klaster yatim. Mengembalikan true bila ada yang dihentikan. */
export async function hentikanSandbox(j: JalurData, log: (p: string) => void = () => undefined): Promise<boolean> {
  let ada = false;
  const info = bacaJalan(j);
  if (info && prosesHidup(info.pid)) {
    ada = true;
    log(`menghentikan sandbox (pid ${info.pid})`);
    try {
      await fetch(`${info.urlKendali}/sandbox/henti`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(3000) });
    } catch {
      /* server kendali tidak menjawab: paksa di bawah */
    }
    for (let i = 0; i < 400 && prosesHidup(info.pid); i++) await tidur(100);
    if (prosesHidup(info.pid)) {
      log('tidak berhenti dalam 40 s: dipaksa');
      process.kill(info.pid);
      for (let i = 0; i < 50 && prosesHidup(info.pid); i++) await tidur(100);
    }
  }
  hapusJalan(j);
  if (await hentikanYatim(j.pg, log)) ada = true;
  return ada;
}
