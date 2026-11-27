/**
 * Pembacaan untuk rute GET API web GB (aksi `*.lihat`, `stok.lihat`, `kesehatan.lihat`,
 * `audit.lihat`). Hanya SELECT pada tabel/view yang boleh dibaca `gb_app`. Angka
 * `numeric`/`bigint` dikembalikan sebagai teks agar presisi tetap.
 */
import type { Db } from '../db/db.ts';
import { LOKASI_GUDANG, SQL_AKTIF, epochGb, type Konteks } from '../layanan/dasar.ts';
import { galat } from '../layanan/galat.ts';
import { bacaNomorDiterima } from '../layanan/intake.ts';
import { umurAntreTertua } from '../layanan/jalur.ts';
import { bacaDokumenHilang } from '../layanan/pemulihan.ts';

type Baris = Record<string, unknown>;

const SQL_STATUS = (alias: string) =>
  `(SELECT r.status FROM gb.riwayat_status r WHERE r.dokumen_uuid = ${alias}.uuid ORDER BY r.id DESC LIMIT 1)`;
const SQL_NAMA_BAHAN = (kolom: string) =>
  `(SELECT b.nama FROM gb.bahan b WHERE b.bahan_id = ${kolom} ORDER BY b.versi DESC LIMIT 1)`;

async function baris(db: Db, sql: string, p: readonly unknown[] = []): Promise<Baris[]> {
  return (await db.query<Baris>(sql, p)).rows;
}

// ======================= data induk =======================
const INDUK: Record<string, { dari: string; pilih: string; kunci: string }> = {
  bahan: {
    dari: 'gb.bahan x JOIN gb.id_bahan i ON i.bahan_id = x.bahan_id',
    pilih: `x.*, i.sku, (SELECT coalesce(jsonb_agg(jsonb_build_object('satuan_id', s.satuan_id, 'faktor', s.faktor::text) ORDER BY s.baris), '[]'::jsonb)
                         FROM gb.satuan_konversi s WHERE s.dokumen_uuid = x.uuid) AS konversi`,
    kunci: 'x.bahan_id',
  },
  vendor: { dari: 'gb.vendor x JOIN gb.id_vendor i ON i.vendor_id = x.vendor_id', pilih: 'x.*, i.kode', kunci: 'x.vendor_id' },
  outlet: { dari: 'gb.outlet x', pilih: 'x.*', kunci: 'x.outlet_id' },
  satuan: { dari: 'gb.satuan x', pilih: 'x.*', kunci: 'x.satuan_id' },
  lokasi: { dari: 'gb.lokasi_gudang x', pilih: 'x.*', kunci: 'x.lokasi_id' },
  zona: { dari: 'gb.zona x', pilih: 'x.*', kunci: 'x.zona_id' },
  par: { dari: 'gb.par_gudang x', pilih: 'x.*', kunci: 'x.bahan_id, x.lokasi_id' },
  porsi: { dari: 'gb.porsi_breakdown x', pilih: 'x.*', kunci: 'x.bahan_asal_id, x.bahan_hasil_id' },
  batas: { dari: 'gb.batas_persetujuan x', pilih: 'x.*', kunci: 'x.kode' },
};
/** `periode` (periode_stok, tanpa versi) dilayani `bacaPeriode` lewat rute yang sama. */
export const TABEL_INDUK = [...Object.keys(INDUK), 'periode'];

/** Versi terkini per kunci alami; `riwayat` = semua versi. */
export async function bacaInduk(db: Db, tabel: string, riwayat: boolean): Promise<Baris[]> {
  if (tabel === 'periode') return bacaPeriode(db);
  const t = INDUK[tabel];
  if (!t) galat('TIDAK_ADA', `tabel induk ${tabel} tidak dikenal`);
  const r = await baris(db,
    `SELECT to_jsonb(t) - 'xid8' - 'nomor_baris' AS r
     FROM (SELECT ${riwayat ? '' : `DISTINCT ON (${t.kunci})`} ${t.pilih} FROM ${t.dari} ORDER BY ${t.kunci}, x.versi DESC) t`);
  return r.map((x) => x.r as Baris);
}

