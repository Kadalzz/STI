/**
 * Desimal tetap tanpa float. Kuantitas = numeric(18,3) (skala 3),
 * faktor konversi = numeric(18,6) (skala 6). Disimpan sebagai string
 * kanonik, dihitung sebagai bigint berskala.
 * Pembulatan: setengah menjauhi nol, sama dengan cast `::numeric(18,3)` PostgreSQL.
 */
const POLA = /^(-)?(\d+)(?:\.(\d+))?$/;

export const SKALA_JUMLAH = 3;
export const SKALA_FAKTOR = 6;
const BATAS_DIGIT_BULAT = 15; // numeric(18,3): 15 digit di kiri koma

export interface Berskala {
  readonly nilai: bigint;
  readonly skala: number;
}

export function urai(teks: string): Berskala {
  const m = POLA.exec(teks.trim());
  if (!m) throw new RangeError(`bukan desimal: ${teks}`);
  const [, tanda, bulat, pecahan = ''] = m;
  const nilai = BigInt(`${bulat}${pecahan}` || '0');
  return { nilai: tanda ? -nilai : nilai, skala: pecahan.length };
}

function pangkat10(n: number): bigint {
  return 10n ** BigInt(n);
}

/** Bulatkan ke `skala` digit, setengah menjauhi nol. */
export function bulatkan(x: Berskala, skala: number): Berskala {
  if (x.skala <= skala) return { nilai: x.nilai * pangkat10(skala - x.skala), skala };
  const pembagi = pangkat10(x.skala - skala);
  const abs = x.nilai < 0n ? -x.nilai : x.nilai;
  let hasil = abs / pembagi;
  if ((abs % pembagi) * 2n >= pembagi) hasil += 1n;
  return { nilai: x.nilai < 0n ? -hasil : hasil, skala };
}

export function tulis(x: Berskala): string {
  const negatif = x.nilai < 0n;
  const digit = (negatif ? -x.nilai : x.nilai).toString().padStart(x.skala + 1, '0');
  const bulat = digit.slice(0, digit.length - x.skala);
  const pecahan = digit.slice(digit.length - x.skala);
  const isi = x.skala > 0 ? `${bulat}.${pecahan}` : bulat;
  return negatif && x.nilai !== 0n ? `-${isi}` : isi;
}

/** Jumlah kanonik numeric(18,3) dari string apa pun; galat bila melebihi presisi. */
export function jumlah3(teks: string): string {
  const b = bulatkan(urai(teks), SKALA_JUMLAH);
  const digitBulat = (b.nilai < 0n ? -b.nilai : b.nilai) / pangkat10(SKALA_JUMLAH);
  if (digitBulat.toString().length > BATAS_DIGIT_BULAT) throw new RangeError(`melebihi numeric(18,3): ${teks}`);
  return tulis(b);
}

export function kali(a: string, b: string, skalaHasil: number): string {
  const x = urai(a);
  const y = urai(b);
  return tulis(bulatkan({ nilai: x.nilai * y.nilai, skala: x.skala + y.skala }, skalaHasil));
}

export function tambah(a: string, b: string, skalaHasil = SKALA_JUMLAH): string {
  const x = urai(a);
  const y = urai(b);
  const s = Math.max(x.skala, y.skala);
  const nx = x.nilai * pangkat10(s - x.skala);
  const ny = y.nilai * pangkat10(s - y.skala);
  return tulis(bulatkan({ nilai: nx + ny, skala: s }, skalaHasil));
}

export function bandingkan(a: string, b: string): -1 | 0 | 1 {
  const ua = urai(a);
  const ub = urai(b);
  const s = Math.max(ua.skala, ub.skala);
  const x = bulatkan(ua, s).nilai;
  const y = bulatkan(ub, s).nilai;
  return x === y ? 0 : x < y ? -1 : 1;
}
