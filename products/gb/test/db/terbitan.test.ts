import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/db.ts';
import { harapGalat, sebagai, siapkanDb, sisipDokumen } from './bantu.ts';

let db: Db;
let tutup: () => Promise<void>;

beforeAll(async () => {
  const s = await siapkanDb({ fixture: true });
  db = s.db;
  tutup = () => s.pg.close();
});
afterAll(() => tutup());

async function viewTerbit(): Promise<string[]> {
  const r = await db.query<{ relname: string }>(
    `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'gb' AND c.relkind = 'v' AND c.relname LIKE 'terbit\\_%' ORDER BY 1`,
  );
  return r.rows.map((x) => x.relname);
}

/** Tabel dasar yang dirujuk aturan view (pg_depend → pg_rewrite). */
async function sumberView(view: string): Promise<string[]> {
  const r = await db.query<{ relname: string }>(
    `SELECT DISTINCT c.relname FROM pg_rewrite rw
     JOIN pg_depend d ON d.objid = rw.oid AND d.classid = 'pg_rewrite'::regclass AND d.refclassid = 'pg_class'::regclass
     JOIN pg_class c ON c.oid = d.refobjid
     WHERE rw.ev_class = $1::regclass AND c.oid <> rw.ev_class AND c.relkind IN ('r', 'p') ORDER BY 1`,
    [`gb.${view}`],
  );
  return r.rows.map((x) => x.relname);
}

const DAFTAR_WAJIB = [
  'bahan', 'satuan_konversi', 'vendor', 'harga_standar', 'outlet', 'id_bahan', 'id_vendor', 'id_outlet', 'satuan',
  'lokasi_gudang', 'zona', 'par_gudang', 'batas_persetujuan', 'porsi_breakdown',
  'po', 'po_item', 'penerimaan', 'penerimaan_item', 'permintaan', 'permintaan_item', 'keputusan_permintaan',
  'keputusan_permintaan_item', 'kiriman', 'kiriman_item', 'terima_kiriman', 'terima_kiriman_item', 'retur', 'retur_item',
  'terima_retur', 'terima_retur_item', 'verifikasi_selisih', 'verifikasi_selisih_item', 'keluar_manual',
  'keluar_manual_item', 'usulan_data', 'breakdown', 'breakdown_asal', 'breakdown_hasil', 'opname', 'opname_item', 'waste',
  'waste_item', 'penyesuaian', 'penyesuaian_item', 'saldo_awal', 'saldo_awal_item',
  'buku_mutasi', 'lot', 'periode_stok', 'kunci_stok', 'berkas', 'epoch', 'detak', 'ringkasan_harian', 'status', 'versi',
].map((x) => `terbit_${x}`);

