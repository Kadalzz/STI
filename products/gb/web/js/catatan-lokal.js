// @ts-check
/**
 * Buku catatan perangkat di localStorage (inti di `logika/catatan.js`): per pengguna sesi,
 * tanpa kolom nilai, dihapus saat keluar dan saat pengguna berganti. Bukan sumber kebenaran.
 */
import { buatBukuCatatan, hapusSemuaCatatan } from './logika/catatan.js';

/** @typedef {import('./logika/catatan.js').Catatan} Catatan */

const KUNCI_PEMILIK = 'gb:catatan-pemilik';

/** localStorage yang tidak melempar (mode privat / dinonaktifkan → penyimpan kosong di memori). */
const penyimpan = (() => {
  try {
    const t = '__gb_uji__';
    localStorage.setItem(t, t);
    localStorage.removeItem(t);
    return localStorage;
  } catch {
    /** @type {Map<string, string>} */
    const m = new Map();
    return {
      getItem: (/** @type {string} */ k) => m.get(k) ?? null,
      setItem: (/** @type {string} */ k, /** @type {string} */ v) => void m.set(k, v),
      removeItem: (/** @type {string} */ k) => void m.delete(k),
      key: (/** @type {number} */ i) => [...m.keys()][i] ?? null,
      get length() { return m.size; },
    };
  }
})();

/** @type {string | null} */
let pengguna = null;
const buku = buatBukuCatatan(penyimpan, () => pengguna);

/**
 * Pasang pengguna sesi. Pemilik catatan berbeda dari pengguna baru → semua catatan dihapus.
 * @param {string | null} id null = keluar
 */
export function aturPenggunaCatatan(id) {
  let pemilik = null;
  try {
    pemilik = penyimpan.getItem(KUNCI_PEMILIK);
  } catch {
    pemilik = null;
  }
  if (!id || pemilik !== id) {
    try {
      hapusSemuaCatatan(penyimpan);
      if (id) penyimpan.setItem(KUNCI_PEMILIK, id);
      else penyimpan.removeItem(KUNCI_PEMILIK);
    } catch {
      // penyimpan tidak tersedia: tidak ada yang perlu dihapus
    }
  }
  pengguna = id;
}

/** @param {string} jenis @returns {Catatan[]} */
export const daftarCatatan = (jenis) => buku.daftar(jenis);
/** @param {string} jenis @param {Omit<Catatan, 'pada'> & { pada?: string }} c */
export const catat = (jenis, c) => buku.catat(jenis, c);
/** @param {string} jenis @param {string} uuid */
export const hapusCatatan = (jenis, uuid) => buku.hapus(jenis, uuid);
/** @param {string} jenis @param {string} uuid */
export const cariCatatan = (jenis, uuid) => buku.cari(jenis, uuid);
