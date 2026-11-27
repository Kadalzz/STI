/**
 * Laporan GB (tugas 27; GB-RINCI 6 "Laporan", 4.7). Fungsi baca murni di atas `Db`;
 * pemanggil (rute API web) memeriksa izin matriks 5.d SEBELUM memanggil:
 *
 * | Fungsi `Laporan`          | Aksi matriks              | Rute usulan                          | Masukan                         |
 * | ------------------------- | ------------------------- | ------------------------------------ | ------------------------------- |
 * | `stok(o)`                 | `laporan.stok`            | `GET /laporan/stok?periode=`         | `{ periode: 'YYYY-MM', lokasi_id? }` |
 * | `mutasi(o)`               | `laporan.stok`            | `GET /laporan/stok?periode=&per=jenis` | `{ periode }`                 |
 * | `nilai(o?)`               | `laporan.nilai`           | `GET /laporan/nilai`                 | `{ lokasi_id? }` (saat = jam)   |
 * | `wastePerPengguna(o)`     | `laporan.waste_pengguna`  | `GET /laporan/waste-per-pengguna`    | `{ periode }`                   |
 * | `penggunaAktif(o)`        | `laporan.pengguna_aktif`  | `GET /laporan/pengguna-aktif`        | `{ bulan: 'YYYY-MM' }` (OW saja) |
 * | `saranPo()`               | `po.lihat`                | layar PO (saran R13)                 | - (hari = jam WIB)              |
 *
 * Semua mengembalikan `TabelLaporan` (`judul`, `kolom`, `baris`, `catatan`); unduh CSV
 * = `keCsv(tabel)` (aman injeksi rumus). Masukan salah bentuk → `GalatLayanan`
 * `BENTUK_RUSAK` (400). Periode tanpa data → `baris: []` + catatan "Periode tanpa data".
 * Kolom nilai (`harga_rp`, `nilai_rp`, `total_rp`) ada di `nilai` dan `wastePerPengguna`;
 * SG tidak punya aksi laporan, namun serializer peran tetap wajib membuangnya (5.d).
 */
import type { Db } from '../db/db.ts';
import type {
  BarisMutasi, BarisPenggunaAktif, BarisSaranPo, BarisStok, BarisWaste, LaporanNilai, TabelLaporan,
} from './jenis.ts';
import { laporanMutasi, laporanNilai, laporanPenggunaAktif, laporanSaranPo, laporanStok, laporanWastePerPengguna } from './laporan.ts';

export * from './jenis.ts';
export * from './csv.ts';
export * from './laporan.ts';

export interface Laporan {
  stok(o: { periode: string; lokasi_id?: string | null }): Promise<TabelLaporan<BarisStok>>;
  mutasi(o: { periode: string }): Promise<TabelLaporan<BarisMutasi>>;
  nilai(o?: { lokasi_id?: string }): Promise<LaporanNilai>;
  wastePerPengguna(o: { periode: string }): Promise<TabelLaporan<BarisWaste>>;
  penggunaAktif(o: { bulan: string }): Promise<TabelLaporan<BarisPenggunaAktif>>;
  saranPo(): Promise<TabelLaporan<BarisSaranPo>>;
}

/**
 * Adaptor ke titik sambung API web (`src/web/titik-sambung.ts`, bentuk struktural):
 * `buat(k, jenis, kueri)` → tabel laporan. Kueri: `stok` → `periode`, `lokasi_id`,
 * `per=jenis` (mutasi per jenis); `nilai` → `lokasi_id`; `waste_pengguna` → `periode`;
 * `pengguna_aktif` → `bulan` (atau `periode`). Izin dan saring nilai oleh router.
 * Unduh CSV sebaiknya lewat `keCsv(hasil)` (urut `kolom`, aman injeksi rumus).
 */
export function buatLaporanWeb() {
  return {
    buat(k: { db: Db; jam(): Date }, jenis: 'stok' | 'nilai' | 'waste_pengguna' | 'pengguna_aktif', kueri: Record<string, string>) {
      const l = buatLaporan(k.db, () => k.jam());
      switch (jenis) {
        case 'stok':
          return kueri.per === 'jenis' ? l.mutasi({ periode: kueri.periode! }) : l.stok({ periode: kueri.periode!, lokasi_id: kueri.lokasi_id ?? null });
        case 'nilai':
          return l.nilai(kueri.lokasi_id ? { lokasi_id: kueri.lokasi_id } : {});
        case 'waste_pengguna':
          return l.wastePerPengguna({ periode: kueri.periode! });
        case 'pengguna_aktif':
          return l.penggunaAktif({ bulan: (kueri.bulan ?? kueri.periode)! });
      }
    },
  };
}

/** Ikat laporan ke satu `Db` dan jam (untuk R4 "hari ini" dan saran PO); jam diganti dalam uji. */
export function buatLaporan(db: Db, jam: () => Date = () => new Date()): Laporan {
  return {
    stok: (o) => laporanStok(db, o),
    mutasi: (o) => laporanMutasi(db, o),
    nilai: (o = {}) => laporanNilai(db, { ...o, saat: jam() }),
    wastePerPengguna: (o) => laporanWastePerPengguna(db, o),
    penggunaAktif: (o) => laporanPenggunaAktif(db, o),
    saranPo: () => laporanSaranPo(db, { saat: jam() }),
  };
}