export async function bacaHarga(db: Db, bahanId: string | null): Promise<Baris[]> {
  return baris(db,
    `SELECT bahan_id, versi, berlaku_sejak, harga_rp::text AS harga_rp, alasan FROM gb.harga_standar
     WHERE ($1::text IS NULL OR bahan_id = $1) ORDER BY bahan_id, versi`, [bahanId]);
}

export async function bacaUsulan(db: Db, status: string | null, batas: number): Promise<Baris[]> {
  return baris(db,
    `SELECT * FROM (
       SELECT d.uuid::text, d.pengirim, d.nomor::int, d.dibuat_pada, u.outlet_id, u.tipe, u.isi, u.alasan, ${SQL_STATUS('d')} AS status
       FROM gb.usulan_data u JOIN gb.dokumen d ON d.uuid = u.uuid WHERE d.membalik_uuid IS NULL) x
     WHERE ($1::text IS NULL OR status = $1) ORDER BY dibuat_pada, nomor LIMIT $2`, [status, batas]);
}

// ======================= dokumen =======================
export async function bacaPo(db: Db, status: string | null, batas: number, lokasi: string | null = null): Promise<Baris[]> {
  return baris(db,
    `SELECT * FROM (
       SELECT d.uuid::text, d.nomor::int, d.tanggal_bisnis::text, d.dibuat_oleh, d.tanda, p.vendor_id, p.vendor_versi, p.lokasi_id,
              p.total_rp::text AS total_rp, p.rencana_datang::text, ${SQL_STATUS('d')} AS status,
              (SELECT jsonb_agg(jsonb_build_object('baris', i.baris, 'bahan_id', i.bahan_id, 'jumlah_beli', i.jumlah_beli::text, 'satuan_id', i.satuan_id,
                                                   'jumlah_dasar', i.jumlah_dasar::text, 'harga_beli_rp', i.harga_beli_rp::text) ORDER BY i.baris)
               FROM gb.po_item i WHERE i.dokumen_uuid = d.uuid) AS item
       FROM gb.po p JOIN gb.dokumen d ON d.uuid = p.uuid WHERE d.membalik_uuid IS NULL) x
     WHERE ($1::text IS NULL OR status = $1) AND ($3::text IS NULL OR lokasi_id = $3) ORDER BY nomor DESC LIMIT $2`, [status, batas, lokasi]);
}

/** Permintaan urut umur dengan saldo tersedia (4.3) per butir. */
export async function bacaPermintaan(db: Db, hari: string, status: string | null, batas: number): Promise<Baris[]> {
  return baris(db,
    `SELECT * FROM (
       SELECT d.uuid::text, d.pengirim, d.nomor::int, d.tanggal_bisnis::text, d.dibuat_pada, d.tanda, p.outlet_id, p.catatan, ${SQL_STATUS('d')} AS status,
              (SELECT jsonb_agg(jsonb_build_object('baris', i.baris, 'bahan_id', i.bahan_id, 'bahan_dilaporkan', i.bahan_dilaporkan,
                        'jumlah_asal', i.jumlah_asal::text, 'satuan_id', i.satuan_id, 'jumlah_dasar', i.jumlah_dasar::text,
                        'tersedia', (SELECT coalesce(sum(s.jumlah), 0)::numeric(18,3)::text FROM gb.saldo_lot s JOIN gb.lot l ON l.lot_id = s.lot_id
                                     WHERE s.lokasi_id = $4 AND s.bahan_id = i.bahan_id AND (l.kedaluwarsa IS NULL OR l.kedaluwarsa > $1::date))) ORDER BY i.baris)
               FROM gb.permintaan_item i WHERE i.dokumen_uuid = d.uuid) AS item,
              (SELECT jsonb_build_object('uuid', kd.uuid::text, 'nomor', kd.nomor, 'item',
                        (SELECT jsonb_agg(jsonb_build_object('baris', ki.baris, 'permintaan_baris', ki.permintaan_baris, 'bahan_id', ki.bahan_id,
                                  'jumlah_kirim', ki.jumlah_kirim::text,
                                  'dikirim', (SELECT coalesce(sum(x.jumlah_dasar), 0)::numeric(18,3)::text FROM gb.kiriman_item x JOIN gb.kiriman kr ON kr.uuid = x.dokumen_uuid
                                              JOIN gb.dokumen xd ON xd.uuid = kr.uuid WHERE kr.permintaan_uuid = d.uuid AND x.bahan_id = ki.bahan_id AND ${SQL_AKTIF('xd')})) ORDER BY ki.baris)
                         FROM gb.keputusan_permintaan_item ki WHERE ki.dokumen_uuid = kd.uuid))
               FROM gb.keputusan_permintaan kp JOIN gb.dokumen kd ON kd.uuid = kp.uuid
               WHERE kp.permintaan_uuid = d.uuid AND ${SQL_AKTIF('kd')} ORDER BY kd.nomor DESC LIMIT 1) AS keputusan_aktif
       FROM gb.permintaan p JOIN gb.dokumen d ON d.uuid = p.uuid WHERE d.membalik_uuid IS NULL) x
     WHERE ($2::text IS NULL OR status = $2) ORDER BY dibuat_pada, nomor LIMIT $3`, [hari, status, batas, LOKASI_GUDANG]);
}

