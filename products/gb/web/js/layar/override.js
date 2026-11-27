// @ts-check
/**
 * Override kunci (KG atas dokumen SG; OW atas dokumen KG): dokumen `penerimaan`/`waste` yang
 * ditolak TANGGAL_TERKUNCI disimpan ulang lewat `POST /override-kunci` dengan isi persis sama
 * (server mencocokkan hash audit penolakan) dan alasan wajib. API belum punya daftar dokumen
 * tertolak: dokumen dibawa lewat kode salin-tempel (antrean perangkat hanya untuk pengguna yang
 * sama; catatan dihapus saat pengguna berganti). Harga tidak pernah disimpan di perangkat: total
 * faktur penerimaan diketik ulang dari faktur kertas saat menyetujui.
 */
import { kodeOverride, lengkapiHargaFaktur, uraiKodeOverride } from '../logika/turunan.js';
import { catat, daftarCatatan, hapusCatatan } from '../catatan-lokal.js';
import { ganti, h } from '../dom.js';
import { area, blokGalat, catatan, dialogAlasan, kepalaLayar, kosong, masukan, masukanAngka, medan, seksi, tabel, tandaiGalat, tombol } from '../komponen.js';
import { formatAngka } from '../logika/angka.js';
import { jalur } from '../logika/jalur.js';
import { formatTanggal, formatWaktu } from '../logika/waktu.js';

/** @typedef {import('../komponen.js').KonteksLayar} KonteksLayar */



/**
 * Simpan dokumen tertolak ke antrean override perangkat ini.
 * @param {'penerimaan' | 'waste'} jenis @param {Record<string, unknown>} isi @param {string} pembuat @param {string} ringkas
 */
export function simpanUntukOverride(jenis, isi, pembuat, ringkas) {
  catat('override', { uuid: String(isi.uuid), ringkas, oleh: pembuat, data: { jenis, isi } });
}

/**
 * Setelah TANGGAL_TERKUNCI: simpan ke antrean; yang berhak override dibawa ke layar override,
 * yang tidak diberi kode untuk diteruskan ke atasan.
 * @param {KonteksLayar} kx @param {'penerimaan' | 'waste'} jenis @param {Record<string, unknown>} isi @param {string} ringkas
 */
export function tawarkanOverride(kx, jenis, isi, ringkas) {
  // Override harus oleh atasan (pengguna lain), jadi kode selalu ditampilkan untuk diteruskan.
  simpanUntukOverride(jenis, isi, kx.sesi.pengguna_id, ringkas);
  const kode = area({ nilai: kodeOverride(jenis, isi, kx.sesi.pengguna_id), baris: 5 });
  kode.readOnly = true;
  const d = h('dialog', { class: 'dialog' }, h('div', { class: 'isi-dialog' },
    h('h2', null, 'Perlu override kunci'),
    h('p', null, 'Kirim kode berikut ke atasan (KG untuk dokumen SG, Owner untuk dokumen KG). Kode tidak memuat harga; untuk penerimaan, atasan mengetik ulang total faktur dari faktur kertas.'),
    medan('Kode dokumen', kode),
    h('div', { class: 'baris-tombol' },
      tombol('Salin kode', { onClick: () => { kode.select(); void navigator.clipboard?.writeText(kode.value).catch(() => undefined); } }),
      tombol('Tutup', { jenis: 'utama', onClick: () => { d.close(); d.remove(); } }))));
  document.body.append(d);
  d.showModal();
}

