/**
 * Penangan per templat: membaca baris mentah, memeriksa terhadap basis data
 * (hanya SELECT), menetapkan status (baru/berubah/sama/ditolak) dan menyiapkan
 * penulisan. Penulisan dokumen induk selalu lewat fungsi layanan (`simpanBahan`,
 * `simpanVendor`, `simpanHargaStandar`); par dan porsi bukan dokumen dan ditulis
 * langsung (hanya-tambah, versi baru) di dalam `jalankan` agar teraudit dan idempoten.
 *
 * uuid dokumen = uuidTurunan(templat, kunci alami, hash isi, versi dasar): impor ulang
 * isi yang sama tidak menggandakan; versi dasar (versi terakhir saat direncanakan)
 * membuat A → B → A tetap menghasilkan versi baru, bukan memutar ulang A lama.
 */
import { kanonik } from '@sti/kontrak-dokumen';
import type { Db } from '../db/db.ts';
import { barisPertama, hashObjek, jalankan, uuidTurunan, wajibIzin, type Konteks } from '../layanan/dasar.ts';
import { simpanBahan, simpanHargaStandar, simpanVendor } from '../layanan/induk.ts';
import { bacaBool, bacaBulat, bacaDesimal, bacaKonversi, bacaWaktu, kanonDesimal } from './nilai.ts';
import type { BarisMentah } from './templat.ts';
import type { Masalah, NamaTemplat, StatusPeriksa } from './tipe.ts';

export interface HasilTulis {
  uuid: string;
  versi: number;
}

/** Satu unit kerja: satu baris, atau satu set baris (porsi per bahan asal). */
export interface Unit {
  nomor: number[];
  kunci: string;
  status: StatusPeriksa;
  masalah: Masalah[];
  /** Ada hanya bila status baru/berubah. */
  tulis?: (k: Konteks, oleh: string) => Promise<HasilTulis>;
}

export type Penangan = (db: Db, baris: readonly BarisMentah[]) => Promise<Unit[]>;

// ---------------- util baris ----------------
export const v = (b: BarisMentah, kolom: string): string => b.nilai[kolom] ?? '';

export function wajib(b: BarisMentah, m: Masalah[], kolom: string): string | null {
  const s = v(b, kolom);
  if (s) return s;
  m.push({ baris: b.nomor, kolom, alasan: 'wajib diisi' });
  return null;
}

export function pilihan<T extends string>(b: BarisMentah, m: Masalah[], kolom: string, daftar: readonly T[]): T | null {
  const s = wajib(b, m, kolom);
  if (s === null) return null;
  const x = s.toLowerCase();
  const ada = daftar.find((d) => d === x);
  if (!ada) m.push({ baris: b.nomor, kolom, alasan: `"${s}" tidak sah; pilihan: ${daftar.join(', ')}` });
  return ada ?? null;
}

/** Kolom ya/tidak; `bawaan` null = wajib. */
export function kolomBool(b: BarisMentah, m: Masalah[], kolom: string, bawaan: boolean | null): boolean | null {
  const s = v(b, kolom);
  if (!s) {
    if (bawaan === null) m.push({ baris: b.nomor, kolom, alasan: 'wajib diisi' });
    return bawaan;
  }
  const r = bacaBool(s);
  if (!r.ok) {
    m.push({ baris: b.nomor, kolom, alasan: `"${s}" ${r.alasan}` });
    return null;
  }
  return r.nilai;
}

export function tolak(b: BarisMentah, kunci: string | null, m: Masalah[]): Unit {
  return { nomor: [b.nomor], kunci: kunci ?? `baris ${b.nomor}`, status: 'ditolak', masalah: m };
}

export function turunkan(templat: NamaTemplat, kunci: string, isi: unknown, versiDasar: number): string {
  return uuidTurunan('impor', templat, kunci, hashObjek(isi), `v${versiDasar}`);
}

const urut = (a: readonly [string, string], b: readonly [string, string]) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

// ---------------- rujukan ----------------
async function petaSatuan(db: Db): Promise<Map<string, { dimensi: string }>> {
  const r = await db.query<{ satuan_id: string; dimensi: string; aktif: boolean }>(
    'SELECT DISTINCT ON (satuan_id) satuan_id, dimensi, aktif FROM gb.satuan ORDER BY satuan_id, versi DESC');
  return new Map(r.rows.filter((x) => x.aktif).map((x) => [x.satuan_id, { dimensi: x.dimensi }]));
}

