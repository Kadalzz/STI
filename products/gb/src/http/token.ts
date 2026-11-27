/**
 * Autentikasi token mitra (GB-RINCI 5.a): `Authorization: Bearer` token arah POS→GB.
 * Yang disimpan di `gb.token_mitra` hanya sha256 token; maksimal dua token aktif per
 * (mitra, arah) agar rotasi tidak memutus jalur. Pengirim diturunkan dari token.
 */
import { createHash } from 'node:crypto';
import type { Db } from '../db/db.ts';
import { galat } from '../layanan/galat.ts';

export const hashToken = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

/** Ambil token dari header `Authorization: Bearer <token>`; selain itu null. */
export function tokenDariHeader(authorization: string | undefined): string | null {
  const m = /^Bearer +(\S+)$/i.exec(authorization ?? '');
  return m ? m[1]! : null;
}

/** Mitra (= pengirim) pemilik token aktif arah `masuk`; tidak ada, dicabut, atau belum berlaku → `401 TOKEN`. */
export async function mitraDariToken(db: Db, authorization: string | undefined, sekarang: Date): Promise<string> {
  const token = tokenDariHeader(authorization);
  if (!token) galat('TOKEN', 'Authorization Bearer tidak ada');
  const r = await db.query<{ mitra: string }>(
    "SELECT mitra FROM gb.token_mitra WHERE hash_token = $1 AND arah = 'masuk' AND dicabut_pada IS NULL AND berlaku_sejak <= $2",
    [hashToken(token), sekarang]);
  if (!r.rows[0]) galat('TOKEN', 'token tidak dikenal atau dicabut');
  return r.rows[0].mitra;
}
