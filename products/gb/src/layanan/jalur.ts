/**
 * Jalur dokumen keluar dan operasi (GB-RINCI 5.b, 2.6, 4.6, 7; tugas 16, 24, 29):
 * pengantar `kotak_keluar`, rekonsiliasi `nomor_berurutan`, `ringkasan_harian`,
 * `tanda_batas`, prosedur pulih.
 */
import { kanonik } from '@sti/kontrak-dokumen';
import type { Db } from '../db/db.ts';
import { isiRingkasanHarian } from '../rumus/index.ts';
import { barisPertama, epochGb, type Konteks } from './dasar.ts';
import { DRAF_PEMULIHAN } from './intake.ts';
import type { Penyimpan } from './penyimpan.ts';

// ======================= pengantar keluar =======================
export interface KirimanKeluar {
  penerima: string;
  jenis: string;
  nomor: number;
  payload: Record<string, unknown>;
  header: Record<string, string>;
}

export interface ResponsPenerima {
  status: number;
  nomor_berurutan?: Record<string, number>;
  epoch_penerima?: number;
}

/** Klien HTTP ke POS (token arah GB→POS). Diganti POS tiruan dalam uji. */
export interface KlienPenerima {
  kirim(k: KirimanKeluar): Promise<ResponsPenerima>;
  nomorTerakhir(): Promise<{ nomor_berurutan: Record<string, number>; epoch_penerima: number }>;
}

/** Jeda ulang: 1 s, 2 s, 4 s ... maks 5 menit [contoh], ±20%. */
export function jedaUlang(percobaan: number, acak: () => number = Math.random): number {
  const dasar = Math.min(2 ** Math.max(0, percobaan - 1), 300) * 1000;
  return Math.round(dasar * (0.8 + 0.4 * acak()));
}

export interface HasilPengantar {
  terkirim: number;
  ditahan: number;
  gagal: number;
  dikembalikan: number;
}

/**
 * Satu putaran pengantar per penerima, urut `kotak_keluar.id`, tanpa menahan tx
 * selama HTTP. 2xx → terkirim (+ rekonsiliasi dari respons); 400/409/422 → ditahan
 * (tidak menghalangi baris lain); 401/403 → alarm konfigurasi, ulang; 5xx/timeout →
 * ulang dengan jeda, putaran berhenti agar urutan terjaga. Ulang tanpa batas.
 */
export async function jalankanPengantar(k: Konteks, klien: KlienPenerima, o: { penerima?: string; batas?: number; acak?: () => number } = {}): Promise<HasilPengantar> {
  const penerima = o.penerima ?? 'pos';
  const hasil: HasilPengantar = { terkirim: 0, ditahan: 0, gagal: 0, dikembalikan: 0 };
  const baris = (await k.db.query<{ id: number; jenis: string; nomor: number; payload: Record<string, unknown>; percobaan: number; dokumen_uuid: string }>(
    `SELECT id::int, jenis, nomor::int, payload, percobaan, dokumen_uuid::text FROM gb.kotak_keluar
     WHERE penerima = $1 AND status = 'antre' AND coba_lagi_pada <= $2 ORDER BY id LIMIT $3`, [penerima, k.jam(), o.batas ?? 1000])).rows;
  let dijawabSah = false;
  const pulih = await barisPertama<{ isi: { nomor_awal_epoch?: Record<string, number> } }>(k.db, "SELECT isi FROM gb.draf WHERE draf_id = $1 AND jenis = 'pemulihan'", [DRAF_PEMULIHAN]);
  for (const b of baris) {
    const header: Record<string, string> = {
      'Idempotency-Key': b.dokumen_uuid, 'X-Pengirim': 'gb', 'X-Jenis-Dokumen': b.jenis, 'X-Nomor-Dokumen': String(b.nomor),
      'X-Versi-Kontrak': String(b.payload.versi_kontrak), 'X-Waktu-Kirim': k.jam().toISOString(), 'X-Epoch-Pengirim': String(b.payload.epoch_pengirim),
    };
    if (pulih?.isi.nomor_awal_epoch) header['X-Nomor-Awal-Epoch'] = JSON.stringify(pulih.isi.nomor_awal_epoch);
    let r: ResponsPenerima;
    try {
      r = await klien.kirim({ penerima, jenis: b.jenis, nomor: b.nomor, payload: b.payload, header });
    } catch (e) {
      r = { status: 599, nomor_berurutan: undefined };
      void e;
    }
    if (r.status === 401 || r.status === 403) await catatAlarm(k, 'pengantar_konfigurasi', `${penerima}: HTTP ${r.status} (token/konfigurasi)`, { penerima });
    else if (r.status !== 599) dijawabSah = true;
    if (r.status >= 200 && r.status < 300) {
      await k.db.query("UPDATE gb.kotak_keluar SET status = 'terkirim', percobaan = percobaan + 1, galat_terakhir = NULL WHERE id = $1 AND status = 'antre'", [b.id]);
      hasil.terkirim++;
      if (r.nomor_berurutan) hasil.dikembalikan += await terapkanRekonsiliasi(k, penerima, { nomor_berurutan: r.nomor_berurutan, epoch_penerima: r.epoch_penerima ?? null });
      continue;
    }
    if ([400, 409, 422].includes(r.status)) {
      await k.db.query("UPDATE gb.kotak_keluar SET status = 'ditahan', percobaan = percobaan + 1, galat_terakhir = $2 WHERE id = $1 AND status = 'antre'", [b.id, `HTTP ${r.status}`]);
      hasil.ditahan++;
      continue;
    }
    const jeda = jedaUlang(b.percobaan + 1, o.acak);
    await k.db.query("UPDATE gb.kotak_keluar SET percobaan = percobaan + 1, coba_lagi_pada = $2, galat_terakhir = $3 WHERE id = $1 AND status = 'antre'", [
      b.id, new Date(k.jam().getTime() + jeda), r.status === 401 || r.status === 403 ? `konfigurasi HTTP ${r.status}` : `HTTP ${r.status}`]);
    hasil.gagal++;
    break;
  }
  // penerima menjawab selain 401/403 → token/konfigurasi sudah benar lagi
  if (dijawabSah) await selesaikanAlarm(k, 'pengantar_konfigurasi');
  return hasil;
}