async function zonaAktif(db: Db): Promise<Set<string>> {
  const r = await db.query<{ zona_id: string; aktif: boolean }>('SELECT DISTINCT ON (zona_id) zona_id, aktif FROM gb.zona ORDER BY zona_id, versi DESC');
  return new Set(r.rows.filter((x) => x.aktif).map((x) => x.zona_id));
}

export async function lokasiFisikAktif(db: Db): Promise<Set<string>> {
  const r = await db.query<{ lokasi_id: string; aktif: boolean; virtual: boolean }>(
    'SELECT DISTINCT ON (lokasi_id) lokasi_id, aktif, virtual FROM gb.lokasi_gudang ORDER BY lokasi_id, versi DESC');
  return new Set(r.rows.filter((x) => x.aktif && !x.virtual).map((x) => x.lokasi_id));
}

/** sku → bahan_id. */
async function petaSkuBahan(db: Db): Promise<Map<string, string>> {
  const r = await db.query<{ bahan_id: string; sku: string }>('SELECT bahan_id, sku FROM gb.id_bahan');
  return new Map(r.rows.map((x) => [x.sku, x.bahan_id]));
}

// ---------------- bahan ----------------
const GOLONGAN = ['baku', 'kemasan', 'hasil_breakdown'] as const;
export const DIMENSI = ['massa', 'volume', 'hitung'] as const;

interface IsiBahan {
  nama: string;
  golongan: string;
  satuan_dasar: string;
  dimensi: string;
  berkedaluwarsa: boolean;
  zona_default: string | null;
  aktif: boolean;
  konversi: Array<[string, string]>;
}

async function bahanTerkini(db: Db): Promise<Map<string, { versi: number; isi: IsiBahan }>> {
  const r = await db.query<{
    bahan_id: string; versi: number; nama: string; golongan: string; satuan_dasar: string; dimensi: string;
    berkedaluwarsa: boolean; zona_default: string | null; aktif: boolean; satuan_id: string | null; faktor: string | null;
  }>(
    `WITH t AS (SELECT DISTINCT ON (bahan_id) uuid, bahan_id, versi, nama, golongan, satuan_dasar, dimensi, berkedaluwarsa, zona_default, aktif
                FROM gb.bahan ORDER BY bahan_id, versi DESC)
     SELECT t.bahan_id, t.versi, t.nama, t.golongan, t.satuan_dasar, t.dimensi, t.berkedaluwarsa, t.zona_default, t.aktif, k.satuan_id, k.faktor::text AS faktor
     FROM t LEFT JOIN gb.satuan_konversi k ON k.dokumen_uuid = t.uuid`);
  const hasil = new Map<string, { versi: number; isi: IsiBahan }>();
  for (const x of r.rows) {
    let e = hasil.get(x.bahan_id);
    if (!e) {
      e = {
        versi: x.versi,
        isi: { nama: x.nama, golongan: x.golongan, satuan_dasar: x.satuan_dasar, dimensi: x.dimensi, berkedaluwarsa: x.berkedaluwarsa, zona_default: x.zona_default, aktif: x.aktif, konversi: [] },
      };
      hasil.set(x.bahan_id, e);
    }
    if (x.satuan_id !== null && x.faktor !== null) e.isi.konversi.push([x.satuan_id, kanonDesimal(x.faktor)]);
  }
  for (const e of hasil.values()) e.isi.konversi.sort(urut);
  return hasil;
}

