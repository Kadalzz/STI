// @ts-check
/**
 * Keputusan dan siapkan kiriman (G3, G4). KG/OW memutus (penuh/sebagian/tolak) dan mengoreksi
 * keputusan aktif; SG/KG menyiapkan (usulan lot FEFO) lalu mengirim. Keputusan aktif dan jumlah
 * yang sudah dikirim dibaca dari `GET /permintaan` (`keputusan_aktif`). STOK_KURANG menampilkan
 * jumlah tersedia per lot, MELEBIHI_SISA menampilkan sisa keputusan.
 */
import { GalatApi } from '../klien.js';
import { ganti, h, uuidAcak } from '../dom.js';
import {
  angka, blokGalat, catatan, kepalaLayar, konfirmasiTakPasti, kosong, lencana, masukan, medan, memuat, nadaStatus, noDok, pengendaliSimpan, seksi, tabel, tandaiGalat, tombol,
} from '../komponen.js';
import { bandingkan, formatAngka, keDasar, kurangi, uraiMasukan } from '../logika/angka.js';
import { badanKeputusan, badanKiriman } from '../logika/badan.js';
import { PercobaanSimpan, golonganHasil } from '../logika/idempotensi.js';
import { denganKueri, jalur } from '../logika/jalur.js';
import { boleh, lokasiSesi } from '../logika/menu.js';
import { formatTanggal, formatWaktu } from '../logika/waktu.js';
import { jumlahSatuan } from '../pemilih.js';

/** @typedef {import('../komponen.js').KonteksLayar} KonteksLayar */

/** @param {KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const uuid = kx.param[0];
  if (!uuid) return pilihPermintaan(kx, wadah);
  const tempat = h('div', { class: 'layar' });
  wadah.append(tempat);
  ganti(tempat, memuat('Memuat permintaan…'));
  /** @type {any} */
  let p;
  try {
    await kx.induk.bahan();
    const r = await kx.api.get(jalur`/permintaan?batas=1000`);
    p = (r.baris ?? []).find((/** @type {any} */ x) => x.uuid === uuid);
    const lot = await kx.api.get(denganKueri(jalur`/stok/lot`, { lokasi_id: lokasiSesi(kx.sesi) })).catch(() => ({ baris: [] }));
    kx.induk.catatLot(lot.baris ?? []);
  } catch (e) {
    return void ganti(tempat, blokGalat(e, { muatUlang: kx.muatUlang }));
  }
  if (!p) return void ganti(tempat, kosong('Permintaan tidak ditemukan', 'Mungkin sudah dibatalkan. Kembali ke daftar permintaan.'), h('a', { href: '#/permintaan', class: 'tombol tombol-biasa' }, 'Daftar permintaan'));
  /** @type {any} */
  const ka = p.keputusan_aktif ?? null;
  ganti(tempat,
    kepalaLayar(`Permintaan ${p.outlet_id}`, `Nomor ${p.nomor} · diajukan ${formatWaktu(p.dibuat_pada)}${ka ? ` · keputusan #${ka.nomor}` : ''}`, lencana(p.status ?? '–', nadaStatus(p.status))),
    tabel({
      sesi: kx.sesi, keterangan: 'Butir diminta', baris: p.item ?? [],
      kolom: [
        { kunci: 'bahan_id', judul: 'Bahan', format: (v, b) => (v ? kx.induk.namaBahan(v) : `tak dikenal: ${b.bahan_dilaporkan ?? '?'}`) },
        { kunci: 'jumlah_dasar', judul: 'Diminta', angka: true, format: (v, b) => angka(v, kx.induk.satuanDasar(b.bahan_id)) },
        { kunci: 'tersedia', judul: 'Tersedia sekarang', angka: true, format: (v, b) => angka(v, kx.induk.satuanDasar(b.bahan_id)) },
        {
          kunci: 'baris', judul: 'Diputuskan', angka: true,
          format: (v, b) => { const x = ka?.item?.find((/** @type {any} */ i) => i.permintaan_baris === v); return x ? angka(x.jumlah_kirim, kx.induk.satuanDasar(b.bahan_id)) : '–'; },
        },
        {
          kunci: 'baris', judul: 'Dikirim', angka: true,
          format: (v, b) => { const x = ka?.item?.find((/** @type {any} */ i) => i.permintaan_baris === v); return x ? angka(x.dikirim ?? '0', kx.induk.satuanDasar(b.bahan_id)) : '–'; },
        },
      ],
    }));
  if (p.status === 'Diajukan' && boleh(kx.sesi, 'permintaan.putus')) tempat.append(formKeputusan(kx, p, null));
  else if (p.status === 'Diajukan') tempat.append(catatan('Menunggu keputusan Kepala Gudang atau Owner.'));
  if (p.status !== 'Diajukan' && !ka) tempat.append(catatan('Tidak ada keputusan aktif untuk permintaan ini.'));
  if (p.status !== 'Diajukan' && ka) {
    if (boleh(kx.sesi, 'kiriman.siapkan') || boleh(kx.sesi, 'kiriman.kirim')) tempat.append(formKiriman(kx, p, ka));
    if (boleh(kx.sesi, 'keputusan.koreksi')) tempat.append(formKoreksi(kx, p, ka));
  }
}

