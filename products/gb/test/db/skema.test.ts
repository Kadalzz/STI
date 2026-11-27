import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JENIS_DOKUMEN_GB, JENIS_MUTASI_GB, pasanganM5, tabelKepala } from '@sti/kontrak-dokumen';
import type { Db } from '../../src/db/db.ts';
import { daftarMigrasi, DIREKTORI_MIGRASI_GB, terapkanMigrasi } from '../../src/db/migrasi.ts';
import { siapkanDb } from './bantu.ts';

let db: Db;
let tutup: () => Promise<void>;

beforeAll(async () => {
  const s = await siapkanDb();
  db = s.db;
  tutup = () => s.pg.close();
});
afterAll(() => tutup());

/** Tabel dasar (bukan partisi) di skema gb. */
async function tabelGb(): Promise<string[]> {
  const r = await db.query<{ relname: string }>(
    `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'gb' AND c.relkind IN ('r', 'p') AND NOT c.relispartition ORDER BY 1`,
  );
  return r.rows.map((x) => x.relname);
}

describe('katalog skema (kriteria 1; GB-RINCI 10 tugas 1)', () => {
  it('skema aplikasi persis gb; public tanpa objek', async () => {
    const r = await db.query<{ nspname: string }>(
      `SELECT nspname FROM pg_namespace
       WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'public') AND nspname NOT LIKE 'pg\\_%' ORDER BY 1`,
    );
    expect(r.rows.map((x) => x.nspname)).toEqual(['gb']);
    const publik = await db.query(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'`,
    );
    expect(publik.rows).toEqual([]);
  });

  it('setiap jenis dokumen kontrak punya tabel kepala dengan FK bertipe (uuid, jenis) → dokumen', async () => {
    for (const jenis of JENIS_DOKUMEN_GB) {
      const tabel = tabelKepala(jenis);
      const fk = await db.query<{ def: string }>(
        `SELECT pg_get_constraintdef(oid) def FROM pg_constraint
         WHERE conrelid = $1::regclass AND contype = 'f' AND confrelid = 'gb.dokumen'::regclass`,
        [`gb.${tabel}`],
      );
      expect(fk.rows.map((x) => x.def), tabel).toContain('FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen(uuid, jenis)');
      const chk = await db.query<{ def: string }>(
        `SELECT pg_get_constraintdef(oid) def FROM pg_constraint WHERE conrelid = $1::regclass AND contype = 'c'`,
        [`gb.${tabel}`],
      );
      expect(chk.rows.map((x) => x.def).join(' '), tabel).toContain(`'${jenis}'::text`);
    }
  });

  it('CHECK jenis di dokumen dan buku_mutasi = daftar kontrak-dokumen; M5 = tabel jenis_dokumen_mutasi', async () => {
    const def = async (tabel: string, kolom: string) => {
      const r = await db.query<{ def: string }>(
        `SELECT pg_get_constraintdef(c.oid) def FROM pg_constraint c
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
         WHERE c.conrelid = $1::regclass AND c.contype = 'c' AND a.attname = $2`,
        [tabel, kolom],
      );
      return [...(r.rows[0]?.def ?? '').matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]).sort();
    };
    expect(await def('gb.dokumen', 'jenis')).toEqual([...JENIS_DOKUMEN_GB].sort());
    expect(await def('gb.jenis_dokumen_mutasi', 'jenis_mutasi')).toEqual([...JENIS_MUTASI_GB].sort());
    const m5 = await db.query<{ jenis_dokumen: string; jenis_mutasi: string }>(
      'SELECT jenis_dokumen, jenis_mutasi FROM gb.jenis_dokumen_mutasi',
    );
    const diDb = m5.rows.map((r) => `${r.jenis_dokumen}/${r.jenis_mutasi}`).sort();
    expect(diDb).toEqual(pasanganM5().map(([d, m]) => `${d}/${m}`).sort());
  });

  it('setiap kolom *_uuid ber-FK (langsung atau lewat kepala) kecuali pengecualian tertulis', async () => {
    const r = await db.query<{ tabel: string; kolom: string; ada_fk: boolean }>(
      `SELECT c.relname tabel, a.attname kolom,
              EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'f' AND a.attnum = ANY (k.conkey)) ada_fk
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'gb' AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND a.attnum > 0 AND NOT a.attisdropped
         AND a.attname LIKE '%\\_uuid'`,
    );
    // kotak_masuk.dokumen_uuid: dokumen belum ada selama menunggu_asal (GB-RINCI 3.5).
    const pengecualian = new Set(['kotak_masuk.dokumen_uuid']);
    const tanpaFk = r.rows.filter((x) => !x.ada_fk).map((x) => `${x.tabel}.${x.kolom}`).filter((x) => !pengecualian.has(x));
    expect(tanpaFk).toEqual([]);
    expect(r.rows.length).toBeGreaterThan(30);
  });

  it('tidak ada indeks unik "satu aktif per induk" (3(e))', async () => {
    const r = await db.query<{ tabel: string; kolom: string[] }>(
      `SELECT c.relname tabel, array_agg(a.attname ORDER BY a.attname)::text[] kolom
       FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY (i.indkey)
       WHERE n.nspname = 'gb' AND i.indisunique
       GROUP BY i.indexrelid, c.relname`,
    );
    const diizinkan = new Set([
      'dokumen:uuid', 'dokumen:jenis,uuid', 'dokumen:membalik_uuid', 'kotak_keluar:dokumen_uuid',
      'kotak_masuk:dokumen_uuid,pengirim', 'satuan_konversi:dokumen_uuid,satuan_id', 'breakdown:dimensi,uuid',
    ]);
    const curiga = r.rows
      .filter((x) => x.kolom.some((k) => k.endsWith('_uuid') || k === 'uuid'))
      .map((x) => `${x.tabel}:${x.kolom.join(',')}`)
      .filter((x) => !diizinkan.has(x) && !/:uuid$/.test(x) && !/:baris,dokumen_uuid$/.test(x));
    expect(curiga).toEqual([]);
  });

  it('setiap tabel punya PRIMARY KEY', async () => {
    const r = await db.query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'gb' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
         AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'p')`,
    );
    expect(r.rows).toEqual([]);
  });

  it('tabel dokumen, data induk, buku mutasi, riwayat, audit punya trigger append-only ENABLE ALWAYS', async () => {
    const bukanDokumen = new Set([
      'migrasi_terpasang', 'saldo_lot', 'penghitung_nomor', 'kotak_keluar', 'kotak_masuk', 'epoch_mitra', 'token_mitra',
      'pekerjaan', 'unggah_tertunda', 'draf', 'pengguna_gb', 'sesi_web', 'epoch_penerima',
    ]);
    for (const t of await tabelGb()) {
      if (bukanDokumen.has(t)) continue;
      const r = await db.query<{ tgname: string; tgenabled: string }>(
        `SELECT tgname, tgenabled FROM pg_trigger WHERE tgrelid = $1::regclass AND tgname IN ('z_tolak_ubah', 'z_tolak_truncate') ORDER BY 1`,
        [`gb.${t}`],
      );
      expect(r.rows, t).toEqual([{ tgname: 'z_tolak_truncate', tgenabled: 'A' }, { tgname: 'z_tolak_ubah', tgenabled: 'A' }]);
    }
  });

  it('setiap fungsi SECURITY DEFINER memakai search_path = gb, pg_temp (9.4 baris 5)', async () => {
    const r = await db.query<{ proname: string; proconfig: string[] | null }>(
      `SELECT p.proname, p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'gb' AND p.prosecdef ORDER BY 1`,
    );
    expect(r.rows.map((x) => x.proname)).toEqual(['isi_terbitan', 'terapkan_mutasi']);
    for (const f of r.rows) expect(f.proconfig, f.proname).toEqual(['search_path=gb, pg_temp']);
  });

  it('tidak ada fungsi gb yang bisa dieksekusi PUBLIC atau gb_app', async () => {
    const r = await db.query<{ proname: string }>(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'gb' AND (has_function_privilege('gb_app', p.oid, 'EXECUTE')
         OR has_function_privilege('pembaca_terbitan', p.oid, 'EXECUTE'))`,
    );
    expect(r.rows).toEqual([]);
  });

  it('migrasi idempoten: runner tidak memasang ulang; setiap berkas bisa dieksekusi ulang', async () => {
    expect(await terapkanMigrasi(db)).toEqual([]);
    for (const berkas of daftarMigrasi()) {
      await db.transaksi((tx) => tx.exec(readFileSync(join(DIREKTORI_MIGRASI_GB, berkas), 'utf8')));
    }
    expect(daftarMigrasi()[0]).toBe('0001_skema_peran_fungsi.sql');
    const r = await db.query<{ n: string }>('SELECT count(*)::text n FROM gb.migrasi_terpasang');
    expect(Number(r.rows[0]!.n)).toBe(daftarMigrasi().length);
  });
});
