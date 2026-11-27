/**
 * Laporan GB (GB-RINCI 6 "Laporan", 4.7, 8 R4/R13; tugas 27): fungsi murni baca di
 * atas `Db`, tanpa tulis. Pemeriksaan izin (matriks 5.d) dan saring kolom nilai oleh
 * pemanggil.
 */
import { awalHariWib, bandingkan, tambah, tanggal as keTanggal, tanggalBisnisWib } from '@sti/inti';
import type { Db } from '../db/db.ts';
import { SQL_AKTIF } from '../layanan/dasar.ts';
import { galat } from '../layanan/galat.ts';
import { HargaTidakAda, hargaStandarEfektif, nilaiInformatif, saranPo as rumusSaranPo, type HargaVersi } from '../rumus/index.ts';
import type {
  BarisMutasi, BarisNilai, BarisPenggunaAktif, BarisSaranPo, BarisStok, BarisWaste, LaporanNilai, TabelLaporan,
} from './jenis.ts';

const POLA_PERIODE = /^\d{4}-(0[1-9]|1[0-2])$/;
const KOSONG = 'Periode tanpa data';

function wajibPeriode(p: string, nama = 'periode'): void {
  if (typeof p !== 'string' || !POLA_PERIODE.test(p)) galat('BENTUK_RUSAK', `${nama} harus YYYY-MM`);
}

/** Nama dan satuan dasar dari versi bahan terbaru. */
const SQL_BAHAN = (kolom: string) =>
  `(SELECT b.nama FROM gb.bahan b WHERE b.bahan_id = ${kolom} ORDER BY b.versi DESC LIMIT 1) AS nama,
   (SELECT b.satuan_dasar FROM gb.bahan b WHERE b.bahan_id = ${kolom} ORDER BY b.versi DESC LIMIT 1) AS satuan`;

const catatan = (n: number, ...lain: string[]) => [...(n ? [] : [KOSONG]), ...lain];

/**
 * Stok per periode (`periode_stok` mutasi, 4.6) per (bahan, lokasi): awal = Σ mutasi
 * periode sebelumnya; masuk/keluar = Σ positif/negatif dalam periode (pembalik ikut
 * dihitung bruto); akhir = awal + masuk − keluar. `DP` terpisah dari `GB-01`.
 */
export async function laporanStok(db: Db, o: { periode: string; lokasi_id?: string | null }): Promise<TabelLaporan<BarisStok>> {
  wajibPeriode(o.periode);
  const r = await db.query<BarisStok>(
    `SELECT x.bahan_id, ${SQL_BAHAN('x.bahan_id')}, x.lokasi_id, x.awal, x.masuk, x.keluar, x.akhir FROM (
       SELECT m.bahan_id, m.lokasi_id,
              coalesce(sum(m.jumlah) FILTER (WHERE m.periode_stok < $1), 0)::numeric(18,3)::text AS awal,
              coalesce(sum(m.jumlah) FILTER (WHERE m.periode_stok = $1 AND m.jumlah > 0), 0)::numeric(18,3)::text AS masuk,
              coalesce(-sum(m.jumlah) FILTER (WHERE m.periode_stok = $1 AND m.jumlah < 0), 0)::numeric(18,3)::text AS keluar,
              sum(m.jumlah)::numeric(18,3)::text AS akhir,
              bool_or(m.periode_stok = $1) AS bergerak
       FROM gb.buku_mutasi m
       WHERE m.periode_stok <= $1 AND ($2::text IS NULL OR m.lokasi_id = $2)
       GROUP BY m.bahan_id, m.lokasi_id) x
     WHERE x.bergerak OR x.akhir::numeric <> 0
     ORDER BY x.lokasi_id DESC, x.bahan_id`, [o.periode, o.lokasi_id ?? null]);
  return {
    judul: `Stok periode ${o.periode}`, kolom: ['bahan_id', 'nama', 'satuan', 'lokasi_id', 'awal', 'masuk', 'keluar', 'akhir'],
    baris: r.rows, catatan: catatan(r.rows.length),
  };
}

