// @ts-check
/**
 * Komponen layar kecil: status memuat/kosong/galat, tabel responsif, medan formulir,
 * masukan angka format Indonesia, dialog alasan, pengendali simpan idempoten, foto.
 */
import { GalatApi } from './klien.js';
import { formatAngka, pratinjauMasukan } from './logika/angka.js';
import { pesanGalat } from './logika/galat.js';
import { PESAN_TAK_PASTI, PercobaanSimpan, golonganHasil } from './logika/idempotensi.js';
import { jalur } from './logika/jalur.js';
import { kolomNilai, lihatNilai } from './logika/menu.js';
import { ganti, h, idUnik, isi, simpanBlob, uuidAcak } from './dom.js';

/**
 * @typedef {import('./logika/menu.js').Sesi} Sesi
 * @typedef {import('./klien.js').Klien} Klien
 * @typedef {import('./logika/galat.js').KonteksGalat} KonteksGalat
 * @typedef {import('./logika/badan.js').HasilBadan} HasilBadan
 * @typedef {{
 *   api: Klien, sesi: Sesi, induk: import('./induk.js').Induk, umumkan: (teks: string, jenis?: 'info' | 'sukses' | 'peringatan' | 'galat') => void,
 *   pergi: (hash: string) => void, param: string[], kueri: URLSearchParams, muatUlang: () => void,
 * }} KonteksLayar
 */

// ======================= status =======================

/** @param {string} [teks] */
export const memuat = (teks = 'Memuat…') => h('div', { class: 'status status-memuat', role: 'status' }, h('span', { class: 'putar', 'aria-hidden': 'true' }), teks);

/** @param {string} teks @param {string} [sub] */
export const kosong = (teks, sub) => h('div', { class: 'status status-kosong', role: 'status' }, h('strong', null, teks), sub ? h('span', null, sub) : null);

/**
 * Blok galat dengan tindakan (muat ulang, override, ulangi).
 * @param {unknown} e
 * @param {{ muatUlang?: () => void, override?: () => void, ulangi?: () => void, kx?: KonteksGalat }} [o]
 */
export function blokGalat(e, o = {}) {
  const data = e instanceof GalatApi ? e.data : { status: 0, kode: 'GALAT_INTERNAL', pesan: e instanceof Error ? e.message : String(e) };
  const p = pesanGalat(data, o.kx);
  const tombolTindakan = [];
  if (p.tindakan === 'muat_ulang' && o.muatUlang) tombolTindakan.push(tombol('Muat ulang', { onClick: o.muatUlang }));
  if (p.tindakan === 'override' && o.override) tombolTindakan.push(tombol('Ajukan override kunci', { jenis: 'utama', onClick: o.override }));
  if (p.tindakan === 'ulangi' && o.ulangi) tombolTindakan.push(tombol('Ulangi', { onClick: o.ulangi }));
  return h('div', { class: `kotak-galat${p.peringatan ? ' peringatan' : ''}`, role: 'alert' },
    h('strong', { class: 'kotak-galat-judul' }, p.judul),
    h('p', null, p.pesan),
    p.rincian.length ? h('ul', { class: 'rincian' }, p.rincian.map((r) => h('li', null, r))) : null,
    h('p', { class: 'kode-galat' }, `Kode: ${data.kode}`),
    tombolTindakan.length ? h('div', { class: 'baris-tombol' }, tombolTindakan) : null);
}

/**
 * Muat data ke wadah dengan status memuat/galat. `bangun` mengembalikan isi.
 * @template T
 * @param {HTMLElement} wadah
 * @param {() => Promise<T>} ambil
 * @param {(data: T) => Node | Array<Node | null | false | undefined>} bangun
 * @param {{ teksMemuat?: string, kx?: KonteksGalat }} [o]
 */
export async function muatKe(wadah, ambil, bangun, o = {}) {
  ganti(wadah, memuat(o.teksMemuat));
  wadah.setAttribute('aria-busy', 'true');
  try {
    const data = await ambil();
    ganti(wadah, bangun(data));
  } catch (e) {
    ganti(wadah, blokGalat(e, { kx: o.kx, muatUlang: () => void muatKe(wadah, ambil, bangun, o), ulangi: () => void muatKe(wadah, ambil, bangun, o) }));
  } finally {
    wadah.removeAttribute('aria-busy');
  }
}

