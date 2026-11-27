// @ts-check
/**
 * Breakdown (SG, KG; balik KG ≠ pembuat, OW): bahan asal golongan baku → hasil
 * `hasil_breakdown` berdimensi sama. Σ hasil ≤ asal; susut ditampilkan langsung.
 */
import { catat, daftarCatatan } from '../catatan-lokal.js';
import { ganti, h } from '../dom.js';
import {
  angka, catatan, daftarButir, kartuButir, kepalaLayar, masukanAngka, medan, pengendaliSimpan, seksi, tabel, tombol, tombolTransisi,
} from '../komponen.js';
import { bandingkan, formatAngka, kurangi, tambah, uraiMasukan } from '../logika/angka.js';
import { badanBreakdown } from '../logika/badan.js';
import { denganKueri, jalur } from '../logika/jalur.js';
import { boleh, lokasiSesi } from '../logika/menu.js';
import { formatWaktu } from '../logika/waktu.js';
import { pilihBahan } from '../pemilih.js';

/** @param {import('../komponen.js').KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const bahan = await kx.induk.bahan().catch(() => []);
  const porsi = await kx.induk.muat('porsi').catch(() => []);
  wadah.append(kepalaLayar('Breakdown', 'Pecah bahan asal menjadi bahan hasil. Lot asal dipilih FEFO, lot hasil baru.'));
  if (boleh(kx.sesi, 'breakdown.simpan')) {
    let asalId = '';
    const infoAsal = h('div', { class: 'meta', 'aria-live': 'polite' });
    const susut = h('output', { class: 'ringkas-susut', 'aria-live': 'polite' });
    const jAsal = masukanAngka({ satuan: () => kx.induk.satuanDasar(asalId), onInput: () => hitungSusut() });
    /** @type {Array<{ bahan_hasil_id: string, jumlah_aktual: string }>} */
    const awal = [];
    const hasil = daftarButir({
      judul: 'Hasil', awal, buat: () => ({ bahan_hasil_id: '', jumlah_aktual: '' }),
      render: (it, i, hapus) => {
        const asal = kx.induk.cariBahan(asalId);
        return kartuButir(`Hasil ${i + 1}`, hapus,
          medan('Bahan hasil', pilihBahan(bahan, { nilai: it.bahan_hasil_id, saring: (b) => b.golongan === 'hasil_breakdown' && (!asal || b.dimensi === asal.dimensi), onChange: (v) => { it.bahan_hasil_id = v; } }), { nama: `hasil.${i}.bahan_hasil_id`, wajib: true }),
          medan('Jumlah aktual (satuan dasar)', masukanAngka({ nilai: it.jumlah_aktual, satuan: () => kx.induk.satuanDasar(it.bahan_hasil_id), onInput: (v) => { it.jumlah_aktual = v; hitungSusut(); } }).el, { nama: `hasil.${i}.jumlah_aktual`, wajib: true }));
      },
    });
    function hitungSusut() {
      const a = uraiMasukan(jAsal.input.value);
      if (!a.ok) return void (susut.textContent = '');
      let total = '0';
      for (const x of hasil.item) {
        const r = uraiMasukan(x.jumlah_aktual);
        if (r.ok) total = tambah(total, r.nilai);
      }
      const s = kurangi(a.nilai, total);
      const sat = kx.induk.satuanDasar(asalId);
      susut.textContent = bandingkan(s, '0') < 0 ? `Hasil melebihi asal sebesar ${formatAngka(s.slice(1))} ${sat}` : `Susut ${formatAngka(s)} ${sat}`;
      susut.classList.toggle('salah', bandingkan(s, '0') < 0);
    }
    const pAsal = pilihBahan(bahan, {
      saring: (b) => b.golongan === 'baku',
      onChange: async (v) => {
        asalId = v;
        hasil.item.splice(0, hasil.item.length, ...porsi.filter((p) => p.bahan_asal_id === v && p.aktif !== false).map((p) => ({ bahan_hasil_id: p.bahan_hasil_id, jumlah_aktual: '' })));
        if (!hasil.item.length) hasil.item.push({ bahan_hasil_id: '', jumlah_aktual: '' });
        hasil.gambar();
        jAsal.segarkan();
        ganti(infoAsal);
        if (!v) return;
        try {
          const s = (await kx.api.get(denganKueri(jalur`/stok/stok`, { lokasi_id: lokasiSesi(kx.sesi), bahan_id: v }))).baris?.[0];
          const dp = porsi.filter((p) => p.bahan_asal_id === v);
          ganti(infoAsal, `Saldo ${lokasiSesi(kx.sesi)}: `, angka(s?.jumlah ?? '0', kx.induk.satuanDasar(v)),
            dp.length ? ` · porsi: ${dp.map((p) => `${kx.induk.namaBahan(p.bahan_hasil_id)} ${formatAngka(String(Number(p.porsi) * 100), { maksDesimal: 2 })}%`).join(', ')}` : ' · belum ada porsi');
        } catch {
          ganti(infoAsal, 'Saldo tidak terbaca.');
        }
      },
    });
    const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
    const simpan = tombol('Selesaikan breakdown', { jenis: 'utama', type: 'submit' });
    const form = h('form', { class: 'form', novalidate: true },
      h('div', { class: 'kisi' }, medan('Bahan asal', pAsal, { nama: 'bahan_asal_id', wajib: true, bantuan: infoAsal }), medan('Jumlah asal (satuan dasar)', jAsal.el, { nama: 'jumlah_asal', wajib: true })),
      hasil.el, susut, status, h('div', { class: 'baris-tombol' }, simpan));
    pengendaliSimpan({
      akar: form, tombolSimpan: simpan, status, muatUlang: kx.muatUlang, kx: () => ({ namaBahan: kx.induk.namaBahan, namaLot: kx.induk.namaLot, satuan: kx.induk.satuanDasar(asalId) }),
      bangun: () => badanBreakdown({ bahan_asal_id: pAsal.value, jumlah_asal: jAsal.input.value, hasil: hasil.item }),
      kirim: (badan, id) => kx.api.post(jalur`/breakdown`, { ...badan, uuid: id }),
      sukses: (r) => {
        catat('breakdown', { uuid: r.uuid, nomor: r.nomor, ringkas: `${kx.induk.namaBahan(asalId)} · susut ${formatAngka(r.susut)} (${formatAngka(r.susut_persen, { maksDesimal: 2 })}%)` });
        kx.umumkan(`Breakdown #${r.nomor} selesai; ${r.lot_hasil?.length ?? 0} lot hasil baru.`, 'sukses');
        kx.muatUlang();
      },
    });
    wadah.append(form);
  } else wadah.append(catatan('Anda hanya dapat membalik breakdown (KG bukan pembuat, OW).'));
  const lokal = daftarCatatan('breakdown');
  wadah.append(seksi('Breakdown dari perangkat ini', lokal.length ? tabel({
    sesi: kx.sesi, keterangan: 'Breakdown', baris: lokal,
    kolom: [{ kunci: 'nomor', judul: 'Nomor', format: (v) => `#${v}` }, { kunci: 'ringkas', judul: 'Asal · susut' }, { kunci: 'pada', judul: 'Waktu', format: (v) => formatWaktu(v) }],
    aksi: (b) => (boleh(kx.sesi, 'breakdown.balik') ? tombolTransisi(kx, { teks: 'Balik', bahaya: true, alasan: 'opsional', jalur: jalur`/breakdown/${b.uuid}/balik`, pesan: 'Saldo lot hasil harus masih cukup.' }) : null),
  }) : h('p', { class: 'meta' }, 'Belum ada.')));
}