export const penangBahan: Penangan = async (db, baris) => {
  const satuan = await petaSatuan(db);
  const zona = await zonaAktif(db);
  const idRows = (await db.query<{ bahan_id: string; sku: string }>('SELECT bahan_id, sku FROM gb.id_bahan')).rows;
  const idDariSku = new Map(idRows.map((r) => [r.sku, r.bahan_id]));
  const skuDariId = new Map(idRows.map((r) => [r.bahan_id, r.sku]));
  const lama = await bahanTerkini(db);
  const barisSku = new Map<string, number>();
  const idDalamBerkas = new Map<string, string>();

  return baris.map((b): Unit => {
    const m: Masalah[] = [];
    const sku = wajib(b, m, 'sku');
    const nama = wajib(b, m, 'nama');
    const golongan = pilihan(b, m, 'golongan', GOLONGAN);
    const dasar = wajib(b, m, 'satuan_dasar');
    const dimensi = pilihan(b, m, 'dimensi', DIMENSI);
    const kedaluwarsa = kolomBool(b, m, 'berkedaluwarsa', null);
    const aktif = kolomBool(b, m, 'aktif', true);
    const zonaDefault = v(b, 'zona_default') || null;
    if (zonaDefault && !zona.has(zonaDefault)) m.push({ baris: b.nomor, kolom: 'zona_default', alasan: `zona "${zonaDefault}" tidak dikenal atau nonaktif` });

    if (sku) {
      const pertama = barisSku.get(sku);
      if (pertama !== undefined) m.push({ baris: b.nomor, kolom: 'sku', alasan: `SKU ${sku} sudah ada di baris ${pertama}` });
      else barisSku.set(sku, b.nomor);
    }

    // identitas: SKU dan bahan_id sama-sama tetap
    let bahanId: string | null = null;
    if (sku) {
      const dikenal = idDariSku.get(sku);
      const diminta = v(b, 'bahan_id');
      if (dikenal !== undefined) {
        if (diminta && diminta !== dikenal) m.push({ baris: b.nomor, kolom: 'bahan_id', alasan: `SKU ${sku} sudah milik bahan ${dikenal}; bahan_id tidak bisa diganti` });
        bahanId = dikenal;
      } else {
        bahanId = diminta || sku;
        const milikSku = skuDariId.get(bahanId);
        if (milikSku !== undefined) {
          m.push({ baris: b.nomor, kolom: diminta ? 'bahan_id' : 'sku', alasan: `bahan ${bahanId} sudah ber-SKU ${milikSku}; SKU tidak bisa diganti (SKU lain = bahan baru dengan bahan_id lain)` });
        }
        const skuLain = idDalamBerkas.get(bahanId);
        if (skuLain !== undefined && skuLain !== sku) m.push({ baris: b.nomor, kolom: diminta ? 'bahan_id' : 'sku', alasan: `bahan_id ${bahanId} sudah dipakai SKU ${skuLain} di berkas ini` });
        else idDalamBerkas.set(bahanId, sku);
      }
    }

    // satuan dan konversi: dikenal, berdimensi sama, satuan dasar berfaktor 1
    let konversi: Array<[string, string]> = [];
    const kv = bacaKonversi(v(b, 'konversi'));
    if (!kv.ok) m.push({ baris: b.nomor, kolom: 'konversi', alasan: kv.alasan });
    else konversi = kv.nilai;
    if (dasar) {
      const awal = konversi.find(([s]) => s === dasar);
      if (awal && awal[1] !== '1') m.push({ baris: b.nomor, kolom: 'konversi', alasan: `faktor satuan dasar ${dasar} harus 1` });
      if (!awal) konversi = [[dasar, '1'], ...konversi];
      for (const [s] of konversi) {
        const kolom = s === dasar ? 'satuan_dasar' : 'konversi';
        const info = satuan.get(s);
        if (!info) m.push({ baris: b.nomor, kolom, alasan: `satuan "${s}" tidak dikenal atau nonaktif` });
        else if (dimensi && info.dimensi !== dimensi) m.push({ baris: b.nomor, kolom, alasan: `satuan ${s} berdimensi ${info.dimensi}, bukan ${dimensi}` });
      }
    }

    const ada = bahanId === null ? undefined : lama.get(bahanId);
    if (ada && dasar && ada.isi.satuan_dasar !== dasar) m.push({ baris: b.nomor, kolom: 'satuan_dasar', alasan: `satuan dasar bahan yang sudah ada (${ada.isi.satuan_dasar}) tidak bisa diubah` });
    if (ada && dimensi && ada.isi.dimensi !== dimensi) m.push({ baris: b.nomor, kolom: 'dimensi', alasan: `dimensi bahan yang sudah ada (${ada.isi.dimensi}) tidak bisa diubah` });

    if (m.length || sku === null || bahanId === null || nama === null || golongan === null || dasar === null || dimensi === null || kedaluwarsa === null || aktif === null) {
      return tolak(b, sku, m);
    }
    konversi.sort(urut);
    const isi: IsiBahan = { nama, golongan, satuan_dasar: dasar, dimensi, berkedaluwarsa: kedaluwarsa, zona_default: zonaDefault, aktif, konversi };
    const status: StatusPeriksa = !ada ? 'baru' : kanonik(ada.isi) === kanonik(isi) ? 'sama' : 'berubah';
    const unit: Unit = { nomor: [b.nomor], kunci: sku, status, masalah: [] };
    if (status !== 'sama') {
      const uuid = turunkan('bahan', sku, isi, ada?.versi ?? 0);
      const idBahan = bahanId;
      unit.tulis = async (k, oleh) => {
        const h = await simpanBahan(k, {
          uuid, oleh, bahan_id: idBahan, sku, nama: isi.nama, golongan: isi.golongan as (typeof GOLONGAN)[number], satuan_dasar: isi.satuan_dasar,
          dimensi: isi.dimensi as (typeof DIMENSI)[number], berkedaluwarsa: isi.berkedaluwarsa, zona_default: isi.zona_default, aktif: isi.aktif,
          konversi: isi.konversi.map(([satuan_id, faktor]) => ({ satuan_id, faktor })),
        });
        return { uuid: h.uuid, versi: h.versi };
      };
    }
    return unit;
  });
};

