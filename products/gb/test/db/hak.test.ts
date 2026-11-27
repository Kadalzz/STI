import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/db.ts';
import { harapGalat, sebagai, siapkanDb, sisipDokumen } from './bantu.ts';

let db: Db;
let tutup: () => Promise<void>;

beforeAll(async () => {
  const s = await siapkanDb({ fixture: true });
  db = s.db;
  tutup = () => s.pg.close();
  await db.query("INSERT INTO gb.audit_log (pengguna_id, aksi, objek, hasil) VALUES ('kg1', 'uji', 'x', 'diizinkan')");
});
afterAll(() => tutup());

async function tabelHanyaTambah(): Promise<string[]> {
  const r = await db.query<{ relname: string }>(
    `SELECT DISTINCT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'gb' AND t.tgname = 'z_tolak_ubah' AND NOT c.relispartition ORDER BY 1`,
  );
  return r.rows.map((x) => x.relname);
}

describe('append-only (kriteria 7; GB-RINCI 2, L0-A)', () => {
  it('gb_app: UPDATE/DELETE/TRUNCATE ditolak 42501 pada semua tabel hanya-tambah', async () => {
    const tabel = await tabelHanyaTambah();
    expect(tabel).toEqual(expect.arrayContaining(['dokumen', 'buku_mutasi', 'riwayat_status', 'audit_log', 'bahan', 'lot', 'po', 'po_item']));
    expect(tabel.length).toBeGreaterThan(55);
    await sebagai(db, 'gb_app', async () => {
      for (const t of tabel) {
        const kolom = (await db.query<{ a: string }>(
          `SELECT attname a FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped
           AND attidentity = '' AND attgenerated = '' ORDER BY attnum LIMIT 1`, [`gb.${t}`])).rows[0]!.a;
        await harapGalat(db.query(`UPDATE gb.${t} SET ${kolom} = ${kolom}`), '42501');
        await harapGalat(db.query(`DELETE FROM gb.${t}`), '42501');
        await harapGalat(db.query(`TRUNCATE gb.${t} CASCADE`), '42501');
      }
    });
  });

  it('pemilik skema pun ditolak trigger (P0001), termasuk di session_replication_role = replica', async () => {
    const kasus: Array<[string, string]> = [
      ['dokumen', 'UPDATE gb.dokumen SET nomor = nomor + 1000'],
      ['buku_mutasi', 'UPDATE gb.buku_mutasi SET jumlah = jumlah * 2'],
      ['lot', 'DELETE FROM gb.lot'],
      ['riwayat_status', "UPDATE gb.riwayat_status SET status = 'x'"],
      ['audit_log', 'DELETE FROM gb.audit_log'],
      ['pengguna_peran', "UPDATE gb.pengguna_peran SET aksi = 'cabut'"],
      ['bahan', "UPDATE gb.bahan SET nama = 'x'"],
    ];
    for (const mode of ['origin', 'replica']) {
      await db.exec(`SET session_replication_role = ${mode}`);
      try {
        for (const [t, sql] of kasus) {
          const g = await harapGalat(db.query(sql), 'P0001');
          expect(g.message, t).toContain('hanya-tambah');
        }
        for (const t of await tabelHanyaTambah()) await harapGalat(db.query(`TRUNCATE gb.${t} CASCADE`), 'P0001');
      } finally {
        await db.exec('SET session_replication_role = origin');
      }
    }
  });

  it('gb_app tidak bisa menulis saldo_lot, epoch_pemulihan, sekuens nomor_baris, atau mengeksekusi fungsi gb', async () => {
    await sebagai(db, 'gb_app', async () => {
      await harapGalat(db.query("INSERT INTO gb.saldo_lot (lokasi_id, lot_id, bahan_id, jumlah) SELECT 'GB-01', lot_id, bahan_id, 1 FROM gb.lot LIMIT 1"), '42501');
      await harapGalat(db.query('UPDATE gb.saldo_lot SET jumlah = jumlah + 1'), '42501');
      await harapGalat(db.query("INSERT INTO gb.epoch_pemulihan (epoch, alasan) VALUES (9, 'x')"), '42501');
      await harapGalat(db.query("SELECT nextval('gb.nomor_baris_seq')"), '42501');
      await harapGalat(db.query("SELECT gb.pasang_hanya_tambah('gb.draf')"), '42501');
      await harapGalat(db.query("SELECT gb.buat_partisi_detak('2031-03-25')"), '42501');
      await harapGalat(db.query('CREATE TABLE gb.liar (x int)'), '42501');
    });
  });
});

