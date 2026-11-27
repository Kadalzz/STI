/**
 * Uji kontrak PENERIMA POS (GB-RINCI 5.b): bertindak sebagai pengantar GB, mengirim dokumen contoh arah GB→POS
 * ke `POST /intake/v1/dokumen` POS dan memeriksa jawaban yang dibutuhkan putaran pengantar GB (`KlienHttpPos`):
 * 2xx + `nomor_berurutan` + `epoch_penerima`, idempoten per uuid, 409 untuk isi beda, 401/403/400.
 * Hanya `fetch`; cocok untuk POS tiruan maupun POS asli (ganti URL dan token lewat lingkungan).
 * Dokumen uji berjenis `harga_standar` bernomor ≥ 900000 (jauh dari nomor nyata; tidak mengganggu `nomor_berurutan`).
 */
import { randomUUID } from 'node:crypto';
import { VERSI_KONTRAK } from '@sti/kontrak-dokumen';
import type { HasilUji } from './uji-intake.ts';

export interface OpsiUjiPenerima {
  urlPos: string;
  /** Token arah GB→POS yang POS harapkan. */
  tokenKeluar: string;
  epoch?: number;
}

export async function ujiKontrakPenerima(o: OpsiUjiPenerima): Promise<HasilUji[]> {
  const hasil: HasilUji[] = [];
  const base = o.urlPos.replace(/\/+$/, '');
  const epoch = o.epoch ?? 1;
  let nomor = 900_000 + Math.floor(Math.random() * 90_000) * 10;

  const doc = (ubah: Record<string, unknown> = {}) => ({
    uuid: randomUUID(), jenis: 'harga_standar', nomor: ++nomor, pengirim: 'gb', epoch_pengirim: epoch, versi_kontrak: VERSI_KONTRAK,
    dibuat_pada: new Date().toISOString(), tanggal_bisnis: new Date().toISOString().slice(0, 10), membalik_uuid: null,
    isi: { bahan_id: 'BHN-001', versi: 1, berlaku_sejak: new Date().toISOString(), harga_rp: '10', alasan: 'uji kontrak' }, ...ubah,
  });
  type Dok = ReturnType<typeof doc>;

  const header = (d: Dok, ubah: Record<string, string> = {}): Record<string, string> => ({
    'Content-Type': 'application/json', Authorization: `Bearer ${o.tokenKeluar}`, 'Idempotency-Key': d.uuid, 'X-Pengirim': 'gb', 'X-Jenis-Dokumen': d.jenis,
    'X-Nomor-Dokumen': String(d.nomor), 'X-Versi-Kontrak': d.versi_kontrak, 'X-Waktu-Kirim': new Date().toISOString(), 'X-Epoch-Pengirim': String(d.epoch_pengirim), ...ubah,
  });
  async function panggil(metode: string, path: string, h: Record<string, string>, badan?: string): Promise<{ status: number; json: any }> {
    try {
      const r = await fetch(`${base}${path}`, { method: metode, headers: h, body: badan, signal: AbortSignal.timeout(20_000) });
      const t = await r.text();
      let json: any = null;
      try { json = JSON.parse(t); } catch { /* bukan JSON */ }
      return { status: r.status, json };
    } catch (e) {
      return { status: 0, json: { galat: { kode: `JARINGAN:${(e as Error).message}` } } };
    }
  }
  const kirim = (d: Dok, ubah: Record<string, string> = {}, teks?: string) => panggil('POST', '/intake/v1/dokumen', header(d, ubah), teks ?? JSON.stringify(d));
  const kode = (j: { status: number; json: any }) => (j.status === 200 ? String(j.json?.status) : `${j.status} ${j.json?.galat?.kode ?? ''}`.trim());
  const cek = (nama: string, harap: string, j: { status: number; json: any }, tambahan: (j: { json: any }) => string | null = () => null): void => {
    const salah = tambahan(j);
    hasil.push({ nama, harap, dapat: salah ? `${kode(j)} (${salah})` : kode(j), lulus: kode(j) === harap && !salah });
  };
  const bentuk = (j: { json: any }): string | null => {
    const b = j.json ?? {};
    const berurutan = b.nomor_berurutan;
    const ok = berurutan && typeof berurutan === 'object' && Object.values(berurutan).every((n) => Number.isSafeInteger(n)) && Number.isSafeInteger(b.epoch_penerima);
    return ok ? null : 'butuh nomor_berurutan{jenis:int} dan epoch_penerima:int';
  };

  const a = doc();
  cek('200 diterima + nomor_berurutan dan epoch_penerima', 'diterima', await kirim(a), bentuk);
  cek('ulang sama → 200 duplikat (idempoten per uuid)', 'duplikat', await kirim(a), bentuk);
  cek('uuid sama isi beda → 409', '409 KONFLIK_ISI', await kirim({ ...a, isi: { ...a.isi, harga_rp: '99' } }));
  {
    const b = doc();
    const jawab = await Promise.all(Array.from({ length: 10 }, () => kirim(b)));
    const baru = jawab.filter((j) => kode(j) === 'diterima').length;
    const dup = jawab.filter((j) => kode(j) === 'duplikat').length;
    hasil.push({ nama: '10 permintaan paralel uuid sama → satu diterima, sisanya duplikat', harap: '1 diterima + 9 duplikat', dapat: `${baru} diterima + ${dup} duplikat`, lulus: baru === 1 && dup === 9 });
  }
  const c = doc();
  cek('tanpa token → 401', '401 TOKEN', await panggil('POST', '/intake/v1/dokumen', (({ Authorization: _x, ...s }) => s)(header(c)), JSON.stringify(c)));
  cek('token asing → 401', '401 TOKEN', await kirim(c, { Authorization: 'Bearer token-asing' }));
  cek('X-Pengirim bukan gb → 403', '403 PENGIRIM', await kirim(doc(), { 'X-Pengirim': 'lain' }));
  cek('X-Nomor-Dokumen ≠ badan → 400', '400 BENTUK_RUSAK', await kirim(doc(), { 'X-Nomor-Dokumen': '1' }));
  cek('badan bukan JSON → 400', '400 BENTUK_RUSAK', await kirim(doc(), {}, '{rusak'));
  {
    const j = await panggil('GET', '/intake/v1/nomor-terakhir', { Authorization: `Bearer ${o.tokenKeluar}` });
    const salah = bentuk(j);
    hasil.push({ nama: 'GET nomor-terakhir → 200 {nomor_berurutan, epoch_penerima}', harap: '200', dapat: salah ? `${j.status} (${salah})` : String(j.status), lulus: j.status === 200 && !salah });
  }
  cek('GET nomor-terakhir tanpa token → 401', '401 TOKEN', await panggil('GET', '/intake/v1/nomor-terakhir', {}));
  return hasil;
}
