/**
 * Hash sandi pengguna web GB. Format tersimpan di `pengguna_gb.hash_sandi`:
 * - `scrypt$N$r$p$garam$hash` (base64url): format untuk semua sandi baru.
 * - `contoh$<sha256 hex sandi>`: format fixture (`db/seed/gb/muat.ts`), hanya dibaca dan HANYA bila
 *   `terimaContoh` (opsi API `terimaHashContoh` / `GB_TERIMA_HASH_CONTOH=ya`), untuk uji dan server dev.
 * Format lain → tidak cocok.
 */
import { createHash, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const N = 16384;
const R = 8;
const P = 1;
const PANJANG = 32;

function scryptAsync(sandi: string, garam: Buffer, panjang: number, o: ScryptOptions): Promise<Buffer> {
  return new Promise((ok, gagal) => scrypt(sandi, garam, panjang, o, (e, h) => (e ? gagal(e) : ok(h))));
}

export async function hashSandi(sandi: string): Promise<string> {
  const garam = randomBytes(16);
  const h = await scryptAsync(sandi, garam, PANJANG, { N, r: R, p: P, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${R}$${P}$${garam.toString('base64url')}$${h.toString('base64url')}`;
}

function samaWaktuTetap(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function cocokSandi(sandi: string, tersimpan: string, o: { terimaContoh?: boolean } = {}): Promise<boolean> {
  const bagian = tersimpan.split('$');
  // `contoh$` (sha256 tanpa garam) hanya untuk fixture uji/dev; produksi menolaknya (opsi eksplisit)
  if (o.terimaContoh && bagian[0] === 'contoh' && bagian.length === 2 && /^[0-9a-f]{64}$/.test(bagian[1]!)) {
    return samaWaktuTetap(createHash('sha256').update(sandi, 'utf8').digest(), Buffer.from(bagian[1]!, 'hex'));
  }
  if (bagian[0] === 'scrypt' && bagian.length === 6) {
    const [n, r, p] = bagian.slice(1, 4).map(Number) as [number, number, number];
    if (![n, r, p].every((x) => Number.isSafeInteger(x) && x > 0) || n > 2 ** 20) return false;
    const harap = Buffer.from(bagian[5]!, 'base64url');
    if (harap.length < 16) return false;
    const h = await scryptAsync(sandi, Buffer.from(bagian[4]!, 'base64url'), harap.length, { N: n, r, p, maxmem: 256 * 1024 * 1024 });
    return samaWaktuTetap(h, harap);
  }
  return false;
}

/** Hash tiruan untuk pengguna tak dikenal agar waktu jawab login setara. */
export const HASH_TIRUAN = `scrypt$${N}$${R}$${P}$${Buffer.alloc(16).toString('base64url')}$${Buffer.alloc(PANJANG).toString('base64url')}`;
