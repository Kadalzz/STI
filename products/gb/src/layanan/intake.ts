/**
 * Intake dari POS (GB-RINCI 5.a, 3.3, 3.5, 3.6, 3.12; tugas 17a, 17) sebagai fungsi
 * layanan (tanpa HTTP). Tidak pernah menolak karena aturan bisnis: tanggal lampau,
 * kunci, induk nonaktif/tak dikenal, asal belum ada, field tambahan, nomor ganda.
 */
import { KonversiTidakAda, bandingkan, konversiSatuan, tambah } from '@sti/inti';
import { JENIS_INTAKE_GB, bandingkanVersi, hashIsi, type JenisIntakeGb } from '@sti/kontrak-dokumen';
import type { Db } from '../db/db.ts';
import { bagiTerimaKeLot } from '../rumus/index.ts';
import {
  LOKASI_DP, SQL_AKTIF, antreanKg, balikDokumen, bahanVersi, barisPertama, d3, denganSavepoint, dokumen, epochGb, jalankan,
  konversiBahan, kunciInduk, kunciSaldo, neg, positif, simpanDokumen, tanggalKunci, teksArray, tulisStatus, LOKASI_GUDANG, type Konteks, type MutasiBaru,
} from './dasar.ts';
import { galat } from './galat.ts';
import { turunkanStatusKiriman } from './distribusi.ts';
import type { Tanda } from '@sti/kontrak-dokumen';

export const DRAF_PEMULIHAN = '00000000-0000-4000-8000-00000000a001';

export interface BadanIntake {
  uuid: string;
  jenis: JenisIntakeGb;
  nomor: number;
  pengirim: string;
  epoch_pengirim: number;
  versi_kontrak: string;
  dibuat_pada: string;
  tanggal_bisnis: string;
  membalik_uuid: string | null;
  isi: Record<string, unknown> & { item?: Array<Record<string, unknown>> };
}

export interface MasukanIntake {
  /** Pengirim dari token (bukan dari badan). */
  pengirim: string;
  badan: unknown;
  /** Header `X-Nomor-Awal-Epoch` [ADR]: nomor pertama per jenis di epoch pengirim berjalan. */
  nomor_awal_epoch?: Record<string, number> | null;
}

