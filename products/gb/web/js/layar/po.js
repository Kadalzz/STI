// @ts-check
/**
 * PO dan penerimaan. PO: daftar per status (termasuk Ditolak/Batal), buat (AP/KG/OW),
 * setujui/tolak (OW ≠ pembuat), kirim/tutup (AP/KG/OW), batal (AP/OW). Penerimaan
 * (SG/KG): faktur, foto surat jalan, kedaluwarsa per lot; TANGGAL_TERKUNCI → override;
 * FOTO_TERTUNDA = peringatan. Koreksi faktur dan balik (KG ≠ pembuat, OW).
 */
import { ganti, h } from '../dom.js';
import {
  angka, catatan, daftarButir, kartuButir, kepalaLayar, kosong, lencana, masukan, masukanAngka, masukanFoto, medan, muatKe, nadaStatus, noDok,
  pengendaliSimpan, pilih, seksi, tabel, tombol, tombolTransisi, tombolUnduh,
} from '../komponen.js';
import { formatAngka, formatRupiah } from '../logika/angka.js';
import { badanPenerimaan, badanPo } from '../logika/badan.js';
import { denganKueri, jalur } from '../logika/jalur.js';
import { aksesPusat, boleh, lihatNilai } from '../logika/menu.js';
import { formatTanggal, tanggalWib } from '../logika/waktu.js';
import { pilihBahan, pilihDari } from '../pemilih.js';
import { tawarkanOverride } from './override.js';

/** @typedef {import('../komponen.js').KonteksLayar} KonteksLayar */

/** @type {Record<'setujui' | 'tolak' | 'kirim' | 'tutup' | 'batal', (u: string) => string>} */
const JALUR_PO = {
  setujui: (u) => jalur`/po/${u}/setujui`, tolak: (u) => jalur`/po/${u}/tolak`, kirim: (u) => jalur`/po/${u}/kirim`,
  tutup: (u) => jalur`/po/${u}/tutup`, batal: (u) => jalur`/po/${u}/batal`,
};

const STATUS_PO = ['Diajukan', 'Disetujui', 'Dikirim ke supplier', 'Diterima sebagian', 'Selesai', 'Ditolak', 'Batal'];