/** @param {KonteksLayar} kx @param {HTMLElement} wadah */
async function pilihPermintaan(kx, wadah) {
  const isi = h('div', { class: 'daftar-kartu' });
  wadah.append(kepalaLayar('Keputusan dan kiriman', 'Pilih permintaan yang akan diputuskan atau dikirim.'), isi);
  try {
    const r = await kx.api.get(jalur`/permintaan?batas=200`);
    const baris = (r.baris ?? []).filter((/** @type {any} */ p) => ['Diajukan', 'Diputuskan', 'Dalam kiriman'].includes(p.status));
    if (!baris.length) return void ganti(isi, kosong('Tidak ada permintaan yang menunggu', 'Semua permintaan sudah diproses.'));
    ganti(isi, baris.map((/** @type {any} */ p) => h('a', { class: 'kartu kartu-tautan', href: `#/keputusan/${p.uuid}` },
      h('strong', null, p.outlet_id), noDok(p), lencana(p.status, nadaStatus(p.status)), h('span', { class: 'umur' }, formatWaktu(p.dibuat_pada)))));
  } catch (e) {
    ganti(isi, blokGalat(e, { muatUlang: kx.muatUlang }));
  }
}

/**
 * Formulir keputusan (baru) atau koreksi (prefill dari keputusan aktif, alasan wajib).
 * @param {KonteksLayar} kx
 * @param {any} p permintaan
 * @param {{ keputusan: string, item: any[] } | null} koreksi
 */
function formKeputusan(kx, p, koreksi) {
  /** @type {any[]} */
  const item = p.item ?? [];
  const baris = item.map((it, i) => {
    const dikenal = !!it.bahan_id;
    const lama = koreksi?.item.find((x) => x.permintaan_baris === it.baris);
    const awal = !dikenal ? '0' : lama ? String(lama.jumlah_kirim)
      : (it.tersedia && it.jumlah_dasar && bandingkan(it.tersedia, it.jumlah_dasar) < 0 ? it.tersedia : (it.jumlah_dasar ?? '0'));
    const hasil = h('span', { class: 'hasil-butir' });
    const alasan = masukan({ placeholder: 'mis. stok tidak cukup' });
    const j = jumlahSatuan(kx, { bahanId: () => it.bahan_id ?? '', nilai: formatAngka(awal), onInput: () => perbarui() });
    if (!dikenal) j.input.disabled = true;
    const perbarui = () => {
      const r = uraiMasukan(j.input.value, { maksDesimal: 6 });
      const fk = j.faktor();
      if (!r.ok || !it.jumlah_dasar || fk === null) return void ganti(hasil, dikenal ? '' : lencana('dilewati', 'netral'));
      const d = keDasar(r.nilai, fk);
      ganti(hasil, bandingkan(d, '0') <= 0 ? lencana('tolak', 'bahaya') : bandingkan(d, it.jumlah_dasar) >= 0 ? lencana('penuh', 'sukses') : lencana('sebagian', 'peringatan'));
    };
    perbarui();
    const el = h('div', { class: 'kartu-butir' },
      h('div', { class: 'kartu-butir-kepala' }, h('strong', null, dikenal ? kx.induk.namaBahan(it.bahan_id) : `Bahan tak dikenal (${it.bahan_dilaporkan ?? '?'})`), hasil),
      h('p', { class: 'meta' }, 'Diminta ', angka(it.jumlah_dasar, kx.induk.satuanDasar(it.bahan_id)), ' · tersedia ', angka(it.tersedia, kx.induk.satuanDasar(it.bahan_id)),
        lama ? [' · sudah dikirim ', angka(lama.dikirim ?? '0', kx.induk.satuanDasar(it.bahan_id))] : null),
      h('div', { class: 'kisi' },
        medan('Jumlah kirim', j.el, { nama: `item.${i}.jumlah_kirim` }),
        medan('Alasan (wajib bila kurang)', alasan, { nama: `item.${i}.alasan` })));
    return { el, it, j, alasan };
  });
  const alasanKoreksi = masukan();
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol(koreksi ? 'Simpan koreksi' : 'Simpan keputusan', { jenis: 'utama', type: 'submit' });
  const form = h('form', { class: 'form', novalidate: true },
    ...baris.map((b) => b.el),
    koreksi ? medan('Alasan koreksi', alasanKoreksi, { nama: 'alasan', wajib: true }) : null,
    status, h('div', { class: 'baris-tombol' }, simpan));
  pengendaliSimpan({
    akar: form, tombolSimpan: simpan, status, muatUlang: kx.muatUlang,
    kx: () => ({ namaBahan: kx.induk.namaBahan, namaLot: kx.induk.namaLot }),
    bangun: () => {
      const hb = badanKeputusan({
        permintaan_uuid: p.uuid,
        item: baris.map((b) => ({ permintaan_baris: b.it.baris, diminta: b.it.jumlah_dasar, jumlah_kirim: b.it.bahan_id ? b.j.input.value : '0', faktor: b.j.faktor(), alasan: b.alasan.value })),
      });
      if (!hb.ok || !koreksi) return hb;
      if (!alasanKoreksi.value.trim()) return { ok: false, galat: { alasan: 'alasan koreksi wajib' } };
      return { ok: true, badan: { ...hb.badan, alasan: alasanKoreksi.value.trim() } };
    },
    kirim: (badan, id) => (koreksi
      ? kx.api.post(jalur`/keputusan/${koreksi.keputusan}/koreksi`, { ...badan, uuid: id })
      : kx.api.post(jalur`/keputusan`, { ...badan, uuid: id })),
    sukses: (r) => {
      kx.umumkan(koreksi ? 'Keputusan dikoreksi.' : `Keputusan #${r.nomor ?? ''} tersimpan.`, 'sukses');
      kx.muatUlang();
    },
  });
  return seksi(koreksi ? 'Koreksi keputusan' : 'Keputusan', form);
}

