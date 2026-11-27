/**
 * Ketik ulang dokumen GB yang hilang setelah pemulihan (GB-RINCI 6 "Ketik ulang dokumen
 * hilang", 3.5 "termasuk ketik ulang", 7 "Pemulihan GB"; V2 5.5). Dokumen web GB yang
 * dibuat dalam jendela RPO hilang dari klaster pulih; nomornya tetap tercatat di
 * `tanda_batas` dan `pulihkanGb` memajukan penghitung melewatinya, sehingga nomor itu
 * menjadi bolong di deret GB. Dokumen dibuat ulang dengan uuid dan nomor ASLI (epoch asli)
 * tanpa menaikkan penghitung; `terima_kiriman`/pembalik POS yang `menunggu_asal`
 * diproses di tx yang sama (lewat `kirimTx` → `prosesMenunggu`).
 *
 * Jenis yang boleh diketik ulang = dokumen distribusi yang GB terbitkan ke POS dan
 * dirujuk dokumen POS: `keputusan_permintaan`, `kiriman`, `terima_retur`. Data induk
 * (bahan, vendor, harga) diganti lewat versi baru di layar Data induk (versi = kunci
 * alami, bukan nomor); dokumen gudang internal tidak dirujuk POS.
 */
import type { JenisDokumenGb } from '@sti/kontrak-dokumen';
import type { Db } from '../db/db.ts';
import { barisPertama, epochGb, jalankan, wajibIzin, type Konteks } from './dasar.ts';
import {
  kirimTx, putusPermintaanTx, terimaReturTx, type MasukanKeputusan, type MasukanKiriman, type MasukanTerimaRetur, type NomorAsli,
} from './distribusi.ts';
import { galat } from './galat.ts';
import { KUNCI_TANDA_BATAS, type TandaBatas } from './jalur.ts';

export const JENIS_KETIK_ULANG = ['keputusan_permintaan', 'kiriman', 'terima_retur'] as const satisfies readonly JenisDokumenGb[];
export type JenisKetikUlang = (typeof JENIS_KETIK_ULANG)[number];

export interface DokumenHilang {
  /** Nomor GB bolong per jenis (1..penghitung tanpa dokumen `pengirim = 'gb'`). */
  nomor_hilang: Record<string, number[]>;
  /** Isi `tanda_batas` terakhir di bucket (null bila tidak ada/terbaca). */
  tanda_batas: TandaBatas | null;
  /** `kotak_masuk` `menunggu_asal`: `asal_uuid` = dokumen GB yang dirujuk dan belum ada. */
  menunggu_asal: Array<{ id: number; pengirim: string; jenis: string; nomor: number; dokumen_uuid: string; asal_uuid: string | null; asal_jenis: string | null; diterima_pada: string }>;
  jenis_boleh: readonly string[];
}

export async function bacaDokumenHilang(k: Konteks): Promise<DokumenHilang> {
  const bolong = await k.db.query<{ jenis: string; nomor: number[] }>(
    `SELECT p.jenis, array_agg(n ORDER BY n)::int[] AS nomor
     FROM gb.penghitung_nomor p CROSS JOIN LATERAL generate_series(1, p.terakhir) n
     WHERE NOT EXISTS (SELECT 1 FROM gb.dokumen d WHERE d.pengirim = 'gb' AND d.jenis = p.jenis AND d.nomor = n)
     GROUP BY p.jenis ORDER BY p.jenis`);
  let tb: TandaBatas | null = null;
  try {
    const t = await k.penyimpan?.baca(KUNCI_TANDA_BATAS);
    tb = t ? (JSON.parse(t) as TandaBatas) : null;
  } catch {
    tb = null;
  }
  const menunggu = await k.db.query<{ id: number; pengirim: string; jenis: string; nomor: number; dokumen_uuid: string; balik: string | null; kiriman: string | null; diterima_pada: Date }>(
    `SELECT id::int, pengirim, jenis, nomor::int, dokumen_uuid::text,
            payload ->> 'membalik_uuid' AS balik, payload -> 'isi' ->> 'kiriman_uuid' AS kiriman, diterima_pada
     FROM gb.kotak_masuk WHERE status = 'menunggu_asal' ORDER BY id LIMIT 500`);
  return {
    nomor_hilang: Object.fromEntries(bolong.rows.map((r) => [r.jenis, r.nomor])),
    tanda_batas: tb,
    menunggu_asal: menunggu.rows.map((r) => ({
      id: r.id, pengirim: r.pengirim, jenis: r.jenis, nomor: r.nomor, dokumen_uuid: r.dokumen_uuid,
      // pembalik menunggu asal sejenis; terima_kiriman menunggu kirimannya
      asal_uuid: r.balik ?? r.kiriman, asal_jenis: r.balik ? r.jenis : r.kiriman ? 'kiriman' : null,
      diterima_pada: new Date(r.diterima_pada).toISOString(),
    })),
    jenis_boleh: JENIS_KETIK_ULANG,
  };
}