/** @param {KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const [mode, id] = kx.param;
  await kx.induk.bahan().catch(() => []);
  if (mode === 'terima' || mode === 'koreksi') return formPenerimaan(kx, wadah, mode, id ?? null);
  if (mode === 'baru') return formPo(kx, wadah);
  return daftarPo(kx, wadah);
}

/** @param {KonteksLayar} kx @param {HTMLElement} wadah */
async function daftarPo(kx, wadah) {
  const status = kx.kueri.get('status') ?? '';
  const saring = pilih({ opsi: STATUS_PO.map((s) => ({ nilai: s, teks: s })), nilai: status, kosong: 'Semua status', onChange: (v) => kx.pergi(`#/po${v ? `?status=${encodeURIComponent(v)}` : ''}`) });
  saring.setAttribute('aria-label', 'Saring status PO');
  const jalurDaftar = denganKueri(jalur`/po`, { status: status || null });
  const vendor = await kx.induk.muat('vendor').catch(() => []);
  const namaVendor = (/** @type {string} */ v) => vendor.find((x) => x.vendor_id === v)?.nama ?? v;
  const isi = h('div', { class: 'daftar-kartu' });
  wadah.append(kepalaLayar('PO dan penerimaan', 'Pesanan ke vendor gudang dan penerimaan barang.', saring,
    boleh(kx.sesi, 'po.buat') ? h('a', { class: 'tombol tombol-utama', href: '#/po/baru' }, '+ PO baru') : null,
    boleh(kx.sesi, 'penerimaan.simpan') ? h('a', { class: 'tombol tombol-biasa', href: '#/po/terima' }, 'Terima tanpa PO') : null,
    tombolUnduh(kx, denganKueri(jalurDaftar, { format: 'csv' }))), isi);
  await muatKe(isi, () => kx.api.get(jalurDaftar), (r) => {
    /** @type {any[]} */
    const baris = r.baris ?? [];
    if (!baris.length) return kosong(status ? `Tidak ada PO berstatus ${status}` : 'Belum ada PO');
    return baris.map((p) => {
      const aksi = [];
      const t = (/** @type {'setujui' | 'tolak' | 'kirim' | 'tutup' | 'batal'} */ x, /** @type {string} */ teks, /** @type {'wajib' | 'opsional'} */ alasan, bahaya = false) =>
        tombolTransisi(kx, { teks, alasan, bahaya, setelah: kx.muatUlang, jalur: JALUR_PO[x](p.uuid) });
      if (p.status === 'Diajukan' && boleh(kx.sesi, 'po.setujui') && p.dibuat_oleh !== kx.sesi.pengguna_id) aksi.push(t('setujui', 'Setujui', 'opsional'), t('tolak', 'Tolak', 'wajib', true));
      if (p.status === 'Disetujui' && boleh(kx.sesi, 'po.kirim')) aksi.push(t('kirim', 'Tandai dikirim ke supplier', 'opsional'));
      if (p.status === 'Diterima sebagian' && boleh(kx.sesi, 'po.tutup')) aksi.push(t('tutup', 'Tutup PO', 'wajib'));
      if (['Diajukan', 'Disetujui', 'Dikirim ke supplier'].includes(p.status) && boleh(kx.sesi, 'po.batal')) aksi.push(t('batal', 'Batalkan', 'wajib', true));
      if (['Disetujui', 'Dikirim ke supplier', 'Diterima sebagian'].includes(p.status) && boleh(kx.sesi, 'penerimaan.simpan')) {
        aksi.push(h('a', { class: 'tombol tombol-utama kecil', href: `#/po/terima/${p.uuid}` }, 'Terima barang'));
      }
      return h('article', { class: 'kartu kartu-dok' },
        h('header', { class: 'kartu-kepala' }, h('div', null, h('h2', null, namaVendor(p.vendor_id)), noDok(p)),
          h('div', { class: 'kanan' }, lencana(p.status ?? '–', nadaStatus(p.status)), p.rencana_datang ? h('span', { class: 'umur' }, `rencana ${formatTanggal(p.rencana_datang)}`) : null)),
        tabel({
          sesi: kx.sesi, padat: true, keterangan: 'Butir PO', baris: p.item ?? [],
          kolom: [
            { kunci: 'bahan_id', judul: 'Bahan', format: (v) => kx.induk.namaBahan(v) },
            { kunci: 'jumlah_beli', judul: 'Jumlah', angka: true, format: (v, b) => angka(v, b.satuan_id) },
            { kunci: 'harga_beli_rp', judul: 'Harga (Rp)', angka: true, nilai: true, format: (v) => formatRupiah(v) },
          ],
        }),
        lihatNilai(kx.sesi) && p.total_rp ? h('p', { class: 'total' }, 'Total ', h('strong', null, formatRupiah(p.total_rp))) : null,
        aksi.length ? h('footer', { class: 'baris-tombol' }, aksi) : null);
    });
  });
  if (boleh(kx.sesi, 'po.buat') && aksesPusat(kx.sesi)) {
    const saran = h('div');
    const jalurSaran = jalur`/po/saran`;
    wadah.append(seksi('Saran PO (par dan ideal)', h('div', { class: 'baris-tombol kanan' }, tombolUnduh(kx, denganKueri(jalurSaran, { format: 'csv' }), 'Ekspor saran')), saran));
    await muatKe(saran, () => kx.api.get(jalurSaran), (r) => [
      ...(r.catatan ?? []).map((/** @type {string} */ c) => catatan(c)),
      tabel({
        sesi: kx.sesi, keterangan: r.judul ?? 'Saran PO', baris: r.baris ?? [], kosong: 'Tidak ada bahan di bawah par',
        kolom: [
          { kunci: 'nama', judul: 'Bahan' },
          { kunci: 'saldo_tersedia', judul: 'Tersedia', angka: true, format: (v, b) => angka(v, b.satuan) },
          { kunci: 'po_terbuka', judul: 'PO terbuka', angka: true, format: (v, b) => angka(v, b.satuan) },
          { kunci: 'par', judul: 'Par', angka: true, format: (v, b) => angka(v, b.satuan) },
          { kunci: 'ideal', judul: 'Ideal', angka: true, format: (v, b) => angka(v, b.satuan) },
          { kunci: 'saran', judul: 'Saran beli', angka: true, format: (v, b) => h('strong', null, angka(v, b.satuan)) },
        ],
        aksi: () => h('a', { class: 'tombol tombol-biasa kecil', href: '#/po/baru' }, 'Buat PO'),
      }),
    ]);
  }
}

