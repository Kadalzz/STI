// @ts-check
/**
 * Verifikasi selisih (G13; KG, OW): kiriman Terlambat / Ada selisih dari `GET /kiriman`. Per lot
 * bersisa DP pilih diterima / tulis lepas, per bahan berkelebihan lebih dicatat, dengan alasan.
 * Umur > 7 hari [usulan] diberi warna. Balik verifikasi (≠ pembuat) dari riwayat perangkat ini
 * karena API belum punya daftar verifikasi.
 */
import { catat, daftarCatatan } from '../catatan-lokal.js';
import { ganti, h } from '../dom.js';
import {
  angka, blokGalat, catatan, daftarButir, kartuButir, kepalaLayar, kosong, lencana, masukan, medan, memuat, nadaStatus, noDok, pengendaliSimpan, pilih, seksi, tabel, tombol, tombolTransisi,
} from '../komponen.js';
import { badanVerifikasi } from '../logika/badan.js';
import { jalur } from '../logika/jalur.js';
import { boleh } from '../logika/menu.js';
import { formatTanggal, formatWaktu, selisihHari, tanggalWib } from '../logika/waktu.js';
import { pilihBahan } from '../pemilih.js';

const BATAS_UMUR_HARI = 7;
const OPSI_HASIL = [
  { nilai: 'diterima', teks: 'Diterima outlet (kurangi DP)' },
  { nilai: 'tulis_lepas', teks: 'Tulis lepas (hilang/rusak)' },
  { nilai: 'lebih_dicatat', teks: 'Lebih dicatat (kelebihan, tanpa lot)' },
];

/** @typedef {import('../komponen.js').KonteksLayar} KonteksLayar */

