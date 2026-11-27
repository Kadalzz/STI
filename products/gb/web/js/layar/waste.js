// @ts-check
/**
 * Waste dan penyesuaian. Waste (SG/KG): foto wajib, alasan, lot mode waste (kedaluwarsa dulu),
 * ≤ saldo, boleh mundur tanggal (terkunci → override). Penyesuaian (KG/OW): ± per lot GB-01.
 * Persetujuan/tolak/balik dari antrean perangkat ini atau uuid (API belum punya daftar).
 */
import { urutWaste } from '../logika/turunan.js';
import { catat, daftarCatatan, hapusCatatan } from '../catatan-lokal.js';
import { ganti, h } from '../dom.js';
import {
  catatan, daftarButir, kartuButir, kepalaLayar, masukan, masukanFoto, medan, muatKe, pengendaliSimpan, seksi, tabel, tombol, tombolTransisi,
} from '../komponen.js';
import { formatAngka, formatRupiah } from '../logika/angka.js';
import { badanPenyesuaian, badanWaste } from '../logika/badan.js';
import { denganKueri, jalur } from '../logika/jalur.js';
import { boleh, lokasiSesi } from '../logika/menu.js';
import { formatTanggal, formatWaktu, tanggalWib } from '../logika/waktu.js';
import { jumlahSatuan, pilihBahan, pilihLot } from '../pemilih.js';
import { tawarkanOverride } from './override.js';

/** @typedef {import('../komponen.js').KonteksLayar} KonteksLayar */


/** @param {KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const bahan = await kx.induk.bahan().catch(() => []);
  const hari = tanggalWib(new Date());
  wadah.append(kepalaLayar('Waste dan penyesuaian', 'Stok turun saat dicatat; di atas batas menunggu persetujuan.'));
  if (boleh(kx.sesi, 'waste.catat')) wadah.append(formWaste(kx, bahan, hari));
  if (boleh(kx.sesi, 'penyesuaian.catat')) wadah.append(await formPenyesuaian(kx));
  wadah.append(await antrean(kx));
}

/** @param {KonteksLayar} kx @param {any[]} bahan @param {string} hari */
function formWaste(kx, bahan, hari) {
  /** @type {string | null} */
  let foto = null;
  const alasan = masukan({ placeholder: 'mis. rusak saat bongkar, kedaluwarsa' });
  const tanggal = masukan({ jenis: 'date', nilai: hari, maks: hari });
  /** @typedef {{ bahan_id: string, lot_id: string, lot: any[], j?: ReturnType<typeof jumlahSatuan> }} Butir */
  const butir = daftarButir({
    judul: 'Barang waste', awal: /** @type {Butir[]} */ ([{ bahan_id: '', lot_id: '', lot: [] }]), buat: () => ({ bahan_id: '', lot_id: '', lot: [] }),
    render: (it, i, hapus) => {
      const j = jumlahSatuan(kx, { bahanId: () => it.bahan_id, nilai: it.j?.nilai() });
      it.j = j;
      const pLot = pilihLot(it.lot, { nilai: it.lot_id, kosong: '— otomatis (kedaluwarsa dulu) —', onChange: (v) => { it.lot_id = v; } });
      return kartuButir(`Butir ${i + 1}`, hapus,
        medan('Bahan', pilihBahan(bahan, {
          nilai: it.bahan_id,
          onChange: async (v) => {
            it.bahan_id = v;
            it.lot_id = '';
            it.lot = v ? urutWaste((await kx.api.get(denganKueri(jalur`/stok/lot`, { lokasi_id: lokasiSesi(kx.sesi), bahan_id: v }))).baris ?? [], hari) : [];
            kx.induk.catatLot(it.lot);
            butir.gambar();
          },
        }), { nama: `item.${i}.bahan_id`, wajib: true }),
        medan('Lot', pLot, { nama: `item.${i}.lot_id`, bantuan: it.lot.length ? `${it.lot.length} lot bersaldo` : undefined }),
        medan('Jumlah', j.el, { nama: `item.${i}.jumlah`, wajib: true }));
    },
  });
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol('Catat waste', { jenis: 'utama', type: 'submit' });
  const form = h('form', { class: 'form', novalidate: true },
    masukanFoto(kx, { label: 'Ambil foto barang', wajib: true, nama: 'berkas_foto', onUbah: (v) => { foto = v; } }),
    h('div', { class: 'kisi' }, medan('Alasan', alasan, { nama: 'alasan', wajib: true }), medan('Tanggal kejadian', tanggal, { nama: 'tanggal_bisnis', bantuan: 'Boleh mundur; sebelum opname terakhir butuh override.' })),
    butir.el, status, h('div', { class: 'baris-tombol' }, simpan));
  pengendaliSimpan({
    akar: form, tombolSimpan: simpan, status, muatUlang: kx.muatUlang, kx: () => ({ namaBahan: kx.induk.namaBahan, namaLot: kx.induk.namaLot }),
    bangun: () => badanWaste({ alasan: alasan.value, berkas_foto: foto, tanggal_bisnis: tanggal.value, item: butir.item.map((x) => ({ bahan_id: x.bahan_id, lot_id: x.lot_id, jumlah: x.j?.nilai() ?? '', faktor: x.j?.faktor() })) }, hari),
    kirim: (badan, id) => kx.api.post(jalur`/waste`, { ...badan, uuid: id }),
    terkunci: (badan) => tawarkanOverride(kx, 'waste', badan, `waste ${String(badan.alasan)}`),
    sukses: (r) => {
      catat('waste', { uuid: r.uuid, nomor: r.nomor, oleh: kx.sesi.pengguna_id, ringkas: alasan.value, data: { status: r.status } });
      kx.umumkan(`Waste #${r.nomor} dicatat: ${r.status}.`, r.status === 'Dicatat' ? 'sukses' : 'peringatan');
      kx.muatUlang();
    },
  });
  return seksi('Catat waste', form);
}

