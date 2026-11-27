import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

/** Penyimpan berkas bucket (tanda_batas, epoch). Bisa diganti; implementasi uji di memori. */
export interface Penyimpan {
  tulis(kunci: string, isi: string): Promise<void>;
  baca(kunci: string): Promise<string | null>;
  daftar(prefiks: string): Promise<string[]>;
}

export class PenyimpanMemori implements Penyimpan {
  readonly isi = new Map<string, string>();
  mati = false;
  async tulis(kunci: string, isi: string): Promise<void> {
    if (this.mati) throw new Error('bucket mati');
    this.isi.set(kunci, isi);
  }
  async baca(kunci: string): Promise<string | null> {
    if (this.mati) throw new Error('bucket mati');
    return this.isi.get(kunci) ?? null;
  }
  async daftar(prefiks: string): Promise<string[]> {
    if (this.mati) throw new Error('bucket mati');
    return [...this.isi.keys()].filter((k) => k.startsWith(prefiks)).sort();
  }
}

/** Segmen kunci yang aman: huruf, angka, `.`, `_`, `-`; bukan `.`/`..`. */
const SEGMEN_AMAN = /^[A-Za-z0-9._-]{1,200}$/;

/**
 * Bucket di disk lokal (`GB_DIREKTORI_BERKAS`). Kunci = path relatif ber-`/` (mis.
 * `tanda-batas/gb/terbaru.json`, `epoch/2.json`, `berkas/<uuid>`). Aman path traversal:
 * setiap segmen dicek pola ketat (tanpa `..`, `\`, `:`, absolut, NUL), lalu path hasil
 * `resolve` wajib di bawah akar. Tulis atomik: berkas sementara lalu `rename`.
 */
export class PenyimpanBerkasLokal implements Penyimpan {
  readonly akar: string;
  constructor(direktori: string) {
    this.akar = resolve(direktori);
  }

  /** Kunci → path absolut di bawah akar; kunci tidak sah → galat (tidak pernah menyentuh disk). */
  path(kunci: string): string {
    const segmen = kunci.split('/');
    if (!segmen.length || !segmen.every((s) => SEGMEN_AMAN.test(s) && s !== '.' && s !== '..')) throw new Error(`kunci bucket tidak sah: ${JSON.stringify(kunci)}`);
    const p = resolve(this.akar, ...segmen);
    const rel = relative(this.akar, p);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`kunci bucket di luar direktori: ${JSON.stringify(kunci)}`);
    return p;
  }

  async tulis(kunci: string, isi: string): Promise<void> {
    const p = this.path(kunci);
    await mkdir(dirname(p), { recursive: true });
    const sementara = `${p}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(sementara, isi, 'utf8');
    try {
      await rename(sementara, p);
    } catch (e) {
      await rm(sementara, { force: true });
      throw e;
    }
  }

  async baca(kunci: string): Promise<string | null> {
    try {
      return await readFile(this.path(kunci), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }

  async daftar(prefiks: string): Promise<string[]> {
    const hasil: string[] = [];
    const jelajah = async (dir: string, awalan: string): Promise<void> => {
      let isi;
      try {
        isi = await readdir(dir, { withFileTypes: true });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw e;
      }
      for (const d of isi) {
        const kunci = `${awalan}${d.name}`;
        if (d.isDirectory()) await jelajah(join(dir, d.name), `${kunci}/`);
        else if (d.isFile() && !d.name.endsWith('.tmp') && kunci.startsWith(prefiks)) hasil.push(kunci);
      }
    };
    await jelajah(this.akar, '');
    return hasil.sort();
  }
}
