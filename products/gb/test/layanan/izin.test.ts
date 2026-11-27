/** Matriks izin tertutup GB-RINCI 5.d (tugas 9) dan level persetujuan 3(g). */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GalatLayanan } from '../../src/layanan/galat.ts';
import { MATRIKS_IZIN, levelDiperlukan, memenuhiLevel, periksaIzin, type Aksi, type Pengguna } from '../../src/layanan/izin.ts';

const RINCI = fileURLToPath(new URL('../../../../docs/modul/GB-RINCI.md', import.meta.url));

/** Baris tabel matriks di dokumen: | `aksi` | titik | SG | KG | AP | OW |. */
function matriksDokumen(): Record<string, string[]> {
  const hasil: Record<string, string[]> = {};
  for (const baris of readFileSync(RINCI, 'utf8').split('\n')) {
    const m = /^\| `([a-z_]+\.[a-z_]+)` \| [^|]+ \| ([^|]+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \|$/.exec(baris.trim());
    if (!m) continue;
    hasil[m[1]!] = m.slice(2).map((s) => {
      const t = s.trim();
      return t.startsWith('Y') ? 'Y' : t === '≠' ? 'B' : 'N';
    });
  }
  return hasil;
}

const p = (id: string, peran: string[], aktif = true): Pengguna => ({ pengguna_id: id, peran, aktif, lokasi_id: null });

function kode(f: () => void): string {
  try {
    f();
    return 'OK';
  } catch (e) {
    return (e as GalatLayanan).kode;
  }
}

describe('matriks izin tertutup (5.d)', () => {
  it('setiap baris dokumen ada di matriks kode dengan sel sama, dan sebaliknya (satu aksi satu baris)', () => {
    const dok = matriksDokumen();
    expect(Object.keys(dok).length).toBeGreaterThan(50);
    expect(Object.keys(MATRIKS_IZIN).sort()).toEqual(Object.keys(dok).sort());
    for (const [aksi, sel] of Object.entries(dok)) expect([...MATRIKS_IZIN[aksi as Aksi]], aksi).toEqual(sel);
  });

  it('aksi × peran → kode (G-S19 bagian matriks); ≠ → PEMBUAT_SAMA; nonaktif → IZIN', () => {
    const peran = ['SG', 'KG', 'AP', 'OW'] as const;
    for (const [aksi, sel] of Object.entries(MATRIKS_IZIN)) {
      peran.forEach((r, i) => {
        const u = p('u1', [r]);
        const harap = sel[i] === 'N' ? 'IZIN' : 'OK';
        expect(kode(() => periksaIzin(u, aksi as Aksi, { pembuat: 'lain' })), `${aksi}/${r}`).toBe(harap);
        if (sel[i] === 'B') expect(kode(() => periksaIzin(u, aksi as Aksi, { pembuat: 'u1' }))).toBe('PEMBUAT_SAMA');
      });
    }
    expect(kode(() => periksaIzin(p('x', ['OW'], false), 'stok.lihat'))).toBe('IZIN');
    expect(kode(() => periksaIzin(p('x', ['SYS']), 'stok.lihat'))).toBe('IZIN');
    expect(kode(() => periksaIzin({ ...p('x', ['SG']), lokasi_id: 'GB-02' }, 'stok.lihat', { lokasi_id: 'GB-01' }))).toBe('IZIN');
  });

  it('level = max(matriks, R9); OW memenuhi KG', () => {
    expect(levelDiperlukan('KG', 'tidak')).toBe('KG');
    expect(levelDiperlukan('KG', 'OW')).toBe('OW');
    expect(levelDiperlukan('OW', 'KG')).toBe('OW');
    expect(memenuhiLevel(p('o', ['OW']), 'KG')).toBe(true);
    expect(memenuhiLevel(p('k', ['KG']), 'OW')).toBe(false);
  });
});
