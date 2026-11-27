// @ts-check
/**
 * Retur outlet (G12): `GET /retur` per status. SG/KG menghitung fisik retur "Menunggu hitung"
 * per butir (lot dilaporkan dikenal → lot sama; tidak → lot baru, kedaluwarsa dari label wajib
 * untuk bahan berkedaluwarsa). Balik terima retur (KG ≠ pembuat, OW) mengembalikan ke Menunggu hitung.
 */
import { h } from '../dom.js';
import {
  angka, catatan, kepalaLayar, kosong, lencana, masukan, masukanAngka, medan, muatKe, nadaStatus, noDok, pengendaliSimpan, tabel, tombol, tombolTransisi,
} from '../komponen.js';
import { formatAngka } from '../logika/angka.js';
import { badanTerimaRetur } from '../logika/badan.js';
import { denganKueri, jalur } from '../logika/jalur.js';
import { boleh } from '../logika/menu.js';
import { formatTanggal, formatWaktu } from '../logika/waktu.js';
import { pilihDari } from '../pemilih.js';
import { tabPil } from './induk.js';

/** @typedef {import('../komponen.js').KonteksLayar} KonteksLayar */

const STATUS = [['Menunggu hitung', 'Menunggu hitung'], ['Diterima', 'Diterima'], ['Tidak lengkap', 'Tidak lengkap'], ['semua', 'Semua']];
const ALASAN = { berlebih: 'Berlebih', mendekati_kedaluwarsa: 'Mendekati kedaluwarsa', salah_kirim: 'Salah kirim' };

/** @param {KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const status = STATUS.some(([s]) => s === kx.kueri.get('status')) ? String(kx.kueri.get('status')) : 'Menunggu hitung';
  const [, zona, lot] = await Promise.all([
    kx.induk.bahan().catch(() => []), kx.induk.muat('zona').catch(() => []),
    kx.api.get(jalur`/stok/lot`).then((r) => r.baris ?? [], () => []),
  ]);
  kx.induk.catatLot(lot);
  const isi = h('div', { class: 'daftar-kartu' });
  wadah.append(kepalaLayar('Retur outlet', 'Barang kembali dari outlet: hitung fisik lalu terima ke GB-01.'),
    tabPil(/** @type {Array<[string, string]>} */ (STATUS), status, (s) => kx.pergi(`#/retur?status=${encodeURIComponent(s)}`)), isi);
  await muatKe(isi, () => kx.api.get(denganKueri(jalur`/retur`, { status: status === 'semua' ? null : status, batas: 500 })), (r) => {
    /** @type {any[]} */
    const baris = r.baris ?? [];
    if (!baris.length) return kosong(status === 'Menunggu hitung' ? 'Tidak ada retur yang menunggu hitung' : 'Tidak ada retur dengan status ini');
    return baris.map((rt) => kartuRetur(kx, rt, zona));
  });
}

/** @param {KonteksLayar} kx @param {any} rt @param {any[]} zona */
function kartuRetur(kx, rt, zona) {
  /** @type {any[]} */
  const item = rt.item ?? [];
  const kartu = h('article', { class: 'kartu kartu-dok' },
    h('header', { class: 'kartu-kepala' },
      h('div', null, h('h2', null, `Retur ${rt.outlet_id}`), noDok(rt)),
      h('div', { class: 'kanan' }, lencana(rt.status ?? '–', nadaStatus(rt.status === 'Menunggu hitung' ? 'Menunggu' : rt.status)),
        h('span', { class: 'umur' }, `${/** @type {Record<string, string>} */ (ALASAN)[rt.alasan] ?? rt.alasan} · ${formatWaktu(rt.dibuat_pada)}`))),
    (rt.tanda ?? []).length ? h('div', { class: 'baris-lencana' }, (rt.tanda ?? []).map((/** @type {string} */ t) => lencana(t.replace(/_/g, ' '), 'peringatan'))) : null,
    tabel({
      sesi: kx.sesi, padat: true, keterangan: 'Butir retur', baris: item,
      kolom: [
        { kunci: 'baris', judul: 'No', angka: true },
        { kunci: 'bahan_id', judul: 'Bahan', format: (v) => kx.induk.namaBahan(v) },
        { kunci: 'lot_dilaporkan', judul: 'Lot dilaporkan', format: (v) => (v ? (kx.induk.lot.has(v) ? kx.induk.namaLot(v) : lencana('tak dikenal', 'peringatan')) : '–') },
        { kunci: 'kedaluwarsa_usulan', judul: 'Kedaluwarsa (usulan POS)', format: (v) => formatTanggal(v) },
        { kunci: 'jumlah_dasar', judul: 'Dikirim outlet', angka: true, format: (v, b) => angka(v, kx.induk.satuanDasar(b.bahan_id)) },
      ],
    }));
  const aksi = h('footer', { class: 'baris-tombol' });
  if (rt.status === 'Menunggu hitung' && boleh(kx.sesi, 'terima_retur.simpan')) {
    aksi.append(tombol('Hitung dan terima', { jenis: 'utama', kecil: true, onClick: () => { aksi.replaceWith(formHitung(kx, rt, zona)); } }));
  }
  if (rt.terima_retur_uuid && boleh(kx.sesi, 'terima_retur.balik')) {
    aksi.append(tombolTransisi(kx, {
      teks: 'Balik terima retur', bahaya: true, alasan: 'opsional', jalur: jalur`/terima-retur/${rt.terima_retur_uuid}/balik`,
      pesan: 'Retur kembali Menunggu hitung; pembalik terbit ke POS. Harus bukan pembuat (KG).', setelah: kx.muatUlang,
    }));
  }
  if (aksi.childElementCount) kartu.append(aksi);
  return kartu;
}