// ---------------- vendor ----------------
const KIRIM_KE = ['gudang', 'outlet'] as const;

interface IsiVendor {
  nama: string;
  npwp: string | null;
  kirim_ke: string;
  termin_default_hari: number;
  aktif: boolean;
}

export const penangVendor: Penangan = async (db, baris) => {
  const idRows = (await db.query<{ vendor_id: string; kode: string }>('SELECT vendor_id, kode FROM gb.id_vendor')).rows;
  const idDariKode = new Map(idRows.map((r) => [r.kode, r.vendor_id]));
  const kodeDariId = new Map(idRows.map((r) => [r.vendor_id, r.kode]));
  const terkini = (await db.query<{ vendor_id: string; versi: number; nama: string; npwp: string | null; kirim_ke: string; termin_default_hari: number; aktif: boolean }>(
    `SELECT DISTINCT ON (vendor_id) vendor_id, versi, nama, npwp, kirim_ke, termin_default_hari, aktif FROM gb.vendor ORDER BY vendor_id, versi DESC`)).rows;
  const lama = new Map(terkini.map((r) => [r.vendor_id, { versi: r.versi, isi: { nama: r.nama, npwp: r.npwp, kirim_ke: r.kirim_ke, termin_default_hari: Number(r.termin_default_hari), aktif: r.aktif } as IsiVendor }]));
  const barisKode = new Map<string, number>();
  const idDalamBerkas = new Map<string, string>();

  return baris.map((b): Unit => {
    const m: Masalah[] = [];
    const kode = wajib(b, m, 'kode');
    const nama = wajib(b, m, 'nama');
    const kirimKe = pilihan(b, m, 'kirim_ke', KIRIM_KE);
    const aktif = kolomBool(b, m, 'aktif', true);
    const npwp = v(b, 'npwp') || null;
    let termin = 0;
    if (v(b, 'termin_default_hari')) {
      const t = bacaBulat(v(b, 'termin_default_hari'), 9);
      if (t.ok) termin = Number(t.nilai);
      else m.push({ baris: b.nomor, kolom: 'termin_default_hari', alasan: t.alasan });
    }

    if (kode) {
      const pertama = barisKode.get(kode);
      if (pertama !== undefined) m.push({ baris: b.nomor, kolom: 'kode', alasan: `kode ${kode} sudah ada di baris ${pertama}` });
      else barisKode.set(kode, b.nomor);
    }
    let vendorId: string | null = null;
    if (kode) {
      const dikenal = idDariKode.get(kode);
      const diminta = v(b, 'vendor_id');
      if (dikenal !== undefined) {
        if (diminta && diminta !== dikenal) m.push({ baris: b.nomor, kolom: 'vendor_id', alasan: `kode ${kode} sudah milik vendor ${dikenal}; vendor_id tidak bisa diganti` });
        vendorId = dikenal;
      } else {
        vendorId = diminta || kode;
        const milikKode = kodeDariId.get(vendorId);
        if (milikKode !== undefined) m.push({ baris: b.nomor, kolom: diminta ? 'vendor_id' : 'kode', alasan: `vendor ${vendorId} sudah berkode ${milikKode}; kode tidak bisa diganti (kode lain = vendor baru dengan vendor_id lain)` });
        const kodeLain = idDalamBerkas.get(vendorId);
        if (kodeLain !== undefined && kodeLain !== kode) m.push({ baris: b.nomor, kolom: diminta ? 'vendor_id' : 'kode', alasan: `vendor_id ${vendorId} sudah dipakai kode ${kodeLain} di berkas ini` });
        else idDalamBerkas.set(vendorId, kode);
      }
    }

    if (m.length || kode === null || vendorId === null || nama === null || kirimKe === null || aktif === null) return tolak(b, kode, m);
    const ada = lama.get(vendorId);
    const isi: IsiVendor = { nama, npwp, kirim_ke: kirimKe, termin_default_hari: termin, aktif };
    const status: StatusPeriksa = !ada ? 'baru' : kanonik(ada.isi) === kanonik(isi) ? 'sama' : 'berubah';
    const unit: Unit = { nomor: [b.nomor], kunci: kode, status, masalah: [] };
    if (status !== 'sama') {
      const uuid = turunkan('vendor', kode, isi, ada?.versi ?? 0);
      const idVendor = vendorId;
      unit.tulis = async (k, oleh) => {
        const h = await simpanVendor(k, {
          uuid, oleh, vendor_id: idVendor, kode, nama: isi.nama, npwp: isi.npwp, kirim_ke: kirimKe, termin_default_hari: isi.termin_default_hari, aktif: isi.aktif,
        });
        return { uuid: h.uuid, versi: h.versi };
      };
    }
    return unit;
  });
};

