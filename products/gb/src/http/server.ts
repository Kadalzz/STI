/**
 * Server HTTP tipis (Node `http`, tanpa kerangka) yang membungkus penangan intake.
 * Badan dibaca dengan batas ukuran: melewati batas → `413 TERLALU_BESAR` tanpa
 * menampung sisa badan (koneksi ditutup).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { BATAS_BADAN_BYTE, tanganiIntake, type DenganKonteks, type PermintaanHttp } from './intake.ts';

export interface OpsiServer {
  dengan: DenganKonteks;
  batasBadan?: number;
}

class TerlaluBesar extends Error {}

function bacaBadan(req: IncomingMessage, batas: number): Promise<Buffer> {
  return new Promise((selesai, gagal) => {
    const lebih = Number(req.headers['content-length']);
    if (Number.isFinite(lebih) && lebih > batas) {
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

function tulis(res: ServerResponse, status: number, badan: unknown, tutup = false): void {
  const teks = JSON.stringify(badan);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(teks),
    ...(tutup ? { Connection: 'close' } : {}),
  });
  res.end(teks);
}

export function buatServerIntake(o: OpsiServer): Server {
  const batas = o.batasBadan ?? BATAS_BADAN_BYTE;
  return createServer((req, res) => {
    void (async () => {
      let badan: Buffer;
      try {
        badan = await bacaBadan(req, batas);
      } catch (e) {
        if (e instanceof TerlaluBesar) {
          tulis(res, 413, { galat: { kode: 'TERLALU_BESAR', pesan: `badan > ${batas} byte` } }, true);
          req.destroy();
          return;
        }
        tulis(res, 400, { galat: { kode: 'BENTUK_RUSAK', pesan: 'badan tidak terbaca' } }, true);
        return;
      }
      const path = (req.url ?? '').split('?')[0] ?? '';
      const header: PermintaanHttp['header'] = {};
      for (const [n, v] of Object.entries(req.headers)) header[n] = Array.isArray(v) ? v.join(', ') : v;
      const r = await tanganiIntake(o.dengan, { metode: req.method ?? 'GET', path, header, badan }, batas);
      tulis(res, r.status, r.badan);
    })().catch(() => {
      if (!res.headersSent) tulis(res, 500, { galat: { kode: 'GALAT_INTERNAL', pesan: 'galat tak terduga; ulangi' } });
      else res.destroy();
    });
  });
}
