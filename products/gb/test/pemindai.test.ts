import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KATA_TERLARANG, pindai, token } from './pemindai.ts';

const AKAR = fileURLToPath(new URL('../../../', import.meta.url));

describe('pemindai kata terlarang (I3a)', () => {
  it('products/gb, packages, db bersih', () => {
    for (const bagian of ['products/gb', 'packages', 'db']) {
      expect(pindai(join(AKAR, bagian), AKAR), bagian).toEqual([]);
    }
  });

  it('uji mutasi: token yang ditanam terdeteksi; kata mirip tidak', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pemindai-'));
    try {
      mkdirSync(join(dir, 'sub'));
      const [satu, dua, , , , , , delapan] = KATA_TERLARANG;
      writeFileSync(join(dir, 'aman.sql'), 'SELECT aktif, akuntabel, akunting_x FROM t; -- aktivitas\n');
      writeFileSync(join(dir, 'sub', 'tanam.ts'), `const x = '${satu}';\nconst y_${dua}_z = 1;\nfunction baca${(delapan as string).replace(/^./, (c) => c.toUpperCase())}() {}\n`);
      const temuan = pindai(dir);
      expect(temuan.map((t) => `${t.berkas.replace(/\\/g, '/')}:${t.baris}:${t.kata}`)).toEqual([
        `sub/tanam.ts:1:${satu}`, `sub/tanam.ts:2:${dua}`, `sub/tanam.ts:3:${delapan}`,
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('tokenisasi', () => {
    expect(token('gb.terbit_lot aktifKembali')).toEqual(['gb', 'terbit', 'lot', 'aktif', 'kembali']);
    expect(KATA_TERLARANG).toHaveLength(8);
  });
});
