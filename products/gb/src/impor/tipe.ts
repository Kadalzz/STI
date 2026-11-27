/** Tipe bersama pengimpor data induk (lihat `index.ts` untuk kontrak pemanggil). */
import type { Konteks } from '../layanan/dasar.ts';


export const NAMA_TEMPLAT = ['bahan', 'vendor', 'harga_standar', 'par_gudang', 'porsi_breakdown', 'satuan', 'lokasi_gudang', 'zona', 'batas_persetujuan'] as const;
export type NamaTemplat = (typeof NAMA_TEMPLAT)[number];

/** Satu masalah pada berkas. `baris` = nomor baris di berkas (1 = header; 0 = berkas kosong); `kolom` null = seluruh baris. */
export interface Masalah {
  baris: number;
  kolom: string | null;
  alasan: string;
}

export type StatusPeriksa = 'baru' | 'berubah' | 'sama' | 'ditolak';

export interface BarisLaporan {
  baris: number;
  /** Kunci alami baris (mis. SKU; `sku|berlaku_sejak`; `sku_asal|sku_hasil`). */
  kunci: string;
  status: StatusPeriksa;
  masalah: Masalah[];
}

export interface LaporanPeriksa {
  templat: NamaTemplat;
  /** sha256 hex teks CSV mentah; pengait untuk mencatat berkas mana yang diperiksa. */
  hash_berkas: string;
  /** Jumlah baris data per status (header tidak dihitung). */
  jumlah: { total: number; baru: number; berubah: number; sama: number; ditolak: number };
  baris: BarisLaporan[];
  /** Semua masalah (berkas + baris) urut nomor baris. */
  masalah: Masalah[];
  /** false bila header/format rusak atau tidak ada baris data: tidak ada yang bisa diterapkan. */
  berkas_sah: boolean;
  /** `berkas_sah` dan tidak ada baris ditolak: `terapkan` jalan tanpa `lewati_salah`. */
  dapat_diterapkan: boolean;
}

export interface OpsiTerapkan {
  /** Pengguna pelaku (audit dan `dibuat_oleh`); wajib berizin `induk.impor` (AP/OW). */
  oleh: string;
  /** Terapkan baris sah meski ada baris ditolak (baris ditolak dilewati). Bawaan false. */
  lewati_salah?: boolean;
  /**
   * true (bawaan): semua baris yang akan ditulis berhasil bersama atau tidak ada yang tersimpan
   * (satu transaksi luar, tiap baris SAVEPOINT). false: satu transaksi per baris; hasil per baris.
   */
  semua_atau_tidak?: boolean;
}

export type StatusHasil = 'baru' | 'berubah' | 'sama' | 'ditolak' | 'gagal' | 'dibatalkan';

export interface HasilBaris {
  baris: number;
  kunci: string;
  hasil: StatusHasil;
  /** Dokumen (bahan/vendor/harga_standar) atau pengenal turunan deterministik (par/porsi). */
  uuid?: string;
  versi?: number;
  /** Kode galat layanan atau SQLSTATE bila `gagal`. */
  kode?: string;
  pesan?: string;
}

export interface HasilTerapkan {
  templat: NamaTemplat;
  mode: 'semua_atau_tidak' | 'per_baris';
  /**
   * true bila semua baris yang direncanakan tertulis (tanpa `gagal`/`dibatalkan`).
   * false bila berkas rusak, ada baris ditolak tanpa `lewati_salah`, atau ada baris gagal.
   */
  diterapkan: boolean;
  /** Sebab `diterapkan` false sebelum ada yang ditulis; null bila jalan. */
  ditahan: 'berkas_rusak' | 'ada_baris_ditolak' | null;
  jumlah: { baru: number; berubah: number; sama: number; ditolak: number; gagal: number; dibatalkan: number };
  baris: HasilBaris[];
  laporan: LaporanPeriksa;
}

export interface ImporInduk {
  /** Tahap 1: periksa tanpa menulis apa pun. Templat tak dikenal → `GalatLayanan` `TIDAK_ADA`. */
  periksa(k: Konteks, templat: string, csv: string): Promise<LaporanPeriksa>;
  /** Tahap 2: periksa ulang lalu tulis lewat fungsi layanan. `oleh` tidak berizin → `GalatLayanan` `IZIN`/`SESI`. */
  terapkan(k: Konteks, templat: string, csv: string, opsi: OpsiTerapkan): Promise<HasilTerapkan>;
  /** CSV templat kosong: header + satu baris contoh (CRLF, tanpa BOM). Templat tak dikenal → `TIDAK_ADA`. */
  templatKosong(templat: string): string;
}
