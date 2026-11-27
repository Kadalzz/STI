// @ts-check
/**
 * Idempotensi simpan web (GB-RINCI 3(c)): uuid dokumen dibuat klien per isi formulir.
 * - Simpan ulang dengan isi sama (mis. jaringan putus, 5xx, sesi habis) memakai uuid yang sama,
 *   sehingga server mengembalikan respons pertama dan dokumen tidak tercatat ganda.
 * - Isi formulir berubah → uuid baru.
 * - Sukses → uuid baru untuk dokumen berikutnya.
 * - KONFLIK_ISI (uuid sama isi beda) → uuid baru dan layar diminta muat ulang.
 * - Hasil tak pasti (jaringan putus / galat tak terduga; server mungkin sudah menyimpan):
 *   menyimpan isi BERBEDA berarti uuid baru dan bisa jadi dokumen ganda, jadi layar wajib
 *   meminta konfirmasi lebih dulu (`perluKonfirmasi`). Isi sama tetap aman diulang.
 */

/**
 * JSON dengan kunci objek terurut (sidik isi formulir).
 * @param {unknown} v
 * @returns {string}
 */
export function jsonStabil(v) {
  if (Array.isArray(v)) return `[${v.map(jsonStabil).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = /** @type {Record<string, unknown>} */ (v);
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${jsonStabil(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

export class PercobaanSimpan {
  /** @param {() => string} buatUuid */
  constructor(buatUuid) {
    this.buatUuid = buatUuid;
    /** @type {string} */
    this.uuidKini = buatUuid();
    /** @type {string | null} */
    this.sidik = null;
    /** Percobaan terakhir berakhir tanpa jawaban pasti dari server. */
    this.tidakPasti = false;
  }

  /**
   * true bila percobaan terakhir tak pasti dan isi ini berbeda: simpan akan memakai uuid baru
   * padahal dokumen lama mungkin sudah tersimpan.
   * @param {unknown} isi
   */
  perluKonfirmasi(isi) {
    return this.tidakPasti && this.sidik !== null && this.sidik !== jsonStabil(isi);
  }

  /**
   * uuid untuk percobaan simpan dengan isi ini (tanpa field uuid).
   * @param {unknown} isi
   */
  uuidUntuk(isi) {
    const sidik = jsonStabil(isi);
    if (this.sidik !== null && this.sidik !== sidik) {
      this.uuidKini = this.buatUuid();
      this.tidakPasti = false;
    }
    this.sidik = sidik;
    return this.uuidKini;
  }

  /**
   * Catat hasil percobaan.
   * @param {'sukses' | 'jaringan' | 'galat' | 'konflik'} hasil
   */
  catat(hasil) {
    this.tidakPasti = hasil === 'jaringan';
    if (hasil === 'sukses' || hasil === 'konflik') {
      this.uuidKini = this.buatUuid();
      this.sidik = null;
    }
  }
}

/**
 * Golongan hasil dari galat API untuk `PercobaanSimpan.catat`. JARINGAN dan GALAT_INTERNAL
 * (galat tak terduga, termasuk exception di klien) = tak pasti; uuid dipertahankan.
 * @param {{ kode: string } | null} g null = sukses
 * @returns {'sukses' | 'jaringan' | 'galat' | 'konflik'}
 */
export function golonganHasil(g) {
  if (!g) return 'sukses';
  if (g.kode === 'KONFLIK_ISI') return 'konflik';
  if (g.kode === 'JARINGAN' || g.kode === 'GALAT_INTERNAL') return 'jaringan';
  return 'galat';
}

/** Pesan konfirmasi sebelum menyimpan isi berbeda setelah percobaan tak pasti. */
export const PESAN_TAK_PASTI = 'Penyimpanan sebelumnya tidak mendapat jawaban (jaringan putus atau galat server) dan mungkin sudah tersimpan. '
  + 'Isi formulir sekarang berbeda, sehingga menyimpan akan membuat dokumen BARU. Periksa dulu daftar dokumen; lanjutkan hanya bila yakin belum tersimpan.';