/**
 * Rekonsiliasi 5.b: semua baris terkirim dengan nomor > `nomor_berurutan[jenis]`
 * penerima kembali ke `antre`; epoch penerima berubah → dicatat, aturan sama.
 */
export async function terapkanRekonsiliasi(k: Konteks, penerima: string, r: { nomor_berurutan: Record<string, number>; epoch_penerima: number | null }): Promise<number> {
  return k.db.transaksi(async (tx) => {
    if (r.epoch_penerima !== null) {
      // epoch penerima di tabel sendiri (0011), bukan epoch_mitra (epoch mitra sebagai pengirim); hanya naik
      await tx.query(
        `INSERT INTO gb.epoch_penerima (mitra, epoch, diamati_pada) VALUES ($1, $2, $3)
         ON CONFLICT (mitra) DO UPDATE SET epoch = EXCLUDED.epoch, diamati_pada = EXCLUDED.diamati_pada WHERE gb.epoch_penerima.epoch < EXCLUDED.epoch`,
        [penerima, r.epoch_penerima, k.jam()]);
    }
    const u = await tx.query<{ id: number }>(
      `UPDATE gb.kotak_keluar SET status = 'antre', coba_lagi_pada = $3
       WHERE penerima = $1 AND status = 'terkirim' AND nomor > coalesce(($2::jsonb ->> jenis)::bigint, 0) RETURNING id::int`,
      [penerima, JSON.stringify(r.nomor_berurutan), k.jam()]);
    return u.rows.length;
  });
}

/** Rekonsiliasi berkala (tiap 5 menit [contoh]): `GET nomor-terakhir` penerima. */
export async function rekonsiliasi(k: Konteks, klien: KlienPenerima, penerima = 'pos'): Promise<number> {
  const r = await klien.nomorTerakhir();
  return terapkanRekonsiliasi(k, penerima, r);
}

/** Umur baris `antre` tertua (detik) untuk Kesehatan; > 15 menit = peringatan. */
export async function umurAntreTertua(k: Konteks, penerima = 'pos'): Promise<number | null> {
  const r = await barisPertama<{ d: Date | null }>(k.db, "SELECT min(dibuat_pada) AS d FROM gb.kotak_keluar WHERE penerima = $1 AND status = 'antre'", [penerima]);
  return r?.d ? Math.floor((k.jam().getTime() - new Date(r.d).getTime()) / 1000) : null;
}

