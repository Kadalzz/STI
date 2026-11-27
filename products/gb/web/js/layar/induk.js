// @ts-check
/**
 * Bahan dan harga (data induk). Semua peran melihat; AP/OW membuat versi baru, menonaktifkan,
 * mengubah harga (riwayat) dan mengimpor CSV (periksa → terapkan, unduh templat). Owner
 * mengubah batas persetujuan. Data induk berversi: tidak ada hapus; SKU tetap.
 */
import { ganti, h } from '../dom.js';
import {
  angka, blokGalat, catatan, centang, daftarButir, kartuButir, kepalaLayar, kosong, lencana, masukan, masukanAngka, medan, memuat, muatKe,
  pengendaliSimpan, pilih, seksi, tabel, tombol, tombolUnduh,
} from '../komponen.js';
import { formatAngka, formatRupiah } from '../logika/angka.js';
import { badanBahan, badanBatas, badanHarga, KODE_BATAS } from '../logika/badan.js';
import { denganKueri, jalur } from '../logika/jalur.js';
import { boleh } from '../logika/menu.js';
import { formatWaktu } from '../logika/waktu.js';
import { pilihBahan } from '../pemilih.js';

/** @typedef {import('../komponen.js').KonteksLayar} KonteksLayar */

const TAB = [['bahan', 'Bahan'], ['harga', 'Harga standar'], ['lain', 'Satuan, lokasi, zona, outlet'], ['impor', 'Impor CSV'], ['batas', 'Batas persetujuan']];
export const TEMPLAT = [['bahan', 'Bahan dan konversi'], ['vendor', 'Vendor'], ['harga_standar', 'Harga standar'], ['par_gudang', 'Par gudang'], ['porsi_breakdown', 'Porsi breakdown']];

/**
 * Tab berbentuk pil (pola Figma G2/G11).
 * @param {Array<[string, string]>} tab @param {string} aktif @param {(id: string) => void} pilihTab
 */
export function tabPil(tab, aktif, pilihTab) {
  return h('div', { class: 'tab', role: 'tablist' }, tab.map(([id, teks]) => h('button', {
    type: 'button', role: 'tab', class: 'tab-tombol', 'aria-selected': String(id === aktif), on: { click: () => pilihTab(String(id)) },
  }, String(teks))));
}

/** @param {KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const tabTerlihat = TAB.filter(([id]) => (id === 'harga' ? boleh(kx.sesi, 'harga.lihat') : id === 'impor' ? boleh(kx.sesi, 'induk.impor') : id === 'batas' ? boleh(kx.sesi, 'batas.ubah') : true));
  const aktif = tabTerlihat.some(([id]) => id === kx.kueri.get('tab')) ? String(kx.kueri.get('tab')) : 'bahan';
  const isi = h('div');
  wadah.append(kepalaLayar('Bahan dan harga', 'Data induk berversi: ubah = versi baru, nonaktif = versi baru tidak aktif.',
    boleh(kx.sesi, 'induk.ubah') && aktif === 'bahan' ? tombol('+ Bahan baru', { jenis: 'utama', onClick: () => ganti(isi, formBahan(kx, null, { setelah: kx.muatUlang })) }) : null),
  tabPil(/** @type {Array<[string, string]>} */ (tabTerlihat), aktif, (id) => kx.pergi(`#/induk?tab=${id}`)), isi);
  await kx.induk.bahan().catch(() => []);
  if (aktif === 'bahan') return daftarBahan(kx, isi);
  if (aktif === 'harga') return harga(kx, isi);
  if (aktif === 'lain') return lain(kx, isi);
  if (aktif === 'impor') return void isi.append(impor(kx));
  if (aktif === 'batas') {
    const daftar = h('div');
    isi.append(seksi('Batas berlaku', daftar));
    await muatKe(daftar, () => kx.induk.muat('batas', true), (baris) => tabel({
      sesi: kx.sesi, keterangan: 'Batas persetujuan', baris, kosong: 'Belum ada batas',
      kolom: [
        { kunci: 'kode', judul: 'Kode', format: (v) => String(v).replace(/_/g, ' ') },
        { kunci: 'nilai', judul: 'Nilai', angka: true, format: (v, b) => (b.kode === 'verifikasi_hari' ? `${formatAngka(v)} hari` : formatRupiah(v)) },
        { kunci: 'versi', judul: 'Versi', angka: true },
        { kunci: 'aktif', judul: 'Status', format: (v) => lencana(v ? 'Aktif' : 'Nonaktif', v ? 'sukses' : 'netral') },
        { kunci: 'dibuat_oleh', judul: 'Oleh' },
      ],
    }));
    return void isi.append(formBatas(kx));
  }
}

