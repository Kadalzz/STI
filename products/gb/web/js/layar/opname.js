// @ts-check
/**
 * Opname (G10): buka (KG; OW bila KG absen, alasan), hitung/hitung ulang (SG, KG) semua lot
 * bersaldo per zona, setujui/tolak (KG/OW ≠ pembuat). Draf dibaca dari `GET /opname` dan
 * `GET /opname/{id}`; tanggal opname periode dari `GET /induk/periode`: di luar tanggal itu tombol
 * Buka nonaktif kecuali opname ulang beralasan. DP tidak dihitung.
 */
import { ganti, h, uuidAcak } from '../dom.js';
import {
  angka, blokGalat, catatan, daftarButir, kartuButir, kepalaLayar, kosong, lencana, masukan, masukanAngka, medan, memuat, muatKe, pengendaliSimpan, seksi, tabel, tombol, tombolTransisi,
} from '../komponen.js';
import { bandingkan, formatAngka, kurangi, uraiMasukan } from '../logika/angka.js';
import { badanHitungOpname } from '../logika/badan.js';
import { denganKueri, jalur } from '../logika/jalur.js';
import { boleh, lokasiSesi } from '../logika/menu.js';
import { formatTanggal, formatWaktu, tanggalWib } from '../logika/waktu.js';
import { pilihBahan } from '../pemilih.js';

/** @typedef {import('../komponen.js').KonteksLayar} KonteksLayar */

const NADA = { Dibuka: 'info', Dihitung: 'peringatan', Disetujui: 'sukses', Ditolak: 'bahaya' };

/** @param {KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  await kx.induk.bahan().catch(() => []);
  const drafId = kx.param[0];
  wadah.append(kepalaLayar('Opname', 'Hitung fisik semua lot bersaldo. Persetujuan mengunci tanggal sebelum opname.'));
  if (drafId) return detail(kx, wadah, drafId);
  if (boleh(kx.sesi, 'opname.buka')) wadah.append(await formBuka(kx));
  const isi = h('div');
  wadah.append(seksi('Sesi opname', isi));
  await muatKe(isi, () => kx.api.get(jalur`/opname`), (r) => tabel({
    sesi: kx.sesi, keterangan: 'Sesi opname', baris: r.baris ?? [], kosong: 'Belum ada sesi opname',
    kolom: [
      { kunci: 'isi', judul: 'Lokasi', format: (v) => v?.lokasi_id ?? '–' },
      { kunci: 'isi', judul: 'Tanggal opname', format: (v) => formatTanggal(v?.tanggal_opname) },
      { kunci: 'status', judul: 'Status', format: (v) => lencana(v, /** @type {any} */ (NADA)[v] ?? 'netral') },
      { kunci: 'pemilik', judul: 'Pembuka' },
      { kunci: 'isi', judul: 'Penghitung', format: (v) => v?.penghitung ?? '–' },
      { kunci: 'isi', judul: 'Lot', angka: true, format: (v) => String((v?.item ?? []).length || '–') },
      { kunci: 'diubah_pada', judul: 'Diubah', format: (v) => formatWaktu(v) },
    ],
    aksi: (b) => h('a', { class: `tombol ${b.status === 'Dibuka' || b.status === 'Dihitung' ? 'tombol-utama' : 'tombol-biasa'} kecil`, href: `#/opname/${b.draf_id}` },
      b.status === 'Dibuka' ? 'Hitung' : b.status === 'Dihitung' ? 'Tinjau' : 'Lihat'),
  }));
}

