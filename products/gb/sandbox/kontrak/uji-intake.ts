/**
 * Uji kontrak intake dari sisi POS (GB-RINCI 5.a): mengirim dokumen contoh ke `POST /intake/v1/dokumen` GB dan
 * memeriksa kode dan bentuk jawaban. Hanya memakai `fetch`, jadi sama untuk POS tiruan maupun POS asli
 * (POS asli: jalankan lewat `pnpm sandbox:kontrak intake` dengan token POS→GB sungguhan).
 * Dokumen uji masuk ke basis data GB yang dituju (jenis `outlet`, `permintaan`, `usulan_data`, `retur`, `terima_kiriman`),
 * memakai nomor berikutnya per jenis agar nomor pengirim tetap tanpa bolong.
 */
import { randomUUID } from 'node:crypto';
import { VERSI_KONTRAK } from '@sti/kontrak-dokumen';

export interface OpsiUjiIntake {
  urlGb: string;
  /** Token arah POS→GB. */
  token: string;
  /** Nama pengirim (= mitra token), mis. `pos`. */
  pengirim: string;
  epoch?: number;
  /** Awalan id agar pengulangan tidak bentrok pada `outlet`. */
  awalan?: string;
}

export interface HasilUji {
  nama: string;
  harap: string;
  dapat: string;
  lulus: boolean;
}

interface Dok {
  uuid: string;
  jenis: string;
  nomor: number;
  pengirim: string;
  epoch_pengirim: number;
  versi_kontrak: string;
  dibuat_pada: string;
  tanggal_bisnis: string;
  membalik_uuid: string | null;
  isi: Record<string, unknown>;
}

interface Jawab {
  status: number;
  json: any;
}

