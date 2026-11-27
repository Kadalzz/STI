// @ts-check
/**
 * Pemetaan kode galat API web GB (GB-RINCI 5.d) ke pesan Indonesia yang bisa
 * ditindaklanjuti di layar gudang. Modul murni.
 */
import { formatAngka } from './angka.js';
import { formatTanggal } from './waktu.js';

/**
 * @typedef {{ status: number, kode: string, pesan: string, detail?: Record<string, unknown> | null }} GalatData
 * @typedef {'muat_ulang' | 'override' | 'masuk' | 'ulangi' | null} Tindakan
 * @typedef {{ judul: string, pesan: string, rincian: string[], tindakan: Tindakan, peringatan: boolean }} PesanGalat
 * @typedef {{ namaLot?: (lotId: string) => string | null | undefined, namaBahan?: (bahanId: string) => string | null | undefined, satuan?: string }} KonteksGalat
 */

/** Pesan dasar per kode; `null` = pakai pesan server apa adanya. */
export const PESAN_KODE = /** @type {const} */ ({
  BENTUK_RUSAK: { judul: 'Isian belum benar', pesan: 'Periksa kembali isian yang ditandai.' },
  ALASAN_WAJIB: { judul: 'Alasan wajib diisi', pesan: 'Tulis alasan singkat lalu simpan lagi.' },
  SESI: { judul: 'Sesi berakhir', pesan: 'Masuk lagi untuk melanjutkan. Isian di layar tidak hilang.' },
  IZIN: { judul: 'Tidak berhak', pesan: 'Peran atau lokasi Anda tidak mengizinkan aksi ini. Ini bukan sesi habis; masuk ulang tidak mengubahnya.' },
  PEMBUAT_SAMA: { judul: 'Perlu orang lain', pesan: 'Dokumen ini Anda buat sendiri; persetujuan atau pembalikan harus oleh pengguna lain.' },
  TIDAK_ADA: { judul: 'Tidak ditemukan', pesan: 'Data yang dirujuk tidak ada. Muat ulang daftar.' },
  KONFLIK_ISI: { judul: 'Isi berbeda dari simpanan sebelumnya', pesan: 'Dokumen dengan nomor pengenal ini sudah tersimpan dengan isi lain. Muat ulang layar lalu isi ulang.' },
  STATUS_TIDAK_SAH: { judul: 'Status sudah berubah', pesan: 'Dokumen sudah diproses orang lain atau statusnya tidak mengizinkan aksi ini. Muat ulang.' },
  SUDAH_DIBALIK: { judul: 'Sudah dibalik', pesan: 'Dokumen ini sudah punya pembalik.' },
  STOK_KURANG: { judul: 'Stok tidak cukup', pesan: 'Saldo tidak mencukupi jumlah yang diminta.' },
  TANGGAL_TERKUNCI: { judul: 'Tanggal terkunci', pesan: 'Tanggal ini sebelum opname terakhir yang disetujui. Ajukan override kunci ke atasan (KG untuk dokumen SG, Owner untuk dokumen KG).' },
  TANGGAL_TIDAK_SAH: { judul: 'Tanggal tidak sah', pesan: 'Tanggal harus hari ini, atau tidak boleh di masa depan.' },
  LOT_KEDALUWARSA: { judul: 'Lot kedaluwarsa', pesan: 'Lot yang lewat kedaluwarsa hanya bisa keluar lewat waste.' },
  INDUK_NONAKTIF: { judul: 'Data induk nonaktif', pesan: 'Bahan, vendor, atau outlet sudah nonaktif.' },
  KONVERSI_TIDAK_ADA: { judul: 'Konversi satuan tidak ada', pesan: 'Satuan ini belum punya faktor konversi untuk bahan tersebut. Minta admin melengkapi data induk.' },
  HARGA_TIDAK_ADA: { judul: 'Harga standar belum ada', pesan: 'Bahan ini belum punya harga standar yang berlaku.' },
  MELEBIHI_SISA: { judul: 'Melebihi sisa', pesan: 'Jumlah di atas sisa keputusan atau sisa PO.' },
  FOTO_TERTUNDA: { judul: 'Tersimpan, foto menunggu unggah', pesan: 'Dokumen tersimpan. Foto akan diunggah ulang otomatis oleh server.' },
  COBA_LAGI: { judul: 'Server sibuk', pesan: 'Terjadi tabrakan transaksi. Simpan lagi; isian dan nomor pengenal tetap sama.' },
  PEMULIHAN: { judul: 'Pemulihan berjalan', pesan: 'Server sedang dipulihkan. Coba beberapa menit lagi.' },
  BELUM_ADA: { judul: 'Fitur belum tersedia di server', pesan: 'Layar ini siap, tetapi server belum menyediakan fungsinya.' },
  JARINGAN: { judul: 'Tidak tersambung', pesan: 'Jaringan putus atau server tidak menjawab. Simpan lagi: dokumen tidak akan tercatat ganda.' },
  TERLALU_SERING: { judul: 'Terlalu sering mencoba', pesan: 'Terlalu banyak percobaan masuk. Tunggu beberapa menit lalu coba lagi.' },
  TERLALU_BESAR: { judul: 'Berkas terlalu besar', pesan: 'Perkecil foto atau berkas lalu ulangi.' },
  METODE: { judul: 'Aksi tidak dikenal server', pesan: 'Versi layar dan server mungkin berbeda. Muat ulang halaman.' },
  GALAT_INTERNAL: { judul: 'Galat server', pesan: 'Terjadi galat tak terduga. Ulangi; bila berulang, hubungi admin.' },
});

