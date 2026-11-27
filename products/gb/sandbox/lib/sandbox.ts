/**
 * Menyalakan sandbox: GB asli (`mulaiGb`: intake + API + statis + pekerja + pengantar) di atas klaster yang
 * sudah disediakan, POS tiruan (proses terpisah atau dalam proses uji), dan server kendali kecil (jam simulasi, henti).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { bacaKonfigurasi } from '../../src/main/konfigurasi.ts';
import { mulaiGb, type ProsesGb } from '../../src/main/proses.ts';
import { PosTiruan } from '../pos-tiruan/pos.ts';
import { mulaiServerPos, type ServerPos } from '../pos-tiruan/server.ts';
import { JAM_AWAL_SIM, type Akses, type JalurData, type Port } from './konfig.ts';
import { JamSim } from './jam.ts';
import type { Klaster } from './klaster.ts';

const BIN_POS = fileURLToPath(new URL('../pos-tiruan/bin.ts', import.meta.url));

export interface OpsiNyala {
  klaster: Klaster;
  db: string;
  akses: Akses;
  port: Port;
  jalur: JalurData;
  /** true: POS tiruan = proses anak; false: di dalam proses ini (uji). */
  posTerpisah: boolean;
  log?: (pesan: string) => void;
  jam?: JamSim;
  /** Tambahan/penggantian variabel `GB_*`. */
  envGb?: Record<string, string>;
  benihPos?: number;
  /** Berkas keadaan POS tiruan (null = hanya memori). */
  statePos?: string | null;
  /** Dipanggil saat `POST /sandbox/henti` pada server kendali. */
  saatHenti?: () => void;
  /** Dipanggil setelah jam simulasi diubah lewat server kendali (untuk menyimpannya). */
  saatJamBerubah?: () => void;
}

export interface Sandbox {
  readonly gb: ProsesGb;
  readonly urlGb: string;
  readonly urlPos: string;
  readonly urlKendali: string;
  readonly jam: JamSim;
  /** POS tiruan dalam proses (hanya bila `posTerpisah` false). */
  readonly pos: PosTiruan | null;
  hentikan(): Promise<void>;
}

const ENV_GB_BAWAAN = {
  GB_HOST: '127.0.0.1',
  GB_COOKIE_AMAN: 'tidak',
  GB_PEKERJA_JEDA_MS: '500',
  GB_PUTARAN_JEDA_MS: '200',
  GB_REKONSILIASI_JEDA_MS: '3000',
  GB_POS_TIMEOUT_MS: '3000',
  GB_KOLAM_MAKS: '10',
  GB_BATAS_SHUTDOWN_MS: '5000',
} as const;

function mulaiKendali(port: number, jam: JamSim, ringkasan: () => Record<string, unknown>, saatHenti: () => void, saatJam: () => void): Promise<{ server: Server; port: number }> {
  let hostSah = new Set<string>();
  const server = createServer((req, res) => {
    const kirim = (s: number, b: unknown) => { const t = JSON.stringify(b); res.writeHead(s, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(t) }); res.end(t); };
    if (!hostSah.has((req.headers.host ?? '').toLowerCase())) { kirim(403, { galat: 'host tidak diizinkan' }); return; }
    const potong: Buffer[] = [];
    req.on('data', (c: Buffer) => potong.push(c));
    req.on('end', () => {
      try {
        const path = (req.url ?? '').split('?')[0];
        if (req.method === 'GET' && path === '/sandbox/status') { kirim(200, ringkasan()); return; }
        if (req.method !== 'POST') { kirim(405, { galat: 'metode' }); return; }
        if (!(req.headers['content-type'] ?? '').startsWith('application/json')) { kirim(415, { galat: 'Content-Type harus application/json' }); return; }
        const b = potong.length ? (JSON.parse(Buffer.concat(potong).toString('utf8')) as Record<string, unknown>) : {};
        if (path === '/sandbox/jam') {
          if (typeof b.iso === 'string') jam.atur(b.iso);
          else if (Number.isFinite(Number(b.maju_ms))) jam.majukan(Number(b.maju_ms));
          else { kirim(400, { galat: 'isi iso atau maju_ms' }); return; }
          saatJam();
          kirim(200, { jam: jam.sekarang().toISOString() });
        } else if (path === '/sandbox/henti') {
          kirim(200, { ok: true });
          setTimeout(saatHenti, 50);
        } else kirim(404, { galat: 'tidak ada' });
      } catch (e) {
        kirim(400, { galat: (e as Error).message });
      }
    });
  });
  return new Promise((ok, gagal) => {
    server.once('error', gagal);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', gagal);
      const p = (server.address() as AddressInfo).port;
      hostSah = new Set([`127.0.0.1:${p}`, `localhost:${p}`]);
      ok({ server, port: p });
    });
  });
}