/** @param {KonteksLayar} kx */
async function formPenyesuaian(kx) {
  const lot = (await kx.api.get(denganKueri(jalur`/stok/lot`, { lokasi_id: lokasiSesi(kx.sesi) })).catch(() => ({ baris: [] }))).baris ?? [];
  kx.induk.catatLot(lot);
  const alasan = masukan();
  const rujukan = masukan({ placeholder: 'uuid dokumen rujukan (opsional, mis. opname)' });
  /** @typedef {{ lot_id: string, bahan_id: string, j?: ReturnType<typeof jumlahSatuan> }} Butir */
  const butir = daftarButir({
    judul: `Penyesuaian per lot (${lokasiSesi(kx.sesi)})`, awal: /** @type {Butir[]} */ ([{ lot_id: '', bahan_id: '' }]), buat: () => /** @type {Butir} */ ({ lot_id: '', bahan_id: '' }),
    render: (it, i, hapus) => {
      const j = jumlahSatuan(kx, { bahanId: () => it.bahan_id, nilai: it.j?.nilai(), bolehNegatif: true });
      it.j = j;
      return kartuButir(`Butir ${i + 1}`, hapus,
        medan('Lot', pilihLot(lot.map((/** @type {any} */ l) => ({ ...l, kode_lot: `${l.nama ?? l.bahan_id} · ${l.kode_lot}` })), {
          nilai: it.lot_id, kosong: '— pilih lot —', onChange: (v) => { it.lot_id = v; it.bahan_id = lot.find((/** @type {any} */ l) => l.lot_id === v)?.bahan_id ?? ''; j.isiSatuan(); },
        }), { nama: `item.${i}.lot_id`, wajib: true }),
        medan('Jumlah (+ tambah, − kurang)', j.el, { nama: `item.${i}.jumlah`, wajib: true }));
    },
  });
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol('Catat penyesuaian', { jenis: 'utama', type: 'submit' });
  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'kisi' }, medan('Alasan', alasan, { nama: 'alasan', wajib: true }), medan('Rujukan', rujukan, { nama: 'rujukan_uuid' })),
    catatan('DP diselesaikan lewat Verifikasi selisih, bukan penyesuaian. Hasil saldo tidak boleh negatif.'),
    butir.el, status, h('div', { class: 'baris-tombol' }, simpan));
  pengendaliSimpan({
    akar: form, tombolSimpan: simpan, status, muatUlang: kx.muatUlang, kx: () => ({ namaBahan: kx.induk.namaBahan, namaLot: kx.induk.namaLot }),
    bangun: () => badanPenyesuaian({ alasan: alasan.value, rujukan_uuid: rujukan.value, item: butir.item.map((x) => ({ lot_id: x.lot_id, jumlah: x.j?.nilai() ?? '', faktor: x.j?.faktor() })) }),
    kirim: (badan, id) => kx.api.post(jalur`/penyesuaian`, { ...badan, uuid: id }),
    sukses: (r) => {
      catat('penyesuaian', { uuid: r.uuid, nomor: r.nomor, oleh: kx.sesi.pengguna_id, ringkas: alasan.value, data: { status: r.status } });
      kx.umumkan(`Penyesuaian #${r.nomor}: ${r.status}.`, 'sukses');
      kx.muatUlang();
    },
  });
  return seksi('Catat penyesuaian', form);
}

/**
 * Antrean persetujuan dari `GET /persetujuan` (waste dan penyesuaian berstatus Menunggu
 * persetujuan, semua perangkat) + balik dokumen yang dicatat di perangkat ini atau lewat uuid
 * (API belum punya daftar waste/penyesuaian berstatus Dicatat).
 * @param {KonteksLayar} kx
 */
