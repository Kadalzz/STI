// @ts-check
/**
 * Pengguna dan peran (OW): tambah pengguna, ubah (nama, lokasi, aktif, reset sandi), beri/cabut
 * peran, audit. Daftar dari `GET /pengguna`. Minimal satu OW aktif ditegakkan server (409).
 */
import { ganti, h } from '../dom.js';
import {
  blokGalat, catatan, centang, kepalaLayar, lencana, masukan, medan, muatKe, pengendaliSimpan, pilih, seksi, tabel, tandaiGalat, tombol,
} from '../komponen.js';
import { badanPenggunaBaru, cekLokasiOwner, PERAN, POLA_PENGGUNA_ID } from '../logika/badan.js';

/** Pengguna dari `GET /pengguna` (untuk cek Owner tak berlokasi sebelum kirim). @type {Map<string, { peran: string[], lokasi_id: string | null }>} */
const dikenal = new Map();
import { denganKueri, jalur } from '../logika/jalur.js';
import { boleh } from '../logika/menu.js';
import { formatWaktu } from '../logika/waktu.js';

/** @typedef {import('../komponen.js').KonteksLayar} KonteksLayar */

const NAMA_PERAN = { SG: 'Staf gudang', KG: 'Kepala gudang', AP: 'Admin/purchasing', OW: 'Owner' };

/** @param {KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  wadah.append(kepalaLayar('Pengguna dan peran', 'Kelola pengguna, peran, dan lihat audit. Minimal satu Owner aktif.'));
  const ubah = boleh(kx.sesi, 'pengguna.kelola') ? formUbah(kx) : null;
  const peran = boleh(kx.sesi, 'peran.ubah') ? formPeran(kx) : null;
  if (boleh(kx.sesi, 'pengguna.kelola')) {
    const daftar = h('div');
    wadah.append(seksi('Pengguna', daftar));
    await muatKe(daftar, () => kx.api.get(jalur`/pengguna`).then((r) => { for (const x of r.baris ?? []) dikenal.set(x.pengguna_id, x); return r; }), (r) => tabel({
      sesi: kx.sesi, keterangan: 'Pengguna', baris: r.baris ?? [], kosong: 'Belum ada pengguna',
      kolom: [
        { kunci: 'pengguna_id', judul: 'Id', kelas: 'kode' }, { kunci: 'nama', judul: 'Nama' },
        { kunci: 'peran', judul: 'Peran', format: (v) => ((v ?? []).length ? h('span', { class: 'baris-lencana' }, (v ?? []).map((/** @type {string} */ p) => lencana(`${p} · ${/** @type {Record<string, string>} */ (NAMA_PERAN)[p] ?? p}`, p === 'OW' ? 'brand' : 'info'))) : lencana('tanpa peran', 'peringatan')) },
        { kunci: 'lokasi_id', judul: 'Lokasi', format: (v) => v ?? 'semua' },
        { kunci: 'aktif', judul: 'Status', format: (v) => lencana(v ? 'Aktif' : 'Nonaktif', v ? 'sukses' : 'netral') },
      ],
      aksi: (b) => tombol('Kelola', { kecil: true, onClick: () => { ubah?.pilih(b.pengguna_id); peran?.pilih(b.pengguna_id); (ubah ?? peran)?.el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }),
    }));
    wadah.append(formBaru(kx));
  }
  if (ubah) wadah.append(ubah.el);
  if (peran) wadah.append(peran.el);
  if (boleh(kx.sesi, 'audit.lihat')) wadah.append(await audit(kx));
}

