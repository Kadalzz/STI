/**
 * Impor data induk dari templat CSV (GB-RINCI tugas 7; fase 3 butir 3).
 *
 * Titik sambung untuk API web (`POST /impor/{templat}`, izin `induk.impor`, AP/OW):
 *
 * ```ts
 * import { imporInduk } from './impor/index.ts';
 * const laporan = await imporInduk.periksa(k, templat, badanCsv);          // tahap 1, tanpa tulis
 * const hasil = await imporInduk.terapkan(k, templat, badanCsv, { oleh }); // tahap 2
 * const unduhan = imporInduk.templatKosong(templat);                       // text/csv
 * ```
 *
 * - Templat: `bahan`, `vendor`, `harga_standar`, `par_gudang`, `porsi_breakdown`, `satuan`, `lokasi_gudang`, `zona`,
 *   `batas_persetujuan` (`NAMA_TEMPLAT`; `batas_persetujuan` juga butuh izin `batas.ubah` = OW, diperiksa `terapkan`).
 *   Templat tak dikenal → `GalatLayanan('TIDAK_ADA')` (404). Skema kolom: `TEMPLAT` (`templat.ts`).
 * - Kunci alami: bahan = `sku`; vendor = `kode`; harga_standar = `sku`+`berlaku_sejak`;
 *   par_gudang = `sku`+`lokasi_id`; satuan = `satuan_id`; lokasi_gudang = `lokasi_id`; zona = `zona_id`; batas_persetujuan = `kode`; porsi_breakdown = set per `sku_asal` (baris `sku_asal`+`sku_hasil`).
 * - Pemeriksaan izin dilakukan pemanggil. `terapkan` tetap memeriksa `induk.impor` untuk `oleh`
 *   (pengaman; `SESI`/`IZIN` bila gagal) karena `oleh` dicatat sebagai pelaku di audit dan `dibuat_oleh`.
 * - `periksa`/`terapkan` tidak melempar galat untuk isi berkas yang salah: semuanya ada di
 *   `LaporanPeriksa` / `HasilTerapkan` (`berkas_sah`, `dapat_diterapkan`, `ditahan`, `baris[].masalah`).
 *   Saran pemetaan HTTP: `berkas_sah=false` atau `ditahan != null` → 422 dengan laporan di badan; selain itu 200
 *   (`diterapkan=false` karena baris gagal → 207/409 sesuai selera API; hasil per baris ada di `baris`).
 * - `terapkan` hanya jalan bila tidak ada baris ditolak, kecuali `lewati_salah: true`. Bawaan
 *   `semua_atau_tidak: true` (semua tertulis atau tidak ada); `false` = satu transaksi per baris.
 * - Idempoten: baris tak berubah dilewati (`sama`); baris berubah = versi baru lewat `simpanBahan`,
 *   `simpanVendor`, `simpanHargaStandar` (par/porsi: baris versi baru hanya-tambah).
 */
import { periksa, terapkan } from './pengimpor.ts';
import { templatKosong } from './templat.ts';
import type { ImporInduk } from './tipe.ts';

export const imporInduk: ImporInduk = { periksa, terapkan, templatKosong };

export { uraiCsv, tulisCsv, GalatCsv } from './csv.ts';
export { TEMPLAT, MAKS_BARIS, adalahTemplat, spekTemplat, type KolomTemplat, type SpekTemplat } from './templat.ts';
export {
  NAMA_TEMPLAT,
  type BarisLaporan, type HasilBaris, type HasilTerapkan, type ImporInduk, type LaporanPeriksa, type Masalah,
  type NamaTemplat, type OpsiTerapkan, type StatusHasil, type StatusPeriksa,
} from './tipe.ts';
export { imporWeb, type MasukanImporWeb } from './web.ts';