/** @param {KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const tempat = h('div', { class: 'layar' });
  wadah.append(kepalaLayar('Verifikasi selisih', 'Kiriman Terlambat atau Ada selisih: selesaikan sisa dalam perjalanan sampai nol.'), tempat);
  ganti(tempat, memuat());
  const bahan = await kx.induk.bahan().catch(() => []);
  /** @type {any[]} */
  let kiriman;
  /** @type {Map<string, string>} */
  let sisaDp;
  try {
    const [a, b, dp] = await Promise.all([
      kx.api.get(jalur`/kiriman?status=Terlambat&batas=500`), kx.api.get(jalur`/kiriman?status=Ada%20selisih&batas=500`), kx.sesi.lokasi_id ? Promise.resolve({ baris: [] }) : kx.api.get(jalur`/stok/lot?lokasi_id=DP`),
    ]);
    kiriman = [...(a.baris ?? []), ...(b.baris ?? [])].filter((k) => !k.dibalik);
    sisaDp = new Map((dp.baris ?? []).map((/** @type {any} */ l) => [l.lot_id, l.jumlah]));
    kx.induk.catatLot(dp.baris ?? []);
  } catch (e) {
    return void ganti(tempat, blokGalat(e, { muatUlang: kx.muatUlang }));
  }
  const hari = tanggalWib(new Date());
  const dipilih = kiriman.find((k) => k.uuid === kx.param[0]);
  if (!dipilih) {
    ganti(tempat, tabel({
      sesi: kx.sesi, keterangan: 'Kiriman perlu verifikasi', baris: kiriman, kosong: 'Tidak ada kiriman yang perlu diverifikasi',
      kolom: [
        { kunci: 'nomor', judul: 'Kiriman', format: (_v, b) => noDok(b) }, { kunci: 'outlet_id', judul: 'Outlet' },
        { kunci: 'tanggal_bisnis', judul: 'Dikirim', format: (v) => formatTanggal(v) },
        { kunci: 'tanggal_bisnis', judul: 'Umur', angka: true, format: (v) => { const u = Math.max(0, selisihHari(v, hari)); return u > BATAS_UMUR_HARI ? lencana(`${u} hari`, 'bahaya') : `${u} hari`; } },
        { kunci: 'status', judul: 'Status', format: (v) => lencana(v, nadaStatus(v)) },
      ],
      aksi: (b) => (boleh(kx.sesi, 'verifikasi.simpan') ? h('a', { class: 'tombol tombol-utama kecil', href: `#/verifikasi/${b.uuid}` }, 'Verifikasi') : null),
    }), riwayat(kx));
    return;
  }
  for (const i of dipilih.item ?? []) if (i.lot_id && !kx.induk.lot.has(i.lot_id)) kx.induk.lot.set(i.lot_id, { kode_lot: i.lot_id.slice(0, 8), bahan_id: i.bahan_id });
  const umur = Math.max(0, selisihHari(dipilih.tanggal_bisnis, hari));
  /** @type {Array<{ bahan_id: string, lot_id: string | null, sisa?: string, hasil: string, alasan: string }>} */
  const mula = [...new Map((dipilih.item ?? []).filter((/** @type {any} */ i) => kx.sesi.lokasi_id || sisaDp.has(i.lot_id)).map((/** @type {any} */ i) => [i.lot_id, i])).values()]
    .map((/** @type {any} */ i) => ({ bahan_id: i.bahan_id, lot_id: i.lot_id, sisa: sisaDp.get(i.lot_id), hasil: 'diterima', alasan: '' }));
  const butir = daftarButir({
    judul: 'Butir verifikasi', awal: mula, buat: () => /** @type {{ bahan_id: string, lot_id: string | null, sisa?: string, hasil: string, alasan: string }} */ ({ bahan_id: '', lot_id: null, hasil: 'lebih_dicatat', alasan: '' }),
    teksTambah: '+ Butir kelebihan (per bahan)',
    render: (it, i, hapus) => kartuButir(it.lot_id ? `${kx.induk.namaBahan(it.bahan_id)} · lot ${kx.induk.namaLot(it.lot_id)}` : 'Kelebihan per bahan', hapus,
      it.lot_id ? h('p', { class: 'meta' }, 'Sisa di DP untuk lot ini: ', angka(it.sisa ?? null, kx.induk.satuanDasar(it.bahan_id)))
        : medan('Bahan', pilihBahan(bahan, { nilai: it.bahan_id, onChange: (v) => { it.bahan_id = v; } }), { nama: `item.${i}.bahan_id` }),
      medan('Hasil', pilih({ opsi: OPSI_HASIL.filter((o) => (it.lot_id ? o.nilai !== 'lebih_dicatat' : o.nilai === 'lebih_dicatat')), nilai: it.hasil, kosong: null, onChange: (v) => { it.hasil = v; } }), { nama: `item.${i}.hasil` }),
      medan('Alasan', masukan({ nilai: it.alasan, onInput: (v) => { it.alasan = v; } }), { nama: `item.${i}.alasan`, wajib: true })),
  });
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol('Simpan verifikasi', { jenis: 'utama', type: 'submit', nonaktif: !boleh(kx.sesi, 'verifikasi.simpan') });
  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'kartu' },
      h('div', { class: 'kartu-kepala' }, h('div', null, h('h2', null, `Kiriman #${dipilih.nomor} · ${dipilih.outlet_id}`), noDok(dipilih)), lencana(dipilih.status, nadaStatus(dipilih.status))),
      h('p', { class: umur > BATAS_UMUR_HARI ? 'teks-peringatan' : 'meta' }, `Dikirim ${formatWaktu(dipilih.dikirim_pada)} · batas terima ${formatWaktu(dipilih.batas_terima_pada)} · umur ${umur} hari`)),
    mula.length ? null : catatan('Tidak ada sisa DP untuk kiriman ini. Bila ada kelebihan terima, tambahkan butir kelebihan.'),
    catatan('Sisa per lot = saldo lot di DP; bila satu lot dikirim di beberapa kiriman, server menolak jumlah yang tidak cocok.', 'info'),
    butir.el, status, h('div', { class: 'baris-tombol' }, h('a', { href: '#/verifikasi', class: 'tombol tombol-hantu' }, 'Kembali'), simpan));
  pengendaliSimpan({
    akar: form, tombolSimpan: simpan, status, muatUlang: kx.muatUlang, kx: () => ({ namaBahan: kx.induk.namaBahan, namaLot: kx.induk.namaLot }),
    bangun: () => badanVerifikasi({ kiriman_uuid: dipilih.uuid, item: butir.item.map((x) => ({ bahan_id: x.bahan_id, lot_id: x.lot_id, hasil: x.hasil, alasan: x.alasan })) }),
    kirim: (badan, id) => kx.api.post(jalur`/verifikasi-selisih`, { ...badan, uuid: id }),
    sukses: (r) => {
      catat('verifikasi', { uuid: r.uuid, nomor: r.nomor, oleh: kx.sesi.pengguna_id, ringkas: `kiriman #${dipilih.nomor} · ${dipilih.outlet_id}` });
      kx.umumkan(`Verifikasi #${r.nomor} tersimpan; sisa DP kiriman = 0.`, 'sukses');
      kx.pergi('#/verifikasi');
    },
  });
  ganti(tempat, form);
}

/** Riwayat verifikasi perangkat ini untuk dibalik (tidak ada daftar verifikasi di API). @param {KonteksLayar} kx */
function riwayat(kx) {
  const lokal = daftarCatatan('verifikasi');
  if (!boleh(kx.sesi, 'verifikasi.balik')) return h('div');
  return seksi('Balik verifikasi (dibuat di perangkat ini)', lokal.length ? tabel({
    sesi: kx.sesi, keterangan: 'Verifikasi tersimpan', baris: lokal,
    kolom: [{ kunci: 'nomor', judul: 'Nomor', format: (v) => `#${v}` }, { kunci: 'ringkas', judul: 'Kiriman' }, { kunci: 'oleh', judul: 'Pembuat' }],
    aksi: (b) => (b.oleh === kx.sesi.pengguna_id ? h('span', { class: 'meta' }, 'perlu pengguna lain')
      : tombolTransisi(kx, { teks: 'Balik', bahaya: true, alasan: 'opsional', jalur: jalur`/verifikasi-selisih/${b.uuid}/balik`, setelah: kx.muatUlang })),
  }) : kosong('Belum ada verifikasi dari perangkat ini'));
}
