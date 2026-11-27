// @ts-check
/**
 * Titik masuk layar web GB: sesi, kerangka (menu per peran), router hash, dialog masuk
 * ulang saat sesi habis (isian layar tidak hilang), pengumuman aria-live.
 */
import { buatKlien, GalatApi } from './klien.js';
import { buatInduk } from './induk.js';
import { ganti, h } from './dom.js';
import { blokGalat, kosong, memuat, tombol } from './komponen.js';
import { jalur } from './logika/jalur.js';
import { grupMenu, layarAwal, LAYAR, menuUntuk } from './logika/menu.js';
import { formMasuk } from './layar/masuk.js';
import { aturPenggunaCatatan } from './catatan-lokal.js';
import { hasilMasukUlang } from './logika/sesi.js';
import * as dasbor from './layar/dasbor.js';
import * as permintaan from './layar/permintaan.js';
import * as penerimaan from './layar/penerimaan.js';
import * as vendor from './layar/vendor.js';
import * as keputusan from './layar/keputusan.js';
import * as kiriman from './layar/kiriman.js';
import * as verifikasi from './layar/verifikasi.js';
import * as retur from './layar/retur.js';
import * as keluarManual from './layar/keluar-manual.js';
import * as po from './layar/po.js';
import * as stok from './layar/stok.js';
import * as breakdown from './layar/breakdown.js';
import * as opname from './layar/opname.js';
import * as waste from './layar/waste.js';
import * as saldoAwal from './layar/saldo-awal.js';
import * as override from './layar/override.js';
import * as ketikUlang from './layar/ketik-ulang.js';
import * as induk from './layar/induk.js';
import * as usulan from './layar/usulan.js';
import * as laporan from './layar/laporan.js';
import * as kesehatan from './layar/kesehatan.js';
import * as pengguna from './layar/pengguna.js';
import * as sandi from './layar/sandi.js';

/** @typedef {import('./komponen.js').KonteksLayar} KonteksLayar */

/** @type {Record<string, { tampil: (kx: KonteksLayar, wadah: HTMLElement) => void | Promise<void> }>} */
const MODUL = {
  dasbor, penerimaan, vendor, permintaan, keputusan, kiriman, verifikasi, retur, 'keluar-manual': keluarManual, po, stok, breakdown, opname, waste,
  'saldo-awal': saldoAwal, override, 'ketik-ulang': ketikUlang, induk, usulan, laporan, kesehatan, pengguna, sandi,
};

const akar = /** @type {HTMLElement} */ (document.getElementById('aplikasi'));
const umumSopan = /** @type {HTMLElement} */ (document.getElementById('umum-sopan'));
const umumTegas = /** @type {HTMLElement} */ (document.getElementById('umum-tegas'));

/** @type {import('./logika/menu.js').Sesi | null} */
let sesi = null;
/** @type {Promise<boolean> | null} */
let dialogMasuk = null;

const api = buatKlien({ saatSesiHabis: () => (dialogMasuk ??= mintaMasukUlang().finally(() => { dialogMasuk = null; })) });
const indukCache = buatInduk(api);

/**
 * @param {string} teks
 * @param {'info' | 'sukses' | 'peringatan' | 'galat'} [jenis]
 */
function umumkan(teks, jenis = 'info') {
  const wadah = jenis === 'galat' ? umumTegas : umumSopan;
  wadah.textContent = '';
  requestAnimationFrame(() => { wadah.textContent = teks; });
  const roti = h('div', { class: `roti roti-${jenis}` }, teks);
  document.getElementById('roti')?.append(roti);
  setTimeout(() => roti.classList.add('pudar'), 4200);
  setTimeout(() => roti.remove(), 4800);
}