/** @param {KonteksLayar} kx @param {HTMLElement} isi */
async function daftarBahan(kx, isi) {
  const riwayat = kx.kueri.get('riwayat') === '1';
  const jalurData = denganKueri(jalur`/induk/bahan`, { riwayat: riwayat ? '1' : null });
  const data = h('div');
  isi.append(h('div', { class: 'baris-tombol kanan' },
    h('a', { href: riwayat ? '#/induk?tab=bahan' : '#/induk?tab=bahan&riwayat=1', class: 'tombol tombol-hantu kecil' }, riwayat ? 'Versi terkini saja' : 'Tampilkan semua versi'),
    tombolUnduh(kx, denganKueri(jalurData, { format: 'csv' }), 'Ekspor')), data);
  await muatKe(data, () => kx.api.get(jalurData), (r) => tabel({
    sesi: kx.sesi, keterangan: 'Bahan', baris: r.baris ?? [], kosong: 'Belum ada bahan',
    kolom: [
      { kunci: 'nama', judul: 'Nama' }, { kunci: 'sku', judul: 'SKU', kelas: 'kode' }, { kunci: 'golongan', judul: 'Golongan' },
      { kunci: 'satuan_dasar', judul: 'Satuan dasar' },
      { kunci: 'konversi', judul: 'Konversi', format: (v) => (v ?? []).filter((/** @type {any} */ k) => Number(k.faktor) !== 1).map((/** @type {any} */ k) => `${k.satuan_id} = ${formatAngka(k.faktor, { maksDesimal: 6 })}`).join(', ') || '–' },
      { kunci: 'berkedaluwarsa', judul: 'Kdl', format: (v) => (v ? 'ya' : 'tidak') },
      { kunci: 'versi', judul: 'Versi', angka: true },
      { kunci: 'aktif', judul: 'Status', format: (v) => lencana(v ? 'Aktif' : 'Nonaktif', v ? 'sukses' : 'netral') },
    ],
    aksi: boleh(kx.sesi, 'induk.ubah') && !riwayat ? (b) => h('span', { class: 'baris-tombol' },
      tombol('Versi baru', { kecil: true, onClick: () => ganti(isi, formBahan(kx, b, { setelah: kx.muatUlang })) }),
      b.aktif ? tombol('Nonaktifkan', { kecil: true, jenis: 'hantu', onClick: () => ganti(isi, formBahan(kx, { ...b, aktif: false }, { setelah: kx.muatUlang })) }) : null) : undefined,
  }));
}

/**
 * Formulir bahan (baru / versi baru / dari usulan).
 * @param {KonteksLayar} kx @param {any} awal @param {{ usulan_uuid?: string, setelah: () => void }} o
 */
