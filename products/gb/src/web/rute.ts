/**
 * Tabel rute tertutup API web GB (GB-RINCI 5.d): setiap rute = satu aksi matriks.
 * Router (`api.ts`) memeriksa sesi dan izin lebih dulu; handler di sini hanya
 * memvalidasi bentuk badan dan memanggil layanan. `oleh` selalu dari sesi, dan
 * `override` tidak pernah diterima dari badan (hanya lewat `POST /override-kunci`).
 */
import { LOKASI_GUDANG, hariIni, type Konteks } from '../layanan/dasar.ts';
import {
  koreksiKeputusan, kirim, balikKiriman, balikTerimaRetur, balikVerifikasi, putusPermintaan, putuskanUsulan, terimaRetur, verifikasiSelisih,
  type MasukanKeputusan, type MasukanKiriman, type MasukanTerimaRetur, type MasukanVerifikasi,
} from '../layanan/distribusi.ts';
import { galat } from '../layanan/galat.ts';
import { JENIS_KETIK_ULANG, bacaDokumenHilang, ketikUlangDokumen, type MasukanKetikUlang } from '../layanan/pemulihan.ts';
import {
  ajukanSaldoAwal, balikStok, bukaOpname, catatPenyesuaian, catatWaste, hitungOpname, putuskanPersetujuan, setujuiOpname, setujuiSaldoAwal,
  simpanBreakdown, simpanKeluarManual, tolakOpname, type MasukanWaste,
} from '../layanan/gudang.ts';
import { simpanBahan, simpanHargaStandar, simpanVendor, type MasukanBahan, type MasukanVendor } from '../layanan/induk.ts';
import type { Aksi, Pengguna } from '../layanan/izin.ts';
import {
  balikPenerimaan, buatPo, koreksiPenerimaan, simpanPenerimaan, ubahStatusPo, type MasukanPenerimaan, type MasukanPo,
} from '../layanan/pengadaan.ts';
import {
  KODE_BATAS, PERAN_WEB, POLA_PENGGUNA_ID, buatPengguna, cobaLagiKotakKeluar, overrideKunci, siapkanKiriman, ubahBatas, ubahPengguna, ubahPeran, unggahBerkas,
  type MasukanSiapkan,
} from './aksi-web.ts';
import {
  bacaAudit, bacaDraf, bacaHarga, bacaInduk, bacaKesehatan, bacaKiriman, bacaPenerimaan, bacaPengguna, bacaPermintaan, bacaPersetujuan, bacaPo,
  bacaRetur, bacaStok, bacaUsulan,
} from './baca.ts';
import { laporanSaranPo } from '../laporan/laporan.ts';
import { hashSandi } from './sandi.ts';
import type { PenyimpanSesi } from './sesi.ts';
import type { ImporInduk, JenisLaporan, Laporan } from './titik-sambung.ts';

export interface KonteksRute {
  k: Konteks;
  pengguna: Pengguna;
  param: Record<string, string>;
  kueri: URLSearchParams;
  /** Badan JSON (objek); `{}` untuk GET atau rute bermentah. */
  badan: Record<string, unknown>;
  mentah: Buffer;
  jenisKonten: string;
  titik: { impor?: ImporInduk; laporan?: Laporan };
  /** Penyimpan sesi (pencabutan sesi pengguna lain oleh OW). */
  sesi: PenyimpanSesi;
}

export type Balasan =
  | { status?: number; badan: unknown }
  | { status?: number; csv: { nama: string; baris: Array<Record<string, unknown>>; kolom?: readonly string[] } }
  /** Unduhan teks CSV jadi (templat impor); tidak melewati saring nilai (rute tanpa akses SG). */
  | { status?: number; unduhCsv: { nama: string; isi: string } };

/**
 * Lingkup lokasi rute (diuji enumeratif untuk pengguna berlokasi):
 * - `bebas`: tidak memuat data per lokasi gudang (induk, pengguna, audit);
 * - `lokasi`: GET yang disaring `?lokasi_id` (router memaksa lokasi pengguna);
 * - `gudang`: hanya data gudang GB-01 tanpa filter → pengguna berlokasi selain GB-01 = 403;
 * - `layanan`: aksi tulis; lokasi efektif dihitung layanan (`AKSI_BERLOKASI`, `wajibIzin`).
 */
export type Lingkup = 'bebas' | 'lokasi' | 'gudang' | 'layanan';

export interface Rute {
  aksi: Aksi;
  /** Diisi dari `lingkupRute` (tabel di bawah); tidak ditulis per rute. */
  lingkup: Lingkup;
  metode: 'GET' | 'POST';
  /** Relatif terhadap `/api/v1`; segmen `:nama` = parameter. */
  pola: string;
  /** Badan diteruskan mentah (tidak diurai JSON). */
  mentah?: boolean;
  tangani(c: KonteksRute): Promise<Balasan>;
}