describe('kotak_keluar: GRANT UPDATE tingkat kolom + trigger (9.4 baris 3)', () => {
  it('status/percobaan/coba_lagi_pada/galat_terakhir boleh; payload/dokumen_uuid/jenis/nomor tidak', async () => {
    const uuid = await sisipDokumen(db, 'kiriman');
    let id = '';
    await sebagai(db, 'gb_app', async () => {
      const r = await db.query<{ id: string }>(
        "INSERT INTO gb.kotak_keluar (dokumen_uuid, penerima, jenis, nomor, payload) VALUES ($1, 'pos', 'kiriman', 1, '{\"a\":1}') RETURNING id::text",
        [uuid],
      );
      id = r.rows[0]!.id;
      await db.query(
        "UPDATE gb.kotak_keluar SET status = 'ditahan', percobaan = percobaan + 1, coba_lagi_pada = now(), galat_terakhir = '422' WHERE id = $1",
        [id],
      );
      await harapGalat(db.query(`UPDATE gb.kotak_keluar SET payload = '{"a":2}' WHERE id = $1`, [id]), '42501');
      await harapGalat(db.query('UPDATE gb.kotak_keluar SET dokumen_uuid = dokumen_uuid WHERE id = $1', [id]), '42501');
      await harapGalat(db.query("UPDATE gb.kotak_keluar SET jenis = 'x' WHERE id = $1", [id]), '42501');
      await harapGalat(db.query('UPDATE gb.kotak_keluar SET nomor = 2 WHERE id = $1', [id]), '42501');
      await harapGalat(db.query('DELETE FROM gb.kotak_keluar WHERE id = $1', [id]), '42501');
    });
    // lewat pemilik: trigger menolak perubahan isi
    await harapGalat(db.query(`UPDATE gb.kotak_keluar SET payload = '{"a":3}' WHERE id = $1`, [id]), 'P0001');
    await harapGalat(db.query('UPDATE gb.kotak_keluar SET nomor = 9 WHERE id = $1', [id]), 'P0001');
    await db.query("UPDATE gb.kotak_keluar SET status = 'antre' WHERE id = $1", [id]);
    const r = await db.query<{ payload: unknown; status: string; percobaan: number }>('SELECT payload, status, percobaan FROM gb.kotak_keluar WHERE id = $1', [id]);
    expect(r.rows[0]).toEqual({ payload: { a: 1 }, status: 'antre', percobaan: 1 });
    // dokumen_uuid UNIQUE
    await harapGalat(
      db.query("INSERT INTO gb.kotak_keluar (dokumen_uuid, penerima, jenis, nomor, payload) VALUES ($1, 'pos', 'kiriman', 1, '{}')", [uuid]),
      '23505',
    );
  });

  it('kotak_masuk: idempoten per (pengirim, dokumen_uuid); gb_app hanya UPDATE status/tanda', async () => {
    const hash = 'a'.repeat(64);
    await sebagai(db, 'gb_app', async () => {
      const sisip = () => db.query(
        `INSERT INTO gb.kotak_masuk (pengirim, epoch_pengirim, jenis, nomor, dokumen_uuid, hash_isi, versi_kontrak, payload, status)
         VALUES ('pos', 1, 'terima_kiriman', 5, '00000000-0000-4000-8000-0000000000aa', $1, '1.0.0', '{}', 'menunggu_asal')`, [hash]);
      await sisip();
      await harapGalat(sisip(), '23505');
      await db.query("UPDATE gb.kotak_masuk SET status = 'diproses', tanda = '{telat}' WHERE nomor = 5");
      await harapGalat(db.query("UPDATE gb.kotak_masuk SET payload = '{\"x\":1}' WHERE nomor = 5"), '42501');
    });
  });
});

describe('nomor_diterima (2.6; G-S30)', () => {
  it('nomor berurutan berhenti di bolong; epoch baru mulai dari nomor_awal_epoch', async () => {
    const sisip = (epoch: number, nomor: number) => db.query(
      `INSERT INTO gb.kotak_masuk (pengirim, epoch_pengirim, jenis, nomor, dokumen_uuid, hash_isi, versi_kontrak, payload, status)
       VALUES ('pos-u', $1, 'permintaan', $2, gen_random_uuid(), $3, '1.0.0', '{}', 'diproses')`, [epoch, nomor, 'c'.repeat(64)]);
    for (const n of [1, 2, 4]) await sisip(1, n);
    const baca = async () => (await db.query("SELECT nomor_tertinggi::text t, nomor_berurutan::text b FROM gb.nomor_diterima WHERE pengirim = 'pos-u'")).rows;
    expect(await baca()).toEqual([{ t: '4', b: '2' }]);
    await db.query(`INSERT INTO gb.epoch_mitra (mitra, epoch, nomor_awal_epoch) VALUES ('pos-u', 2, '{"permintaan": 106}')`);
    for (const n of [106, 107, 109]) await sisip(2, n);
    expect(await baca()).toEqual([{ t: '109', b: '107' }]);
  });
});

describe('penghitung_nomor tanpa bolong (9.4 baris 4)', () => {
  it('transaksi yang di-rollback tidak memakan nomor', async () => {
    const ambil = (tx: Db) =>
      tx.query<{ terakhir: string }>("UPDATE gb.penghitung_nomor SET terakhir = terakhir + 1 WHERE jenis = 'waste' RETURNING terakhir::text");
    const dipakai: number[] = [];
    let urut = 0;
    await sebagai(db, 'gb_app', async () => {
      const awal = Number((await db.query<{ t: string }>("SELECT terakhir::text t FROM gb.penghitung_nomor WHERE jenis = 'waste'")).rows[0]!.t);
      for (let i = 0; i < 30; i++) {
        const batal = (i * 7) % 3 === 0; // pola tetap: sepertiga transaksi gagal
        try {
          await db.transaksi(async (tx) => {
            const n = Number((await ambil(tx)).rows[0]!.terakhir);
            if (batal) throw new Error('rollback sengaja');
            dipakai.push(n);
          });
        } catch (e) {
          expect((e as Error).message).toBe('rollback sengaja');
        }
        urut += batal ? 0 : 1;
      }
      expect(dipakai).toEqual(Array.from({ length: urut }, (_, i) => awal + i + 1));
      await harapGalat(db.query("UPDATE gb.penghitung_nomor SET jenis = 'po' WHERE jenis = 'waste'"), '42501');
      await harapGalat(db.query("DELETE FROM gb.penghitung_nomor WHERE jenis = 'waste'"), '42501');
    });
  });
});
