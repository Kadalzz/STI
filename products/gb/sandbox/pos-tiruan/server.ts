/**
 * Server HTTP POS tiruan: penerima GB→POS (`/intake/v1/*`), API kendali JSON (`/kendali/*`), dan halaman
 * panel (HTML + JS + CSS terpisah, tanpa inline, dengan CSP ketat). Hanya untuk sandbox; mendengar di 127.0.0.1.
 */
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { fileURLToPath } from 'node:url';
import { PosTiruan, type BarisKeluar, type Gangguan } from './pos.ts';

const BATAS_BADAN = 2 * 1024 * 1024;
const DIR_PANEL = fileURLToPath(new URL('./panel/', import.meta.url));

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

const ASET: Record<string, { berkas: string; tipe: string }> = {
  '/': { berkas: 'index.html', tipe: 'text/html; charset=utf-8' },
  '/panel.js': { berkas: 'panel.js', tipe: 'text/javascript; charset=utf-8' },
  '/panel.css': { berkas: 'panel.css', tipe: 'text/css; charset=utf-8' },
};

class GalatKendali extends Error {
  constructor(pesan: string, readonly status = 400) {
    super(pesan);
  }
}

export interface ServerPos {
  readonly server: Server;
  readonly port: number;
  tutup(): Promise<void>;
}

function bacaBadan(req: IncomingMessage): Promise<Buffer> {
  return new Promise((ok, gagal) => {
    const p: Buffer[] = [];
    let total = 0;
    req.on('data', (c: Buffer) => {
      total += c.length;
      if (total > BATAS_BADAN) { gagal(new GalatKendali('badan terlalu besar', 413)); req.destroy(); return; }
      p.push(c);
    });
    req.on('end', () => ok(Buffer.concat(p)));
    req.on('error', gagal);
  });
}

function json(res: ServerResponse, status: number, badan: unknown): void {
  const teks = JSON.stringify(badan);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(teks), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(teks);
}

const ringkas = (b: BarisKeluar) => ({
  uuid: b.dok.uuid, jenis: b.dok.jenis, nomor: b.dok.nomor, epoch: b.dok.epoch_pengirim, status: b.status, percobaan: b.percobaan, terkirim_kali: b.terkirim_kali,
  membalik_uuid: b.dok.membalik_uuid, perangkat: b.perangkat, dibuat_pada: b.dok.dibuat_pada, respons: b.respons ? { status: b.respons.status, status_intake: b.respons.json?.status ?? null, galat: b.respons.json?.galat ?? b.respons.galat ?? null } : null,
  isi: b.dok.isi,
});