// ---------------- harga standar ----------------
interface IsiHarga {
  harga_rp: string;
  alasan: string | null;
}

export const penangHarga: Penangan = async (db, baris) => {
  const bahan = await petaSkuBahan(db);
  const r = await db.query<{ bahan_id: string; versi: number; sejak: string; harga: string; alasan: string | null }>(
    `SELECT bahan_id, versi, to_char(berlaku_sejak AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS sejak, harga_rp::text AS harga, alasan FROM gb.harga_standar`);
  const versiTertinggi = new Map<string, number>();
  const terkini = new Map<string, { versi: number; isi: IsiHarga }>();
  for (const x of r.rows) {
    versiTertinggi.set(x.bahan_id, Math.max(versiTertinggi.get(x.bahan_id) ?? 0, x.versi));
    const kunci = `${x.bahan_id}|${x.sejak}`;
    const ada = terkini.get(kunci);
    if (!ada || x.versi > ada.versi) terkini.set(kunci, { versi: x.versi, isi: { harga_rp: BigInt(x.harga).toString(), alasan: x.alasan } });
  }
  const barisKunci = new Map<string, number>();

  return baris.map((b): Unit => {
    const m: Masalah[] = [];
    const sku = wajib(b, m, 'sku');
    let bahanId: string | null = null;
    if (sku) {
      bahanId = bahan.get(sku) ?? null;
      if (bahanId === null) m.push({ baris: b.nomor, kolom: 'sku', alasan: `SKU ${sku} tidak dikenal; impor templat bahan lebih dulu` });
    }
    let sejak: string | null = null;
    const ws = wajib(b, m, 'berlaku_sejak');
    if (ws) {
      const t = bacaWaktu(ws);
      if (t.ok) sejak = t.nilai;
      else m.push({ baris: b.nomor, kolom: 'berlaku_sejak', alasan: `"${ws}": ${t.alasan}` });
    }
    let harga: string | null = null;
    const wh = wajib(b, m, 'harga_rp');
    if (wh) {
      const h = bacaBulat(wh);
      if (h.ok) harga = h.nilai;
      else m.push({ baris: b.nomor, kolom: 'harga_rp', alasan: `"${wh}": ${h.alasan}` });
    }
    const kunci = sku && sejak ? `${sku}|${sejak}` : null;
    if (kunci) {
      const pertama = barisKunci.get(kunci);
      if (pertama !== undefined) m.push({ baris: b.nomor, kolom: 'berlaku_sejak', alasan: `harga bahan ${sku} berlaku sejak ${sejak} sudah ada di baris ${pertama}` });
      else barisKunci.set(kunci, b.nomor);
    }

    if (m.length || sku === null || bahanId === null || sejak === null || harga === null || kunci === null) return tolak(b, kunci ?? sku, m);
    const isi: IsiHarga = { harga_rp: harga, alasan: v(b, 'alasan') || null };
    const ada = terkini.get(`${bahanId}|${sejak}`);
    const status: StatusPeriksa = !ada ? 'baru' : kanonik(ada.isi) === kanonik(isi) ? 'sama' : 'berubah';
    const unit: Unit = { nomor: [b.nomor], kunci, status, masalah: [] };
    if (status !== 'sama') {
      const uuid = turunkan('harga_standar', kunci, isi, versiTertinggi.get(bahanId) ?? 0);
      const idBahan = bahanId;
      const berlakuSejak = sejak;
      unit.tulis = async (k, oleh) => {
        const h = await simpanHargaStandar(k, { uuid, oleh, bahan_id: idBahan, berlaku_sejak: berlakuSejak, harga_rp: isi.harga_rp, alasan: isi.alasan });
        return { uuid: h.uuid, versi: h.versi };
      };
    }
    return unit;
  });
};

