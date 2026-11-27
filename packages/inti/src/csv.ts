/**
 * Penulis CSV tunggal (RFC 4180, pemisah koma, akhir baris CRLF) yang aman terhadap
 * injeksi rumus spreadsheet. Dipakai unduhan laporan dan API web.
 *
 * Sel teks berawalan `=`, `+`, `-`, `@`, TAB, atau CR diberi awalan apostrof, kecuali
 * angka murni (`-10.000`, `+5`) agar kolom kuantitas tetap terbaca sebagai angka;
 * karena itu `-1+cmd|x` tetap diberi apostrof. Sel berisi koma, kutip, atau baris baru
 * dikutip dan kutip digandakan. `null`/`undefined` = sel kosong; `Date` = ISO UTC;
 * objek/larik = JSON (bigint sebagai string).
 */

const AWALAN_BAHAYA = /^[=+\-@\t\r]/;
const ANGKA_MURNI = /^[-+]?\d+(\.\d+)?$/;

function teksSel(nilai: unknown): string {
  if (nilai instanceof Date) return nilai.toISOString();
  if (typeof nilai === 'object') return JSON.stringify(nilai, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
  return String(nilai);
}

export function selCsv(nilai: unknown): string {
  if (nilai === null || nilai === undefined) return '';
  let s = teksSel(nilai);
  if (AWALAN_BAHAYA.test(s) && !ANGKA_MURNI.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Header `kolom` lalu satu baris per objek, tepat pada kolom itu (kunci lain diabaikan). */
export function tabelCsv(kolom: readonly string[], baris: ReadonlyArray<Record<string, unknown>>): string {
  const garis = [kolom.map(selCsv).join(',')];
  for (const b of baris) garis.push(kolom.map((k) => selCsv(b[k])).join(','));
  return `${garis.join('\r\n')}\r\n`;
}

/** Kolom = `urutan` (bila ada) lalu sisa kunci menurut urutan kemunculan di `baris`. */
export function keCsv(baris: ReadonlyArray<Record<string, unknown>>, urutan: readonly string[] = []): string {
  const kolom: string[] = [];
  const ada = new Set<string>();
  for (const k of urutan) if (!ada.has(k)) { ada.add(k); kolom.push(k); }
  for (const b of baris) for (const k of Object.keys(b)) if (!ada.has(k)) { ada.add(k); kolom.push(k); }
  return tabelCsv(kolom, baris);
}
