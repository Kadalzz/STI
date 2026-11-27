// @ts-check
/**
 * Pembuat badan permintaan API dari isian formulir (string mentah format Indonesia).
 * Validasi layar sesuai kolom "Validasi" GB-RINCI 6; server tetap memeriksa ulang.
 * Hasil: `{ ok: true, badan }` tanpa `uuid` (ditambahkan `PercobaanSimpan`), atau
 * `{ ok: false, galat: { [field]: pesan } }`. Field butir memakai kunci `item.0.jumlah`.
 */
import { bandingkan, keDasar, tambah, uraiMasukan } from './angka.js';

/**
 * @typedef {Record<string, string>} PetaGalat
 * @typedef {{ ok: true, badan: Record<string, unknown> } | { ok: false, galat: PetaGalat }} HasilBadan
 */

const POLA_TANGGAL = /^\d{4}-\d{2}-\d{2}$/;
const POLA_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** @param {unknown} v */
const t = (v) => (v === null || v === undefined ? '' : String(v).trim());

class Pengumpul {
  constructor() {
    /** @type {PetaGalat} */
    this.galat = {};
  }

  /** @param {string} f @param {string} pesan */
  tambah(f, pesan) {
    if (!this.galat[f]) this.galat[f] = pesan;
  }

  /** @param {string} f @param {unknown} v @param {string} [nama] */
  wajib(f, v, nama = 'wajib diisi') {
    const s = t(v);
    if (!s) this.tambah(f, nama);
    return s;
  }

  /** @param {string} f @param {unknown} v */
  uuid(f, v) {
    const s = t(v);
    if (!POLA_UUID.test(s)) this.tambah(f, s ? 'bukan pengenal dokumen yang sah' : 'wajib dipilih');
    return s.toLowerCase();
  }

  /** @param {string} f @param {unknown} v @param {{ wajib?: boolean, hariIni?: string, bolehLampau?: boolean, bolehDepan?: boolean }} [o] */
  tanggal(f, v, o = {}) {
    const s = t(v);
    if (!s) {
      if (o.wajib) this.tambah(f, 'tanggal wajib diisi');
      return null;
    }
    if (!POLA_TANGGAL.test(s)) {
      this.tambah(f, 'format tanggal YYYY-MM-DD');
      return null;
    }
    if (o.hariIni && o.bolehDepan === false && s > o.hariIni) this.tambah(f, 'tidak boleh di masa depan');
    return s;
  }

  /**
   * Angka masukan → string desimal bertitik.
   * @param {string} f @param {unknown} v
   * @param {{ maksDesimal?: number, positif?: boolean, nolBoleh?: boolean, bolehNegatif?: boolean }} [o]
   */
  angka(f, v, o = {}) {
    const h = uraiMasukan(t(v), { maksDesimal: o.maksDesimal ?? 3, bolehNegatif: o.bolehNegatif });
    if (!h.ok) {
      this.tambah(f, h.pesan);
      return null;
    }
    const banding = bandingkan(h.nilai, '0');
    if (o.positif && banding <= 0) this.tambah(f, 'harus lebih dari 0');
    else if (!o.nolBoleh && !o.positif && !o.bolehNegatif && banding < 0) this.tambah(f, 'tidak boleh negatif');
    if (o.bolehNegatif && banding === 0) this.tambah(f, 'tidak boleh 0');
    return h.nilai;
  }

  /**
   * Jumlah layar dalam satuan pilihan → satuan dasar (R11: dibulatkan 3 desimal).
   * `faktor` undefined/kosong = satuan dasar (1); null = satuan tanpa konversi → galat medan.
   * @param {string} f @param {unknown} v @param {string | null | undefined} faktor
   * @param {{ positif?: boolean, bolehNegatif?: boolean, nolBoleh?: boolean }} [o]
   */
  dasar(f, v, faktor, o = { positif: true }) {
    if (faktor === null) {
      this.tambah(f, 'satuan ini tidak punya konversi untuk bahan tersebut');
      return null;
    }
    const fk = t(faktor) || '1';
    const n = this.angka(f, v, { ...o, maksDesimal: fk === '1' || fk === '1.000000' ? 3 : 6 });
    if (n === null) return null;
    const hasil = keDasar(n, fk);
    if (o.positif && bandingkan(hasil, '0') <= 0) {
      this.tambah(f, 'terlalu kecil setelah pembulatan ke satuan dasar');
      return null;
    }
    return hasil;
  }

