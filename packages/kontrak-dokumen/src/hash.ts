import { createHash } from 'node:crypto';
import { FIELD_AMPLOP, FIELD_BISNIS, type JenisBadan } from './badan.ts';

/**
 * Kanonikalisasi JSON gaya RFC 8785 (JCS): kunci objek diurutkan menurut unit
 * kode UTF-16, angka memakai serialisasi ECMAScript, tanpa spasi.
 * `undefined` dibuang; angka tak hingga ditolak.
 */
export function kanonik(nilai: unknown): string {
  if (nilai === null) return 'null';
  switch (typeof nilai) {
    case 'boolean':
      return nilai ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(nilai)) throw new RangeError('angka tak hingga tidak boleh di JSON');
      return JSON.stringify(nilai);
    case 'string':
      return JSON.stringify(nilai);
    case 'object': {
      if (Array.isArray(nilai)) return `[${nilai.map((v) => kanonik(v === undefined ? null : v)).join(',')}]`;
      const obj = nilai as Record<string, unknown>;
      const kunci = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
      return `{${kunci.map((k) => `${JSON.stringify(k)}:${kanonik(obj[k])}`).join(',')}}`;
    }
    default:
      throw new TypeError(`tipe tidak bisa dikanonikkan: ${typeof nilai}`);
  }
}

function pilih(sumber: unknown, field: readonly string[]): Record<string, unknown> {
  const hasil: Record<string, unknown> = {};
  if (sumber === null || typeof sumber !== 'object') return hasil;
  const obj = sumber as Record<string, unknown>;
  for (const f of field) if (f in obj) hasil[f] = obj[f];
  return hasil;
}

/** Objek bisnis yang dikenal untuk jenis itu (field tambahan dibuang). */
export function objekBisnis(badan: { jenis: string; isi?: unknown } & Record<string, unknown>): Record<string, unknown> {
  const daftar = FIELD_BISNIS[badan.jenis as JenisBadan];
  if (!daftar) throw new RangeError(`jenis tidak dikenal: ${badan.jenis}`);
  const amplop = pilih(badan, FIELD_AMPLOP);
  const isi = pilih(badan.isi, daftar.isi);
  for (const [kolom, field] of [['item', daftar.item], ['konversi', daftar.konversi]] as const) {
    if (field && Array.isArray(isi[kolom])) isi[kolom] = (isi[kolom] as unknown[]).map((b) => pilih(b, field));
  }
  return { ...amplop, isi };
}

/** `hash_isi` = sha256 hex atas kanonik objek bisnis (GB-RINCI 5.a). */
export function hashIsi(badan: { jenis: string; isi?: unknown } & Record<string, unknown>): string {
  return createHash('sha256').update(kanonik(objekBisnis(badan)), 'utf8').digest('hex');
}
