// @ts-check
/** Permintaan masuk (KG, OW; lihat SG, AP): urut umur, butir, tanda, saldo tersedia. */
import { h } from '../dom.js';
import { angka, catatan, kepalaLayar, kosong, lencana, muatKe, nadaStatus, noDok, pilih, tabel, tombolUnduh } from '../komponen.js';
import { bandingkan } from '../logika/angka.js';
import { denganKueri, jalur } from '../logika/jalur.js';
import { boleh, bolehSalah } from '../logika/menu.js';
import { formatDurasi, formatWaktu, umurDetik } from '../logika/waktu.js';

const STATUS = ['Diajukan', 'Diputuskan', 'Dalam kiriman', 'Selesai', 'Dibatalkan pengirim'];

/** @param {string} t */
const lencanaTanda = (t) => lencana(t.replace(/_/g, ' '), /tak_dikenal|gagal|nonaktif/.test(t) ? 'bahaya' : 'peringatan');

/** @param {import('../komponen.js').KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const status = kx.kueri.get('status') ?? 'Diajukan';
  const saring = pilih({
    opsi: [...STATUS.map((s) => ({ nilai: s, teks: s })), { nilai: 'semua', teks: 'Semua status' }], nilai: status, kosong: null,
    onChange: (v) => kx.pergi(`#/permintaan?status=${encodeURIComponent(v)}`),
  });
  saring.setAttribute('aria-label', 'Saring status');
  const jalurDaftar = denganKueri(jalur`/permintaan`, { status: status === 'semua' ? null : status });
  const isiDaftar = h('div', { class: 'daftar-kartu' });
  wadah.append(
    kepalaLayar('Permintaan outlet', 'Permintaan outlet, tertua di atas. Saldo tersedia = GB-01 tanpa lot kedaluwarsa, tanpa reservasi.', saring,
      tombolUnduh(kx, denganKueri(jalurDaftar, { format: 'csv' }))),
    isiDaftar);
  await kx.induk.bahan().catch(() => []);
  const bisaBuka = bolehSalah(kx.sesi, ['permintaan.putus', 'kiriman.siapkan', 'kiriman.kirim', 'keputusan.koreksi']);
  const kini = Date.now();
  await muatKe(isiDaftar, () => kx.api.get(jalurDaftar), (r) => {
    /** @type {any[]} */
    const baris = r.baris ?? [];
    if (!baris.length) return kosong(status === 'Diajukan' ? 'Tidak ada permintaan baru' : 'Tidak ada permintaan dengan status ini');
    return baris.map((p) => h('article', { class: 'kartu kartu-dok' },
      h('header', { class: 'kartu-kepala' },
        h('div', null, h('h2', null, p.outlet_id ?? 'Outlet ?'), noDok(p)),
        h('div', { class: 'kanan' }, lencana(p.status ?? '–', nadaStatus(p.status)),
          h('span', { class: 'umur', title: formatWaktu(p.dibuat_pada) }, `umur ${formatDurasi(umurDetik(p.dibuat_pada, kini))}`))),
      (p.tanda ?? []).length ? h('div', { class: 'baris-lencana' }, (p.tanda ?? []).map(lencanaTanda)) : null,
      p.catatan ? h('p', { class: 'catatan-dok' }, p.catatan) : null,
      tabel({
        sesi: kx.sesi, padat: true, keterangan: 'Butir permintaan', baris: p.item ?? [],
        kolom: [
          { kunci: 'bahan_id', judul: 'Bahan', format: (v, b) => (v ? kx.induk.namaBahan(v) : h('span', { class: 'teks-bahaya' }, `tak dikenal: ${b.bahan_dilaporkan ?? '?'}`)) },
          { kunci: 'jumlah_dasar', judul: 'Diminta', angka: true, format: (v, b) => (v ? angka(v, kx.induk.satuanDasar(b.bahan_id)) : `${b.jumlah_asal} ${b.satuan_id} (konversi gagal)`) },
          {
            kunci: 'tersedia', judul: 'Tersedia', angka: true,
            format: (v, b) => h('span', { class: b.jumlah_dasar && v && bandingkan(v, b.jumlah_dasar) < 0 ? 'teks-peringatan' : '' }, angka(v, kx.induk.satuanDasar(b.bahan_id))),
          },
        ],
      }),
      bisaBuka && p.status !== 'Dibatalkan pengirim'
        ? h('footer', { class: 'baris-tombol' }, h('a', { class: `tombol ${p.status === 'Diajukan' && boleh(kx.sesi, 'permintaan.putus') ? 'tombol-utama' : 'tombol-biasa'}`, href: `#/keputusan/${p.uuid}` },
          p.status === 'Diajukan' ? (boleh(kx.sesi, 'permintaan.putus') ? 'Buka keputusan' : 'Lihat') : 'Keputusan dan kiriman'))
        : null));
  });
  if (!boleh(kx.sesi, 'permintaan.putus') && boleh(kx.sesi, 'permintaan.lihat') && !bisaBuka) {
    wadah.append(catatan('Anda hanya dapat melihat permintaan. Keputusan diambil Kepala Gudang atau Owner.'));
  }
}