/** @param {KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  await kx.induk.bahan().catch(() => []);
  const daftar = h('div');
  const gambar = () => {
    const c = daftarCatatan('override');
    ganti(daftar, c.length ? tabel({
      sesi: kx.sesi, keterangan: 'Dokumen tertolak tanggal terkunci', baris: c,
      kolom: [
        { kunci: 'data', judul: 'Jenis', format: (v) => (v?.jenis === 'waste' ? 'Waste' : 'Penerimaan') },
        { kunci: 'ringkas', judul: 'Dokumen' },
        { kunci: 'oleh', judul: 'Pembuat' },
        { kunci: 'data', judul: 'Tanggal dokumen', format: (v) => formatTanggal(v?.isi?.tanggal_bisnis) },
        { kunci: 'pada', judul: 'Ditolak', format: (v) => formatWaktu(v) },
      ],
      aksi: (b) => h('span', { class: 'baris-tombol' },
        b.oleh === kx.sesi.pengguna_id ? h('span', { class: 'meta' }, 'Dokumen Anda: perlu atasan') : tombol('Setujui override', { jenis: 'utama', kecil: true, onClick: () => (b.data.jenis === 'penerimaan' ? formHarga(b.data.isi, b.uuid) : void setujui('waste', b.data.isi, b.uuid)) }),
        tombol('Buang', { jenis: 'hantu', kecil: true, onClick: () => { hapusCatatan('override', b.uuid); gambar(); } })),
    }) : kosong('Tidak ada dokumen dalam antrean', 'Tempel kode dokumen dari pembuatnya di bawah.'));
  };
  const status = h('div', { 'aria-live': 'polite' });

  /** @param {'penerimaan' | 'waste'} jenis @param {Record<string, unknown>} isi @param {string} uuid */
  async function setujui(jenis, isi, uuid) {
    const alasan = await dialogAlasan({ judul: 'Setujui override kunci', pesan: 'Dokumen disimpan dengan tanggal aslinya; mutasi masuk periode berjalan dan tercatat di audit.', alasan: 'wajib', tombolYa: 'Setujui override' });
    if (alasan === null) return;
    ganti(status);
    try {
      const r = await kx.api.post(jalur`/override-kunci`, { jenis, isi, alasan });
      hapusCatatan('override', uuid);
      kx.umumkan(`Override disetujui${r?.nomor ? `: ${jenis} #${r.nomor}` : ''}.`, 'sukses');
      gambar();
    } catch (e) {
      ganti(status, blokGalat(e, { muatUlang: gambar, kx: { namaBahan: kx.induk.namaBahan } }));
    }
  }

  /** Penerimaan: total faktur per butir diketik ulang, lalu setujui. @param {Record<string, any>} isi @param {string} uuid */
  function formHarga(isi, uuid) {
    /** @type {any[]} */
    const item = isi.item ?? [];
    const input = item.map(() => masukanAngka({ maksDesimal: 0 }));
    const alasan = masukan();
    const form = h('form', { class: 'form kartu', novalidate: true },
      h('h2', null, `Override penerimaan ${String(isi.nomor_faktur ?? '')}`),
      catatan('Ketik total per butir persis seperti di faktur vendor. Isi harus sama dengan dokumen yang ditolak; bila berbeda server menolak (KONFLIK_ISI).'),
      ...item.map((it, i) => medan(`${kx.induk.namaBahan(it.bahan_id)} · ${formatAngka(it.jumlah)} ${it.satuan_id ?? ''} — total faktur (Rp)`, input[i].el, { nama: `harga.${i}`, wajib: true })),
      medan('Alasan override', alasan, { nama: 'alasan', wajib: true }),
      h('div', { class: 'baris-tombol' }, tombol('Batal', { jenis: 'hantu', onClick: () => ganti(status) }), tombol('Setujui override', { jenis: 'utama', type: 'submit' })));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const hb = lengkapiHargaFaktur(isi, input.map((x) => x.input.value));
      /** @type {Record<string, string>} */
      const g = hb.ok ? {} : { ...hb.galat };
      if (!alasan.value.trim()) g.alasan = 'alasan wajib';
      if (!hb.ok || Object.keys(g).length) return void tandaiGalat(form, g);
      tandaiGalat(form, {});
      try {
        const r = await kx.api.post(jalur`/override-kunci`, { jenis: 'penerimaan', isi: hb.isi, alasan: alasan.value.trim() });
        hapusCatatan('override', uuid);
        ganti(status);
        kx.umumkan(`Override disetujui${r?.nomor ? `: penerimaan #${r.nomor}` : ''}.`, 'sukses');
        gambar();
      } catch (err) {
        form.append(blokGalat(err, { kx: { namaBahan: kx.induk.namaBahan } }));
      }
    });
    ganti(status, form);
  }

  const kode = area({ baris: 4, placeholder: '{"jenis":"waste","pembuat":"...","isi":{...}}' });
  const galat = h('p', { class: 'galat-medan', role: 'alert' });
  const tempel = tombol('Tambahkan ke antrean', {
    onClick: () => {
      const v = uraiKodeOverride(kode.value.trim());
      if (!v) return void (galat.textContent = 'Kode tidak sah.');
      galat.textContent = '';
      simpanUntukOverride(v.jenis, v.isi, v.pembuat, `${v.jenis} ${String(v.isi.uuid).slice(0, 8)}`);
      kode.value = '';
      gambar();
    },
  });
  gambar();
  wadah.append(
    kepalaLayar('Override kunci', 'KG menyetujui dokumen SG; Owner menyetujui dokumen KG. Alasan wajib.'),
    catatan('Daftar dokumen tertolak belum tersedia dari API: tempel kode dokumen dari pembuatnya. Harga tidak disimpan di perangkat.', 'peringatan'),
    status, daftar,
    seksi('Tempel kode dokumen', medan('Kode', kode), galat, h('div', { class: 'baris-tombol' }, tempel)));
}
