import type { PGlite } from '@electric-sql/pglite';
import { expect } from 'vitest';
import { VERSI_KONTRAK } from '@sti/kontrak-dokumen';
import type { Db } from '../../src/db/db.ts';
import { GalatLayanan } from '../../src/layanan/galat.ts';
import type { Konteks } from '../../src/layanan/dasar.ts';
import type { KirimanKeluar, KlienPenerima, ResponsPenerima } from '../../src/layanan/jalur.ts';
import { PenyimpanMemori } from '../../src/layanan/penyimpan.ts';
import { LOT, siapkanDb, uuidDari } from '../db/bantu.ts';

export { LOT, uuidDari };

/** H0 10:00 WIB. */
export const H0 = '2031-03-25T03:00:00.000Z';

export interface Lingkungan {
  pg: PGlite;
  db: Db;
  k: Konteks & { penyimpan: PenyimpanMemori };
  setJam(iso: string): void;
  label: string[];
  /** Jalankan sebagai pemilik skema (RESET ROLE), lalu kembali ke gb_app. */
  pemilik<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  tutup(): Promise<void>;
}

/**
 * DB uji + fixture; layanan dijalankan sebagai `gb_app` (hak minimum) di
 * seluruh uji. Pemuatan fixture dan prosedur pulih memakai pemilik skema.
 */
export async function siapkan(o: { bendera?: Konteks['bendera'] } = {}): Promise<Lingkungan> {
  const { pg, db } = await siapkanDb({ fixture: true });
  await db.exec('SET ROLE gb_app');
  let jam = new Date(H0);
  const label: string[] = [];
  const k = { db, jam: () => jam, penyimpan: new PenyimpanMemori(), bendera: o.bendera, lacakKunci: (l: string) => label.push(l) };
  return {
    pg, db, k, label,
    setJam: (iso) => { jam = new Date(iso); },
    async pemilik(fn) {
      await db.exec('RESET ROLE');
      try {
        return await fn(db);
      } finally {
        await db.exec('SET ROLE gb_app');
      }
    },
    tutup: () => pg.close(),
  };
}

export async function harapKode(janji: Promise<unknown>, kode: string): Promise<GalatLayanan> {
  try {
    await janji;
  } catch (e) {
    expect(e, (e as Error).message).toBeInstanceOf(GalatLayanan);
    expect((e as GalatLayanan).kode, (e as Error).message).toBe(kode);
    return e as GalatLayanan;
  }
  throw new Error(`diharapkan ${kode}, tetapi berhasil`);
}

let urut = 0;
export const uuidBaru = (awalan = 'uji') => uuidDari(`${awalan}:${++urut}`);

export async function saldo(db: Db, lot: string, lokasi = 'GB-01'): Promise<string> {
  return (await db.query<{ s: string }>('SELECT coalesce((SELECT jumlah FROM gb.saldo_lot WHERE lokasi_id = $1 AND lot_id = $2), 0)::numeric(18,3)::text AS s', [lokasi, lot])).rows[0]!.s;
}

export async function saldoBahan(db: Db, bahan: string, lokasi = 'GB-01'): Promise<string> {
  return (await db.query<{ s: string }>('SELECT coalesce(sum(jumlah), 0)::numeric(18,3)::text AS s FROM gb.saldo_lot WHERE lokasi_id = $1 AND bahan_id = $2', [lokasi, bahan])).rows[0]!.s;
}

export async function status(db: Db, uuid: string): Promise<string | null> {
  return (await db.query<{ status: string }>('SELECT status FROM gb.riwayat_status WHERE dokumen_uuid = $1 ORDER BY id DESC LIMIT 1', [uuid])).rows[0]?.status ?? null;
}

export async function mutasi(db: Db, dok: string): Promise<Array<{ jenis_mutasi: string; lokasi_id: string; lot_id: string; jumlah: string }>> {
  return (await db.query<{ jenis_mutasi: string; lokasi_id: string; lot_id: string; jumlah: string }>(
    'SELECT jenis_mutasi, lokasi_id, lot_id::text, jumlah::text FROM gb.buku_mutasi WHERE dokumen_uuid = $1 ORDER BY mutasi_id', [dok])).rows;
}

/** M1: saldo_lot = Σ buku_mutasi untuk semua (lokasi, lot). */
export async function periksaM1(db: Db): Promise<void> {
  const r = await db.query(
    `SELECT coalesce(s.lokasi_id, m.lokasi_id) l, coalesce(s.lot_id, m.lot_id) lot FROM gb.saldo_lot s
     FULL JOIN (SELECT lokasi_id, lot_id, sum(jumlah) j FROM gb.buku_mutasi GROUP BY 1, 2) m ON m.lokasi_id = s.lokasi_id AND m.lot_id = s.lot_id
     WHERE coalesce(s.jumlah, 0) <> coalesce(m.j, 0)`);
  expect(r.rows).toEqual([]);
}