/** Kode yang membuat layar menawarkan muat ulang data. */
const MUAT_ULANG = new Set(['KONFLIK_ISI', 'STATUS_TIDAK_SAH', 'SUDAH_DIBALIK', 'TIDAK_ADA', 'METODE']);
const ULANGI = new Set(['COBA_LAGI', 'JARINGAN', 'GALAT_INTERNAL', 'PEMULIHAN']);

/**
 * @param {unknown} v
 * @returns {Record<string, unknown>[]}
 */
const larik = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

/**
 * @param {unknown} v
 * @returns {string}
 */
const s = (v) => (v === null || v === undefined ? '' : String(v));

/**
 * Rincian per lot untuk STOK_KURANG. Bentuk detail dari layanan:
 * `{ lot: [{ lot_id, tersedia, diminta, lokasi_id }] }` (pemeriksa saldo),
 * `{ bahan_id, tersedia, lot: [{ lot_id, saldo, kedaluwarsa }] }` (FEFO),
 * `{ bahan_id, tersedia }` (keputusan), `{ kurang: [...] }` (kiriman).
 * @param {Record<string, unknown>} d
 * @param {KonteksGalat} kx
 */
function rincianStok(d, kx) {
  /** @type {string[]} */
  const r = [];
  const satuan = kx.satuan ? ` ${kx.satuan}` : '';
  const namaLot = (/** @type {unknown} */ id) => kx.namaLot?.(s(id)) || `lot ${s(id).slice(0, 8)}`;
  const namaBahan = (/** @type {unknown} */ id) => kx.namaBahan?.(s(id)) || s(id);
  if (d.bahan_id !== undefined && d.tersedia !== undefined) {
    r.push(`${namaBahan(d.bahan_id)}: tersedia ${formatAngka(s(d.tersedia))}${satuan}`);
  }
  for (const l of larik(d.lot)) {
    const bagian = [namaLot(l.lot_id)];
    if (l.lokasi_id) bagian.push(`di ${s(l.lokasi_id)}`);
    const ada = l.tersedia ?? l.saldo;
    if (ada !== undefined) bagian.push(`tersedia ${formatAngka(s(ada))}${satuan}`);
    if (l.diminta !== undefined) bagian.push(`diminta ${formatAngka(s(l.diminta))}${satuan}`);
    if (l.kedaluwarsa) bagian.push(`kedaluwarsa ${formatTanggal(s(l.kedaluwarsa))}`);
    r.push(bagian.join(', '));
  }
  for (const k of larik(d.kurang)) {
    const bahan = k.bahan_id ? namaBahan(k.bahan_id) : 'butir';
    const jumlah = k.kurang ?? k.jumlah;
    r.push(`${bahan}: kurang ${formatAngka(s(jumlah))}${satuan}`);
  }
  return r;
}