export interface HasilIntake {
  status: 'diterima' | 'duplikat';
  uuid: string;
  tanda: string[];
  menunggu_asal: boolean;
  nomor_terakhir: Record<string, number>;
  nomor_berurutan: Record<string, number>;
  epoch_penerima: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TGL = /^\d{4}-\d{2}-\d{2}$/;
const DES = /^-?\d+(\.\d+)?$/;

function validasi(m: MasukanIntake): BadanIntake {
  const b = m.badan as Partial<BadanIntake> | null;
  const rusak: (p: string) => never = (p) => galat('BENTUK_RUSAK', p);
  if (!b || typeof b !== 'object') rusak('badan bukan objek');
  if (typeof b.jenis !== 'string') rusak('jenis');
  if (!(JENIS_INTAKE_GB as readonly string[]).includes(b.jenis)) galat('JENIS_TIDAK_DIKENAL', b.jenis);
  if (typeof b.uuid !== 'string' || !UUID.test(b.uuid)) rusak('uuid');
  if (!Number.isSafeInteger(b.nomor) || b.nomor! <= 0) rusak('nomor');
  if (!Number.isSafeInteger(b.epoch_pengirim) || b.epoch_pengirim! < 0) rusak('epoch_pengirim');
  if (typeof b.pengirim !== 'string') rusak('pengirim');
  // 5.a: header/token ≠ badan → 400 BENTUK_RUSAK (403 PENGIRIM hanya untuk header X-Pengirim ≠ token)
  if (b.pengirim !== m.pengirim) rusak(`pengirim badan ${b.pengirim} ≠ token ${m.pengirim}`);
  if (typeof b.versi_kontrak !== 'string' || !/^\d+\.\d+\.\d+$/.test(b.versi_kontrak)) rusak('versi_kontrak');
  if (typeof b.tanggal_bisnis !== 'string' || !TGL.test(b.tanggal_bisnis)) rusak('tanggal_bisnis');
  if (typeof b.dibuat_pada !== 'string') rusak('dibuat_pada');
  if (b.membalik_uuid !== null && (typeof b.membalik_uuid !== 'string' || !UUID.test(b.membalik_uuid))) rusak('membalik_uuid');
  if (!b.isi || typeof b.isi !== 'object') rusak('isi');
  if (bandingkanVersi(b.versi_kontrak) === 'mayor_beda') galat('VERSI_MAYOR', b.versi_kontrak);
  const isi = b.isi as Record<string, unknown>;
  if (typeof isi.outlet_id !== 'string' || !isi.outlet_id) rusak('isi.outlet_id');
  if (['permintaan', 'terima_kiriman', 'retur'].includes(b.jenis) && !b.membalik_uuid) {
    if (!Array.isArray(isi.item) || isi.item.length === 0) rusak('isi.item');
    const f = b.jenis === 'terima_kiriman' ? 'jumlah_diterima' : 'jumlah';
    for (const it of isi.item as Array<Record<string, unknown>>) {
      if (typeof it.bahan_id !== 'string' || typeof it.satuan_id !== 'string' || typeof it[f] !== 'string' || !DES.test(it[f] as string)) rusak(`isi.item.${f}`);
      if (bandingkan(it[f] as string, '0') < 0) rusak(`isi.item.${f} negatif`);
    }
  }
  if (b.jenis === 'terima_kiriman' && (typeof isi.kiriman_uuid !== 'string' || !UUID.test(isi.kiriman_uuid))) rusak('isi.kiriman_uuid');
  if (b.jenis === 'retur' && !['berlebih', 'mendekati_kedaluwarsa', 'salah_kirim'].includes(isi.alasan as string) && !b.membalik_uuid) rusak('isi.alasan');
  if (b.jenis === 'usulan_data' && !['bahan', 'vendor'].includes(isi.tipe as string)) rusak('isi.tipe');
  if (b.jenis === 'outlet' && (!Number.isSafeInteger(isi.versi) || typeof isi.nama !== 'string' || typeof isi.badan_usaha !== 'string')) rusak('isi outlet');
  return b as BadanIntake;
}

export interface NomorDiterima {
  nomor_terakhir: Record<string, number>;
  nomor_berurutan: Record<string, number>;
  epoch_penerima: number;
}

/** Nomor tertinggi dan berurutan per jenis untuk satu pengirim (`GET /intake/v1/nomor-terakhir`, dan bagian respons intake). */
export async function bacaNomorDiterima(tx: Db, pengirim: string): Promise<NomorDiterima> {
  const r = await tx.query<{ jenis: string; t: number; b: number }>(
    'SELECT jenis, nomor_tertinggi::int AS t, nomor_berurutan::int AS b FROM gb.nomor_diterima WHERE pengirim = $1 ORDER BY jenis', [pengirim]);
  return {
    nomor_terakhir: Object.fromEntries(r.rows.map((x) => [x.jenis, x.t])),
    nomor_berurutan: Object.fromEntries(r.rows.map((x) => [x.jenis, x.b])),
    epoch_penerima: await epochGb(tx),
  };
}

async function respons(tx: Db, pengirim: string, uuid: string, status: HasilIntake['status'], tanda: string[], menunggu: boolean): Promise<HasilIntake> {
  return { status, uuid, tanda, menunggu_asal: menunggu, ...(await bacaNomorDiterima(tx, pengirim)) };
}

/** Intake satu dokumen: idempoten per (pengirim, uuid); kotak_masuk + dokumen dalam satu tx; efek dalam SAVEPOINT. */
export async function intake(k: Konteks, m: MasukanIntake): Promise<HasilIntake> {
  const jenis = (m.badan as { jenis?: unknown } | null)?.jenis;
  return jalankan(k, { aksi: `intake.${typeof jenis === 'string' ? jenis : '?'}`, oleh: null, objek: (m.badan as { uuid?: string } | null)?.uuid ?? null }, async (tx) => {
    const b = validasi(m);
    if ((await barisPertama<{ status: string }>(tx, "SELECT status FROM gb.draf WHERE draf_id = $1 AND jenis = 'pemulihan'", [DRAF_PEMULIHAN]))?.status === 'berjalan') {
      galat('PEMULIHAN', 'prosedur pulih GB berjalan');
    }
    const hash = hashIsi(b as unknown as Parameters<typeof hashIsi>[0]);
    // uuid sendiri + rujukan (asal pembalik / kiriman terima) dikunci urut sekaligus: keputusan menunggu_asal
    // tidak berbalapan dengan pembuatan asal (mis. kirim/ketik ulang) di tx lain
    const rujukan = b.membalik_uuid ?? (b.jenis === 'terima_kiriman' && typeof b.isi.kiriman_uuid === 'string' ? b.isi.kiriman_uuid : null);
    const kunciAwal = rujukan && UUID.test(rujukan) ? [b.uuid, rujukan] : [b.uuid];
    if (b.membalik_uuid && b.jenis === 'permintaan' && UUID.test(b.membalik_uuid)) {
      // pembalik permintaan membalik keputusan aktifnya: kunci [permintaan, keputusan] SEKALIGUS urut uuid,
      // sama dengan kirimTx/koreksiKeputusan (4.8); keputusan baru tidak bisa muncul karena putus mengunci permintaan
      const kp = await barisPertama<{ uuid: string }>(tx,
        `SELECT d.uuid::text FROM gb.keputusan_permintaan kp JOIN gb.dokumen d ON d.uuid = kp.uuid WHERE kp.permintaan_uuid = $1 AND ${SQL_AKTIF('d')}`, [b.membalik_uuid]);
      if (kp) kunciAwal.push(kp.uuid);
    }
    await kunciInduk(tx, k, kunciAwal);
    const ada = await barisPertama<{ hash_isi: string; tanda: string[]; status: string }>(tx,
      'SELECT hash_isi, tanda, status FROM gb.kotak_masuk WHERE pengirim = $1 AND dokumen_uuid = $2', [m.pengirim, b.uuid]);
    if (ada) {
      if (ada.hash_isi !== hash) galat('KONFLIK_ISI', `uuid ${b.uuid} isi berbeda`, { hash_lama: ada.hash_isi, hash_baru: hash });
      return respons(tx, m.pengirim, b.uuid, 'duplikat', ada.tanda, ada.status === 'menunggu_asal');
    }
    // uuid sudah dipakai dokumen lain (mis. dokumen GB) tanpa baris kotak_masuk pengirim ini:
    // 409 (POS menahan dokumen itu), bukan 23505 → 500 yang diulang selamanya.
    if (await barisPertama(tx, 'SELECT 1 FROM gb.dokumen WHERE uuid = $1', [b.uuid])) {
      galat('KONFLIK_ISI', `uuid ${b.uuid} sudah dipakai dokumen lain`);
    }
    await amatiEpoch(tx, k, m.pengirim, b.epoch_pengirim, m.nomor_awal_epoch ?? null);
    const menunggu = await perluMenunggu(tx, b);
    await tx.query(
      `INSERT INTO gb.kotak_masuk (pengirim, epoch_pengirim, jenis, nomor, dokumen_uuid, hash_isi, versi_kontrak, payload, diterima_pada, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [m.pengirim, b.epoch_pengirim, b.jenis, b.nomor, b.uuid, hash, b.versi_kontrak, JSON.stringify(m.badan), k.jam(), menunggu ? 'menunggu_asal' : 'diproses']);
    if (menunggu) {
      const tanda = bandingkanVersi(b.versi_kontrak) === 'minor_lebih_baru' ? ['versi_baru'] : [];
      if (tanda.length) await tx.query('UPDATE gb.kotak_masuk SET tanda = $3 WHERE pengirim = $1 AND dokumen_uuid = $2', [m.pengirim, b.uuid, teksArray(tanda)]);
      return respons(tx, m.pengirim, b.uuid, 'diterima', tanda, true);
    }
    const tanda = await prosesDokumen(tx, k, b);
    return respons(tx, m.pengirim, b.uuid, 'diterima', tanda, false);
  });
}

async function amatiEpoch(tx: Db, k: Konteks, mitra: string, epoch: number, awal: Record<string, number> | null): Promise<void> {
  // Satu pernyataan atomik: intake pertama dari pengirim yang sama bisa paralel (PostgreSQL asli);
  // SELECT-lalu-INSERT bentrok di kunci primer (23505).
  await tx.query(
    `INSERT INTO gb.epoch_mitra (mitra, epoch, nomor_awal_epoch, diamati_pada) VALUES ($1, $2, $3, $4)
     ON CONFLICT (mitra) DO UPDATE SET epoch = EXCLUDED.epoch, nomor_awal_epoch = EXCLUDED.nomor_awal_epoch, diamati_pada = EXCLUDED.diamati_pada
     WHERE gb.epoch_mitra.epoch < EXCLUDED.epoch
        -- epoch sama tetapi peta nomor awal belum tercatat (header pertama tanpa X-Nomor-Awal-Epoch)
        OR (gb.epoch_mitra.epoch = EXCLUDED.epoch AND gb.epoch_mitra.nomor_awal_epoch = '{}'::jsonb AND EXCLUDED.nomor_awal_epoch <> '{}'::jsonb)`,
    [mitra, epoch, JSON.stringify(awal ?? {}), k.jam()]);
}

/** M4 / 3.5: pembalik atau terima yang asalnya belum ada → `menunggu_asal`. */
async function perluMenunggu(tx: Db, b: BadanIntake): Promise<boolean> {
  const ada = async (u: string) => !!(await barisPertama(tx, 'SELECT 1 FROM gb.dokumen WHERE uuid = $1', [u]));
  if (b.membalik_uuid) {
    if (await ada(b.membalik_uuid)) return false;
    // asal tidak dikenal sama sekali vs asal sedang menunggu: keduanya menunggu
    return true;
  }
  if (b.jenis === 'terima_kiriman') return !(await ada(b.isi.kiriman_uuid as string));
  return false;
}

let urutSavepoint = 0;

/** Kode PostgreSQL sementara: deadlock, serialisasi, batas waktu pernyataan, kelas koneksi 08, admin shutdown. */
export function galatSementara(e: unknown): boolean {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === 'string' && (['40P01', '40001', '57014', '57P01', '55P03'].includes(c) || c.startsWith('08'));
}

/** Asal pembalik ada dan sah untuk dibalik (sejenis, pengirim sama, aktif) — selain itu `rujukan_asing`. */
async function asalPembalikSah(tx: Db, b: BadanIntake): Promise<boolean> {
  const asal = await dokumen(tx, b.membalik_uuid!).catch(() => null);
  return !!asal && asal.jenis === b.jenis && asal.pengirim === b.pengirim && !asal.dibalik && !asal.membalik_uuid;
}

/**
 * Buat dokumen dari badan intake lalu terapkan efeknya di SAVEPOINT. Efek gagal →
 * ROLLBACK TO SAVEPOINT, dokumen disimpan ulang tanpa efek bertanda `efek_gagal` + antrean KG.
 */
async function prosesDokumen(tx: Db, k: Konteks, b: BadanIntake): Promise<string[]> {
  const dasar: Tanda[] = [];
  if (bandingkanVersi(b.versi_kontrak) === 'minor_lebih_baru') dasar.push('versi_baru');
  const ganda = await barisPertama(tx,
    `SELECT 1 FROM gb.dokumen WHERE pengirim = $1 AND epoch_pengirim = $2 AND jenis = $3 AND nomor = $4
       AND NOT (tanda @> ARRAY['nomor_ganda']::text[]) AND uuid <> $5`, [b.pengirim, b.epoch_pengirim, b.jenis, b.nomor, b.uuid]);
  if (ganda) dasar.push('nomor_ganda');
  const tk = await tanggalKunci(tx, LOKASI_GUDANG);
  if (tk && b.tanggal_bisnis < tk) dasar.push('telat');
  const nama = `efek_${++urutSavepoint}`;
  const hasil = await denganSavepoint(tx, nama, () => simpanIntake(tx, k, b, dasar, true));
  let tanda: string[];
  if (hasil.ok) tanda = hasil.nilai;
  else {
    // Galat sementara (deadlock, serialisasi, batas waktu, koneksi) bukan sifat dokumen:
    // lempar ulang agar `jalankan` mengulang tx atau POS mendapat 5xx lalu mengirim ulang.
    if (galatSementara(hasil.galat)) throw hasil.galat;
    if (b.membalik_uuid && (await asalPembalikSah(tx, b))) {
      // Pembalik yang efeknya gagal TIDAK disimpan sebagai salinan aktif (jumlah terhitung dua
      // kali): ditahan di kotak_masuk + antrean KG; diproses ulang lewat prosesMenunggu.
      await antreanKg(tx, k, b.uuid, 'pembalik_efek_gagal', { membalik_uuid: b.membalik_uuid, pesan: (hasil.galat as Error).message });
      await tx.query("UPDATE gb.kotak_masuk SET status = 'menunggu_asal', tanda = $3 WHERE pengirim = $1 AND dokumen_uuid = $2", [b.pengirim, b.uuid, teksArray(['efek_gagal'])]);
      return ['efek_gagal'];
    }
    tanda = await simpanIntake(tx, k, b, [...dasar, 'efek_gagal'], false);
    await antreanKg(tx, k, b.uuid, 'efek_gagal', { pesan: (hasil.galat as Error).message });
  }
  if (tanda.includes('nomor_ganda')) await antreanKg(tx, k, b.uuid, 'nomor_ganda', { nomor: b.nomor, jenis: b.jenis });
  await tx.query("UPDATE gb.kotak_masuk SET status = 'diproses', tanda = $3 WHERE pengirim = $1 AND dokumen_uuid = $2", [b.pengirim, b.uuid, teksArray(tanda)]);
  await prosesMenunggu(tx, k, b.uuid);
  return tanda;
}

/** Terapkan baris `menunggu_asal` yang merujuk dokumen ini (pembalik atau terima_kiriman), urut kedatangan. */
export async function prosesMenunggu(tx: Db, k: Konteks, uuid: string): Promise<number> {
  const r = await tx.query<{ payload: BadanIntake }>(
    `SELECT payload FROM gb.kotak_masuk WHERE status = 'menunggu_asal'
       AND (payload ->> 'membalik_uuid' = $1 OR (jenis = 'terima_kiriman' AND payload -> 'isi' ->> 'kiriman_uuid' = $1 AND payload ->> 'membalik_uuid' IS NULL))
     ORDER BY id`, [uuid]);
  for (const { payload } of r.rows) await prosesDokumen(tx, k, payload);
  return r.rows.length;
}

// ---------------- per jenis ----------------
interface ButirTerurai {
  bahan_id: string | null;
  bahan_dilaporkan: string | null;
  bahan_versi: number | null;
  jumlah_asal: string;
  satuan_id: string;
  dasar: string | null;
  bahan_uuid: string | null;
}

/** Bahan tak dikenal → bahan_id null + `bahan_tak_dikenal`; nonaktif → `ditandai_nonaktif`; konversi gagal → dasar null + `konversi_gagal`. */
async function uraiButir(tx: Db, it: Record<string, unknown>, fJumlah: string, tanda: Set<string>, pakaiVersi: boolean): Promise<ButirTerurai> {
  const bahanId = it.bahan_id as string;
  const jumlah = d3(it[fJumlah] as string);
  const satuan = it.satuan_id as string;
  const dikenal = await barisPertama(tx, 'SELECT 1 FROM gb.id_bahan WHERE bahan_id = $1', [bahanId]);
  if (!dikenal) {
    tanda.add('bahan_tak_dikenal');
    return { bahan_id: null, bahan_dilaporkan: bahanId, bahan_versi: null, jumlah_asal: jumlah, satuan_id: satuan, dasar: null, bahan_uuid: null };
  }
  const versi = pakaiVersi && Number.isSafeInteger(it.bahan_versi) ? (it.bahan_versi as number) : null;
  const bv = await bahanVersi(tx, bahanId, versi);
  const terkini = await bahanVersi(tx, bahanId);
  if (!bv) {
    tanda.add('konversi_gagal');
    return { bahan_id: bahanId, bahan_dilaporkan: null, bahan_versi: versi, jumlah_asal: jumlah, satuan_id: satuan, dasar: null, bahan_uuid: null };
  }
  if (!bv.aktif || !terkini?.aktif) tanda.add('ditandai_nonaktif');
  let dasar: string | null = null;
  try {
    dasar = konversiSatuan(jumlah, satuan, await konversiBahan(tx, bv.uuid));
  } catch (e) {
    if (!(e instanceof KonversiTidakAda)) throw e;
    tanda.add('konversi_gagal');
  }
  return { bahan_id: bahanId, bahan_dilaporkan: null, bahan_versi: bv.versi, jumlah_asal: jumlah, satuan_id: satuan, dasar, bahan_uuid: bv.uuid };
}

/** Outlet tak dikenal → `id_outlet` dari rujukan + tanda; nonaktif → `ditandai_nonaktif`. */
async function cekOutlet(tx: Db, outletId: string, tanda: Set<string>): Promise<boolean> {
  if (!(await barisPertama(tx, 'SELECT 1 FROM gb.id_outlet WHERE outlet_id = $1', [outletId]))) {
    tanda.add('outlet_tak_dikenal');
    return true;
  }
  const o = await barisPertama<{ aktif: boolean }>(tx, 'SELECT aktif FROM gb.outlet WHERE outlet_id = $1 ORDER BY versi DESC LIMIT 1', [outletId]);
  if (o && !o.aktif) tanda.add('ditandai_nonaktif');
  return false;
}

const STATUS_AWAL: Record<JenisIntakeGb, string | null> = {
  permintaan: 'Diajukan', terima_kiriman: 'Diproses', retur: 'Menunggu hitung', usulan_data: 'Baru', outlet: 'Diterima',
};

async function simpanIntake(tx: Db, k: Konteks, b: BadanIntake, dasar: readonly string[], efek: boolean): Promise<string[]> {
  const tanda = new Set<string>(dasar);
  const umum = {
    uuid: b.uuid, jenis: b.jenis, pengirim: b.pengirim, epoch_pengirim: b.epoch_pengirim, nomor: b.nomor, versi_kontrak: b.versi_kontrak,
    tanggal_bisnis: b.tanggal_bisnis, dibuat_oleh: null,
  } as const;
  const outletId = b.isi.outlet_id as string;

  // ---- pembalik dari POS ----
  if (b.membalik_uuid) {
    const asal = await dokumen(tx, b.membalik_uuid).catch(() => null);
    const asing = !asal || asal.jenis !== b.jenis || asal.pengirim !== b.pengirim || asal.dibalik || !!asal.membalik_uuid;
    if (asing || !efek) {
      if (asing) tanda.add('rujukan_asing');
      // disimpan tanpa diterapkan: salin kepala asal bila sejenis, selain itu bentuk dari isi
      if (asal && asal.jenis === b.jenis && !asal.dibalik && !asal.membalik_uuid && !asing) {
        await simpanDokumen(tx, k, { ...umum, tanda: [...tanda], salinDari: asal.uuid, membalik_uuid: null, tanpaPeriksaSaldo: true });
      } else {
        return simpanBaru(tx, k, b, tanda, false);
      }
      return [...tanda].sort();
    }
    return simpanPembalik(tx, k, b, asal, tanda);
  }
  return simpanBaru(tx, k, b, tanda, efek, outletId);
}

async function simpanPembalik(tx: Db, k: Konteks, b: BadanIntake, asal: { uuid: string; jenis: string }, tanda: Set<string>): Promise<string[]> {
  if (b.jenis === 'terima_kiriman') {
    const ki = (await barisPertama<{ k: string }>(tx, 'SELECT kiriman_uuid::text AS k FROM gb.terima_kiriman WHERE uuid = $1', [asal.uuid]))!.k;
    await kunciInduk(tx, k, [ki, asal.uuid]);
    await balikDokumen(tx, k, { asal: asal.uuid, oleh: null, statusAsal: 'Dibalik', uuid: b.uuid, pengirim: b.pengirim, epoch_pengirim: b.epoch_pengirim, nomor: b.nomor, versi_kontrak: b.versi_kontrak, tanda: [...tanda] });
    await turunkanStatusKiriman(tx, k, ki);
  } else if (b.jenis === 'permintaan') {
    await kunciInduk(tx, k, [asal.uuid]);
    const adaKiriman = await barisPertama(tx, `SELECT 1 FROM gb.kiriman ki JOIN gb.dokumen d ON d.uuid = ki.uuid WHERE ki.permintaan_uuid = $1 AND ${SQL_AKTIF('d')}`, [asal.uuid]);
    await balikDokumen(tx, k, { asal: asal.uuid, oleh: null, statusAsal: null, uuid: b.uuid, pengirim: b.pengirim, epoch_pengirim: b.epoch_pengirim, nomor: b.nomor, versi_kontrak: b.versi_kontrak, tanda: [...tanda] });
    if (adaKiriman) {
      await antreanKg(tx, k, b.uuid, 'pembatalan_permintaan_dengan_kiriman');
      await tulisStatus(tx, k, asal.uuid, 'Pembatalan ditahan', null);
    } else {
      const kp = await barisPertama<{ uuid: string }>(tx,
        `SELECT d.uuid::text FROM gb.keputusan_permintaan kp JOIN gb.dokumen d ON d.uuid = kp.uuid WHERE kp.permintaan_uuid = $1 AND ${SQL_AKTIF('d')}`, [asal.uuid]);
      if (kp) await balikDokumen(tx, k, { asal: kp.uuid, oleh: 'sys', alasan: 'dibatalkan pengirim' });
      await tulisStatus(tx, k, asal.uuid, 'Dibatalkan pengirim', null);
    }
  } else if (b.jenis === 'retur') {
    await kunciInduk(tx, k, [asal.uuid]);
    const adaTerima = await barisPertama(tx, `SELECT 1 FROM gb.terima_retur t JOIN gb.dokumen d ON d.uuid = t.uuid WHERE t.retur_uuid = $1 AND ${SQL_AKTIF('d')}`, [asal.uuid]);
    await balikDokumen(tx, k, { asal: asal.uuid, oleh: null, statusAsal: adaTerima ? null : 'Dibatalkan pengirim', uuid: b.uuid, pengirim: b.pengirim, epoch_pengirim: b.epoch_pengirim, nomor: b.nomor, versi_kontrak: b.versi_kontrak, tanda: [...tanda] });
    if (adaTerima) await antreanKg(tx, k, b.uuid, 'pembatalan_retur_sudah_diterima');
  } else {
    await balikDokumen(tx, k, { asal: asal.uuid, oleh: null, uuid: b.uuid, pengirim: b.pengirim, epoch_pengirim: b.epoch_pengirim, nomor: b.nomor, versi_kontrak: b.versi_kontrak, tanda: [...tanda] });
  }
  return [...tanda].sort();
}

async function simpanBaru(tx: Db, k: Konteks, b: BadanIntake, tanda: Set<string>, efek: boolean, outletId = b.isi.outlet_id as string): Promise<string[]> {
  const umum = {
    uuid: b.uuid, jenis: b.jenis, pengirim: b.pengirim, epoch_pengirim: b.epoch_pengirim, nomor: b.nomor, versi_kontrak: b.versi_kontrak,
    tanggal_bisnis: b.tanggal_bisnis, dibuat_oleh: null,
  } as const;
  const isi = b.isi;
  let outletBaru = false;
  if (b.jenis !== 'outlet') outletBaru = await cekOutlet(tx, outletId, tanda);
  const sebelumKepala = async () => {
    if (b.jenis === 'outlet') {
      await tx.query("INSERT INTO gb.id_outlet (outlet_id, dikenal_dari, dikenal_dari_uuid) VALUES ($1, 'dokumen_outlet', $2) ON CONFLICT (outlet_id) DO NOTHING", [outletId, b.uuid]);
    } else if (outletBaru) {
      await tx.query("INSERT INTO gb.id_outlet (outlet_id, dikenal_dari, dikenal_dari_uuid) VALUES ($1, 'rujukan_intake', $2) ON CONFLICT (outlet_id) DO NOTHING", [outletId, b.uuid]);
    }
  };
  const status = STATUS_AWAL[b.jenis];
  const st = status ? [{ status, oleh: null }] : [];
  const items = (isi.item ?? []) as Array<Record<string, unknown>>;

  switch (b.jenis) {
    case 'outlet': {
      if (await barisPertama(tx, 'SELECT 1 FROM gb.outlet WHERE outlet_id = $1 AND versi = $2 AND uuid <> $3', [outletId, isi.versi, b.uuid])) {
        tanda.add('versi_ganda');
        await antreanKg(tx, k, b.uuid, 'versi_ganda_outlet');
      }
      await simpanDokumen(tx, k, {
        ...umum, tanda: [...tanda], sebelumKepala,
        kepala: { outlet_id: outletId, versi: isi.versi, nama: isi.nama, badan_usaha: isi.badan_usaha, alamat_kirim: isi.alamat_kirim ?? null, aktif: isi.aktif !== false },
        status: st,
      });
      break;
    }
    case 'usulan_data': {
      await simpanDokumen(tx, k, {
        ...umum, tanda: [...tanda], sebelumKepala,
        kepala: { outlet_id: outletId, tipe: isi.tipe, isi: isi.usulan ?? {}, alasan: (isi.alasan as string) ?? null }, status: st,
      });
      break;
    }
    case 'permintaan': {
      const butir = [];
      for (const [i, it] of items.entries()) {
        const u = await uraiButir(tx, it, 'jumlah', tanda, true);
        butir.push({ baris: i + 1, bahan_id: u.bahan_id, bahan_dilaporkan: u.bahan_dilaporkan, bahan_versi: u.bahan_versi, jumlah_asal: u.jumlah_asal, satuan_id: u.satuan_id, jumlah_dasar: u.dasar });
      }
      await simpanDokumen(tx, k, { ...umum, tanda: [...tanda], sebelumKepala, kepala: { outlet_id: outletId, catatan: (isi.catatan as string) ?? null }, butir: [{ tabel: 'permintaan_item', baris: butir }], status: st });
      break;
    }
    case 'retur': {
      const butir = [];
      for (const [i, it] of items.entries()) {
        const u = await uraiButir(tx, it, 'jumlah', tanda, false);
        butir.push({
          baris: i + 1, bahan_id: u.bahan_id, bahan_dilaporkan: u.bahan_dilaporkan, lot_dilaporkan: typeof it.lot_id === 'string' && UUID.test(it.lot_id) ? it.lot_id : null,
          kedaluwarsa_usulan: typeof it.kedaluwarsa === 'string' && TGL.test(it.kedaluwarsa) ? it.kedaluwarsa : null, jumlah_asal: u.jumlah_asal, satuan_id: u.satuan_id, jumlah_dasar: u.dasar,
        });
      }
      await simpanDokumen(tx, k, {
        ...umum, tanda: [...tanda], sebelumKepala,
        kepala: { outlet_id: outletId, alasan: isi.alasan ?? 'berlebih', rujukan_kiriman: typeof isi.kiriman_uuid === 'string' && UUID.test(isi.kiriman_uuid) ? isi.kiriman_uuid : null },
        butir: [{ tabel: 'retur_item', baris: butir }], status: st,
      });
      break;
    }
    case 'terima_kiriman':
      await simpanTerima(tx, k, b, tanda, efek, sebelumKepala, umum);
      break;
  }
  if (tanda.has('bahan_tak_dikenal') || tanda.has('konversi_gagal') || tanda.has('outlet_tak_dikenal')) {
    await antreanKg(tx, k, b.uuid, 'intake_bertanda', { tanda: [...tanda].sort() });
  }
  return [...tanda].sort();
}

/**
 * 3.5 aditif: per bahan `jumlah_diterapkan` = min(diterima, sisa DP bahan itu),
 * dibagi ke lot oleh R5b; `dalam_perjalanan` −diterapkan di DP; kelebihan tanpa mutasi.
 */
async function simpanTerima(
  tx: Db, k: Konteks, b: BadanIntake, tanda: Set<string>, efek: boolean, sebelumKepala: () => Promise<void>,
  umum: Record<string, unknown> & { uuid: string },
): Promise<void> {
  const kiriman = b.isi.kiriman_uuid as string;
  await kunciInduk(tx, k, [kiriman]);
  // jalur efek_gagal (efek = false) tidak memeriksa kiriman sama sekali
  const kd = efek ? await dokumen(tx, kiriman, 'kiriman') : null;
  const batas = kd ? (await barisPertama<{ b: Date }>(tx, 'SELECT batas_terima_pada AS b FROM gb.kiriman WHERE uuid = $1', [kiriman]))!.b : null;
  const diterimaPada = new Date(b.isi.diterima_pada as string);
  if (batas && !Number.isNaN(diterimaPada.getTime()) && diterimaPada > new Date(batas)) tanda.add('telat');
  if (kd?.dibalik) tanda.add('kiriman_dibalik');
  const terapkan = !!kd && !kd.dibalik;
  // sisa DP per lot dalam urutan baris kiriman (R5b)
  const lot = !terapkan ? [] : (await tx.query<{ bahan_id: string; lot_id: string; sisa: string }>(
    `SELECT ki.bahan_id, ki.lot_id::text, coalesce(s.sisa, 0)::numeric(18,3)::text AS sisa
     FROM (SELECT DISTINCT ON (lot_id) bahan_id, lot_id, baris FROM gb.kiriman_item WHERE dokumen_uuid = $1 ORDER BY lot_id, baris) ki
     LEFT JOIN gb.sisa_dp s ON s.kiriman_uuid = $1 AND s.lot_id = ki.lot_id ORDER BY ki.baris`, [kiriman])).rows;
  if (terapkan) await kunciSaldo(tx, k, lot.map((l) => ({ lokasi_id: LOKASI_DP, lot_id: l.lot_id })));
  const butir: Array<Record<string, unknown>> = [];
  const mutasi: MutasiBaru[] = [];
  const items = (b.isi.item ?? []) as Array<Record<string, unknown>>;
  for (const [i, it] of items.entries()) {
    const baris = i + 1;
    const u = await uraiButir(tx, it, 'jumlah_diterima', tanda, true);
    let diterapkan = '0.000';
    if (u.dasar !== null && u.bahan_id && terapkan) {
      const milik = lot.filter((l) => l.bahan_id === u.bahan_id);
      const sisa = milik.reduce((a, l) => tambah(a, l.sisa), '0.000');
      diterapkan = bandingkan(u.dasar, sisa) <= 0 ? u.dasar : sisa;
      for (const bagi of bagiTerimaKeLot(milik.map((l) => ({ lot_id: l.lot_id, sisa: l.sisa })), diterapkan)) {
        if (!positif(bagi.jumlah)) continue;
        mutasi.push({ baris_dokumen: baris, jenis_mutasi: 'dalam_perjalanan', lokasi_id: LOKASI_DP, bahan_id: u.bahan_id, lot_id: bagi.lot_id, jumlah: neg(bagi.jumlah), kiriman_uuid: kiriman });
        const l = milik.find((x) => x.lot_id === bagi.lot_id)!;
        l.sisa = tambah(l.sisa, neg(bagi.jumlah));
      }
    }
    const kelebihan = u.dasar === null ? '0.000' : tambah(u.dasar, neg(diterapkan));
    if (positif(kelebihan)) tanda.add('kelebihan');
    butir.push({
      baris, bahan_id: u.bahan_id, bahan_dilaporkan: u.bahan_dilaporkan, bahan_versi: u.bahan_versi, jumlah_asal: u.jumlah_asal, satuan_id: u.satuan_id,
      jumlah_diterima: u.dasar, jumlah_diterapkan: diterapkan, jumlah_kelebihan: kelebihan,
    });
  }
  await simpanDokumen(tx, k, {
    ...(umum as { uuid: string; jenis: 'terima_kiriman'; tanggal_bisnis: string; dibuat_oleh: null }), tanda: [...tanda], sebelumKepala,
    kepala: { kiriman_uuid: kiriman, outlet_id: b.isi.outlet_id, diterima_pada: Number.isNaN(diterimaPada.getTime()) ? k.jam() : diterimaPada },
    butir: [{ tabel: 'terima_kiriman_item', baris: butir }], mutasi, status: [{ status: 'Diproses', oleh: null }],
  });
  if (tanda.has('kelebihan') || tanda.has('kiriman_dibalik')) await antreanKg(tx, k, b.uuid, tanda.has('kiriman_dibalik') ? 'kiriman_dibalik' : 'kelebihan');
  if (efek) await turunkanStatusKiriman(tx, k, kiriman);
}