/** Mutasi per jenis dalam satu periode: per (jenis_mutasi, bahan) jumlah baris dan Σ jumlah (satuan dasar). */
export async function laporanMutasi(db: Db, o: { periode: string }): Promise<TabelLaporan<BarisMutasi>> {
  wajibPeriode(o.periode);
  const r = await db.query<BarisMutasi>(
    `SELECT x.jenis_mutasi, x.bahan_id, ${SQL_BAHAN('x.bahan_id')}, x.baris, x.jumlah FROM (
       SELECT jenis_mutasi, bahan_id, count(*)::int AS baris, sum(jumlah)::numeric(18,3)::text AS jumlah
       FROM gb.buku_mutasi WHERE periode_stok = $1 GROUP BY jenis_mutasi, bahan_id) x
     ORDER BY x.jenis_mutasi, x.bahan_id`, [o.periode]);
  return {
    judul: `Mutasi per jenis periode ${o.periode}`, kolom: ['jenis_mutasi', 'bahan_id', 'nama', 'satuan', 'baris', 'jumlah'],
    baris: r.rows, catatan: catatan(r.rows.length),
  };
}

/**
 * Nilai informatif (4.7, R4): saldo lokasi (bawaan `GB-01`; `DP` tidak dihitung) ×
 * harga standar efektif pada `saat`. Tidak disimpan. Bahan tanpa harga → nilai kosong
 * dan dicatat; total hanya menjumlahkan yang berharga.
 */
export async function laporanNilai(db: Db, o: { saat: Date; lokasi_id?: string }): Promise<LaporanNilai> {
  const lokasi = o.lokasi_id ?? 'GB-01';
  const saldo = (await db.query<{ bahan_id: string; nama: string; satuan: string; saldo: string }>(
    `SELECT x.bahan_id, ${SQL_BAHAN('x.bahan_id')}, x.saldo FROM (
       SELECT bahan_id, sum(jumlah)::numeric(18,3)::text AS saldo FROM gb.saldo_lot WHERE lokasi_id = $1
       GROUP BY bahan_id HAVING sum(jumlah) <> 0) x ORDER BY x.bahan_id`, [lokasi])).rows;
  const harga = new Map<string, HargaVersi[]>();
  for (const h of (await db.query<{ bahan_id: string; versi: number; berlaku_sejak: Date; harga_rp: string }>(
    'SELECT bahan_id, versi, berlaku_sejak, harga_rp::text FROM gb.harga_standar WHERE bahan_id = ANY($1::text[])', [saldo.map((s) => s.bahan_id)])).rows) {
    const daftar = harga.get(h.bahan_id) ?? [];
    daftar.push({ versi: h.versi, berlaku_sejak: new Date(h.berlaku_sejak), harga_rp: BigInt(h.harga_rp) });
    harga.set(h.bahan_id, daftar);
  }
  let total = 0n;
  const tanpaHarga: string[] = [];
  const baris: BarisNilai[] = saldo.map((s) => {
    try {
      const v = hargaStandarEfektif(o.saat, harga.get(s.bahan_id) ?? []);
      const nilai = nilaiInformatif([{ bahan_id: s.bahan_id, jumlah: s.saldo }], harga, o.saat).get(s.bahan_id)!;
      total += nilai;
      return { ...s, harga_versi: v.versi, harga_rp: v.harga_rp.toString(), nilai_rp: nilai.toString() };
    } catch (e) {
      if (!(e instanceof HargaTidakAda)) throw e;
      tanpaHarga.push(s.bahan_id);
      return { ...s, harga_versi: null, harga_rp: null, nilai_rp: null };
    }
  });
  return {
    judul: `Nilai persediaan ${lokasi} (informatif)`, label: 'informatif', saat: o.saat.toISOString(), lokasi_id: lokasi, total_rp: total.toString(),
    kolom: ['bahan_id', 'nama', 'satuan', 'saldo', 'harga_versi', 'harga_rp', 'nilai_rp'], baris,
    catatan: catatan(baris.length, 'Informatif: saldo × harga standar efektif saat laporan dibuat (R4); bukan nilai tercatat.',
      ...(tanpaHarga.length ? [`Tanpa harga efektif: ${tanpaHarga.join(', ')}`] : [])),
  };
}