export async function nyalakanSandbox(o: OpsiNyala): Promise<Sandbox> {
  const log = o.log ?? (() => undefined);
  const jam = o.jam ?? new JamSim(JAM_AWAL_SIM);
  const urlPos = `http://127.0.0.1:${o.port.pos}`;

  // 1. POS tiruan lebih dulu agar putaran pengantar GB langsung menemukannya (GB tetap tahan bila POS belum ada)
  let anak: ChildProcess | null = null;
  let pos: PosTiruan | null = null;
  let serverPos: ServerPos | null = null;
  let portPos = o.port.pos;
  const alamatGb = `http://127.0.0.1:${o.port.gb}`;
  if (o.posTerpisah) {
    anak = spawn(process.execPath, ['--experimental-transform-types', '--disable-warning=ExperimentalWarning', BIN_POS], {
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      env: {
        ...process.env, POS_TIRUAN_PORT: String(o.port.pos), SANDBOX_GB_URL: alamatGb, SANDBOX_TOKEN_POS_MASUK: o.akses.tokenPosMasuk,
        SANDBOX_TOKEN_POS_KELUAR: o.akses.tokenPosKeluar, SANDBOX_DIR_DATA: o.jalur.akar, POS_TIRUAN_BENIH: String(o.benihPos ?? 1), SANDBOX_JAM_AWAL: jam.sekarang().toISOString(),
        ...(o.statePos === null ? { POS_TIRUAN_STATE: '' } : { POS_TIRUAN_STATE: o.statePos ?? o.jalur.statePos }),
      },
    });
    const a = anak;
    await new Promise<void>((ok, gagal) => {
      const t = setTimeout(() => gagal(new Error('POS tiruan tidak siap dalam 30 s')), 30_000);
      const baca = (c: Buffer): void => {
        for (const b of c.toString().split(/\r?\n/).filter(Boolean)) {
          log(b);
          if (b.includes('[pos] mendengar') || b.includes('POS tiruan mendengar')) { clearTimeout(t); ok(); }
        }
      };
      a.stdout!.on('data', baca);
      a.stderr!.on('data', baca);
      a.once('exit', (kode) => { clearTimeout(t); gagal(new Error(`POS tiruan berhenti (kode ${kode})`)); });
    });
  } else {
    pos = new PosTiruan({
      alamatGb, tokenMasuk: o.akses.tokenPosMasuk, tokenKeluar: o.akses.tokenPosKeluar, jam: new JamSim(jam.sekarang().toISOString()), benih: o.benihPos ?? 1,
      ...(o.statePos === null ? {} : { fileState: o.statePos ?? o.jalur.statePos }),
    });
    serverPos = await mulaiServerPos(pos, { port: o.port.pos, log: (p) => log(p) });
    portPos = serverPos.port;
  }

  // 2. GB asli
  const urlPosSebenarnya = `http://127.0.0.1:${portPos}`;
  const konf = bacaKonfigurasi({
    ...ENV_GB_BAWAAN,
    GB_DATABASE_URL: o.klaster.urlApp(o.akses.sandiApp, o.db),
    GB_DATABASE_URL_PEMILIK: o.klaster.urlPemilik(o.db),
    GB_PORT: String(o.port.gb),
    GB_POS_ALAMAT: urlPosSebenarnya,
    GB_POS_TOKEN_KELUAR: o.akses.tokenPosKeluar,
    GB_DIREKTORI_BERKAS: o.jalur.bucket,
    ...o.envGb,
  });
  let gb: ProsesGb;
  try {
    gb = await mulaiGb(konf, { jam: jam.jam, log: (p) => log(`[gb] ${p}`) });
  } catch (e) {
    anak?.stdin?.write('henti\n');
    await serverPos?.tutup();
    throw e;
  }
  const urlGb = `http://127.0.0.1:${gb.alamat.port}`;

  if (pos) {
    pos.aturAlamatGb(urlGb);
    await pos.adopsiNomorGb();
  }

  // 3. kendali (jam simulasi, henti)
  let hentikanSemua: () => Promise<void>;
  const kendali = await mulaiKendali(o.port.kendali, jam, () => ({
    jam: jam.sekarang().toISOString(), gb: urlGb, pos: urlPosSebenarnya, pid: process.pid, pos_terpisah: o.posTerpisah,
  }), () => { o.saatHenti?.(); }, () => { o.saatJamBerubah?.(); });

  let selesai: Promise<void> | undefined;
  hentikanSemua = () => (selesai ??= (async () => {
    await new Promise<void>((ok) => { kendali.server.closeAllConnections(); kendali.server.close(() => ok()); });
    await gb.hentikan();
    if (anak) {
      const keluar = new Promise<void>((ok) => anak!.once('exit', () => ok()));
      anak.stdin?.write('henti\n');
      anak.stdin?.end();
      await Promise.race([keluar, new Promise<void>((ok) => setTimeout(ok, 5000))]);
      if (anak.exitCode === null) anak.kill();
    }
    await serverPos?.tutup();
  })());

  return { gb, urlGb, urlPos: urlPosSebenarnya, urlKendali: `http://127.0.0.1:${kendali.port}`, jam, pos, hentikan: hentikanSemua };
}