// ======================= validasi bentuk =======================
const POLA_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const adalahUuid = (v: unknown): v is string => typeof v === 'string' && POLA_UUID.test(v);

const rusak = (pesan: string): never => galat('BENTUK_RUSAK', pesan);

function uuid(v: unknown, nama: string): string {
  return adalahUuid(v) ? v : rusak(`${nama} harus uuid`);
}
function teks(v: unknown, nama: string): string {
  return typeof v === 'string' && v.trim() !== '' ? v : rusak(`${nama} wajib teks`);
}
function teksOpsional(v: unknown, nama: string): string | undefined {
  if (v === undefined || v === null) return undefined;
  return typeof v === 'string' ? v : rusak(`${nama} harus teks`);
}
function larikObjek(v: unknown, nama: string): Array<Record<string, unknown>> {
  if (!Array.isArray(v) || !v.every((x) => x !== null && typeof x === 'object' && !Array.isArray(x))) rusak(`${nama} harus larik objek`);
  return v as Array<Record<string, unknown>>;
}

interface Cek {
  uuid?: readonly string[];
  teks?: readonly string[];
  larik?: readonly string[];
}

/** Badan tanpa `oleh`/`override` dari klien. Dipakai juga untuk hash idempotensi. */
export function badanBersih(b: Record<string, unknown>): Record<string, unknown> {
  const { oleh: _o, override: _ov, ...sisa } = b;
  return sisa;
}

/** Badan tervalidasi + `oleh` dari sesi. */
function isi<T>(c: KonteksRute, cek: Cek = {}): T {
  const b = c.badan;
  for (const n of cek.uuid ?? []) uuid(b[n], n);
  for (const n of cek.teks ?? []) teks(b[n], n);
  for (const n of cek.larik ?? []) larikObjek(b[n], n);
  return { ...badanBersih(b), oleh: c.pengguna.pengguna_id } as T;
}

const oleh = (c: KonteksRute) => c.pengguna.pengguna_id;
const idUuid = (c: KonteksRute) => uuid(c.param.id, 'id');
const alasan = (c: KonteksRute) => teksOpsional(c.badan.alasan, 'alasan');
const kueri = (c: KonteksRute, nama: string): string | null => c.kueri.get(nama) || null;

function batas(c: KonteksRute): number {
  const v = c.kueri.get('batas');
  if (v === null) return 200;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 1000 ? n : rusak('batas 1..1000');
}

/** Daftar baris: JSON `{ baris }` atau unduhan CSV (`?format=csv`). */
function daftar(c: KonteksRute, nama: string, baris: Array<Record<string, unknown>>): Balasan {
  return c.kueri.get('format') === 'csv' ? { csv: { nama, baris } } : { badan: { baris } };
}

const dibuat = (badan: unknown): Balasan => ({ status: 201, badan });
const ok = (badan: unknown): Balasan => ({ badan });

/**
 * Filter lokasi GET: router mengisi `?lokasi_id` dengan lokasi pengguna berlokasi (pengguna tanpa
 * lokasi boleh memfilter sendiri). Null = semua lokasi.
 */
const lokasiFilter = (c: KonteksRute): string | null => kueri(c, 'lokasi_id');

/** Daftar dokumen yang hanya ada di gudang GB-01 (distribusi, penerimaan): lokasi lain → kosong. */
function hanyaGudang(c: KonteksRute, nama: string): Balasan | null {
  const l = lokasiFilter(c);
  return l && l !== LOKASI_GUDANG ? daftar(c, nama, []) : null;
}

/** Satu draf (opname/saldo awal) atau 404. */
async function satuDraf(c: KonteksRute, jenis: 'opname' | 'saldo_awal'): Promise<Balasan> {
  const r = await bacaDraf(c.k.db, jenis, idUuid(c), null, lokasiFilter(c));
  return r[0] ? ok(r[0]) : galat('TIDAK_ADA', `${jenis} ${c.param.id}`);
}

const belumAda = (apa: string): Balasan => ({ status: 501, badan: { galat: { kode: 'BELUM_ADA', pesan: `${apa} belum tersedia` } } });

// ======================= rute =======================
const transisiPo = (t: 'setujui' | 'tolak' | 'kirim' | 'tutup' | 'batal'): Omit<Rute, 'lingkup'> => ({
  aksi: `po.${t}`, metode: 'POST', pola: `/po/:id/${t}`,
  tangani: async (c) => ok(await ubahStatusPo(c.k, t, { uuid: idUuid(c), oleh: oleh(c), alasan: alasan(c) ?? null })),
});