/** @param {KonteksLayar} kx */
async function formBuka(kx) {
  const hari = tanggalWib(new Date());
  /** @type {any} */
  let periode = null;
  try {
    periode = ((await kx.induk.muat('periode')) ?? []).find((/** @type {any} */ p) => p.mulai <= hari && hari <= p.akhir) ?? null;
  } catch {
    periode = null;
  }
  const hariOpname = !!periode && periode.tanggal_opname === hari;
  const alasan = masukan({ placeholder: hariOpname ? 'opsional' : 'wajib: alasan opname ulang' });
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol(hariOpname ? 'Buka opname' : 'Buka opname ulang', { jenis: 'utama', type: 'submit', nonaktif: !hariOpname });
  const perluAlasan = !hariOpname || !kx.sesi.peran.includes('KG');
  alasan.addEventListener('input', () => { simpan.disabled = perluAlasan && !alasan.value.trim(); });
  const form = h('form', { class: 'form kartu', novalidate: true },
    h('p', { class: hariOpname ? 'meta' : 'teks-peringatan' }, periode
      ? `Periode ${periode.periode} (${formatTanggal(periode.mulai)} – ${formatTanggal(periode.akhir)}), tanggal opname ${formatTanggal(periode.tanggal_opname)}.${hariOpname ? ' Hari ini tanggal opname.' : ' Hari ini bukan tanggal opname: hanya opname ulang dengan alasan.'}`
      : 'Periode stok hari ini tidak ditemukan.'),
    h('p', { class: 'meta' }, `Lokasi opname mengikuti lokasi pengguna yang ditetapkan server (${lokasiSesi(kx.sesi)}).`),
    h('div', { class: 'kisi' }, medan('Alasan', alasan, { nama: 'alasan', wajib: perluAlasan })),
    kx.sesi.peran.includes('KG') ? null : catatan('Owner membuka opname hanya bila Kepala Gudang absen; alasan wajib.'),
    status, h('div', { class: 'baris-tombol' }, simpan));
  pengendaliSimpan({
    akar: form, tombolSimpan: simpan, status, muatUlang: kx.muatUlang, tanpaUuid: true,
    bangun: () => {
      if (perluAlasan && !alasan.value.trim()) return { ok: false, galat: { alasan: 'alasan wajib' } };
      return { ok: true, badan: { ...(alasan.value.trim() ? { alasan: alasan.value.trim() } : {}) } };
    },
    kirim: (badan) => kx.api.post(jalur`/opname`, { ...badan, draf_id: uuidAcak() }),
    sukses: (r) => {
      kx.umumkan('Opname dibuka.', 'sukses');
      kx.pergi(`#/opname/${r.draf_id}`);
    },
  });
  return seksi('Buka opname', form);
}

/** @param {KonteksLayar} kx @param {HTMLElement} wadah @param {string} drafId */
async function detail(kx, wadah, drafId) {
  const tempat = h('div', { class: 'layar' });
  wadah.append(tempat);
  ganti(tempat, memuat());
  /** @type {any} */
  let d;
  try {
    d = await kx.api.get(jalur`/opname/${drafId}`);
  } catch (e) {
    return void ganti(tempat, blokGalat(e, { muatUlang: kx.muatUlang }), h('a', { href: '#/opname', class: 'tombol tombol-biasa' }, 'Daftar opname'));
  }
  const isi = d.isi ?? {};
  const kepala = h('div', { class: 'kartu' },
    h('div', { class: 'kartu-kepala' }, h('h2', null, `Opname ${isi.lokasi_id ?? ''} · ${formatTanggal(isi.tanggal_opname)}`), lencana(d.status, /** @type {any} */ (NADA)[d.status] ?? 'netral')),
    h('p', { class: 'meta' }, `Dibuka ${d.pemilik}${isi.penghitung ? ` · dihitung ${isi.penghitung}` : ''}${isi.alasan ? ` · alasan: ${isi.alasan}` : ''} · diubah ${formatWaktu(d.diubah_pada)}`));
  /** @type {HTMLElement[]} */
  const bagian = [kepala];
  if (d.status === 'Dihitung') bagian.push(tinjau(kx, d));
  if ((d.status === 'Dibuka' || d.status === 'Dihitung') && boleh(kx.sesi, 'opname.hitung')) bagian.push(await formHitung(kx, d));
  if (d.status === 'Disetujui' || d.status === 'Ditolak') bagian.push(tinjau(kx, d));
  ganti(tempat, ...bagian, h('a', { href: '#/opname', class: 'tombol tombol-hantu' }, 'Kembali ke daftar'));
}

