/**
 * Penjadwal pekerja GB: `jalankanPekerja` menjalankan semua tugas yang jatuh tempo
 * satu kali (galat satu tugas tidak menghentikan tugas lain); `mulaiPekerja` memutar
 * `jalankanPekerja` tanpa batas (pola `http/putaran-pengantar.ts`: AbortController,
 * tidur dapat diganti, galat tidak mematikan putaran).
 */
import type { Db } from '../db/db.ts';
import type { Konteks } from '../layanan/dasar.ts';
import { tandaiTerlambat } from '../layanan/distribusi.ts';
import { catatAlarm, selesaikanAlarm, tulisTandaBatas } from '../layanan/jalur.ts';
import type { Penyimpan } from '../layanan/penyimpan.ts';
import {
  bersihkanSesi, kelolaPartisiDetak, pastikanPeriode, pengingatMenungguAsal, peringatanUmurVerifikasi, rekonsiliasiHarian, ringkasanTerjadwal,
  tulisDetak, unggahTertunda, type SumberBerkas,
} from './tugas.ts';

/** Urutan = urutan eksekusi (partisi sebelum detak agar baris tidak jatuh ke partisi bawaan). */
export const DAFTAR_TUGAS = [
  'partisi_detak', 'periode', 'detak', 'unggah_tertunda', 'terlambat', 'umur_verifikasi', 'menunggu_asal',
  'rekonsiliasi', 'ringkasan', 'tanda_batas', 'sesi',
] as const;
export type NamaTugas = (typeof DAFTAR_TUGAS)[number];

/** Jeda minimum antarjalan per tugas, ms [contoh]. */
export const JEDA_BAWAAN: Readonly<Record<NamaTugas, number>> = {
  partisi_detak: 3_600_000, periode: 3_600_000, detak: 10_000, unggah_tertunda: 60_000, terlambat: 60_000,
  umur_verifikasi: 3_600_000, menunggu_asal: 300_000, rekonsiliasi: 3_600_000, ringkasan: 3_600_000, tanda_batas: 300_000, sesi: 3_600_000,
};

/** Waktu jalan terakhir per tugas (ms epoch, jam `k`). Disimpan pemanggil antarputaran. */
export interface KeadaanPekerja {
  terakhir: Partial<Record<NamaTugas, number>>;
}

export interface OpsiPekerja {
  /** Bucket GB; bawaan `k.penyimpan`. Tanpa penyimpan → unggah dan tanda batas dilewati. */
  penyimpan?: Penyimpan;
  /** Salinan lokal foto; tanpa ini unggah tertunda dilewati. */
  sumberBerkas?: SumberBerkas;
  /** Koneksi pemilik skema untuk DDL partisi `detak`; tanpa ini partisi dilewati. */
  dbPemilik?: Db;
  /** Tanpa keadaan: semua tugas dianggap jatuh tempo (semua tugas idempoten). */
  keadaan?: KeadaanPekerja;
  jeda?: Partial<Record<NamaTugas, number>>;
  /** Batasi ke tugas tertentu. */
  hanya?: readonly NamaTugas[];
  retensiDetakHari?: number;
  partisiKeDepanHari?: number;
  /** Ambang pengingat `menunggu_asal` (ms) [contoh 1 jam]. */
  batasMenungguAsalMs?: number;
  acak?: () => number;
}

export interface HasilPekerja {
  dijalankan: NamaTugas[];
  /** Belum jatuh tempo, di luar `hanya`, atau prasyarat (penyimpan, sumber, dbPemilik) tidak ada. */
  dilewati: NamaTugas[];
  galat: Array<{ tugas: NamaTugas; galat: unknown }>;
  hasil: Partial<Record<NamaTugas, unknown>>;
}

/** Gagal menulis `tanda_batas` (bucket mati) → alarm Kesehatan (GB-RINCI 7); sukses → alarm selesai. */
async function tandaBatasDenganAlarm(k: Konteks, penyimpan: Penyimpan): Promise<unknown> {
  let t: unknown;
  try {
    t = await tulisTandaBatas(k, penyimpan);
  } catch (e) {
    await catatAlarm(k, 'tanda_batas', (e as Error).message);
    throw e;
  }
  await selesaikanAlarm(k, 'tanda_batas');
  return t;
}