const balik5b = (jenis: 'keluar_manual' | 'waste' | 'penyesuaian' | 'breakdown' | 'saldo_awal', pola: string): Omit<Rute, 'lingkup'> => ({
  aksi: `${jenis}.balik`, metode: 'POST', pola: `${pola}/:id/balik`,
  tangani: async (c) => ok(await balikStok(c.k, jenis, { uuid: idUuid(c), oleh: oleh(c), alasan: alasan(c) })),
});

const persetujuan = (jenis: 'waste' | 'penyesuaian', keputusan: 'setujui' | 'tolak'): Omit<Rute, 'lingkup'> => ({
  aksi: `${jenis}.${keputusan}`, metode: 'POST', pola: `/${jenis}/:id/${keputusan}`,
  tangani: async (c) => ok(await putuskanPersetujuan(c.k, jenis, keputusan, { uuid: idUuid(c), oleh: oleh(c), alasan: alasan(c) ?? null })),
});

const laporan = (jenis: JenisLaporan, pola: string): Omit<Rute, 'lingkup'> => ({
  aksi: `laporan.${jenis}`, metode: 'GET', pola,
  async tangani(c) {
    // per=jenis (mutasi per jenis) tidak berfilter lokasi: hanya pengguna tanpa lokasi atau GB-01
    const lok = c.pengguna.lokasi_id;
    if (jenis === 'stok' && c.kueri.get('per') === 'jenis' && lok && lok !== LOKASI_GUDANG) galat('IZIN', `mutasi per jenis hanya untuk lokasi ${LOKASI_GUDANG}`);
    if (!c.titik.laporan) return belumAda(`laporan ${jenis}`);
    const h = await c.titik.laporan.buat(c.k, jenis, kueriTunggal(c.kueri), c.pengguna);
    const kolom = Array.isArray(h.kolom) ? h.kolom.filter((x): x is string => typeof x === 'string') : undefined;
    return c.kueri.get('format') === 'csv' ? { csv: { nama: `laporan-${jenis}`, baris: h.baris, kolom } } : ok(h);
  },
});

/** Kueri tanpa nilai ganda (router sudah menolak `lokasi_id` ganda); nilai pertama per kunci. */
function kueriTunggal(q: URLSearchParams): Record<string, string> {
  return Object.fromEntries([...new Set(q.keys())].map((k) => [k, q.get(k)!]));
}

