/**
 * Adaptor untuk rute `POST /api/v1/impor/{templat}` (bentuk `ImporInduk` di `src/web/titik-sambung.ts`).
 * Kueri: `terapkan=ya` menjalankan tahap 2; tanpa itu hanya tahap 1 (`periksa`, tidak menulis).
 * Opsi tahap 2: `lewati_salah=ya`, `semua_atau_tidak=tidak` (bawaan ya).
 */
import type { Konteks } from '../layanan/dasar.ts';
import { galat } from '../layanan/galat.ts';
import { periksa, terapkan } from './pengimpor.ts';
import { templatKosong } from './templat.ts';

export interface MasukanImporWeb {
  templat: string;
  oleh: string;
  isi: Buffer;
  jenis_konten: string;
  kueri: Record<string, string>;
}

export const imporWeb = {
  templatKosong,
  async impor(k: Konteks, m: MasukanImporWeb): Promise<unknown> {
    let csv: string;
    try {
      csv = new TextDecoder('utf-8', { fatal: true }).decode(m.isi);
    } catch {
      return galat('BENTUK_RUSAK', 'badan harus CSV berenkode UTF-8');
    }
    const ya = (nama: string) => ['ya', 'true', '1'].includes((m.kueri[nama] ?? '').toLowerCase());
    if (!ya('terapkan')) return periksa(k, m.templat, csv);
    return terapkan(k, m.templat, csv, {
      oleh: m.oleh,
      lewati_salah: ya('lewati_salah'),
      semua_atau_tidak: !['tidak', 'false', '0'].includes((m.kueri['semua_atau_tidak'] ?? '').toLowerCase()),
    });
  },
};