// ======================= tombol, lencana, tata =======================

/**
 * @param {string} teks
 * @param {{ jenis?: 'utama' | 'biasa' | 'bahaya' | 'hantu', onClick?: (e: MouseEvent) => void, type?: 'button' | 'submit', nonaktif?: boolean, judul?: string, kecil?: boolean }} [o]
 */
export function tombol(teks, o = {}) {
  return h('button', {
    type: o.type ?? 'button', class: `tombol tombol-${o.jenis ?? 'biasa'}${o.kecil ? ' kecil' : ''}`, disabled: !!o.nonaktif, title: o.judul,
    on: o.onClick ? { click: o.onClick } : undefined,
  }, teks);
}

/**
 * @param {string} teks
 * @param {'netral' | 'info' | 'sukses' | 'peringatan' | 'bahaya' | 'brand'} [nada]
 */
export const lencana = (teks, nada = 'netral') => h('span', { class: `lencana lencana-${nada}` }, teks);

/** Nada lencana per status dokumen. @param {string | null | undefined} status */
export function nadaStatus(status) {
  const s = String(status ?? '');
  if (/^(Selesai|Diterima|Disetujui|Terverifikasi|Dikirim ke supplier|Dicatat|Disimpan|Diputuskan)$/.test(s)) return 'sukses';
  if (/^(Ditolak|Batal|Dibalik|Terlambat|Dibatalkan)/.test(s)) return 'bahaya';
  if (/(Menunggu|Ada selisih|sebagian|Diajukan|Dibuka|Dihitung)/.test(s)) return 'peringatan';
  return 'info';
}

/**
 * @param {string} judul
 * @param {string} [ringkas]
 * @param {...(Node | null | false)} aksi
 */
export const kepalaLayar = (judul, ringkas, ...aksi) => h('header', { class: 'kepala-layar' },
  h('div', null, h('h1', { tabindex: '-1', class: 'judul-layar' }, judul), ringkas ? h('p', { class: 'ringkas' }, ringkas) : null),
  aksi.some(Boolean) ? h('div', { class: 'baris-tombol' }, aksi) : null);

/**
 * @param {string} judul
 * @param {...(Node | string | null | false | undefined | Array<Node | null | false | undefined>)} anak
 */
export const seksi = (judul, ...anak) => h('section', { class: 'seksi' }, h('h2', null, judul), ...anak);

/** Catatan kecil (mis. celah API). @param {string} teks @param {'info' | 'peringatan'} [nada] */
export const catatan = (teks, nada = 'info') => h('p', { class: `catatan catatan-${nada}` }, teks);

// ======================= tabel =======================

/**
 * @typedef {{ kunci: string, judul: string, format?: (v: any, baris: any) => Node | string, angka?: boolean, nilai?: boolean, kelas?: string }} Kolom
 */

/**
 * Tabel responsif: di layar sempit tiap baris jadi kartu (label dari `data-label`).
 * Kolom bernilai Rupiah (`nilai: true` atau nama kolom nilai) disembunyikan untuk SG.
 * @param {{ kolom: Kolom[], baris: any[], sesi: Sesi | null, aksi?: (b: any) => Node | null, kosong?: string, keterangan?: string, padat?: boolean }} o
 */
export function tabel(o) {
  if (!o.baris.length) return kosong(o.kosong ?? 'Tidak ada data');
  const nilaiBoleh = lihatNilai(o.sesi);
  const kolom = o.kolom.filter((k) => nilaiBoleh || !(k.nilai || kolomNilai(k.kunci)));
  const kepala = h('tr', null, kolom.map((k) => h('th', { scope: 'col', class: k.angka ? 'angka' : '' }, k.judul)), o.aksi ? h('th', { scope: 'col' }, h('span', { class: 'sr' }, 'Aksi')) : null);
  const badan = o.baris.map((b) => h('tr', null,
    kolom.map((k) => {
      const v = k.format ? k.format(b[k.kunci], b) : b[k.kunci];
      return h('td', { class: `${k.angka ? 'angka' : ''} ${k.kelas ?? ''}`.trim(), dataset: { label: k.judul } }, v === null || v === undefined || v === '' ? '–' : v);
    }),
    o.aksi ? h('td', { class: 'sel-aksi', dataset: { label: 'Aksi' } }, o.aksi(b)) : null));
  return h('div', { class: `bungkus-tabel${o.padat ? ' padat' : ''}`, role: 'region', 'aria-label': o.keterangan ?? 'Tabel', tabindex: '0' },
    h('table', { class: 'tabel' }, o.keterangan ? h('caption', { class: 'sr' }, o.keterangan) : null, h('thead', null, kepala), h('tbody', null, badan)));
}

