/**
 * Parser dan penulis CSV kecil (UTF-8, pemisah koma, kutip standar RFC 4180).
 * Tanpa dependensi. Nomor baris = nomor baris fisik tempat catatan dimulai
 * (baris 1 = header), supaya laporan pemeriksaan menunjuk baris yang sama
 * dengan yang terlihat di lembar kerja.
 */

export interface BarisCsv {
  nomor: number;
  sel: string[];
}

/** Berkas tidak bisa diurai sebagai CSV (kutip rusak). */
export class GalatCsv extends Error {
  constructor(
    readonly baris: number,
    pesan: string,
  ) {
    super(pesan);
  }
}

/**
 * Uraikan CSV menjadi catatan. BOM di awal dibuang; akhir baris `\n`, `\r\n`,
 * atau `\r`; baris yang seluruh selnya kosong dilewati.
 */
export function uraiCsv(teks: string): BarisCsv[] {
  const t = teks.charCodeAt(0) === 0xfeff ? teks.slice(1) : teks;
  const hasil: BarisCsv[] = [];
  let sel: string[] = [];
  let nilai = '';
  let dalamKutip = false;
  let pernahKutip = false;
  let setelahKutip = false;
  let baris = 1;
  let awal = 1;

  const akhiriSel = () => {
    sel.push(nilai);
    nilai = '';
    pernahKutip = false;
    setelahKutip = false;
  };
  const akhiriCatatan = () => {
    akhiriSel();
    if (sel.some((c) => c.trim() !== '')) hasil.push({ nomor: awal, sel });
    sel = [];
  };

  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (dalamKutip) {
      if (c === '"') {
        if (t[i + 1] === '"') {
          nilai += '"';
          i++;
        } else {
          dalamKutip = false;
          setelahKutip = true;
        }
      } else {
        if (c === '\n') baris++;
        nilai += c;
      }
      continue;
    }
    if (c === ',') {
      akhiriSel();
      continue;
    }
    if (c === '\r' || c === '\n') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      akhiriCatatan();
      baris++;
      awal = baris;
      continue;
    }
    if (setelahKutip) {
      if (c === ' ' || c === '\t') continue;
      throw new GalatCsv(baris, 'ada karakter setelah tanda kutip penutup sel');
    }
    if (c === '"') {
      if (pernahKutip || nilai.trim() !== '') {
        throw new GalatCsv(baris, 'tanda kutip di tengah sel; bungkus seluruh sel dengan kutip dan gandakan kutip di dalamnya');
      }
      nilai = '';
      dalamKutip = true;
      pernahKutip = true;
      continue;
    }
    nilai += c;
  }
  if (dalamKutip) throw new GalatCsv(awal, 'tanda kutip pembuka tidak punya penutup');
  if (nilai !== '' || sel.length > 0 || pernahKutip) akhiriCatatan();
  return hasil;
}

/** Tulis CSV (akhir baris CRLF, tanpa BOM); sel dikutip bila perlu. */
export function tulisCsv(baris: ReadonlyArray<ReadonlyArray<string>>): string {
  const sel = (s: string) => (/[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return baris.map((r) => r.map(sel).join(',')).join('\r\n') + '\r\n';
}
