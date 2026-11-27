/** `PenyimpanBerkasLokal`: bucket di disk, aman path traversal, tulis atomik, daftar per prefiks. */
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PenyimpanBerkasLokal } from '../../src/layanan/penyimpan.ts';

let dir: string;
let luar: string;
beforeAll(async () => {
  luar = await mkdtemp(join(tmpdir(), 'gb-bucket-'));
  dir = join(luar, 'bucket');
  await writeFile(join(luar, 'rahasia.txt'), 'jangan terbaca');
});
afterAll(() => rm(luar, { recursive: true, force: true }));

describe('PenyimpanBerkasLokal', () => {
  it('tulis/baca/daftar; tidak ada → null; timpa atomik tanpa sisa .tmp', async () => {
    const p = new PenyimpanBerkasLokal(dir);
    expect(await p.baca('tanda-batas/gb/terbaru.json')).toBeNull();
    expect(await p.daftar('epoch/')).toEqual([]);
    await p.tulis('tanda-batas/gb/terbaru.json', '{"a":1}');
    await p.tulis('tanda-batas/gb/terbaru.json', '{"a":2}');
    await p.tulis('epoch/2.json', '{}');
    await p.tulis('epoch/10.json', '{}');
    await p.tulis('berkas/0b1c', 'aGFp');
    expect(await p.baca('tanda-batas/gb/terbaru.json')).toBe('{"a":2}');
    expect(await p.daftar('epoch/')).toEqual(['epoch/10.json', 'epoch/2.json']);
    expect(await p.daftar('')).toHaveLength(4);
    expect((await readdir(join(dir, 'tanda-batas', 'gb'))).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('kunci tidak sah ditolak sebelum menyentuh disk (path traversal)', async () => {
    const p = new PenyimpanBerkasLokal(dir);
    for (const k of ['../rahasia.txt', 'a/../../rahasia.txt', '/etc/passwd', 'C:\\x', 'a\\..\\..\\rahasia.txt', '..', '.', '', 'a//b', 'a/./b', 'a\0b', '%2e%2e/rahasia.txt'.replace('%2e%2e', '..')]) {
      await expect(p.baca(k), k).rejects.toThrow(/kunci bucket/);
      await expect(p.tulis(k, 'x'), k).rejects.toThrow(/kunci bucket/);
    }
    expect(await p.daftar('../')).toEqual([]);
  });
});
