// @ts-check
/**
 * Pemilih bersama formulir gudang: bahan, satuan + jumlah (dengan pratinjau satuan dasar R11),
 * zona, outlet, vendor, lot.
 */
import { formatAngka, keDasar, pratinjauMasukan } from './logika/angka.js';
import { formatTanggal } from './logika/waktu.js';
import { h, ganti } from './dom.js';
import { pilih } from './komponen.js';

/**
 * @typedef {import('./komponen.js').KonteksLayar} KonteksLayar
 * @typedef {import('./induk.js').Bahan} Bahan
 */

/**
 * @param {Bahan[]} bahan
 * @param {{ nama?: string, nilai?: string, saring?: (b: Bahan) => boolean, onChange?: (v: string) => void }} [o]
 */
export function pilihBahan(bahan, o = {}) {
  const opsi = bahan.filter((b) => b.aktif !== false && (!o.saring || o.saring(b)))
    .sort((a, b) => a.nama.localeCompare(b.nama, 'id'))
    .map((b) => ({ nilai: b.bahan_id, teks: `${b.nama} · ${b.bahan_id}` }));
  return pilih({ nama: o.nama, opsi, nilai: o.nilai, kosong: '— pilih bahan —', onChange: o.onChange });
}

/**
 * Jumlah + satuan: daftar satuan dari konversi bahan; pratinjau "= 1.500 g" (R11, 3 desimal).
 * @param {KonteksLayar} kx
 * @param {{ bahanId: () => string, nama?: string, nilai?: string, satuan?: string, bolehNegatif?: boolean, onInput?: () => void }} o
 */
export function jumlahSatuan(kx, o) {
  const input = h('input', { type: 'text', inputMode: 'decimal', name: o.nama, value: o.nilai ?? '', autocomplete: 'off', class: 'masukan-angka', enterKeyHint: 'next' });
  const satuan = h('select', { class: 'pilih-satuan', 'aria-label': 'Satuan' });
  const pratinjau = h('output', { class: 'pratinjau-angka', 'aria-live': 'polite' });
  const faktor = () => kx.induk.faktor(o.bahanId(), satuan.value);
  const segarkan = () => {
    const v = input.value.trim();
    const dasar = kx.induk.satuanDasar(o.bahanId());
    if (!v) return void (pratinjau.textContent = '');
    const fk = faktor();
    if (fk === null) {
      pratinjau.textContent = '? satuan ini tidak punya konversi untuk bahan tersebut';
      pratinjau.classList.add('salah');
      return;
    }
    const r = pratinjauMasukan(v, { maksDesimal: 6, bolehNegatif: o.bolehNegatif, satuan: dasar, nilaiTampil: (n) => formatAngka(keDasar(n, fk)) });
    pratinjau.textContent = r.teks;
    pratinjau.classList.toggle('salah', !r.ok);
  };
  const isiSatuan = () => {
    const id = o.bahanId();
    const k = kx.induk.konversi(id);
    const lama = satuan.value || o.satuan || kx.induk.satuanDasar(id);
    ganti(satuan, ...k.map((x) => h('option', { value: x.satuan_id, selected: x.satuan_id === lama },
      x.faktor === '1' || Number(x.faktor) === 1 ? x.satuan_id : `${x.satuan_id} (${formatAngka(x.faktor, { maksDesimal: 6 })})`)));
    if (!k.length) satuan.append(h('option', { value: '' }, '—'));
    segarkan();
  };
  input.addEventListener('input', () => {
    segarkan();
    o.onInput?.();
  });
  satuan.addEventListener('change', () => {
    segarkan();
    o.onInput?.();
  });
  isiSatuan();
  return {
    el: h('span', { class: 'bungkus-angka dengan-satuan' }, h('span', { class: 'baris-satuan' }, input, satuan), pratinjau),
    input, satuan, faktor, isiSatuan, segarkan,
    nilai: () => input.value,
  };
}

/**
 * @param {any[]} baris
 * @param {{ kunci: string, teks: (b: any) => string, nama?: string, nilai?: string, kosong?: string, onChange?: (v: string) => void, saring?: (b: any) => boolean }} o
 */
export function pilihDari(baris, o) {
  const opsi = baris.filter((b) => b.aktif !== false && (!o.saring || o.saring(b))).map((b) => ({ nilai: String(b[o.kunci]), teks: o.teks(b) }));
  return pilih({ nama: o.nama, opsi, nilai: o.nilai, kosong: o.kosong, onChange: o.onChange });
}

/**
 * Opsi lot (dari `GET /stok/lot`) untuk satu bahan, urut FEFO.
 * @param {any[]} lot
 * @param {{ nama?: string, nilai?: string, kosong?: string, onChange?: (v: string) => void }} [o]
 */
export function pilihLot(lot, o = {}) {
  const opsi = lot.map((l) => ({ nilai: l.lot_id, teks: `${l.kode_lot} · sisa ${formatAngka(l.jumlah)} · ${l.kedaluwarsa ? `kdl ${formatTanggal(l.kedaluwarsa)}` : 'tanpa kdl'}` }));
  return pilih({ nama: o.nama, opsi, nilai: o.nilai, kosong: o.kosong ?? '— otomatis (FEFO) —', onChange: o.onChange });
}
