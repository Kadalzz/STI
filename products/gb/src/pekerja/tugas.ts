/**
 * Tugas pekerja latar GB (GB-RINCI 4.1 M1/M8, 4.6, 5.c, 7; tugas 28). Setiap tugas
 * idempoten (aman dijalankan ulang/bersamaan: kunci advisory per tugas + pemeriksaan
 * "sudah ada") dan memakai `k.jam()` sehingga dapat diuji dengan jam palsu.
 * Berjalan sebagai `gb_app`, kecuali `kelolaPartisiDetak` yang butuh pemilik skema (DDL).
 */
import { awalHariWib, periodeStok, tambahHari, tanggal as keTanggal, tanggalBisnisWib } from '@sti/inti';
import type { Db } from '../db/db.ts';
import { SQL_AKTIF, antreanKg, barisPertama, hariIni, periodeUntuk, type Konteks } from '../layanan/dasar.ts';
import { jedaUlang, buatRingkasanHarian } from '../layanan/jalur.ts';
import { batasPersetujuan } from '../layanan/pengadaan.ts';
import type { Penyimpan } from '../layanan/penyimpan.ts';
import { umurVerifikasi } from '../rumus/index.ts';

export const PEKERJAAN_REKONSILIASI = 'rekonsiliasi_harian';

async function kunciTugas(tx: Db, nama: string): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`pekerja:${nama}`]);
}

/** Sudah ada baris antrean KG dengan sebab ini untuk dokumen ini (agar peringatan sekali saja). */
async function sudahDiantre(tx: Db, sebab: string, dokumenUuid: string): Promise<boolean> {
  return !!(await barisPertama(tx,
    "SELECT 1 FROM gb.pekerjaan WHERE jenis = 'antrean_kg' AND isi ->> 'sebab' = $1 AND isi ->> 'dokumen_uuid' = $2 LIMIT 1", [sebab, dokumenUuid]));
}

// ======================= rekonsiliasi harian M1/M8 =======================
export interface PelanggaranM1 { lokasi_id: string; lot_id: string; saldo: string; buku: string }
export type PelanggaranM8 =
  | { aturan: 'sisa_dp'; kiriman_uuid: string; status: string; sisa: string }
  | { aturan: 'diterapkan_lebih'; kiriman_uuid: string; bahan_id: string; diterapkan: string; dikirim: string };

export interface HasilRekonsiliasi {
  tanggal: string;
  /** true = sudah dijalankan hari ini; hasil dari laporan tersimpan. */
  sudah: boolean;
  m1: PelanggaranM1[];
  m8: PelanggaranM8[];
}

/**
 * Sekali per tanggal bisnis (WIB): M1 `saldo_lot` = Σ `buku_mutasi`; M8 kiriman
 * Diterima/Terverifikasi → sisa DP 0 dan Σ `jumlah_diterapkan` per (kiriman, bahan) ≤
 * dikirim. Laporan disimpan sebagai `pekerjaan` `rekonsiliasi_harian` (status selesai);
 * tiap pelanggaran = satu baris antrean KG (alarm).
 */
