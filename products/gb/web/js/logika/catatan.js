// @ts-check
/**
 * Buku catatan perangkat (inti murni, tanpa DOM): dokumen yang dibuat di perangkat ini untuk
 * aksi lanjutan yang API-nya belum punya daftar (override kunci, balik dokumen tertentu).
 * Aturan keamanan:
 * - kunci per pengguna (`gb:catatan:<pengguna>:<jenis>`), tidak pernah dibaca lintas pengguna;
 * - tidak pernah menyimpan kolom nilai (`nilai_rp`, `total_rp`, `harga_*`) di mana pun dalam isi;
 * - `hapusSemuaCatatan` dipanggil saat keluar dan saat pengguna berganti.
 */
import { kolomNilai } from './menu.js';

export const AWALAN_CATATAN = 'gb:catatan:';
const MAKS = 60;

/**
 * @typedef {{ getItem(k: string): string | null, setItem(k: string, v: string): void, removeItem(k: string): void, key(i: number): string | null, readonly length: number }} PenyimpanKv
 * @typedef {{ uuid: string, nomor?: number | string | null, ringkas: string, pada: string, oleh?: string, data?: any }} Catatan
 */

/**
 * Salinan tanpa kolom nilai, rekursif (cermin saring SG server).
 * @param {unknown} v
 * @returns {any}
 */
export function bersihkanNilai(v) {
  if (Array.isArray(v)) return v.map(bersihkanNilai);
  if (!v || typeof v !== 'object') return v;
  /** @type {Record<string, unknown>} */
  const h = {};
  for (const [k, x] of Object.entries(v)) if (!kolomNilai(k)) h[k] = bersihkanNilai(x);
  return h;
}

/**
 * Hapus semua catatan (semua pengguna, termasuk format lama tanpa pengguna).
 * @param {PenyimpanKv} p
 */
export function hapusSemuaCatatan(p) {
  /** @type {string[]} */
  const kunci = [];
  for (let i = 0; i < p.length; i += 1) {
    const k = p.key(i);
    if (k && k.startsWith(AWALAN_CATATAN)) kunci.push(k);
  }
  for (const k of kunci) p.removeItem(k);
}

/**
 * @param {PenyimpanKv} p
 * @param {() => string | null} pengguna pengguna sesi kini; null = tidak ada catatan sama sekali
 */
export function buatBukuCatatan(p, pengguna) {
  /** @param {string} jenis */
  const kunci = (jenis) => {
    const id = pengguna();
    return id ? `${AWALAN_CATATAN}${id}:${jenis}` : null;
  };
  /** @param {string} jenis @returns {Catatan[]} */
  const daftar = (jenis) => {
    const k = kunci(jenis);
    if (!k) return [];
    try {
      const v = JSON.parse(p.getItem(k) ?? 'null');
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  };
  /** @param {string} jenis @param {Catatan[]} isi */
  const tulis = (jenis, isi) => {
    const k = kunci(jenis);
    if (k) p.setItem(k, JSON.stringify(isi));
  };
  return {
    daftar,
    /**
     * Tambah/perbarui (kunci uuid), terbaru di depan; kolom nilai dibuang.
     * @param {string} jenis @param {Omit<Catatan, 'pada'> & { pada?: string }} c
     */
    catat(jenis, c) {
      const bersih = /** @type {Catatan} */ (bersihkanNilai({ ...c, pada: c.pada ?? new Date().toISOString() }));
      tulis(jenis, [bersih, ...daftar(jenis).filter((x) => x.uuid !== c.uuid)].slice(0, MAKS));
    },
    /** @param {string} jenis @param {string} uuid */
    hapus(jenis, uuid) {
      tulis(jenis, daftar(jenis).filter((x) => x.uuid !== uuid));
    },
    /** @param {string} jenis @param {string} uuid */
    cari: (jenis, uuid) => daftar(jenis).find((x) => x.uuid === uuid),
  };
}