// ======================= stok =======================
export interface KueriStok {
  lokasi_id: string | null;
  bahan_id: string | null;
  lot_id: string | null;
  kedaluwarsa_sampai: string | null;
  /** Jam untuk harga efektif (R3); bawaan jam dinding. */
  saat?: Date;
}

export const TAMPILAN_STOK = ['stok', 'lot', 'kartu'] as const;

export async function bacaStok(db: Db, tampilan: string, q: KueriStok): Promise<Baris[]> {
  if (tampilan === 'stok') {
    return baris(db,
      `SELECT s.lokasi_id, s.bahan_id, ${SQL_NAMA_BAHAN('s.bahan_id')} AS nama, sum(s.jumlah)::numeric(18,3)::text AS jumlah,
              (SELECT coalesce(sum(m.nilai_rp), 0)::text FROM gb.buku_mutasi m WHERE m.lokasi_id = s.lokasi_id AND m.bahan_id = s.bahan_id) AS nilai_rp
       FROM gb.saldo_lot s WHERE s.jumlah > 0 AND ($1::text IS NULL OR s.lokasi_id = $1) AND ($2::text IS NULL OR s.bahan_id = $2)
       GROUP BY s.lokasi_id, s.bahan_id ORDER BY s.lokasi_id, s.bahan_id`, [q.lokasi_id, q.bahan_id]);
  }
  if (tampilan === 'lot') {
    return baris(db,
      `SELECT s.lokasi_id, s.lot_id::text, l.kode_lot, s.bahan_id, ${SQL_NAMA_BAHAN('s.bahan_id')} AS nama, l.kedaluwarsa::text, s.jumlah::text,
              (SELECT m.zona_id FROM gb.buku_mutasi m WHERE m.lot_id = s.lot_id AND m.lokasi_id = s.lokasi_id AND m.zona_id IS NOT NULL ORDER BY m.mutasi_id LIMIT 1) AS zona_id,
              (SELECT coalesce(sum(m.nilai_rp), 0)::text FROM gb.buku_mutasi m WHERE m.lot_id = s.lot_id AND m.lokasi_id = s.lokasi_id) AS nilai_rp,
              -- R3: harga standar efektif saat ini (berlaku_sejak ≤ jam, lalu versi tertinggi); disaring untuk SG
              (SELECT h.harga_rp::text FROM gb.harga_standar h WHERE h.bahan_id = s.bahan_id AND h.berlaku_sejak <= $4
               ORDER BY h.berlaku_sejak DESC, h.versi DESC LIMIT 1) AS harga_rp
       FROM gb.saldo_lot s JOIN gb.lot l ON l.lot_id = s.lot_id
       WHERE s.jumlah > 0 AND ($1::text IS NULL OR s.lokasi_id = $1) AND ($2::text IS NULL OR s.bahan_id = $2)
         AND ($3::date IS NULL OR l.kedaluwarsa <= $3::date)
       ORDER BY s.lokasi_id, s.bahan_id, l.kedaluwarsa NULLS LAST, s.lot_id`, [q.lokasi_id, q.bahan_id, q.kedaluwarsa_sampai, q.saat ?? new Date()]);
  }
  if (tampilan === 'kartu') {
    if (!q.bahan_id && !q.lot_id) galat('BENTUK_RUSAK', 'kartu stok butuh bahan_id atau lot_id');
    return baris(db,
      `SELECT m.mutasi_id::text, m.tanggal_bisnis::text, m.jenis_dokumen, d.nomor::int, m.dokumen_uuid::text, m.jenis_mutasi, m.lokasi_id, m.zona_id,
              m.bahan_id, m.lot_id::text, l.kode_lot, m.jumlah::text,
              sum(m.jumlah) OVER (PARTITION BY m.lokasi_id ORDER BY m.mutasi_id)::numeric(18,3)::text AS saldo,
              m.harga_standar_versi, m.nilai_rp::text AS nilai_rp
       FROM gb.buku_mutasi m JOIN gb.dokumen d ON d.uuid = m.dokumen_uuid JOIN gb.lot l ON l.lot_id = m.lot_id
       WHERE ($1::text IS NULL OR m.bahan_id = $1) AND ($2::uuid IS NULL OR m.lot_id = $2::uuid) AND ($3::text IS NULL OR m.lokasi_id = $3)
       ORDER BY m.mutasi_id`, [q.bahan_id, q.lot_id, q.lokasi_id]);
  }
  return galat('TIDAK_ADA', `tampilan stok ${tampilan} tidak dikenal`);
}

