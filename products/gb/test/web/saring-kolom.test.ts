/**
 * Uji enumeratif saring nilai SG: setiap kolom basis data yang tampak bernilai Rupiah/harga
 * harus tertangkap `kunciTerlarang`, kecuali daftar terima yang tertulis di sini. Kolom Rp baru
 * dengan nama lain (mis. `biaya_rp`, `ongkos`) membuat uji ini gagal sampai serializer atau
 * daftar diperbarui dengan sadar.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import type { Db } from '../../src/db/db.ts';
import { kunciTerlarang } from '../../src/web/saring.ts';
import { siapkanDb } from '../db/bantu.ts';

/**
 * Diketahui bernilai uang tetapi TIDAK disaring (menunggu keputusan user, catatan tinjauan butir 17/J):
 * `batas_persetujuan.nilai` = ambang Rupiah persetujuan (atau hari untuk `verifikasi_hari`), tampil di
 * `GET /induk/batas` untuk SG.
 */
const DITERIMA = new Set(['batas_persetujuan.nilai']);

let db: Db;
let pg: PGlite;
beforeAll(async () => { ({ db, pg } = await siapkanDb({ fixture: false })); });
afterAll(() => pg.close());

describe('saring kolom nilai (enumeratif)', () => {
  it('semua kolom ber-nama uang (…_rp, harga…, nilai…, biaya…, ongkos…, total…) tertangkap kunciTerlarang atau tercatat', async () => {
    const r = await db.query<{ t: string; c: string }>(
      `SELECT c.relname AS t, a.attname AS c FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'gb' AND c.relkind IN ('r', 'p', 'v') AND NOT c.relispartition AND c.relname NOT LIKE 'terbit\_%' AND a.attnum > 0 AND NOT a.attisdropped
         AND a.attname ~ '(_rp$|^harga|^nilai|^biaya|^ongkos|^total|_harga|_nilai|_biaya)'`);
    expect(r.rows.length).toBeGreaterThan(5);
    const lolos = r.rows.filter((x) => !kunciTerlarang(x.c) && !DITERIMA.has(`${x.t}.${x.c}`)).map((x) => `${x.t}.${x.c}`);
    expect(lolos).toEqual([]);
    // daftar terima tidak basi: setiap entri masih kolom nyata
    for (const d of DITERIMA) expect(r.rows.map((x) => `${x.t}.${x.c}`), d).toContain(d);
  });
});
