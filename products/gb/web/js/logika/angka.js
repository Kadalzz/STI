// @ts-check
/**
 * Angka desimal tanpa float (BigInt berskala). Tampilan memakai format Indonesia
 * (titik ribuan, koma desimal); yang dikirim ke server selalu string desimal bertitik.
 * Modul murni: tanpa DOM, diuji vitest di lingkungan node.
 */

/** @typedef {{ nilai: bigint, skala: number }} Berskala */

const POLA_DESIMAL = /^-?\d+(\.\d+)?$/;

/** @param {number} n */
const pangkat10 = (n) => 10n ** BigInt(n);

/**
 * Urai string desimal bertitik ('-12.50') → bilangan berskala.
 * @param {string} teks
 * @returns {Berskala}
 */
export function urai(teks) {
  const s = String(teks).trim();
  if (!POLA_DESIMAL.test(s)) throw new RangeError(`bukan desimal: ${teks}`);
  const negatif = s.startsWith('-');
  const [bulat = '0', pecahan = ''] = (negatif ? s.slice(1) : s).split('.');
  const nilai = BigInt(bulat + pecahan);
  return { nilai: negatif ? -nilai : nilai, skala: pecahan.length };
}

/** @param {string} teks */
export const adalahDesimal = (teks) => POLA_DESIMAL.test(String(teks).trim());

/**
 * @param {Berskala} x
 * @returns {string}
 */
export function tulis(x) {
  const negatif = x.nilai < 0n;
  const digit = (negatif ? -x.nilai : x.nilai).toString().padStart(x.skala + 1, '0');
  const bulat = digit.slice(0, digit.length - x.skala);
  const pecahan = digit.slice(digit.length - x.skala);
  const isi = x.skala > 0 ? `${bulat}.${pecahan}` : bulat;
  return negatif && /[1-9]/.test(digit) ? `-${isi}` : isi;
}

/**
 * Pembulatan setengah menjauhi nol (sama dengan `@sti/inti`).
 * @param {Berskala} x
 * @param {number} skala
 * @returns {Berskala}
 */
export function bulatkan(x, skala) {
  if (x.skala <= skala) return { nilai: x.nilai * pangkat10(skala - x.skala), skala };
  const pembagi = pangkat10(x.skala - skala);
  const abs = x.nilai < 0n ? -x.nilai : x.nilai;
  let hasil = abs / pembagi;
  if ((abs % pembagi) * 2n >= pembagi) hasil += 1n;
  return { nilai: x.nilai < 0n ? -hasil : hasil, skala };
}

/**
 * @param {Berskala} a
 * @param {Berskala} b
 * @returns {[bigint, bigint, number]}
 */
function samakan(a, b) {
  const s = Math.max(a.skala, b.skala);
  return [a.nilai * pangkat10(s - a.skala), b.nilai * pangkat10(s - b.skala), s];
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number} -1, 0, 1
 */