// ======================= kesehatan =======================
export const TAMPILAN_KESEHATAN = ['kotak-keluar', 'nomor', 'antrean', 'detak', 'alarm'] as const;

/** Kesehatan: alarm merah bila berumur > 15 menit (GB-RINCI 6 "Merah > 15 menit"). */
export const BATAS_MERAH_DETIK = 15 * 60;

export interface Alarm {
  sumber: string;
  /** Kegagalan pertama / keadaan mulai (perkiraan untuk `ditahan`: `coba_lagi_pada` tertua). */
  sejak: string;
  umur_detik: number;
  merah: boolean;
  jumlah: number;
  pesan: string | null;
}

/**
 * Alarm operasi tanpa tabel baru: (1) baris `pekerjaan` jenis `alarm` terbuka (`tanda_batas`
 * gagal, POS menjawab 401/403 = konfigurasi token), (2) `kotak_keluar` `ditahan`
 * (butuh manusia), (3) antrean keluar tertua > 15 menit (POS mati).
 */
export async function bacaAlarm(k: Konteks): Promise<Alarm[]> {
  const kini = k.jam().getTime();
  const jadi = (sumber: string, sejak: Date, jumlah: number, pesan: string | null): Alarm => {
    const umur = Math.max(0, Math.floor((kini - sejak.getTime()) / 1000));
    return { sumber, sejak: sejak.toISOString(), umur_detik: umur, merah: umur > BATAS_MERAH_DETIK, jumlah, pesan };
  };
  const hasil: Alarm[] = [];
  const buka = await k.db.query<{ sumber: string; sejak: Date; n: number; pesan: string | null }>(
    "SELECT isi ->> 'sumber' AS sumber, dibuat_pada AS sejak, percobaan AS n, galat_terakhir AS pesan FROM gb.pekerjaan WHERE jenis = 'alarm' AND status = 'antre' ORDER BY id");
  for (const a of buka.rows) hasil.push(jadi(a.sumber, new Date(a.sejak), a.n, a.pesan));
  const tahan = (await k.db.query<{ n: number; sejak: Date | null }>(
    "SELECT count(*)::int AS n, min(coba_lagi_pada) AS sejak FROM gb.kotak_keluar WHERE status = 'ditahan'")).rows[0]!;
  if (tahan.n > 0) hasil.push(jadi('kotak_keluar_ditahan', new Date(tahan.sejak!), tahan.n, 'dokumen keluar ditolak penerima (400/409/422); periksa lalu coba lagi'));
  const antre = (await k.db.query<{ n: number; sejak: Date | null }>(
    "SELECT count(*)::int AS n, min(dibuat_pada) AS sejak FROM gb.kotak_keluar WHERE status = 'antre'")).rows[0]!;
  if (antre.n > 0 && kini - new Date(antre.sejak!).getTime() > BATAS_MERAH_DETIK * 1000) {
    hasil.push(jadi('kotak_keluar_antre_lama', new Date(antre.sejak!), antre.n, 'antrean keluar belum terkirim > 15 menit (penerima mati?)'));
  }
  return hasil;
}