async function antrean(kx) {
  /** @param {'waste' | 'penyesuaian'} jenis @param {string} uuid */
  const JALUR = (jenis, uuid) => (jenis === 'waste'
    ? { setujui: jalur`/waste/${uuid}/setujui`, tolak: jalur`/waste/${uuid}/tolak`, balik: jalur`/waste/${uuid}/balik` }
    : { setujui: jalur`/penyesuaian/${uuid}/setujui`, tolak: jalur`/penyesuaian/${uuid}/tolak`, balik: jalur`/penyesuaian/${uuid}/balik` });
  const menunggu = h('div');
  await muatKe(menunggu, () => kx.api.get(jalur`/persetujuan`), (/** @type {any} */ r) => tabel({
    sesi: kx.sesi, keterangan: 'Menunggu persetujuan', baris: r.baris ?? [], kosong: 'Tidak ada yang menunggu persetujuan',
    kolom: [
      { kunci: 'jenis', judul: 'Jenis', format: (v) => (v === 'waste' ? 'Waste' : 'Penyesuaian') },
      { kunci: 'nomor', judul: 'Nomor', format: (v) => `#${v}` },
      { kunci: 'alasan', judul: 'Alasan' },
      { kunci: 'item', judul: 'Isi', format: (v) => (v ?? []).map((/** @type {any} */ i) => `${kx.induk.namaBahan(i.bahan_id)} ${formatAngka(String(i.jumlah_dasar ?? i.jumlah ?? ''))}`).join(', ') },
      { kunci: 'dibuat_oleh', judul: 'Pembuat' },
      { kunci: 'tanggal_bisnis', judul: 'Tanggal', format: (v) => formatTanggal(v) },
      { kunci: 'nilai_rp', judul: 'Nilai', angka: true, nilai: true, format: (v) => formatRupiah(String(v ?? '').replace('-', '')) },
    ],
    aksi: (b) => {
      if (b.dibuat_oleh === kx.sesi.pengguna_id) return h('span', { class: 'meta' }, 'perlu pengguna lain');
      const j = JALUR(b.jenis, b.uuid);
      return h('span', { class: 'baris-tombol' },
        boleh(kx.sesi, `${b.jenis}.setujui`) ? tombolTransisi(kx, { teks: 'Setujui', alasan: 'opsional', jalur: j.setujui, setelah: kx.muatUlang }) : null,
        boleh(kx.sesi, `${b.jenis}.tolak`) ? tombolTransisi(kx, { teks: 'Tolak', bahaya: true, alasan: 'wajib', jalur: j.tolak, pesan: 'Ditolak = pembalik otomatis; bila saldo kurang, pembalik masuk antrean KG.', setelah: kx.muatUlang }) : null);
    },
  }));
  const bisaBalik = boleh(kx.sesi, 'waste.balik') || boleh(kx.sesi, 'penyesuaian.balik');
  if (!bisaBalik) return seksi('Menunggu persetujuan', menunggu);
  const lokal = [
    ...daftarCatatan('waste').map((c) => ({ ...c, jenis: /** @type {'waste'} */ ('waste') })),
    ...daftarCatatan('penyesuaian').map((c) => ({ ...c, jenis: /** @type {'penyesuaian'} */ ('penyesuaian') })),
  ].sort((a, b) => (a.pada < b.pada ? 1 : -1));
  const tombolBalik = (/** @type {'waste' | 'penyesuaian'} */ jenis, /** @type {string} */ uuid) => (boleh(kx.sesi, `${jenis}.balik`)
    ? tombolTransisi(kx, { teks: 'Balik', bahaya: true, alasan: 'opsional', jalur: JALUR(jenis, uuid).balik, setelah: () => { hapusCatatan(jenis, uuid); kx.muatUlang(); } }) : null);
  const jenisManual = h('select', null, h('option', { value: 'waste' }, 'Waste'), h('option', { value: 'penyesuaian' }, 'Penyesuaian'));
  const uuidManual = masukan({ placeholder: 'uuid dokumen (dari kartu stok)' });
  const tempatManual = h('div');
  return h('div', { class: 'layar' },
    seksi('Menunggu persetujuan', menunggu),
    seksi('Balik waste / penyesuaian',
      catatan('Daftar dokumen berstatus Dicatat belum tersedia dari API: tabel berisi dokumen dari perangkat ini; dokumen lain dibalik dengan uuid (terlihat di kartu stok).', 'peringatan'),
      lokal.length ? tabel({
        sesi: kx.sesi, keterangan: 'Dicatat dari perangkat ini', baris: lokal,
        kolom: [{ kunci: 'jenis', judul: 'Jenis' }, { kunci: 'nomor', judul: 'Nomor', format: (v) => `#${v}` }, { kunci: 'ringkas', judul: 'Alasan' }, { kunci: 'pada', judul: 'Waktu', format: (v) => formatWaktu(v) }],
        aksi: (b) => tombolBalik(b.jenis, b.uuid),
      }) : null,
      h('div', { class: 'kisi' }, medan('Jenis', jenisManual), medan('Uuid dokumen', uuidManual)),
      h('div', { class: 'baris-tombol' }, tombol('Tampilkan tombol balik', {
        onClick: () => {
          const u = uuidManual.value.trim().toLowerCase();
          if (!/^[0-9a-f-]{36}$/.test(u)) return void ganti(tempatManual, h('p', { class: 'galat-medan', role: 'alert' }, 'Uuid tidak sah.'));
          ganti(tempatManual, tombolBalik(/** @type {'waste' | 'penyesuaian'} */ (jenisManual.value), u));
        },
      })), tempatManual));
}
