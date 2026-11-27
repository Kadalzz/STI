// @ts-check
/**
 * Saldo awal: KG mengajukan per lokasi (bahan, kode lot, kedaluwarsa, jumlah, zona); Owner
 * (bukan pembuat) menyetujui → dokumen + lot baru; balik oleh Owner bukan pembuat.
 * Server menolak bila (lokasi, bahan) sudah bermutasi.
 */
import { h } from '../dom.js';
import {
  daftarButir, kartuButir, kepalaLayar, lencana, masukan, medan, muatKe, nadaStatus, pengendaliSimpan, seksi, tabel, tombol, tombolTransisi,
} from '../komponen.js';
import { formatAngka } from '../logika/angka.js';
import { badanSaldoAwal } from '../logika/badan.js';
import { jalur } from '../logika/jalur.js';
import { boleh } from '../logika/menu.js';
import { formatWaktu } from '../logika/waktu.js';
import { jumlahSatuan, pilihBahan, pilihDari } from '../pemilih.js';

/** @param {import('../komponen.js').KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const [bahan, zona] = await Promise.all([kx.induk.bahan().catch(() => []), kx.induk.muat('zona').catch(() => [])]);
  wadah.append(kepalaLayar('Saldo awal', 'Stok pembuka per lokasi sebelum ada mutasi. Diajukan KG, disetujui Owner.'));
  if (boleh(kx.sesi, 'saldo_awal.buat')) {
    /** @typedef {{ bahan_id: string, kode_lot: string, kedaluwarsa: string, zona_id: string, j?: ReturnType<typeof jumlahSatuan> }} Butir */
    const butir = daftarButir({
      judul: 'Butir saldo awal', awal: /** @type {Butir[]} */ ([{ bahan_id: '', kode_lot: '', kedaluwarsa: '', zona_id: '' }]),
      buat: () => /** @type {Butir} */ ({ bahan_id: '', kode_lot: '', kedaluwarsa: '', zona_id: '' }),
      render: (it, i, hapus) => {
        const j = jumlahSatuan(kx, { bahanId: () => it.bahan_id, nilai: it.j?.nilai() });
        it.j = j;
        return kartuButir(`Butir ${i + 1}`, hapus,
          medan('Bahan', pilihBahan(bahan, { nilai: it.bahan_id, onChange: (v) => { it.bahan_id = v; if (!it.zona_id) it.zona_id = kx.induk.cariBahan(v)?.zona_default ?? ''; butir.gambar(); } }), { nama: `item.${i}.bahan_id`, wajib: true }),
          medan('Kode lot', masukan({ nilai: it.kode_lot, onInput: (v) => { it.kode_lot = v; } }), { nama: `item.${i}.kode_lot`, wajib: true }),
          medan('Kedaluwarsa', masukan({ jenis: 'date', nilai: it.kedaluwarsa, onInput: (v) => { it.kedaluwarsa = v; } }), { nama: `item.${i}.kedaluwarsa`, wajib: !!kx.induk.cariBahan(it.bahan_id)?.berkedaluwarsa }),
          medan('Jumlah', j.el, { nama: `item.${i}.jumlah`, wajib: true }),
          medan('Zona', pilihDari(zona, { kunci: 'zona_id', teks: (z) => z.zona_id, nilai: it.zona_id, onChange: (v) => { it.zona_id = v; } }), { nama: `item.${i}.zona_id`, wajib: true }));
      },
    });
    const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
    const simpan = tombol('Ajukan saldo awal', { jenis: 'utama', type: 'submit' });
    const form = h('form', { class: 'form', novalidate: true }, butir.el, status, h('div', { class: 'baris-tombol' }, simpan));
    pengendaliSimpan({
      akar: form, tombolSimpan: simpan, status, muatUlang: kx.muatUlang, kx: () => ({ namaBahan: kx.induk.namaBahan }),
      bangun: () => badanSaldoAwal({
        item: butir.item.map((x) => ({ ...x, jumlah: x.j?.nilai() ?? '', faktor: x.j?.faktor(), berkedaluwarsa: !!kx.induk.cariBahan(x.bahan_id)?.berkedaluwarsa })),
      }),
      kirim: (badan, id) => kx.api.post(jalur`/saldo-awal`, { ...badan, draf_id: id }),
      sukses: () => {
        kx.umumkan('Saldo awal diajukan; menunggu persetujuan Owner.', 'sukses');
        kx.muatUlang();
      },
    });
    wadah.append(seksi('Ajukan', form));
  }
  const isi = h('div');
  wadah.append(seksi('Pengajuan', isi));
  await muatKe(isi, () => kx.api.get(jalur`/saldo-awal`), (r) => tabel({
    sesi: kx.sesi, keterangan: 'Pengajuan saldo awal', baris: r.baris ?? [], kosong: 'Belum ada pengajuan saldo awal',
    kolom: [
      { kunci: 'nomor', judul: 'Nomor', format: (v) => (v ? `#${v}` : '–') },
      { kunci: 'isi', judul: 'Lokasi', format: (v) => v?.lokasi_id ?? '–' },
      { kunci: 'isi', judul: 'Butir', angka: true, format: (v) => String((v?.item ?? []).length) },
      { kunci: 'isi', judul: 'Isi', format: (v) => (v?.item ?? []).slice(0, 3).map((/** @type {any} */ i) => `${kx.induk.namaBahan(i.bahan_id)} ${formatAngka(i.jumlah)}`).join(', ') + ((v?.item ?? []).length > 3 ? ', …' : '') },
      { kunci: 'pemilik', judul: 'Pembuat' },
      { kunci: 'status', judul: 'Status', format: (v) => lencana(v ?? '–', nadaStatus(v)) },
      { kunci: 'diubah_pada', judul: 'Diubah', format: (v) => formatWaktu(v) },
    ],
    aksi: (b) => h('span', { class: 'baris-tombol' },
      boleh(kx.sesi, 'saldo_awal.setujui') && b.status === 'Diajukan' ? (b.pemilik === kx.sesi.pengguna_id ? h('span', { class: 'meta' }, 'perlu Owner lain') : tombolTransisi(kx, {
        teks: 'Setujui', alasan: 'tidak', jalur: jalur`/saldo-awal/${b.draf_id}/setujui`, pesan: 'Dokumen saldo awal dan lot baru dibuat saat disetujui.', setelah: kx.muatUlang,
      })) : null,
      boleh(kx.sesi, 'saldo_awal.balik') && b.status === 'Disetujui' && b.pemilik !== kx.sesi.pengguna_id ? tombolTransisi(kx, {
        teks: 'Balik', bahaya: true, alasan: 'opsional', jalur: jalur`/saldo-awal/${b.draf_id}/balik`, pesan: 'Saldo lot harus masih cukup.', setelah: kx.muatUlang,
      }) : null),
  }));
}

