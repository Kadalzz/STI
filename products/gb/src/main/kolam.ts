/**
 * Kolam koneksi `pg` untuk proses GB. Aturan:
 *  - SATU klien per permintaan (`denganKonteks`): satu klien = satu transaksi pada satu waktu;
 *  - login sudah `gb_app`, jadi tanpa `SET ROLE` (hak minimum berlaku sejak koneksi dibuka);
 *  - klien selalu dikembalikan di `finally`; klien yang rusak (koneksi putus, ROLLBACK
 *    pembersih gagal) dibuang, bukan dikembalikan ke kolam.
 */
import pg from 'pg';
import type { Db, HasilQuery } from '../db/db.ts';
import { dbPg } from '../db/pgasli.ts';
import type { Konteks } from '../layanan/dasar.ts';
import { GalatLayanan } from '../layanan/galat.ts';
import type { Penyimpan } from '../layanan/penyimpan.ts';
import type { DenganKonteks } from '../http/intake.ts';

export interface OpsiKolam {
  url: string;
  maks: number;
  /** Batas satu pernyataan SQL (ms). */
  batasQueryMs: number;
  /** Tunggu mendapatkan koneksi (ms) [contoh]: 5 s. */
  batasSambungMs?: number;
  penyimpan?: Penyimpan;
  bendera?: Konteks['bendera'];
  /** Jam konteks per permintaan; bawaan jam dinding. */
  jam?: () => Date;
  /** Galat tak terduga di luar permintaan (klien menganggur putus). */
  saatGalat?: (e: unknown) => void;
}

export interface KolamGb {
  readonly pool: pg.Pool;
  /** Satu klien per panggilan; dipakai penangan intake dan pelayanan web. */
  readonly denganKonteks: DenganKonteks;
  /** `Db` berbasis kolam untuk pekerjaan latar: `transaksi` meminjam satu klien selama transaksi. */
  readonly db: Db;
  /** Kunci advisory SESI pada satu koneksi tersemat (pemimpin antarproses, mis. pengantar). */
  kunciPemimpin(label: string): KunciPemimpin;
  tutup(): Promise<void>;
}

export interface KunciPemimpin {
  /** true bila proses ini memegang kunci (diambil sekali, dipertahankan selama koneksi hidup). */
  coba(): Promise<boolean>;
  /** Lepas kunci: koneksi tersemat dibuang (kunci sesi ikut lepas). */
  lepas(): Promise<void>;
}

export function bukaKolam(o: OpsiKolam): KolamGb {
  const pool = new pg.Pool({
    connectionString: o.url,
    max: o.maks,
    statement_timeout: o.batasQueryMs,
    connectionTimeoutMillis: o.batasSambungMs ?? 5000,
    idleTimeoutMillis: 30_000,
    application_name: 'gb',
  });
  // Tanpa penangan ini, klien menganggur yang putus menjatuhkan proses.
  pool.on('error', (e) => o.saatGalat?.(e));

  /** Pinjam satu klien; `rusak` true bila koneksi tak layak dipakai lagi. */
  async function pinjam<T>(fn: (klien: pg.PoolClient) => Promise<T>): Promise<T> {
    const klien = await pool.connect();
    let rusak = false;
    const tandai = (): void => { rusak = true; };
    klien.on('error', tandai);
    klien.on('end', tandai);
    try {
      return await fn(klien);
    } catch (e) {
      // Galat bisnis datang setelah dbPg me-ROLLBACK; selain itu uji dulu bahwa koneksi masih sehat
      // (transaksi menggantung atau koneksi putus → pernyataan ini gagal → klien dibuang).
      if (!(e instanceof GalatLayanan)) await klien.query('SELECT 1').catch(tandai);
      throw e;
    } finally {
      klien.removeListener('error', tandai);
      klien.removeListener('end', tandai);
      klien.release(rusak ? new Error('klien dibuang') : undefined);
    }
  }

  const denganKonteks: DenganKonteks = (fn) =>
    pinjam((klien) => fn({ db: dbPg(klien), jam: o.jam ?? (() => new Date()), penyimpan: o.penyimpan, bendera: o.bendera }));

  const db: Db = {
    async query<T>(sql: string, params: readonly unknown[] = []): Promise<HasilQuery<T>> {
      const r = await pool.query(sql, params as unknown[]);
      return { rows: r.rows as T[] };
    },
    async exec(sql: string): Promise<void> {
      await pool.query(sql);
    },
    transaksi: (fn) => pinjam((klien) => dbPg(klien).transaksi(fn)),
  };

  /**
   * Klien `pg.Client` TERPISAH dari kolam (tidak memakan slot `GB_KOLAM_MAKS`, juga untuk non-pemimpin),
   * keepAlive + query_timeout agar koneksi setengah terbuka tidak menggantung putaran. Kunci advisory
   * sesi lepas otomatis saat koneksi ditutup/putus.
   */
  function kunciPemimpin(label: string): KunciPemimpin {
    let klien: pg.Client | null = null;
    let dipegang = false;
    const buang = async (): Promise<void> => {
      const k = klien;
      klien = null;
      dipegang = false;
      await k?.end().catch(() => undefined);
    };
    return {
      async coba() {
        try {
          if (!klien) {
            const baru = new pg.Client({
              connectionString: o.url, application_name: 'gb-pemimpin', keepAlive: true,
              query_timeout: o.batasQueryMs, connectionTimeoutMillis: o.batasSambungMs ?? 5000,
            });
            baru.on('error', () => { dipegang = false; });
            klien = baru;
            await baru.connect();
          }
          if (dipegang) {
            await klien.query('SELECT 1'); // koneksi putus → kunci hilang → buang dan coba lagi putaran berikut
            return true;
          }
          const r = await klien.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok', [label]);
          dipegang = r.rows[0]!.ok;
          return dipegang;
        } catch {
          await buang();
          return false;
        }
      },
      lepas: buang,
    };
  }

  return { pool, denganKonteks, db, kunciPemimpin, tutup: () => pool.end() };
}

/** Peran login harus bukan superuser dan anggota `gb_app` (hak minimum 0008). */
export async function periksaPeranAplikasi(db: Db): Promise<void> {
  const r = await db.query<{ peran: string; super: boolean; anggota: boolean }>(
    `SELECT current_user::text AS peran,
            (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS super,
            pg_has_role(current_user, 'gb_app', 'MEMBER') AS anggota`);
  const b = r.rows[0]!;
  if (b.super || !b.anggota) {
    throw new Error(`GB_DATABASE_URL harus login sebagai peran gb_app (bukan superuser); sekarang: ${b.peran}`);
  }
}
