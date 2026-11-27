/**
 * Titik sambung API web untuk modul yang dibangun terpisah (`src/impor`, `src/laporan`).
 * Router hanya memanggil antarmuka ini; tanpa implementasi tersuntik → `501 BELUM_ADA`.
 */
import type { Konteks } from '../layanan/dasar.ts';
import type { Pengguna } from '../layanan/izin.ts';

/** `POST /api/v1/impor/{templat}` (aksi `induk.impor`). Badan mentah diteruskan apa adanya. */
export interface ImporInduk {
  impor(k: Konteks, m: { templat: string; oleh: string; isi: Buffer; jenis_konten: string; kueri: Record<string, string> }): Promise<unknown>;
  /** `GET /api/v1/impor/{templat}`: CSV templat kosong (header + baris contoh); templat tak dikenal → `TIDAK_ADA`. */
  templatKosong?(templat: string): string;
}

export type JenisLaporan = 'stok' | 'nilai' | 'waste_pengguna' | 'pengguna_aktif';

export interface HasilLaporan {
  /** Baris tabel; dipakai juga untuk unduhan `?format=csv`. */
  baris: Array<Record<string, unknown>>;
  [kunci: string]: unknown;
}

/** `GET /api/v1/laporan/...` (aksi `laporan.*`). */
export interface Laporan {
  buat(k: Konteks, jenis: JenisLaporan, kueri: Record<string, string>, oleh: Pengguna): Promise<HasilLaporan>;
}
