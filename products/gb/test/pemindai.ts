import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Pemindai I3a (V2 kriteria 2): token utuh terlarang di kode produk/paket/db.
 * Kata disusun dari potongan agar berkas ini sendiri tidak memuat token utuh.
 */
export const KATA_TERLARANG: readonly string[] = [
  ['a', 'kt'], ['a', 'kuntansi'], ['a', 'kuntan'], ['acc', 'ounting'], ['jour', 'nal'], ['jur', 'nal'], ['terjur', 'nal'], ['a', 'kun'],
].map((p) => p.join(''));

const LEWATI = new Set(['node_modules', 'dist', '.omc', '.git', '.sandbox-data']);

/** Token = deret alfanumerik; snake_case dan camelCase dipecah. */
export function token(teks: string): string[] {
  return teks
    .split(/[^A-Za-z0-9]+/)
    .flatMap((t) => t.split(/(?<=[a-z0-9])(?=[A-Z])/))
    .filter(Boolean)
    .map((t) => t.toLowerCase());
}

export interface Temuan {
  berkas: string;
  baris: number;
  kata: string;
}

export function pindai(akar: string, dasar = akar): Temuan[] {
  const temuan: Temuan[] = [];
  const terlarang = new Set(KATA_TERLARANG);
  const jalan = (dir: string) => {
    for (const nama of readdirSync(dir)) {
      if (LEWATI.has(nama)) continue;
      const jalur = join(dir, nama);
      if (statSync(jalur).isDirectory()) {
        jalan(jalur);
        continue;
      }
      readFileSync(jalur, 'utf8').split('\n').forEach((isi, i) => {
        for (const t of token(isi)) {
          if (terlarang.has(t)) temuan.push({ berkas: relative(dasar, jalur), baris: i + 1, kata: t });
        }
      });
    }
  };
  jalan(akar);
  return temuan;
}
