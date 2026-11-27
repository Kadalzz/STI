// @ts-check
/**
 * Pembangun elemen kecil tanpa innerHTML (data server tidak pernah ditafsirkan sebagai HTML).
 */

/**
 * @typedef {string | number | Node | null | undefined | false} Anak
 * @typedef {Record<string, unknown> & { class?: string, on?: Record<string, (e: any) => void>, dataset?: Record<string, string> }} Atribut
 */

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Atribut | null} [atribut]
 * @param {...(Anak | Anak[])} anak
 * @returns {HTMLElementTagNameMap[K]}
 */
export function h(tag, atribut, ...anak) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(atribut ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'on') for (const [n, f] of Object.entries(/** @type {Record<string, (e: Event) => void>} */ (v))) el.addEventListener(n, f);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'text') el.textContent = String(v);
    else if (k in el && !k.startsWith('aria-') && k !== 'role' && k !== 'list' && k !== 'form') /** @type {any} */ (el)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  isi(el, ...anak);
  return el;
}

/**
 * @param {Element} el
 * @param {...(Anak | Anak[])} anak
 */
export function isi(el, ...anak) {
  for (const a of anak.flat()) {
    if (a === null || a === undefined || a === false) continue;
    el.append(a instanceof Node ? a : document.createTextNode(String(a)));
  }
  return el;
}

/**
 * @param {Element} el
 * @param {...(Anak | Anak[])} anak
 */
export function ganti(el, ...anak) {
  el.replaceChildren();
  return isi(el, ...anak);
}

let urut = 0;
/** @param {string} awalan */
export const idUnik = (awalan) => `${awalan}-${++urut}`;

/** uuid v4 dari peramban (crypto.randomUUID atau getRandomValues). */
export function uuidAcak() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const x = [...b].map((n) => n.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/**
 * Simpan berkas ke perangkat lewat tautan blob sementara.
 * @param {Blob} blob
 * @param {string} nama
 */
export function simpanBlob(blob, nama) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: nama, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * localStorage aman (bisa dimatikan peramban).
 * @param {string} kunci
 * @param {unknown} [nilai] undefined = baca
 */
export function simpananLokal(kunci, nilai) {
  try {
    if (nilai === undefined) return JSON.parse(localStorage.getItem(`gb:${kunci}`) ?? 'null');
    if (nilai === null) localStorage.removeItem(`gb:${kunci}`);
    else localStorage.setItem(`gb:${kunci}`, JSON.stringify(nilai));
  } catch {
    return null;
  }
  return nilai;
}