export function bandingkan(a, b) {
  const [x, y] = samakan(urai(a), urai(b));
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * @param {string} a
 * @param {string} b
 */
export function tambah(a, b) {
  const [x, y, s] = samakan(urai(a), urai(b));
  return tulis({ nilai: x + y, skala: s });
}

/**
 * @param {string} a
 * @param {string} b
 */
export function kurangi(a, b) {
  const [x, y, s] = samakan(urai(a), urai(b));
  return tulis({ nilai: x - y, skala: s });
}

/**
 * Hasil kali persis (tanpa pembulatan).
 * @param {string} a
 * @param {string} b
 */
export function kali(a, b) {
  const x = urai(a);
  const y = urai(b);
  return tulis({ nilai: x.nilai * y.nilai, skala: x.skala + y.skala });
}

/** Skala kuantitas satuan dasar: numeric(18,3). */
export const SKALA_JUMLAH = 3;

/**
 * R11 `bulatkan_masukan` [contoh] untuk masukan layar: jumlah dalam satuan layar ×
 * faktor ke satuan dasar, dibulatkan ke 3 angka desimal (setengah menjauhi nol).
 * Contoh: 1,23456 kg × 1000 = 1234.560 g.
 * @param {string} jumlah desimal bertitik
 * @param {string} faktor desimal bertitik > 0
 */
export function keDasar(jumlah, faktor) {
  if (bandingkan(faktor, '0') <= 0) throw new RangeError('faktor harus > 0');
  const x = urai(kali(jumlah, faktor));
  return tulis(bulatkan(x, SKALA_JUMLAH));
}

/**
 * Kebalikan untuk tampilan: jumlah dasar ÷ faktor, skala 3.
 * @param {string} jumlahDasar
 * @param {string} faktor
 */
export function dariDasar(jumlahDasar, faktor) {
  const f = urai(faktor);
  const j = urai(jumlahDasar);
  const pembilang = j.nilai * pangkat10(SKALA_JUMLAH + 1 + f.skala);
  const penyebut = f.nilai * pangkat10(j.skala);
  return tulis(bulatkan({ nilai: pembilang / penyebut, skala: SKALA_JUMLAH + 1 }, SKALA_JUMLAH));
}

/**
 * Masukan pengguna berformat Indonesia → string desimal bertitik.
 * Aturan: ada koma → koma = desimal, titik = ribuan (kelompok ribuan wajib diawali 1-9:
 * 1.234,5 sah, 0.500,25 ditolak). Tanpa koma: titik yang membentuk kelompok ribuan sah
 * diawali 1-9 (1.500, 12.345.678) = ribuan dan ditandai `ribuan: true` agar layar
 * menampilkan bacaan terbilang (masukan itu ambigu bagi yang terbiasa titik desimal);
 * "0.500", "0.5", ".5" = desimal; lebih dari satu titik yang bukan kelompok ribuan ditolak.
 * Spasi dan garis bawah diabaikan.
 * @param {string} teks
 * @param {{ maksDesimal?: number, bolehNegatif?: boolean }} [o]
 * @returns {{ ok: true, nilai: string, ribuan?: boolean } | { ok: false, pesan: string }}
 */
export function uraiMasukan(teks, o = {}) {
  const maks = o.maksDesimal ?? SKALA_JUMLAH;
  let s = String(teks ?? '').replace(/[\s_]/g, '');
  if (s === '') return { ok: false, pesan: 'wajib diisi' };
  let negatif = false;
  if (s.startsWith('-')) {
    if (!o.bolehNegatif) return { ok: false, pesan: 'tidak boleh negatif' };
    negatif = true;
    s = s.slice(1);
  } else if (s.startsWith('+')) s = s.slice(1);
  let bulat;
  let pecahan = '';
  let ribuan = false;
  if (s.includes(',')) {
    const bagian = s.split(',');
    if (bagian.length !== 2) return { ok: false, pesan: 'koma desimal hanya boleh satu' };
    const [b = '', p = ''] = bagian;
    if (b.includes('.') && !POLA_RIBUAN.test(b)) return { ok: false, pesan: 'pemisah ribuan tidak sah (contoh: 1.234,5)' };
    bulat = b.replace(/\./g, '');
    pecahan = p;
  } else if (POLA_RIBUAN.test(s)) {
    bulat = s.replace(/\./g, '');
    ribuan = true;
  } else {
    const bagian = s.split('.');
    if (bagian.length > 2) return { ok: false, pesan: 'titik lebih dari satu: pakai koma untuk desimal (1,5), titik hanya untuk ribuan (1.500)' };
    bulat = bagian[0] ?? '';
    pecahan = bagian[1] ?? '';
  }
  if (bulat === '') bulat = '0';
  if (!/^\d+$/.test(bulat) || (pecahan !== '' && !/^\d+$/.test(pecahan))) return { ok: false, pesan: 'hanya angka, titik ribuan, dan koma desimal' };
  pecahan = pecahan.replace(/0+$/, '');
  if (pecahan.length > maks) return { ok: false, pesan: maks === 0 ? 'harus bilangan bulat' : `maksimal ${maks} angka di belakang koma` };
  bulat = bulat.replace(/^0+(?=\d)/, '');
  const nilai = pecahan ? `${bulat}.${pecahan}` : bulat;
  const hasil = negatif && /[1-9]/.test(nilai) ? `-${nilai}` : nilai;
  return ribuan ? { ok: true, nilai: hasil, ribuan: true } : { ok: true, nilai: hasil };
}

/** Kelompok ribuan bertitik; kelompok pertama tidak boleh diawali 0 (0.500 = desimal). */
const POLA_RIBUAN = /^[1-9]\d{0,2}(\.\d{3})+$/;

const SATU = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];