// ======================= formulir =======================

/**
 * Medan berlabel. `nama` dipakai penanda galat (`data-medan`).
 * @param {string} label
 * @param {HTMLElement} kontrol
 * @param {{ nama?: string, bantuan?: string | Node, lebar?: 'penuh' | 'separuh' | 'kecil', wajib?: boolean }} [o]
 */
export function medan(label, kontrol, o = {}) {
  const id = kontrol.id || idUnik('m');
  kontrol.id = id;
  const idGalat = `${id}-galat`;
  const idBantu = `${id}-bantu`;
  const desk = [o.bantuan ? idBantu : null, idGalat].filter(Boolean).join(' ');
  kontrol.setAttribute('aria-describedby', desk);
  if (o.wajib) kontrol.setAttribute('aria-required', 'true');
  return h('div', { class: `medan${o.lebar ? ` medan-${o.lebar}` : ''}`, dataset: o.nama ? { medan: o.nama } : undefined },
    h('label', { for: id }, label, o.wajib ? h('span', { class: 'wajib', 'aria-hidden': 'true' }, ' *') : null),
    kontrol,
    o.bantuan ? h('small', { id: idBantu, class: 'bantuan' }, o.bantuan) : null,
    h('p', { id: idGalat, class: 'galat-medan' }));
}

/**
 * @param {{ nama?: string, nilai?: string, jenis?: string, placeholder?: string, autocomplete?: string, maks?: string, min?: string, wajib?: boolean, onInput?: (v: string) => void }} [o]
 */
export function masukan(o = {}) {
  return h('input', {
    type: o.jenis ?? 'text', name: o.nama, value: o.nilai ?? '', placeholder: o.placeholder, autocomplete: o.autocomplete ?? 'off',
    max: o.maks, min: o.min, required: !!o.wajib, on: o.onInput ? { input: (/** @type {Event} */ e) => o.onInput?.(/** @type {HTMLInputElement} */ (e.target).value) } : undefined,
  });
}

/**
 * Masukan angka untuk ponsel: keyboard desimal, pratinjau tafsiran format Indonesia.
 * @param {{ nama?: string, nilai?: string, satuan?: () => string, maksDesimal?: number, bolehNegatif?: boolean, onInput?: (v: string) => void }} [o]
 */
export function masukanAngka(o = {}) {
  const pratinjau = h('output', { class: 'pratinjau-angka', 'aria-live': 'polite' });
  const input = h('input', { type: 'text', inputMode: 'decimal', enterKeyHint: 'next', name: o.nama, value: o.nilai ?? '', autocomplete: 'off', class: 'masukan-angka' });
  const segarkan = () => {
    const v = input.value.trim();
    if (!v) return void (pratinjau.textContent = '');
    const r = pratinjauMasukan(v, { maksDesimal: o.maksDesimal ?? 6, bolehNegatif: o.bolehNegatif, satuan: o.satuan?.() });
    pratinjau.textContent = r.teks;
    pratinjau.classList.toggle('salah', !r.ok);
  };
  input.addEventListener('input', () => {
    segarkan();
    o.onInput?.(input.value);
  });
  const bungkus = h('span', { class: 'bungkus-angka' }, input, pratinjau);
  /** @type {any} */ (bungkus).input = input;
  /** @type {any} */ (bungkus).segarkan = segarkan;
  queueMicrotask(segarkan);
  return { el: bungkus, input, segarkan };
}

/**
 * @param {{ nama?: string, opsi: Array<{ nilai: string, teks: string }>, nilai?: string, kosong?: string | null, onChange?: (v: string) => void }} o
 */