  /** @param {string} f @param {unknown} v */
  rupiah(f, v) {
    return this.angka(f, v, { maksDesimal: 0, nolBoleh: true });
  }

  /** @returns {HasilBadan} */
  hasil(/** @type {Record<string, unknown>} */ badan) {
    return Object.keys(this.galat).length ? { ok: false, galat: this.galat } : { ok: true, badan };
  }
}

/**
 * @template T
 * @param {T[] | undefined} item
 * @returns {T[]}
 */
const daftar = (item) => (Array.isArray(item) ? item : []);

// ======================= distribusi =======================

/**
 * Keputusan permintaan: per butir jumlah kirim (satuan dasar) ≤ diminta; alasan bila < diminta.
 * @param {{ permintaan_uuid: string, item: Array<{ permintaan_baris: number, diminta: string | null, jumlah_kirim: string, faktor?: string | null, alasan?: string }> }} f
 */
export function badanKeputusan(f) {
  const c = new Pengumpul();
  const permintaan_uuid = c.uuid('permintaan_uuid', f.permintaan_uuid);
  const item = daftar(f.item).map((it, i) => {
    const jumlah = c.dasar(`item.${i}.jumlah_kirim`, it.jumlah_kirim, it.faktor, { nolBoleh: true });
    const alasan = t(it.alasan);
    if (jumlah !== null && it.diminta && bandingkan(jumlah, it.diminta) < 0 && !alasan) c.tambah(`item.${i}.alasan`, 'alasan wajib bila kurang dari diminta');
    return { permintaan_baris: it.permintaan_baris, jumlah_kirim: jumlah ?? '0', ...(alasan ? { alasan } : {}) };
  });
  if (!item.length) c.tambah('item', 'tidak ada butir');
  return c.hasil({ permintaan_uuid, item });
}

/**
 * Siapkan/kirim kiriman: butir berjumlah 0 dilewati.
 * @param {{ keputusan_uuid: string, item: Array<{ keputusan_baris: number, jumlah: string, faktor?: string | null }> }} f
 */
export function badanKiriman(f) {
  const c = new Pengumpul();
  const keputusan_uuid = c.uuid('keputusan_uuid', f.keputusan_uuid);
  /** @type {Array<{ keputusan_baris: number, jumlah: string }>} */
  const item = [];
  daftar(f.item).forEach((it, i) => {
    if (t(it.jumlah) === '' || t(it.jumlah) === '0') return;
    const j = c.dasar(`item.${i}.jumlah`, it.jumlah, it.faktor);
    if (j !== null) item.push({ keputusan_baris: it.keputusan_baris, jumlah: j });
  });
  if (!item.length && !Object.keys(c.galat).length) c.tambah('item', 'isi minimal satu butir');
  return c.hasil({ keputusan_uuid, item });
}

/**
 * Terima retur: fisik ≥ 0; kedaluwarsa wajib untuk lot baru berkedaluwarsa.
 * @param {{ retur_uuid: string, item: Array<{ retur_baris: number, jumlah_fisik: string, kedaluwarsa?: string, zona_id?: string, lot_baru?: boolean, berkedaluwarsa?: boolean }> }} f
 */
export function badanTerimaRetur(f) {
  const c = new Pengumpul();
  const retur_uuid = c.uuid('retur_uuid', f.retur_uuid);
  const item = daftar(f.item).map((it, i) => {
    const fisik = c.angka(`item.${i}.jumlah_fisik`, it.jumlah_fisik, { nolBoleh: true });
    const kedaluwarsa = c.tanggal(`item.${i}.kedaluwarsa`, it.kedaluwarsa, { wajib: !!(it.lot_baru && it.berkedaluwarsa) });
    return { retur_baris: it.retur_baris, jumlah_fisik: fisik ?? '0', kedaluwarsa, zona_id: t(it.zona_id) || null };
  });
  if (!item.length) c.tambah('item', 'tambahkan butir retur');
  return c.hasil({ retur_uuid, item });
}

export const HASIL_VERIFIKASI = /** @type {const} */ (['diterima', 'tulis_lepas', 'lebih_dicatat']);

/**
 * @param {{ kiriman_uuid: string, item: Array<{ bahan_id: string, lot_id?: string | null, hasil: string, alasan: string }> }} f
 */