export async function bacaKesehatan(k: Konteks, tampilan: string): Promise<Record<string, unknown>> {
  const db = k.db;
  if (tampilan === 'kotak-keluar') {
    return {
      per_status: await baris(db, 'SELECT penerima, status, count(*)::int AS jumlah, min(dibuat_pada) AS tertua FROM gb.kotak_keluar GROUP BY 1, 2 ORDER BY 1, 2'),
      umur_antre_tertua_detik: await umurAntreTertua(k),
      ditahan: await baris(db,
        `SELECT id::int, penerima, jenis, nomor::int, dokumen_uuid::text, percobaan, galat_terakhir, payload
         FROM gb.kotak_keluar WHERE status = 'ditahan' ORDER BY id LIMIT 200`),
    };
  }
  if (tampilan === 'nomor') {
    const mitra = (await baris(db, "SELECT DISTINCT pengirim FROM gb.kotak_masuk UNION SELECT 'pos' ORDER BY 1")).map((r) => r.pengirim as string);
    const diterima: Record<string, unknown> = {};
    for (const m of mitra) diterima[m] = await bacaNomorDiterima(db, m);
    return {
      epoch_gb: await epochGb(db),
      penghitung: await baris(db, 'SELECT jenis, terakhir::int FROM gb.penghitung_nomor ORDER BY jenis'),
      diterima,
      epoch_mitra: await baris(db, 'SELECT mitra, epoch::int, nomor_awal_epoch, diamati_pada FROM gb.epoch_mitra ORDER BY mitra'),
      epoch_penerima: await baris(db, 'SELECT mitra, epoch::int, diamati_pada FROM gb.epoch_penerima ORDER BY mitra'),
      // nomor GB bolong (dokumen hilang setelah pemulihan; ketik ulang KG/OW)
      hilang: (await bacaDokumenHilang(k)).nomor_hilang,
    };
  }
  if (tampilan === 'antrean') {
    return {
      antrean_kg: await baris(db,
        "SELECT id::int, status, isi, percobaan, galat_terakhir, dibuat_pada FROM gb.pekerjaan WHERE jenis = 'antrean_kg' AND status <> 'selesai' ORDER BY id LIMIT 500"),
      menunggu_asal: await baris(db,
        "SELECT id::int, pengirim, jenis, nomor::int, dokumen_uuid::text, diterima_pada FROM gb.kotak_masuk WHERE status = 'menunggu_asal' ORDER BY id LIMIT 500"),
    };
  }
  if (tampilan === 'detak') {
    return (await baris(db, 'SELECT max(pada) AS detak_terakhir, count(*)::int AS jumlah FROM gb.detak'))[0]!;
  }
  if (tampilan === 'alarm') return { alarm: await bacaAlarm(k) };
  return galat('TIDAK_ADA', `tampilan kesehatan ${tampilan} tidak dikenal`);
}

// ======================= audit =======================
export async function bacaAudit(db: Db, q: { pengguna_id: string | null; aksi: string | null; objek: string | null }, batas: number): Promise<Baris[]> {
  return baris(db,
    `SELECT id::text, pada, pengguna_id, aksi, objek, hasil, kode, detail FROM gb.audit_log
     WHERE ($1::text IS NULL OR pengguna_id = $1) AND ($2::text IS NULL OR aksi = $2) AND ($3::text IS NULL OR objek = $3)
     ORDER BY id DESC LIMIT $4`, [q.pengguna_id, q.aksi, q.objek, batas]);
}