export function pilih(o) {
  const el = h('select', { name: o.nama, on: o.onChange ? { change: (/** @type {Event} */ e) => o.onChange?.(/** @type {HTMLSelectElement} */ (e.target).value) } : undefined },
    o.kosong === null ? null : h('option', { value: '' }, o.kosong ?? '— pilih —'),
    o.opsi.map((x) => h('option', { value: x.nilai, selected: x.nilai === o.nilai }, x.teks)));
  return el;
}

/** @param {{ nama?: string, nilai?: string, baris?: number, placeholder?: string }} [o] */
export const area = (o = {}) => h('textarea', { name: o.nama, rows: o.baris ?? 2, placeholder: o.placeholder }, o.nilai ?? '');

/** @param {string} label @param {{ nama?: string, dicentang?: boolean, onChange?: (v: boolean) => void }} [o] */
export function centang(label, o = {}) {
  const input = h('input', { type: 'checkbox', name: o.nama, checked: !!o.dicentang, on: o.onChange ? { change: (/** @type {Event} */ e) => o.onChange?.(/** @type {HTMLInputElement} */ (e.target).checked) } : undefined });
  return { el: h('label', { class: 'centang' }, input, h('span', null, label)), input };
}

/**
 * Tandai galat per medan (`data-medan`); fokus ke medan salah pertama.
 * @param {HTMLElement} akar
 * @param {Record<string, string>} galat
 */
export function tandaiGalat(akar, galat) {
  for (const m of akar.querySelectorAll('[data-medan]')) {
    const nama = /** @type {HTMLElement} */ (m).dataset.medan ?? '';
    const pesan = galat[nama] ?? '';
    const p = m.querySelector('.galat-medan');
    if (p) p.textContent = pesan;
    m.classList.toggle('salah', !!pesan);
    m.querySelector('input, select, textarea')?.setAttribute('aria-invalid', pesan ? 'true' : 'false');
  }
  const pertama = Object.keys(galat).map((n) => akar.querySelector(`[data-medan="${CSS.escape(n)}"] input, [data-medan="${CSS.escape(n)}"] select, [data-medan="${CSS.escape(n)}"] textarea`)).find(Boolean);
  /** @type {HTMLElement | undefined} */ (pertama ?? undefined)?.focus();
  const tanpaMedan = Object.entries(galat).filter(([n]) => !akar.querySelector(`[data-medan="${CSS.escape(n)}"]`));
  return tanpaMedan.map(([n, p]) => `${n}: ${p}`);
}

// ======================= simpan idempoten =======================

/**
 * Pengendali simpan: badan dari `bangun()`, uuid dari `PercobaanSimpan` (sama untuk isi
 * yang sama sampai sukses), tombol sibuk, galat medan, blok galat dengan tindakan.
 * @param {{
 *   akar: HTMLElement, tombolSimpan: HTMLButtonElement, status: HTMLElement,
 *   bangun: () => HasilBadan, kirim: (badan: Record<string, unknown>, uuid: string) => Promise<any>,
 *   sukses: (hasil: any, badan: Record<string, unknown>) => void, kx?: () => KonteksGalat,
 *   muatUlang?: () => void, terkunci?: (badan: Record<string, unknown>) => void, tanpaUuid?: boolean,
 * }} o
 */