/** Dialog masuk ulang (sesi habis di tengah kerja). @returns {Promise<boolean>} */
function mintaMasukUlang() {
  return new Promise((selesai) => {
    const d = h('dialog', { class: 'dialog dialog-masuk' });
    const batal = tombol('Batal', { jenis: 'hantu', onClick: () => { d.close(); d.remove(); selesai(false); } });
    d.append(h('div', { class: 'isi-dialog' },
      h('h2', null, 'Sesi berakhir'),
      h('p', null, 'Masuk lagi untuk melanjutkan. Isian di layar tetap tersimpan dan akan dikirim ulang dengan nomor pengenal yang sama.'),
      formMasuk(api, {
        idTetap: sesi?.pengguna_id,
        onMasuk: (s) => {
          const keputusan = hasilMasukUlang(sesi, s);
          d.close();
          d.remove();
          if (keputusan === 'ulang') {
            sesi = s;
            selesai(true);
            return;
          }
          // Pengguna lain: permintaan tertunda tidak diulang; kerangka dibangun ulang untuk pengguna baru.
          sesi = s;
          aturPenggunaCatatan(s.pengguna_id);
          indukCache.lupakan();
          selesai(false);
          kerangka();
        },
      }),
      h('div', { class: 'baris-tombol' }, batal, tombol('Keluar dan masuk sebagai pengguna lain', { jenis: 'hantu', onClick: () => { d.close(); d.remove(); selesai(false); void keluar(); } }))));
    d.addEventListener('cancel', (e) => e.preventDefault());
    document.body.append(d);
    d.showModal();
    /** @type {HTMLElement | null} */ (d.querySelector('input[type="password"]'))?.focus();
  });
}

