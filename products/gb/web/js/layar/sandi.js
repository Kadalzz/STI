// @ts-check
/**
 * Ganti sandi sendiri: `POST /sesi/sandi` {sandi_lama, sandi_baru}. Sandi lama salah = 403 IZIN
 * (bukan sesi habis). Rute belum aktif (404/501) → pesan jelas, fitur tetap tampil.
 */
import { GalatApi } from '../klien.js';
import { ganti, h } from '../dom.js';
import { blokGalat, catatan, kepalaLayar, masukan, medan, tandaiGalat, tombol } from '../komponen.js';
import { badanGantiSandi } from '../logika/badan.js';
import { jalur } from '../logika/jalur.js';

/** @param {import('../komponen.js').KonteksLayar} kx @param {HTMLElement} wadah */
export function tampil(kx, wadah) {
  const lama = masukan({ jenis: 'password', autocomplete: 'current-password' });
  const baru = masukan({ jenis: 'password', autocomplete: 'new-password' });
  const ulangi = masukan({ jenis: 'password', autocomplete: 'new-password' });
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol('Ganti sandi', { jenis: 'utama', type: 'submit' });
  const form = h('form', { class: 'form kartu', novalidate: true },
    medan('Sandi lama', lama, { nama: 'sandi_lama', wajib: true }),
    medan('Sandi baru', baru, { nama: 'sandi_baru', wajib: true, bantuan: 'Minimal 8 karakter.' }),
    medan('Ulangi sandi baru', ulangi, { nama: 'ulangi', wajib: true }),
    status, h('div', { class: 'baris-tombol' }, simpan));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    ganti(status);
    const hb = badanGantiSandi({ sandi_lama: lama.value, sandi_baru: baru.value, ulangi: ulangi.value });
    if (!hb.ok) return void tandaiGalat(form, hb.galat);
    tandaiGalat(form, {});
    simpan.disabled = true;
    try {
      await kx.api.post(jalur`/sesi/sandi`, hb.badan);
      form.reset();
      ganti(status, catatan('Sandi berhasil diganti. Sesi ini tetap berlaku.', 'info'));
      kx.umumkan('Sandi diganti.', 'sukses');
    } catch (err) {
      if (err instanceof GalatApi && err.kode === 'IZIN') tandaiGalat(form, { sandi_lama: 'sandi lama salah' });
      else if (err instanceof GalatApi && (err.kode === 'BELUM_ADA' || err.status === 404 || err.status === 501 || err.kode === 'TIDAK_ADA')) {
        ganti(status, h('div', { class: 'kotak-galat peringatan', role: 'alert' }, h('strong', { class: 'kotak-galat-judul' }, 'Ganti sandi belum tersedia di server'),
          h('p', null, 'Server belum menyediakan rute ganti sandi. Sementara ini minta Owner mereset sandi Anda lewat layar Pengguna dan peran.')));
      } else ganti(status, blokGalat(err));
    } finally {
      simpan.disabled = false;
    }
  });
  wadah.append(kepalaLayar('Ganti sandi', `Masuk sebagai ${kx.sesi.pengguna_id}`), form);
}