export function pengendaliSimpan(o) {
  const percobaan = new PercobaanSimpan(uuidAcak);
  let sibuk = false;
  const teksAsli = o.tombolSimpan.textContent ?? 'Simpan';
  async function simpan() {
    if (sibuk) return;
    ganti(o.status);
    const hb = o.bangun();
    if (!hb.ok) {
      const lepas = tandaiGalat(o.akar, hb.galat);
      ganti(o.status, h('div', { class: 'kotak-galat', role: 'alert' }, h('strong', { class: 'kotak-galat-judul' }, 'Isian belum lengkap'),
        h('p', null, 'Perbaiki medan yang ditandai.'), lepas.length ? h('ul', { class: 'rincian' }, lepas.map((x) => h('li', null, x))) : null));
      return;
    }
    tandaiGalat(o.akar, {});
    if (!o.tanpaUuid && !(await konfirmasiTakPasti(percobaan, hb.badan))) return;
    const uuid = o.tanpaUuid ? '' : percobaan.uuidUntuk(hb.badan);
    sibuk = true;
    o.tombolSimpan.disabled = true;
    o.tombolSimpan.textContent = 'Menyimpan…';
    o.akar.setAttribute('aria-busy', 'true');
    try {
      const hasil = await o.kirim(hb.badan, uuid);
      percobaan.catat('sukses');
      o.sukses(hasil, hb.badan);
    } catch (e) {
      const g = e instanceof GalatApi ? e : null;
      percobaan.catat(golonganHasil(g ? g.data : { kode: 'GALAT_INTERNAL' }));
      const badanLengkap = { ...hb.badan, ...(uuid ? { uuid } : {}) };
      ganti(o.status, blokGalat(e, {
        kx: o.kx?.(), muatUlang: o.muatUlang, ulangi: () => void simpan(),
        override: o.terkunci ? () => o.terkunci?.(badanLengkap) : undefined,
      }));
      o.status.querySelector('[role="alert"]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } finally {
      sibuk = false;
      o.tombolSimpan.disabled = false;
      o.tombolSimpan.textContent = teksAsli;
      o.akar.removeAttribute('aria-busy');
    }
  }
  o.tombolSimpan.addEventListener('click', (e) => {
    e.preventDefault();
    void simpan();
  });
  return { simpan, percobaan };
}

/**
 * Setelah percobaan tak pasti, isi berbeda butuh konfirmasi eksplisit (risiko dokumen ganda).
 * @param {PercobaanSimpan} percobaan @param {unknown} isi
 */
export async function konfirmasiTakPasti(percobaan, isi) {
  if (!percobaan.perluKonfirmasi(isi)) return true;
  const jawab = await dialogAlasan({ judul: 'Mungkin sudah tersimpan', pesan: PESAN_TAK_PASTI, alasan: 'tidak', tombolYa: 'Simpan sebagai dokumen baru', bahaya: true });
  return jawab !== null;
}

// ======================= dialog =======================

/**
 * Dialog konfirmasi dengan alasan opsional/wajib. Hasil: alasan (string) atau null bila batal.
 * @param {{ judul: string, pesan?: string, alasan?: 'wajib' | 'opsional' | 'tidak', tombolYa?: string, bahaya?: boolean }} o
 * @returns {Promise<string | null>}
 */
export function dialogAlasan(o) {
  return new Promise((selesai) => {
    const mode = o.alasan ?? 'opsional';
    const teks = area({ nama: 'alasan', baris: 3 });
    const galat = h('p', { class: 'galat-medan', role: 'alert' });
    const ya = tombol(o.tombolYa ?? 'Lanjutkan', { jenis: o.bahaya ? 'bahaya' : 'utama', type: 'submit' });
    const batal = tombol('Batal', { jenis: 'hantu' });
    const form = h('form', { method: 'dialog', class: 'isi-dialog' },
      h('h2', null, o.judul), o.pesan ? h('p', null, o.pesan) : null,
      mode !== 'tidak' ? medan(mode === 'wajib' ? 'Alasan' : 'Alasan (opsional)', teks, { wajib: mode === 'wajib' }) : null,
      galat, h('div', { class: 'baris-tombol' }, batal, ya));
    const d = h('dialog', { class: 'dialog', 'aria-labelledby': '' }, form);
    document.body.append(d);
    const tutup = (/** @type {string | null} */ hasil) => {
      d.close();
      d.remove();
      selesai(hasil);
    };
    batal.addEventListener('click', () => tutup(null));
    d.addEventListener('cancel', (e) => {
      e.preventDefault();
      tutup(null);
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const a = teks.value.trim();
      if (mode === 'wajib' && !a) {
        galat.textContent = 'Alasan wajib diisi.';
        teks.focus();
        return;
      }
      tutup(a);
    });
    d.showModal();
    (mode !== 'tidak' ? teks : ya).focus();
  });
}

/**
 * Tombol transisi (setujui/tolak/balik): dialog alasan → POST → umumkan / galat.
 * @param {KonteksLayar} kx
 * @param {{ teks: string, jalur: string, alasan?: 'wajib' | 'opsional' | 'tidak', bahaya?: boolean, judul?: string, pesan?: string, setelah?: (h: any) => void, wadahGalat?: HTMLElement, kecil?: boolean }} o
 */
export function tombolTransisi(kx, o) {
  const b = tombol(o.teks, {
    jenis: o.bahaya ? 'bahaya' : 'biasa', kecil: o.kecil ?? true,
    onClick: async () => {
      const alasan = await dialogAlasan({ judul: o.judul ?? `${o.teks}?`, pesan: o.pesan, alasan: o.alasan ?? 'opsional', tombolYa: o.teks, bahaya: o.bahaya });
      if (alasan === null) return;
      b.disabled = true;
      try {
        const hasil = await kx.api.post(o.jalur, alasan ? { alasan } : {});
        kx.umumkan(`${o.teks}: berhasil${hasil?.status ? ` (${hasil.status})` : ''}.`, 'sukses');
        o.setelah?.(hasil);
      } catch (e) {
        const wadah = o.wadahGalat ?? b.parentElement;
        const blok = blokGalat(e, { muatUlang: kx.muatUlang, kx: { namaBahan: kx.induk.namaBahan } });
        if (wadah) wadah.append(blok);
        else kx.umumkan(pesanGalat(e instanceof GalatApi ? e.data : { status: 0, kode: 'GALAT_INTERNAL', pesan: '' }).judul, 'galat');
      } finally {
        b.disabled = false;
      }
    },
  });
  return b;
}

// ======================= foto =======================

/**
 * Kecilkan foto (sisi terpanjang ≤ 1600 px, JPEG 0,8) agar unggah ringan di jaringan gudang.
 * @param {File} berkas
 * @returns {Promise<Blob>}
 */
async function kecilkan(berkas) {
  if (typeof createImageBitmap !== 'function') return berkas;
  try {
    const bmp = await createImageBitmap(berkas);
    const skala = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const kanvas = h('canvas', { width: Math.round(bmp.width * skala), height: Math.round(bmp.height * skala) });
    kanvas.getContext('2d')?.drawImage(bmp, 0, 0, kanvas.width, kanvas.height);
    const blob = await new Promise((ok) => kanvas.toBlob(ok, 'image/jpeg', 0.8));
    return blob && blob.size < berkas.size ? blob : berkas;
  } catch {
    return berkas;
  }
}

/** @param {Blob} blob @returns {Promise<string>} */
function keBase64(blob) {
  return new Promise((ok, gagal) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => gagal(r.error);
    r.readAsDataURL(blob);
  });
}