export function badanVerifikasi(f) {
  const c = new Pengumpul();
  const kiriman_uuid = c.uuid('kiriman_uuid', f.kiriman_uuid);
  const item = daftar(f.item).map((it, i) => {
    const hasil = t(it.hasil);
    if (!(/** @type {readonly string[]} */ (HASIL_VERIFIKASI)).includes(hasil)) c.tambah(`item.${i}.hasil`, 'pilih hasil');
    if (hasil === 'lebih_dicatat' && t(it.lot_id)) c.tambah(`item.${i}.hasil`, 'lebih dicatat hanya untuk butir kelebihan (tanpa lot)');
    const alasan = c.wajib(`item.${i}.alasan`, it.alasan, 'alasan wajib');
    return { bahan_id: c.wajib(`item.${i}.bahan_id`, it.bahan_id), lot_id: t(it.lot_id) || null, hasil, alasan };
  });
  if (!item.length) c.tambah('item', 'tambahkan butir');
  return c.hasil({ kiriman_uuid, item });
}

/**
 * Keluar manual: outlet, butir bahan + jumlah (lot dipilih server FEFO).
 * @param {{ outlet_id: string, keterangan?: string, item: Array<{ bahan_id: string, jumlah: string, faktor?: string | null }> }} f
 */
export function badanKeluarManual(f) {
  const c = new Pengumpul();
  const outlet_id = c.wajib('outlet_id', f.outlet_id, 'pilih outlet');
  const item = daftar(f.item).map((it, i) => ({
    bahan_id: c.wajib(`item.${i}.bahan_id`, it.bahan_id, 'pilih bahan'),
    jumlah: c.dasar(`item.${i}.jumlah`, it.jumlah, it.faktor) ?? '0',
  }));
  if (!item.length) c.tambah('item', 'tambahkan butir');
  return c.hasil({ outlet_id, keterangan: t(f.keterangan) || null, item });
}

// ======================= pengadaan =======================

/**
 * @param {{ vendor_id: string, rencana_datang?: string, item: Array<{ bahan_id: string, jumlah: string, satuan_id: string, harga_beli_rp: string }> }} f
 */
export function badanPo(f) {
  const c = new Pengumpul();
  const vendor_id = c.wajib('vendor_id', f.vendor_id, 'pilih vendor');
  const rencana_datang = c.tanggal('rencana_datang', f.rencana_datang);
  const item = daftar(f.item).map((it, i) => ({
    bahan_id: c.wajib(`item.${i}.bahan_id`, it.bahan_id, 'pilih bahan'),
    jumlah: c.angka(`item.${i}.jumlah`, it.jumlah, { positif: true, maksDesimal: 6 }) ?? '0',
    satuan_id: c.wajib(`item.${i}.satuan_id`, it.satuan_id, 'pilih satuan'),
    harga_beli_rp: c.rupiah(`item.${i}.harga_beli_rp`, it.harga_beli_rp) ?? '0',
  }));
  if (!item.length) c.tambah('item', 'PO tanpa butir');
  return c.hasil({ vendor_id, ...(rencana_datang ? { rencana_datang } : {}), item });
}

/**
 * Penerimaan: faktur, tanggal faktur, jatuh tempo ATAU termin, tanggal bisnis ≤ hari ini,
 * kedaluwarsa wajib untuk bahan berkedaluwarsa. Foto surat jalan opsional (tanpa → `tanpa_foto`).
 * @param {{ po_uuid?: string, vendor_id: string, nomor_faktur: string, tanggal_faktur: string, jatuh_tempo?: string, termin_hari?: string,
 *   tanggal_bisnis?: string, berkas_surat_jalan?: string | null,
 *   item: Array<{ po_baris?: number | null, bahan_id: string, jumlah: string, satuan_id: string, kedaluwarsa?: string, zona_id?: string, harga_faktur_rp: string, berkedaluwarsa?: boolean }> }} f
 * @param {string} hariIni YYYY-MM-DD (WIB)
 */