const RUTE_DASAR: ReadonlyArray<Omit<Rute, 'lingkup'>> = [
  // ---- data induk ----
  {
    aksi: 'induk.lihat', metode: 'GET', pola: '/induk/:tabel',
    tangani: async (c) => daftar(c, `induk-${c.param.tabel}`, await bacaInduk(c.k.db, c.param.tabel!, c.kueri.get('riwayat') === '1')),
  },
  {
    aksi: 'induk.ubah', metode: 'POST', pola: '/induk/:tabel',
    async tangani(c) {
      if (c.param.tabel === 'bahan') return dibuat(await simpanBahan(c.k, isi<MasukanBahan>(c, { uuid: ['uuid'], teks: ['bahan_id', 'nama', 'satuan_dasar'], larik: ['konversi'] })));
      if (c.param.tabel === 'vendor') return dibuat(await simpanVendor(c.k, isi<MasukanVendor>(c, { uuid: ['uuid'], teks: ['vendor_id', 'nama', 'kirim_ke'] })));
      return galat('TIDAK_ADA', `tabel induk ${c.param.tabel} tidak bisa diubah lewat web`);
    },
  },
  { aksi: 'harga.lihat', metode: 'GET', pola: '/harga-standar', tangani: async (c) => daftar(c, 'harga-standar', await bacaHarga(c.k.db, kueri(c, 'bahan_id'))) },
  {
    aksi: 'harga.ubah', metode: 'POST', pola: '/harga-standar',
    tangani: async (c) => dibuat(await simpanHargaStandar(c.k, isi(c, { uuid: ['uuid'], teks: ['bahan_id', 'berlaku_sejak', 'harga_rp'] }))),
  },
  {
    aksi: 'induk.impor', metode: 'POST', pola: '/impor/:templat', mentah: true,
    async tangani(c) {
      if (!c.titik.impor) return belumAda('impor data induk');
      const h = await c.titik.impor.impor(c.k, { templat: c.param.templat!, oleh: oleh(c), isi: c.mentah, jenis_konten: c.jenisKonten, kueri: kueriTunggal(c.kueri) });
      // Berkas tidak sah atau impor ditahan → 422 dengan laporan pemeriksaan di badan.
      const tolak = !!h && typeof h === 'object' && ((h as Record<string, unknown>).berkas_sah === false || ((h as Record<string, unknown>).ditahan ?? null) !== null);
      return { status: tolak ? 422 : 200, badan: h };
    },
  },
  {
    aksi: 'induk.impor', metode: 'GET', pola: '/impor/:templat',
    async tangani(c) {
      if (!c.titik.impor?.templatKosong) return belumAda('templat impor');
      return { unduhCsv: { nama: `templat-${c.param.templat}`, isi: c.titik.impor.templatKosong(c.param.templat!) } };
    },
  },
  { aksi: 'usulan.lihat', metode: 'GET', pola: '/usulan', tangani: async (c) => daftar(c, 'usulan', await bacaUsulan(c.k.db, kueri(c, 'status'), batas(c))) },
  {
    aksi: 'usulan.setujui', metode: 'POST', pola: '/usulan/:id/setujui',
    tangani: async (c) => ok(await putuskanUsulan(c.k, 'setujui', { uuid: idUuid(c), oleh: oleh(c), alasan: alasan(c) ?? null })),
  },
  {
    aksi: 'usulan.tolak', metode: 'POST', pola: '/usulan/:id/tolak',
    tangani: async (c) => ok(await putuskanUsulan(c.k, 'tolak', { uuid: idUuid(c), oleh: oleh(c), alasan: alasan(c) ?? null })),
  },

  // ---- PO dan penerimaan ----
  { aksi: 'po.lihat', metode: 'GET', pola: '/po', tangani: async (c) => daftar(c, 'po', await bacaPo(c.k.db, kueri(c, 'status'), batas(c), lokasiFilter(c))) },
  {
    // R13 (saran PO): par/ideal vs saldo tersedia + PO terbuka
    aksi: 'po.lihat', metode: 'GET', pola: '/po/saran',
    async tangani(c) {
      const t = await laporanSaranPo(c.k.db, { saat: c.k.jam() });
      return c.kueri.get('format') === 'csv' ? { csv: { nama: 'saran-po', baris: t.baris, kolom: t.kolom } } : ok(t);
    },
  },
  {
    // faktur ganda: ?vendor_id=&nomor_faktur=
    aksi: 'po.lihat', metode: 'GET', pola: '/penerimaan',
    tangani: async (c) => hanyaGudang(c, 'penerimaan') ?? daftar(c, 'penerimaan', await bacaPenerimaan(c.k.db, { vendor_id: kueri(c, 'vendor_id'), nomor_faktur: kueri(c, 'nomor_faktur') }, batas(c))),
  },
  { aksi: 'po.buat', metode: 'POST', pola: '/po', tangani: async (c) => dibuat(await buatPo(c.k, isi<MasukanPo>(c, { uuid: ['uuid'], teks: ['vendor_id'], larik: ['item'] }))) },
  transisiPo('setujui'), transisiPo('tolak'), transisiPo('kirim'), transisiPo('tutup'), transisiPo('batal'),
  {
    aksi: 'penerimaan.simpan', metode: 'POST', pola: '/penerimaan',
    tangani: async (c) => dibuat(await simpanPenerimaan(c.k, isi<MasukanPenerimaan>(c, { uuid: ['uuid'], teks: ['vendor_id', 'nomor_faktur', 'tanggal_faktur'], larik: ['item'] }))),
  },
  {
    aksi: 'penerimaan.balik', metode: 'POST', pola: '/penerimaan/:id/balik',
    tangani: async (c) => ok(await balikPenerimaan(c.k, { uuid: idUuid(c), oleh: oleh(c), alasan: alasan(c) })),
  },
  {
    aksi: 'penerimaan.koreksi', metode: 'POST', pola: '/penerimaan/:id/koreksi',
    async tangani(c) {
      const asal = idUuid(c);
      const baru = isi<MasukanPenerimaan>(c, { uuid: ['uuid'], teks: ['vendor_id', 'nomor_faktur', 'tanggal_faktur'], larik: ['item'] });
      return dibuat(await koreksiPenerimaan(c.k, { asal, oleh: oleh(c), baru }));
    },
  },
  {
    aksi: 'berkas.unggah', metode: 'POST', pola: '/berkas',
    async tangani(c) {
      const berkas_id = uuid(c.badan.berkas_id, 'berkas_id');
      const b64 = teks(c.badan.isi_base64, 'isi_base64');
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) rusak('isi_base64 bukan base64');
      return dibuat(await unggahBerkas(c.k, { oleh: oleh(c), berkas_id, isi: Buffer.from(b64, 'base64') }));
    },
  },

  // ---- permintaan, keputusan, kiriman ----
  {
    aksi: 'permintaan.lihat', metode: 'GET', pola: '/permintaan',
    tangani: async (c) => hanyaGudang(c, 'permintaan') ?? daftar(c, 'permintaan', await bacaPermintaan(c.k.db, hariIni(c.k), kueri(c, 'status'), batas(c))),
  },
  {
    aksi: 'permintaan.lihat', metode: 'GET', pola: '/kiriman',
    async tangani(c) {
      const pm = kueri(c, 'permintaan_uuid');
      if (pm !== null) uuid(pm, 'permintaan_uuid');
      return hanyaGudang(c, 'kiriman') ?? daftar(c, 'kiriman', await bacaKiriman(c.k, { status: kueri(c, 'status'), tanggal: kueri(c, 'tanggal'), permintaan_uuid: pm }, batas(c)));
    },
  },
  { aksi: 'permintaan.lihat', metode: 'GET', pola: '/retur', tangani: async (c) => hanyaGudang(c, 'retur') ?? daftar(c, 'retur', await bacaRetur(c.k.db, kueri(c, 'status'), batas(c))) },
  {
    aksi: 'permintaan.putus', metode: 'POST', pola: '/keputusan',
    tangani: async (c) => dibuat(await putusPermintaan(c.k, isi<MasukanKeputusan>(c, { uuid: ['uuid', 'permintaan_uuid'], larik: ['item'] }))),
  },
  {
    aksi: 'keputusan.koreksi', metode: 'POST', pola: '/keputusan/:id/koreksi',
    async tangani(c) {
      const m = isi<MasukanKeputusan & { alasan: string }>(c, { uuid: ['uuid', 'permintaan_uuid'], teks: ['alasan'], larik: ['item'] });
      return dibuat(await koreksiKeputusan(c.k, { ...m, keputusan_uuid: idUuid(c) }));
    },
  },
  {
    aksi: 'kiriman.siapkan', metode: 'POST', pola: '/kiriman/draf',
    tangani: async (c) => ok(await siapkanKiriman(c.k, isi<MasukanSiapkan>(c, { uuid: ['uuid', 'keputusan_uuid'], larik: ['item'] }))),
  },
  {
    aksi: 'kiriman.kirim', metode: 'POST', pola: '/kiriman',
    tangani: async (c) => dibuat(await kirim(c.k, isi<MasukanKiriman>(c, { uuid: ['uuid', 'keputusan_uuid'], larik: ['item'] }))),
  },
  {
    aksi: 'kiriman.balik', metode: 'POST', pola: '/kiriman/:id/balik',
    tangani: async (c) => ok(await balikKiriman(c.k, { uuid: idUuid(c), oleh: oleh(c), alasan: alasan(c) })),
  },
  {
    aksi: 'terima_retur.simpan', metode: 'POST', pola: '/terima-retur',
    tangani: async (c) => dibuat(await terimaRetur(c.k, isi<MasukanTerimaRetur>(c, { uuid: ['uuid', 'retur_uuid'], larik: ['item'] }))),
  },
  {
    aksi: 'terima_retur.balik', metode: 'POST', pola: '/terima-retur/:id/balik',
    tangani: async (c) => ok(await balikTerimaRetur(c.k, { uuid: idUuid(c), oleh: oleh(c) })),
  },
  {
    aksi: 'verifikasi.simpan', metode: 'POST', pola: '/verifikasi-selisih',
    tangani: async (c) => dibuat(await verifikasiSelisih(c.k, isi<MasukanVerifikasi>(c, { uuid: ['uuid', 'kiriman_uuid'], larik: ['item'] }))),
  },
  {
    aksi: 'verifikasi.balik', metode: 'POST', pola: '/verifikasi-selisih/:id/balik',
    tangani: async (c) => ok(await balikVerifikasi(c.k, { uuid: idUuid(c), oleh: oleh(c) })),
  },
  {
    aksi: 'keluar_manual.simpan', metode: 'POST', pola: '/keluar-manual',
    tangani: async (c) => dibuat(await simpanKeluarManual(c.k, isi(c, { uuid: ['uuid'], teks: ['outlet_id'], larik: ['item'] }))),
  },
  balik5b('keluar_manual', '/keluar-manual'),
  { aksi: 'dokumen_hilang.ketik', metode: 'GET', pola: '/pemulihan/ketik-ulang', tangani: async (c) => ok(await bacaDokumenHilang(c.k)) },
  {
    aksi: 'dokumen_hilang.ketik', metode: 'POST', pola: '/pemulihan/ketik-ulang',
    async tangani(c) {
      const b = c.badan;
      const jenis = b.jenis;
      if (!(JENIS_KETIK_ULANG as readonly unknown[]).includes(jenis)) rusak(`jenis: ${JENIS_KETIK_ULANG.join(', ')}`);
      if (typeof b.nomor !== 'number' || !Number.isSafeInteger(b.nomor) || b.nomor <= 0) rusak('nomor bilangan bulat positif');
      if (b.epoch_pengirim !== undefined && (typeof b.epoch_pengirim !== 'number' || !Number.isSafeInteger(b.epoch_pengirim))) rusak('epoch_pengirim bilangan bulat');
      if (!b.isi || typeof b.isi !== 'object' || Array.isArray(b.isi)) rusak('isi harus objek dokumen');
      const isiDok = badanBersih(b.isi as Record<string, unknown>);
      const rujukan = jenis === 'kiriman' ? 'keputusan_uuid' : jenis === 'keputusan_permintaan' ? 'permintaan_uuid' : 'retur_uuid';
      uuid(isiDok.uuid, 'isi.uuid');
      uuid(isiDok[rujukan], `isi.${rujukan}`);
      larikObjek(isiDok.item, 'isi.item');
      return dibuat(await ketikUlangDokumen(c.k, {
        jenis, nomor: b.nomor, ...(b.epoch_pengirim === undefined ? {} : { epoch_pengirim: b.epoch_pengirim as number }), oleh: oleh(c), isi: isiDok,
      } as MasukanKetikUlang));
    },
  },

  // ---- stok ----
  {
    aksi: 'stok.lihat', metode: 'GET', pola: '/stok/:tampilan',
    async tangani(c) {
      const lot = kueri(c, 'lot_id');
      if (lot !== null) uuid(lot, 'lot_id');
      const sampai = kueri(c, 'kedaluwarsa_sampai');
      if (sampai !== null && !/^\d{4}-\d{2}-\d{2}$/.test(sampai)) rusak('kedaluwarsa_sampai YYYY-MM-DD');
      const q = { lokasi_id: kueri(c, 'lokasi_id'), bahan_id: kueri(c, 'bahan_id'), lot_id: lot, kedaluwarsa_sampai: sampai, saat: c.k.jam() };
      return daftar(c, `stok-${c.param.tampilan}`, await bacaStok(c.k.db, c.param.tampilan!, q));
    },
  },
  {
    aksi: 'breakdown.simpan', metode: 'POST', pola: '/breakdown',
    tangani: async (c) => dibuat(await simpanBreakdown(c.k, isi(c, { uuid: ['uuid'], teks: ['bahan_asal_id', 'jumlah_asal'], larik: ['hasil'] }))),
  },
  balik5b('breakdown', '/breakdown'),
  { aksi: 'stok.lihat', metode: 'GET', pola: '/persetujuan', tangani: async (c) => daftar(c, 'persetujuan', await bacaPersetujuan(c.k.db, lokasiFilter(c))) },
  { aksi: 'stok.lihat', metode: 'GET', pola: '/opname', tangani: async (c) => daftar(c, 'opname', await bacaDraf(c.k.db, 'opname', null, kueri(c, 'status'), lokasiFilter(c))) },
  { aksi: 'stok.lihat', metode: 'GET', pola: '/opname/:id', tangani: (c) => satuDraf(c, 'opname') },
  { aksi: 'stok.lihat', metode: 'GET', pola: '/saldo-awal', tangani: async (c) => daftar(c, 'saldo-awal', await bacaDraf(c.k.db, 'saldo_awal', null, kueri(c, 'status'), lokasiFilter(c))) },
  { aksi: 'stok.lihat', metode: 'GET', pola: '/saldo-awal/:id', tangani: (c) => satuDraf(c, 'saldo_awal') },
  {
    aksi: 'opname.buka', metode: 'POST', pola: '/opname',
    async tangani(c) {
      return dibuat(await bukaOpname(c.k, { draf_id: uuid(c.badan.draf_id, 'draf_id'), oleh: oleh(c), lokasi_id: teksOpsional(c.badan.lokasi_id, 'lokasi_id'), alasan: alasan(c) ?? null }));
    },
  },
  {
    aksi: 'opname.hitung', metode: 'POST', pola: '/opname/:id/hitung',
    tangani: async (c) => ok(await hitungOpname(c.k, { draf_id: idUuid(c), oleh: oleh(c), item: larikObjek(c.badan.item, 'item') as never })),
  },
  {
    aksi: 'opname.setujui', metode: 'POST', pola: '/opname/:id/setujui',
    tangani: async (c) => ok(await setujuiOpname(c.k, { draf_id: idUuid(c), oleh: oleh(c), alasan: alasan(c) ?? null })),
  },
  {
    aksi: 'opname.tolak', metode: 'POST', pola: '/opname/:id/tolak',
    tangani: async (c) => ok(await tolakOpname(c.k, { draf_id: idUuid(c), oleh: oleh(c), alasan: alasan(c) ?? '' })),
  },
  {
    aksi: 'waste.catat', metode: 'POST', pola: '/waste',
    tangani: async (c) => dibuat(await catatWaste(c.k, isi<MasukanWaste>(c, { uuid: ['uuid'], larik: ['item'] }))),
  },
  persetujuan('waste', 'setujui'), persetujuan('waste', 'tolak'), balik5b('waste', '/waste'),
  {
    aksi: 'penyesuaian.catat', metode: 'POST', pola: '/penyesuaian',
    tangani: async (c) => dibuat(await catatPenyesuaian(c.k, isi(c, { uuid: ['uuid'], larik: ['item'] }))),
  },
  persetujuan('penyesuaian', 'setujui'), persetujuan('penyesuaian', 'tolak'), balik5b('penyesuaian', '/penyesuaian'),
  {
    aksi: 'saldo_awal.buat', metode: 'POST', pola: '/saldo-awal',
    async tangani(c) {
      return dibuat(await ajukanSaldoAwal(c.k, {
        draf_id: uuid(c.badan.draf_id, 'draf_id'), oleh: oleh(c), lokasi_id: teksOpsional(c.badan.lokasi_id, 'lokasi_id'), item: larikObjek(c.badan.item, 'item') as never,
      }));
    },
  },
  {
    aksi: 'saldo_awal.setujui', metode: 'POST', pola: '/saldo-awal/:id/setujui',
    tangani: async (c) => ok(await setujuiSaldoAwal(c.k, { draf_id: idUuid(c), oleh: oleh(c) })),
  },
  balik5b('saldo_awal', '/saldo-awal'),
  {
    aksi: 'override.kunci', metode: 'POST', pola: '/override-kunci',
    async tangani(c) {
      const jenis = c.badan.jenis;
      if (jenis !== 'penerimaan' && jenis !== 'waste') rusak('jenis: penerimaan atau waste');
      const asal = c.badan.isi;
      if (!asal || typeof asal !== 'object' || Array.isArray(asal)) rusak('isi harus objek dokumen yang ditolak');
      const bersih = badanBersih(asal as Record<string, unknown>);
      uuid(bersih.uuid, 'isi.uuid');
      return dibuat(await overrideKunci(c.k, { oleh: oleh(c), jenis: jenis as 'penerimaan' | 'waste', isi: bersih, alasan: alasan(c) ?? '' }));
    },
  },

  // ---- laporan, kesehatan, operasi ----
  laporan('stok', '/laporan/stok'),
  laporan('nilai', '/laporan/nilai'),
  laporan('waste_pengguna', '/laporan/waste-per-pengguna'),
  laporan('pengguna_aktif', '/laporan/pengguna-aktif'),
  // Kesehatan = operasi jalur dokumen gudang GB-01: lingkup 'gudang' (router menolak lokasi lain)
  { aksi: 'kesehatan.lihat', metode: 'GET', pola: '/kesehatan/:tampilan', tangani: async (c) => ok(await bacaKesehatan(c.k, c.param.tampilan!)) },
  {
    aksi: 'antrean.coba_lagi', metode: 'POST', pola: '/kotak-keluar/:id/coba-lagi',
    async tangani(c) {
      if (!/^\d{1,18}$/.test(c.param.id!)) rusak('id kotak_keluar bilangan bulat');
      return ok(await cobaLagiKotakKeluar(c.k, { oleh: oleh(c), id: Number(c.param.id) }));
    },
  },

  // ---- pengguna, peran, batas, audit ----
  { aksi: 'pengguna.kelola', metode: 'GET', pola: '/pengguna', tangani: async (c) => daftar(c, 'pengguna', await bacaPengguna(c.k.db)) },
  {
    aksi: 'pengguna.kelola', metode: 'POST', pola: '/pengguna',
    async tangani(c) {
      const b = c.badan;
      const id = teks(b.pengguna_id, 'pengguna_id');
      if (!POLA_PENGGUNA_ID.test(id)) rusak('pengguna_id: huruf kecil, angka, _ atau -');
      const sandi = teks(b.sandi, 'sandi');
      if (sandi.length < 8) rusak('sandi minimal 8 karakter');
      const peran = b.peran === undefined ? [] : b.peran;
      if (!Array.isArray(peran) || !peran.every((p) => (PERAN_WEB as readonly unknown[]).includes(p))) rusak(`peran ⊆ ${PERAN_WEB.join(', ')}`);
      return dibuat(await buatPengguna(c.k, {
        oleh: oleh(c), pengguna_id: id, nama: teks(b.nama, 'nama'), hash_sandi: await hashSandi(sandi),
        lokasi_id: teksOpsional(b.lokasi_id, 'lokasi_id') ?? null, peran: peran as string[],
      }));
    },
  },
  {
    aksi: 'pengguna.kelola', metode: 'POST', pola: '/pengguna/:id',
    async tangani(c) {
      const b = c.badan;
      if (b.aktif !== undefined && typeof b.aktif !== 'boolean') rusak('aktif boolean');
      const sandi = teksOpsional(b.sandi, 'sandi');
      if (sandi !== undefined && sandi.length < 8) rusak('sandi minimal 8 karakter');
      const cabut = sandi !== undefined || b.aktif === false;
      const h = await ubahPengguna(c.k, {
        oleh: oleh(c), pengguna_id: c.param.id!, nama: b.nama === undefined ? undefined : teks(b.nama, 'nama'), aktif: b.aktif as boolean | undefined,
        lokasi_id: b.lokasi_id === undefined ? undefined : (teksOpsional(b.lokasi_id, 'lokasi_id') ?? null),
        hash_sandi: sandi === undefined ? undefined : await hashSandi(sandi),
      }, cabut ? (tx) => c.sesi.cabutSemuaKecuali(c.param.id!, null, tx) : undefined);
      // reset sandi atau nonaktif → semua sesi pengguna itu dicabut DI tx yang sama (tidak ada 500 setelah sandi berubah)
      return ok(h);
    },
  },
  {
    aksi: 'peran.ubah', metode: 'POST', pola: '/pengguna/:id/peran',
    async tangani(c) {
      const b = c.badan;
      if (!(PERAN_WEB as readonly unknown[]).includes(b.peran)) rusak(`peran: ${PERAN_WEB.join(', ')}`);
      const aksi = b.aksi === 'beri' || b.aksi === 'cabut' ? b.aksi : rusak('aksi: beri atau cabut');
      return ok(await ubahPeran(c.k, { oleh: oleh(c), pengguna_id: c.param.id!, peran: b.peran as string, aksi, alasan: alasan(c) ?? null }));
    },
  },
  {
    aksi: 'batas.ubah', metode: 'POST', pola: '/batas',
    async tangani(c) {
      const b = c.badan;
      if (!(KODE_BATAS as readonly unknown[]).includes(b.kode)) rusak(`kode: ${KODE_BATAS.join(', ')}`);
      const nilai = typeof b.nilai === 'number' && Number.isSafeInteger(b.nilai) ? String(b.nilai) : b.nilai;
      if (typeof nilai !== 'string' || !/^\d{1,18}$/.test(nilai)) rusak('nilai bilangan bulat ≥ 0');
      if (b.aktif !== undefined && typeof b.aktif !== 'boolean') rusak('aktif boolean');
      return dibuat(await ubahBatas(c.k, { oleh: oleh(c), kode: b.kode as string, nilai: nilai as string, aktif: b.aktif !== false }));
    },
  },
  {
    aksi: 'audit.lihat', metode: 'GET', pola: '/audit',
    tangani: async (c) => daftar(c, 'audit', await bacaAudit(c.k.db, { pengguna_id: kueri(c, 'pengguna_id'), aksi: kueri(c, 'aksi'), objek: kueri(c, 'objek') }, batas(c))),
  },
];