export type MasukanKetikUlang =
  | { jenis: 'kiriman'; nomor: number; epoch_pengirim?: number; oleh: string; isi: Omit<MasukanKiriman, 'oleh'> }
  | { jenis: 'keputusan_permintaan'; nomor: number; epoch_pengirim?: number; oleh: string; isi: Omit<MasukanKeputusan, 'oleh'> }
  | { jenis: 'terima_retur'; nomor: number; epoch_pengirim?: number; oleh: string; isi: Omit<MasukanTerimaRetur, 'oleh'> };

/**
 * Epoch tempat nomor itu diterbitkan: epoch dokumen GB sejenis terdekat di bawahnya;
 * tanpa tetangga bawah → epoch sebelum pemulihan terakhir (nomor bolong selalu < nomor
 * awal epoch berjalan, karena `pulihkanGb` memajukan penghitung).
 */
async function epochAsli(tx: Db, jenis: string, nomor: number): Promise<number> {
  const bawah = await barisPertama<{ e: number }>(tx,
    "SELECT epoch_pengirim::int AS e FROM gb.dokumen WHERE pengirim = 'gb' AND jenis = $1 AND nomor < $2 ORDER BY nomor DESC LIMIT 1", [jenis, nomor]);
  return bawah?.e ?? Math.max(1, (await epochGb(tx)) - 1);
}

/** `POST /pemulihan/ketik-ulang` (aksi `dokumen_hilang.ketik`, KG/OW). Idempoten per uuid (3(c)). */
export function ketikUlangDokumen(k: Konteks, m: MasukanKetikUlang) {
  const uuid = m.isi.uuid;
  return jalankan(k, { aksi: 'dokumen_hilang.ketik', oleh: m.oleh, idempoten: { uuid, isi: m } }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'dokumen_hilang.ketik');
    if (!(JENIS_KETIK_ULANG as readonly string[]).includes(m.jenis)) {
      galat('BENTUK_RUSAK', `jenis ${m.jenis} tidak bisa diketik ulang; yang boleh: ${JENIS_KETIK_ULANG.join(', ')}`);
    }
    if (!Number.isSafeInteger(m.nomor) || m.nomor <= 0) galat('BENTUK_RUSAK', 'nomor bilangan bulat positif');
    // dua ketik ulang paralel untuk nomor yang sama: yang kedua menunggu lalu melihat nomor terpakai
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`ketik-ulang:${m.jenis}:${m.nomor}`]);
    const terakhir = (await barisPertama<{ t: number }>(tx, 'SELECT terakhir::int AS t FROM gb.penghitung_nomor WHERE jenis = $1', [m.jenis]))?.t ?? 0;
    if (m.nomor > terakhir) galat('STATUS_TIDAK_SAH', `nomor ${m.nomor} > penghitung ${m.jenis} (${terakhir}): bukan nomor hilang`, { penghitung: terakhir });
    const dipakai = await barisPertama<{ uuid: string }>(tx,
      "SELECT uuid::text FROM gb.dokumen WHERE pengirim = 'gb' AND jenis = $1 AND nomor = $2 LIMIT 1", [m.jenis, m.nomor]);
    if (dipakai) galat('STATUS_TIDAK_SAH', `nomor ${m.jenis} ${m.nomor} sudah dipakai`, { uuid: dipakai.uuid });
    const kini = await epochGb(tx);
    const epoch = m.epoch_pengirim ?? (await epochAsli(tx, m.jenis, m.nomor));
    if (!Number.isSafeInteger(epoch) || epoch < 1 || epoch > kini) galat('BENTUK_RUSAK', `epoch_pengirim 1..${kini}`);
    const asli: NomorAsli = { nomor: m.nomor, epoch_pengirim: epoch };
    const hasil = m.jenis === 'kiriman'
      ? await kirimTx(tx, k, { ...m.isi, oleh: m.oleh }, asli)
      : m.jenis === 'keputusan_permintaan'
        ? await putusPermintaanTx(tx, k, { ...m.isi, oleh: m.oleh }, asli)
        : await terimaReturTx(tx, k, { ...m.isi, oleh: m.oleh }, asli);
    return { ...hasil, jenis: m.jenis, epoch_pengirim: epoch };
  });
}
