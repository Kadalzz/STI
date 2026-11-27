/**
 * Bentuk badan dokumen antar-produk (GB-RINCI 5.a, 5.b).
 * Kuantitas dikirim sebagai string desimal (numeric(18,3) satuan dasar atau
 * satuan asal), Rupiah sebagai string integer, waktu RFC 3339 UTC,
 * tanggal `YYYY-MM-DD`. Field tambahan yang tidak dikenal boleh ada (minor
 * lebih baru) dan tidak ikut hash.
 */
import type { JenisIntakeGb, JenisKeluarGb } from './jenis.ts';

export type Uuid = string;
export type Desimal = string;
export type RupiahTeks = string;
export type Waktu = string;
export type Tanggal = string;

/** Amplop yang sama untuk semua jenis. */
export interface Amplop<J extends string, I> {
  uuid: Uuid;
  jenis: J;
  nomor: number;
  pengirim: string;
  epoch_pengirim: number;
  versi_kontrak: string;
  dibuat_pada: Waktu;
  tanggal_bisnis: Tanggal;
  membalik_uuid: Uuid | null;
  isi: I;
}

// ---- intake (POS → GB) ----
export interface IsiPermintaan {
  outlet_id: string;
  item: Array<{ bahan_id: string; bahan_versi: number; jumlah: Desimal; satuan_id: string }>;
}
export interface IsiTerimaKiriman {
  kiriman_uuid: Uuid;
  outlet_id: string;
  diterima_pada: Waktu;
  item: Array<{ bahan_id: string; bahan_versi: number; jumlah_diterima: Desimal; satuan_id: string }>;
}
export interface IsiRetur {
  outlet_id: string;
  alasan: 'berlebih' | 'mendekati_kedaluwarsa' | 'salah_kirim';
  kiriman_uuid: Uuid | null;
  item: Array<{ bahan_id: string; lot_id: Uuid | null; kedaluwarsa: Tanggal | null; jumlah: Desimal; satuan_id: string }>;
}
export interface IsiUsulanData {
  outlet_id: string;
  tipe: 'bahan' | 'vendor';
  usulan: Record<string, unknown>;
  alasan: string;
}
export interface IsiOutlet {
  outlet_id: string;
  versi: number;
  nama: string;
  badan_usaha: string;
  alamat_kirim: string;
  aktif: boolean;
}

// ---- keluar (GB → POS) ----
export interface IsiBahan {
  bahan_id: string;
  sku: string;
  versi: number;
  nama: string;
  golongan: 'baku' | 'kemasan' | 'hasil_breakdown';
  satuan_dasar: string;
  dimensi: 'massa' | 'volume' | 'hitung';
  berkedaluwarsa: boolean;
  zona_default: string | null;
  aktif: boolean;
  usulan_uuid: Uuid | null;
  konversi: Array<{ satuan_id: string; faktor: Desimal }>;
}
export interface IsiVendor {
  vendor_id: string;
  kode: string;
  versi: number;
  nama: string;
  npwp: string | null;
  kirim_ke: 'gudang' | 'outlet';
  termin_default_hari: number;
  aktif: boolean;
  usulan_uuid: Uuid | null;
}
export interface IsiHargaStandar {
  bahan_id: string;
  versi: number;
  berlaku_sejak: Waktu;
  harga_rp: RupiahTeks;
  alasan: string | null;
}
export interface IsiKeputusanPermintaan {
  permintaan_uuid: Uuid;
  item: Array<{
    permintaan_baris: number;
    bahan_id: string;
    diminta: Desimal;
    jumlah_kirim: Desimal;
    hasil: 'penuh' | 'sebagian' | 'tolak';
    alasan: string | null;
  }>;
}
export interface IsiKiriman {
  keputusan_uuid: Uuid;
  permintaan_uuid: Uuid;
  outlet_id: string;
  outlet_versi: number;
  dikirim_pada: Waktu;
  batas_terima_pada: Waktu;
  item: Array<{
    keputusan_baris: number;
    bahan_id: string;
    bahan_versi: number;
    lot_id: Uuid;
    kedaluwarsa: Tanggal | null;
    jumlah_dasar: Desimal;
    harga_standar_versi: number | null;
    nilai_rp: RupiahTeks | null;
  }>;
}
export interface IsiTerimaRetur {
  retur_uuid: Uuid;
  item: Array<{
    retur_baris: number;
    bahan_id: string;
    lot_id: Uuid;
    kedaluwarsa: Tanggal | null;
    jumlah_dikirim: Desimal;
    jumlah_fisik: Desimal;
  }>;
}