export async function jalankanPekerja(k: Konteks, o: OpsiPekerja = {}): Promise<HasilPekerja> {
  const penyimpan = o.penyimpan ?? k.penyimpan;
  const sumber = o.sumberBerkas;
  const dbPemilik = o.dbPemilik;
  const pelaksana: Record<NamaTugas, (() => Promise<unknown>) | null> = {
    partisi_detak: dbPemilik ? () => kelolaPartisiDetak(dbPemilik, () => k.jam(), { hariKeDepan: o.partisiKeDepanHari, retensiHari: o.retensiDetakHari }) : null,
    periode: () => pastikanPeriode(k),
    detak: () => tulisDetak(k),
    unggah_tertunda: penyimpan && sumber ? () => unggahTertunda(k, sumber, penyimpan, { acak: o.acak }) : null,
    terlambat: () => tandaiTerlambat(k),
    umur_verifikasi: () => peringatanUmurVerifikasi(k),
    menunggu_asal: () => pengingatMenungguAsal(k, { batasMs: o.batasMenungguAsalMs }),
    rekonsiliasi: () => rekonsiliasiHarian(k),
    ringkasan: () => ringkasanTerjadwal(k),
    tanda_batas: penyimpan ? () => tandaBatasDenganAlarm(k, penyimpan) : null,
    sesi: () => bersihkanSesi(k),
  };
  const hasil: HasilPekerja = { dijalankan: [], dilewati: [], galat: [], hasil: {} };
  for (const t of DAFTAR_TUGAS) {
    const fn = pelaksana[t];
    const sekarang = k.jam().getTime();
    const terakhir = o.keadaan?.terakhir[t];
    const jatuhTempo = terakhir === undefined || sekarang - terakhir >= (o.jeda?.[t] ?? JEDA_BAWAAN[t]);
    if (!fn || !jatuhTempo || (o.hanya && !o.hanya.includes(t))) {
      hasil.dilewati.push(t);
      continue;
    }
    // dicatat sebelum dijalankan: tugas yang gagal dicoba lagi pada jeda berikutnya, bukan tiap putaran
    if (o.keadaan) o.keadaan.terakhir[t] = sekarang;
    hasil.dijalankan.push(t);
    try {
      hasil.hasil[t] = await fn();
    } catch (e) {
      hasil.galat.push({ tugas: t, galat: e });
    }
  }
  return hasil;
}

export interface OpsiMulaiPekerja extends OpsiPekerja {
  /** Jeda antarputaran [contoh 1 s]; jadwal per tugas tetap `jeda`/`JEDA_BAWAAN`. */
  jedaPutaranMs?: number;
  saatGalat?: (e: unknown, tugas: NamaTugas | null) => void;
  saatPutaran?: (h: HasilPekerja) => void;
  /** Diganti dalam uji. */
  tidur?: (ms: number, sinyal: AbortSignal) => Promise<void>;
}

const tidurBiasa = (ms: number, sinyal: AbortSignal): Promise<void> =>
  new Promise((selesai) => {
    const t = setTimeout(selesai, ms);
    sinyal.addEventListener('abort', () => { clearTimeout(t); selesai(); }, { once: true });
  });

export interface PekerjaBerjalan {
  readonly keadaan: KeadaanPekerja;
  /** Hentikan dan tunggu putaran yang sedang berjalan selesai. */
  henti(): Promise<void>;
}

export function mulaiPekerja(k: Konteks, o: OpsiMulaiPekerja = {}): PekerjaBerjalan {
  const ctl = new AbortController();
  const tidur = o.tidur ?? tidurBiasa;
  const keadaan = o.keadaan ?? { terakhir: {} };
  const selesai = (async () => {
    while (!ctl.signal.aborted) {
      try {
        const h = await jalankanPekerja(k, { ...o, keadaan });
        for (const g of h.galat) o.saatGalat?.(g.galat, g.tugas);
        o.saatPutaran?.(h);
      } catch (e) {
        o.saatGalat?.(e, null);
      }
      if (!ctl.signal.aborted) await tidur(o.jedaPutaranMs ?? 1000, ctl.signal);
    }
  })();
  return {
    keadaan,
    async henti() {
      ctl.abort();
      await selesai;
    },
  };
}