/** Aksi tulis tanpa data stok/dokumen per lokasi gudang. */
const TULIS_BEBAS: ReadonlySet<Aksi> = new Set<Aksi>([
  'induk.ubah', 'harga.ubah', 'induk.impor', 'usulan.setujui', 'usulan.tolak', 'berkas.unggah', 'pengguna.kelola', 'peran.ubah', 'batas.ubah',
]);

/** Lingkup setiap rute GET (pola → lingkup); rute GET baru tanpa entri = galat saat modul dimuat. */
const LINGKUP_BACA: Readonly<Record<string, Lingkup>> = {
  '/induk/:tabel': 'bebas', '/harga-standar': 'bebas', '/impor/:templat': 'bebas', '/usulan': 'bebas', '/pengguna': 'bebas', '/audit': 'bebas',
  '/laporan/pengguna-aktif': 'bebas',
  '/po': 'lokasi', '/penerimaan': 'lokasi', '/permintaan': 'lokasi', '/kiriman': 'lokasi', '/retur': 'lokasi', '/stok/:tampilan': 'lokasi',
  '/persetujuan': 'lokasi', '/opname': 'lokasi', '/opname/:id': 'lokasi', '/saldo-awal': 'lokasi', '/saldo-awal/:id': 'lokasi',
  '/laporan/stok': 'lokasi', '/laporan/nilai': 'lokasi',
  '/po/saran': 'gudang', '/pemulihan/ketik-ulang': 'gudang', '/laporan/waste-per-pengguna': 'gudang', '/kesehatan/:tampilan': 'gudang',
};

function lingkupRute(r: Omit<Rute, 'lingkup'>): Lingkup {
  if (r.metode === 'POST') return TULIS_BEBAS.has(r.aksi) ? 'bebas' : 'layanan';
  const l = LINGKUP_BACA[r.pola];
  if (!l) throw new Error(`rute GET ${r.pola} tanpa lingkup lokasi (LINGKUP_BACA)`);
  return l;
}

export const RUTE: readonly Rute[] = RUTE_DASAR.map((r) => ({ ...r, lingkup: lingkupRute(r) }));
