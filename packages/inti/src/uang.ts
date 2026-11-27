/** Uang = integer Rupiah (bigint). Tidak pernah float. */
export type Rupiah = bigint & { readonly __rupiah: unique symbol };

const POLA_INTEGER = /^-?\d+$/;

export function rupiah(nilai: bigint | number | string): Rupiah {
  if (typeof nilai === 'bigint') return nilai as Rupiah;
  if (typeof nilai === 'number') {
    if (!Number.isSafeInteger(nilai)) throw new RangeError(`Rupiah harus integer aman: ${nilai}`);
    return BigInt(nilai) as Rupiah;
  }
  if (!POLA_INTEGER.test(nilai)) throw new RangeError(`Rupiah harus integer: ${nilai}`);
  return BigInt(nilai) as Rupiah;
}

export function jumlahkan(daftar: readonly Rupiah[]): Rupiah {
  return daftar.reduce<bigint>((a, b) => a + b, 0n) as Rupiah;
}

/**
 * Bagi `total` ke `porsi` bagian sebanding bobot, Σ hasil = total tepat rupiah
 * (sisa terbesar; seri dipecah urutan masukan). Dipakai stub R6 [contoh].
 */
export function bagiSebanding(total: Rupiah, bobot: readonly bigint[]): Rupiah[] {
  if (bobot.length === 0) throw new RangeError('bobot kosong');
  if (bobot.some((b) => b < 0n)) throw new RangeError('bobot negatif');
  const jumlahBobot = bobot.reduce((a, b) => a + b, 0n);
  if (jumlahBobot === 0n) throw new RangeError('jumlah bobot nol');
  const dasar = bobot.map((b) => (total * b) / jumlahBobot);
  const sisa = bobot.map((b, i) => ({ i, s: (total * b) % jumlahBobot }));
  let kurang = total - dasar.reduce((a, b) => a + b, 0n);
  sisa.sort((a, b) => (a.s === b.s ? a.i - b.i : a.s > b.s ? -1 : 1));
  for (const { i } of sisa) {
    if (kurang <= 0n) break;
    dasar[i] = (dasar[i] as bigint) + 1n;
    kurang -= 1n;
  }
  return dasar as Rupiah[];
}

export function formatRupiah(nilai: Rupiah): string {
  const negatif = nilai < 0n;
  const angka = (negatif ? -nilai : nilai).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negatif ? '-' : ''}Rp ${angka}`;
}