export function badanPenerimaan(f, hariIni) {
  const c = new Pengumpul();
  const po = t(f.po_uuid) ? c.uuid('po_uuid', f.po_uuid) : null;
  const vendor_id = c.wajib('vendor_id', f.vendor_id, 'pilih vendor');
  const nomor_faktur = c.wajib('nomor_faktur', f.nomor_faktur, 'nomor faktur wajib');
  const tanggal_faktur = c.tanggal('tanggal_faktur', f.tanggal_faktur, { wajib: true });
  const jatuh_tempo = c.tanggal('jatuh_tempo', f.jatuh_tempo);
  const termin = t(f.termin_hari) ? c.angka('termin_hari', f.termin_hari, { maksDesimal: 0, nolBoleh: true }) : null;
  if (!jatuh_tempo && termin === null) c.tambah('jatuh_tempo', 'isi jatuh tempo atau termin hari');
  const tanggal_bisnis = c.tanggal('tanggal_bisnis', f.tanggal_bisnis || hariIni, { wajib: true, hariIni, bolehDepan: false });
  const item = daftar(f.item).map((it, i) => ({
    ...(it.po_baris ? { po_baris: it.po_baris } : {}),
    bahan_id: c.wajib(`item.${i}.bahan_id`, it.bahan_id, 'pilih bahan'),
    jumlah: c.angka(`item.${i}.jumlah`, it.jumlah, { positif: true, maksDesimal: 6 }) ?? '0',
    satuan_id: c.wajib(`item.${i}.satuan_id`, it.satuan_id, 'pilih satuan'),
    kedaluwarsa: c.tanggal(`item.${i}.kedaluwarsa`, it.kedaluwarsa, { wajib: !!it.berkedaluwarsa }),
    zona_id: t(it.zona_id) || null,
    harga_faktur_rp: c.rupiah(`item.${i}.harga_faktur_rp`, it.harga_faktur_rp) ?? '0',
  }));
  if (!item.length) c.tambah('item', 'tambahkan butir');
  return c.hasil({
    ...(po ? { po_uuid: po } : {}), vendor_id, nomor_faktur, tanggal_faktur, jatuh_tempo,
    termin_hari: termin === null ? null : Number(termin), tanggal_bisnis,
    berkas_surat_jalan: t(f.berkas_surat_jalan) || null, item,
  });
}

// ======================= gudang =======================

/**
 * Waste: foto wajib, alasan wajib, tanggal ≤ hari ini (boleh mundur), jumlah > 0 per butir.
 * @param {{ alasan: string, berkas_foto?: string | null, tanggal_bisnis?: string, item: Array<{ bahan_id: string, jumlah: string, faktor?: string | null, lot_id?: string | null }> }} f
 * @param {string} hariIni
 */
export function badanWaste(f, hariIni) {
  const c = new Pengumpul();
  const alasan = c.wajib('alasan', f.alasan, 'alasan wajib');
  const berkas_foto = t(f.berkas_foto);
  if (!berkas_foto) c.tambah('berkas_foto', 'foto wajib');
  const tanggal = c.tanggal('tanggal_bisnis', f.tanggal_bisnis || hariIni, { wajib: true, hariIni, bolehDepan: false });
  const item = daftar(f.item).map((it, i) => ({
    bahan_id: c.wajib(`item.${i}.bahan_id`, it.bahan_id, 'pilih bahan'),
    jumlah: c.dasar(`item.${i}.jumlah`, it.jumlah, it.faktor) ?? '0',
    ...(t(it.lot_id) ? { lot_id: t(it.lot_id) } : {}),
  }));
  if (!item.length) c.tambah('item', 'tambahkan butir');
  return c.hasil({ alasan, berkas_foto, ...(tanggal && tanggal !== hariIni ? { tanggal_bisnis: tanggal } : {}), item });
}

/**
 * Penyesuaian: alasan wajib, per lot jumlah bertanda ≠ 0 (hanya GB-01).
 * @param {{ alasan: string, rujukan_uuid?: string, item: Array<{ lot_id: string, jumlah: string, faktor?: string | null }> }} f
 */
export function badanPenyesuaian(f) {
  const c = new Pengumpul();
  const alasan = c.wajib('alasan', f.alasan, 'alasan wajib');
  const rujukan = t(f.rujukan_uuid) ? c.uuid('rujukan_uuid', f.rujukan_uuid) : null;
  const item = daftar(f.item).map((it, i) => ({
    lot_id: c.uuid(`item.${i}.lot_id`, it.lot_id),
    jumlah: c.dasar(`item.${i}.jumlah`, it.jumlah, it.faktor, { bolehNegatif: true }) ?? '0',
  }));
  if (!item.length) c.tambah('item', 'tambahkan butir');
  return c.hasil({ alasan, rujukan_uuid: rujukan, item });
}