// ======================= distribusi, gudang, pengguna (rute baca layar) =======================
/** Butir generik sebagai JSON (tanpa kolom terbitan/kunci induk); kolom nilai tetap disaring router untuk SG. */
const SQL_BUTIR = (tabel: string, alias: string) =>
  `(SELECT coalesce(jsonb_agg(to_jsonb(i) - 'xid8' - 'nomor_baris' - 'dokumen_uuid' ORDER BY i.baris), '[]'::jsonb) FROM gb.${tabel} i WHERE i.dokumen_uuid = ${alias}.uuid)`;

const POLA_TANGGAL = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Kiriman aktif dan pembaliknya ditandai (`dibalik`): status terakhir, batas terima, sisa jam
 * (negatif = lewat), pembuat, butir. Filter `status`, `tanggal` (tanggal bisnis; "Dikirim hari ini").
 */
export async function bacaKiriman(k: Konteks, q: { status: string | null; tanggal: string | null; permintaan_uuid: string | null }, batas: number): Promise<Baris[]> {
  if (q.tanggal !== null && !POLA_TANGGAL.test(q.tanggal)) galat('BENTUK_RUSAK', 'tanggal YYYY-MM-DD');
  return baris(k.db,
    `SELECT * FROM (
       SELECT d.uuid::text, d.nomor::int, d.tanggal_bisnis::text, d.dibuat_oleh, d.tanda, ki.keputusan_uuid::text, ki.permintaan_uuid::text,
              ki.outlet_id, ki.dikirim_pada, ki.batas_terima_pada,
              round((extract(epoch FROM ki.batas_terima_pada - $1::timestamptz) / 3600)::numeric, 1)::text AS sisa_jam,
              EXISTS (SELECT 1 FROM gb.dokumen p WHERE p.membalik_uuid = d.uuid) AS dibalik,
              ${SQL_STATUS('d')} AS status, ${SQL_BUTIR('kiriman_item', 'd')} AS item
       FROM gb.kiriman ki JOIN gb.dokumen d ON d.uuid = ki.uuid WHERE d.membalik_uuid IS NULL) x
     WHERE ($2::text IS NULL OR status = $2) AND ($3::date IS NULL OR tanggal_bisnis = $3::text) AND ($4::uuid IS NULL OR permintaan_uuid = $4::text)
     ORDER BY nomor DESC LIMIT $5`, [k.jam(), q.status, q.tanggal, q.permintaan_uuid, batas]);
}

/** Retur POS (status, misal `Menunggu hitung`) + terima_retur aktif bila ada. */
export async function bacaRetur(db: Db, status: string | null, batas: number): Promise<Baris[]> {
  return baris(db,
    `SELECT * FROM (
       SELECT d.uuid::text, d.pengirim, d.nomor::int, d.tanggal_bisnis::text, d.dibuat_pada, d.tanda, r.outlet_id, r.alasan, r.rujukan_kiriman::text,
              ${SQL_STATUS('d')} AS status, ${SQL_BUTIR('retur_item', 'd')} AS item,
              (SELECT t.uuid::text FROM gb.terima_retur t JOIN gb.dokumen td ON td.uuid = t.uuid
               WHERE t.retur_uuid = d.uuid AND ${SQL_AKTIF('td')} LIMIT 1) AS terima_retur_uuid
       FROM gb.retur_dok r JOIN gb.dokumen d ON d.uuid = r.uuid WHERE d.membalik_uuid IS NULL) x
     WHERE ($1::text IS NULL OR status = $1) ORDER BY dibuat_pada, nomor LIMIT $2`, [status, batas]);
}