/**
 * Ambil foto lewat kamera (`capture`), unggah `POST /berkas` (base64). `berkas_id` dibuat
 * sekali per foto dan dipakai ulang saat ulang unggah. FOTO_TERTUNDA = peringatan, tetap bisa simpan.
 * @param {KonteksLayar} kx
 * @param {{ label: string, wajib?: boolean, nama?: string, onUbah: (berkasId: string | null) => void }} o
 */
export function masukanFoto(kx, o) {
  const input = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'sr-fokus' });
  const pratinjau = h('div', { class: 'pratinjau-foto' });
  const status = h('div', { class: 'status-foto', 'aria-live': 'polite' });
  /** @type {{ id: string, isi: string } | null} */
  let tertunda = null;
  async function unggah() {
    if (!tertunda) return;
    ganti(status, memuat('Mengunggah foto…'));
    try {
      const r = await kx.api.post(jalur`/berkas`, { berkas_id: tertunda.id, isi_base64: tertunda.isi });
      ganti(status, r?.kode === 'FOTO_TERTUNDA'
        ? h('p', { class: 'catatan catatan-peringatan' }, 'Foto tersimpan dan menunggu unggah ulang oleh server (FOTO_TERTUNDA). Dokumen tetap bisa disimpan.')
        : h('p', { class: 'catatan catatan-sukses' }, 'Foto terunggah.'));
      o.onUbah(tertunda.id);
    } catch (e) {
      o.onUbah(null);
      ganti(status, blokGalat(e, { ulangi: () => void unggah() }));
    }
  }
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    if (!f) return;
    o.onUbah(null);
    const blob = await kecilkan(f);
    const url = URL.createObjectURL(blob);
    ganti(pratinjau, h('img', { src: url, alt: 'Pratinjau foto', on: { load: () => URL.revokeObjectURL(url) } }));
    tertunda = { id: uuidAcak(), isi: await keBase64(blob) };
    await unggah();
  });
  const label = h('label', { class: 'tombol tombol-biasa tombol-kamera' }, input, h('span', { 'aria-hidden': 'true', class: 'ikon-kamera' }), h('span', null, o.label));
  return h('div', { class: 'medan medan-foto', dataset: o.nama ? { medan: o.nama } : undefined },
    label, o.wajib ? h('small', { class: 'bantuan' }, 'Foto wajib.') : null, pratinjau, status, h('p', { class: 'galat-medan' }));
}

