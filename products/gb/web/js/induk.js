// @ts-check
/**
 * Tembolok data induk per sesi (`GET /induk/{tabel}`): nama bahan, konversi satuan,
 * zona, outlet, vendor. Dipakai pemilih di formulir dan untuk menamai lot/bahan di pesan galat.
 */
import { jalur } from './logika/jalur.js';

/**
 * @typedef {{ bahan_id: string, nama: string, sku?: string, golongan: string, satuan_dasar: string, dimensi: string, berkedaluwarsa: boolean, aktif: boolean, zona_default?: string | null, versi?: number, konversi?: Array<{ satuan_id: string, faktor: string }> }} Bahan
 * @typedef {{
 *   muat: (tabel: string, segar?: boolean) => Promise<any[]>,
 *   bahan: () => Promise<Bahan[]>,
 *   cariBahan: (id: string | null | undefined) => Bahan | undefined,
 *   namaBahan: (id: string | null | undefined) => string,
 *   satuanDasar: (id: string | null | undefined) => string,
 *   konversi: (id: string | null | undefined) => Array<{ satuan_id: string, faktor: string }>,
 *   faktor: (id: string | null | undefined, satuan: string | null | undefined) => string | null,
 *   lot: Map<string, { kode_lot: string, bahan_id: string }>,
 *   namaLot: (id: string | null | undefined) => string,
 *   catatLot: (baris: Array<{ lot_id?: string, kode_lot?: string, bahan_id?: string }>) => void,
 *   lupakan: () => void,
 * }} Induk
 */

/**
 * @param {import('./klien.js').Klien} api
 * @returns {Induk}
 */
export function buatInduk(api) {
  /** @type {Map<string, Promise<any[]>>} */
  const cache = new Map();
  /** @type {Map<string, Bahan>} */
  let peta = new Map();
  /** @type {Map<string, { kode_lot: string, bahan_id: string }>} */
  const lot = new Map();

  /** @param {string} tabel @param {boolean} [segar] */
  function muat(tabel, segar = false) {
    let p = cache.get(tabel);
    if (!p || segar) {
      p = api.get(jalur`/induk/${tabel}`).then((r) => /** @type {any[]} */ (r?.baris ?? []));
      p.catch(() => cache.delete(tabel));
      cache.set(tabel, p);
    }
    return p;
  }

  /** @param {string | null | undefined} id */
  const cariBahan = (id) => (id ? peta.get(id) : undefined);

  return {
    muat,
    async bahan() {
      const baris = /** @type {Bahan[]} */ (await muat('bahan'));
      peta = new Map(baris.map((b) => [b.bahan_id, b]));
      return baris;
    },
    cariBahan,
    namaBahan: (id) => {
      const b = cariBahan(id);
      return b ? `${b.nama}` : String(id ?? '');
    },
    satuanDasar: (id) => cariBahan(id)?.satuan_dasar ?? '',
    konversi: (id) => {
      const b = cariBahan(id);
      if (!b) return [];
      const k = [...(b.konversi ?? [])];
      if (!k.some((x) => x.satuan_id === b.satuan_dasar)) k.unshift({ satuan_id: b.satuan_dasar, faktor: '1' });
      return k;
    },
    // Satuan dasar (atau satuan belum dipilih) = 1; satuan tanpa baris konversi = null (bukan 1 diam-diam).
    faktor: (id, satuan) => {
      if (!id) return '1';
      const b = cariBahan(id);
      if (!b) return null;
      if (!satuan || satuan === b.satuan_dasar) return '1';
      return b.konversi?.find((x) => x.satuan_id === satuan)?.faktor ?? null;
    },
    lot,
    namaLot: (id) => (id ? (lot.get(id)?.kode_lot ?? id.slice(0, 8)) : ''),
    catatLot: (baris) => {
      for (const b of baris) if (b.lot_id && b.kode_lot) lot.set(b.lot_id, { kode_lot: b.kode_lot, bahan_id: b.bahan_id ?? '' });
    },
    lupakan: () => {
      cache.clear();
      peta = new Map();
      lot.clear();
    },
  };
}
