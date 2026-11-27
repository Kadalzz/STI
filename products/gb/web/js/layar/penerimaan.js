// @ts-check
/**
 * Penerimaan barang (G7): PO yang menunggu barang → formulir terima (di `po.js`); daftar
 * penerimaan dari `GET /penerimaan` untuk koreksi faktur dan balik (KG ≠ pembuat, OW).
 */
import { h } from '../dom.js';
import { kepalaLayar, lencana, muatKe, nadaStatus, noDok, seksi, tabel, tombolTransisi } from '../komponen.js';
import { jalur } from '../logika/jalur.js';
import { boleh } from '../logika/menu.js';
import { formatTanggal } from '../logika/waktu.js';
import * as po from './po.js';

const MENUNGGU = ['Disetujui', 'Dikirim ke supplier', 'Diterima sebagian'];

/** @param {import('../komponen.js').KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  if (kx.param[0]) return po.tampil({ ...kx, param: ['terima', kx.param[0] === 'tanpa-po' ? '' : kx.param[0]] }, wadah);
  const vendor = await kx.induk.muat('vendor').catch(() => []);
  const namaVendor = (/** @type {string} */ v) => vendor.find((x) => x.vendor_id === v)?.nama ?? v;
  const isi = h('div');
  const riwayat = h('div');
  wadah.append(kepalaLayar('Penerimaan barang', 'PO yang menunggu barang datang. Setiap butir menjadi lot baru di GB-01.',
    boleh(kx.sesi, 'penerimaan.simpan') ? h('a', { class: 'tombol tombol-biasa', href: '#/penerimaan/tanpa-po' }, 'Terima tanpa PO') : null),
  seksi('Menunggu barang', isi), seksi('Penerimaan terakhir', riwayat));
  await Promise.all([
    muatKe(isi, () => kx.api.get(jalur`/po?batas=500`), (r) => tabel({
      sesi: kx.sesi, keterangan: 'PO menunggu barang', baris: (r.baris ?? []).filter((/** @type {any} */ p) => MENUNGGU.includes(p.status)), kosong: 'Tidak ada PO yang menunggu barang',
      kolom: [
        { kunci: 'nomor', judul: 'PO', format: (_v, b) => noDok(b) },
        { kunci: 'vendor_id', judul: 'Vendor', format: (v) => namaVendor(v) },
        { kunci: 'item', judul: 'Butir', angka: true, format: (v) => String((v ?? []).length) },
        { kunci: 'rencana_datang', judul: 'Rencana datang', format: (v) => formatTanggal(v) },
        { kunci: 'status', judul: 'Status', format: (v) => lencana(v, nadaStatus(v)) },
        { kunci: 'total_rp', judul: 'Total', angka: true, nilai: true },
      ],
      aksi: boleh(kx.sesi, 'penerimaan.simpan') ? (b) => h('a', { class: 'tombol tombol-utama kecil', href: `#/penerimaan/${b.uuid}` }, 'Terima') : undefined,
    })),
    muatKe(riwayat, () => kx.api.get(jalur`/penerimaan?batas=50`), (r) => tabel({
      sesi: kx.sesi, keterangan: 'Penerimaan', baris: r.baris ?? [], kosong: 'Belum ada penerimaan',
      kolom: [
        { kunci: 'nomor', judul: 'Nomor', format: (_v, b) => noDok(b) },
        { kunci: 'vendor_id', judul: 'Vendor', format: (v) => namaVendor(v) },
        { kunci: 'nomor_faktur', judul: 'Faktur' },
        { kunci: 'tanggal_bisnis', judul: 'Diterima', format: (v) => formatTanggal(v) },
        { kunci: 'item', judul: 'Butir', angka: true, format: (v) => String((v ?? []).length) },
        { kunci: 'dibuat_oleh', judul: 'Oleh' },
        { kunci: 'status', judul: 'Status', format: (v, b) => lencana(b.aktif === false ? 'Dibalik' : v ?? '–', b.aktif === false ? 'bahaya' : nadaStatus(v)) },
      ],
      aksi: (b) => (b.aktif === false ? null : h('span', { class: 'baris-tombol' },
        boleh(kx.sesi, 'penerimaan.koreksi') ? h('a', { class: 'tombol tombol-biasa kecil', href: `#/po/koreksi/${b.uuid}` }, 'Koreksi faktur') : null,
        boleh(kx.sesi, 'penerimaan.balik') ? tombolTransisi(kx, { teks: 'Balik', bahaya: true, alasan: 'opsional', jalur: jalur`/penerimaan/${b.uuid}/balik`, pesan: 'Saldo lot harus cukup; bila tidak, selesaikan lewat penyesuaian.', setelah: kx.muatUlang }) : null)),
    })),
  ]);
}