// ---------------- par gudang ----------------
interface IsiPar {
  par: string;
  ideal: string;
  aktif: boolean;
}

export const penangPar: Penangan = async (db, baris) => {
  const bahan = await petaSkuBahan(db);
  const lokasi = await lokasiFisikAktif(db);
  const r = await db.query<{ bahan_id: string; lokasi_id: string; versi: number; par: string; ideal: string; aktif: boolean }>(
    `SELECT DISTINCT ON (bahan_id, lokasi_id) bahan_id, lokasi_id, versi, par::text AS par, ideal::text AS ideal, aktif
     FROM gb.par_gudang ORDER BY bahan_id, lokasi_id, versi DESC`);
  const lama = new Map(r.rows.map((x) => [`${x.bahan_id}|${x.lokasi_id}`, { versi: x.versi, isi: { par: kanonDesimal(x.par), ideal: kanonDesimal(x.ideal), aktif: x.aktif } as IsiPar }]));
  const barisKunci = new Map<string, number>();
  const ANGKA = { maksBulat: 15, maksPecahan: 3 };

  return baris.map((b): Unit => {
    const m: Masalah[] = [];
    const sku = wajib(b, m, 'sku');
    let bahanId: string | null = null;
    if (sku) {
      bahanId = bahan.get(sku) ?? null;
      if (bahanId === null) m.push({ baris: b.nomor, kolom: 'sku', alasan: `SKU ${sku} tidak dikenal; impor templat bahan lebih dulu` });
    }
    const lokasiId = wajib(b, m, 'lokasi_id');
    if (lokasiId && !lokasi.has(lokasiId)) m.push({ baris: b.nomor, kolom: 'lokasi_id', alasan: `lokasi "${lokasiId}" tidak dikenal, nonaktif, atau virtual` });
    const angka = (kolom: 'par' | 'ideal'): string | null => {
      const s = wajib(b, m, kolom);
      if (!s) return null;
      const x = bacaDesimal(s, ANGKA);
      if (x.ok) return x.nilai;
      m.push({ baris: b.nomor, kolom, alasan: `"${s}": ${x.alasan}` });
      return null;
    };
    const par = angka('par');
    const ideal = angka('ideal');
    const aktif = kolomBool(b, m, 'aktif', true);
    const kunci = sku && lokasiId ? `${sku}|${lokasiId}` : null;
    if (kunci) {
      const pertama = barisKunci.get(kunci);
      if (pertama !== undefined) m.push({ baris: b.nomor, kolom: 'lokasi_id', alasan: `par bahan ${sku} di ${lokasiId} sudah ada di baris ${pertama}` });
      else barisKunci.set(kunci, b.nomor);
    }

    if (m.length || sku === null || bahanId === null || lokasiId === null || par === null || ideal === null || aktif === null || kunci === null) return tolak(b, kunci ?? sku, m);
    const isi: IsiPar = { par, ideal, aktif };
    const ada = lama.get(`${bahanId}|${lokasiId}`);
    const status: StatusPeriksa = !ada ? 'baru' : kanonik(ada.isi) === kanonik(isi) ? 'sama' : 'berubah';
    const unit: Unit = { nomor: [b.nomor], kunci, status, masalah: [] };
    if (status !== 'sama') {
      const uuid = turunkan('par_gudang', kunci, isi, ada?.versi ?? 0);
      const idBahan = bahanId;
      const idLokasi = lokasiId;
      unit.tulis = (k, oleh) =>
        jalankan(k, { aksi: 'induk.impor', oleh, objek: uuid, idempoten: { uuid, isi: { templat: 'par_gudang', kunci, ...isi } } }, async (tx): Promise<HasilTulis> => {
          await wajibIzin(tx, oleh, 'induk.ubah');
          const versi = (await barisPertama<{ v: number }>(tx, 'SELECT coalesce(max(versi), 0)::int AS v FROM gb.par_gudang WHERE bahan_id = $1 AND lokasi_id = $2', [idBahan, idLokasi]))!.v + 1;
          await tx.query(
            'INSERT INTO gb.par_gudang (bahan_id, lokasi_id, versi, par, ideal, aktif, dibuat_pada, dibuat_oleh) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
            [idBahan, idLokasi, versi, isi.par, isi.ideal, isi.aktif, k.jam(), oleh]);
          return { uuid, versi };
        });
    }
    return unit;
  });
};