/**
 * Breakdown: Σ hasil ≤ asal (dimensi sama diperiksa server dari data induk).
 * @param {{ bahan_asal_id: string, jumlah_asal: string, hasil: Array<{ bahan_hasil_id: string, jumlah_aktual: string }> }} f
 */
export function badanBreakdown(f) {
  const c = new Pengumpul();
  const bahan_asal_id = c.wajib('bahan_asal_id', f.bahan_asal_id, 'pilih bahan asal');
  const jumlah_asal = c.angka('jumlah_asal', f.jumlah_asal, { positif: true });
  const hasil = daftar(f.hasil).map((h, i) => ({
    bahan_hasil_id: c.wajib(`hasil.${i}.bahan_hasil_id`, h.bahan_hasil_id, 'pilih bahan hasil'),
    jumlah_aktual: c.angka(`hasil.${i}.jumlah_aktual`, h.jumlah_aktual, { positif: true }) ?? '0',
  }));
  if (!hasil.length) c.tambah('hasil', 'tambahkan hasil');
  if (jumlah_asal !== null && hasil.length && !Object.keys(c.galat).length) {
    const total = hasil.reduce((a, h) => tambah(a, h.jumlah_aktual), '0');
    if (bandingkan(total, jumlah_asal) > 0) c.tambah('hasil', 'jumlah hasil melebihi jumlah asal');
  }
  return c.hasil({ bahan_asal_id, jumlah_asal: jumlah_asal ?? '0', hasil });
}

/**
 * Hitung opname: semua lot bersaldo wajib terisi; lot baru butuh bahan (+ kedaluwarsa bila berkedaluwarsa).
 * @param {{ item: Array<{ lot_id?: string | null, bahan_id?: string, fisik: string, kedaluwarsa?: string, berkedaluwarsa?: boolean }> }} f
 */
export function badanHitungOpname(f) {
  const c = new Pengumpul();
  const item = daftar(f.item).map((it, i) => {
    const fisik = c.angka(`item.${i}.fisik`, it.fisik, { nolBoleh: true }) ?? '0';
    if (t(it.lot_id)) return { lot_id: t(it.lot_id), fisik };
    const bahan_id = c.wajib(`item.${i}.bahan_id`, it.bahan_id, 'pilih bahan untuk lot baru');
    const kedaluwarsa = c.tanggal(`item.${i}.kedaluwarsa`, it.kedaluwarsa, { wajib: !!it.berkedaluwarsa });
    return { lot_id: null, bahan_id, fisik, kedaluwarsa };
  });
  if (!item.length) c.tambah('item', 'tidak ada lot untuk dihitung');
  return c.hasil({ item });
}

/**
 * Saldo awal: per butir bahan, kode lot, jumlah > 0, zona; kedaluwarsa bila berkedaluwarsa.
 * @param {{ lokasi_id?: string, item: Array<{ bahan_id: string, kode_lot: string, kedaluwarsa?: string, jumlah: string, faktor?: string | null, zona_id: string, berkedaluwarsa?: boolean }> }} f
 */
export function badanSaldoAwal(f) {
  const c = new Pengumpul();
  const item = daftar(f.item).map((it, i) => ({
    bahan_id: c.wajib(`item.${i}.bahan_id`, it.bahan_id, 'pilih bahan'),
    kode_lot: c.wajib(`item.${i}.kode_lot`, it.kode_lot, 'kode lot wajib'),
    kedaluwarsa: c.tanggal(`item.${i}.kedaluwarsa`, it.kedaluwarsa, { wajib: !!it.berkedaluwarsa }),
    jumlah: c.dasar(`item.${i}.jumlah`, it.jumlah, it.faktor) ?? '0',
    zona_id: c.wajib(`item.${i}.zona_id`, it.zona_id, 'pilih zona'),
  }));
  if (!item.length) c.tambah('item', 'tambahkan butir');
  return c.hasil({ ...(t(f.lokasi_id) ? { lokasi_id: t(f.lokasi_id) } : {}), item });
}

// ======================= data induk dan sistem =======================

