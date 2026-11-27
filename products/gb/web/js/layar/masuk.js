// @ts-check
/** Formulir masuk (`POST /sesi`): dipakai halaman masuk dan dialog sesi habis. */
import { GalatApi } from '../klien.js';
import { ganti, h } from '../dom.js';
import { blokGalat, masukan, medan, tombol } from '../komponen.js';
import { jalur } from '../logika/jalur.js';

/**
 * @param {import('../klien.js').Klien} api
 * @param {{ onMasuk: (sesi: import('../logika/menu.js').Sesi) => void, idTetap?: string }} o
 */
export function formMasuk(api, o) {
  const id = masukan({ nama: 'pengguna_id', nilai: o.idTetap ?? '', autocomplete: 'username' });
  // Masuk ulang saat sesi habis: id dikunci agar permintaan tertunda tidak diulang atas nama orang lain.
  if (o.idTetap) id.readOnly = true;
  id.autocapitalize = 'none';
  id.spellcheck = false;
  const sandi = masukan({ nama: 'sandi', jenis: 'password', autocomplete: 'current-password' });
  const status = h('div', { class: 'status-form', 'aria-live': 'assertive' });
  const kirim = tombol('Masuk', { jenis: 'utama', type: 'submit' });
  const form = h('form', { class: 'form form-masuk', novalidate: true },
    medan('Id pengguna', id, { wajib: true }), medan('Sandi', sandi, { wajib: true }), status, kirim);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    ganti(status);
    if (!id.value.trim() || !sandi.value) {
      ganti(status, h('p', { class: 'galat-medan', role: 'alert' }, 'Isi id pengguna dan sandi.'));
      return;
    }
    kirim.disabled = true;
    kirim.textContent = 'Memeriksa…';
    try {
      const s = await api.post(jalur`/sesi`, { pengguna_id: id.value.trim(), sandi: sandi.value });
      sandi.value = '';
      o.onMasuk(s);
    } catch (err) {
      if (err instanceof GalatApi && err.kode === 'SESI') {
        ganti(status, h('div', { class: 'kotak-galat', role: 'alert' }, h('strong', { class: 'kotak-galat-judul' }, 'Id pengguna atau sandi salah'),
          h('p', null, 'Periksa lagi. Pengguna nonaktif juga tidak bisa masuk.')));
        sandi.select();
      } else ganti(status, blokGalat(err));
    } finally {
      kirim.disabled = false;
      kirim.textContent = 'Masuk';
    }
  });
  return form;
}