/** @param {KonteksLayar} kx @param {HTMLElement} wadah */
async function formPo(kx, wadah) {
  const bahan = await kx.induk.bahan();
  const vendor = await kx.induk.muat('vendor');
  const pVendor = pilihDari(vendor, { kunci: 'vendor_id', teks: (v) => `${v.nama} · ${v.kode ?? v.vendor_id}`, kosong: '— pilih vendor —', saring: (v) => v.kirim_ke === 'gudang' });
  const rencana = masukan({ jenis: 'date' });
  /** @typedef {{ bahan_id: string, jumlah: string, satuan_id: string, harga_beli_rp: string }} Butir */
  const butir = daftarButir({
    judul: 'Butir PO', awal: /** @type {Butir[]} */ ([{ bahan_id: '', jumlah: '', satuan_id: '', harga_beli_rp: '' }]),
    buat: () => ({ bahan_id: '', jumlah: '', satuan_id: '', harga_beli_rp: '' }),
    render: (it, i, hapus) => {
      const satuan = h('select');
      const isiSatuan = () => ganti(satuan, ...kx.induk.konversi(it.bahan_id).map((k) => h('option', { value: k.satuan_id, selected: k.satuan_id === it.satuan_id }, `${k.satuan_id}${k.faktor !== '1' ? ` (${formatAngka(k.faktor)})` : ''}`)));
      satuan.addEventListener('change', () => { it.satuan_id = satuan.value; });
      isiSatuan();
      return kartuButir(`Butir ${i + 1}`, hapus,
        medan('Bahan', pilihBahan(bahan, { nilai: it.bahan_id, onChange: (v) => { it.bahan_id = v; isiSatuan(); it.satuan_id = satuan.value; } }), { nama: `item.${i}.bahan_id`, wajib: true }),
        medan('Jumlah beli', masukanAngka({ nilai: it.jumlah, onInput: (v) => { it.jumlah = v; } }).el, { nama: `item.${i}.jumlah`, wajib: true }),
        medan('Satuan', satuan, { nama: `item.${i}.satuan_id` }),
        medan('Harga baris (Rp)', masukanAngka({ nilai: it.harga_beli_rp, maksDesimal: 0, onInput: (v) => { it.harga_beli_rp = v; } }).el, { nama: `item.${i}.harga_beli_rp`, wajib: true, bantuan: 'Total harga butir ini.' }));
    },
  });
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol('Ajukan PO', { jenis: 'utama', type: 'submit' });
  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'kisi' }, medan('Vendor (kirim ke gudang)', pVendor, { nama: 'vendor_id', wajib: true }), medan('Rencana datang', rencana, { nama: 'rencana_datang' })),
    butir.el, status, h('div', { class: 'baris-tombol' }, h('a', { href: '#/po', class: 'tombol tombol-hantu' }, 'Batal'), simpan));
  pengendaliSimpan({
    akar: form, tombolSimpan: simpan, status, muatUlang: kx.muatUlang, kx: () => ({ namaBahan: kx.induk.namaBahan }),
    bangun: () => badanPo({ vendor_id: pVendor.value, rencana_datang: rencana.value, item: butir.item.map((x) => ({ ...x, satuan_id: x.satuan_id || kx.induk.satuanDasar(x.bahan_id) })) }),
    kirim: (badan, id) => kx.api.post(jalur`/po`, { ...badan, uuid: id }),
    sukses: (r) => {
      kx.umumkan(`PO #${r.nomor} tersimpan: ${r.status}${r.total_rp ? `, total ${formatRupiah(r.total_rp)}` : ''}.`, 'sukses');
      kx.pergi('#/po');
    },
  });
  wadah.append(kepalaLayar('PO baru', 'PO di atas batas nominal menunggu persetujuan Owner.'), form);
}

/**
 * Penerimaan baru (dari PO atau tanpa PO) atau koreksi faktur (penerimaan baru memakai ulang lot).
 * @param {KonteksLayar} kx @param {HTMLElement} wadah @param {'terima' | 'koreksi'} mode @param {string | null} id
 */