/**
 * Bahan versi baru: SKU tetap; faktor konversi > 0; satuan dasar faktor 1.
 * @param {{ bahan_id: string, sku?: string, nama: string, golongan: string, satuan_dasar: string, dimensi: string, berkedaluwarsa: boolean,
 *   zona_default?: string, aktif: boolean, usulan_uuid?: string | null, konversi: Array<{ satuan_id: string, faktor: string }> }} f
 */
export function badanBahan(f) {
  const c = new Pengumpul();
  const satuan_dasar = c.wajib('satuan_dasar', f.satuan_dasar, 'pilih satuan dasar');
  if (!['baku', 'kemasan', 'hasil_breakdown'].includes(t(f.golongan))) c.tambah('golongan', 'pilih golongan');
  if (!['massa', 'volume', 'hitung'].includes(t(f.dimensi))) c.tambah('dimensi', 'pilih dimensi');
  /** @type {Array<{ satuan_id: string, faktor: string }>} */
  const konversi = [];
  daftar(f.konversi).forEach((k, i) => {
    const s = t(k.satuan_id);
    if (!s && !t(k.faktor)) return;
    if (!s) c.tambah(`konversi.${i}.satuan_id`, 'pilih satuan');
    const fk = c.angka(`konversi.${i}.faktor`, k.faktor, { positif: true, maksDesimal: 6 });
    if (s === satuan_dasar && fk !== null && bandingkan(fk, '1') !== 0) c.tambah(`konversi.${i}.faktor`, 'satuan dasar harus berfaktor 1');
    if (konversi.some((x) => x.satuan_id === s)) c.tambah(`konversi.${i}.satuan_id`, 'satuan ganda');
    if (fk !== null) konversi.push({ satuan_id: s, faktor: fk });
  });
  if (satuan_dasar && !konversi.some((k) => k.satuan_id === satuan_dasar)) konversi.unshift({ satuan_id: satuan_dasar, faktor: '1' });
  const usulan = t(f.usulan_uuid);
  return c.hasil({
    bahan_id: c.wajib('bahan_id', f.bahan_id, 'id bahan wajib'), ...(t(f.sku) ? { sku: t(f.sku) } : {}),
    nama: c.wajib('nama', f.nama, 'nama wajib'), golongan: t(f.golongan), satuan_dasar, dimensi: t(f.dimensi),
    berkedaluwarsa: !!f.berkedaluwarsa, zona_default: t(f.zona_default) || null, aktif: !!f.aktif,
    ...(usulan ? { usulan_uuid: usulan } : {}), konversi,
  });
}

/**
 * @param {{ vendor_id: string, kode?: string, nama: string, npwp?: string, kirim_ke: string, termin_default_hari: string, aktif: boolean, usulan_uuid?: string | null }} f
 */
export function badanVendor(f) {
  const c = new Pengumpul();
  if (!['gudang', 'outlet'].includes(t(f.kirim_ke))) c.tambah('kirim_ke', 'pilih tujuan kirim');
  const termin = c.angka('termin_default_hari', t(f.termin_default_hari) || '0', { maksDesimal: 0, nolBoleh: true });
  const usulan = t(f.usulan_uuid);
  return c.hasil({
    vendor_id: c.wajib('vendor_id', f.vendor_id, 'id vendor wajib'), ...(t(f.kode) ? { kode: t(f.kode) } : {}),
    nama: c.wajib('nama', f.nama, 'nama wajib'), npwp: t(f.npwp) || null, kirim_ke: t(f.kirim_ke),
    termin_default_hari: Number(termin ?? 0), aktif: !!f.aktif, ...(usulan ? { usulan_uuid: usulan } : {}),
  });
}

/**
 * Harga standar: ≥ 0 rupiah bulat per satuan dasar; berlaku sejak tanggal (00:00 WIB) atau waktu ISO.
 * @param {{ bahan_id: string, berlaku_sejak: string, harga_rp: string, alasan?: string }} f
 */
export function badanHarga(f) {
  const c = new Pengumpul();
  const tgl = c.wajib('berlaku_sejak', f.berlaku_sejak, 'tanggal berlaku wajib');
  let berlaku = tgl;
  if (POLA_TANGGAL.test(tgl)) berlaku = `${tgl}T00:00:00+07:00`;
  else if (tgl && Number.isNaN(Date.parse(tgl))) c.tambah('berlaku_sejak', 'format tanggal YYYY-MM-DD');
  return c.hasil({
    bahan_id: c.wajib('bahan_id', f.bahan_id, 'pilih bahan'), berlaku_sejak: berlaku,
    harga_rp: c.rupiah('harga_rp', f.harga_rp) ?? '0', alasan: t(f.alasan) || null,
  });
}

