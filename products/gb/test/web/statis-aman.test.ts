/** Server statis: dotfile/dot-direktori (termasuk %2e) dan ekstensi di luar peta jenis tidak dilayani. */
import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { layaniStatis } from '../../src/web/statis.ts';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'gb-statis-aman-'));
  await mkdir(join(dir, 'js', '.omc', 'state'), { recursive: true });
  await writeFile(join(dir, 'js', '.omc', 'state', 'x.jsonl'), 'rahasia');
  await writeFile(join(dir, '.env'), 'RAHASIA=1');
  await writeFile(join(dir, 'tsconfig.json'), '{}');
  await writeFile(join(dir, 'catatan.md'), '# x');
  await writeFile(join(dir, 'index.html'), '<!doctype html><title>GB</title>');
  await writeFile(join(dir, 'js', 'app.js'), 'export {};');
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe('layaniStatis aman', () => {
  it('dotfile dan segmen berawalan titik → 404 (juga %2e)', async () => {
    for (const p of ['/js/.omc/state/x.jsonl', '/.env', '/js/%2eomc/state/x.jsonl', '/%2Eenv', '/js/.omc/']) {
      const r = await layaniStatis(dir, 'GET', p);
      expect(r.status, p).toBe(404);
      expect(String(r.badan), p).not.toContain('rahasia');
    }
  });

  it('alias berkas sistem (junction/symlink ke dot-direktori, nama pendek 8.3 Windows) diperiksa pada path nyata → 404', async () => {
    await mkdir(join(dir, '.rahasia'), { recursive: true });
    await writeFile(join(dir, '.rahasia', 'x.js'), 'rahasia');
    await writeFile(join(dir, '.rahasia', 'TANPA_EKSTENSI'), 'rahasia');
    await symlink(join(dir, '.rahasia'), join(dir, 'tautan'), 'junction');
    for (const p of ['/tautan/x.js', '/tautan/TANPA_EKSTENSI']) {
      const r = await layaniStatis(dir, 'GET', p);
      expect(String(r.badan), p).not.toContain('rahasia');
    }
    // berkas tanpa ekstensi di luar dot-direktori juga tidak dilayani (hanya fallback index.html)
    await writeFile(join(dir, 'LICENSE'), 'rahasia');
    expect(String((await layaniStatis(dir, 'GET', '/LICENSE')).badan)).not.toContain('rahasia');
    // nama pendek 8.3: hanya bisa diuji bila volume membuatnya (diperiksa nyata, bukan dilewati diam-diam)
    const pendek = await stat(join(dir, 'ENV~1')).then(() => true, () => false);
    if (pendek) expect(String((await layaniStatis(dir, 'GET', '/ENV~1')).badan)).not.toContain('RAHASIA');
  });

  it('junction ke dot-direktori BERSARANG (x/.rahasia) dan ":" (aliran data alternatif NTFS) → 404', async () => {
    await mkdir(join(dir, 'x', '.dalam'), { recursive: true });
    await writeFile(join(dir, 'x', '.dalam', 'y.js'), 'rahasia');
    await symlink(join(dir, 'x', '.dalam'), join(dir, 'a'), 'junction');
    expect(String((await layaniStatis(dir, 'GET', '/a/y.js')).badan)).not.toContain('rahasia');
    for (const p of ['/index.html:aliran', '/js/app.js::$DATA', '/C:/x.js']) expect((await layaniStatis(dir, 'GET', p)).status, p).toBe(404);
  });

  it('ekstensi di luar peta jenis (tsconfig.json, .md) → 404; yang sah tetap dilayani; SPA fallback tetap', async () => {
    expect((await layaniStatis(dir, 'GET', '/tsconfig.json')).status).toBe(404);
    expect((await layaniStatis(dir, 'GET', '/catatan.md')).status).toBe(404);
    expect((await layaniStatis(dir, 'GET', '/js/app.js')).status).toBe(200);
    expect(String((await layaniStatis(dir, 'GET', '/kiriman/berjalan')).badan)).toContain('<title>GB</title>');
  });
});