export function formBahan(kx, awal, o) {
  const a = awal ?? {};
  const ada = !!a.bahan_id && !!a.versi;
  const id = masukan({ nilai: a.bahan_id ?? '' });
  id.readOnly = ada;
  const sku = masukan({ nilai: a.sku ?? '' });
  sku.readOnly = ada;
  const nama = masukan({ nilai: a.nama ?? '' });
  const golongan = pilih({ opsi: ['baku', 'kemasan', 'hasil_breakdown'].map((g) => ({ nilai: g, teks: g.replace('_', ' ') })), nilai: a.golongan ?? 'baku', kosong: null });
  const dimensi = pilih({ opsi: ['massa', 'volume', 'hitung'].map((g) => ({ nilai: g, teks: g })), nilai: a.dimensi ?? 'massa', kosong: null });
  const satuanDasar = masukan({ nilai: a.satuan_dasar ?? '' });
  satuanDasar.readOnly = ada;
  const zona = masukan({ nilai: a.zona_default ?? '' });
  const kdl = centang('Berkedaluwarsa', { dicentang: a.berkedaluwarsa ?? true });
  const aktif = centang('Aktif', { dicentang: a.aktif ?? true });
  const konv = daftarButir({
    judul: 'Konversi satuan (faktor ke satuan dasar)', awal: /** @type {Array<{ satuan_id: string, faktor: string }>} */ ((a.konversi ?? []).filter((/** @type {any} */ k) => k.satuan_id !== a.satuan_dasar).map((/** @type {any} */ k) => ({ satuan_id: k.satuan_id, faktor: formatAngka(k.faktor, { maksDesimal: 6 }) }))),
    buat: () => ({ satuan_id: '', faktor: '' }), teksTambah: '+ Satuan',
    render: (it, i, hapus) => kartuButir(`Satuan ${i + 1}`, hapus,
      medan('Satuan', masukan({ nilai: it.satuan_id, onInput: (v) => { it.satuan_id = v; } }), { nama: `konversi.${i}.satuan_id` }),
      medan('Faktor (> 0)', masukanAngka({ nilai: it.faktor, onInput: (v) => { it.faktor = v; } }).el, { nama: `konversi.${i}.faktor` })),
  });
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol(ada ? 'Simpan versi baru' : 'Simpan bahan', { jenis: 'utama', type: 'submit' });
  const form = h('form', { class: 'form kartu', novalidate: true },
    h('h2', null, ada ? `Versi baru: ${a.nama}` : o.usulan_uuid ? 'Bahan dari usulan' : 'Bahan baru'),
    ada ? catatan('SKU, id, dan satuan dasar tetap. Ganti SKU = bahan baru.') : null,
    h('div', { class: 'kisi' },
      medan('Id bahan', id, { nama: 'bahan_id', wajib: true }), medan('SKU', sku, { nama: 'sku', bantuan: 'Kosong = sama dengan id.' }), medan('Nama', nama, { nama: 'nama', wajib: true }),
      medan('Golongan', golongan, { nama: 'golongan' }), medan('Dimensi', dimensi, { nama: 'dimensi' }), medan('Satuan dasar', satuanDasar, { nama: 'satuan_dasar', wajib: true, bantuan: 'g, ml, atau pcs.' }),
      medan('Zona bawaan', zona, { nama: 'zona_default' })),
    h('div', { class: 'baris-centang' }, kdl.el, aktif.el), konv.el, status,
    h('div', { class: 'baris-tombol' }, tombol('Batal', { jenis: 'hantu', onClick: o.setelah }), simpan));
  pengendaliSimpan({
    akar: form, tombolSimpan: simpan, status, muatUlang: o.setelah,
    bangun: () => badanBahan({
      bahan_id: id.value, sku: sku.value, nama: nama.value, golongan: golongan.value, satuan_dasar: satuanDasar.value, dimensi: dimensi.value,
      berkedaluwarsa: kdl.input.checked, zona_default: zona.value, aktif: aktif.input.checked, usulan_uuid: o.usulan_uuid ?? null, konversi: konv.item,
    }),
    kirim: (badan, uuid) => kx.api.post(jalur`/induk/bahan`, { ...badan, uuid }),
    sukses: (r) => {
      kx.induk.lupakan();
      kx.umumkan(`Bahan tersimpan${r?.versi ? ` (versi ${r.versi})` : ''}.`, 'sukses');
      o.setelah();
    },
  });
  queueMicrotask(() => form.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  return form;
}

/** @param {KonteksLayar} kx @param {HTMLElement} isi */
async function harga(kx, isi) {
  const bahan = await kx.induk.bahan();
  const bahanId = kx.kueri.get('bahan_id') ?? '';
  const pBahan = pilihBahan(bahan, { nilai: bahanId, onChange: (v) => kx.pergi(`#/induk?tab=harga${v ? `&bahan_id=${encodeURIComponent(v)}` : ''}`) });
  if (pBahan.options[0]) pBahan.options[0].textContent = 'Semua bahan';
  const data = h('div');
  const jalurData = denganKueri(jalur`/harga-standar`, { bahan_id: bahanId || null });
  isi.append(h('div', { class: 'kisi' }, medan('Bahan', pBahan)), data);
  await muatKe(data, () => kx.api.get(jalurData), (r) => {
    /** @type {any[]} */
    const baris = r.baris ?? [];
    const kini = Date.now();
    return [
      tabel({
        sesi: kx.sesi, keterangan: 'Riwayat harga', baris, kosong: 'Belum ada harga standar',
        kolom: [
          { kunci: 'bahan_id', judul: 'Bahan', format: (v) => kx.induk.namaBahan(v) }, { kunci: 'versi', judul: 'Versi', angka: true },
          { kunci: 'berlaku_sejak', judul: 'Berlaku sejak', format: (v) => h('span', null, formatWaktu(v), ' ', Date.parse(v) > kini ? lencana('terjadwal', 'info') : null) },
          { kunci: 'harga_rp', judul: 'Harga / satuan dasar', angka: true, format: (v, b) => `${formatRupiah(v)} / ${kx.induk.satuanDasar(b.bahan_id)}` },
          { kunci: 'alasan', judul: 'Alasan' },
        ],
      }),
      boleh(kx.sesi, 'harga.ubah') ? formHarga(kx, bahan, bahanId) : null,
    ].filter(Boolean);
  });
}

/** @param {KonteksLayar} kx @param {any[]} bahan @param {string} bahanId */
function formHarga(kx, bahan, bahanId) {
  const pBahan = pilihBahan(bahan, { nilai: bahanId });
  const sejak = masukan({ jenis: 'date' });
  const nilai = masukanAngka({ maksDesimal: 0 });
  const alasan = masukan();
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol('Simpan harga', { jenis: 'utama', type: 'submit' });
  const form = h('form', { class: 'form kartu', novalidate: true }, h('h2', null, 'Harga standar baru'),
    h('div', { class: 'kisi' }, medan('Bahan', pBahan, { nama: 'bahan_id', wajib: true }), medan('Berlaku sejak (00.00 WIB)', sejak, { nama: 'berlaku_sejak', wajib: true }),
      medan('Harga per satuan dasar (Rp)', nilai.el, { nama: 'harga_rp', wajib: true }), medan('Alasan', alasan, { nama: 'alasan' })),
    status, h('div', { class: 'baris-tombol' }, simpan));
  pengendaliSimpan({
    akar: form, tombolSimpan: simpan, status, muatUlang: kx.muatUlang,
    bangun: () => badanHarga({ bahan_id: pBahan.value, berlaku_sejak: sejak.value, harga_rp: nilai.input.value, alasan: alasan.value }),
    kirim: (badan, uuid) => kx.api.post(jalur`/harga-standar`, { ...badan, uuid }),
    sukses: () => { kx.umumkan('Harga standar tersimpan.', 'sukses'); kx.muatUlang(); },
  });
  return form;
}

/** @param {KonteksLayar} kx @param {HTMLElement} isi */
async function lain(kx, isi) {
  const tabel2 = [['satuan', 'Satuan'], ['lokasi', 'Lokasi gudang'], ['zona', 'Zona'], ['outlet', 'Outlet'], ['par', 'Par gudang'], ['porsi', 'Porsi breakdown'], ['periode', 'Periode stok']];
  for (const [t, judul] of tabel2) {
    const d = h('div');
    isi.append(seksi(String(judul), d));
    await muatKe(d, () => kx.induk.muat(String(t)), (baris) => {
      if (!baris.length) return kosong('Belum ada data');
      const kunci = Object.keys(baris[0]).filter((k) => !['uuid', 'jenis', 'dibuat_pada', 'dibuat_oleh', 'pengirim', 'epoch_pengirim', 'versi_kontrak', 'versi_inti', 'tanda', 'membalik_uuid', 'disetujui_oleh', 'override_oleh', 'override_alasan', 'tanggal_bisnis', 'nomor'].includes(k));
      return tabel({
        sesi: kx.sesi, keterangan: String(judul), baris,
        kolom: kunci.map((k) => ({
          kunci: k, judul: k.replace(/_/g, ' '),
          format: (/** @type {any} */ v, /** @type {any} */ b) => (typeof v === 'boolean' ? (v ? 'ya' : 'tidak') : k.endsWith('_id') && k.startsWith('bahan') ? kx.induk.namaBahan(v) : /^(par|ideal|porsi)$/.test(k) ? angka(String(v), k === 'porsi' ? '' : kx.induk.satuanDasar(b.bahan_id)) : v),
        })),
      });
    });
  }
}

/**
 * Impor CSV dua tahap: periksa (tanpa menulis) lalu terapkan. 422 membawa laporan, bukan galat.
 * @param {KonteksLayar} kx
 */
function impor(kx) {
  let templat = 'bahan';
  /** @type {string | null} */
  let csv = null;
  const pTemplat = pilih({ opsi: TEMPLAT.map(([n, t]) => ({ nilai: String(n), teks: String(t) })), nilai: templat, kosong: null, onChange: (v) => { templat = v; csv = null; ganti(hasil); berkas.value = ''; } });
  const berkas = h('input', { type: 'file', accept: '.csv,text/csv' });
  const hasil = h('div', { 'aria-live': 'polite' });
  const lewati = centang('Lewati baris ditolak saat terapkan');
  const unduhTemplat = h('span');
  const gambarUnduh = () => ganti(unduhTemplat, tombolUnduh(kx, JALUR_TEMPLAT(templat), 'Unduh templat kosong'));
  gambarUnduh();
  pTemplat.addEventListener('change', gambarUnduh);
  berkas.addEventListener('change', async () => {
    const f = berkas.files?.[0];
    csv = f ? await f.text() : null;
    ganti(hasil);
  });
  /** @param {boolean} terapkan */
  async function jalan(terapkan) {
    if (!csv) return void ganti(hasil, h('p', { class: 'galat-medan', role: 'alert' }, 'Pilih berkas CSV dulu.'));
    ganti(hasil, memuat(terapkan ? 'Menerapkan…' : 'Memeriksa…'));
    try {
      const jalurImpor = terapkan ? denganKueri(JALUR_IMPOR(templat), { terapkan: 'ya', lewati_salah: lewati.input.checked ? 'ya' : null }) : JALUR_IMPOR(templat);
      const r = await kx.api.postMentah(jalurImpor, csv, 'text/csv; charset=utf-8');
      ganti(hasil, terapkan ? laporanTerapkan(kx, r.badan) : laporanPeriksa(kx, r.badan, () => void jalan(true)));
      if (terapkan && r.badan?.diterapkan) kx.induk.lupakan();
    } catch (e) {
      ganti(hasil, blokGalat(e));
    }
  }
  return seksi('Impor data induk',
    catatan('Tahap 1 memeriksa berkas tanpa menulis apa pun. Tahap 2 menerapkan baris yang sah sebagai versi baru.'),
    h('div', { class: 'kisi' }, medan('Templat', pTemplat), medan('Berkas CSV (UTF-8)', berkas)),
    h('div', { class: 'baris-tombol' }, unduhTemplat, tombol('Periksa berkas', { jenis: 'utama', onClick: () => void jalan(false) })),
    hasil, lewati.el);
}

/** @param {string} t */
const JALUR_IMPOR = (t) => jalur`/impor/${t}`;
/** @param {string} t */
const JALUR_TEMPLAT = (t) => jalur`/impor/${t}`;

/** @param {KonteksLayar} kx @param {any} lap @param {() => void} terapkan */
function laporanPeriksa(kx, lap, terapkan) {
  if (!lap) return kosong('Tidak ada laporan');
  const j = lap.jumlah ?? {};
  return h('div', { class: 'laporan-impor' },
    h('div', { class: 'kpi-baris' }, [['Total', j.total], ['Baru', j.baru], ['Berubah', j.berubah], ['Sama', j.sama], ['Ditolak', j.ditolak]].map(([l, v]) => h('div', { class: `kpi${l === 'Ditolak' && v ? ' kpi-bahaya' : ''}` }, h('span', { class: 'kpi-label' }, String(l)), h('strong', { class: 'kpi-angka' }, String(v ?? 0))))),
    !lap.berkas_sah ? h('div', { class: 'kotak-galat', role: 'alert' }, h('strong', { class: 'kotak-galat-judul' }, 'Berkas tidak sah'), h('ul', { class: 'rincian' }, (lap.masalah ?? []).map((/** @type {any} */ m) => h('li', null, `Baris ${m.baris}${m.kolom ? ` kolom ${m.kolom}` : ''}: ${m.alasan}`)))) : null,
    tabel({
      sesi: kx.sesi, keterangan: 'Hasil periksa', baris: lap.baris ?? [], kosong: 'Tidak ada baris data',
      kolom: [
        { kunci: 'baris', judul: 'Baris', angka: true }, { kunci: 'kunci', judul: 'Kunci', kelas: 'kode' },
        { kunci: 'status', judul: 'Status', format: (v) => lencana(v, v === 'ditolak' ? 'bahaya' : v === 'sama' ? 'netral' : v === 'baru' ? 'sukses' : 'info') },
        { kunci: 'masalah', judul: 'Masalah', format: (v) => (v ?? []).map((/** @type {any} */ m) => `${m.kolom ? `${m.kolom}: ` : ''}${m.alasan}`).join('; ') || '–' },
      ],
    }),
    lap.berkas_sah ? h('div', { class: 'baris-tombol' }, tombol(lap.dapat_diterapkan ? 'Terapkan' : 'Terapkan (lewati baris ditolak harus dicentang)', { jenis: 'utama', onClick: terapkan })) : null);
}

/** @param {KonteksLayar} kx @param {any} r */
function laporanTerapkan(kx, r) {
  if (!r) return kosong('Tidak ada hasil');
  const j = r.jumlah ?? {};
  return h('div', { class: 'laporan-impor' },
    r.diterapkan ? h('div', { class: 'kotak-sukses', role: 'status' }, h('strong', null, 'Impor diterapkan.'))
      : h('div', { class: 'kotak-galat', role: 'alert' }, h('strong', { class: 'kotak-galat-judul' }, r.ditahan === 'ada_baris_ditolak' ? 'Ditahan: ada baris ditolak' : r.ditahan === 'berkas_rusak' ? 'Ditahan: berkas rusak' : 'Sebagian gagal'),
        h('p', null, r.ditahan === 'ada_baris_ditolak' ? 'Perbaiki berkas atau centang "Lewati baris ditolak".' : 'Lihat rincian per baris.')),
    h('p', { class: 'meta' }, `Baru ${j.baru ?? 0} · berubah ${j.berubah ?? 0} · sama ${j.sama ?? 0} · ditolak ${j.ditolak ?? 0} · gagal ${j.gagal ?? 0} · dibatalkan ${j.dibatalkan ?? 0} (${r.mode === 'per_baris' ? 'per baris' : 'semua atau tidak'})`),
    r.ditahan ? laporanPeriksa(kx, r.laporan, () => undefined) : tabel({
      sesi: kx.sesi, keterangan: 'Hasil terapkan', baris: r.baris ?? [],
      kolom: [{ kunci: 'baris', judul: 'Baris', angka: true }, { kunci: 'kunci', judul: 'Kunci' }, { kunci: 'hasil', judul: 'Hasil', format: (v) => lencana(v, /gagal|ditolak|dibatalkan/.test(v) ? 'bahaya' : 'sukses') },
        { kunci: 'versi', judul: 'Versi', angka: true }, { kunci: 'pesan', judul: 'Pesan' }],
    }));
}

/** @param {KonteksLayar} kx */
function formBatas(kx) {
  const kode = pilih({ opsi: KODE_BATAS.map((k) => ({ nilai: k, teks: k.replace('_', ' ') })), kosong: null });
  const nilai = masukanAngka({ maksDesimal: 0 });
  const aktif = centang('Aktif', { dicentang: true });
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol('Simpan batas', { jenis: 'utama', type: 'submit' });
  const form = h('form', { class: 'form kartu', novalidate: true },
    catatan('Batas persetujuan (R9/R10) dalam Rupiah, kecuali verifikasi_hari dalam hari. Disimpan sebagai versi baru.'),
    h('div', { class: 'kisi' }, medan('Kode', kode, { nama: 'kode' }), medan('Nilai', nilai.el, { nama: 'nilai', wajib: true })), aktif.el,
    status, h('div', { class: 'baris-tombol' }, simpan));
  pengendaliSimpan({
    akar: form, tombolSimpan: simpan, status, tanpaUuid: true,
    bangun: () => badanBatas({ kode: kode.value, nilai: nilai.input.value, aktif: aktif.input.checked }),
    kirim: (badan) => kx.api.post(jalur`/batas`, badan),
    sukses: (r) => { kx.umumkan(`Batas ${r.kode} versi ${r.versi}: ${formatAngka(r.nilai)}.`, 'sukses'); kx.muatUlang(); },
  });
  return seksi('Batas persetujuan', form);
}