export async function mulaiServerPos(pos: PosTiruan, o: { port: number; host?: string; log?: (p: string) => void }): Promise<ServerPos> {
  const host = o.host ?? '127.0.0.1';
  const soket = new Set<Socket>();
  const tahan = new Set<NodeJS.Timeout>();
  let hostSah: Set<string> = new Set();

  const kendali = async (metode: string, path: string, kueri: URLSearchParams, b: Record<string, any>): Promise<unknown> => {
    const rute = `${metode} ${path}`;
    const bool = (v: unknown) => v === true || v === 'true';
    const lalu = async (baris: BarisKeluar) => {
      if (bool(b.kirim)) await pos.kirimSatu(baris);
      return ringkas(baris);
    };
    switch (rute) {
      case 'GET /kendali/status': return pos.keadaan();
      case 'GET /kendali/keluar': return { baris: pos.daftarKeluar().map(ringkas) };
      case 'GET /kendali/keluar-penuh': return { baris: pos.daftarKeluar() };
      case 'GET /kendali/dokumen': return { baris: pos.dokumenDiterima(kueri.get('jenis') ?? undefined).map((x) => ({ ...x.dok, diterima_pada: x.pada })) };
      case 'GET /kendali/kiriman': return { baris: pos.daftarKiriman() };
      case 'POST /kendali/gangguan': {
        if (bool(b.reset)) pos.gangguan = { jenis: 'normal', sisa: null };
        else {
          if (!['normal', 'status', 'lambat', 'timeout', 'putus'].includes(b.jenis)) throw new GalatKendali('jenis gangguan: normal|status|lambat|timeout|putus');
          const g: Gangguan = { jenis: b.jenis, sisa: b.sisa === undefined || b.sisa === null ? null : Number(b.sisa) };
          if (b.status !== undefined) g.status = Number(b.status);
          if (b.ms !== undefined) g.ms = Number(b.ms);
          if (b.jalur === 'dokumen') g.jalur = 'dokumen';
          pos.gangguan = g;
        }
        return { gangguan: pos.gangguan };
      }
      case 'POST /kendali/jaringan': pos.jaringanPutus = bool(b.putus); return { jaringan_putus: pos.jaringanPutus };
      case 'POST /kendali/jam': {
        if (typeof b.iso === 'string') pos.jam.atur(b.iso);
        else if (Number.isFinite(Number(b.maju_ms))) pos.jam.majukan(Number(b.maju_ms));
        else throw new GalatKendali('isi iso atau maju_ms');
        return { jam: pos.jam.sekarang().toISOString() };
      }
      case 'POST /kendali/permintaan': {
        if (typeof b.outlet_id !== 'string' || !Array.isArray(b.item) || b.item.length === 0) throw new GalatKendali('outlet_id dan item[] wajib');
        return lalu(pos.permintaan(b.outlet_id, b.item, { catatan: b.catatan, perangkat: b.perangkat }));
      }
      case 'POST /kendali/terima': {
        if (typeof b.kiriman_uuid !== 'string') throw new GalatKendali('kiriman_uuid wajib');
        return lalu(pos.terimaKiriman(b.kiriman_uuid, { penuh: bool(b.penuh), persen: b.persen === undefined ? undefined : Number(b.persen), item: b.item, perangkat: b.perangkat }));
      }
      case 'POST /kendali/retur': {
        if (typeof b.outlet_id !== 'string' || !Array.isArray(b.item) || b.item.length === 0) throw new GalatKendali('outlet_id dan item[] wajib');
        return lalu(pos.retur(b.outlet_id, b.alasan ?? 'berlebih', b.item, { kiriman_uuid: b.kiriman_uuid ?? null, perangkat: b.perangkat }));
      }
      case 'POST /kendali/usulan': {
        if (typeof b.outlet_id !== 'string' || typeof b.usulan !== 'object') throw new GalatKendali('outlet_id dan usulan wajib');
        return lalu(pos.usulanData(b.outlet_id, b.tipe === 'vendor' ? 'vendor' : 'bahan', b.usulan, String(b.alasan ?? 'usulan dari sandbox'), { perangkat: b.perangkat }));
      }
      case 'POST /kendali/outlet': {
        if (typeof b.outlet_id !== 'string' || typeof b.nama !== 'string') throw new GalatKendali('outlet_id dan nama wajib');
        return lalu(pos.outlet({ outlet_id: b.outlet_id, versi: Number(b.versi ?? 1), nama: b.nama, badan_usaha: String(b.badan_usaha ?? 'BU-1'), alamat_kirim: String(b.alamat_kirim ?? '-'), aktif: b.aktif !== false }, { perangkat: b.perangkat }));
      }
      case 'POST /kendali/balik': {
        if (typeof b.uuid !== 'string') throw new GalatKendali('uuid wajib');
        return lalu(pos.balik(b.uuid));
      }
      case 'POST /kendali/kirim': return pos.kirim({ salinan: b.salinan, urutan: b.urutan === 'acak' ? 'acak' : 'menaik', benih: b.benih, paralel: b.paralel, putusSetiapKe: b.putus_setiap_ke, ulangi: bool(b.ulangi) });
      case 'POST /kendali/kirim-satu': {
        const baris = pos.daftarKeluar().find((x) => x.dok.uuid === b.uuid);
        if (!baris) throw new GalatKendali('dokumen tidak ada', 404);
        await pos.kirimSatu(baris);
        return ringkas(baris);
      }
      case 'POST /kendali/pulih-pengirim': return pos.pulihPengirim({ hilang: b.hilang, jenis: b.jenis, tanda_batas: b.tanda_batas });
      case 'POST /kendali/pulih-penerima': return pos.pulihPenerima({ simpan: b.simpan, hilang: b.hilang });
      case 'POST /kendali/mentah': {
        if (!b.dokumen || typeof b.dokumen !== 'object') throw new GalatKendali('dokumen wajib');
        return pos.kirimMentah(b.dokumen, { header: b.header, hapusHeader: b.hapus_header, token: b.token, teks: b.teks });
      }
      case 'GET /kendali/nomor-gb': return pos.nomorTerakhirGb({ token: kueri.get('token') ?? undefined });
      case 'POST /kendali/adopsi': return { ok: await pos.adopsiNomorGb(), keadaan: pos.keadaan().penghitung };
      case 'POST /kendali/reset': pos.reset(); return { ok: true };
      default: throw new GalatKendali(`rute kendali tidak dikenal: ${rute}`, 404);
    }
  };

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const path = url.pathname;
      const metode = req.method ?? 'GET';
      if (path.startsWith('/intake/')) {
        const badan = await bacaBadan(req).catch(() => null);
        if (badan === null) { json(res, 413, { galat: { kode: 'TERLALU_BESAR', pesan: 'badan terlalu besar' } }); return; }
        const header: Record<string, string | undefined> = {};
        for (const [n, v] of Object.entries(req.headers)) header[n] = Array.isArray(v) ? v.join(', ') : v;
        const r = await pos.tanganiTerima(metode, path, header, badan);
        if (r.putus) { req.socket.destroy(); return; }
        if (r.tahan) {
          const t = setTimeout(() => { tahan.delete(t); req.socket.destroy(); }, 60_000);
          tahan.add(t);
          return;
        }
        if (r.tunda) await new Promise((ok) => setTimeout(ok, r.tunda));
        json(res, r.status, r.badan);
        return;
      }
      // panel dan kendali: hanya lewat nama host lokal (tolak DNS rebinding)
      if (!hostSah.has((req.headers.host ?? '').toLowerCase())) { json(res, 403, { galat: { pesan: 'host tidak diizinkan' } }); return; }
      const aset = ASET[path];
      if (aset && metode === 'GET') {
        const isi = readFileSync(DIR_PANEL + aset.berkas);
        res.writeHead(200, { 'Content-Type': aset.tipe, 'Content-Length': isi.length, 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
        res.end(isi);
        return;
      }
      if (path.startsWith('/kendali/')) {
        let b: Record<string, any> = {};
        if (metode === 'POST') {
          if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw new GalatKendali('Content-Type harus application/json', 415);
          const mentah = await bacaBadan(req);
          if (mentah.length) b = JSON.parse(mentah.toString('utf8')) as Record<string, any>;
          if (!b || typeof b !== 'object' || Array.isArray(b)) throw new GalatKendali('badan harus objek');
        }
        json(res, 200, await kendali(metode, path, url.searchParams, b));
        return;
      }
      json(res, 404, { galat: { pesan: 'tidak ada' } });
    })().catch((e: unknown) => {
      if (res.headersSent) { res.destroy(); return; }
      if (e instanceof GalatKendali) json(res, e.status, { galat: { pesan: e.message } });
      else if (e instanceof SyntaxError) json(res, 400, { galat: { pesan: 'JSON tidak sah' } });
      else json(res, 400, { galat: { pesan: (e as Error).message } });
    });
  });
  server.on('connection', (s) => { soket.add(s); s.on('close', () => soket.delete(s)); });
  await new Promise<void>((ok, gagal) => { server.once('error', gagal); server.listen(o.port, host, () => { server.off('error', gagal); ok(); }); });
  const port = (server.address() as AddressInfo).port;
  hostSah = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  o.log?.(`POS tiruan mendengar di http://${host}:${port}`);
  return {
    server, port,
    tutup: () => new Promise<void>((ok) => {
      for (const t of tahan) clearTimeout(t);
      for (const s of soket) s.destroy();
      server.close(() => { pos.tutup(); ok(); });
    }),
  };
}
