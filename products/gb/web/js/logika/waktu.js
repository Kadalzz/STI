// @ts-check
/**
 * Waktu untuk tampilan: semua tanggal dan jam ditampilkan dalam WIB (Asia/Jakarta,
 * UTC+7 tanpa musim panas). Tanggal bisnis ('YYYY-MM-DD') adalah kalender WIB.
 */

const WIB_MS = 7 * 3600 * 1000;
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

/** @param {number} n */
const dua = (n) => String(n).padStart(2, '0');

/**
 * @param {Date | string | number} w
 * @returns {Date | null}
 */
function keDate(w) {
  const d = w instanceof Date ? w : new Date(w);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Tanggal bisnis WIB dari waktu absolut.
 * @param {Date | string | number} w
 */
export function tanggalWib(w) {
  const d = keDate(w);
  if (!d) return '';
  const x = new Date(d.getTime() + WIB_MS);
  return `${x.getUTCFullYear()}-${dua(x.getUTCMonth() + 1)}-${dua(x.getUTCDate())}`;
}

/**
 * '2031-03-25' → '25 Mar 2031'; masukan waktu penuh dibaca dalam WIB.
 * @param {string | null | undefined} t
 */
export function formatTanggal(t) {
  if (!t) return '–';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const iso = m ? t : tanggalWib(t);
  const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!p) return String(t);
  return `${Number(p[3])} ${BULAN[Number(p[2]) - 1]} ${p[1]}`;
}

/**
 * Waktu absolut → '25 Mar 2031 10.00 WIB'.
 * @param {string | Date | null | undefined} w
 */
export function formatWaktu(w) {
  if (!w) return '–';
  const d = keDate(w);
  if (!d) return String(w);
  const x = new Date(d.getTime() + WIB_MS);
  return `${x.getUTCDate()} ${BULAN[x.getUTCMonth()]} ${x.getUTCFullYear()} ${dua(x.getUTCHours())}.${dua(x.getUTCMinutes())} WIB`;
}

/**
 * Selisih detik `kini - w` (≥ 0 bila w di masa lalu).
 * @param {string | Date} w
 * @param {Date | number} kini
 */
export function umurDetik(w, kini) {
  const d = keDate(w);
  if (!d) return 0;
  const k = kini instanceof Date ? kini.getTime() : kini;
  return Math.floor((k - d.getTime()) / 1000);
}

/**
 * Durasi singkat: 45 dtk, 12 mnt, 3 j 5 mnt, 2 h 4 j.
 * @param {number} detik
 */
export function formatDurasi(detik) {
  const s = Math.max(0, Math.floor(detik));
  if (s < 60) return `${s} dtk`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} mnt`;
  const j = Math.floor(m / 60);
  if (j < 24) return m % 60 ? `${j} j ${m % 60} mnt` : `${j} j`;
  const h = Math.floor(j / 24);
  return j % 24 ? `${h} h ${j % 24} j` : `${h} h`;
}

/** Batas antrean kotak keluar (GB-RINCI 5.b, 6, 7): > 15 menit = merah. */
export const BATAS_ANTRE_DETIK = 15 * 60;

/**
 * Tingkat warna antrean.
 * @param {number | null | undefined} umur detik antre tertua; null = kosong
 * @returns {'kosong' | 'hijau' | 'merah'}
 */
export function tingkatAntre(umur) {
  if (umur === null || umur === undefined) return 'kosong';
  return umur > BATAS_ANTRE_DETIK ? 'merah' : 'hijau';
}

/**
 * Jumlah hari dari tanggal bisnis a ke b (b - a).
 * @param {string} a YYYY-MM-DD
 * @param {string} b YYYY-MM-DD
 */
export function selisihHari(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

/**
 * Status kedaluwarsa lot relatif hari ini (WIB).
 * @param {string | null | undefined} kedaluwarsa
 * @param {string} hari YYYY-MM-DD
 * @param {number} [dekatHari] ambang "mendekati" [contoh]
 * @returns {'tanpa' | 'lewat' | 'dekat' | 'aman'}
 */
export function statusKedaluwarsa(kedaluwarsa, hari, dekatHari = 7) {
  if (!kedaluwarsa) return 'tanpa';
  const sisa = selisihHari(hari, kedaluwarsa);
  if (sisa <= 0) return 'lewat';
  return sisa <= dekatHari ? 'dekat' : 'aman';
}