describe('kontrak terbitan (GB-RINCI 2.7, 9.4)', () => {
  it('daftar view terbit_* sama persis dengan 2.7', async () => {
    expect(await viewTerbit()).toEqual([...DAFTAR_WAJIB].sort());
  });

  it('SETIAP tabel sumber view terbit_* punya trigger isi_terbitan tgenabled = A dan indeks (xid8, nomor_baris)', async () => {
    const sumber = new Set<string>();
    for (const v of await viewTerbit()) for (const t of await sumberView(v)) sumber.add(t);
    expect(sumber.size).toBeGreaterThan(50);
    for (const t of sumber) {
      const tg = await db.query<{ tgenabled: string; fungsi: string }>(
        `SELECT t.tgenabled, p.proname fungsi FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
         WHERE t.tgrelid = $1::regclass AND p.proname = 'isi_terbitan' AND NOT t.tgisinternal`,
        [`gb.${t}`],
      );
      expect(tg.rows, t).toEqual([{ tgenabled: 'A', fungsi: 'isi_terbitan' }]);
      const idx = await db.query<{ def: string }>(
        `SELECT pg_get_indexdef(indexrelid) def FROM pg_index WHERE indrelid = $1::regclass`,
        [`gb.${t}`],
      );
      expect(idx.rows.some((x) => x.def.endsWith('(xid8, nomor_baris)')), t).toBe(true);
    }
    // partisi detak mewarisi trigger dengan status A
    const part = await db.query<{ tgenabled: string }>(
      "SELECT tgenabled FROM pg_trigger WHERE tgrelid = 'gb.detak_bawaan'::regclass AND tgname = 'a_isi_terbitan'",
    );
    expect(part.rows).toEqual([{ tgenabled: 'A' }]);
  });

  it('kolom wajib ada; tanpa kolom hash/payload/token/nama pengguna/*_oleh', async () => {
    const wajibDokumen = ['xid8', 'nomor_baris', 'uuid', 'jenis', 'nomor', 'pengirim', 'epoch_pengirim', 'tanggal_bisnis',
      'dibuat_pada', 'membalik_uuid', 'tanda', 'versi_kontrak', 'override_alasan'];
    const dokumenView = ['bahan', 'vendor', 'harga_standar', 'outlet', 'po', 'penerimaan', 'permintaan', 'keputusan_permintaan',
      'kiriman', 'terima_kiriman', 'retur', 'terima_retur', 'verifikasi_selisih', 'keluar_manual', 'usulan_data', 'breakdown',
      'opname', 'waste', 'penyesuaian', 'saldo_awal'].map((x) => `terbit_${x}`);
    for (const v of await viewTerbit()) {
      const r = await db.query<{ attname: string }>(
        'SELECT attname FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 ORDER BY attnum',
        [`gb.${v}`],
      );
      const kolom = r.rows.map((x) => x.attname);
      if (v !== 'terbit_versi') expect(kolom.slice(0, 2), v).toEqual(['xid8', 'nomor_baris']);
      if (dokumenView.includes(v)) for (const k of wajibDokumen) expect(kolom, `${v}.${k}`).toContain(k);
      for (const k of kolom) {
        expect(/^(hash_|payload$|token|hash$|oleh$|.*_oleh$|pengguna_id$)/.test(k), `${v}.${k}`).toBe(false);
      }
    }
  });

  it('view bukan security_invoker, dimiliki peran migrasi; SELECT hanya pembaca_terbitan', async () => {
    const r = await db.query<{ relname: string; reloptions: string[] | null; pemilik: string; app: boolean; pembaca: boolean }>(
      `SELECT c.relname, c.reloptions, pg_get_userbyid(c.relowner) pemilik,
              has_table_privilege('gb_app', c.oid, 'SELECT') app,
              has_table_privilege('pembaca_terbitan', c.oid, 'SELECT') pembaca
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'gb' AND c.relkind = 'v' AND c.relname LIKE 'terbit\\_%'`,
    );
    const pemilikSkema = (await db.query<{ u: string }>("SELECT pg_get_userbyid(nspowner) u FROM pg_namespace WHERE nspname = 'gb'")).rows[0]!.u;
    for (const v of r.rows) {
      expect((v.reloptions ?? []).some((o) => o.startsWith('security_invoker=true') || o === 'security_invoker=on'), v.relname).toBe(false);
      expect(v.pemilik, v.relname).toBe(pemilikSkema);
      expect(v.app, v.relname).toBe(false);
      expect(v.pembaca, v.relname).toBe(true);
    }
    const pub = await db.query(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'gb' AND has_table_privilege('public', c.oid, 'SELECT')`,
    );
    expect(pub.rows).toEqual([]);
  });

  it('pembaca_terbitan: SELECT view berhasil; tabel dasar ditolak 42501; tidak bisa menulis', async () => {
    await sebagai(db, 'pembaca_terbitan', async () => {
      const r = await db.query<{ n: string }>('SELECT count(*)::text n FROM gb.terbit_lot');
      expect(r.rows[0]!.n).toBe('20');
      await db.query('SELECT xid8, nomor_baris, uuid, jenis FROM gb.terbit_saldo_awal');
      await db.query('SELECT versi_skema_terbitan FROM gb.terbit_versi');
      for (const t of ['lot', 'dokumen', 'buku_mutasi', 'pengguna_gb', 'kotak_keluar', 'saldo_lot']) {
        await harapGalat(db.query(`SELECT 1 FROM gb.${t} LIMIT 1`), '42501');
      }
      await harapGalat(db.query("INSERT INTO gb.terbit_epoch (epoch, alasan) VALUES (99, 'x')"), '42501');
    });
  });

  it('INSERT dengan xid8/nomor_baris palsu ditimpa trigger, juga saat session_replication_role = replica', async () => {
    const cek = async (label: string) => {
      const r = await db.query<{ cocok: boolean; nomor_baris: string }>(
        `WITH b AS (
           INSERT INTO gb.ringkasan_harian (tanggal_bisnis, versi, isi, xid8, nomor_baris)
           VALUES ('2031-03-25', (SELECT coalesce(max(versi), 0) + 1 FROM gb.ringkasan_harian), $1, '15', 1)
           RETURNING xid8, nomor_baris)
         SELECT (b.xid8 = pg_current_xact_id()) cocok, b.nomor_baris::text FROM b`,
        [JSON.stringify({ label })],
      );
      expect(r.rows[0]!.cocok, label).toBe(true);
      expect(r.rows[0]!.nomor_baris, label).not.toBe('1');
    };
    await db.transaksi(async (tx) => {
      const r = await tx.query<{ x: string }>(
        `INSERT INTO gb.epoch_pemulihan (epoch, alasan, xid8, nomor_baris) VALUES (2, 'uji', '15', 1)
         RETURNING (xid8 = pg_current_xact_id())::text x`,
      );
      expect(r.rows[0]!.x).toBe('true');
    });
    await cek('origin');
    await db.exec('SET session_replication_role = replica');
    try {
      await cek('replica');
      // dokumen + gb_app juga
      await sebagai(db, 'gb_app', async () => {
        const uuid = await sisipDokumen(db, 'po');
        const r = await db.query<{ x: string }>('SELECT (xid8 <> \'15\'::xid8)::text x FROM gb.dokumen WHERE uuid = $1', [uuid]);
        expect(r.rows[0]!.x).toBe('true');
      });
    } finally {
      await db.exec('SET session_replication_role = origin');
    }
  });

  it('nomor_baris dari satu sekuens skema: unik lintas tabel', async () => {
    const r = await db.query<{ n: string; u: string }>(
      `SELECT count(*)::text n, count(DISTINCT nomor_baris)::text u FROM (
         SELECT nomor_baris FROM gb.dokumen UNION ALL SELECT nomor_baris FROM gb.lot
         UNION ALL SELECT nomor_baris FROM gb.buku_mutasi UNION ALL SELECT nomor_baris FROM gb.bahan) s`,
    );
    expect(r.rows[0]!.n).toBe(r.rows[0]!.u);
  });

  it('kolom baru di tabel dasar tidak bocor ke view (daftar kolom eksplisit)', async () => {
    await db.transaksi(async (tx) => {
      await tx.exec('ALTER TABLE gb.lot ADD COLUMN rahasia_uji text');
      const r = await tx.query<{ attname: string }>(
        "SELECT attname FROM pg_attribute WHERE attrelid = 'gb.terbit_lot'::regclass AND attname = 'rahasia_uji'",
      );
      expect(r.rows).toEqual([]);
      await tx.exec('ALTER TABLE gb.lot DROP COLUMN rahasia_uji');
    });
  });
});
