// @ts-check
/**
 * Ketik ulang dokumen hilang (KG, OW): nomor GB bolong per jenis (setelah pemulihan) dan
 * dokumen POS `menunggu_asal`; buat ulang dengan uuid dan nomor asli (dari salinan kertas/POS).
 * Nomor harus ≤ penghitung dan belum dipakai (diperiksa server). Rute belum aktif → 501 jelas.
 */
import { badanKetikUlang } from '../logika/turunan.js';
import { ganti, h } from '../dom.js';
import { area, blokGalat, catatan, kepalaLayar, kosong, masukan, medan, muatKe, pilih, seksi, tabel, tandaiGalat, tombol } from '../komponen.js';
import { jalur } from '../logika/jalur.js';
import { formatWaktu } from '../logika/waktu.js';

const RUJUKAN = { kiriman: 'keputusan_uuid', keputusan_permintaan: 'permintaan_uuid', terima_retur: 'retur_uuid' };
const CONTOH_ITEM = {
  kiriman: '[{"keputusan_baris": 1, "jumlah": "1000"}]',
  keputusan_permintaan: '[{"permintaan_baris": 1, "jumlah_kirim": "1000", "alasan": null}]',
  terima_retur: '[{"retur_baris": 1, "jumlah_fisik": "500", "kedaluwarsa": null, "zona_id": null}]',
};


/** @param {import('../komponen.js').KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const data = h('div');
  wadah.append(kepalaLayar('Ketik ulang dokumen hilang', 'Buat ulang dokumen GB yang hilang setelah pemulihan, dengan uuid dan nomor aslinya.'), data);
  await muatKe(data, () => kx.api.get(jalur`/pemulihan/ketik-ulang`), (r) => {
    const hilang = /** @type {Record<string, number[]>} */ (r.nomor_hilang ?? {});
    const jenis = Object.keys(hilang);
    return [
      seksi('Nomor hilang per jenis', jenis.length
        ? tabel({ sesi: kx.sesi, keterangan: 'Nomor hilang', baris: jenis.map((j) => ({ jenis: j, nomor: hilang[j] ?? [] })), kolom: [{ kunci: 'jenis', judul: 'Jenis' }, { kunci: 'nomor', judul: 'Nomor', format: (v) => v.join(', ') }] })
        : kosong('Tidak ada nomor hilang'),
      r.tanda_batas ? catatan(`Tanda batas terakhir: ${formatWaktu(r.tanda_batas.pada ?? r.tanda_batas.dibuat_pada ?? null)}`) : catatan('Tanda batas tidak terbaca.', 'peringatan')),
      seksi('Dokumen POS menunggu asal', (r.menunggu_asal ?? []).length ? tabel({
        sesi: kx.sesi, keterangan: 'Menunggu asal', baris: r.menunggu_asal,
        kolom: [{ kunci: 'pengirim', judul: 'Pengirim' }, { kunci: 'jenis', judul: 'Jenis' }, { kunci: 'nomor', judul: 'Nomor' },
          { kunci: 'asal_jenis', judul: 'Asal' }, { kunci: 'asal_uuid', judul: 'Uuid asal', format: (v) => (v ? h('code', null, v) : '–') },
          { kunci: 'diterima_pada', judul: 'Diterima', format: (v) => formatWaktu(v) }],
      }) : kosong('Tidak ada dokumen menunggu asal')),
      form(kx, (r.jenis_boleh ?? Object.keys(RUJUKAN)), hilang),
    ];
  });
}

/** @param {import('../komponen.js').KonteksLayar} kx @param {string[]} jenisBoleh @param {Record<string, number[]>} hilang */
function form(kx, jenisBoleh, hilang) {
  const item = area({ baris: 4, nilai: CONTOH_ITEM.kiriman });
  const nomor = masukan({ jenis: 'number', min: '1' });
  const jenis = pilih({
    opsi: jenisBoleh.map((j) => ({ nilai: j, teks: j.replace(/_/g, ' ') })), nilai: 'kiriman', kosong: null,
    onChange: (v) => {
      item.value = /** @type {Record<string, string>} */ (CONTOH_ITEM)[v] ?? '[]';
      labelRujukan.textContent = `Uuid ${(/** @type {Record<string, string>} */ (RUJUKAN))[v]?.replace('_uuid', '') ?? 'rujukan'}`;
      const n = hilang[v]?.[0];
      if (n) nomor.value = String(n);
    },
  });
  const uuid = masukan({ placeholder: 'uuid asli dari salinan' });
  const rujukan = masukan();
  const mRujukan = medan('Uuid keputusan', rujukan, { nama: 'rujukan', wajib: true });
  const labelRujukan = /** @type {HTMLElement} */ (mRujukan.querySelector('label'));
  if (hilang.kiriman?.[0]) nomor.value = String(hilang.kiriman[0]);
  const status = h('div', { class: 'status-form', 'aria-live': 'polite' });
  const simpan = tombol('Buat ulang dokumen', { jenis: 'utama', type: 'submit' });
  const f = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'kisi' }, medan('Jenis', jenis, { nama: 'jenis' }), medan('Nomor asli', nomor, { nama: 'nomor', wajib: true }), medan('Uuid dokumen asli', uuid, { nama: 'uuid', wajib: true }), mRujukan),
    medan('Butir (JSON)', item, { nama: 'item', bantuan: 'Isi sama persis dengan dokumen asli (dari salinan kertas atau penerima).' }),
    status, h('div', { class: 'baris-tombol' }, simpan));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    ganti(status);
    const hb = badanKetikUlang({ jenis: jenis.value, nomor: nomor.value, uuid: uuid.value, rujukan: rujukan.value, item: item.value });
    if (!hb.ok) return void tandaiGalat(f, hb.galat);
    tandaiGalat(f, {});
    simpan.disabled = true;
    try {
      const r = await kx.api.post(jalur`/pemulihan/ketik-ulang`, hb.badan);
      kx.umumkan(`Dokumen ${jenis.value} #${r?.nomor ?? nomor.value} dibuat ulang.`, 'sukses');
      kx.muatUlang();
    } catch (err) {
      ganti(status, blokGalat(err, { muatUlang: kx.muatUlang, kx: { namaBahan: kx.induk.namaBahan } }));
    } finally {
      simpan.disabled = false;
    }
  });
  return seksi('Buat ulang', f);
}
