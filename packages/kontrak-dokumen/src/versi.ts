/** Versi kontrak dokumen (semver). Minor = hanya tambah field. */
export const VERSI_KONTRAK = '1.0.0';

export type HasilVersi = 'sama' | 'minor_lebih_baru' | 'minor_lebih_lama' | 'mayor_beda';

const POLA = /^(\d+)\.(\d+)\.(\d+)$/;

export function uraiVersi(v: string): [number, number, number] {
  const m = POLA.exec(v);
  if (!m) throw new RangeError(`versi kontrak tidak sah: ${v}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/**
 * GB-RINCI 5.a: minor lebih baru → disimpan utuh, tanda `versi_baru`;
 * hanya mayor tak kompatibel → `422 VERSI_MAYOR`.
 */
export function bandingkanVersi(diterima: string, dikenal: string = VERSI_KONTRAK): HasilVersi {
  const [ma, mi] = uraiVersi(diterima);
  const [mb, mj] = uraiVersi(dikenal);
  if (ma !== mb) return 'mayor_beda';
  if (mi > mj) return 'minor_lebih_baru';
  if (mi < mj) return 'minor_lebih_lama';
  return 'sama';
}