/** Antrean persetujuan: waste dan penyesuaian berstatus `Menunggu persetujuan` (aktif). */
export async function bacaPersetujuan(db: Db, lokasi: string | null = null): Promise<Baris[]> {
  const satuJenis = (jenis: 'waste' | 'penyesuaian') =>
    `SELECT '${jenis}' AS jenis, d.uuid::text, d.nomor::int, d.tanggal_bisnis::text, d.dibuat_pada, d.dibuat_oleh, d.tanda, x.alasan,
            ${SQL_STATUS('d')} AS status, ${SQL_BUTIR(`${jenis}_item`, 'd')} AS item,
            (SELECT coalesce(sum(m.nilai_rp), 0)::text FROM gb.buku_mutasi m WHERE m.dokumen_uuid = d.uuid) AS nilai_rp
     FROM gb.${jenis} x JOIN gb.dokumen d ON d.uuid = x.uuid WHERE ${SQL_AKTIF('d')}`;
  return baris(db, `SELECT * FROM (${satuJenis('waste')} UNION ALL ${satuJenis('penyesuaian')}) x WHERE status = 'Menunggu persetujuan'
     AND ($1::text IS NULL OR EXISTS (SELECT 1 FROM gb.buku_mutasi m WHERE m.dokumen_uuid = x.uuid::uuid AND m.lokasi_id = $1))
     ORDER BY dibuat_pada, jenis, nomor`, [lokasi]);
}

/** Draf opname / saldo awal (keadaan sebelum dokumen, README 22): daftar atau satu. */
export async function bacaDraf(db: Db, jenis: 'opname' | 'saldo_awal', id: string | null, status: string | null, lokasi: string | null = null): Promise<Baris[]> {
  return baris(db,
    `SELECT f.draf_id::text, f.jenis, f.status, f.pemilik, f.isi, f.diubah_pada,
            (SELECT d.nomor::int FROM gb.dokumen d WHERE d.uuid = f.draf_id) AS nomor
     FROM gb.draf f WHERE f.jenis = $1 AND ($2::uuid IS NULL OR f.draf_id = $2::uuid) AND ($3::text IS NULL OR f.status = $3)
       AND ($4::text IS NULL OR f.isi ->> 'lokasi_id' = $4)
     ORDER BY f.diubah_pada DESC LIMIT 500`, [jenis, id, status, lokasi]);
}

/** Pengguna + peran aktif (tanpa hash sandi). */
export async function bacaPengguna(db: Db): Promise<Baris[]> {
  return baris(db,
    `SELECT p.pengguna_id, p.nama, p.aktif, p.lokasi_id,
            coalesce((SELECT array_agg(a.peran ORDER BY a.peran) FROM gb.peran_aktif a WHERE a.pengguna_id = p.pengguna_id), '{}') AS peran
     FROM gb.pengguna_gb p WHERE p.pengguna_id <> 'sys' ORDER BY p.pengguna_id`);
}

/** Periode stok dan tanggal opnamenya (bukan data induk berversi). */
export async function bacaPeriode(db: Db): Promise<Baris[]> {
  return baris(db, 'SELECT periode, mulai::text, akhir::text, tanggal_opname::text FROM gb.periode_stok ORDER BY periode');
}

/** Penerimaan (cek faktur ganda): filter vendor dan nomor faktur (tanpa beda huruf besar/spasi tepi). */
export async function bacaPenerimaan(db: Db, q: { vendor_id: string | null; nomor_faktur: string | null }, batas: number): Promise<Baris[]> {
  return baris(db,
    `SELECT d.uuid::text, d.nomor::int, d.tanggal_bisnis::text, d.dibuat_oleh, d.tanda, p.po_uuid::text, p.vendor_id, p.nomor_faktur, p.tanggal_faktur::text,
            p.jatuh_tempo::text, p.termin_hari, ${SQL_STATUS('d')} AS status, ${SQL_AKTIF('d')} AS aktif, ${SQL_BUTIR('penerimaan_item', 'd')} AS item
     FROM gb.penerimaan p JOIN gb.dokumen d ON d.uuid = p.uuid
     WHERE d.membalik_uuid IS NULL AND ($1::text IS NULL OR p.vendor_id = $1)
       AND ($2::text IS NULL OR lower(btrim(p.nomor_faktur)) = lower(btrim($2)))
     ORDER BY d.nomor DESC LIMIT $3`, [q.vendor_id, q.nomor_faktur, batas]);
}
