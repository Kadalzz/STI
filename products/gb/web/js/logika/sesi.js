// @ts-check
/**
 * Keputusan setelah masuk ulang saat sesi habis di tengah kerja. Permintaan yang tertunda
 * hanya boleh diulang atas nama pengguna yang sama; pengguna lain → batalkan ulangan dan
 * bangun ulang kerangka (menu, nama, sesi) serta hapus catatan perangkat.
 */

/**
 * @param {{ pengguna_id: string } | null | undefined} lama sesi sebelum habis
 * @param {{ pengguna_id: string } | null | undefined} baru sesi hasil masuk ulang
 * @returns {'ulang' | 'ganti_pengguna'}
 */
export function hasilMasukUlang(lama, baru) {
  return !!lama && !!baru && lama.pengguna_id === baru.pengguna_id ? 'ulang' : 'ganti_pengguna';
}
