// @ts-check
/**
 * Turunan data murni untuk layar (tanpa DOM): diuji vitest di lingkungan node.
 */
import { bandingkan, uraiMasukan } from './angka.js';
import { bersihkanNilai } from './catatan.js';
import { statusKedaluwarsa } from './waktu.js';

export const RUJUKAN_KETIK_ULANG = { kiriman: 'keputusan_uuid', keputusan_permintaan: 'permintaan_uuid', terima_retur: 'retur_uuid' };
const POLA_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Bahan di bawah par: saldo GB-01 < par aktif.
 * @param {any[]} par baris `/induk/par`
 * @param {any[]} stok baris `/stok/stok?lokasi_id=<lokasi>`
 * @param {string} [lokasi]
 */
export function diBawahPar(par, stok, lokasi = 'GB-01') {
  const saldo = new Map(stok.map((s) => [s.bahan_id, String(s.jumlah)]));
  return par.filter((p) => p.aktif !== false && (p.lokasi_id ?? lokasi) === lokasi)
    .map((p) => ({ bahan_id: p.bahan_id, par: String(p.par), saldo: saldo.get(p.bahan_id) ?? '0' }))
    .filter((x) => bandingkan(x.saldo, x.par) < 0)
    .sort((a, b) => bandingkan(a.saldo, b.saldo));
}

/**
 * Badan ketik ulang (murni; diuji).
 * @param {{ jenis: string, nomor: string, uuid: string, rujukan: string, item: string }} f
 * @returns {{ ok: true, badan: Record<string, unknown> } | { ok: false, galat: Record<string, string> }}
 */
export function badanKetikUlang(f) {
  /** @type {Record<string, string>} */
  const g = {};
  const rujukan = /** @type {Record<string, string>} */ (RUJUKAN_KETIK_ULANG)[f.jenis];
  if (!rujukan) g.jenis = 'pilih jenis';
  const nomor = Number(f.nomor);
  if (!Number.isSafeInteger(nomor) || nomor <= 0) g.nomor = 'nomor bilangan bulat positif';
  if (!POLA_UUID.test(f.uuid.trim())) g.uuid = 'uuid asli dokumen wajib';
  if (!POLA_UUID.test(f.rujukan.trim())) g.rujukan = 'uuid rujukan wajib';
  /** @type {unknown} */
  let item = null;
  try {
    item = JSON.parse(f.item);
  } catch {
    g.item = 'butir harus JSON';
  }
  if (!g.item && (!Array.isArray(item) || !item.length || !item.every((x) => x && typeof x === 'object'))) g.item = 'butir harus larik objek';
  if (Object.keys(g).length) return { ok: false, galat: g };
  return { ok: true, badan: { jenis: f.jenis, nomor, isi: { uuid: f.uuid.trim().toLowerCase(), [rujukan ?? '']: f.rujukan.trim().toLowerCase(), item } } };
}

/**
 * Periode stok berjalan (26 bulan lalu s.d. 25 bulan ini, nama = bulan tanggal akhir).
 * @param {string} hari YYYY-MM-DD
 */
export function periodeBerjalan(hari) {
  const [t, b, d] = hari.split('-').map(Number);
  let tahun = t ?? 2000;
  let bulan = b ?? 1;
  if ((d ?? 1) > 25) {
    bulan += 1;
    if (bulan > 12) { bulan = 1; tahun += 1; }
  }
  return `${tahun}-${String(bulan).padStart(2, '0')}`;
}

/**
 * Kode salin-tempel dokumen tertolak.
 * @param {'penerimaan' | 'waste'} jenis @param {Record<string, unknown>} isi @param {string} pembuat
 */
export const kodeOverride = (jenis, isi, pembuat) => JSON.stringify({ jenis, pembuat, isi: bersihkanNilai(isi) });

/**
 * Urai kode override; null bila tidak sah.
 * @param {string} teks
 * @returns {{ jenis: 'penerimaan' | 'waste', pembuat: string, isi: Record<string, unknown> } | null}
 */
export function uraiKodeOverride(teks) {
  try {
    const v = JSON.parse(teks);
    if (!v || (v.jenis !== 'penerimaan' && v.jenis !== 'waste') || !v.isi || typeof v.isi !== 'object' || typeof v.isi.uuid !== 'string') return null;
    return { jenis: v.jenis, pembuat: String(v.pembuat ?? ''), isi: v.isi };
  } catch {
    return null;
  }
}

/**
 * Urutan lot mode waste (4.2): lot kedaluwarsa dulu (paling lama lewat), lalu mode kirim
 * (kedaluwarsa terdekat, tanpa kedaluwarsa terakhir).
 * @param {any[]} lot
 * @param {string} hari
 */
export function urutWaste(lot, hari) {
  const lewat = (/** @type {any} */ l) => statusKedaluwarsa(l.kedaluwarsa, hari) === 'lewat';
  return [...lot].sort((a, b) => {
    if (lewat(a) !== lewat(b)) return lewat(a) ? -1 : 1;
    const ka = a.kedaluwarsa ?? '9999-12-31';
    const kb = b.kedaluwarsa ?? '9999-12-31';
    return ka < kb ? -1 : ka > kb ? 1 : String(a.lot_id).localeCompare(String(b.lot_id));
  });
}

/**
 * Isi override penerimaan dengan total faktur per butir yang diketik ulang dari faktur kertas
 * (harga tidak pernah disimpan di perangkat). Hasil harus sama persis dengan isi yang ditolak
 * agar cocok dengan hash audit server.
 * @param {Record<string, any>} isi isi tanpa kolom nilai
 * @param {string[]} harga masukan per butir (format Indonesia, rupiah bulat)
 * @returns {{ ok: true, isi: Record<string, any> } | { ok: false, galat: Record<string, string> }}
 */
export function lengkapiHargaFaktur(isi, harga) {
  /** @type {Record<string, string>} */
  const galat = {};
  const item = (Array.isArray(isi.item) ? isi.item : []).map((/** @type {any} */ it, /** @type {number} */ i) => {
    const r = uraiMasukan(harga[i] ?? '', { maksDesimal: 0 });
    if (!r.ok) galat[`harga.${i}`] = r.pesan;
    return { ...it, harga_faktur_rp: r.ok ? r.nilai : '0' };
  });
  return Object.keys(galat).length ? { ok: false, galat } : { ok: true, isi: { ...isi, item } };
}
