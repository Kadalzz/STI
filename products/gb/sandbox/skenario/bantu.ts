/** Pemeriksaan bersama skenario: hash emas, M1, digest dokumen, status kiriman. */
import { createHash } from 'node:crypto';
import { hashIsi, kanonik } from '@sti/kontrak-dokumen';
import { gb, pos, sql, type Lingkungan } from './lingkungan.ts';

/** Hash emas buku mutasi (GB-RINCI 9.3): kolom bisnis urut kunci alami, lot diganti kode lot. */
export async function hashEmas(e: Lingkungan): Promise<string> {
  const r = await sql<{ h: string | null }>(e,
    `SELECT md5(string_agg(concat_ws('|', m.jenis_dokumen, d.pengirim, d.nomor, m.baris_dokumen, m.jenis_mutasi, m.lokasi_id, l.kode_lot, m.jumlah, m.tanggal_bisnis, m.periode_stok, m.tanda::text),
              E'\\n' ORDER BY m.jenis_dokumen, d.pengirim, d.nomor, m.baris_dokumen, m.jenis_mutasi, m.lokasi_id, l.kode_lot)) AS h
     FROM gb.buku_mutasi m JOIN gb.dokumen d ON d.uuid = m.dokumen_uuid JOIN gb.lot l ON l.lot_id = m.lot_id`);
  return r[0]?.h ?? 'kosong';
}

/** M1: saldo_lot = Σ buku_mutasi per (lokasi, lot); kembalikan baris yang melanggar. */
export async function pelanggaranM1(e: Lingkungan): Promise<unknown[]> {
  return sql(e,
    `SELECT coalesce(s.lokasi_id, m.lokasi_id) l, coalesce(s.lot_id, m.lot_id)::text lot FROM gb.saldo_lot s
     FULL JOIN (SELECT lokasi_id, lot_id, sum(jumlah) j FROM gb.buku_mutasi GROUP BY 1, 2) m ON m.lokasi_id = s.lokasi_id AND m.lot_id = s.lot_id
     WHERE coalesce(s.jumlah, 0) <> coalesce(m.j, 0)`);
}

/** Saldo per (lokasi, kode lot), urut: dibandingkan antar pengulangan. */
export async function saldoPerKodeLot(e: Lingkungan): Promise<string[]> {
  const r = await sql<{ b: string }>(e,
    `SELECT concat_ws('|', s.lokasi_id, l.kode_lot, s.jumlah) AS b FROM gb.saldo_lot s JOIN gb.lot l ON l.lot_id = s.lot_id WHERE s.jumlah <> 0 ORDER BY s.lokasi_id, l.kode_lot`);
  return r.map((x) => x.b);
}

/** Digest (jenis, nomor, uuid, hash_isi) dokumen GB milik pengirim `pos`: dibandingkan dengan sisi POS tiruan. */
export async function digestGb(e: Lingkungan, uuids: string[]): Promise<{ digest: string; stabil: string; n: number }> {
  const r = await sql<{ jenis: string; nomor: number; dokumen_uuid: string; hash_isi: string; isi: unknown }>(e,
    "SELECT jenis, nomor::int, dokumen_uuid::text, hash_isi, payload -> 'isi' AS isi FROM gb.kotak_masuk WHERE dokumen_uuid = ANY($1) ORDER BY jenis, nomor, dokumen_uuid", [uuids]);
  return {
    digest: createHash('sha256').update(r.map((x) => `${x.jenis}|${x.nomor}|${x.dokumen_uuid}|${x.hash_isi}`).join('\n')).digest('hex'),
    // tanpa `dibuat_pada` (ikut hash_isi, bergantung jam nyata): sama setiap pengulangan setelah reset
    stabil: createHash('sha256').update(r.map((x) => `${x.jenis}|${x.nomor}|${x.dokumen_uuid}|${kanonik(x.isi)}`).join('\n')).digest('hex'),
    n: r.length,
  };
}

export async function digestPos(e: Lingkungan, uuids: string[]): Promise<{ digest: string; stabil: string; n: number }> {
  const baris = ((await pos(e, 'GET', '/keluar')).json.baris as Array<{ uuid: string; jenis: string; nomor: number }>).filter((b) => uuids.includes(b.uuid));
  // hash isi dihitung ulang dari badan lengkap (kendali hanya memberi ringkasan): ambil lewat /kendali/keluar-penuh
  const penuh = (await pos(e, 'GET', '/keluar-penuh')).json.baris as Array<{ dok: { uuid: string; jenis: string; nomor: number } & Record<string, unknown> }>;
  const peta = new Map(penuh.map((b) => [b.dok.uuid, b.dok]));
  const baris2 = baris.map((b) => peta.get(b.uuid)!).filter(Boolean).sort((a, b) => (a.jenis === b.jenis ? a.nomor - b.nomor || (a.uuid < b.uuid ? -1 : 1) : a.jenis < b.jenis ? -1 : 1));
  return {
    digest: createHash('sha256').update(baris2.map((d) => `${d.jenis}|${d.nomor}|${d.uuid}|${hashIsi(d as Parameters<typeof hashIsi>[0])}`).join('\n')).digest('hex'),
    stabil: createHash('sha256').update(baris2.map((d) => `${d.jenis}|${d.nomor}|${d.uuid}|${kanonik(d.isi)}`).join('\n')).digest('hex'),
    n: baris2.length,
  };
}

export async function statusKiriman(e: Lingkungan, cookie: string, kirimanUuid: string): Promise<string | null> {
  const r = await gb(e, cookie, 'GET', '/kiriman?batas=1000');
  const k = (r.json.baris as Array<{ uuid: string; status: string }>).find((x) => x.uuid === kirimanUuid);
  return k?.status ?? null;
}

/** Sisa `dalam_perjalanan` kiriman (M8: 0 untuk kiriman Diterima/Terverifikasi). */
export async function sisaDp(e: Lingkungan, kirimanUuid: string): Promise<number> {
  const r = await sql<{ s: string }>(e, 'SELECT coalesce(sum(sisa), 0)::text AS s FROM gb.sisa_dp WHERE kiriman_uuid = $1', [kirimanUuid]);
  return Number(r[0]!.s);
}

/** Nomor terakhir yang GB catat untuk pengirim `pos` per jenis (nomor tertinggi). */
export async function nomorTertinggiGb(e: Lingkungan, pengirim = 'pos'): Promise<Record<string, number>> {
  const r = await sql<{ jenis: string; t: number }>(e, 'SELECT jenis, nomor_tertinggi::int AS t FROM gb.nomor_diterima WHERE pengirim = $1', [pengirim]);
  return Object.fromEntries(r.map((x) => [x.jenis, x.t]));
}

/** uuid deterministik (bentuk v4) dari label: skenario berbenih menghasilkan uuid yang sama setelah reset. */
export function uuidDet(...bagian: Array<string | number>): string {
  const h = createHash('sha256').update(`sandbox-skenario:${bagian.join(':')}`).digest('hex');
  const v = ((parseInt(h.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${v}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