async function formPenerimaan(kx, wadah, mode, id) {
  const bahan = await kx.induk.bahan();
  const [vendor, zona] = await Promise.all([kx.induk.muat('vendor'), kx.induk.muat('zona').catch(() => [])]);
  const hari = tanggalWib(new Date());
  /** @type {any} */
  let po = null;
  /** @type {any} */
  let asal = null;
  if (mode === 'terima' && id) po = ((await kx.api.get(jalur`/po?batas=1000`)).baris ?? []).find((/** @type {any} */ x) => x.uuid === id) ?? null;
  if (mode === 'koreksi' && id) asal = ((await kx.api.get(jalur`/penerimaan?batas=1000`)).baris ?? []).find((/** @type {any} */ x) => x.uuid === id) ?? null;
  const dasar = asal ?? {};
  const pVendor = pilihDari(vendor, { kunci: 'vendor_id', teks: (v) => `${v.nama} · ${v.kode ?? v.vendor_id}`, nilai: po?.vendor_id ?? dasar.vendor_id, kosong: '— pilih vendor —', saring: (v) => v.kirim_ke === 'gudang' });
  const faktur = masukan({ nilai: dasar.nomor_faktur });
  const tglFaktur = masukan({ jenis: 'date', nilai: dasar.tanggal_faktur ?? hari, maks: hari });
  const jatuhTempo = masukan({ jenis: 'date', nilai: dasar.jatuh_tempo ?? '' });
  const termin = masukanAngka({ nilai: dasar.termin_hari === null || dasar.termin_hari === undefined ? '' : String(dasar.termin_hari), maksDesimal: 0 });
  const tglBisnis = masukan({ jenis: 'date', nilai: dasar.tanggal_bisnis ?? hari, maks: hari });
  /** @type {string | null} */
  let foto = dasar.berkas_surat_jalan ?? null;
  /** @typedef {{ po_baris: number | null, bahan_id: string, jumlah: string, satuan_id: string, kedaluwarsa: string, zona_id: string, harga_faktur_rp: string }} Butir */
  /** @type {Butir[]} */
  const awal = po ? (po.item ?? []).map((/** @type {any} */ x) => ({
    po_baris: x.baris, bahan_id: x.bahan_id, jumlah: formatAngka(x.jumlah_beli, { maksDesimal: 6 }), satuan_id: x.satuan_id, kedaluwarsa: '',
    zona_id: kx.induk.cariBahan(x.bahan_id)?.zona_default ?? '', harga_faktur_rp: x.harga_beli_rp ? formatAngka(x.harga_beli_rp, { maksDesimal: 0 }) : '',
  })) : (dasar.item ?? []).map((/** @type {any} */ x) => ({ po_baris: x.po_baris ?? null, bahan_id: x.bahan_id, satuan_id: x.satuan_id, jumlah: formatAngka(x.jumlah ?? x.jumlah_asal, { maksDesimal: 6 }), harga_faktur_rp: formatAngka(x.harga_faktur_rp, { maksDesimal: 0 }), kedaluwarsa: x.kedaluwarsa ?? '', zona_id: x.zona_id ?? '' }));
  if (!awal.length) awal.push({ po_baris: null, bahan_id: '', jumlah: '', satuan_id: '', kedaluwarsa: '', zona_id: '', harga_faktur_rp: '' });
  const butir = daftarButir({
    judul: 'Barang diterima', awal, buat: () => ({ po_baris: null, bahan_id: '', jumlah: '', satuan_id: '', kedaluwarsa: '', zona_id: '', harga_faktur_rp: '' }),
    render: (it, i, hapus) => {
      const satuan = h('select');
      const isiSatuan = () => {
        ganti(satuan, ...kx.induk.konversi(it.bahan_id).map((k) => h('option', { value: k.satuan_id, selected: k.satuan_id === it.satuan_id }, k.satuan_id)));
        it.satuan_id = satuan.value;
      };
      satuan.addEventListener('change', () => { it.satuan_id = satuan.value; });
      isiSatuan();
      const b = kx.induk.cariBahan(it.bahan_id);
      return kartuButir(`Butir ${i + 1}${it.po_baris ? ` (PO baris ${it.po_baris})` : ''}`, hapus,
        medan('Bahan', pilihBahan(bahan, { nilai: it.bahan_id, onChange: (v) => { it.bahan_id = v; butir.gambar(); } }), { nama: `item.${i}.bahan_id`, wajib: true }),
        medan('Jumlah', masukanAngka({ nilai: it.jumlah, onInput: (v) => { it.jumlah = v; } }).el, { nama: `item.${i}.jumlah`, wajib: true }),
        medan('Satuan', satuan, { nama: `item.${i}.satuan_id` }),
        medan(`Kedaluwarsa${b?.berkedaluwarsa ? '' : ' (tidak wajib)'}`, masukan({ jenis: 'date', nilai: it.kedaluwarsa, onInput: (v) => { it.kedaluwarsa = v; } }), { nama: `item.${i}.kedaluwarsa`, wajib: !!b?.berkedaluwarsa }),
        medan('Zona', pilihDari(zona, { kunci: 'zona_id', teks: (z) => z.zona_id, nilai: it.zona_id, kosong: '— bawaan —', onChange: (v) => { it.zona_id = v; } })),
        medan('Total di faktur (Rp)', masukanAngka({ nilai: it.harga_faktur_rp, maksDesimal: 0, onInput: (v) => { it.harga_faktur_rp = v; } }).el, { nama: `item.${i}.harga_faktur_rp`, wajib: true, bantuan: 'Salin dari faktur vendor (total baris).' }));
    },
  });
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol(mode === 'koreksi' ? 'Simpan koreksi faktur' : 'Simpan penerimaan', { jenis: 'utama', type: 'submit' });
  const peringatanFaktur = h('div', { 'aria-live': 'polite' });
  const cekFaktur = async () => {
    if (!pVendor.value || !faktur.value.trim()) return void ganti(peringatanFaktur);
    try {
      const r = await kx.api.get(denganKueri(jalur`/penerimaan`, { vendor_id: pVendor.value, nomor_faktur: faktur.value.trim() }));
      /** @type {any[]} */
      const ganda = (r.baris ?? []).filter((/** @type {any} */ x) => x.aktif !== false && x.uuid !== id);
      ganti(peringatanFaktur, ganda.length ? catatan(`Faktur ganda: nomor ini sudah diterima untuk vendor yang sama (penerimaan ${ganda.map((x) => `#${x.nomor} ${formatTanggal(x.tanggal_bisnis)}`).join(', ')}). Pastikan bukan faktur yang sama.`, 'peringatan') : '');
    } catch {
      ganti(peringatanFaktur);
    }
  };
  faktur.addEventListener('change', () => void cekFaktur());
  pVendor.addEventListener('change', () => void cekFaktur());
  const form = h('form', { class: 'form', novalidate: true },
    po ? catatan(`Dari PO #${po.nomor} (${po.status}).`) : null,
    asal ? catatan('Koreksi faktur: penerimaan baru memakai lot yang sama, lalu penerimaan asal dibalik dalam satu transaksi.') : null,
    h('div', { class: 'kisi' },
      medan('Vendor', pVendor, { nama: 'vendor_id', wajib: true }),
      medan('Nomor faktur', faktur, { nama: 'nomor_faktur', wajib: true }),
      medan('Tanggal faktur', tglFaktur, { nama: 'tanggal_faktur', wajib: true }),
      medan('Jatuh tempo', jatuhTempo, { nama: 'jatuh_tempo', bantuan: 'Isi jatuh tempo atau termin.' }),
      medan('Termin (hari)', termin.el, { nama: 'termin_hari' }),
      medan('Tanggal terima', tglBisnis, { nama: 'tanggal_bisnis', bantuan: 'Boleh mundur; sebelum opname terakhir butuh override.' })),
    peringatanFaktur,
    masukanFoto(kx, { label: 'Foto surat jalan', nama: 'berkas_surat_jalan', onUbah: (v) => { foto = v; } }),
    butir.el, status, h('div', { class: 'baris-tombol' }, h('a', { href: '#/po', class: 'tombol tombol-hantu' }, 'Batal'), simpan));
  pengendaliSimpan({
    akar: form, tombolSimpan: simpan, status, muatUlang: kx.muatUlang, kx: () => ({ namaBahan: kx.induk.namaBahan }),
    bangun: () => badanPenerimaan({
      po_uuid: po?.uuid ?? dasar.po_uuid ?? '', vendor_id: pVendor.value, nomor_faktur: faktur.value, tanggal_faktur: tglFaktur.value,
      jatuh_tempo: jatuhTempo.value, termin_hari: termin.input.value, tanggal_bisnis: tglBisnis.value, berkas_surat_jalan: foto,
      item: butir.item.map((x) => ({ ...x, berkedaluwarsa: !!kx.induk.cariBahan(x.bahan_id)?.berkedaluwarsa })),
    }, hari),
    kirim: (badan, uuid) => (mode === 'koreksi' && id ? kx.api.post(jalur`/penerimaan/${id}/koreksi`, { ...badan, uuid }) : kx.api.post(jalur`/penerimaan`, { ...badan, uuid })),
    terkunci: (badan) => tawarkanOverride(kx, 'penerimaan', badan, `faktur ${String(badan.nomor_faktur)}`),
    sukses: (r) => {
      kx.umumkan(`${mode === 'koreksi' ? 'Koreksi' : 'Penerimaan'} tersimpan${r.nomor ? ` #${r.nomor}` : ''}${foto ? '' : ' (tanpa foto)'}.`, 'sukses');
      kx.pergi('#/po');
    },
  });
  wadah.append(kepalaLayar(mode === 'koreksi' ? 'Koreksi faktur' : 'Terima barang', mode === 'koreksi' ? `Penerimaan ${id?.slice(0, 8) ?? ''}` : 'Satu lot baru per butir di GB-01.'), form);
  if (mode === 'koreksi' && !asal) form.prepend(catatan('Penerimaan asal tidak ditemukan; isi ulang semua butir sesuai faktur yang benar.', 'peringatan'));
}