// ---------------- porsi breakdown ----------------
const SKALA = 1_000_000n;

/** Desimal kanonik (maksimal 6 angka pecahan) → mikro (× 10^6). */
function keMikro(kanon: string): bigint {
  const [b = '0', p = ''] = kanon.split('.');
  return BigInt(b) * SKALA + BigInt(p.padEnd(6, '0'));
}

function dariMikro(x: bigint): string {
  return kanonDesimal(`${x / SKALA}.${(x % SKALA).toString().padStart(6, '0')}`);
}

export const penangPorsi: Penangan = async (db, baris) => {
  const bahan = await petaSkuBahan(db);
  const skuDariId = new Map([...bahan].map(([s, id]) => [id, s]));
  const dimensiBahan = new Map(
    (await db.query<{ bahan_id: string; dimensi: string }>('SELECT DISTINCT ON (bahan_id) bahan_id, dimensi FROM gb.bahan ORDER BY bahan_id, versi DESC')).rows.map((x) => [x.bahan_id, x.dimensi]));
  const rl = (await db.query<{ asal: string; hasil: string; versi: number; porsi: string; aktif: boolean }>(
    'SELECT bahan_asal_id AS asal, bahan_hasil_id AS hasil, versi, porsi::text AS porsi, aktif FROM gb.porsi_breakdown')).rows;
  /** Per asal: versi tertinggi dan set aktif terkini (hasil → mikro). */
  const lama = new Map<string, { versi: number; aktif: Map<string, bigint>; terakhir: Map<string, number> }>();
  for (const x of rl) {
    let e = lama.get(x.asal);
    if (!e) {
      e = { versi: 0, aktif: new Map(), terakhir: new Map() };
      lama.set(x.asal, e);
    }
    e.versi = Math.max(e.versi, x.versi);
    if (x.versi > (e.terakhir.get(x.hasil) ?? 0)) {
      e.terakhir.set(x.hasil, x.versi);
      if (x.aktif) e.aktif.set(x.hasil, keMikro(kanonDesimal(x.porsi)));
      else e.aktif.delete(x.hasil);
    }
  }

  const unit: Unit[] = [];
  const kelompok = new Map<string, BarisMentah[]>();
  for (const b of baris) {
    const asal = v(b, 'sku_asal');
    if (!asal) {
      unit.push(tolak(b, null, [{ baris: b.nomor, kolom: 'sku_asal', alasan: 'wajib diisi' }]));
      continue;
    }
    const g = kelompok.get(asal);
    if (g) g.push(b);
    else kelompok.set(asal, [b]);
  }

  for (const [skuAsal, rows] of kelompok) {
    const m: Masalah[] = [];
    const idAsal = bahan.get(skuAsal) ?? null;
    const pertamaNomor = rows[0]!.nomor;
    if (idAsal === null) m.push({ baris: pertamaNomor, kolom: 'sku_asal', alasan: `SKU ${skuAsal} tidak dikenal; impor templat bahan lebih dulu` });
    const dimAsal = idAsal === null ? undefined : dimensiBahan.get(idAsal);
    const set = new Map<string, bigint>(); // sku hasil → mikro
    const barisHasil = new Map<string, number>();
    let semuaSah = idAsal !== null;
    for (const b of rows) {
      const skuHasil = v(b, 'sku_hasil');
      const awal = m.length;
      if (!skuHasil) m.push({ baris: b.nomor, kolom: 'sku_hasil', alasan: 'wajib diisi' });
      else {
        const idHasil = bahan.get(skuHasil);
        if (idHasil === undefined) m.push({ baris: b.nomor, kolom: 'sku_hasil', alasan: `SKU ${skuHasil} tidak dikenal; impor templat bahan lebih dulu` });
        else if (skuHasil === skuAsal) m.push({ baris: b.nomor, kolom: 'sku_hasil', alasan: 'bahan hasil tidak boleh sama dengan bahan asal' });
        else if (dimAsal !== undefined && dimensiBahan.get(idHasil) !== dimAsal) {
          m.push({ baris: b.nomor, kolom: 'sku_hasil', alasan: `dimensi hasil (${dimensiBahan.get(idHasil) ?? '?'}) harus sama dengan dimensi asal (${dimAsal})` });
        }
        const dup = barisHasil.get(skuHasil);
        if (dup !== undefined) m.push({ baris: b.nomor, kolom: 'sku_hasil', alasan: `pasangan ${skuAsal} dan ${skuHasil} sudah ada di baris ${dup}` });
        else barisHasil.set(skuHasil, b.nomor);
      }
      const ws = v(b, 'porsi');
      let porsi: string | null = null;
      if (!ws) m.push({ baris: b.nomor, kolom: 'porsi', alasan: 'wajib diisi' });
      else {
        const p = bacaDesimal(ws, { maksBulat: 1, maksPecahan: 6 });
        if (!p.ok) m.push({ baris: b.nomor, kolom: 'porsi', alasan: `"${ws}": ${p.alasan}` });
        else if (p.nilai === '0') m.push({ baris: b.nomor, kolom: 'porsi', alasan: 'harus lebih dari 0' });
        else if (keMikro(p.nilai) > SKALA) m.push({ baris: b.nomor, kolom: 'porsi', alasan: 'tidak boleh lebih dari 1' });
        else porsi = p.nilai;
      }
      if (m.length > awal) semuaSah = false;
      else if (skuHasil && porsi !== null) set.set(skuHasil, keMikro(porsi));
    }
    if (semuaSah) {
      const jumlah = [...set.values()].reduce((a, x) => a + x, 0n);
      if (jumlah !== SKALA) m.push({ baris: pertamaNomor, kolom: 'porsi', alasan: `jumlah porsi bahan asal ${skuAsal} = ${dariMikro(jumlah)}; harus tepat 1` });
    }

    const nomor = rows.map((x) => x.nomor);
    if (m.length || idAsal === null) {
      unit.push({ nomor, kunci: skuAsal, status: 'ditolak', masalah: m });
      continue;
    }
    const ada = lama.get(idAsal);
    const sekarang = new Map<string, bigint>(ada ? [...ada.aktif].flatMap(([id, x]) => (skuDariId.has(id) ? [[skuDariId.get(id)!, x] as [string, bigint]] : [])) : []);
    const sama = ada !== undefined && sekarang.size === set.size && [...set].every(([s, x]) => sekarang.get(s) === x);
    const status: StatusPeriksa = !ada ? 'baru' : sama ? 'sama' : 'berubah';
    const u: Unit = { nomor, kunci: skuAsal, status, masalah: [] };
    if (status !== 'sama') {
      const isi = { porsi: [...set].map(([s, x]) => [s, dariMikro(x)] as [string, string]).sort(urut) };
      const uuid = turunkan('porsi_breakdown', skuAsal, isi, ada?.versi ?? 0);
      const hasilBaru = [...set].map(([s, x]) => ({ id: bahan.get(s)!, porsi: dariMikro(x) }));
      u.tulis = (k, oleh) =>
        jalankan(k, { aksi: 'induk.impor', oleh, objek: uuid, idempoten: { uuid, isi: { templat: 'porsi_breakdown', kunci: skuAsal, ...isi } } }, async (tx): Promise<HasilTulis> => {
          await wajibIzin(tx, oleh, 'induk.ubah');
          const versi = (await barisPertama<{ v: number }>(tx, 'SELECT coalesce(max(versi), 0)::int AS v FROM gb.porsi_breakdown WHERE bahan_asal_id = $1', [idAsal]))!.v + 1;
          const aktifLama = (await tx.query<{ hasil: string; porsi: string; aktif: boolean }>(
            `SELECT DISTINCT ON (bahan_hasil_id) bahan_hasil_id AS hasil, porsi::text AS porsi, aktif
             FROM gb.porsi_breakdown WHERE bahan_asal_id = $1 ORDER BY bahan_hasil_id, versi DESC`, [idAsal])).rows.filter((x) => x.aktif);
          const sisip = 'INSERT INTO gb.porsi_breakdown (bahan_asal_id, bahan_hasil_id, versi, porsi, aktif, dibuat_pada, dibuat_oleh) VALUES ($1, $2, $3, $4, $5, $6, $7)';
          for (const h of hasilBaru) await tx.query(sisip, [idAsal, h.id, versi, h.porsi, true, k.jam(), oleh]);
          // hasil yang tidak ada lagi di set baru dinonaktifkan (versi baru aktif=false, GB-RINCI 2.1)
          const baru = new Set(hasilBaru.map((h) => h.id));
          for (const x of aktifLama) if (!baru.has(x.hasil)) await tx.query(sisip, [idAsal, x.hasil, versi, x.porsi, false, k.jam(), oleh]);
          return { uuid, versi };
        });
    }
    unit.push(u);
  }
  return unit;
};