/** @param {KonteksLayar} kx */
function formBaru(kx) {
  const id = masukan({ autocomplete: 'off' });
  const nama = masukan();
  const sandi = masukan({ jenis: 'password', autocomplete: 'new-password' });
  const lokasi = masukan({ placeholder: 'kosong = semua lokasi' });
  const peran = PERAN.map((p) => ({ p, c: centang(`${p} · ${NAMA_PERAN[p]}`) }));
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol('Tambah pengguna', { jenis: 'utama', type: 'submit' });
  const form = h('form', { class: 'form kartu', novalidate: true },
    h('div', { class: 'kisi' }, medan('Id pengguna', id, { nama: 'pengguna_id', wajib: true, bantuan: 'huruf kecil, angka, _ atau -' }), medan('Nama', nama, { nama: 'nama', wajib: true }),
      medan('Sandi awal', sandi, { nama: 'sandi', wajib: true, bantuan: 'Minimal 8 karakter; minta pengguna menggantinya.' }), medan('Lokasi', lokasi, { nama: 'lokasi_id' })),
    h('fieldset', { class: 'baris-centang' }, h('legend', null, 'Peran'), peran.map((x) => x.c.el)),
    status, h('div', { class: 'baris-tombol' }, simpan));
  pengendaliSimpan({
    akar: form, tombolSimpan: simpan, status, tanpaUuid: true,
    bangun: () => badanPenggunaBaru({ pengguna_id: id.value.trim(), nama: nama.value, sandi: sandi.value, lokasi_id: lokasi.value, peran: peran.filter((x) => x.c.input.checked).map((x) => x.p) }),
    kirim: (badan) => kx.api.post(jalur`/pengguna`, badan),
    sukses: (r) => { kx.umumkan(`Pengguna ${r.pengguna_id} ditambah (${(r.peran ?? []).join(', ') || 'tanpa peran'}).`, 'sukses'); form.reset(); },
  });
  return seksi('Tambah pengguna', form);
}

/** @param {KonteksLayar} kx */
function formUbah(kx) {
  const id = masukan();
  const nama = masukan({ placeholder: 'kosong = tidak diubah' });
  const lokasi = masukan({ placeholder: 'kosong = tidak diubah' });
  const aktif = pilih({ opsi: [{ nilai: 'true', teks: 'Aktifkan' }, { nilai: 'false', teks: 'Nonaktifkan' }], kosong: '— tidak diubah —' });
  const sandi = masukan({ jenis: 'password', autocomplete: 'new-password', placeholder: 'kosong = tidak diubah' });
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol('Simpan perubahan', { jenis: 'utama', type: 'submit' });
  const form = h('form', { class: 'form kartu', novalidate: true },
    h('div', { class: 'kisi' }, medan('Id pengguna', id, { nama: 'pengguna_id', wajib: true }), medan('Nama baru', nama, { nama: 'nama' }), medan('Lokasi', lokasi, { nama: 'lokasi_id' }),
      medan('Status', aktif, { nama: 'aktif' }), medan('Reset sandi', sandi, { nama: 'sandi', bantuan: 'Minimal 8 karakter.' })),
    status, h('div', { class: 'baris-tombol' }, simpan));
  pengendaliSimpan({
    akar: form, tombolSimpan: simpan, status, tanpaUuid: true,
    bangun: () => {
      /** @type {Record<string, string>} */
      const g = {};
      if (!POLA_PENGGUNA_ID.test(id.value.trim())) g.pengguna_id = 'id pengguna tidak sah';
      if (sandi.value && sandi.value.length < 8) g.sandi = 'minimal 8 karakter';
      /** @type {Record<string, unknown>} */
      const b = {};
      if (nama.value.trim()) b.nama = nama.value.trim();
      if (lokasi.value.trim()) b.lokasi_id = lokasi.value.trim();
      if (aktif.value) b.aktif = aktif.value === 'true';
      if (sandi.value) b.sandi = sandi.value;
      if (!Object.keys(b).length && !g.pengguna_id) g.nama = 'tidak ada yang diubah';
      const ow = cekLokasiOwner(dikenal.get(id.value.trim()), { lokasi_id: typeof b.lokasi_id === 'string' ? b.lokasi_id : undefined });
      if (ow) g.lokasi_id = ow;
      return Object.keys(g).length ? { ok: false, galat: g } : { ok: true, badan: b };
    },
    kirim: (badan) => kx.api.post(jalur`/pengguna/${id.value.trim()}`, badan),
    sukses: (r) => { kx.umumkan(`${r.pengguna_id}: ${(r.diubah ?? []).join(', ')} diubah.`, 'sukses'); form.reset(); },
  });
  return { el: seksi('Ubah pengguna', form), pilih: (/** @type {string} */ v) => { id.value = v; nama.focus(); } };
}