/**
 * Galat API → pesan layar.
 * @param {GalatData} g
 * @param {KonteksGalat} [kx]
 * @returns {PesanGalat}
 */
export function pesanGalat(g, kx = {}) {
  const dasar = /** @type {Record<string, { judul: string, pesan: string }>} */ (PESAN_KODE)[g.kode];
  const judul = dasar?.judul ?? (g.status >= 500 ? 'Galat server' : 'Permintaan ditolak');
  const pesan = dasar?.pesan ?? g.pesan ?? g.kode;
  /** @type {string[]} */
  let rincian = [];
  const d = g.detail && typeof g.detail === 'object' ? g.detail : {};
  if (g.kode === 'STOK_KURANG') rincian = rincianStok(d, kx);
  else if (g.kode === 'IZIN' || g.kode === 'PEMBUAT_SAMA') {
    // 403 bukan sesi habis: tampilkan alasan server (mis. di luar lokasi pengguna).
    if (g.pesan && g.pesan !== g.kode) rincian.push(`Server: ${g.pesan}`);
  } else if (g.kode === 'BENTUK_RUSAK' || g.kode === 'ALASAN_WAJIB' || g.kode === 'INDUK_NONAKTIF' || g.kode === 'KONVERSI_TIDAK_ADA'
    || g.kode === 'MELEBIHI_SISA' || g.kode === 'HARGA_TIDAK_ADA' || g.kode === 'LOT_KEDALUWARSA' || g.kode === 'TANGGAL_TIDAK_SAH') {
    if (g.pesan && g.pesan !== g.kode) rincian.push(`Server: ${g.pesan}`);
    const lot = larik(d.lot).map((l) => kx.namaLot?.(s(l.lot_id ?? l)) || s(l.lot_id ?? l));
    if (Array.isArray(d.lot) && !lot.length) for (const x of d.lot) lot.push(kx.namaLot?.(s(x)) || s(x).slice(0, 8));
    if (lot.length) rincian.push(`Lot: ${lot.join(', ')}`);
  } else if (!dasar && g.pesan) {
    rincian.push(g.pesan);
  }
  /** @type {Tindakan} */
  let tindakan = null;
  if (g.kode === 'SESI') tindakan = 'masuk';
  else if (g.kode === 'TANGGAL_TERKUNCI') tindakan = 'override';
  else if (MUAT_ULANG.has(g.kode)) tindakan = 'muat_ulang';
  else if (ULANGI.has(g.kode)) tindakan = 'ulangi';
  return { judul, pesan, rincian, tindakan, peringatan: g.kode === 'FOTO_TERTUNDA' };
}

/**
 * Bentuk galat dari badan respons API (`{ galat: { kode, pesan, detail? } }`).
 * @param {number} status
 * @param {unknown} badan
 * @returns {GalatData}
 */
export function galatDariRespons(status, badan) {
  const g = badan && typeof badan === 'object' ? /** @type {Record<string, unknown>} */ (badan).galat : null;
  if (g && typeof g === 'object') {
    const x = /** @type {Record<string, unknown>} */ (g);
    return {
      status,
      kode: typeof x.kode === 'string' ? x.kode : `HTTP_${status}`,
      pesan: typeof x.pesan === 'string' ? x.pesan : '',
      detail: x.detail && typeof x.detail === 'object' ? /** @type {Record<string, unknown>} */ (x.detail) : null,
    };
  }
  if (status === 413) return { status, kode: 'TERLALU_BESAR', pesan: '' };
  if (status === 429) return { status, kode: 'TERLALU_SERING', pesan: '' };
  if (status === 404 || status === 501) return { status, kode: 'BELUM_ADA', pesan: `HTTP ${status}` };
  return { status, kode: status >= 500 ? 'GALAT_INTERNAL' : `HTTP_${status}`, pesan: `HTTP ${status}` };
}
