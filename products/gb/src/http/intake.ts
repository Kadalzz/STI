/**
 * Penangan HTTP intake dari POS (GB-RINCI 5.a, tugas 15-17), terpisah dari soket agar
 * bisa diuji tanpa jaringan: `POST /intake/v1/dokumen` dan `GET /intake/v1/nomor-terakhir`.
 * Urutan pemeriksaan: token (401) → ukuran (413) → `X-Pengirim` (403) → JSON (400) →
 * header = badan (400) → layanan `intake`. Aturan bisnis tidak pernah menolak (5.a).
 */
import type { Konteks } from '../layanan/dasar.ts';
import { GalatLayanan, galat } from '../layanan/galat.ts';
import { bacaNomorDiterima, intake } from '../layanan/intake.ts';
import { mitraDariToken } from './token.ts';

/** Batas badan intake [contoh]: 1 MiB. */
export const BATAS_BADAN_BYTE = 1024 * 1024;

export interface PermintaanHttp {
  metode: string;
  /** Path tanpa query string. */
  path: string;
  /** Nama header huruf kecil. */
  header: Record<string, string | undefined>;
  badan: Buffer;
}

export interface ResponsHttp {
  status: number;
  badan: unknown;
}

/** Cara menyediakan `Konteks` per permintaan (kolam koneksi nanti; uji: konteks tunggal). */
export type DenganKonteks = <T>(fn: (k: Konteks) => Promise<T>) => Promise<T>;

export const konteksTunggal = (k: Konteks): DenganKonteks => (fn) => fn(k);

const PATH_DOKUMEN = '/intake/v1/dokumen';
const PATH_NOMOR = '/intake/v1/nomor-terakhir';

/** Header wajib POST dokumen; X-Waktu-Kirim dan X-Nomor-Awal-Epoch opsional. */
const WAJIB = ['idempotency-key', 'x-pengirim', 'x-jenis-dokumen', 'x-nomor-dokumen', 'x-versi-kontrak', 'x-epoch-pengirim'] as const;

function galatKeRespons(e: unknown): ResponsHttp {
  if (e instanceof GalatLayanan) return { status: e.status, badan: { galat: { kode: e.kode, pesan: e.message, ...(e.detail ? { detail: e.detail } : {}) } } };
  // Galat tak terduga: tanpa bocoran isi; pemanggil mengulang (kunci idempotensi menjamin aman).
  return { status: 500, badan: { galat: { kode: 'GALAT_INTERNAL', pesan: 'galat tak terduga; ulangi' } } };
}

function bacaNomorAwalEpoch(nilai: string | undefined): Record<string, number> | null {
  if (nilai === undefined || nilai === '') return null;
  let j: unknown;
  try {
    j = JSON.parse(nilai);
  } catch {
    return galat('BENTUK_RUSAK', 'X-Nomor-Awal-Epoch bukan JSON');
  }
  if (!j || typeof j !== 'object' || Array.isArray(j) || !Object.values(j).every((n) => Number.isSafeInteger(n) && (n as number) > 0)) {
    return galat('BENTUK_RUSAK', 'X-Nomor-Awal-Epoch harus objek jenis → nomor bilangan bulat positif');
  }
  return j as Record<string, number>;
}

/** Header harus sama dengan badan untuk pengirim, jenis, nomor, uuid, versi, epoch (5.a). */
function cocokkanHeader(h: PermintaanHttp['header'], b: Record<string, unknown>): void {
  for (const nama of WAJIB) if (!h[nama]) galat('BENTUK_RUSAK', `header ${nama} tidak ada`);
  const sama: Array<[string, unknown, string]> = [
    ['Idempotency-Key', b.uuid, h['idempotency-key']!],
    ['X-Jenis-Dokumen', b.jenis, h['x-jenis-dokumen']!],
    ['X-Nomor-Dokumen', b.nomor, h['x-nomor-dokumen']!],
    ['X-Versi-Kontrak', b.versi_kontrak, h['x-versi-kontrak']!],
    ['X-Epoch-Pengirim', b.epoch_pengirim, h['x-epoch-pengirim']!],
  ];
  for (const [nama, dariBadan, dariHeader] of sama) {
    if (String(dariBadan) !== dariHeader) galat('BENTUK_RUSAK', `${nama} ≠ badan`);
  }
  if (h['x-waktu-kirim'] !== undefined && Number.isNaN(Date.parse(h['x-waktu-kirim']))) galat('BENTUK_RUSAK', 'X-Waktu-Kirim bukan RFC 3339');
}

/** `batas` = konfigurasi `GB_BATAS_BADAN_BYTE` (bawaan 1 MiB). */
export async function tanganiIntake(dengan: DenganKonteks, req: PermintaanHttp, batas: number = BATAS_BADAN_BYTE): Promise<ResponsHttp> {
  const dokumen = req.path === PATH_DOKUMEN;
  const nomor = req.path === PATH_NOMOR;
  if (!dokumen && !nomor) return { status: 404, badan: { galat: { kode: 'TIDAK_ADA', pesan: 'path tidak dikenal' } } };
  if ((dokumen && req.metode !== 'POST') || (nomor && req.metode !== 'GET')) {
    return { status: 405, badan: { galat: { kode: 'METODE', pesan: 'metode tidak diizinkan' } } };
  }
  try {
    return await dengan(async (k) => {
      const pengirim = await mitraDariToken(k.db, req.header.authorization, k.jam());
      if (nomor) return { status: 200, badan: await bacaNomorDiterima(k.db, pengirim) };

      if (req.badan.length > batas) galat('TERLALU_BESAR', `badan > ${batas} byte`);
      if (req.header['x-pengirim'] !== undefined && req.header['x-pengirim'] !== pengirim) {
        galat('PENGIRIM', `X-Pengirim ${req.header['x-pengirim']} ≠ pengirim dari token`);
      }
      let badan: unknown;
      try {
        badan = JSON.parse(req.badan.toString('utf8'));
      } catch {
        return galat('BENTUK_RUSAK', 'badan bukan JSON');
      }
      if (!badan || typeof badan !== 'object' || Array.isArray(badan)) galat('BENTUK_RUSAK', 'badan bukan objek');
      cocokkanHeader(req.header, badan as Record<string, unknown>);
      const nomorAwal = bacaNomorAwalEpoch(req.header['x-nomor-awal-epoch']);
      const { menunggu_asal: _menunggu, ...hasil } = await intake(k, { pengirim, badan, nomor_awal_epoch: nomorAwal });
      return { status: 200, badan: hasil };
    });
  } catch (e) {
    return galatKeRespons(e);
  }
}
