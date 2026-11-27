/**
 * G-S20 dan G-S21 (GB.md 8(c)): hak database peran aplikasi dan pembaca terbitan.
 * Ekspektasi dari tabel skenario: UPDATE/DELETE/TRUNCATE pada tabel dokumen dan buku
 * mutasi ditolak 42501; peran GB tidak bisa SELECT skema `pos`; `pembaca_terbitan`
 * tidak bisa SELECT tabel dasar atau kolom hash sandi; kontrak terbitan tanpa kolom
 * sandi/data pribadi. Hak diperiksa lewat percobaan nyata dan lewat katalog.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/db.ts';
import { harapGalat, sebagai, siapkanDb } from './bantu.ts';

let db: Db;
let tutup: () => Promise<void>;

beforeAll(async () => {
  const s = await siapkanDb({ fixture: true });
  db = s.db;
  tutup = () => s.pg.close();
});
afterAll(() => tutup());

async function sidikIsi(tabel: string, kolom: string): Promise<{ n: string; h: string }> {
  return (await db.query<{ n: string; h: string }>(
    `SELECT count(*)::text n, coalesce(md5(string_agg(${kolom}::text, '|' ORDER BY ${kolom}::text)), '') h FROM gb.${tabel}`)).rows[0]!;
}

describe('G-S20: tabel dokumen dan buku mutasi lewat peran aplikasi', () => {
  const sasaran: Array<{ tabel: string; kolom: string; ubah: string }> = [
    { tabel: 'dokumen', kolom: 'uuid', ubah: 'UPDATE gb.dokumen SET nomor = nomor + 1' },
    { tabel: 'buku_mutasi', kolom: 'mutasi_id', ubah: 'UPDATE gb.buku_mutasi SET jumlah = jumlah * 2' },
    { tabel: 'riwayat_status', kolom: 'id', ubah: "UPDATE gb.riwayat_status SET status = 'diubah'" },
    { tabel: 'audit_log', kolom: 'id', ubah: "UPDATE gb.audit_log SET hasil = 'diubah'" },
  ];

  it('G-S20: UPDATE ditolak 42501 pada dokumen dan buku_mutasi (juga riwayat_status, audit_log), isi tidak berubah', async () => {
    await db.query("INSERT INTO gb.audit_log (pengguna_id, aksi, objek, hasil) VALUES ('kg1', 'uji', 'g-s20', 'diizinkan')");
    const sebelum = await Promise.all(sasaran.map((s) => sidikIsi(s.tabel, s.kolom)));
    for (const s of sebelum) expect(Number(s.n)).toBeGreaterThan(0);
    await sebagai(db, 'gb_app', async () => {
      for (const s of sasaran) {
        await harapGalat(db.query(s.ubah), '42501');
        await harapGalat(db.query(`${s.ubah} WHERE false`), '42501'); // hak diperiksa sebelum baris dipilih
      }
    });
    expect(await Promise.all(sasaran.map((s) => sidikIsi(s.tabel, s.kolom)))).toEqual(sebelum);
  });

  it('G-S20: DELETE ditolak 42501 pada dokumen dan buku_mutasi, isi tidak berubah', async () => {
    const sebelum = await Promise.all(sasaran.map((s) => sidikIsi(s.tabel, s.kolom)));
    await sebagai(db, 'gb_app', async () => {
      for (const s of sasaran) {
        await harapGalat(db.query(`DELETE FROM gb.${s.tabel}`), '42501');
        await harapGalat(db.query(`DELETE FROM gb.${s.tabel} WHERE false`), '42501');
      }
    });
    expect(await Promise.all(sasaran.map((s) => sidikIsi(s.tabel, s.kolom)))).toEqual(sebelum);
  });

  it('G-S20: TRUNCATE ditolak 42501 pada dokumen dan buku_mutasi (juga dengan CASCADE), isi tidak berubah', async () => {
    const sebelum = await Promise.all(sasaran.map((s) => sidikIsi(s.tabel, s.kolom)));
    await sebagai(db, 'gb_app', async () => {
      for (const s of sasaran) {
        await harapGalat(db.query(`TRUNCATE gb.${s.tabel}`), '42501');
        await harapGalat(db.query(`TRUNCATE gb.${s.tabel} CASCADE`), '42501');
      }
    });
    expect(await Promise.all(sasaran.map((s) => sidikIsi(s.tabel, s.kolom)))).toEqual(sebelum);
  });

  it('G-S20: katalog hak: gb_app tidak punya UPDATE/DELETE/TRUNCATE pada tabel itu; INSERT dan SELECT tetap ada (kontrol positif)', async () => {
    for (const s of sasaran) {
      for (const hak of ['UPDATE', 'DELETE', 'TRUNCATE']) {
        const r = await db.query<{ ada: boolean }>('SELECT has_table_privilege(\'gb_app\', $1, $2) ada', [`gb.${s.tabel}`, hak]);
        expect(r.rows[0]!.ada, `${hak} ${s.tabel}`).toBe(false);
      }
      for (const hak of ['SELECT', 'INSERT']) {
        const r = await db.query<{ ada: boolean }>('SELECT has_table_privilege(\'gb_app\', $1, $2) ada', [`gb.${s.tabel}`, hak]);
        expect(r.rows[0]!.ada, `${hak} ${s.tabel}`).toBe(true);
      }
    }
  });
});

describe('G-S21: peran GB dan skema pos; pembaca_terbitan dan tabel dasar', () => {
  beforeAll(async () => {
    // skema pos milik aplikasi lain di klaster yang sama (GB tidak boleh membacanya)
    await db.exec('CREATE SCHEMA pos');
    await db.exec('CREATE TABLE pos.penjualan (id int PRIMARY KEY, total bigint NOT NULL)');
    await db.exec('INSERT INTO pos.penjualan VALUES (1, 100000)');
  });
  afterAll(async () => {
    await db.exec('DROP SCHEMA pos CASCADE');
  });

  for (const peran of ['gb_app', 'pembaca_terbitan']) {
    it(`G-S21: ${peran} tidak bisa SELECT skema pos (42501), dan tidak punya USAGE pada skema selain gb`, async () => {
      await sebagai(db, peran, async () => {
        await harapGalat(db.query('SELECT * FROM pos.penjualan'), '42501');
        await harapGalat(db.query('SELECT total FROM pos.penjualan WHERE false'), '42501');
        await harapGalat(db.query('INSERT INTO pos.penjualan VALUES (2, 1)'), '42501');
      });
      const r = await db.query<{ nspname: string }>(
        `SELECT nspname FROM pg_namespace
         WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'public', 'gb') AND nspname NOT LIKE 'pg\\_%'
           AND (has_schema_privilege($1, oid, 'USAGE') OR has_schema_privilege($1, oid, 'CREATE'))`, [peran]);
      expect(r.rows).toEqual([]);
      expect((await db.query('SELECT count(*)::int n FROM pos.penjualan')).rows).toEqual([{ n: 1 }]); // pemilik: isi utuh
    });
  }

  it('G-S21: pembaca_terbitan tidak bisa SELECT tabel dasar, termasuk kolom hash sandi pengguna', async () => {
    await sebagai(db, 'pembaca_terbitan', async () => {
      await harapGalat(db.query('SELECT hash_sandi FROM gb.pengguna_gb'), '42501');
      await harapGalat(db.query('SELECT * FROM gb.pengguna_gb'), '42501');
      await harapGalat(db.query('SELECT 1 FROM gb.pengguna_peran'), '42501');
      await harapGalat(db.query('SELECT 1 FROM gb.sesi_web'), '42501');
      await harapGalat(db.query('SELECT 1 FROM gb.token_mitra'), '42501');
      for (const tabel of ['dokumen', 'buku_mutasi', 'lot', 'saldo_lot', 'audit_log']) {
        await harapGalat(db.query(`SELECT 1 FROM gb.${tabel} LIMIT 1`), '42501');
      }
    });
    const kolom = await db.query<{ ada: boolean }>("SELECT has_column_privilege('pembaca_terbitan', 'gb.pengguna_gb', 'hash_sandi', 'SELECT') ada");
    expect(kolom.rows[0]!.ada).toBe(false);
  });

  it('G-S21: tidak ada hak SELECT pembaca_terbitan pada tabel dasar mana pun di gb (katalog)', async () => {
    const r = await db.query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'gb' AND c.relkind IN ('r', 'p')
         AND (has_table_privilege('pembaca_terbitan', c.oid, 'SELECT')
              OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                         AND has_column_privilege('pembaca_terbitan', c.oid, a.attnum, 'SELECT')))`);
    expect(r.rows).toEqual([]);
  });

  it('G-S21: kontrak terbitan tanpa kolom sandi/PIN/data pribadi dan tanpa turunan dari tabel pengguna, sesi, atau token', async () => {
    const kolom = await db.query<{ view: string; kolom: string }>(
      `SELECT c.relname view, a.attname kolom FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       WHERE n.nspname = 'gb' AND c.relkind = 'v' AND c.relname LIKE 'terbit\\_%'`);
    expect(kolom.rows.length).toBeGreaterThan(200);
    const terlarang = /(^|_)(hash|sandi|pin|password|token|email|telepon|hp|nik|npwp_pribadi)(_|$)|^pengguna|^oleh$|_oleh$/;
    expect(kolom.rows.filter((x) => terlarang.test(x.kolom)).map((x) => `${x.view}.${x.kolom}`)).toEqual([]);

    const turunan = await db.query<{ view: string; tabel: string }>(
      `SELECT DISTINCT v.relname view, t.relname tabel FROM pg_class v JOIN pg_namespace n ON n.oid = v.relnamespace
       JOIN pg_rewrite rw ON rw.ev_class = v.oid
       JOIN pg_depend d ON d.objid = rw.oid AND d.classid = 'pg_rewrite'::regclass AND d.refclassid = 'pg_class'::regclass
       JOIN pg_class t ON t.oid = d.refobjid
       WHERE n.nspname = 'gb' AND v.relkind = 'v' AND v.relname LIKE 'terbit\\_%'
         AND t.relname IN ('pengguna_gb', 'pengguna_peran', 'sesi_web', 'token_mitra', 'audit_log')`);
    expect(turunan.rows).toEqual([]);
  });
});