/** Hash emas buku mutasi (9.3): kolom bisnis urut kunci alami; lot diganti kode lot. */
export async function hashEmas(db: Db): Promise<string> {
  const r = await db.query<{ h: string }>(
    `SELECT md5(string_agg(concat_ws('|', m.jenis_dokumen, d.pengirim, d.nomor, m.baris_dokumen, m.jenis_mutasi, m.lokasi_id, l.kode_lot, m.jumlah, m.tanggal_bisnis, m.periode_stok, m.tanda::text),
              E'\\n' ORDER BY m.jenis_dokumen, d.pengirim, d.nomor, m.baris_dokumen, m.jenis_mutasi, m.lokasi_id, l.kode_lot)) AS h
     FROM gb.buku_mutasi m JOIN gb.dokumen d ON d.uuid = m.dokumen_uuid JOIN gb.lot l ON l.lot_id = m.lot_id`);
  return r.rows[0]!.h;
}

// ======================= POS tiruan (tugas 31, dipakai sebagai pemanggil) =======================
/** Badan dokumen POS→GB. */
export function badanPos(jenis: string, nomor: number, isi: Record<string, unknown>, o: { label?: string; uuid?: string; epoch?: number; tanggal?: string; membalik?: string | null; versi?: string } = {}) {
  return {
    uuid: o.uuid ?? uuidDari(`pos:${o.label ?? `${jenis}:${nomor}`}`), jenis, nomor, pengirim: 'pos', epoch_pengirim: o.epoch ?? 1,
    versi_kontrak: o.versi ?? VERSI_KONTRAK, dibuat_pada: '2031-03-25T02:00:00.000Z', tanggal_bisnis: o.tanggal ?? '2031-03-25',
    membalik_uuid: o.membalik ?? null, isi,
  };
}

/** Penerima GB→POS tiruan: menyimpan satu salinan per uuid, melaporkan `nomor_berurutan`. */
export class PosTiruan implements KlienPenerima {
  mati = false;
  epoch = 1;
  readonly salinan = new Map<string, KirimanKeluar>();
  readonly log: KirimanKeluar[] = [];
  readonly nomor = new Map<string, Set<number>>();
  readonly tolak = new Set<string>();
  constructor(public dasar: Record<string, number> = {}) {}

  async kirim(k: KirimanKeluar): Promise<ResponsPenerima> {
    if (this.mati) throw new Error('POS mati');
    this.log.push(k);
    const uuid = k.payload.uuid as string;
    if (this.tolak.has(uuid)) return { status: 422 };
    if (!this.salinan.has(uuid)) {
      this.salinan.set(uuid, k);
      if (!this.nomor.has(k.jenis)) this.nomor.set(k.jenis, new Set());
      this.nomor.get(k.jenis)!.add(k.nomor);
    }
    return { status: 200, nomor_berurutan: this.berurutan(), epoch_penerima: this.epoch };
  }

  async nomorTerakhir() {
    if (this.mati) throw new Error('POS mati');
    return { nomor_berurutan: this.berurutan(), epoch_penerima: this.epoch };
  }

  berurutan(): Record<string, number> {
    const hasil: Record<string, number> = {};
    for (const jenis of new Set([...Object.keys(this.dasar), ...this.nomor.keys()])) {
      let n = this.dasar[jenis] ?? 0;
      const ada = this.nomor.get(jenis) ?? new Set<number>();
      while (ada.has(n + 1)) n++;
      hasil[jenis] = n;
    }
    return hasil;
  }

  /** Pulih mundur: dokumen terbaru per jenis hilang di POS. */
  pulihMundur(jenis: readonly string[]): void {
    for (const j of jenis) {
      const ada = [...this.salinan.values()].filter((s) => s.jenis === j).sort((a, b) => b.nomor - a.nomor)[0];
      if (!ada) continue;
      this.salinan.delete(ada.payload.uuid as string);
      this.nomor.get(j)?.delete(ada.nomor);
    }
  }
}

export async function penghitung(db: Db): Promise<Record<string, number>> {
  const r = await db.query<{ jenis: string; t: number }>('SELECT jenis, terakhir::int AS t FROM gb.penghitung_nomor');
  return Object.fromEntries(r.rows.map((x) => [x.jenis, x.t]));
}
