/**
 * CSV unduhan laporan: penulis tunggal di `@sti/inti` (RFC 4180, CRLF, aman terhadap
 * injeksi rumus spreadsheet; angka murni seperti `-10.000` dibiarkan).
 */
import { selCsv, tabelCsv } from '@sti/inti';
import type { Sel, TabelLaporan } from './jenis.ts';

export { selCsv };

export function keCsv<B extends Record<string, Sel>>(t: Pick<TabelLaporan<B>, 'kolom' | 'baris'>): string {
  return tabelCsv(t.kolom, t.baris);
}
