// @ts-check
/**
 * Stok per lot (semua peran; SG tanpa nilai): per bahan, per lot dengan status kedaluwarsa,
 * DP terpisah, kartu stok per bahan/lot, filter kedaluwarsa, unduh CSV.
 */
import { ganti, h } from '../dom.js';
import { angka, kepalaLayar, kosong, lencana, masukan, medan, muatKe, pilih, seksi, tabel, tombol, tombolUnduh } from '../komponen.js';
import { formatRupiah } from '../logika/angka.js';
import { lokasiSesi } from '../logika/menu.js';
import { denganKueri, jalur } from '../logika/jalur.js';
import { formatTanggal, statusKedaluwarsa, tanggalWib } from '../logika/waktu.js';
import { pilihBahan } from '../pemilih.js';

/** @typedef {import('../komponen.js').KonteksLayar} KonteksLayar */

const LABEL_KDL = { tanpa: ['tanpa kdl', 'netral'], lewat: ['lewat', 'bahaya'], dekat: ['segera', 'peringatan'], aman: ['aman', 'sukses'] };

/** @param {KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const bahan = await kx.induk.bahan().catch(() => []);
  const tampilan = kx.kueri.get('tampil') ?? 'lot';
  const q = {
    lokasi_id: kx.kueri.get('lokasi_id') ?? '', bahan_id: kx.kueri.get('bahan_id') ?? '',
    kedaluwarsa_sampai: kx.kueri.get('kedaluwarsa_sampai') ?? '', lot_id: kx.kueri.get('lot_id') ?? '',
  };
  const hari = tanggalWib(new Date());
  /** @param {Record<string, string>} ubah */
  const ke = (ubah) => {
    const p = new URLSearchParams({ tampil: tampilan, ...q, ...ubah });
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    kx.pergi(`#/stok?${p}`);
  };
  const tab = h('div', { class: 'tab', role: 'tablist', 'aria-label': 'Tampilan stok' },
    [['lot', 'Per lot'], ['stok', 'Per bahan'], ['kartu', 'Kartu stok']].map(([id, teks]) => h('button', {
      type: 'button', role: 'tab', class: 'tab-tombol', 'aria-selected': String(tampilan === id), on: { click: () => ke({ tampil: String(id) }) },
    }, String(teks))));
  const lokasi = pilih({ opsi: [{ nilai: lokasiSesi(kx.sesi), teks: `${lokasiSesi(kx.sesi)} (gudang)` }, ...(kx.sesi.lokasi_id ? [] : [{ nilai: 'DP', teks: 'DP (dalam perjalanan)' }])], nilai: q.lokasi_id, kosong: kx.sesi.lokasi_id ? null : 'Semua lokasi' });
  const pBahan = pilihBahan(bahan, { nilai: q.bahan_id });
  pBahan.options[0] && (pBahan.options[0].textContent = 'Semua bahan');
  const sampai = masukan({ jenis: 'date', nilai: q.kedaluwarsa_sampai });
  const terapkan = tombol('Terapkan', { jenis: 'utama', type: 'submit' });
  const saring = h('form', { class: 'form saring', novalidate: true },
    h('div', { class: 'kisi' }, medan('Lokasi', lokasi), medan('Bahan', pBahan),
      tampilan === 'lot' ? medan('Kedaluwarsa sampai', sampai, { bantuan: 'Kosong = semua.' }) : null),
    h('div', { class: 'baris-tombol' },
      tampilan === 'lot' ? tombol('Kedaluwarsa ≤ 7 hari', { kecil: true, onClick: () => ke({ kedaluwarsa_sampai: tanggalTambah(hari, 7) }) }) : null,
      terapkan));
  saring.addEventListener('submit', (e) => {
    e.preventDefault();
    ke({ lokasi_id: lokasi.value, bahan_id: pBahan.value, kedaluwarsa_sampai: tampilan === 'lot' ? sampai.value : '' });
  });
  const isi = h('div');
  wadah.append(kepalaLayar('Stok per lot', 'Saldo per lokasi. DP = barang dalam perjalanan ke outlet, tidak termasuk saldo tersedia.'), tab, saring, isi);

  if (tampilan === 'kartu' && !q.bahan_id && !q.lot_id) return void ganti(isi, kosong('Pilih bahan untuk kartu stok', 'Kartu stok menampilkan semua mutasi bahan atau lot dengan saldo berjalan per lokasi.'));
  const jalurData = tampilan === 'stok' ? denganKueri(jalur`/stok/stok`, { lokasi_id: q.lokasi_id, bahan_id: q.bahan_id })
    : tampilan === 'kartu' ? denganKueri(jalur`/stok/kartu`, { lokasi_id: q.lokasi_id, bahan_id: q.bahan_id, lot_id: q.lot_id })
      : denganKueri(jalur`/stok/lot`, { lokasi_id: q.lokasi_id, bahan_id: q.bahan_id, kedaluwarsa_sampai: q.kedaluwarsa_sampai });
  isi.append(h('div', { class: 'baris-tombol kanan' }, tombolUnduh(kx, denganKueri(jalurData, { format: 'csv' }))));
  const data = h('div');
  isi.append(data);
  await muatKe(data, () => kx.api.get(jalurData), (r) => {
    /** @type {any[]} */
    const baris = r.baris ?? [];
    if (!baris.length) return kosong(tampilan === 'kartu' ? 'Belum ada mutasi' : 'Belum ada stok', q.bahan_id || q.lokasi_id || q.kedaluwarsa_sampai ? 'Coba ubah saringan.' : undefined);
    const sat = (/** @type {any} */ b) => kx.induk.satuanDasar(b.bahan_id);
    if (tampilan === 'stok') {
      return ['GB-01', 'DP', ...new Set(baris.map((b) => b.lokasi_id).filter((x) => x !== 'GB-01' && x !== 'DP'))]
        .filter((l) => baris.some((b) => b.lokasi_id === l))
        .map((l) => seksi(l === 'DP' ? 'DP · dalam perjalanan' : l, tabel({
          sesi: kx.sesi, keterangan: `Stok ${l}`, baris: baris.filter((b) => b.lokasi_id === l),
          kolom: [
            { kunci: 'nama', judul: 'Bahan', format: (v, b) => h('a', { href: `#/stok?tampil=kartu&bahan_id=${encodeURIComponent(b.bahan_id)}` }, v ?? b.bahan_id) },
            { kunci: 'jumlah', judul: 'Saldo', angka: true, format: (v, b) => angka(v, sat(b)) },
            { kunci: 'nilai_rp', judul: 'Nilai buku (Rp)', angka: true, nilai: true, format: (v) => formatRupiah(v) },
          ],
        })));
    }
    if (tampilan === 'kartu') {
      kx.induk.catatLot(baris);
      return tabel({
        sesi: kx.sesi, keterangan: 'Kartu stok', baris,
        kolom: [
          { kunci: 'tanggal_bisnis', judul: 'Tanggal', format: (v) => formatTanggal(v) },
          { kunci: 'jenis_dokumen', judul: 'Dokumen', format: (v, b) => `${String(v).replace(/_/g, ' ')} #${b.nomor}` },
          { kunci: 'jenis_mutasi', judul: 'Mutasi', format: (v) => String(v).replace(/_/g, ' ') },
          { kunci: 'lokasi_id', judul: 'Lokasi' },
          { kunci: 'kode_lot', judul: 'Lot', format: (v, b) => h('a', { href: `#/stok?tampil=kartu&lot_id=${encodeURIComponent(b.lot_id)}` }, v) },
          { kunci: 'jumlah', judul: 'Jumlah', angka: true, format: (v, b) => h('span', { class: String(v).startsWith('-') ? 'teks-keluar' : 'teks-masuk' }, angka(v, sat(b))) },
          { kunci: 'saldo', judul: 'Saldo lokasi', angka: true, format: (v, b) => angka(v, sat(b)) },
          { kunci: 'nilai_rp', judul: 'Nilai (Rp)', angka: true, nilai: true, format: (v) => formatRupiah(v) },
        ],
      });
    }
    kx.induk.catatLot(baris);
    return ['GB-01', 'DP', ...new Set(baris.map((b) => b.lokasi_id).filter((x) => x !== 'GB-01' && x !== 'DP'))]
      .filter((l) => baris.some((b) => b.lokasi_id === l))
      .map((l) => seksi(l === 'DP' ? 'DP · dalam perjalanan' : l, tabel({
        sesi: kx.sesi, keterangan: `Lot ${l}`, baris: baris.filter((b) => b.lokasi_id === l),
        kolom: [
          { kunci: 'nama', judul: 'Bahan', format: (v, b) => v ?? b.bahan_id },
          { kunci: 'kode_lot', judul: 'Lot', format: (v, b) => h('a', { href: `#/stok?tampil=kartu&lot_id=${encodeURIComponent(b.lot_id)}`, class: 'kode-lot' }, v) },
          { kunci: 'zona_id', judul: 'Zona' },
          {
            kunci: 'kedaluwarsa', judul: 'Kedaluwarsa',
            format: (v) => {
              const [teks, nada] = LABEL_KDL[statusKedaluwarsa(v, hari)];
              return h('span', { class: 'sel-kdl' }, v ? formatTanggal(v) : '', ' ', lencana(teks, /** @type {any} */ (nada)));
            },
          },
          { kunci: 'jumlah', judul: 'Saldo', angka: true, format: (v, b) => angka(v, sat(b)) },
          { kunci: 'harga_rp', judul: 'Biaya/unit', angka: true, nilai: true, format: (v, b) => (v === null || v === undefined ? '–' : `${formatRupiah(v)}/${sat(b)}`) },
          { kunci: 'nilai_rp', judul: 'Nilai buku (Rp)', angka: true, nilai: true, format: (v) => formatRupiah(v) },
        ],
      })));
  });
}

/** @param {string} tgl @param {number} n */
function tanggalTambah(tgl, n) {
  const d = new Date(`${tgl}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