/**
 * Waste per pengguna (pembuat dokumen) per bahan dalam satu periode: hanya dokumen
 * aktif (bukan pembalik, belum dibalik; waste Ditolak = sudah dibalik → tidak dihitung).
 */
export async function laporanWastePerPengguna(db: Db, o: { periode: string }): Promise<TabelLaporan<BarisWaste>> {
  wajibPeriode(o.periode);
  const r = await db.query<BarisWaste>(
    `SELECT x.pengguna_id, coalesce(p.nama, x.pengguna_id) AS nama, x.bahan_id,
            (SELECT b.satuan_dasar FROM gb.bahan b WHERE b.bahan_id = x.bahan_id ORDER BY b.versi DESC LIMIT 1) AS satuan,
            x.dokumen, x.jumlah, x.nilai_rp
     FROM (SELECT d.dibuat_oleh AS pengguna_id, m.bahan_id, count(DISTINCT d.uuid)::int AS dokumen,
                  (-sum(m.jumlah))::numeric(18,3)::text AS jumlah,
                  CASE WHEN bool_and(m.nilai_rp IS NOT NULL) THEN (-sum(m.nilai_rp))::text END AS nilai_rp
           FROM gb.buku_mutasi m JOIN gb.dokumen d ON d.uuid = m.dokumen_uuid
           WHERE m.jenis_mutasi = 'waste' AND m.periode_stok = $1 AND ${SQL_AKTIF('d')}
           GROUP BY d.dibuat_oleh, m.bahan_id) x
     LEFT JOIN gb.pengguna_gb p ON p.pengguna_id = x.pengguna_id
     ORDER BY x.pengguna_id, x.bahan_id`, [o.periode]);
  return {
    judul: `Waste per pengguna periode ${o.periode}`, kolom: ['pengguna_id', 'nama', 'bahan_id', 'satuan', 'dokumen', 'jumlah', 'nilai_rp'],
    baris: r.rows, catatan: catatan(r.rows.length),
  };
}

/**
 * Pengguna aktif bulanan (hanya OW): pengguna dengan ≥ 1 aksi `diizinkan` di
 * `audit_log` pada bulan kalender WIB `bulan` (YYYY-MM); pengguna proses `sys` tidak dihitung.
 */
export async function laporanPenggunaAktif(db: Db, o: { bulan: string }): Promise<TabelLaporan<BarisPenggunaAktif>> {
  wajibPeriode(o.bulan, 'bulan');
  const [th, bl] = o.bulan.split('-').map(Number) as [number, number];
  const berikut = bl === 12 ? `${th + 1}-01` : `${th}-${String(bl + 1).padStart(2, '0')}`;
  const r = await db.query<BarisPenggunaAktif>(
    `SELECT a.pengguna_id, p.nama,
            coalesce((SELECT string_agg(pa.peran, ',' ORDER BY pa.peran) FROM gb.peran_aktif pa WHERE pa.pengguna_id = a.pengguna_id), '') AS peran,
            count(*)::int AS aksi,
            to_char(min(a.pada) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS pertama,
            to_char(max(a.pada) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS terakhir
     FROM gb.audit_log a JOIN gb.pengguna_gb p ON p.pengguna_id = a.pengguna_id
     WHERE a.hasil = 'diizinkan' AND a.pada >= $1 AND a.pada < $2 AND a.pengguna_id <> 'sys'
     GROUP BY a.pengguna_id, p.nama ORDER BY a.pengguna_id`,
    [awalHariWib(keTanggal(`${o.bulan}-01`)), awalHariWib(keTanggal(`${berikut}-01`))]);
  return {
    judul: `Pengguna aktif ${o.bulan}`, kolom: ['pengguna_id', 'nama', 'peran', 'aksi', 'pertama', 'terakhir'],
    baris: r.rows, catatan: catatan(r.rows.length),
  };
}

