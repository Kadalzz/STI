// @ts-check
/**
 * Laporan (KG, AP, OW; pengguna aktif OW): stok per periode, mutasi per jenis, nilai
 * informatif (R4), waste per pengguna, pengguna aktif bulanan. Unduh CSV. 501 = titik
 * sambung laporan belum dipasang di server.
 */
import { periodeBerjalan } from '../logika/turunan.js';
import { h } from '../dom.js';
import { catatan, kepalaLayar, kosong, lencana, masukan, medan, muatKe, pilih, seksi, tabel, tombol, tombolUnduh } from '../komponen.js';
import { formatAngka, formatRupiah } from '../logika/angka.js';
import { denganKueri, jalur } from '../logika/jalur.js';
import { aksesPusat, boleh, kolomNilai, lokasiSesi } from '../logika/menu.js';
import { formatWaktu, tanggalWib } from '../logika/waktu.js';
import { tabPil } from './induk.js';

/** @typedef {import('../komponen.js').KonteksLayar} KonteksLayar */

const JENIS = [
  { id: 'stok', judul: 'Stok per periode', aksi: 'laporan.stok', jalur: () => jalur`/laporan/stok`, kueri: 'periode' },
  { id: 'nilai', judul: 'Nilai persediaan', aksi: 'laporan.nilai', jalur: () => jalur`/laporan/nilai`, kueri: 'lokasi' },
  { id: 'waste', judul: 'Waste per pengguna', aksi: 'laporan.waste_pengguna', jalur: () => jalur`/laporan/waste-per-pengguna`, kueri: 'periode' },
  { id: 'aktif', judul: 'Pengguna aktif', aksi: 'laporan.pengguna_aktif', jalur: () => jalur`/laporan/pengguna-aktif`, kueri: 'bulan' },
];


/** @param {KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  // Waste per pengguna dan mutasi per jenis hanya untuk akses pusat (server 403 bagi lokasi lain).
  const ada = JENIS.filter((j) => boleh(kx.sesi, j.aksi) && (j.id !== 'waste' || aksesPusat(kx.sesi)));
  const aktif = ada.find((j) => j.id === kx.kueri.get('jenis')) ?? ada[0];
  if (!aktif) return void wadah.append(kosong('Tidak ada laporan untuk peran Anda'));
  const hari = tanggalWib(new Date());
  const periode = masukan({ jenis: 'month', nilai: kx.kueri.get('periode') ?? (aktif.kueri === 'bulan' ? hari.slice(0, 7) : periodeBerjalan(hari)) });
  const lokasi = pilih({ opsi: [{ nilai: lokasiSesi(kx.sesi), teks: lokasiSesi(kx.sesi) }], nilai: lokasiSesi(kx.sesi), kosong: null });
  const perJenis = pilih({ opsi: [{ nilai: '', teks: 'Per bahan' }, ...(aksesPusat(kx.sesi) ? [{ nilai: 'jenis', teks: 'Mutasi per jenis' }] : [])], nilai: aksesPusat(kx.sesi) ? kx.kueri.get('per') ?? '' : '', kosong: null });
  const kueri = aktif.kueri === 'lokasi' ? { lokasi_id: lokasi.value }
    : aktif.kueri === 'bulan' ? { bulan: periode.value } : { periode: periode.value, per: aktif.id === 'stok' ? perJenis.value : null, lokasi_id: aktif.id === 'stok' ? lokasi.value : null };
  const jalurData = denganKueri(aktif.jalur(), kueri);
  const form = h('form', { class: 'form saring', novalidate: true },
    h('div', { class: 'kisi' },
      aktif.kueri !== 'lokasi' ? medan(aktif.kueri === 'bulan' ? 'Bulan' : 'Periode stok (YYYY-MM, berakhir tgl 25)', periode) : null,
      aktif.kueri !== 'bulan' ? medan('Lokasi', lokasi) : null,
      aktif.id === 'stok' ? medan('Tampilan', perJenis) : null),
    h('div', { class: 'baris-tombol' }, tombol('Tampilkan', { jenis: 'utama', type: 'submit' })));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const p = new URLSearchParams({ jenis: aktif.id });
    if (aktif.kueri !== 'lokasi' && periode.value) p.set('periode', periode.value);
    if (aktif.kueri !== 'bulan' && lokasi.value.trim()) p.set('lokasi_id', lokasi.value.trim());
    if (aktif.id === 'stok' && perJenis.value) p.set('per', perJenis.value);
    kx.pergi(`#/laporan?${p}`);
  });
  const isi = h('div');
  wadah.append(kepalaLayar('Laporan', 'Unduh CSV memakai kolom yang sama dengan tabel.', tombolUnduh(kx, denganKueri(jalurData, { format: 'csv' }), 'Ekspor CSV')),
    tabPil(ada.map((j) => [j.id, j.judul]), aktif.id, (id) => kx.pergi(`#/laporan?jenis=${id}`)), form, isi);
  await kx.induk.bahan().catch(() => []);
  await muatKe(isi, () => kx.api.get(jalurData), (r) => {
    /** @type {string[]} */
    const kolom = Array.isArray(r.kolom) ? r.kolom : Object.keys(r.baris?.[0] ?? {});
    /** @type {any[]} */
    const baris = r.baris ?? [];
    const rupiah = (/** @type {string} */ k) => kolomNilai(k) && k !== 'harga_versi';
    return [
      r.label === 'informatif' ? catatan(`Nilai informatif: saldo × harga efektif saat ${formatWaktu(r.saat)} (R4), bukan nilai buku.`) : null,
      ...(r.catatan ?? []).map((/** @type {string} */ c) => catatan(c)),
      seksi(r.judul ?? aktif.judul, baris.length ? tabel({
        sesi: kx.sesi, keterangan: r.judul ?? aktif.judul, baris,
        kolom: kolom.map((k) => ({
          kunci: k, judul: k.replace(/_/g, ' '), angka: rupiah(k) || /^(awal|masuk|keluar|akhir|jumlah|saldo|dokumen|aksi|baris|par|ideal|saran)$/.test(k),
          format: (/** @type {any} */ v) => (rupiah(k) ? formatRupiah(v) : /^(awal|masuk|keluar|akhir|jumlah|saldo|par|ideal|saran)$/.test(k) ? formatAngka(v) : /^(pertama|terakhir)$/.test(k) ? formatWaktu(v) : v),
        })),
      }) : kosong('Periode tanpa data')),
      r.total_rp ? h('p', { class: 'total' }, 'Total ', h('strong', null, formatRupiah(r.total_rp)), ' ', lencana('informatif', 'info')) : null,
    ].filter(Boolean);
  });
}