export async function ujiKontrakIntake(o: OpsiUjiIntake): Promise<HasilUji[]> {
  const hasil: HasilUji[] = [];
  const epoch = o.epoch ?? 1;
  const awalan = o.awalan ?? `K${Date.now().toString(36)}`;
  const base = o.urlGb.replace(/\/+$/, '');

  const header = (d: Dok, ubah: Record<string, string> = {}, buang: string[] = []): Record<string, string> => {
    const h: Record<string, string> = {
      'Content-Type': 'application/json', Authorization: `Bearer ${o.token}`, 'Idempotency-Key': d.uuid, 'X-Pengirim': d.pengirim, 'X-Jenis-Dokumen': d.jenis,
      'X-Nomor-Dokumen': String(d.nomor), 'X-Versi-Kontrak': d.versi_kontrak, 'X-Waktu-Kirim': new Date().toISOString(), 'X-Epoch-Pengirim': String(d.epoch_pengirim), ...ubah,
    };
    for (const n of buang) delete h[n];
    return h;
  };

  async function panggil(metode: string, path: string, h: Record<string, string>, badan?: string): Promise<Jawab> {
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
  const kirim = (d: Dok, ubah: Record<string, string> = {}, buang: string[] = [], teks?: string, token?: string): Promise<Jawab> =>
    panggil('POST', '/intake/v1/dokumen', token === undefined ? header(d, ubah, buang) : { ...header(d, ubah, buang), Authorization: token }, teks ?? JSON.stringify(d));

  const kode = (j: Jawab): string => (j.status === 200 ? String(j.json?.status) : `${j.status} ${j.json?.galat?.kode ?? ''}`.trim());
  const cek = (nama: string, harap: string, j: Jawab, tambahan: (j: Jawab) => string | null = () => null): void => {
    const dapat = kode(j);
    const salah = tambahan(j);
    hasil.push({ nama, harap, dapat: salah ? `${dapat} (${salah})` : dapat, lulus: dapat === harap && !salah });
  };

  const terakhir = async (): Promise<Record<string, number>> => {
    const r = await panggil('GET', '/intake/v1/nomor-terakhir', { Authorization: `Bearer ${o.token}` });
    return (r.json?.nomor_terakhir ?? {}) as Record<string, number>;
  };
  const nomorBerikut = async (jenis: string): Promise<number> => ((await terakhir())[jenis] ?? 0) + 1;

  const bangun = async (jenis: string, isi: Record<string, unknown>, ubah: Partial<Dok> = {}): Promise<Dok> => ({
    uuid: randomUUID(), jenis, nomor: ubah.nomor ?? (await nomorBerikut(jenis)), pengirim: o.pengirim, epoch_pengirim: epoch, versi_kontrak: VERSI_KONTRAK,
    dibuat_pada: new Date().toISOString(), tanggal_bisnis: new Date().toISOString().slice(0, 10), membalik_uuid: null, isi, ...ubah,
  });
  const outlet = (n: string) => ({ outlet_id: `OUT-${awalan}-${n}`, versi: 1, nama: `Outlet uji ${n}`, badan_usaha: 'BU-1', alamat_kirim: 'Jl. Uji', aktif: true });
  const bentukSukses = (j: Jawab): string | null => {
    const b = j.json ?? {};
    const ok = ['diterima', 'duplikat'].includes(b.status) && typeof b.uuid === 'string' && Array.isArray(b.tanda) && b.nomor_terakhir && typeof b.nomor_terakhir === 'object'
      && b.nomor_berurutan && typeof b.nomor_berurutan === 'object' && Number.isInteger(b.epoch_penerima);
    return ok ? null : 'bentuk jawaban 200 tidak sesuai 5.a';
  };

  // ---- sukses, duplikat, konflik ----
  const a = await bangun('outlet', outlet('a'));
  cek('200 diterima + bentuk jawaban', 'diterima', await kirim(a), bentukSukses);
  cek('ulang sama → 200 duplikat', 'duplikat', await kirim(a), bentukSukses);
  cek('uuid sama isi beda → 409 KONFLIK_ISI', '409 KONFLIK_ISI', await kirim({ ...a, isi: { ...a.isi, nama: 'Nama lain' } }));

  // ---- 401 ----
  cek('tanpa Authorization → 401 TOKEN', '401 TOKEN', await panggil('POST', '/intake/v1/dokumen', (({ Authorization: _x, ...s }) => s)(header(a)), JSON.stringify(a)));
  cek('token asing → 401 TOKEN', '401 TOKEN', await kirim(a, {}, [], undefined, 'Bearer token-asing'));
  cek('skema Basic → 401 TOKEN', '401 TOKEN', await kirim(a, {}, [], undefined, 'Basic abc'));
  cek('GET nomor-terakhir tanpa token → 401', '401 TOKEN', await panggil('GET', '/intake/v1/nomor-terakhir', {}));

  // ---- 403 ----
  const b1 = await bangun('outlet', outlet('b1'));
  cek('X-Pengirim berbeda dari token → 403 PENGIRIM', '403 PENGIRIM', await kirim(b1, { 'X-Pengirim': 'lain' }));
  const b2 = await bangun('outlet', outlet('b2'), { pengirim: 'lain' });
  cek('badan.pengirim ≠ token (header = token) → 400 BENTUK_RUSAK (header ≠ badan)', '400 BENTUK_RUSAK', await kirim(b2, { 'X-Pengirim': o.pengirim }));

  // ---- 400 ----
  const c1 = await bangun('outlet', outlet('c1'));
  cek('X-Nomor-Dokumen ≠ badan → 400 BENTUK_RUSAK', '400 BENTUK_RUSAK', await kirim(c1, { 'X-Nomor-Dokumen': String(c1.nomor + 99) }));
  cek('Idempotency-Key ≠ badan.uuid → 400', '400 BENTUK_RUSAK', await kirim(c1, { 'Idempotency-Key': randomUUID() }));
  cek('X-Epoch-Pengirim ≠ badan → 400', '400 BENTUK_RUSAK', await kirim(c1, { 'X-Epoch-Pengirim': String(epoch + 5) }));
  cek('header wajib hilang (X-Epoch-Pengirim) → 400', '400 BENTUK_RUSAK', await kirim(c1, {}, ['X-Epoch-Pengirim']));
  cek('badan bukan JSON → 400', '400 BENTUK_RUSAK', await kirim(c1, {}, [], '{rusak'));
  cek('badan bukan objek → 400', '400 BENTUK_RUSAK', await kirim(c1, {}, [], '[]'));
  cek('X-Waktu-Kirim bukan RFC 3339 → 400', '400 BENTUK_RUSAK', await kirim(c1, { 'X-Waktu-Kirim': 'kemarin' }));
  cek('X-Nomor-Awal-Epoch bukan JSON → 400', '400 BENTUK_RUSAK', await kirim(c1, { 'X-Nomor-Awal-Epoch': 'bukan json' }));

  // ---- 413 ----
  const besar = await bangun('outlet', { ...outlet('besar'), nama: 'x'.repeat(1024 * 1024 + 1024) });
  {
    const j = await kirim(besar);
    // GB menolak sebelum membaca sisa badan: klien boleh melihat 413 atau koneksi diputus lebih dulu
    const ok = j.status === 413 || (j.status === 0 && /JARINGAN/.test(String(j.json?.galat?.kode)));
    hasil.push({ nama: 'badan > 1 MiB → 413 TERLALU_BESAR (atau koneksi diputus)', harap: '413 TERLALU_BESAR', dapat: kode(j), lulus: ok });
  }

  // ---- 422 ----
  const d1 = await bangun('kiriman', outlet('d1'));
  cek('jenis bukan intake → 422 JENIS_TIDAK_DIKENAL', '422 JENIS_TIDAK_DIKENAL', await kirim(d1));
  const d2 = await bangun('outlet', outlet('d2'), { versi_kontrak: `${Number(VERSI_KONTRAK.split('.')[0]) + 1}.0.0` });
  cek('versi mayor beda → 422 VERSI_MAYOR', '422 VERSI_MAYOR', await kirim(d2));

  // ---- tidak pernah ditolak karena aturan bisnis ----
  const e1 = await bangun('permintaan', { outlet_id: `OUT-${awalan}-gaib`, item: [{ bahan_id: 'BHN-TAK-ADA', bahan_versi: 1, jumlah: '5', satuan_id: 'g' }] }, { tanggal_bisnis: '2020-01-01' });
  cek('tanggal lampau + outlet dan bahan tak dikenal → 200 (bertanda)', 'diterima', await kirim(e1),
    (j) => (['outlet_tak_dikenal', 'bahan_tak_dikenal'].every((t) => j.json?.tanda?.includes(t)) ? null : `tanda ${JSON.stringify(j.json?.tanda)}`));
  const e2 = await bangun('usulan_data', { outlet_id: 'OUT-P', tipe: 'bahan', usulan: { nama: 'Bahan baru' }, alasan: 'uji', field_masa_depan: { x: 1 } });
  cek('field tambahan di isi → 200', 'diterima', await kirim(e2));
  const mayor = VERSI_KONTRAK.split('.')[0];
  const e3 = await bangun('usulan_data', { outlet_id: 'OUT-P', tipe: 'vendor', usulan: { nama: 'Vendor baru' }, alasan: 'uji' }, { versi_kontrak: `${mayor}.9.0` });
  cek('versi minor lebih baru → 200 bertanda versi_baru', 'diterima', await kirim(e3), (j) => (j.json?.tanda?.includes('versi_baru') ? null : `tanda ${JSON.stringify(j.json?.tanda)}`));
  const e4 = await bangun('terima_kiriman', { kiriman_uuid: randomUUID(), outlet_id: 'OUT-P', diterima_pada: new Date().toISOString(), item: [{ bahan_id: 'BHN-001', bahan_versi: 1, jumlah_diterima: '1', satuan_id: 'g' }] });
  cek('terima_kiriman dengan asal belum ada → 200 (menunggu asal)', 'diterima', await kirim(e4));
  const e5 = await bangun('usulan_data', { outlet_id: 'OUT-P', tipe: 'bahan', usulan: { nama: 'Ganda' }, alasan: 'uji' }, { nomor: e3.nomor });
  cek('nomor dipakai ulang uuid lain → 200 bertanda nomor_ganda', 'diterima', await kirim(e5), (j) => (j.json?.tanda?.includes('nomor_ganda') ? null : `tanda ${JSON.stringify(j.json?.tanda)}`));

  // ---- nomor-terakhir, path, metode ----
  {
    const j = await panggil('GET', '/intake/v1/nomor-terakhir', { Authorization: `Bearer ${o.token}` });
    const ok = j.status === 200 && j.json?.nomor_terakhir && j.json?.nomor_berurutan && Number.isInteger(j.json?.epoch_penerima);
    hasil.push({ nama: 'GET nomor-terakhir: bentuk {nomor_terakhir, nomor_berurutan, epoch_penerima}', harap: '200', dapat: String(j.status), lulus: !!ok });
  }
  cek('path asing → 404', '404 TIDAK_ADA', await panggil('GET', '/intake/v1/tidak-ada', { Authorization: `Bearer ${o.token}` }));
  cek('GET pada /intake/v1/dokumen → 405', '405 METODE', await panggil('GET', '/intake/v1/dokumen', { Authorization: `Bearer ${o.token}` }));
  return hasil;
}