/** @param {KonteksLayar} kx @param {any} rt @param {any[]} zona */
function formHitung(kx, rt, zona) {
  /** @type {any[]} */
  const item = rt.item ?? [];
  const baris = item.map((it, i) => {
    const b = kx.induk.cariBahan(it.bahan_id);
    const lotDikenal = !!it.lot_dilaporkan && kx.induk.lot.has(it.lot_dilaporkan);
    const fisik = masukanAngka({ nilai: formatAngka(it.jumlah_dasar), satuan: () => kx.induk.satuanDasar(it.bahan_id) });
    const kdl = masukan({ jenis: 'date', nilai: lotDikenal ? '' : (it.kedaluwarsa_usulan ?? '') });
    const pZona = pilihDari(zona, { kunci: 'zona_id', teks: (z) => z.zona_id, nilai: b?.zona_default ?? '', kosong: '— zona bawaan —' });
    return {
      it, lotDikenal, fisik, kdl, pZona,
      el: h('div', { class: 'kartu-butir' },
        h('div', { class: 'kartu-butir-kepala' }, h('strong', null, `${it.baris}. ${kx.induk.namaBahan(it.bahan_id)}`),
          lotDikenal ? lencana(`lot sama ${kx.induk.namaLot(it.lot_dilaporkan)}`, 'info') : lencana('lot baru', 'peringatan')),
        h('div', { class: 'kisi' },
          medan('Jumlah fisik (≥ 0)', fisik.el, { nama: `item.${i}.jumlah_fisik`, wajib: true }),
          lotDikenal ? null : medan('Kedaluwarsa dari label', kdl, { nama: `item.${i}.kedaluwarsa`, wajib: !!b?.berkedaluwarsa, bantuan: 'Nilai dari POS hanya usulan; periksa label fisik.' }),
          medan('Zona', pZona, { nama: `item.${i}.zona_id` }))),
    };
  });
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol('Terima retur', { jenis: 'utama', type: 'submit' });
  const form = h('form', { class: 'form', novalidate: true },
    catatan('Selisih fisik terhadap jumlah dikirim outlet dicatat di butir tanpa mutasi (status Tidak lengkap).'),
    ...baris.map((x) => x.el), status, h('div', { class: 'baris-tombol' }, simpan));
  pengendaliSimpan({
    akar: form, tombolSimpan: simpan, status, muatUlang: kx.muatUlang, kx: () => ({ namaBahan: kx.induk.namaBahan }),
    bangun: () => badanTerimaRetur({
      retur_uuid: rt.uuid,
      item: baris.map((x) => ({
        retur_baris: x.it.baris, jumlah_fisik: x.fisik.input.value, kedaluwarsa: x.lotDikenal ? '' : x.kdl.value, zona_id: x.pZona.value,
        lot_baru: !x.lotDikenal, berkedaluwarsa: !!kx.induk.cariBahan(x.it.bahan_id)?.berkedaluwarsa,
      })),
    }),
    kirim: (badan, id) => kx.api.post(jalur`/terima-retur`, { ...badan, uuid: id }),
    sukses: (r) => {
      kx.umumkan(`Terima retur #${r.nomor} tersimpan (${r.status_retur ?? 'Diterima'}).`, 'sukses');
      kx.muatUlang();
    },
  });
  return form;
}