/** Hasil hitung: sistem saat hitung, fisik, selisih + setujui/tolak. @param {KonteksLayar} kx @param {any} d */
function tinjau(kx, d) {
  /** @type {any[]} */
  const item = d.isi?.item ?? [];
  kx.induk.catatLot(item);
  const t = tabel({
    sesi: kx.sesi, keterangan: 'Hasil hitung', baris: item, kosong: 'Belum dihitung',
    kolom: [
      { kunci: 'bahan_id', judul: 'Bahan', format: (v) => kx.induk.namaBahan(v) },
      { kunci: 'lot_id', judul: 'Lot', format: (v) => (v ? h('span', { class: 'kode-lot' }, kx.induk.namaLot(v)) : lencana('lot baru', 'info')) },
      { kunci: 'sistem_saat_hitung', judul: 'Sistem saat hitung', angka: true, format: (v, b) => angka(v, kx.induk.satuanDasar(b.bahan_id)) },
      { kunci: 'fisik', judul: 'Fisik', angka: true, format: (v, b) => angka(v, kx.induk.satuanDasar(b.bahan_id)) },
      {
        kunci: 'fisik', judul: 'Selisih', angka: true,
        format: (v, b) => { const s = kurangi(String(v), String(b.sistem_saat_hitung ?? '0')); return h('span', { class: bandingkan(s, '0') === 0 ? '' : 'teks-peringatan' }, formatAngka(s)); },
      },
    ],
  });
  const aksi = h('div', { class: 'baris-tombol' });
  if (d.status === 'Dihitung') {
    const milik = d.pemilik === kx.sesi.pengguna_id || d.isi?.penghitung === kx.sesi.pengguna_id;
    if (boleh(kx.sesi, 'opname.setujui')) {
      aksi.append(tombolTransisi(kx, {
        teks: 'Setujui opname', alasan: 'opsional', kecil: false, jalur: jalur`/opname/${d.draf_id}/setujui`,
        pesan: 'Penyesuaian = fisik − saldo saat persetujuan. Bila saldo lot berubah sejak dihitung, isi alasan atau minta hitung ulang.',
        setelah: (r) => { kx.umumkan((r?.selisih_berubah ?? []).length ? 'Disetujui dengan tanda selisih berubah.' : 'Opname disetujui; tanggal dikunci.', 'sukses'); kx.muatUlang(); },
      }));
    }
    if (boleh(kx.sesi, 'opname.tolak')) aksi.append(tombolTransisi(kx, { teks: 'Tolak', bahaya: true, alasan: 'wajib', kecil: false, jalur: jalur`/opname/${d.draf_id}/tolak`, setelah: kx.muatUlang }));
    if (milik && aksi.childElementCount) aksi.prepend(h('span', { class: 'meta' }, 'Persetujuan harus oleh pengguna selain pembuka/penghitung.'));
  }
  return seksi('Hasil hitung', t, aksi.childElementCount ? aksi : null);
}