/** @param {KonteksLayar} kx */
function formPeran(kx) {
  const id = masukan();
  const peran = pilih({ opsi: PERAN.map((p) => ({ nilai: p, teks: `${p} · ${NAMA_PERAN[p]}` })), kosong: null });
  const aksi = pilih({ opsi: [{ nilai: 'beri', teks: 'Beri' }, { nilai: 'cabut', teks: 'Cabut' }], kosong: null });
  const alasan = masukan();
  const hasil = h('div', { 'aria-live': 'polite' });
  const simpan = tombol('Terapkan', { jenis: 'utama', type: 'submit' });
  const form = h('form', { class: 'form kartu', novalidate: true },
    h('div', { class: 'kisi' }, medan('Id pengguna', id, { nama: 'pengguna_id', wajib: true }), medan('Peran', peran), medan('Aksi', aksi), medan('Alasan', alasan)),
    catatan('Pencabutan berlaku seketika untuk sesi yang sedang berjalan.'), hasil, h('div', { class: 'baris-tombol' }, simpan));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!POLA_PENGGUNA_ID.test(id.value.trim())) return void tandaiGalat(form, { pengguna_id: 'id pengguna tidak sah' });
    tandaiGalat(form, {});
    simpan.disabled = true;
    try {
      const ow = aksi.value === 'beri' ? cekLokasiOwner(dikenal.get(id.value.trim()), { beriPeran: peran.value }) : null;
      if (ow) return void tandaiGalat(form, { pengguna_id: ow });
      const r = await kx.api.post(jalur`/pengguna/${id.value.trim()}/peran`, { peran: peran.value, aksi: aksi.value, ...(alasan.value.trim() ? { alasan: alasan.value.trim() } : {}) });
      ganti(hasil, h('p', { class: 'catatan catatan-sukses' }, `Peran aktif ${r.pengguna_id}: `, (r.peran ?? []).length ? r.peran.map((/** @type {string} */ p) => lencana(p, 'info')) : 'tidak ada'));
    } catch (err) {
      ganti(hasil, blokGalat(err));
    } finally {
      simpan.disabled = false;
    }
  });
  return { el: seksi('Beri atau cabut peran', form), pilih: (/** @type {string} */ v) => { id.value = v; } };
}

/** @param {KonteksLayar} kx */
async function audit(kx) {
  const pengguna = masukan({ nilai: kx.kueri.get('pengguna_id') ?? '' });
  const aksi = masukan({ nilai: kx.kueri.get('aksi') ?? '', placeholder: 'mis. peran.ubah' });
  const form = h('form', { class: 'form saring', novalidate: true }, h('div', { class: 'kisi' }, medan('Pengguna', pengguna), medan('Aksi', aksi)), h('div', { class: 'baris-tombol' }, tombol('Saring', { type: 'submit' })));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const p = new URLSearchParams();
    if (pengguna.value.trim()) p.set('pengguna_id', pengguna.value.trim());
    if (aksi.value.trim()) p.set('aksi', aksi.value.trim());
    kx.pergi(`#/pengguna?${p}`);
  });
  const isi = h('div');
  const s = seksi('Audit', catatan('Riwayat beri/cabut peran dan perubahan pengguna: saring aksi peran.ubah atau pengguna.kelola.'), form, isi);
  await muatKe(isi, () => kx.api.get(denganKueri(jalur`/audit`, { pengguna_id: pengguna.value.trim() || null, aksi: aksi.value.trim() || null, batas: 200 })), (r) => tabel({
    sesi: kx.sesi, keterangan: 'Audit', baris: r.baris ?? [], kosong: 'Tidak ada catatan audit',
    kolom: [
      { kunci: 'pada', judul: 'Waktu', format: (v) => formatWaktu(v) }, { kunci: 'pengguna_id', judul: 'Pengguna' }, { kunci: 'aksi', judul: 'Aksi', kelas: 'kode' },
      { kunci: 'objek', judul: 'Objek', format: (v) => (v ? String(v).slice(0, 36) : '–') },
      { kunci: 'hasil', judul: 'Hasil', format: (v, b) => lencana(`${v}${b.kode ? ` · ${b.kode}` : ''}`, v === 'diizinkan' ? 'sukses' : v === 'ditolak' ? 'peringatan' : 'bahaya') },
    ],
  }));
  return s;
}