// ======================= ringkasan harian =======================
/** R16 berversi (4.6): isi berubah (mis. dokumen telat untuk D) → versi baru; versi lama tidak dihapus. */
export async function buatRingkasanHarian(k: Konteks, tanggal: string): Promise<{ versi: number; baru: boolean }> {
  return k.db.transaksi(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`ringkasan:${tanggal}`]);
    const dok = (await tx.query<{ jenis: string }>('SELECT jenis FROM gb.dokumen WHERE tanggal_bisnis = $1 ORDER BY uuid', [tanggal])).rows;
    const mut = (await tx.query<{ jenis_mutasi: string; jumlah: string }>('SELECT jenis_mutasi, jumlah::text FROM gb.buku_mutasi WHERE tanggal_bisnis = $1 ORDER BY mutasi_id', [tanggal])).rows;
    const isi = isiRingkasanHarian(tanggal, dok, mut);
    const lama = await barisPertama<{ versi: number; isi: unknown }>(tx, 'SELECT versi, isi FROM gb.ringkasan_harian WHERE tanggal_bisnis = $1 ORDER BY versi DESC LIMIT 1', [tanggal]);
    if (lama && kanonik(lama.isi) === kanonik(isi)) return { versi: lama.versi, baru: false };
    const versi = (lama?.versi ?? 0) + 1;
    await tx.query('INSERT INTO gb.ringkasan_harian (tanggal_bisnis, versi, isi, dibuat_pada) VALUES ($1, $2, $3, $4)', [tanggal, versi, JSON.stringify(isi), k.jam()]);
    return { versi, baru: true };
  });
}

// ======================= tanda batas =======================
export const KUNCI_TANDA_BATAS = 'tanda-batas/gb/terbaru.json';

export interface TandaBatas {
  epoch: number;
  nomor: Record<string, number>;
  baris_buku_mutasi: number;
  dibuat_pada: string;
}

/** Berkas `tanda-batas/gb/terbaru.json` (2.6): nomor terakhir per jenis, epoch, jumlah baris buku mutasi. */
export async function tulisTandaBatas(k: Konteks, penyimpan: Penyimpan): Promise<TandaBatas> {
  const t = await bacaTandaBatasDb(k.db, k);
  await penyimpan.tulis(KUNCI_TANDA_BATAS, JSON.stringify(t));
  return t;
}

async function bacaTandaBatasDb(db: Db, k: Konteks): Promise<TandaBatas> {
  const n = await db.query<{ jenis: string; terakhir: number }>('SELECT jenis, terakhir::int FROM gb.penghitung_nomor ORDER BY jenis');
  const m = await barisPertama<{ n: number }>(db, 'SELECT count(*)::int AS n FROM gb.buku_mutasi');
  return { epoch: await epochGb(db), nomor: Object.fromEntries(n.rows.map((r) => [r.jenis, r.terakhir])), baris_buku_mutasi: m!.n, dibuat_pada: k.jam().toISOString() };
}

// ======================= prosedur pulih (tugas 29) =======================
export interface HasilPulih {
  epoch: number;
  nomor_awal_epoch: Record<string, number>;
  /** Nomor yang tercatat di tanda_batas tetapi tidak ada di klaster pulih (G-S23). */
  hilang: Record<string, number[]>;
  baris_buku_mutasi_hilang: number;
}

/**
 * Prosedur pulih GB: tutup intake (`503 PEMULIHAN`), epoch = max(tabel, prefiks
 * `epoch/` bucket) + 1, majukan penghitung ke max(tanda_batas, nomor dilaporkan POS)
 * sehingga nomor berikut = max + 1, catat nomor hilang, buka intake.
 * Dijalankan peran pemilik skema (`epoch_pemulihan` tidak bisa ditulis `gb_app`).
 */