/**
 * Saran PO (R13) per bahan aktif dengan par `GB-01` aktif: saldo tersedia (4.3, pada
 * hari `saat` WIB) dan PO terbuka = sisa butir PO aktif berstatus Disetujui / Dikirim
 * ke supplier / Diterima sebagian (PO Diajukan belum dihitung). Hanya saran > 0.
 */
export async function laporanSaranPo(db: Db, o: { saat: Date }): Promise<TabelLaporan<BarisSaranPo>> {
  const hari = tanggalBisnisWib(o.saat);
  const r = await db.query<Omit<BarisSaranPo, 'saran'>>(
    `WITH par AS (
       SELECT DISTINCT ON (bahan_id) bahan_id, par, ideal, aktif FROM gb.par_gudang WHERE lokasi_id = 'GB-01' ORDER BY bahan_id, versi DESC
     ), bahan AS (
       SELECT DISTINCT ON (bahan_id) bahan_id, nama, satuan_dasar, aktif FROM gb.bahan ORDER BY bahan_id, versi DESC
     ), po_buka AS (
       SELECT d.uuid FROM gb.po p JOIN gb.dokumen d ON d.uuid = p.uuid
       WHERE ${SQL_AKTIF('d')}
         AND (SELECT r.status FROM gb.riwayat_status r WHERE r.dokumen_uuid = d.uuid ORDER BY r.id DESC LIMIT 1)
             IN ('Disetujui', 'Dikirim ke supplier', 'Diterima sebagian')
     ), sisa AS (
       SELECT i.bahan_id, greatest(i.jumlah_dasar - coalesce((
                SELECT sum(pi.jumlah_dasar) FROM gb.penerimaan_item pi JOIN gb.penerimaan pn ON pn.uuid = pi.dokumen_uuid
                JOIN gb.dokumen dd ON dd.uuid = pn.uuid
                WHERE pn.po_uuid = i.dokumen_uuid AND pi.po_baris = i.baris AND ${SQL_AKTIF('dd')}), 0), 0) AS s
       FROM gb.po_item i WHERE i.dokumen_uuid IN (SELECT uuid FROM po_buka)
     )
     SELECT par.bahan_id, bahan.nama, bahan.satuan_dasar AS satuan, par.par::text, par.ideal::text,
            (SELECT coalesce(sum(s.jumlah), 0) FROM gb.saldo_lot s JOIN gb.lot l ON l.lot_id = s.lot_id
             WHERE s.lokasi_id = 'GB-01' AND s.bahan_id = par.bahan_id AND (l.kedaluwarsa IS NULL OR l.kedaluwarsa > $1::date))::numeric(18,3)::text AS saldo_tersedia,
            coalesce((SELECT sum(sisa.s) FROM sisa WHERE sisa.bahan_id = par.bahan_id), 0)::numeric(18,3)::text AS po_terbuka
     FROM par JOIN bahan ON bahan.bahan_id = par.bahan_id
     WHERE par.aktif AND bahan.aktif ORDER BY par.bahan_id`, [hari]);
  const baris: BarisSaranPo[] = r.rows
    .map((x) => ({ ...x, saran: tambah(rumusSaranPo(x.par, x.ideal, x.saldo_tersedia, x.po_terbuka), '0') }))
    .filter((x) => bandingkan(x.saran, '0') > 0);
  return {
    judul: `Saran PO ${hari}`, kolom: ['bahan_id', 'nama', 'satuan', 'par', 'ideal', 'saldo_tersedia', 'po_terbuka', 'saran'],
    baris, catatan: baris.length ? [] : ['Tidak ada saran PO'],
  };
}