/** @param {KonteksLayar} kx @param {any} d */
async function formHitung(kx, d) {
  const lokasi = d.isi?.lokasi_id ?? lokasiSesi(kx.sesi);
  /** @type {any[]} */
  const lot = (await kx.api.get(denganKueri(jalur`/stok/lot`, { lokasi_id: lokasi }))).baris ?? [];
  kx.induk.catatLot(lot);
  const bahan = await kx.induk.bahan();
  /** @type {Map<string, string>} */
  const lama = new Map((d.isi?.item ?? []).filter((/** @type {any} */ i) => i.lot_id).map((/** @type {any} */ i) => [i.lot_id, formatAngka(i.fisik)]));
  /** @type {Map<string, ReturnType<typeof masukanAngka>>} */
  const input = new Map();
  /** @type {Map<string, any[]>} */
  const perZona = new Map();
  for (const l of lot) {
    const z = l.zona_id ?? 'tanpa zona';
    perZona.set(z, [...(perZona.get(z) ?? []), l]);
  }
  const kelompok = [...perZona].map(([zona, daftar]) => h('fieldset', { class: 'kelompok-butir' }, h('legend', null, `Zona ${zona}`),
    ...daftar.map((l) => {
      const selisih = h('output', { class: 'selisih', 'aria-live': 'polite' });
      const m = masukanAngka({
        nilai: lama.get(l.lot_id) ?? '', satuan: () => kx.induk.satuanDasar(l.bahan_id),
        onInput: (v) => {
          const r = uraiMasukan(v);
          ganti(selisih, r.ok ? `selisih ${formatAngka(kurangi(r.nilai, l.jumlah))}` : '');
          selisih.classList.toggle('teks-peringatan', r.ok && bandingkan(r.nilai, l.jumlah) !== 0);
        },
      });
      m.input.id = `fisik-${l.lot_id}`;
      input.set(l.lot_id, m);
      return h('div', { class: 'baris-hitung', dataset: { medan: `lot.${l.lot_id}` } },
        h('div', { class: 'info-hitung' }, h('strong', null, l.nama ?? l.bahan_id), h('span', { class: 'kode-lot' }, l.kode_lot),
          h('span', { class: 'meta' }, `kdl ${formatTanggal(l.kedaluwarsa)} · sistem `, angka(l.jumlah, kx.induk.satuanDasar(l.bahan_id)))),
        h('label', { class: 'sr', for: m.input.id }, `Fisik ${l.kode_lot}`),
        m.el, selisih, h('p', { class: 'galat-medan' }));
    })));
  /** @type {Array<{ bahan_id: string, fisik: string, kedaluwarsa: string }>} */
  const awalBaru = (d.isi?.item ?? []).filter((/** @type {any} */ i) => !i.lot_id).map((/** @type {any} */ i) => ({ bahan_id: i.bahan_id, fisik: formatAngka(i.fisik), kedaluwarsa: i.kedaluwarsa ?? '' }));
  const baru = daftarButir({
    judul: 'Lot tak dikenal (ditemukan saat hitung)', awal: awalBaru, buat: () => ({ bahan_id: '', fisik: '', kedaluwarsa: '' }), teksTambah: '+ Lot tak dikenal',
    render: (it, i, hapus) => kartuButir(`Lot baru ${i + 1}`, hapus,
      medan('Bahan', pilihBahan(bahan, { nilai: it.bahan_id, onChange: (v) => { it.bahan_id = v; } }), { nama: `baru.${i}.bahan_id` }),
      medan('Fisik', masukanAngka({ nilai: it.fisik, onInput: (v) => { it.fisik = v; } }).el, { nama: `baru.${i}.fisik` }),
      medan('Kedaluwarsa', masukan({ jenis: 'date', nilai: it.kedaluwarsa, onInput: (v) => { it.kedaluwarsa = v; } }), { nama: `baru.${i}.kedaluwarsa` })),
  });
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol(d.status === 'Dihitung' ? 'Simpan hitung ulang' : 'Simpan hitungan', { jenis: 'utama', type: 'submit' });
  const form = h('form', { class: 'form', novalidate: true },
    catatan('Semua lot bersaldo wajib diisi (0 bila habis).'),
    lot.length ? null : kosong('Tidak ada lot bersaldo di lokasi ini'), ...kelompok, baru.el, status, h('div', { class: 'baris-tombol' }, simpan));
  pengendaliSimpan({
    akar: form, tombolSimpan: simpan, status, muatUlang: kx.muatUlang, tanpaUuid: true, kx: () => ({ namaBahan: kx.induk.namaBahan, namaLot: kx.induk.namaLot }),
    bangun: () => {
      const hb = badanHitungOpname({
        item: [
          ...lot.map((l) => ({ lot_id: l.lot_id, fisik: input.get(l.lot_id)?.input.value ?? '' })),
          ...baru.item.map((b) => ({ lot_id: null, bahan_id: b.bahan_id, fisik: b.fisik, kedaluwarsa: b.kedaluwarsa, berkedaluwarsa: !!kx.induk.cariBahan(b.bahan_id)?.berkedaluwarsa })),
        ],
      });
      if (hb.ok) return hb;
      /** @type {Record<string, string>} */
      const g = {};
      for (const [k, v] of Object.entries(hb.galat)) {
        const m = /^item\.(\d+)\.(\w+)$/.exec(k);
        const i = m ? Number(m[1]) : -1;
        if (m && i < lot.length) g[`lot.${lot[i]?.lot_id}`] = v;
        else if (m) g[`baru.${i - lot.length}.${m[2]}`] = v;
        else g[k] = v;
      }
      return { ok: false, galat: g };
    },
    kirim: (badan) => kx.api.post(jalur`/opname/${d.draf_id}/hitung`, badan),
    sukses: () => {
      kx.umumkan('Hitungan tersimpan. Menunggu persetujuan (bukan pembuka/penghitung).', 'sukses');
      kx.muatUlang();
    },
  });
  return seksi(d.status === 'Dihitung' ? 'Hitung ulang' : 'Hitung fisik', form);
}
