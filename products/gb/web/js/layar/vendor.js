// @ts-check
/** Vendor (data induk berversi): lihat semua peran; AP/OW versi baru / nonaktif. */
import { ganti, h } from '../dom.js';
import { catatan, centang, kepalaLayar, lencana, masukan, masukanAngka, medan, muatKe, pengendaliSimpan, pilih, tabel, tombol, tombolUnduh } from '../komponen.js';
import { badanVendor } from '../logika/badan.js';
import { denganKueri, jalur } from '../logika/jalur.js';
import { boleh } from '../logika/menu.js';

/** @typedef {import('../komponen.js').KonteksLayar} KonteksLayar */

/** @param {KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const isi = h('div');
  const jalurData = jalur`/induk/vendor`;
  wadah.append(kepalaLayar('Vendor', 'Pemasok gudang dan outlet. Ubah = versi baru; kode vendor tetap.',
    tombolUnduh(kx, denganKueri(jalurData, { format: 'csv' }), 'Ekspor'),
    boleh(kx.sesi, 'induk.ubah') ? tombol('+ Vendor baru', { jenis: 'utama', onClick: () => ganti(isi, formVendor(kx, null, { setelah: kx.muatUlang })) }) : null), isi);
  await muatKe(isi, () => kx.api.get(jalurData), (r) => tabel({
    sesi: kx.sesi, keterangan: 'Vendor', baris: r.baris ?? [], kosong: 'Belum ada vendor',
    kolom: [
      { kunci: 'nama', judul: 'Nama' }, { kunci: 'kode', judul: 'Kode', kelas: 'kode' }, { kunci: 'npwp', judul: 'NPWP' },
      { kunci: 'kirim_ke', judul: 'Kirim ke', format: (v) => lencana(v, v === 'gudang' ? 'info' : 'netral') },
      { kunci: 'termin_default_hari', judul: 'Termin (hari)', angka: true }, { kunci: 'versi', judul: 'Versi', angka: true },
      { kunci: 'aktif', judul: 'Status', format: (v) => lencana(v ? 'Aktif' : 'Nonaktif', v ? 'sukses' : 'netral') },
    ],
    aksi: boleh(kx.sesi, 'induk.ubah') ? (b) => h('span', { class: 'baris-tombol' },
      tombol('Versi baru', { kecil: true, onClick: () => ganti(isi, formVendor(kx, b, { setelah: kx.muatUlang })) }),
      b.aktif ? tombol('Nonaktifkan', { kecil: true, jenis: 'hantu', onClick: () => ganti(isi, formVendor(kx, { ...b, aktif: false }, { setelah: kx.muatUlang })) }) : null) : undefined,
  }));
}

/**
 * @param {KonteksLayar} kx @param {any} awal @param {{ usulan_uuid?: string, setelah: () => void }} o
 */
export function formVendor(kx, awal, o) {
  const a = awal ?? {};
  const ada = !!a.vendor_id && !!a.versi;
  const id = masukan({ nilai: a.vendor_id ?? '' });
  id.readOnly = ada;
  const kode = masukan({ nilai: a.kode ?? '' });
  kode.readOnly = ada;
  const nama = masukan({ nilai: a.nama ?? '' });
  const npwp = masukan({ nilai: a.npwp ?? '' });
  const kirimKe = pilih({ opsi: [{ nilai: 'gudang', teks: 'Gudang' }, { nilai: 'outlet', teks: 'Outlet langsung' }], nilai: a.kirim_ke ?? 'gudang', kosong: null });
  const termin = masukanAngka({ nilai: String(a.termin_default_hari ?? '0'), maksDesimal: 0 });
  const aktif = centang('Aktif', { dicentang: a.aktif ?? true });
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol(ada ? 'Simpan versi baru' : 'Simpan vendor', { jenis: 'utama', type: 'submit' });
  const form = h('form', { class: 'form kartu', novalidate: true },
    h('h2', null, ada ? `Versi baru: ${a.nama}` : o.usulan_uuid ? 'Vendor dari usulan' : 'Vendor baru'),
    ada ? catatan('Kode dan id vendor tetap.') : null,
    h('div', { class: 'kisi' }, medan('Id vendor', id, { nama: 'vendor_id', wajib: true }), medan('Kode', kode, { nama: 'kode', bantuan: 'Kosong = sama dengan id.' }),
      medan('Nama', nama, { nama: 'nama', wajib: true }), medan('NPWP', npwp, { nama: 'npwp' }), medan('Kirim ke', kirimKe, { nama: 'kirim_ke' }),
      medan('Termin bawaan (hari)', termin.el, { nama: 'termin_default_hari' })),
    aktif.el, status, h('div', { class: 'baris-tombol' }, tombol('Batal', { jenis: 'hantu', onClick: o.setelah }), simpan));
  pengendaliSimpan({
    akar: form, tombolSimpan: simpan, status, muatUlang: o.setelah,
    bangun: () => badanVendor({
      vendor_id: id.value, kode: kode.value, nama: nama.value, npwp: npwp.value, kirim_ke: kirimKe.value,
      termin_default_hari: termin.input.value, aktif: aktif.input.checked, usulan_uuid: o.usulan_uuid ?? null,
    }),
    kirim: (badan, uuid) => kx.api.post(jalur`/induk/vendor`, { ...badan, uuid }),
    sukses: () => { kx.induk.lupakan(); kx.umumkan('Vendor tersimpan.', 'sukses'); o.setelah(); },
  });
  return form;
}