export interface PetaIsi {
  permintaan: IsiPermintaan;
  terima_kiriman: IsiTerimaKiriman;
  retur: IsiRetur;
  usulan_data: IsiUsulanData;
  outlet: IsiOutlet;
  bahan: IsiBahan;
  vendor: IsiVendor;
  harga_standar: IsiHargaStandar;
  keputusan_permintaan: IsiKeputusanPermintaan;
  kiriman: IsiKiriman;
  terima_retur: IsiTerimaRetur;
}

export type JenisBadan = JenisIntakeGb | JenisKeluarGb;
export type Badan<J extends JenisBadan = JenisBadan> = Amplop<J, PetaIsi[J]>;

/** Field amplop yang ikut hash (versi_kontrak hanya memilih daftar field). */
export const FIELD_AMPLOP = [
  'uuid', 'jenis', 'nomor', 'pengirim', 'epoch_pengirim', 'dibuat_pada', 'tanggal_bisnis', 'membalik_uuid',
] as const;

export interface DaftarField {
  readonly isi: readonly string[];
  readonly item?: readonly string[];
  readonly konversi?: readonly string[];
}

/** Field bisnis yang dikenal per jenis untuk VERSI_KONTRAK 1.x (dasar `hash_isi`). */
export const FIELD_BISNIS: Readonly<Record<JenisBadan, DaftarField>> = {
  permintaan: { isi: ['outlet_id', 'item'], item: ['bahan_id', 'bahan_versi', 'jumlah', 'satuan_id'] },
  terima_kiriman: {
    isi: ['kiriman_uuid', 'outlet_id', 'diterima_pada', 'item'],
    item: ['bahan_id', 'bahan_versi', 'jumlah_diterima', 'satuan_id'],
  },
  retur: {
    isi: ['outlet_id', 'alasan', 'kiriman_uuid', 'item'],
    item: ['bahan_id', 'lot_id', 'kedaluwarsa', 'jumlah', 'satuan_id'],
  },
  usulan_data: { isi: ['outlet_id', 'tipe', 'usulan', 'alasan'] },
  outlet: { isi: ['outlet_id', 'versi', 'nama', 'badan_usaha', 'alamat_kirim', 'aktif'] },
  bahan: {
    isi: [
      'bahan_id', 'sku', 'versi', 'nama', 'golongan', 'satuan_dasar', 'dimensi', 'berkedaluwarsa',
      'zona_default', 'aktif', 'usulan_uuid', 'konversi',
    ],
    konversi: ['satuan_id', 'faktor'],
  },
  vendor: { isi: ['vendor_id', 'kode', 'versi', 'nama', 'npwp', 'kirim_ke', 'termin_default_hari', 'aktif', 'usulan_uuid'] },
  harga_standar: { isi: ['bahan_id', 'versi', 'berlaku_sejak', 'harga_rp', 'alasan'] },
  keputusan_permintaan: {
    isi: ['permintaan_uuid', 'item'],
    item: ['permintaan_baris', 'bahan_id', 'diminta', 'jumlah_kirim', 'hasil', 'alasan'],
  },
  kiriman: {
    isi: ['keputusan_uuid', 'permintaan_uuid', 'outlet_id', 'outlet_versi', 'dikirim_pada', 'batas_terima_pada', 'item'],
    item: ['keputusan_baris', 'bahan_id', 'bahan_versi', 'lot_id', 'kedaluwarsa', 'jumlah_dasar', 'harga_standar_versi', 'nilai_rp'],
  },
  terima_retur: {
    isi: ['retur_uuid', 'item'],
    item: ['retur_baris', 'bahan_id', 'lot_id', 'kedaluwarsa', 'jumlah_dikirim', 'jumlah_fisik'],
  },
};