/** @returns {{ id: string, param: string[], kueri: URLSearchParams }} */
function bacaHash() {
  const mentah = location.hash.replace(/^#\/?/, '');
  const [path = '', q = ''] = mentah.split('?');
  const [id = '', ...param] = path.split('/').filter(Boolean).map((x) => decodeURIComponent(x));
  return { id, param, kueri: new URLSearchParams(q) };
}

/** @param {string} hash */
const pergi = (hash) => {
  if (location.hash === hash) void render();
  else location.hash = hash;
};

let urutRender = 0;

async function render() {
  if (!sesi) return;
  const { id, param, kueri } = bacaHash();
  const izin = menuUntuk(sesi);
  if (!id) return void history.replaceState(null, '', `#/${layarAwal(sesi)}`), void render();
  const main = /** @type {HTMLElement} */ (document.getElementById('utama'));
  const modul = MODUL[id];
  for (const a of document.querySelectorAll('.nav a')) {
    const aktif = /** @type {HTMLAnchorElement} */ (a).dataset.layar === id;
    a.classList.toggle('aktif', aktif);
    if (aktif) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  document.body.classList.remove('menu-terbuka');
  const nomor = ++urutRender;
  if (!modul) return void ganti(main, kosong('Layar tidak dikenal', 'Pilih layar dari menu.'));
  if (!izin.some((l) => l.id === id)) {
    return void ganti(main, h('div', { class: 'kotak-galat', role: 'alert' }, h('strong', { class: 'kotak-galat-judul' }, 'Tidak berhak'),
      h('p', null, 'Peran Anda tidak membuka layar ini.'), h('a', { href: `#/${layarAwal(sesi)}`, class: 'tombol tombol-biasa' }, 'Ke layar awal')));
  }
  const judul = LAYAR.find((l) => l.id === id)?.judul ?? 'GB';
  document.title = `${judul} · Gudang Besar`;
  const wadah = h('div', { class: 'layar', dataset: { layar: id } });
  ganti(main, wadah);
  /** @type {KonteksLayar} */
  const kx = { api, sesi, induk: indukCache, umumkan, pergi, param, kueri, muatUlang: () => void render() };
  try {
    await modul.tampil(kx, wadah);
  } catch (e) {
    if (nomor === urutRender) ganti(wadah, blokGalat(e, { muatUlang: () => void render() }));
  }
  if (nomor === urutRender) /** @type {HTMLElement | null} */ (wadah.querySelector('.judul-layar'))?.focus({ preventScroll: true });
}

const NAMA_PERAN = { SG: 'Staf gudang', KG: 'Kepala gudang', AP: 'Admin/purchasing', OW: 'Owner' };

/** @param {string} id */
const inisial = (id) => id.replace(/[^a-z0-9]+/gi, ' ').trim().split(' ').map((x) => x[0] ?? '').join('').slice(0, 2).toUpperCase() || 'GB';

/** Keluar: hapus sesi server, catatan perangkat, dan tembolok. */
async function keluar() {
  try {
    await api.hapus(jalur`/sesi`);
  } catch (e) {
    if (!(e instanceof GalatApi)) throw e;
  }
  sesi = null;
  aturPenggunaCatatan(null);
  indukCache.lupakan();
  layarMasuk();
}

function kerangka() {
  if (!sesi) return;
  aturPenggunaCatatan(sesi.pengguna_id);
  const s = sesi;
  const tKeluar = tombol('Keluar', { jenis: 'hantu', kecil: true, onClick: () => void keluar() });
  const nav = h('nav', { class: 'samping', id: 'nav', 'aria-label': 'Menu layar' },
    h('div', { class: 'samping-kepala' }, h('a', { href: '#/' + layarAwal(s), class: 'merek' }, 'Gudang Besar'), h('span', { class: 'merek-sub' }, s.lokasi_id ? 'Lokasi ' + s.lokasi_id : 'Semua lokasi')),
    h('div', { class: 'nav' }, grupMenu(s).map((g, i) => h('div', { class: 'nav-grup' }, i ? h('h2', null, g.grup) : null,
      h('ul', null, g.layar.map((l) => h('li', null, h('a', { href: '#/' + l.id, dataset: { layar: l.id }, title: l.ringkas }, l.judul))))))),
    h('div', { class: 'samping-pengguna' },
      h('span', { class: 'chip-inisial', 'aria-hidden': 'true' }, inisial(s.pengguna_id)),
      h('span', { class: 'pengguna-teks' }, h('strong', null, s.pengguna_id), h('span', null, s.peran.map((p) => /** @type {Record<string, string>} */ (NAMA_PERAN)[p] ?? p).join(', ') || 'tanpa peran')),
      tKeluar));
  const tMenu = h('button', { type: 'button', class: 'tombol-menu', 'aria-controls': 'nav', 'aria-expanded': 'false' }, h('span', { class: 'garis', 'aria-hidden': 'true' }), 'Menu');
  tMenu.addEventListener('click', () => {
    const buka = document.body.classList.toggle('menu-terbuka');
    tMenu.setAttribute('aria-expanded', String(buka));
  });
  ganti(akar,
    h('a', { href: '#utama', class: 'lewati' }, 'Lewati ke isi'),
    h('header', { class: 'bilah' }, tMenu, h('span', { class: 'merek' }, 'Gudang Besar'), h('span', { class: 'chip-inisial', title: s.pengguna_id }, inisial(s.pengguna_id))),
    h('div', { class: 'tubuh' }, nav, h('main', { id: 'utama', tabindex: '-1' })));
  void render();
}

function layarMasuk() {
  document.title = 'Masuk · Gudang Besar';
  ganti(akar, h('main', { class: 'halaman-masuk', id: 'utama' },
    h('div', { class: 'kartu-masuk' },
      h('div', { class: 'merek besar' }, 'Gudang Besar'),
      h('h1', null, 'Masuk'),
      formMasuk(api, { onMasuk: (s) => { sesi = s; kerangka(); } }))));
  /** @type {HTMLElement | null} */ (akar.querySelector('input'))?.focus();
}

async function mulai() {
  ganti(akar, h('main', { class: 'halaman-masuk' }, memuat('Memeriksa sesi…')));
  try {
    sesi = await api.get(jalur`/sesi`);
    kerangka();
  } catch (e) {
    if (e instanceof GalatApi && e.kode === 'SESI') layarMasuk();
    else ganti(akar, h('main', { class: 'halaman-masuk' }, blokGalat(e, { ulangi: () => void mulai(), muatUlang: () => void mulai() })));
  }
}

window.addEventListener('hashchange', () => void render());
void mulai();