export const POLA_PENGGUNA_ID = /^[a-z0-9][a-z0-9_-]*$/;
export const PERAN = /** @type {const} */ (['SG', 'KG', 'AP', 'OW']);

/**
 * @param {{ pengguna_id: string, nama: string, sandi: string, lokasi_id?: string, peran: string[] }} f
 */
export function badanPenggunaBaru(f) {
  const c = new Pengumpul();
  const id = c.wajib('pengguna_id', f.pengguna_id, 'id pengguna wajib');
  if (id && !POLA_PENGGUNA_ID.test(id)) c.tambah('pengguna_id', 'huruf kecil, angka, _ atau -');
  const sandi = String(f.sandi ?? '');
  if (sandi.length < 8) c.tambah('sandi', 'sandi minimal 8 karakter');
  const peran = daftar(f.peran).filter((p) => (/** @type {readonly string[]} */ (PERAN)).includes(p));
  if (peran.includes('OW') && t(f.lokasi_id)) c.tambah('lokasi_id', LOKASI_OW);
  return c.hasil({ pengguna_id: id, nama: c.wajib('nama', f.nama, 'nama wajib'), sandi, lokasi_id: t(f.lokasi_id) || null, peran });
}

/**
 * Ganti sandi sendiri (`POST /sesi/sandi`).
 * @param {{ sandi_lama: string, sandi_baru: string, ulangi: string }} f
 */
export function badanGantiSandi(f) {
  const c = new Pengumpul();
  if (!f.sandi_lama) c.tambah('sandi_lama', 'sandi lama wajib');
  if (String(f.sandi_baru ?? '').length < 8) c.tambah('sandi_baru', 'sandi baru minimal 8 karakter');
  else if (f.sandi_baru === f.sandi_lama) c.tambah('sandi_baru', 'sandi baru harus berbeda');
  if (f.ulangi !== f.sandi_baru) c.tambah('ulangi', 'ulangan sandi tidak sama');
  return c.hasil({ sandi_lama: f.sandi_lama, sandi_baru: f.sandi_baru });
}

export const KODE_BATAS = /** @type {const} */ (['waste', 'penyesuaian', 'opname', 'po_nominal', 'verifikasi_hari']);

/** @param {{ kode: string, nilai: string, aktif: boolean }} f */
export function badanBatas(f) {
  const c = new Pengumpul();
  if (!(/** @type {readonly string[]} */ (KODE_BATAS)).includes(t(f.kode))) c.tambah('kode', 'pilih kode batas');
  const nilai = c.angka('nilai', f.nilai, { maksDesimal: 0, nolBoleh: true });
  return c.hasil({ kode: t(f.kode), nilai: nilai ?? '0', aktif: !!f.aktif });
}

/**
 * Alasan untuk transisi (tolak/balik/override). `wajib` → kosong ditolak di layar.
 * @param {string} alasan
 * @param {boolean} wajib
 */
export function badanAlasan(alasan, wajib) {
  const c = new Pengumpul();
  const a = wajib ? c.wajib('alasan', alasan, 'alasan wajib') : t(alasan);
  return c.hasil(a ? { alasan: a } : {});
}

/** Pesan aturan server: Owner tidak boleh dibatasi lokasi. */
export const LOKASI_OW = 'Owner tidak boleh dibatasi lokasi; kosongkan lokasi atau jangan beri peran OW';

/**
 * Cek klien sebelum mengubah pengguna/peran: Owner tak boleh berlokasi.
 * @param {{ peran: string[], lokasi_id: string | null } | undefined} kini data pengguna dari `GET /pengguna` (bila dikenal)
 * @param {{ lokasi_id?: string | null, beriPeran?: string }} ubah
 * @returns {string | null} pesan galat atau null
 */
export function cekLokasiOwner(kini, ubah) {
  const peran = new Set(kini?.peran ?? []);
  if (ubah.beriPeran) peran.add(ubah.beriPeran);
  const lokasi = ubah.lokasi_id !== undefined ? ubah.lokasi_id : kini?.lokasi_id ?? null;
  return peran.has('OW') && lokasi ? LOKASI_OW : null;
}
