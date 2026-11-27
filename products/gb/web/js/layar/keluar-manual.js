// @ts-check
/**
 * Keluar manual (SG, KG; balik KG/OW): barang keluar ke outlet tanpa POS, lot FEFO dipilih
 * server, tidak terbit ke POS. Hanya selama bendera aktif (sebelum 6a); setelahnya server menolak.
 */
import { catat, daftarCatatan } from '../catatan-lokal.js';
import { h } from '../dom.js';
import { catatan, daftarButir, kartuButir, kepalaLayar, masukan, medan, pengendaliSimpan, seksi, tabel, tombol, tombolTransisi } from '../komponen.js';
import { formatAngka } from '../logika/angka.js';
import { badanKeluarManual } from '../logika/badan.js';
import { jalur } from '../logika/jalur.js';
import { boleh } from '../logika/menu.js';
import { formatWaktu } from '../logika/waktu.js';
import { jumlahSatuan, pilihBahan, pilihDari } from '../pemilih.js';

/** @param {import('../komponen.js').KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const [bahan, outlet] = await Promise.all([kx.induk.bahan().catch(() => []), kx.induk.muat('outlet').catch(() => [])]);
  wadah.append(kepalaLayar('Keluar manual', 'Pengeluaran ke outlet di luar alur POS (sebelum 6a). Lot dipilih FEFO oleh server.'));
  if (boleh(kx.sesi, 'keluar_manual.simpan')) {
    const pOutlet = pilihDari(outlet, { kunci: 'outlet_id', teks: (o) => `${o.nama} · ${o.outlet_id}`, kosong: '— pilih outlet —' });
    const ket = masukan();
    /** @type {Array<{ bahan_id: string, j?: ReturnType<typeof jumlahSatuan> }>} */
    const awal = [{ bahan_id: '' }];
    const butir = daftarButir({
      judul: 'Barang keluar', awal, buat: () => /** @type {{ bahan_id: string, j?: ReturnType<typeof jumlahSatuan> }} */ ({ bahan_id: '' }),
      render: (it, i, hapus) => {
        const j = jumlahSatuan(kx, { bahanId: () => it.bahan_id, nilai: it.j?.nilai() });
        it.j = j;
        return kartuButir(`Butir ${i + 1}`, hapus,
          medan('Bahan', pilihBahan(bahan, { nilai: it.bahan_id, onChange: (v) => { it.bahan_id = v; j.isiSatuan(); } }), { nama: `item.${i}.bahan_id`, wajib: true }),
          medan('Jumlah', j.el, { nama: `item.${i}.jumlah`, wajib: true }));
      },
    });
    const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
    const simpan = tombol('Simpan keluar manual', { jenis: 'utama', type: 'submit' });
    const form = h('form', { class: 'form', novalidate: true },
      medan('Outlet', pOutlet, { nama: 'outlet_id', wajib: true }), medan('Keterangan', ket), butir.el, status, h('div', { class: 'baris-tombol' }, simpan));
    pengendaliSimpan({
      akar: form, tombolSimpan: simpan, status, muatUlang: kx.muatUlang, kx: () => ({ namaBahan: kx.induk.namaBahan, namaLot: kx.induk.namaLot }),
      bangun: () => badanKeluarManual({ outlet_id: pOutlet.value, keterangan: ket.value, item: butir.item.map((x) => ({ bahan_id: x.bahan_id, jumlah: x.j?.nilai() ?? '', faktor: x.j?.faktor() })) }),
      kirim: (badan, id) => kx.api.post(jalur`/keluar-manual`, { ...badan, uuid: id }),
      sukses: (r) => {
        catat('keluar_manual', { uuid: r.uuid, nomor: r.nomor, ringkas: `${pOutlet.value} · ${(r.lot ?? []).map((/** @type {any} */ l) => formatAngka(l.jumlah)).join(' + ')}` });
        kx.umumkan(`Keluar manual #${r.nomor} tersimpan.`, 'sukses');
        kx.muatUlang();
      },
    });
    wadah.append(form);
  } else wadah.append(catatan('Anda hanya dapat membalik keluar manual (KG bukan pembuat, OW).'));
  const lokal = daftarCatatan('keluar_manual');
  wadah.append(seksi('Keluar manual dari perangkat ini', lokal.length ? tabel({
    sesi: kx.sesi, keterangan: 'Keluar manual', baris: lokal,
    kolom: [{ kunci: 'nomor', judul: 'Nomor', format: (v) => `#${v}` }, { kunci: 'ringkas', judul: 'Outlet · jumlah' }, { kunci: 'pada', judul: 'Waktu', format: (v) => formatWaktu(v) }],
    aksi: (b) => (boleh(kx.sesi, 'keluar_manual.balik') ? tombolTransisi(kx, { teks: 'Balik', bahaya: true, alasan: 'opsional', jalur: jalur`/keluar-manual/${b.uuid}/balik` }) : null),
  }) : h('p', { class: 'meta' }, 'Belum ada.')));
}