/** @param {KonteksLayar} kx @param {any} p @param {any} ka keputusan aktif */
function formKoreksi(kx, p, ka) {
  const d = h('details', { class: 'lipat' }, h('summary', null, `Koreksi keputusan #${ka.nomor} (KG/OW)`),
    catatan('Koreksi = pembalik keputusan + keputusan pengganti. Jumlah kirim baru tidak boleh di bawah yang sudah dikirim.'));
  d.append(formKeputusan(kx, p, { keputusan: ka.uuid, item: ka.item ?? [] }));
  return d;
}

/**
 * Siapkan (usulan lot FEFO, tanpa mutasi) lalu kirim, dengan uuid kiriman yang sama (G4):
 * kiri lot usulan, kanan ringkasan dan tombol kirim.
 * @param {KonteksLayar} kx @param {any} p @param {any} ka keputusan aktif
 */
function formKiriman(kx, p, ka) {
  /** @type {any[]} */
  const butir = ka.item ?? [];
  const baris = butir.map((b, i) => {
    const sisa = kurangi(String(b.jumlah_kirim ?? '0'), String(b.dikirim ?? '0'));
    const j = jumlahSatuan(kx, { bahanId: () => b.bahan_id, nilai: bandingkan(sisa, '0') > 0 ? formatAngka(sisa) : '0' });
    return { b, j, el: h('div', { class: 'kartu-butir' },
      h('div', { class: 'kartu-butir-kepala' }, h('strong', null, `${b.baris}. ${kx.induk.namaBahan(b.bahan_id)}`),
        h('span', { class: 'meta' }, 'keputusan ', angka(b.jumlah_kirim, kx.induk.satuanDasar(b.bahan_id)), ' · dikirim ', angka(b.dikirim ?? '0', kx.induk.satuanDasar(b.bahan_id)))),
      medan('Jumlah dikirim sekarang (0 = lewati)', j.el, { nama: `item.${i}.jumlah` })) };
  });
  const usulan = h('div', { class: 'usulan-lot', 'aria-live': 'polite' });
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const percobaan = new PercobaanSimpan(uuidAcak);
  const tSiapkan = tombol('Siapkan (usulan lot FEFO)', { nonaktif: !boleh(kx.sesi, 'kiriman.siapkan') });
  const tKirim = tombol('Kirim sekarang', { jenis: 'utama', nonaktif: !boleh(kx.sesi, 'kiriman.kirim') });
  const form = h('form', { class: 'form', novalidate: true }, ...baris.map((x) => x.el), status);
  const bangun = () => badanKiriman({ keputusan_uuid: ka.uuid, item: baris.map((x) => ({ keputusan_baris: x.b.baris, jumlah: x.j.input.value, faktor: x.j.faktor() })) });
  const sebelumnya = h('div', { 'aria-live': 'polite' });

  async function muatSebelumnya() {
    try {
      const r = await kx.api.get(denganKueri(jalur`/kiriman`, { permintaan_uuid: p.uuid }));
      /** @type {any[]} */
      const k = r.baris ?? [];
      ganti(sebelumnya, k.length ? h('div', { class: 'baris-lencana' }, h('span', { class: 'meta' }, 'Kiriman permintaan ini:'),
        k.map((x) => h('a', { class: `lencana lencana-${x.dibalik ? 'bahaya' : nadaStatus(x.status)}`, href: '#/kiriman' }, `#${x.nomor} ${x.dibalik ? 'dibalik' : x.status ?? ''}`))) : h('p', { class: 'meta' }, 'Belum ada kiriman.'));
    } catch (e) {
      ganti(sebelumnya, blokGalat(e));
    }
  }

  /** @param {'siapkan' | 'kirim'} mode */
  async function jalan(mode) {
    ganti(status);
    const hb = bangun();
    if (!hb.ok) return void tandaiGalat(form, hb.galat);
    tandaiGalat(form, {});
    if (!(await konfirmasiTakPasti(percobaan, hb.badan))) return;
    const uuid = percobaan.uuidUntuk(hb.badan);
    const t = mode === 'kirim' ? tKirim : tSiapkan;
    t.disabled = true;
    try {
      if (mode === 'siapkan') {
        const r = await kx.api.post(jalur`/kiriman/draf`, { ...hb.badan, uuid });
        const lot = (r.usulan ?? []).flatMap((/** @type {any} */ u) => (u.lot ?? []).map((/** @type {any} */ l) => ({ ...l, bahan_id: u.bahan_id })));
        ganti(usulan, tabel({
          sesi: kx.sesi, keterangan: 'Lot usulan FEFO', baris: lot, kosong: 'Tidak ada lot yang bisa dikirim',
          kolom: [
            { kunci: 'bahan_id', judul: 'Bahan', format: (v) => kx.induk.namaBahan(v) },
            { kunci: 'lot_id', judul: 'Lot', format: (v) => h('span', { class: 'kode-lot' }, kx.induk.namaLot(v)) },
            { kunci: 'kedaluwarsa', judul: 'Kedaluwarsa', format: (v) => formatTanggal(v) },
            { kunci: 'jumlah', judul: 'Qty kirim', angka: true, format: (v, b) => angka(v, kx.induk.satuanDasar(b.bahan_id)) },
            { kunci: 'zona_id', judul: 'Zona' },
          ],
        }), h('p', { class: 'meta' }, 'Stok gudang berkurang saat Kirim ditekan. Barang tercatat dalam perjalanan sampai outlet menerima.'));
        kx.umumkan('Usulan lot siap.', 'sukses');
      } else {
        const r = await kx.api.post(jalur`/kiriman`, { ...hb.badan, uuid });
        percobaan.catat('sukses');
        ganti(usulan);
        ganti(status, h('div', { class: 'kotak-sukses', role: 'status' }, h('strong', null, `Kiriman #${r.nomor} dikirim.`),
          (r.kurang ?? []).length ? h('p', null, `Sebagian tidak terkirim karena stok kurang: ${(r.kurang ?? []).map((/** @type {any} */ k) => `butir ${k.keputusan_baris} kurang ${formatAngka(k.kurang)}`).join('; ')}. Koreksi keputusan bila perlu.`) : null));
        kx.umumkan(`Kiriman #${r.nomor} dikirim.`, 'sukses');
        void muatSebelumnya();
      }
    } catch (e) {
      percobaan.catat(golonganHasil(e instanceof GalatApi ? e.data : { kode: 'GALAT_INTERNAL' }));
      ganti(status, blokGalat(e, { muatUlang: kx.muatUlang, ulangi: () => void jalan(mode), kx: { namaBahan: kx.induk.namaBahan, namaLot: kx.induk.namaLot } }));
    } finally {
      t.disabled = !boleh(kx.sesi, mode === 'kirim' ? 'kiriman.kirim' : 'kiriman.siapkan');
    }
  }
  tSiapkan.addEventListener('click', () => void jalan('siapkan'));
  tKirim.addEventListener('click', () => void jalan('kirim'));
  void muatSebelumnya();
  return seksi(`Siapkan dan kirim · keputusan #${ka.nomor}`,
    h('div', { class: 'dua-kolom' },
      h('div', { class: 'kolom-utama' }, form, usulan),
      h('aside', { class: 'kartu panel-samping' },
        h('h3', null, 'Detail pengiriman'),
        h('p', null, `Ke: ${p.outlet_id} · dari permintaan #${p.nomor}`),
        h('div', { class: 'baris-ringkas' }, h('span', { class: 'meta' }, 'Jumlah bahan'), h('strong', null, `${butir.length} item`)),
        sebelumnya,
        h('div', { class: 'tumpuk-tombol' }, tKirim, tSiapkan))));
}
