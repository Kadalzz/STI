import { SKALA_JUMLAH, bulatkan, jumlah3, kali, tulis, urai } from './desimal.ts';

export interface BarisKonversi {
  readonly satuan_id: string;
  /** numeric(18,6) sebagai string; faktor ke satuan dasar. */
  readonly faktor: string;
}

export class KonversiTidakAda extends Error {
  readonly kode = 'KONVERSI_TIDAK_ADA';
  constructor(satuanId: string) {
    super(`konversi untuk satuan ${satuanId} tidak ada`);
  }
}

function cariFaktor(satuanId: string, konversi: readonly BarisKonversi[]): string {
  const baris = konversi.find((k) => k.satuan_id === satuanId);
  if (!baris) throw new KonversiTidakAda(satuanId);
  if (urai(baris.faktor).nilai <= 0n) throw new RangeError(`faktor harus > 0: ${satuanId}`);
  return baris.faktor;
}

/**
 * R12 `konversi_satuan` [contoh]: jumlah dalam satuan apa pun → satuan dasar
 * memakai `satuan_konversi` versi bahan yang dirujuk dokumen. Hasil numeric(18,3).
 * Contoh: 2 karung × 25.000 g = 50.000,000 g.
 */
export function konversiSatuan(jumlah: string, satuanId: string, konversi: readonly BarisKonversi[]): string {
  return jumlah3(kali(jumlah, cariFaktor(satuanId, konversi), SKALA_JUMLAH));
}

/**
 * R11 `bulatkan_masukan` [contoh]: hanya untuk masukan layar; idempoten.
 * Contoh: 1,23456 kg → 1.234,560 g.
 */
export function bulatkanMasukan(jumlahLayar: string, satuanId: string, konversi: readonly BarisKonversi[]): string {
  return konversiSatuan(jumlahLayar, satuanId, konversi);
}

/** Kebalikan R12 untuk tampilan (dasar → satuan layar), skala 3, setengah menjauhi nol. */
export function dariDasar(jumlahDasar: string, satuanId: string, konversi: readonly BarisKonversi[]): string {
  const f = urai(cariFaktor(satuanId, konversi));
  const j = urai(jumlahDasar);
  // j / f pada skala 4 (satu digit penjaga, dipotong), lalu dibulatkan ke skala 3.
  const pembilang = j.nilai * 10n ** BigInt(SKALA_JUMLAH + 1 + f.skala);
  const penyebut = f.nilai * 10n ** BigInt(j.skala);
  return tulis(bulatkan({ nilai: pembilang / penyebut, skala: SKALA_JUMLAH + 1 }, SKALA_JUMLAH));
}
