/**
 * Saring kolom nilai untuk SG (GB-RINCI 5.d, tugas 9): satu titik terpusat yang
 * dipanggil pembungkus respons untuk setiap JSON (termasuk galat) dan unduhan CSV.
 * Kunci terlarang: `nilai_rp`, `total_rp`, dan setiap kunci berawalan `harga_`.
 */
import type { Pengguna } from '../layanan/izin.ts';

export function kunciTerlarang(kunci: string): boolean {
  return kunci === 'nilai_rp' || kunci === 'total_rp' || kunci.startsWith('harga_');
}

/** Disaring kecuali pengguna punya peran yang boleh melihat nilai (KG, AP, OW). */
export function perluSaring(p: Pick<Pengguna, 'peran'>): boolean {
  return !p.peran.some((r) => r === 'KG' || r === 'AP' || r === 'OW');
}

/** Salinan tanpa kunci terlarang, rekursif pada objek dan larik. */
export function saringNilai(nilai: unknown): unknown {
  if (Array.isArray(nilai)) return nilai.map(saringNilai);
  if (nilai === null || typeof nilai !== 'object' || nilai instanceof Date || Buffer.isBuffer(nilai)) return nilai;
  const hasil: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(nilai)) if (!kunciTerlarang(k)) hasil[k] = saringNilai(v);
  return hasil;
}

/** JSON dengan bigint sebagai string desimal. */
export function keJson(nilai: unknown): string {
  return JSON.stringify(nilai, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
}

/** CSV RFC 4180 aman injeksi rumus: penulis tunggal di `@sti/inti`. */
export { keCsv } from '@sti/inti';
