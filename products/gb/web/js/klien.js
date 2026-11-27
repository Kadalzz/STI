// @ts-check
/**
 * Klien API tipis untuk prefiks API v1. Galat selalu `GalatApi` dengan kode 5.d.
 * 401 SESI (selain login) → `saatSesiHabis()` menampilkan dialog masuk; setelah
 * masuk lagi permintaan yang sama diulang (aman: POST membawa uuid idempoten).
 */
import { galatDariRespons } from './logika/galat.js';
import { PREFIKS_API } from './logika/jalur.js';

export class GalatApi extends Error {
  /** @param {import('./logika/galat.js').GalatData} data */
  constructor(data) {
    super(data.pesan || data.kode);
    this.data = data;
  }

  get kode() {
    return this.data.kode;
  }

  get status() {
    return this.data.status;
  }
}

/**
 * @typedef {{
 *   get: (jalur: string) => Promise<any>,
 *   post: (jalur: string, badan?: unknown) => Promise<any>,
 *   postMentah: (jalur: string, isi: string, jenisKonten: string) => Promise<{ status: number, badan: any }>,
 *   hapus: (jalur: string) => Promise<any>,
 *   unduh: (jalur: string) => Promise<{ blob: Blob, nama: string }>,
 *   url: (jalur: string) => string,
 * }} Klien
 */

/**
 * @param {{ saatSesiHabis?: () => Promise<boolean> }} o
 * @returns {Klien}
 */
export function buatKlien(o = {}) {
  /**
   * @param {string} metode
   * @param {string} jalur
   * @param {{ badan?: string, jenis?: string, terima422?: boolean, mentah?: boolean }} [x]
   * @param {boolean} [sudahUlang]
   * @returns {Promise<{ status: number, badan: any, respons: Response }>}
   */
  async function kirim(metode, jalur, x = {}, sudahUlang = false) {
    /** @type {Response} */
    let r;
    try {
      r = await fetch(PREFIKS_API + jalur, {
        method: metode,
        credentials: 'same-origin',
        headers: { Accept: 'application/json', ...(x.badan !== undefined ? { 'Content-Type': x.jenis ?? 'application/json' } : {}) },
        body: x.badan,
      });
    } catch {
      throw new GalatApi({ status: 0, kode: 'JARINGAN', pesan: 'jaringan putus' });
    }
    if (x.mentah && r.ok) return { status: r.status, badan: null, respons: r };
    const teks = await r.text();
    /** @type {any} */
    let badan = null;
    if (teks) {
      try {
        badan = JSON.parse(teks);
      } catch {
        badan = null;
      }
    }
    if (r.ok || (x.terima422 && r.status === 422 && badan && !badan.galat)) return { status: r.status, badan, respons: r };
    const g = galatDariRespons(r.status, badan);
    const login = jalur === '/sesi';
    if (g.kode === 'SESI' && !login && !sudahUlang && o.saatSesiHabis) {
      if (await o.saatSesiHabis()) return kirim(metode, jalur, x, true);
    }
    throw new GalatApi(g);
  }

  return {
    get: async (jalur) => (await kirim('GET', jalur)).badan,
    post: async (jalur, badan = {}) => (await kirim('POST', jalur, { badan: JSON.stringify(badan) })).badan,
    postMentah: async (jalur, isi, jenis) => {
      const h = await kirim('POST', jalur, { badan: isi, jenis, terima422: true });
      return { status: h.status, badan: h.badan };
    },
    hapus: async (jalur) => (await kirim('DELETE', jalur)).badan,
    unduh: async (jalur) => {
      const h = await kirim('GET', jalur, { mentah: true });
      const cd = h.respons.headers.get('content-disposition') ?? '';
      const nama = /filename="([^"]+)"/.exec(cd)?.[1] ?? 'unduhan.csv';
      return { blob: await h.respons.blob(), nama };
    },
    url: (jalur) => PREFIKS_API + jalur,
  };
}
