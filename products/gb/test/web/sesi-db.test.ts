/**
 * `PenyimpanSesiDb` (tabel `gb.sesi_web`, migrasi 0010) sebagai `gb_app`: hanya sha256
 * token tersimpan, kedaluwarsa tidak terbaca dan dibersihkan, cabut sesi lain, hak minimum.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bersihkanSesi } from '../../src/pekerja/tugas.ts';
import { PenyimpanSesiDb, kunciToken, tokenBaru } from '../../src/web/sesi.ts';
import { harapGalat } from '../db/bantu.ts';
import { siapkan, type Lingkungan } from '../layanan/bantu.ts';

let e: Lingkungan;
let kini = Date.parse('2031-03-25T03:00:00Z');
beforeAll(async () => { e = await siapkan(); });
afterAll(() => e.tutup());

describe('PenyimpanSesiDb', () => {
  it('simpan/ambil/hapus; token mentah tidak tersimpan; kedaluwarsa → null; bersihkan; cabutSemuaKecuali', async () => {
    const s = new PenyimpanSesiDb(e.db, () => kini);
    const t1 = tokenBaru(), t2 = tokenBaru(), t3 = tokenBaru();
    const k1 = kunciToken(t1), k2 = kunciToken(t2), k3 = kunciToken(t3);
    await s.simpan(k1, { pengguna_id: 'sg1', dibuat_pada: kini, kedaluwarsa_pada: kini + 60_000 });
    await s.simpan(k2, { pengguna_id: 'sg1', dibuat_pada: kini, kedaluwarsa_pada: kini + 120_000 });
    await s.simpan(k3, { pengguna_id: 'kg1', dibuat_pada: kini, kedaluwarsa_pada: kini + 60_000 });
    expect(await s.ambil(k1)).toEqual({ pengguna_id: 'sg1', dibuat_pada: kini, kedaluwarsa_pada: kini + 60_000 });
    const isi = JSON.stringify((await e.db.query('SELECT * FROM gb.sesi_web')).rows);
    for (const t of [t1, t2, t3]) expect(isi).not.toContain(t);

    expect(await s.cabutSemuaKecuali('sg1', k1)).toBe(1);
    expect(await s.ambil(k2)).toBeNull();
    expect(await s.ambil(k1)).not.toBeNull();
    expect(await s.ambil(k3)).not.toBeNull();

    kini += 60_000;
    expect(await s.ambil(k1)).toBeNull(); // kedaluwarsa tepat di batas
    expect(await bersihkanSesi({ ...e.k, jam: () => new Date(kini) })).toBe(2);
    expect((await e.db.query('SELECT 1 FROM gb.sesi_web')).rows).toEqual([]);

    await s.simpan(k1, { pengguna_id: 'sg1', dibuat_pada: kini, kedaluwarsa_pada: kini + 1 });
    await s.hapus(k1);
    expect(await s.ambil(k1)).toBeNull();
  });

  it('hak gb_app: tanpa UPDATE/TRUNCATE; kunci harus sha256 hex; pengguna harus ada', async () => {
    await harapGalat(e.db.query("UPDATE gb.sesi_web SET pengguna_id = 'ow1'"), '42501');
    await harapGalat(e.db.query('TRUNCATE gb.sesi_web'), '42501');
    const s = new PenyimpanSesiDb(e.db, () => kini);
    await expect(s.simpan('token-mentah', { pengguna_id: 'sg1', dibuat_pada: kini, kedaluwarsa_pada: kini + 1 })).rejects.toMatchObject({ code: '23514' });
    await expect(s.simpan(kunciToken('x'), { pengguna_id: 'tidak-ada', dibuat_pada: kini, kedaluwarsa_pada: kini + 1 })).rejects.toMatchObject({ code: '23503' });
    const pub = await e.pemilik((db) => db.query<{ p: boolean }>("SELECT has_table_privilege('public', 'gb.sesi_web', 'SELECT') AS p"));
    expect(pub.rows[0]!.p).toBe(false);
  });
});