/** @param {number} n 0..999 @returns {string} */
function terbilangRatusan(n) {
  if (n < 12) return SATU[n] ?? '';
  if (n < 20) return `${SATU[n - 10]} belas`;
  if (n < 100) return `${SATU[Math.floor(n / 10)]} puluh ${SATU[n % 10]}`.trim();
  const r = Math.floor(n / 100);
  return `${r === 1 ? 'seratus' : `${SATU[r]} ratus`} ${terbilangRatusan(n % 100)}`.trim();
}

/**
 * Bilangan bulat ≥ 0 sebagai kata (Indonesia): 1500 → "seribu lima ratus".
 * @param {string | bigint} bulat
 */
export function terbilang(bulat) {
  let n = BigInt(bulat);
  if (n === 0n) return 'nol';
  const nama = ['', 'ribu', 'juta', 'miliar', 'triliun', 'kuadriliun'];
  /** @type {string[]} */
  const kata = [];
  for (let i = 0; n > 0n; i += 1, n /= 1000n) {
    const k = Number(n % 1000n);
    if (k === 0) continue;
    if (i === 1 && k === 1) kata.unshift('seribu');
    else kata.unshift(`${terbilangRatusan(k)} ${nama[i] ?? ''}`.trim());
  }
  return kata.join(' ');
}

/**
 * Pratinjau masukan yang tidak ambigu: nilai format Indonesia, dan bila titik dibaca sebagai
 * ribuan (mis. "1.500"), ditambah bacaan terbilang agar petugas yang bermaksud 1,5 melihatnya.
 * @param {string} teks
 * @param {{ maksDesimal?: number, bolehNegatif?: boolean, satuan?: string, nilaiTampil?: (nilai: string) => string }} [o]
 * @returns {{ ok: boolean, teks: string, nilai?: string }}
 */
export function pratinjauMasukan(teks, o = {}) {
  const r = uraiMasukan(teks, o);
  if (!r.ok) return { ok: false, teks: `? ${r.pesan}` };
  const sat = o.satuan ? ` ${o.satuan}` : '';
  const dasar = `= ${o.nilaiTampil ? o.nilaiTampil(r.nilai) : formatAngka(r.nilai, { maksDesimal: 6 })}${sat}`;
  if (!r.ribuan) return { ok: true, teks: dasar, nilai: r.nilai };
  const bulat = r.nilai.replace(/^-/, '').split('.')[0] ?? '0';
  return { ok: true, teks: `${dasar} (dibaca ${terbilang(bulat)}; untuk desimal pakai koma)`, nilai: r.nilai };
}

/**
 * String desimal bertitik → tampilan Indonesia ('1234.500' → '1.234,5').
 * @param {string | number | bigint | null | undefined} desimal
 * @param {{ maksDesimal?: number, minDesimal?: number }} [o]
 */
export function formatAngka(desimal, o = {}) {
  if (desimal === null || desimal === undefined || desimal === '') return '–';
  const s = String(desimal);
  if (!adalahDesimal(s)) return s;
  const maks = o.maksDesimal ?? SKALA_JUMLAH;
  const x = bulatkan(urai(s), maks);
  const t = tulis(x);
  const negatif = t.startsWith('-');
  const [bulat = '0', pecahanPenuh = ''] = (negatif ? t.slice(1) : t).split('.');
  let pecahan = pecahanPenuh.replace(/0+$/, '');
  const min = o.minDesimal ?? 0;
  while (pecahan.length < min) pecahan += '0';
  const ribuan = bulat.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negatif ? '−' : ''}${ribuan}${pecahan ? `,${pecahan}` : ''}`;
}

/**
 * Rupiah bulat ('1234567' → 'Rp 1.234.567').
 * @param {string | number | bigint | null | undefined} rp
 */
export function formatRupiah(rp) {
  if (rp === null || rp === undefined || rp === '') return '–';
  return `Rp ${formatAngka(String(rp), { maksDesimal: 0 })}`;
}

/**
 * Jumlah + satuan untuk tampilan ('1500.000', 'g' → '1.500 g').
 * @param {string | null | undefined} desimal
 * @param {string | null | undefined} satuan
 */
export function formatJumlah(desimal, satuan) {
  const a = formatAngka(desimal);
  return satuan && a !== '–' ? `${a} ${satuan}` : a;
}