export async function rekonsiliasiHarian(k: Konteks): Promise<HasilRekonsiliasi> {
  const tanggal = hariIni(k);
  return k.db.transaksi(async (tx) => {
    await kunciTugas(tx, `rekonsiliasi:${tanggal}`);
    const lama = await barisPertama<{ isi: Omit<HasilRekonsiliasi, 'sudah'> }>(tx,
      'SELECT isi FROM gb.pekerjaan WHERE jenis = $1 AND isi ->> \'tanggal\' = $2 ORDER BY id LIMIT 1', [PEKERJAAN_REKONSILIASI, tanggal]);
    if (lama) return { ...lama.isi, sudah: true };
    const m1 = (await tx.query<PelanggaranM1>(
      `SELECT coalesce(s.lokasi_id, m.lokasi_id) AS lokasi_id, coalesce(s.lot_id, m.lot_id)::text AS lot_id,
              coalesce(s.jumlah, 0)::numeric(18,3)::text AS saldo, coalesce(m.j, 0)::numeric(18,3)::text AS buku
       FROM gb.saldo_lot s
       FULL JOIN (SELECT lokasi_id, lot_id, sum(jumlah) AS j FROM gb.buku_mutasi GROUP BY lokasi_id, lot_id) m
         ON m.lokasi_id = s.lokasi_id AND m.lot_id = s.lot_id
       WHERE coalesce(s.jumlah, 0) <> coalesce(m.j, 0)
       ORDER BY 1, 2`)).rows;
    const sisa = (await tx.query<{ kiriman_uuid: string; status: string; sisa: string }>(
      `WITH st AS (
         SELECT DISTINCT ON (r.dokumen_uuid) r.dokumen_uuid, r.status
         FROM gb.riwayat_status r JOIN gb.kiriman ki ON ki.uuid = r.dokumen_uuid ORDER BY r.dokumen_uuid, r.id DESC)
       SELECT st.dokumen_uuid::text AS kiriman_uuid, st.status, sum(s.sisa)::numeric(18,3)::text AS sisa
       FROM st JOIN gb.sisa_dp s ON s.kiriman_uuid = st.dokumen_uuid
       WHERE st.status IN ('Diterima', 'Terverifikasi')
       GROUP BY st.dokumen_uuid, st.status HAVING sum(s.sisa) <> 0 ORDER BY 1`)).rows;
    const lebih = (await tx.query<{ kiriman_uuid: string; bahan_id: string; diterapkan: string; dikirim: string }>(
      `SELECT x.kiriman_uuid::text, x.bahan_id, x.diterapkan::numeric(18,3)::text AS diterapkan, x.dikirim::numeric(18,3)::text AS dikirim
       FROM (SELECT t.kiriman_uuid, ti.bahan_id, sum(ti.jumlah_diterapkan) AS diterapkan,
                    (SELECT coalesce(sum(i.jumlah_dasar), 0) FROM gb.kiriman_item i WHERE i.dokumen_uuid = t.kiriman_uuid AND i.bahan_id = ti.bahan_id) AS dikirim
             FROM gb.terima_kiriman_item ti JOIN gb.terima_kiriman t ON t.uuid = ti.dokumen_uuid JOIN gb.dokumen d ON d.uuid = t.uuid
             WHERE ${SQL_AKTIF('d')} AND ti.bahan_id IS NOT NULL
             GROUP BY t.kiriman_uuid, ti.bahan_id) x
       WHERE x.diterapkan > x.dikirim ORDER BY 1, 2`)).rows;
    const m8: PelanggaranM8[] = [
      ...sisa.map((s) => ({ aturan: 'sisa_dp' as const, ...s })),
      ...lebih.map((l) => ({ aturan: 'diterapkan_lebih' as const, ...l })),
    ];
    const isi = { tanggal, m1, m8 };
    await tx.query("INSERT INTO gb.pekerjaan (jenis, isi, status, jalankan_pada) VALUES ($1, $2, 'selesai', $3)", [PEKERJAAN_REKONSILIASI, JSON.stringify(isi), k.jam()]);
    for (const p of m1) await antreanKg(tx, k, null, 'pelanggaran_m1', { tanggal, ...p });
    for (const p of m8) await antreanKg(tx, k, p.kiriman_uuid, 'pelanggaran_m8', { tanggal, ...p });
    return { ...isi, sudah: false };
  });
}

// ======================= unggah foto tertunda =======================
/** Salinan lokal foto (disk server) selama bucket mati (GB-RINCI 7 "Bucket mati"). */
export interface SumberBerkas {
  baca(kunciBucket: string): Promise<string | null>;
}

export interface HasilUnggah { terunggah: string[]; gagal: string[] }

