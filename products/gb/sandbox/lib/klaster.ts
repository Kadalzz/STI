/**
 * Klaster PostgreSQL tertanam untuk sandbox: UTF8, locale C, datadir persisten. Dijalankan langsung
 * (`postgres -D`) agar bisa dihentikan anggun lewat `pg_ctl stop -m fast` (embedded-postgres di Windows
 * hanya `taskkill /f`) dan agar proses yatim sisa `up` yang mati keras bisa ditemukan lewat `postmaster.pid`.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

interface Biner {
  postgres: string;
  initdb: string;
  pg_ctl: string;
}

async function biner(): Promise<Biner> {
  const req = createRequire(createRequire(import.meta.url).resolve('embedded-postgres'));
  const paket = `@embedded-postgres/${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`;
  return (await import(pathToFileURL(req.resolve(paket)).href)) as Biner;
}

export interface OpsiKlaster {
  dir: string;
  port: number;
  sandiPemilik: string;
  logFile: string;
  log?: (pesan: string) => void;
  /** fsync mati: lebih cepat; hanya untuk uji sekali pakai. */
  cepat?: boolean;
}

export interface Klaster {
  readonly port: number;
  /** URL koneksi pemilik (superuser) ke basis data `db`. */
  urlPemilik(db?: string): string;
  /** URL koneksi peran `gb_app`. */
  urlApp(sandiApp: string, db: string): string;
  /** Klien pemilik yang sudah tersambung ke `db`. */
  klien(db?: string): Promise<pg.Client>;
  buatDatabase(nama: string): Promise<void>;
  /** Hentikan anggun (fast shutdown). Idempoten. */
  hentikan(): Promise<void>;
}

const tidur = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

function hidup(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function pidPostmaster(dir: string): number | null {
  const f = join(dir, 'postmaster.pid');
  if (!existsSync(f)) return null;
  const n = Number(readFileSync(f, 'utf8').split(/\r?\n/)[0]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Hentikan klaster di `dir` bila masih hidup (sisa proses sebelumnya). Mengembalikan true bila ada yang dihentikan. */
export async function hentikanYatim(dir: string, log: (p: string) => void = () => undefined): Promise<boolean> {
  const pid = pidPostmaster(dir);
  if (pid === null || !hidup(pid)) return false;
  log(`klaster lama masih hidup (pid ${pid}): dihentikan`);
  const b = await biner();
  spawnSync(b.pg_ctl, ['stop', '-D', dir, '-m', 'fast', '-w', '-t', '30'], { windowsHide: true, stdio: 'ignore' });
  for (let i = 0; i < 100 && hidup(pid); i++) await tidur(100);
  if (hidup(pid)) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/f', '/t'], { windowsHide: true, stdio: 'ignore' });
    else process.kill(pid, 'SIGKILL');
    for (let i = 0; i < 50 && hidup(pid); i++) await tidur(100);
  }
  return true;
}

function ekorLog(file: string): string {
  try {
    const ukuran = statSync(file).size;
    const fd = openSync(file, 'r');
    try {
      const buf = Buffer.alloc(Math.min(ukuran, 2000));
      readSync(fd, buf, 0, buf.length, Math.max(0, ukuran - buf.length));
      return buf.toString('utf8');
    } finally {
      closeSync(fd);
    }
  } catch {
    return '';
  }
}

export async function bukaKlaster(o: OpsiKlaster): Promise<Klaster> {
  const log = o.log ?? (() => undefined);
  const b = await biner();
  mkdirSync(o.dir, { recursive: true });
  await hentikanYatim(o.dir, log);

  if (!existsSync(join(o.dir, 'PG_VERSION'))) {
    // dimuat hanya saat initdb: modul ini memasang exit-hook yang berisik pada process.exit
    const { default: EmbeddedPostgres } = await import('embedded-postgres');
    const ep = new EmbeddedPostgres({
      databaseDir: o.dir, user: 'postgres', password: o.sandiPemilik, port: o.port, persistent: true,
      initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => undefined, onError: () => undefined,
    });
    await ep.initialise();
    log('initdb selesai (UTF8, locale C)');
  }

  const flag = [
    '-D', o.dir, '-p', String(o.port), '-c', 'listen_addresses=127.0.0.1',
    ...(o.cepat ? ['-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off'] : []),
  ];
  const fd = openSync(o.logFile, 'a');
  const anak: ChildProcess = spawn(b.postgres, flag, { stdio: ['ignore', fd, fd], windowsHide: true, env: { ...process.env, LC_MESSAGES: 'C' } });
  closeSync(fd);
  let berhenti = false;
  anak.once('exit', () => { berhenti = true; });

  const url = (db: string) => `postgres://postgres:${encodeURIComponent(o.sandiPemilik)}@127.0.0.1:${o.port}/${db}`;
  const batas = Date.now() + 60_000;
  for (;;) {
    if (berhenti) throw new Error(`postgres berhenti saat dinyalakan (port ${o.port} terpakai?). Log:\n${ekorLog(o.logFile)}`);
    const c = new pg.Client({ connectionString: url('postgres') });
    c.on('error', () => undefined);
    try {
      await c.connect();
      await c.end();
      break;
    } catch {
      await c.end().catch(() => undefined);
      if (Date.now() > batas) throw new Error(`postgres tidak siap dalam 60 s. Log:\n${ekorLog(o.logFile)}`);
      await tidur(100);
    }
  }
  log(`postgres siap di port ${o.port}`);

  const klien = async (db = 'postgres'): Promise<pg.Client> => {
    const c = new pg.Client({ connectionString: url(db) });
    c.on('error', () => undefined);
    await c.connect();
    return c;
  };

  let henti: Promise<void> | undefined;
  return {
    port: o.port,
    urlPemilik: url,
    urlApp: (sandi, db) => `postgres://gb_app:${encodeURIComponent(sandi)}@127.0.0.1:${o.port}/${db}`,
    klien,
    async buatDatabase(nama) {
      if (!/^[a-z][a-z0-9_]*$/.test(nama)) throw new Error(`nama basis data tidak sah: ${nama}`);
      const c = await klien();
      try {
        const ada = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [nama]);
        if (ada.rowCount === 0) await c.query(`CREATE DATABASE ${nama} ENCODING 'UTF8' TEMPLATE template0 LC_COLLATE 'C' LC_CTYPE 'C'`);
      } finally {
        await c.end();
      }
    },
    hentikan() {
      return (henti ??= (async () => {
        if (berhenti) return;
        const sudah = new Promise<void>((ok) => anak.once('exit', () => ok()));
        spawnSync(b.pg_ctl, ['stop', '-D', o.dir, '-m', 'fast', '-w', '-t', '30'], { windowsHide: true, stdio: 'ignore' });
        await Promise.race([sudah, tidur(35_000)]);
        if (!berhenti) {
          if (process.platform === 'win32' && anak.pid) spawnSync('taskkill', ['/pid', String(anak.pid), '/f', '/t'], { windowsHide: true, stdio: 'ignore' });
          else anak.kill('SIGKILL');
          await sudah;
        }
      })());
    },
  };
}

/** Hapus seluruh datadir (setelah klaster berhenti). */
export function hapusData(akar: string): void {
  rmSync(akar, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

/** Direktori sementara uji. */
export function direktoriSementara(awalan: string): string {
  const d = join(tmpdir(), `${awalan}${process.pid}-${Date.now().toString(36)}`);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, '.sandbox'), '');
  return d;
}
