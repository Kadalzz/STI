/**
 * Server HTTP web GB (Node `http`, pola `src/http/server.ts`): `/api/v1/*` ke API web,
 * selain itu berkas statis. `buatServerGb` menggabungkan intake POS (`/intake/*`
 * → `tanganiIntake`) dan web dalam satu port.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { BATAS_BADAN_BYTE, tanganiIntake } from '../http/intake.ts';
import { BATAS_BADAN_SESI, HEADER_KEAMANAN, PREFIKS_API, buatApiWeb, type SesiTerperiksa, type OpsiApiWeb, type ResponsWeb } from './api.ts';
import { ipKlien } from './proksi.ts';
import { keJson } from './saring.ts';
import { layaniStatis } from './statis.ts';

/** Batas badan web [contoh]: 8 MiB (impor templat, foto base64). */
export const BATAS_BADAN_WEB = 8 * 1024 * 1024;
/** Batas badan JSON API biasa (bukan unggah/impor) [contoh]: 1 MiB. */
export const BATAS_BADAN_JSON = 1024 * 1024;

export interface OpsiServerWeb extends OpsiApiWeb {
  /** Direktori layar web (mis. `products/gb/web`); tanpa → hanya API. */
  direktoriStatis?: string;
  batasBadan?: number;
}

export interface OpsiServerGb extends OpsiServerWeb {
  /** IP/CIDR proxy balik yang boleh memberi `X-Forwarded-For` (`GB_PROXY_TEPERCAYA`); kosong = abaikan header. */
  proksiTepercaya?: readonly string[];
  batasBadanIntake?: number;
}

class TerlaluBesar extends Error {}

function bacaBadan(req: IncomingMessage, batas: number): Promise<Buffer> {
  return new Promise((selesai, gagal) => {
    const panjang = Number(req.headers['content-length']);
    if (Number.isFinite(panjang) && panjang > batas) {
      gagal(new TerlaluBesar());
      return;
    }
    const potongan: Buffer[] = [];
    let total = 0;
    req.on('data', (c: Buffer) => {
      total += c.length;
      if (total > batas) {
        gagal(new TerlaluBesar());
        return;
      }
      potongan.push(c);
    });
    req.on('end', () => selesai(Buffer.concat(potongan)));
    req.on('error', gagal);
  });
}

function tulis(res: ServerResponse, r: ResponsWeb, kepala: boolean, tutup = false): void {
  const badan = typeof r.badan === 'string' ? Buffer.from(r.badan, 'utf8') : r.badan;
  res.writeHead(r.status, { ...HEADER_KEAMANAN, ...r.header, 'Content-Length': badan.length, ...(tutup ? { Connection: 'close' } : {}) });
  res.end(kepala ? undefined : badan);
}

const galatJson = (status: number, kode: string, pesan: string): ResponsWeb => ({
  status, header: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, badan: keJson({ galat: { kode, pesan } }),
});

function bangun(o: OpsiServerGb, denganIntake: boolean): Server {
  const api = buatApiWeb(o);
  /**
   * Batas badan API dipilih SEBELUM badan dibaca: /sesi dan permintaan tanpa sesi sah → 4 KiB;
   * unggah berkas dan impor (butuh badan besar) → batas web (8 MiB) hanya dengan sesi sah;
   * selain itu JSON biasa → 1 MiB [contoh].
   */
  async function batasApi(path: string, sesi: SesiTerperiksa | undefined): Promise<number> {
    if (path === `${PREFIKS_API}/sesi` || path === `${PREFIKS_API}/sesi/sandi`) return BATAS_BADAN_SESI;
    if (!sesi) return BATAS_BADAN_SESI;
    if (path === `${PREFIKS_API}/berkas` || path.startsWith(`${PREFIKS_API}/impor/`)) return o.batasBadan ?? BATAS_BADAN_WEB;
    return Math.min(BATAS_BADAN_JSON, o.batasBadan ?? BATAS_BADAN_WEB);
  }
  return createServer((req, res) => {
    void (async () => {
      const url = req.url ?? '/';
      // path ternormalkan (./, ../, //) SAMA dengan yang dipakai router API, agar batas badan tidak bisa diakali
      let path: string;
      try {
        path = new URL(url, 'http://gb.invalid').pathname;
      } catch {
        path = '/';
      }
      const keIntake = denganIntake && path.startsWith('/intake/');
      const keApi = path === '/api' || path.startsWith('/api/');
      // sesi diperiksa SEKALI di sini (memilih batas badan) lalu diteruskan ke router (tanpa query ganda)
      const sesiApi = keApi ? await api.cariSesi(req.headers.cookie) : undefined;
      const batas = keIntake ? (o.batasBadanIntake ?? BATAS_BADAN_BYTE) : keApi ? await batasApi(path, sesiApi) : BATAS_BADAN_SESI;
      let badan: Buffer;
      try {
        badan = await bacaBadan(req, batas);
      } catch (e) {
        if (e instanceof TerlaluBesar) {
          tulis(res, galatJson(413, 'TERLALU_BESAR', `badan > ${batas} byte`), false, true);
          req.destroy();
          return;
        }
        tulis(res, galatJson(400, 'BENTUK_RUSAK', 'badan tidak terbaca'), false, true);
        return;
      }
      const header: Record<string, string | undefined> = {};
      for (const [n, v] of Object.entries(req.headers)) header[n] = Array.isArray(v) ? v.join(', ') : v;
      const metode = req.method ?? 'GET';
      let r: ResponsWeb;
      if (keIntake) {
        const h = await tanganiIntake(o.dengan, { metode, path, header, badan }, batas);
        r = { status: h.status, header: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, badan: keJson(h.badan) };
      } else if (keApi) {
        r = await api({ metode, url, header, badan, sesi: sesiApi, ip: ipKlien(req.socket.remoteAddress, header['x-forwarded-for'], o.proksiTepercaya ?? []) });
      } else {
        r = await layaniStatis(o.direktoriStatis, metode, path);
      }
      tulis(res, r, metode === 'HEAD');
    })().catch((e: unknown) => {
      o.catat?.(e);
      if (!res.headersSent) tulis(res, galatJson(500, 'GALAT_INTERNAL', 'galat tak terduga; ulangi'), false);
      else res.destroy();
    });
  });
}

/** API web + berkas statis. */
export function buatServerWeb(o: OpsiServerWeb): Server {
  return bangun(o, false);
}

/** Intake POS (`/intake/*`) + API web + berkas statis dalam satu server. */
export function buatServerGb(o: OpsiServerGb): Server {
  return bangun(o, true);
}
