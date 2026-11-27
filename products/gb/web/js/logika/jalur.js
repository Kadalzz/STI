// @ts-check
/**
 * Jalur API relatif terhadap `/api/v1`. SEMUA path API di layar ditulis lewat tag
 * `jalur` agar uji kontrak bisa mengumpulkannya dan mencocokkan dengan tabel RUTE
 * server (cegah drift). Nilai sisipan di-encode.
 */

/**
 * @param {TemplateStringsArray} bagian
 * @param {...(string | number | boolean | null | undefined)} nilai
 * @returns {string}
 */
export function jalur(bagian, ...nilai) {
  let hasil = bagian[0] ?? '';
  nilai.forEach((v, i) => {
    hasil += encodeURIComponent(v === null || v === undefined ? '' : String(v)) + (bagian[i + 1] ?? '');
  });
  return hasil;
}

/**
 * Kueri bersih: nilai null/undefined/false/kosong/spasi saja dibuang, nilai dipangkas.
 * Server menolak parameter kosong atau ganda (mis. `lokasi_id=` → 400 BENTUK_RUSAK).
 * @param {Record<string, string | number | null | undefined | boolean>} kueri
 * @returns {Record<string, string>}
 */
export function kueriBersih(kueri) {
  /** @type {Record<string, string>} */
  const h = {};
  for (const [k, v] of Object.entries(kueri)) {
    if (v === null || v === undefined || v === false) continue;
    const s = String(v).trim();
    if (s !== '') h[k] = s;
  }
  return h;
}

/**
 * Tambah kueri ke jalur tanpa nilai kosong dan tanpa parameter ganda: kunci yang sudah ada di
 * `dasar` diganti nilai baru (bila nilai baru kosong, nilai lama tetap; parameter kosong di
 * `dasar` dibuang).
 * @param {string} dasar hasil `jalur`
 * @param {Record<string, string | number | null | undefined | boolean>} kueri
 */
export function denganKueri(dasar, kueri) {
  const [path = '', lama = ''] = dasar.split('?');
  const p = new URLSearchParams();
  for (const [k, v] of new URLSearchParams(lama)) if (v.trim() !== '') p.set(k, v);
  for (const [k, v] of Object.entries(kueriBersih(kueri))) p.set(k, v);
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

export const PREFIKS_API = '/api/v1';
