// @ts-check
/**
 * Kesehatan (semua peran; coba lagi AP/OW): alarm, kotak keluar per status (merah bila antre
 * tertua > 15 menit), baris ditahan, nomor diterima/berurutan/hilang, epoch GB dan mitra,
 * detak, antrean KG dan menunggu asal.
 */
import { ganti, h } from '../dom.js';
import { blokGalat, catatan, kepalaLayar, kosong, lencana, memuat, seksi, tabel, tombol, tombolTransisi } from '../komponen.js';
import { jalur } from '../logika/jalur.js';
import { boleh } from '../logika/menu.js';
import { formatDurasi, formatWaktu, tingkatAntre, umurDetik } from '../logika/waktu.js';

/** @param {import('../komponen.js').KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const isi = h('div', { class: 'kisi-kesehatan' });
  wadah.append(kepalaLayar('Kesehatan', 'Jalur dokumen GB ↔ POS dan antrean kerja.', tombol('Segarkan', { onClick: kx.muatUlang })), isi);
  ganti(isi, memuat());
  const ambil = async (/** @type {string} */ t) => {
    try {
      return { ok: true, data: await kx.api.get(JALUR[t]?.() ?? '') };
    } catch (e) {
      return { ok: false, galat: e };
    }
  };
  const [alarm, kotak, nomor, antrean, detak] = await Promise.all(['alarm', 'kotak-keluar', 'nomor', 'antrean', 'detak'].map(ambil));
  const kini = Date.now();
  /** @param {{ ok: boolean, data?: any, galat?: unknown }} h0 @param {(d: any) => Node | Array<Node | null | false | undefined>} f */
  const atau = (h0, f) => (h0.ok ? f(h0.data) : blokGalat(h0.galat));
  ganti(isi,
    seksi('Alarm', atau(alarm, (d) => ((d.alarm ?? []).length ? tabel({
      sesi: kx.sesi, keterangan: 'Alarm', baris: d.alarm,
      kolom: [
        { kunci: 'sumber', judul: 'Sumber', format: (v) => String(v).replace(/_/g, ' ') },
        { kunci: 'umur_detik', judul: 'Umur', format: (v, b) => lencana(formatDurasi(v), b.merah ? 'bahaya' : 'peringatan') },
        { kunci: 'jumlah', judul: 'Jumlah', angka: true }, { kunci: 'pesan', judul: 'Keterangan' },
      ],
    }) : kosong('Tidak ada alarm')))),
    seksi('Kotak keluar ke POS', atau(kotak, (d) => {
      const tingkat = tingkatAntre(d.umur_antre_tertua_detik);
      return [
        h('div', { class: `kpi kpi-besar kpi-${tingkat === 'merah' ? 'bahaya' : 'biasa'}`, role: tingkat === 'merah' ? 'alert' : undefined },
          h('span', { class: 'kpi-label' }, 'Antre tertua'),
          h('strong', { class: 'kpi-angka' }, d.umur_antre_tertua_detik === null || d.umur_antre_tertua_detik === undefined ? 'kosong' : formatDurasi(d.umur_antre_tertua_detik)),
          tingkat === 'merah' ? h('span', null, 'Lebih dari 15 menit: POS mungkin mati.') : null),
        tabel({
          sesi: kx.sesi, keterangan: 'Per status', baris: d.per_status ?? [], kosong: 'Kotak keluar kosong',
          kolom: [{ kunci: 'penerima', judul: 'Penerima' }, { kunci: 'status', judul: 'Status', format: (v) => lencana(v, v === 'ditahan' ? 'bahaya' : v === 'antre' ? 'peringatan' : 'sukses') },
            { kunci: 'jumlah', judul: 'Jumlah', angka: true }, { kunci: 'tertua', judul: 'Tertua', format: (v) => `${formatWaktu(v)} (${formatDurasi(umurDetik(v, kini))})` }],
        }),
        (d.ditahan ?? []).length ? seksi('Ditahan (ditolak penerima)', tabel({
          sesi: kx.sesi, keterangan: 'Baris ditahan', baris: d.ditahan,
          kolom: [{ kunci: 'id', judul: 'Id', angka: true }, { kunci: 'jenis', judul: 'Jenis' }, { kunci: 'nomor', judul: 'Nomor', angka: true },
            { kunci: 'percobaan', judul: 'Percobaan', angka: true }, { kunci: 'galat_terakhir', judul: 'Galat terakhir' }],
          aksi: (b) => (boleh(kx.sesi, 'antrean.coba_lagi') ? tombolTransisi(kx, { teks: 'Coba lagi', alasan: 'tidak', jalur: jalur`/kotak-keluar/${b.id}/coba-lagi`, setelah: kx.muatUlang }) : null),
        })) : null,
      ].filter(Boolean);
    })),
    seksi('Nomor dan epoch', atau(nomor, (d) => [
      h('p', { class: 'meta' }, `Epoch GB: ${typeof d.epoch_gb === 'object' ? JSON.stringify(d.epoch_gb) : d.epoch_gb}`),
      tabel({ sesi: kx.sesi, keterangan: 'Penghitung nomor GB', baris: d.penghitung ?? [], kolom: [{ kunci: 'jenis', judul: 'Jenis' }, { kunci: 'terakhir', judul: 'Nomor terakhir', angka: true }] }),
      tabel({
        sesi: kx.sesi, keterangan: 'Nomor diterima dari mitra',
        baris: Object.entries(d.diterima ?? {}).flatMap(([mitra, v]) => Object.keys(v?.nomor_terakhir ?? {}).map((j) => ({
          mitra, jenis: j, terakhir: v.nomor_terakhir?.[j], berurutan: v.nomor_berurutan?.[j],
        }))),
        kosong: 'Belum ada dokumen diterima',
        kolom: [{ kunci: 'mitra', judul: 'Mitra' }, { kunci: 'jenis', judul: 'Jenis' }, { kunci: 'terakhir', judul: 'Terakhir', angka: true },
          { kunci: 'berurutan', judul: 'Berurutan', angka: true, format: (v, b) => h('span', { class: v < b.terakhir ? 'teks-peringatan' : '' }, String(v ?? '–')) }],
      }),
      Object.keys(d.hilang ?? {}).length ? h('div', { class: 'kotak-galat peringatan', role: 'status' }, h('strong', { class: 'kotak-galat-judul' }, 'Nomor GB hilang'),
        h('ul', { class: 'rincian' }, Object.entries(d.hilang).map(([j, n]) => h('li', null, `${j}: ${(/** @type {number[]} */ (n)).join(', ')}`))),
        boleh(kx.sesi, 'dokumen_hilang.ketik') ? h('a', { class: 'tombol tombol-biasa kecil', href: '#/ketik-ulang' }, 'Ketik ulang') : null) : null,
      (d.epoch_mitra ?? []).length ? tabel({ sesi: kx.sesi, keterangan: 'Epoch mitra', baris: d.epoch_mitra, kolom: [{ kunci: 'mitra', judul: 'Mitra' }, { kunci: 'epoch', judul: 'Epoch', angka: true }, { kunci: 'diamati_pada', judul: 'Diamati', format: (v) => formatWaktu(v) }] }) : null,
    ].filter(Boolean))),
    seksi('Detak', atau(detak, (d) => (d.detak_terakhir
      ? h('p', null, `Detak terakhir ${formatWaktu(d.detak_terakhir)} (${formatDurasi(umurDetik(d.detak_terakhir, kini))} lalu) · ${d.jumlah} baris`)
      : catatan('Belum ada detak tercatat.', 'peringatan')))),
    seksi('Antrean kepala gudang', atau(antrean, (d) => [
      (d.antrean_kg ?? []).length ? tabel({
        sesi: kx.sesi, keterangan: 'Antrean KG', baris: d.antrean_kg,
        kolom: [{ kunci: 'id', judul: 'Id', angka: true }, { kunci: 'isi', judul: 'Perkara', format: (v) => (v?.alasan ?? v?.jenis ?? JSON.stringify(v)).toString().slice(0, 120) },
          { kunci: 'dibuat_pada', judul: 'Sejak', format: (v) => `${formatDurasi(umurDetik(v, kini))} lalu` }, { kunci: 'galat_terakhir', judul: 'Galat' }],
      }) : kosong('Antrean KG kosong'),
      (d.menunggu_asal ?? []).length ? seksi('Menunggu asal', tabel({
        sesi: kx.sesi, keterangan: 'Menunggu asal', baris: d.menunggu_asal,
        kolom: [{ kunci: 'pengirim', judul: 'Pengirim' }, { kunci: 'jenis', judul: 'Jenis' }, { kunci: 'nomor', judul: 'Nomor', angka: true },
          { kunci: 'diterima_pada', judul: 'Menunggu', format: (v) => lencana(formatDurasi(umurDetik(v, kini)), umurDetik(v, kini) > 3600 ? 'bahaya' : 'peringatan') }],
      })) : null,
    ].filter(Boolean))));
}

/** @type {Record<string, () => string>} */
const JALUR = {
  alarm: () => jalur`/kesehatan/alarm`,
  'kotak-keluar': () => jalur`/kesehatan/kotak-keluar`,
  nomor: () => jalur`/kesehatan/nomor`,
  antrean: () => jalur`/kesehatan/antrean`,
  detak: () => jalur`/kesehatan/detak`,
};
