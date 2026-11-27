// @ts-check
/**
 * Pengiriman / kiriman berjalan (KG, OW; lihat SG): `GET /kiriman` per status dengan batas
 * terima dan sisa jam (negatif = lewat batas); Terlambat di atas. Balik kiriman (KG, OW) hanya
 * bila belum ada penerimaan outlet; verifikasi selisih untuk Terlambat / Ada selisih.
 */
import { h } from '../dom.js';
import { angka, kepalaLayar, kosong, lencana, muatKe, nadaStatus, noDok, tabel, tombolTransisi, tombolUnduh } from '../komponen.js';
import { bandingkan, formatAngka, tambah } from '../logika/angka.js';
import { denganKueri, jalur } from '../logika/jalur.js';
import { boleh } from '../logika/menu.js';
import { formatWaktu } from '../logika/waktu.js';
import { tabPil } from './induk.js';

const STATUS = [['berjalan', 'Berjalan'], ['Terlambat', 'Terlambat'], ['Ada selisih', 'Ada selisih'], ['Diterima', 'Diterima'], ['Terverifikasi', 'Terverifikasi'], ['semua', 'Semua']];
const BERJALAN = ['Terlambat', 'Ada selisih', 'Dikirim'];
const URUT = { Terlambat: 0, 'Ada selisih': 1, Dikirim: 2 };

/** @param {import('../komponen.js').KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const status = STATUS.some(([s]) => s === kx.kueri.get('status')) ? String(kx.kueri.get('status')) : 'berjalan';
  const jalurData = denganKueri(jalur`/kiriman`, { status: status === 'berjalan' || status === 'semua' ? null : status, batas: 500 });
  const isi = h('div');
  wadah.append(
    kepalaLayar('Pengiriman', 'Kiriman ke outlet: batas terima, sisa jam, dan selisih. Terlambat di atas.', tombolUnduh(kx, denganKueri(jalurData, { format: 'csv' }), 'Ekspor')),
    tabPil(/** @type {Array<[string, string]>} */ (STATUS), status, (s) => kx.pergi(`#/kiriman?status=${encodeURIComponent(s)}`)),
    isi);
  await kx.induk.bahan().catch(() => []);
  await muatKe(isi, () => kx.api.get(jalurData), (r) => {
    /** @type {any[]} */
    let baris = r.baris ?? [];
    if (status === 'berjalan') baris = baris.filter((k) => !k.dibalik && BERJALAN.includes(k.status));
    baris.sort((a, b) => (/** @type {Record<string, number>} */ (URUT)[a.status] ?? 9) - (/** @type {Record<string, number>} */ (URUT)[b.status] ?? 9) || b.nomor - a.nomor);
    if (!baris.length) return kosong(status === 'berjalan' ? 'Semua kiriman diterima' : 'Tidak ada kiriman dengan status ini');
    return tabel({
      sesi: kx.sesi, keterangan: 'Kiriman', baris,
      kolom: [
        { kunci: 'nomor', judul: 'Nomor', format: (_v, b) => noDok(b) },
        { kunci: 'outlet_id', judul: 'Outlet', kelas: 'nowrap' },
        { kunci: 'item', judul: 'Isi', format: (v) => ringkasButir(kx, v ?? []) },
        { kunci: 'dikirim_pada', judul: 'Dikirim', format: (v) => formatWaktu(v) },
        { kunci: 'batas_terima_pada', judul: 'Batas terima', format: (v) => formatWaktu(v) },
        {
          kunci: 'sisa_jam', judul: 'Sisa', angka: true,
          format: (v, b) => (b.dibalik || !BERJALAN.includes(b.status) || v === null ? '–'
            : bandingkan(String(v), '0') < 0 ? lencana(`lewat ${formatAngka(String(v).slice(1), { maksDesimal: 1 })} j`, 'bahaya') : `${formatAngka(String(v), { maksDesimal: 1 })} j`),
        },
        { kunci: 'status', judul: 'Status', format: (v, b) => lencana(b.dibalik ? 'Dibalik' : v ?? '–', b.dibalik ? 'bahaya' : v === 'Dikirim' ? 'info' : nadaStatus(v)) },
        { kunci: 'nilai', judul: 'Nilai', nilai: true, angka: true, format: (_v, b) => totalNilai(b.item ?? []) },
      ],
      aksi: (b) => (b.dibalik ? null : h('span', { class: 'baris-tombol' },
        boleh(kx.sesi, 'verifikasi.simpan') && ['Terlambat', 'Ada selisih'].includes(b.status) ? h('a', { class: 'tombol tombol-utama kecil', href: `#/verifikasi/${b.uuid}` }, 'Verifikasi') : null,
        boleh(kx.sesi, 'kiriman.balik') && ['Dikirim', 'Terlambat'].includes(b.status) ? tombolTransisi(kx, {
          teks: 'Balik', bahaya: true, alasan: 'wajib', jalur: jalur`/kiriman/${b.uuid}/balik`,
          pesan: 'Hanya bila outlet belum menerima. Stok kembali ke GB-01 dan pembalik terbit ke POS.', setelah: kx.muatUlang,
        }) : null)),
    });
  });
}

/** @param {import('../komponen.js').KonteksLayar} kx @param {any[]} item */
function ringkasButir(kx, item) {
  const per = new Map();
  for (const i of item) per.set(i.bahan_id, [...(per.get(i.bahan_id) ?? []), i]);
  return h('span', { class: 'ringkas-butir' }, [...per].map(([bahan, lot], n) => h('span', null, n ? ', ' : '', `${kx.induk.namaBahan(bahan)} `,
    angka(lot.reduce((/** @type {string} */ a, /** @type {any} */ l) => tambah(a, String(l.jumlah_dasar)), "0"), kx.induk.satuanDasar(bahan)), ` (${lot.length} lot)`)));
}

/** @param {any[]} item */
function totalNilai(item) {
  if (!item.some((i) => i.nilai_rp !== undefined)) return '';
  const t = item.reduce((a, i) => a + BigInt(i.nilai_rp ?? 0), 0n);
  return `Rp ${formatAngka(t.toString(), { maksDesimal: 0 })}`;
}