export async function pulihkanGb(dbPemilik: Db, k: Pick<Konteks, 'jam'>, penyimpan: Penyimpan, o: { alasan: string; nomor_terakhir_pos?: Record<string, number> }): Promise<HasilPulih> {
  await dbPemilik.query(
    `INSERT INTO gb.draf (draf_id, jenis, isi, pemilik, status, diubah_pada) VALUES ($1, 'pemulihan', '{}', 'sys', 'berjalan', $2)
     ON CONFLICT (draf_id) DO UPDATE SET status = 'berjalan', diubah_pada = EXCLUDED.diubah_pada`, [DRAF_PEMULIHAN, k.jam()]);
  const tbTeks = await penyimpan.baca(KUNCI_TANDA_BATAS);
  const tb = tbTeks ? (JSON.parse(tbTeks) as TandaBatas) : null;
  const epochBerkas = Math.max(0, ...(await penyimpan.daftar('epoch/')).map((f) => Number(/epoch\/(\d+)/.exec(f)?.[1] ?? 0)));
  const hasil = await dbPemilik.transaksi(async (tx) => {
    const epoch = Math.max(await epochGb(tx), epochBerkas) + 1;
    await tx.query('INSERT INTO gb.epoch_pemulihan (epoch, dinaikkan_pada, alasan) VALUES ($1, $2, $3)', [epoch, k.jam(), o.alasan]);
    const awal: Record<string, number> = {};
    const hilang: Record<string, number[]> = {};
    for (const { jenis, terakhir } of (await tx.query<{ jenis: string; terakhir: number }>('SELECT jenis, terakhir::int FROM gb.penghitung_nomor ORDER BY jenis')).rows) {
      const batas = tb?.nomor[jenis] ?? 0;
      if (batas > terakhir) hilang[jenis] = Array.from({ length: batas - terakhir }, (_, i) => terakhir + i + 1);
      const target = Math.max(terakhir, batas, o.nomor_terakhir_pos?.[jenis] ?? 0);
      if (target !== terakhir) await tx.query('UPDATE gb.penghitung_nomor SET terakhir = $2 WHERE jenis = $1', [jenis, target]);
      awal[jenis] = target + 1;
    }
    const baris = (await barisPertama<{ n: number }>(tx, 'SELECT count(*)::int AS n FROM gb.buku_mutasi'))!.n;
    await tx.query("UPDATE gb.draf SET isi = $2, diubah_pada = $3 WHERE draf_id = $1", [DRAF_PEMULIHAN, JSON.stringify({ epoch, nomor_awal_epoch: awal }), k.jam()]);
    return { epoch, nomor_awal_epoch: awal, hilang, baris_buku_mutasi_hilang: Math.max(0, (tb?.baris_buku_mutasi ?? 0) - baris) };
  });
  await penyimpan.tulis(`epoch/${hasil.epoch}.json`, JSON.stringify({ epoch: hasil.epoch, pada: k.jam().toISOString(), alasan: o.alasan }));
  await dbPemilik.query("UPDATE gb.draf SET status = 'selesai', diubah_pada = $2 WHERE draf_id = $1", [DRAF_PEMULIHAN, k.jam()]);
  return hasil;
}

// ======================= alarm operasi (Kesehatan) =======================
/**
 * Alarm operasi = baris `pekerjaan` jenis `alarm` (tanpa tabel baru), satu baris terbuka
 * (`status = 'antre'`) per sumber: `dibuat_pada` = kegagalan pertama, `percobaan` = jumlah
 * kegagalan, `galat_terakhir` = pesan terakhir. Sukses berikutnya → `selesai`.
 * Sumber: `tanda_batas` (bucket gagal), `pengantar_konfigurasi` (POS menjawab 401/403).
 */
export const PEKERJAAN_ALARM = 'alarm';
export type SumberAlarm = 'tanda_batas' | 'pengantar_konfigurasi';

export async function catatAlarm(k: Konteks, sumber: SumberAlarm, pesan: string, detail: Record<string, unknown> = {}): Promise<void> {
  await k.db.transaksi(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`alarm:${sumber}`]);
    const u = await tx.query(
      `UPDATE gb.pekerjaan SET percobaan = percobaan + 1, galat_terakhir = $2, jalankan_pada = $3
       WHERE jenis = $4 AND status = 'antre' AND isi ->> 'sumber' = $1 RETURNING id`, [sumber, pesan, k.jam(), PEKERJAAN_ALARM]);
    if (u.rows.length) return;
    await tx.query(
      `INSERT INTO gb.pekerjaan (jenis, isi, status, percobaan, jalankan_pada, galat_terakhir, dibuat_pada) VALUES ($1, $2, 'antre', 1, $3, $4, $3)`,
      [PEKERJAAN_ALARM, JSON.stringify({ sumber, ...detail }), k.jam(), pesan]);
  });
}

export async function selesaikanAlarm(k: Konteks, sumber: SumberAlarm): Promise<void> {
  await k.db.query(
    "UPDATE gb.pekerjaan SET status = 'selesai', jalankan_pada = $2 WHERE jenis = $3 AND status = 'antre' AND isi ->> 'sumber' = $1",
    [sumber, k.jam(), PEKERJAAN_ALARM]);
}