/**
 * `unggah_tertunda` jatuh tempo → `Penyimpan`. Sukses → baris dihapus; gagal (bucket
 * mati, salinan lokal belum terbaca) → `percobaan`+1 dan `coba_lagi_pada` = jam + jeda
 * (1 s, 2 s, ... maks 5 menit [contoh] ±20%). Tanpa batas percobaan.
 */
export async function unggahTertunda(k: Konteks, sumber: SumberBerkas, penyimpan: Penyimpan, o: { batas?: number; acak?: () => number } = {}): Promise<HasilUnggah> {
  const baris = (await k.db.query<{ berkas_id: string; kunci_bucket: string; percobaan: number }>(
    `SELECT u.berkas_id::text, b.kunci_bucket, u.percobaan FROM gb.unggah_tertunda u JOIN gb.berkas b ON b.berkas_id = u.berkas_id
     WHERE u.coba_lagi_pada <= $1 ORDER BY u.coba_lagi_pada, u.berkas_id LIMIT $2`, [k.jam(), o.batas ?? 100])).rows;
  const hasil: HasilUnggah = { terunggah: [], gagal: [] };
  for (const b of baris) {
    let ok = false;
    try {
      const isi = await sumber.baca(b.kunci_bucket);
      if (isi !== null) {
        await penyimpan.tulis(b.kunci_bucket, isi);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (ok) {
      await k.db.query('DELETE FROM gb.unggah_tertunda WHERE berkas_id = $1', [b.berkas_id]);
      // salinan lokal tidak dibutuhkan lagi: buang isinya, tandai selesai
      await k.db.query(
        "UPDATE gb.draf SET isi = isi - 'isi_base64', status = 'selesai', diubah_pada = $2 WHERE draf_id = $1 AND jenis = 'berkas_tertunda'", [b.berkas_id, k.jam()]);
      hasil.terunggah.push(b.berkas_id);
    } else {
      await k.db.query('UPDATE gb.unggah_tertunda SET percobaan = percobaan + 1, coba_lagi_pada = $2 WHERE berkas_id = $1', [
        b.berkas_id, new Date(k.jam().getTime() + jedaUlang(b.percobaan + 1, o.acak))]);
      hasil.gagal.push(b.berkas_id);
    }
  }
  return hasil;
}

// ======================= detak dan partisinya =======================
/** Satu baris `detak` (5.c: tiap 10 detik). */
export async function tulisDetak(k: Konteks): Promise<void> {
  await k.db.query('INSERT INTO gb.detak (pada) VALUES ($1)', [k.jam()]);
}

export interface HasilPartisi {
  dibuat: string[];
  dibuang: string[];
  /** Partisi yang tidak bisa dibuat (mis. baris hari itu sudah jatuh ke `detak_bawaan`). */
  gagal: Array<{ nama: string; pesan: string }>;
}

const namaPartisi = (t: string) => `detak_${t.replace(/-/g, '')}`;

/**
 * Retensi `detak` (2.6: DROP partisi oleh pemilik skema, bukan DELETE aplikasi):
 * buat partisi harian WIB hari ini s.d. `hariKeDepan` [contoh 2], lalu lepas dan buang
 * partisi bertanggal < hari ini − `retensiHari` [contoh 30]. `gb_app` tidak punya hak
 * DDL maupun EXECUTE `buat_partisi_detak`, maka `dbPemilik` wajib koneksi pemilik skema.
 * `detak_bawaan` (DEFAULT) tidak pernah disentuh.
 */
export async function kelolaPartisiDetak(dbPemilik: Db, jam: () => Date, o: { hariKeDepan?: number; retensiHari?: number } = {}): Promise<HasilPartisi> {
  const hari = tanggalBisnisWib(jam());
  const hasil: HasilPartisi = { dibuat: [], dibuang: [], gagal: [] };
  for (let i = 0; i <= (o.hariKeDepan ?? 2); i++) {
    const t = tambahHari(keTanggal(hari), i);
    const nama = namaPartisi(t);
    if ((await barisPertama<{ r: string | null }>(dbPemilik, 'SELECT to_regclass($1)::text AS r', [`gb.${nama}`]))?.r) continue;
    try {
      await dbPemilik.query('SELECT gb.buat_partisi_detak($1::date)', [t]);
      hasil.dibuat.push(nama);
    } catch (e) {
      hasil.gagal.push({ nama, pesan: (e as Error).message });
    }
  }
  const batas = namaPartisi(tambahHari(keTanggal(hari), -(o.retensiHari ?? 30)));
  const ada = (await dbPemilik.query<{ nama: string }>(
    `SELECT c.relname AS nama FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
     WHERE i.inhparent = 'gb.detak'::regclass AND c.relname ~ '^detak_[0-9]{8}$' ORDER BY c.relname`)).rows;
  for (const { nama } of ada) {
    if (nama >= batas) continue;
    await dbPemilik.transaksi(async (tx) => {
      await tx.exec(`ALTER TABLE gb.detak DETACH PARTITION gb."${nama}"`);
      await tx.exec(`DROP TABLE gb."${nama}"`);
    });
    hasil.dibuang.push(nama);
  }
  return hasil;
}

// ======================= periode stok =======================
/** Periode berjalan dan berikutnya tersedia (tugas 28 "periode terbuat"). */
export async function pastikanPeriode(k: Konteks): Promise<string[]> {
  return k.db.transaksi(async (tx) => {
    const p = periodeStok(keTanggal(hariIni(k)));
    return [await periodeUntuk(tx, p.mulai), await periodeUntuk(tx, tambahHari(p.akhir, 1))];
  });
}

// ======================= ringkasan harian =======================
const JEDA_RINGKASAN_MS = 2 * 3_600_000;

/**
 * 4.6: ringkasan tanggal D dibuat setelah D+1 00:00 WIB + 2 jam [usulan]. Diperiksa
 * ulang untuk `hariUlang` [contoh 7] hari terakhir dan untuk setiap tanggal bisnis
 * dokumen yang dibuat 24 jam terakhir (dokumen telat → versi baru). Tanggal sebelum
 * dokumen pertama dilewati. Versi baru hanya bila isi berubah.
 */
export async function ringkasanTerjadwal(k: Konteks, o: { hariUlang?: number } = {}): Promise<Array<{ tanggal: string; versi: number; baru: boolean }>> {
  const hari = hariIni(k);
  const awal = (await barisPertama<{ t: string | null }>(k.db, 'SELECT min(tanggal_bisnis)::text AS t FROM gb.dokumen'))?.t;
  if (!awal) return [];
  const calon = new Set<string>();
  for (let i = 1; i <= (o.hariUlang ?? 7); i++) calon.add(tambahHari(keTanggal(hari), -i));
  const telat = await k.db.query<{ t: string }>(
    'SELECT DISTINCT tanggal_bisnis::text AS t FROM gb.dokumen WHERE dibuat_pada >= $1 AND tanggal_bisnis < $2', [new Date(k.jam().getTime() - 86_400_000), hari]);
  for (const { t } of telat.rows) calon.add(t);
  const hasil: Array<{ tanggal: string; versi: number; baru: boolean }> = [];
  for (const t of [...calon].sort()) {
    if (t < awal) continue;
    const siap = awalHariWib(tambahHari(keTanggal(t), 1)).getTime() + JEDA_RINGKASAN_MS;
    if (k.jam().getTime() < siap) continue;
    hasil.push({ tanggal: t, ...(await buatRingkasanHarian(k, t)) });
  }
  return hasil;
}

// ======================= peringatan antrean KG =======================
/**
 * Kiriman berstatus Terlambat/Ada selisih yang belum diverifikasi lebih dari
 * `batas_persetujuan.verifikasi_hari` hari (R15) → antrean KG, sekali per kiriman.
 */
export async function peringatanUmurVerifikasi(k: Konteks): Promise<string[]> {
  return k.db.transaksi(async (tx) => {
    await kunciTugas(tx, 'umur_verifikasi');
    const batas = Number(await batasPersetujuan(tx, 'verifikasi_hari'));
    const r = await tx.query<{ uuid: string; status: string; pada: Date }>(
      `SELECT x.dokumen_uuid::text AS uuid, x.status, x.pada FROM (
         SELECT DISTINCT ON (r.dokumen_uuid) r.dokumen_uuid, r.status, r.pada
         FROM gb.riwayat_status r JOIN gb.kiriman ki ON ki.uuid = r.dokumen_uuid ORDER BY r.dokumen_uuid, r.id DESC) x
       WHERE x.status IN ('Terlambat', 'Ada selisih') ORDER BY x.pada, x.dokumen_uuid`);
    const hasil: string[] = [];
    for (const x of r.rows) {
      const umur = umurVerifikasi(new Date(x.pada), k.jam());
      if (umur <= batas || (await sudahDiantre(tx, 'umur_verifikasi', x.uuid))) continue;
      await antreanKg(tx, k, x.uuid, 'umur_verifikasi', { status: x.status, umur_hari: umur, batas_hari: batas });
      hasil.push(x.uuid);
    }
    return hasil;
  });
}

/** `kotak_masuk` `menunggu_asal` lebih dari `batasMs` [contoh 1 jam] → antrean KG, sekali per dokumen (GB-RINCI 7). */
export async function pengingatMenungguAsal(k: Konteks, o: { batasMs?: number } = {}): Promise<string[]> {
  return k.db.transaksi(async (tx) => {
    await kunciTugas(tx, 'menunggu_asal');
    const r = await tx.query<{ id: number; uuid: string; pengirim: string; jenis: string; nomor: number; diterima_pada: Date }>(
      `SELECT id::int, dokumen_uuid::text AS uuid, pengirim, jenis, nomor::int, diterima_pada FROM gb.kotak_masuk
       WHERE status = 'menunggu_asal' AND diterima_pada < $1 ORDER BY id`, [new Date(k.jam().getTime() - (o.batasMs ?? 3_600_000))]);
    const hasil: string[] = [];
    for (const x of r.rows) {
      if (await sudahDiantre(tx, 'menunggu_asal_lama', x.uuid)) continue;
      await antreanKg(tx, k, x.uuid, 'menunggu_asal_lama', {
        kotak_masuk_id: x.id, pengirim: x.pengirim, jenis: x.jenis, nomor: x.nomor, diterima_pada: new Date(x.diterima_pada).toISOString(),
      });
      hasil.push(x.uuid);
    }
    return hasil;
  });
}

// ======================= sesi web kedaluwarsa =======================
/** Hapus baris `sesi_web` kedaluwarsa (migrasi 0010; sesi DB). Kembalikan jumlah baris. */
export async function bersihkanSesi(k: Konteks): Promise<number> {
  return (await k.db.query('DELETE FROM gb.sesi_web WHERE kedaluwarsa_pada <= $1 RETURNING kunci', [k.jam()])).rows.length;
}

/**
 * Salinan lokal foto untuk `unggahTertunda`: `unggahBerkas` (web) menyimpan isi base64 di
 * `draf` jenis `berkas_tertunda` saat bucket mati; sumber ini membacanya per kunci bucket.
 */
export function sumberBerkasDraf(db: Db): SumberBerkas {
  return {
    async baca(kunciBucket) {
      const r = await barisPertama<{ isi: string | null }>(db,
        "SELECT isi ->> 'isi_base64' AS isi FROM gb.draf WHERE jenis = 'berkas_tertunda' AND isi ->> 'kunci_bucket' = $1 AND isi ? 'isi_base64' LIMIT 1", [kunciBucket]);
      return r?.isi ?? null;
    },
  };
}
