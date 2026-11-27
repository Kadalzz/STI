/**
 * Nama jenis dokumen dan jenis mutasi stok sisi GB (KONTRAK 1.1 dan 1.3).
 * Hanya-tambah: nama tidak pernah diganti atau dihapus.
 */

/** KONTRAK 1.1: dokumen antar-produk POS↔GB lewat HTTP intake. */
export const JENIS_ANTAR_PRODUK = [
  'bahan',
  'vendor',
  'harga_standar',
  'outlet',
  'usulan_data',
  'permintaan',
  'keputusan_permintaan',
  'kiriman',
  'terima_kiriman',
  'retur',
  'terima_retur',
] as const;

/** KONTRAK 1.3: dokumen internal GB yang disimpan di tabel `dokumen`. */
export const JENIS_INTERNAL_GB = [
  'po',
  'penerimaan',
  'breakdown',
  'waste',
  'penyesuaian',
  'opname',
  'saldo_awal',
  'verifikasi_selisih',
  'keluar_manual',
] as const;

/**
 * KONTRAK 1.3 yang bukan baris `dokumen`: `ringkasan_harian` = tabel operasi
 * berversi (GB-RINCI 2.6); `tanda_batas` = berkas bucket, tidak diterbitkan.
 */
export const JENIS_GB_BUKAN_TABEL_DOKUMEN = ['ringkasan_harian', 'tanda_batas'] as const;

/** Semua jenis yang boleh ada di `gb.dokumen.jenis`. */
export const JENIS_DOKUMEN_GB = [...JENIS_ANTAR_PRODUK, ...JENIS_INTERNAL_GB] as const;

export type JenisAntarProduk = (typeof JENIS_ANTAR_PRODUK)[number];
export type JenisInternalGb = (typeof JENIS_INTERNAL_GB)[number];
export type JenisDokumenGb = (typeof JENIS_DOKUMEN_GB)[number];

/** Jenis yang diterima intake GB dari POS (GB-RINCI 5.a). */
export const JENIS_INTAKE_GB = ['permintaan', 'terima_kiriman', 'retur', 'usulan_data', 'outlet'] as const;
export type JenisIntakeGb = (typeof JENIS_INTAKE_GB)[number];

/** Jenis yang dikirim GB ke POS lewat `kotak_keluar` (GB-RINCI 5.b). */
export const JENIS_KELUAR_GB = ['bahan', 'vendor', 'harga_standar', 'keputusan_permintaan', 'kiriman', 'terima_retur'] as const;
export type JenisKeluarGb = (typeof JENIS_KELUAR_GB)[number];

/** Jenis mutasi buku mutasi GB (GB-RINCI 2.2). */
export const JENIS_MUTASI_GB = [
  'penerimaan',
  'kirim_keluar',
  'dalam_perjalanan',
  'retur_masuk',
  'breakdown_keluar',
  'breakdown_masuk',
  'waste',
  'penyesuaian',
  'opname_adj',
  'saldo_awal',
] as const;
export type JenisMutasiGb = (typeof JENIS_MUTASI_GB)[number];

/** Daftar `tanda` (GB-RINCI 2.0). */
export const TANDA = [
  'telat',
  'override_kunci',
  'ditandai_nonaktif',
  'tanpa_foto',
  'fefo_diganti',
  'kelebihan',
  'versi_baru',
  'outlet_tak_dikenal',
  'bahan_tak_dikenal',
  'konversi_gagal',
  'rujukan_asing',
  'kiriman_dibalik',
  'nomor_ganda',
  'versi_ganda',
  'setuju_otomatis',
  'selisih_berubah',
  'efek_gagal',
] as const;
export type Tanda = (typeof TANDA)[number];

/** Jenis dokumen → tabel kepala GB (GB-RINCI 2.0; pengecualian `retur` → `retur_dok`). */
export function tabelKepala(jenis: JenisDokumenGb): string {
  return jenis === 'retur' ? 'retur_dok' : jenis;
}