/**
 * Daftar baris dinamis (butir formulir) dengan tombol tambah/hapus.
 * @template T
 * @param {{ judul: string, awal: T[], buat: () => T, render: (item: T, i: number, hapus: () => void) => HTMLElement, minimal?: number, teksTambah?: string }} o
 */
export function daftarButir(o) {
  /** @type {T[]} */
  const item = [...o.awal];
  const wadah = h('div', { class: 'daftar-butir' });
  const gambar = () => {
    ganti(wadah, item.map((it, i) => o.render(it, i, () => {
      item.splice(i, 1);
      gambar();
    })));
  };
  gambar();
  const tambah = tombol(o.teksTambah ?? '+ Tambah butir', {
    onClick: () => {
      item.push(o.buat());
      gambar();
      /** @type {HTMLElement | null} */ (wadah.lastElementChild?.querySelector('input, select') ?? null)?.focus();
    },
  });
  const el = h('fieldset', { class: 'kelompok-butir' }, h('legend', null, o.judul), wadah, h('div', { class: 'baris-tombol' }, tambah), h('p', { class: 'galat-medan' }));
  return { el, item, gambar, minimal: o.minimal ?? 1 };
}

/**
 * Kartu butir dengan tombol hapus.
 * @param {string} judul
 * @param {() => void} hapus
 * @param {...(Node | null)} anak
 */
export const kartuButir = (judul, hapus, ...anak) => h('div', { class: 'kartu-butir' },
  h('div', { class: 'kartu-butir-kepala' }, h('strong', null, judul), tombol('Hapus', { jenis: 'hantu', kecil: true, onClick: hapus })),
  h('div', { class: 'kisi' }, ...anak));

/**
 * Tautan unduh CSV lewat klien (cookie sesi ikut). Galat ditampilkan di samping.
 * @param {KonteksLayar} kx
 * @param {string} jalurCsv
 * @param {string} [teks]
 */
export function tombolUnduh(kx, jalurCsv, teks = 'Unduh CSV') {
  const status = h('span', { class: 'status-unduh', 'aria-live': 'polite' });
  const b = tombol(teks, {
    kecil: true,
    onClick: async () => {
      b.disabled = true;
      ganti(status, 'Menyiapkan…');
      try {
        const { blob, nama } = await kx.api.unduh(jalurCsv);
        simpanBlob(blob, nama);
        ganti(status);
      } catch (e) {
        ganti(status, blokGalat(e));
      } finally {
        b.disabled = false;
      }
    },
  });
  return h('span', { class: 'unduh' }, b, status);
}

/**
 * Ringkasan pengenal dokumen: nomor bila ada, uuid pendek.
 * @param {{ nomor?: number | string | null, uuid?: string | null }} d
 */
export function noDok(d) {
  const pendek = d.uuid ? d.uuid.slice(0, 8) : '';
  return h('span', { class: 'no-dok' }, d.nomor !== null && d.nomor !== undefined ? `#${d.nomor}` : '', d.uuid ? h('code', { title: d.uuid }, pendek) : null);
}

/** @param {string | null | undefined} desimal @param {string | null | undefined} [satuan] */
export const angka = (desimal, satuan) => h('span', { class: 'angka' }, `${formatAngka(desimal)}${satuan ? ` ${satuan}` : ''}`);

export { isi };
