/**
 * Fondasi layanan GB (GB-RINCI 3(b)-(h), 4.5, 4.6, 4.8; tugas 6):
 * satu dokumen = satu transaksi; nomor dari `penghitung_nomor`; kunci induk lalu
 * saldo lot berurutan lalu penghitung; audit penolakan di transaksi terpisah.
 */
import { createHash } from 'node:crypto';
import { VERSI_INTI, bandingkan, periodeStok, tambah, tanggal as keTanggal, tanggalBisnisWib } from '@sti/inti';
import { VERSI_KONTRAK, kanonik, tabelKepala, type JenisDokumenGb } from '@sti/kontrak-dokumen';
import type { Db } from '../db/db.ts';
import { hargaStandarEfektif, type HargaVersi, type LotSaldo } from '../rumus/index.ts';
import { GalatLayanan, galat, petakanGalatPg } from './galat.ts';
import { AKSI_BERLOKASI, periksaIzin, peringkat, type Aksi, type Pengguna } from './izin.ts';
import type { Penyimpan } from './penyimpan.ts';

export interface Konteks {
  readonly db: Db;
  /** Jam dinding (UTC). Diganti dalam uji. */
  jam(): Date;
  readonly penyimpan?: Penyimpan;
  /** Bendera `keluar_manual` (aktif sebelum 6a). */
  readonly bendera?: { keluarManual?: boolean };
  /** Pelacak urutan kunci (uji 4.8). */
  readonly lacakKunci?: (label: string) => void;
}

export const LOKASI_GUDANG = 'GB-01';
export const LOKASI_DP = 'DP';
export const PENGGUNA_SYS = 'sys';

// ---------------- util ----------------
/** uuid deterministik (bentuk v4) dari potongan label; dipakai untuk lot dan pembalik. */
export function uuidTurunan(...bagian: string[]): string {
  const h = createHash('sha256').update(`gb:${bagian.join(':')}`).digest('hex');
  const v = ((parseInt(h.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${v}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function hashObjek(nilai: unknown): string {
  return createHash('sha256').update(kanonik(nilai), 'utf8').digest('hex');
}

export const d3 = (x: string | number) => tambah(String(x), '0');
export const positif = (x: string) => bandingkan(x, '0') > 0;
export const neg = (x: string) => tambah('0', x.startsWith('-') ? x.slice(1) : `-${x}`);

export function hariIni(k: Konteks): string {
  return tanggalBisnisWib(k.jam());
}

async function satu<T>(tx: Db, sql: string, p: readonly unknown[] = []): Promise<T | undefined> {
  return (await tx.query<T>(sql, p)).rows[0];
}
export { satu as barisPertama };

// ---------------- kunci (4.8) ----------------
/**
 * Kunci transaksi bernama. `SELECT ... FOR UPDATE` butuh hak UPDATE, sedangkan
 * `gb_app` tidak punya hak UPDATE pada tabel hanya-tambah; maka kunci induk dan
 * saldo memakai `pg_advisory_xact_lock` atas nama objek (README "Keputusan" 21).
 */
async function kunci(tx: Db, k: Konteks, label: string): Promise<void> {
  k.lacakKunci?.(label);
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [label]);
}

/** (1) dokumen induk, urut uuid. */
export async function kunciInduk(tx: Db, k: Konteks, uuid: readonly string[]): Promise<void> {
  for (const u of [...new Set(uuid)].sort()) await kunci(tx, k, `dokumen:${u}`);
}

/** (2) saldo lot, urut (lokasi_id, lot_id). */
export async function kunciSaldo(tx: Db, k: Konteks, pasangan: ReadonlyArray<{ lokasi_id: string; lot_id: string }>): Promise<void> {
  const label = [...new Set(pasangan.map((p) => `${p.lokasi_id}|${p.lot_id}`))].sort();
  for (const l of label) await kunci(tx, k, `saldo:${l}`);
}

/** (3) penghitung nomor tanpa bolong. */
export async function ambilNomor(tx: Db, k: Konteks, jenis: string): Promise<number> {
  k.lacakKunci?.(`nomor:${jenis}`);
  const r = await satu<{ n: number }>(tx, 'UPDATE gb.penghitung_nomor SET terakhir = terakhir + 1 WHERE jenis = $1 RETURNING terakhir::int AS n', [jenis]);
  if (!r) throw new Error(`penghitung_nomor tidak punya jenis ${jenis}`);
  return r.n;
}

// ---------------- pengguna dan izin ----------------
export async function muatPengguna(tx: Db, id: string): Promise<Pengguna> {
  const r = await satu<Pengguna>(tx,
    `SELECT p.pengguna_id, p.aktif, p.lokasi_id,
            coalesce(array_agg(a.peran ORDER BY a.peran) FILTER (WHERE a.peran IS NOT NULL), '{}') AS peran
     FROM gb.pengguna_gb p LEFT JOIN gb.peran_aktif a ON a.pengguna_id = p.pengguna_id
     WHERE p.pengguna_id = $1 GROUP BY p.pengguna_id, p.aktif, p.lokasi_id`, [id]);
  if (!r) galat('SESI', `pengguna ${id} tidak dikenal`);
  return r;
}

/**
 * Izin di dalam tx layanan. Untuk aksi berlokasi (`AKSI_BERLOKASI`) lokasi efektif = `o.lokasi_id`
 * yang dihitung layanan dari objek, atau gudang bawaan GB-01; masukan klien tidak dipakai.
 */
export async function wajibIzin(tx: Db, id: string, aksi: Aksi, o: { pembuat?: string | null; lokasi_id?: string | null } = {}): Promise<Pengguna> {
  const p = await muatPengguna(tx, id);
  periksaIzin(p, aksi, { ...o, lokasi_id: o.lokasi_id ?? (AKSI_BERLOKASI.has(aksi) ? LOKASI_GUDANG : null) });
  return p;
}

/**
 * Lokasi gudang dokumen: kepala `lokasi_id` untuk jenis yang berkepala lokasi (`saldo_awal`, `opname`),
 * selain itu lokasi mutasi pertamanya selain DP; tanpa keduanya → bawaan GB-01.
 */
export async function lokasiDokumen(tx: Db, uuid: string): Promise<string> {
  const kepala = await satu<{ l: string | null }>(tx,
    `SELECT coalesce((SELECT lokasi_id FROM gb.saldo_awal WHERE uuid = $1), (SELECT lokasi_id FROM gb.opname WHERE uuid = $1)) AS l`, [uuid]);
  if (kepala?.l) return kepala.l;
  const r = await satu<{ l: string }>(tx,
    "SELECT lokasi_id AS l FROM gb.buku_mutasi WHERE dokumen_uuid = $1 AND lokasi_id <> 'DP' ORDER BY mutasi_id LIMIT 1", [uuid]);
  return r?.l ?? LOKASI_GUDANG;
}

/** Lokasi untuk draf opname/saldo awal: harus gudang nyata (bukan virtual DP) yang aktif pada versi terkininya. */
export async function wajibLokasiGudang(tx: Db, lokasi: string): Promise<string> {
  const l = await satu<{ virtual: boolean; aktif: boolean }>(tx,
    'SELECT virtual, aktif FROM gb.lokasi_gudang WHERE lokasi_id = $1 ORDER BY versi DESC LIMIT 1', [lokasi]);
  if (!l || l.virtual || !l.aktif) galat('BENTUK_RUSAK', `lokasi ${lokasi} bukan gudang aktif`);
  return lokasi;
}

// ---------------- tanggal, periode, kunci stok ----------------
export async function epochGb(tx: Db): Promise<number> {
  return (await satu<{ e: number }>(tx, 'SELECT coalesce(max(epoch), 1)::int AS e FROM gb.epoch_pemulihan'))!.e;
}

export async function periodeUntuk(tx: Db, t: string): Promise<string> {
  const p = periodeStok(keTanggal(t));
  await tx.query(
    `INSERT INTO gb.periode_stok (periode, mulai, akhir, tanggal_opname)
     SELECT $1, $2, $3, $3 WHERE NOT EXISTS (SELECT 1 FROM gb.periode_stok WHERE periode = $1)`,
    [p.periode, p.mulai, p.akhir]);
  return p.periode;
}

export async function tanggalKunci(tx: Db, lokasi: string): Promise<string | null> {
  return (await satu<{ t: string | null }>(tx, 'SELECT max(tanggal_kunci)::text AS t FROM gb.kunci_stok WHERE lokasi_id = $1', [lokasi]))!.t;
}

export interface Override {
  readonly oleh: string;
  readonly alasan: string;
}

/**
 * 3(h), 4.5: tanggal web = hari ini; hanya `penerimaan`/`waste` boleh mundur.
 * Terkunci (`tanggal < tanggal_kunci`) → `TANGGAL_TERKUNCI` kecuali override
 * (KG atas dokumen SG; OW atas dokumen KG; alasan wajib).
 * Penerimaan dan waste hanya terjadi di gudang GB-01: kunci stok dibaca untuk `o.lokasi` bawaan GB-01
 * dan izin lokasinya ditegakkan `wajibIzin` (`AKSI_BERLOKASI`).
 */
export async function periksaTanggalWeb(
  tx: Db, k: Konteks, o: { jenis: string; tanggal: string; pembuat: Pengguna; lokasi?: string; override?: Override | null },
): Promise<{ tanda: string[]; override: Override | null }> {
  const hari = hariIni(k);
  const mundur = o.jenis === 'penerimaan' || o.jenis === 'waste';
  if (o.tanggal > hari || (!mundur && o.tanggal !== hari)) galat('TANGGAL_TIDAK_SAH', `tanggal ${o.tanggal} (hari ini ${hari})`);
  const tk = await tanggalKunci(tx, o.lokasi ?? LOKASI_GUDANG);
  if (!tk || o.tanggal >= tk) return { tanda: [], override: null };
  if (!o.override) galat('TANGGAL_TERKUNCI', `tanggal ${o.tanggal} < kunci ${tk}`, { tanggal_kunci: tk });
  if (!o.override.alasan?.trim()) galat('ALASAN_WAJIB', 'override wajib beralasan');
  const ov = await wajibIzin(tx, o.override.oleh, 'override.kunci');
  const pPembuat = peringkat(o.pembuat);
  const pOv = peringkat(ov);
  if (ov.pengguna_id === o.pembuat.pengguna_id || pOv <= pPembuat || (pPembuat <= 1 ? pOv < 2 : pOv < 3)) {
    galat('IZIN', 'override: KG atas dokumen SG, OW atas dokumen KG');
  }
  return { tanda: ['override_kunci'], override: o.override };
}

// ---------------- data induk ----------------
export interface BahanVersi {
  uuid: string;
  bahan_id: string;
  versi: number;
  nama: string;
  golongan: string;
  satuan_dasar: string;
  dimensi: string;
  berkedaluwarsa: boolean;
  zona_default: string | null;
  aktif: boolean;
}

export async function bahanVersi(tx: Db, bahanId: string, versi?: number | null): Promise<BahanVersi | undefined> {
  return satu<BahanVersi>(tx,
    `SELECT uuid::text, bahan_id, versi, nama, golongan, satuan_dasar, dimensi, berkedaluwarsa, zona_default, aktif
     FROM gb.bahan WHERE bahan_id = $1 AND ($2::int IS NULL OR versi = $2) ORDER BY versi DESC LIMIT 1`, [bahanId, versi ?? null]);
}

/** Bahan aktif terkini; tidak ada/nonaktif → `INDUK_NONAKTIF`. */
export async function bahanAktif(tx: Db, bahanId: string): Promise<BahanVersi> {
  const b = await bahanVersi(tx, bahanId);
  if (!b || !b.aktif) galat('INDUK_NONAKTIF', `bahan ${bahanId} tidak aktif`);
  return b;
}

export async function konversiBahan(tx: Db, uuidBahan: string): Promise<Array<{ satuan_id: string; faktor: string }>> {
  return (await tx.query<{ satuan_id: string; faktor: string }>(
    'SELECT satuan_id, faktor::text FROM gb.satuan_konversi WHERE dokumen_uuid = $1 ORDER BY baris', [uuidBahan])).rows;
}

export async function hargaVersi(tx: Db, bahanId: string): Promise<HargaVersi[]> {
  const r = await tx.query<{ versi: number; berlaku_sejak: Date; harga_rp: string }>(
    'SELECT versi, berlaku_sejak, harga_rp::text FROM gb.harga_standar WHERE bahan_id = $1', [bahanId]);
  return r.rows.map((x) => ({ versi: x.versi, berlaku_sejak: new Date(x.berlaku_sejak), harga_rp: BigInt(x.harga_rp) }));
}

/** R3 pada waktu; tidak ada → null (pemanggil memutuskan `HARGA_TIDAK_ADA`). */
export async function hargaPada(tx: Db, bahanId: string, waktu: Date): Promise<HargaVersi | null> {
  try {
    return hargaStandarEfektif(waktu, await hargaVersi(tx, bahanId));
  } catch {
    return null;
  }
}

// ---------------- stok ----------------
/** Lot bersaldo untuk (bahan, lokasi), sesudah dikunci berurutan. */
export async function lotBersaldo(tx: Db, k: Konteks, bahanId: string, lokasi = LOKASI_GUDANG): Promise<Array<LotSaldo & { zona_id: string | null }>> {
  const calon = await tx.query<{ lot_id: string }>(
    'SELECT lot_id::text FROM gb.saldo_lot WHERE lokasi_id = $1 AND bahan_id = $2 AND jumlah > 0', [lokasi, bahanId]);
  await kunciSaldo(tx, k, calon.rows.map((r) => ({ lokasi_id: lokasi, lot_id: r.lot_id })));
  return (await tx.query<LotSaldo & { zona_id: string | null }>(
    `SELECT l.lot_id::text, l.kedaluwarsa::text, to_char(l.masuk_pada AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS masuk_pada,
            s.jumlah::text AS saldo,
            (SELECT m.zona_id FROM gb.buku_mutasi m WHERE m.lot_id = l.lot_id AND m.lokasi_id = $1 AND m.zona_id IS NOT NULL ORDER BY m.mutasi_id LIMIT 1) AS zona_id
     FROM gb.saldo_lot s JOIN gb.lot l ON l.lot_id = s.lot_id
     WHERE s.lokasi_id = $1 AND s.bahan_id = $2 AND s.jumlah > 0`, [lokasi, bahanId])).rows;
}

/** 4.3: Σ saldo GB-01 lot tanpa kedaluwarsa atau kedaluwarsa > hari ini. */
export async function saldoTersedia(tx: Db, bahanId: string, hari: string): Promise<string> {
  return (await satu<{ s: string }>(tx,
    `SELECT coalesce(sum(s.jumlah), 0)::numeric(18,3)::text AS s FROM gb.saldo_lot s JOIN gb.lot l ON l.lot_id = s.lot_id
     WHERE s.lokasi_id = $1 AND s.bahan_id = $2 AND (l.kedaluwarsa IS NULL OR l.kedaluwarsa > $3)`, [LOKASI_GUDANG, bahanId, hari]))!.s;
}

export async function saldoLot(tx: Db, lokasi: string, lotId: string): Promise<string> {
  return (await satu<{ s: string }>(tx,
    'SELECT coalesce((SELECT jumlah FROM gb.saldo_lot WHERE lokasi_id = $1 AND lot_id = $2), 0)::numeric(18,3)::text AS s', [lokasi, lotId]))!.s;
}

// ---------------- status dan keaktifan ----------------
export async function statusTerakhir(tx: Db, uuid: string): Promise<string | null> {
  return (await satu<{ status: string }>(tx, 'SELECT status FROM gb.riwayat_status WHERE dokumen_uuid = $1 ORDER BY id DESC LIMIT 1', [uuid]))?.status ?? null;
}

export async function tulisStatus(tx: Db, k: Konteks, uuid: string, status: string, oleh: string | null, alasan: string | null = null): Promise<void> {
  await tx.query('INSERT INTO gb.riwayat_status (dokumen_uuid, status, pada, oleh, alasan) VALUES ($1, $2, $3, $4, $5)', [uuid, status, k.jam(), oleh, alasan]);
}

/** Tulis status hanya bila berbeda dari status terakhir (status turunan SYS). */
export async function tulisStatusBila(tx: Db, k: Konteks, uuid: string, status: string): Promise<string> {
  if ((await statusTerakhir(tx, uuid)) !== status) await tulisStatus(tx, k, uuid, status, PENGGUNA_SYS);
  return status;
}

export interface KepalaDokumen {
  uuid: string;
  jenis: string;
  pengirim: string;
  nomor: number;
  dibuat_oleh: string | null;
  membalik_uuid: string | null;
  tanggal_bisnis: string;
  tanda: string[];
  dibalik: boolean;
}

export async function dokumen(tx: Db, uuid: string, jenis?: string): Promise<KepalaDokumen> {
  const d = await satu<KepalaDokumen>(tx,
    `SELECT d.uuid::text, d.jenis, d.pengirim, d.nomor::int, d.dibuat_oleh, d.membalik_uuid::text, d.tanggal_bisnis::text, d.tanda,
            EXISTS (SELECT 1 FROM gb.dokumen p WHERE p.membalik_uuid = d.uuid) AS dibalik
     FROM gb.dokumen d WHERE d.uuid = $1`, [uuid]);
  if (!d || (jenis && d.jenis !== jenis)) galat('TIDAK_ADA', `${jenis ?? 'dokumen'} ${uuid}`);
  return d;
}

/**
 * Dokumen aktif = bukan pembalik dan belum dibalik (3(e)). Pembalik POS ber-`rujukan_asing` disimpan
 * tanpa `membalik_uuid` (FK sejenis) tetapi BUKAN dokumen aktif: tidak boleh terhitung di turunan.
 */
export const SQL_AKTIF = (alias: string) =>
  `(${alias}.membalik_uuid IS NULL AND NOT (${alias}.tanda @> ARRAY['rujukan_asing']::text[])
    AND NOT EXISTS (SELECT 1 FROM gb.dokumen p_ WHERE p_.membalik_uuid = ${alias}.uuid))`;

export async function antreanKg(tx: Db, k: Konteks, dokumenUuid: string | null, sebab: string, detail: Record<string, unknown> = {}): Promise<void> {
  await tx.query("INSERT INTO gb.pekerjaan (jenis, isi, jalankan_pada) VALUES ('antrean_kg', $1, $2)", [
    JSON.stringify({ dokumen_uuid: dokumenUuid, sebab, ...detail }), k.jam()]);
}

// ---------------- simpan dokumen ----------------
export interface MutasiBaru {
  baris_dokumen: number;
  jenis_mutasi: string;
  lokasi_id: string;
  zona_id?: string | null;
  bahan_id: string;
  lot_id: string;
  jumlah: string;
  kiriman_uuid?: string | null;
  harga_standar_versi?: number | null;
  nilai_rp?: bigint | null;
  membalik_mutasi_id?: number | null;
}

export interface SpekDokumen {
  uuid: string;
  jenis: JenisDokumenGb;
  pengirim?: string;
  epoch_pengirim?: number;
  nomor?: number;
  versi_kontrak?: string;
  tanggal_bisnis: string;
  dibuat_oleh: string | null;
  disetujui_oleh?: string | null;
  override?: Override | null;
  membalik_uuid?: string | null;
  tanda?: readonly string[];
  /** Kepala baru; diabaikan bila `salinDari` (kepala + butir disalin dari dokumen itu). */
  kepala?: Record<string, unknown>;
  salinDari?: string;
  /** Dijalankan setelah baris `dokumen`, sebelum kepala (mis. `id_outlet` yang merujuk dokumen ini). */
  sebelumKepala?: () => Promise<void>;
  lot?: ReadonlyArray<Record<string, unknown>>;
  butir?: ReadonlyArray<{ tabel: string; baris: ReadonlyArray<Record<string, unknown>> }>;
  mutasi?: readonly MutasiBaru[];
  status?: ReadonlyArray<{ status: string; oleh: string | null; alasan?: string | null }>;
  /** Isi dokumen untuk `kotak_keluar` (amplop dibuat di sini). */
  terbit?: Record<string, unknown> | null;
  /** Lewati pemeriksaan saldo aplikasi (CHECK basis data tetap berlaku). */
  tanpaPeriksaSaldo?: boolean;
}

/** Literal `text[]` (PGlite menyerialkan larik kosong sebagai ""). Elemen = identitas tanda. */
export function teksArray(a: readonly string[]): string {
  return `{${a.map((x) => `"${x.replace(/["\\]/g, '')}"`).join(',')}}`;
}

export async function sisip(tx: Db, tabel: string, baris: Record<string, unknown>): Promise<void> {
  const kolom = Object.keys(baris).filter((c) => baris[c] !== undefined);
  const nilai = kolom.map((c) => {
    const v = baris[c];
    if (typeof v === 'bigint') return v.toString();
    if (Array.isArray(v)) return teksArray(v as string[]);
    if (v !== null && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v)) return JSON.stringify(v);
    return v;
  });
  await tx.query(`INSERT INTO gb.${tabel} (${kolom.join(', ')}) VALUES (${kolom.map((_, i) => `$${i + 1}`).join(', ')})`, nilai);
}

export interface HasilSimpan {
  uuid: string;
  nomor: number;
  epoch_pengirim: number;
}

/** Satu dokumen = satu tx (3(b)): dokumen + kepala + lot + butir + mutasi + status + kotak_keluar. */
export async function simpanDokumen(tx: Db, k: Konteks, s: SpekDokumen): Promise<HasilSimpan> {
  const pengirim = s.pengirim ?? 'gb';
  const tanda = [...new Set(s.tanda ?? [])].sort();
  const mutasi = [...(s.mutasi ?? [])];
  // (2) saldo lot berurutan, lalu periksa saldo hasil (M2; CHECK basis data = cadangan)
  await kunciSaldo(tx, k, mutasi);
  if (!s.tanpaPeriksaSaldo) {
    const delta = new Map<string, string>();
    for (const m of mutasi) delta.set(`${m.lokasi_id}|${m.lot_id}`, tambah(delta.get(`${m.lokasi_id}|${m.lot_id}`) ?? '0', m.jumlah));
    const kurang: Array<{ lokasi_id: string; lot_id: string; tersedia: string; diminta: string }> = [];
    for (const [kunciLot, d] of delta) {
      if (bandingkan(d, '0') >= 0) continue;
      const [lokasi, lot] = kunciLot.split('|') as [string, string];
      const ada = await saldoLot(tx, lokasi, lot);
      if (bandingkan(tambah(ada, d), '0') < 0) kurang.push({ lokasi_id: lokasi, lot_id: lot, tersedia: ada, diminta: neg(d) });
    }
    if (kurang.length) galat('STOK_KURANG', 'saldo lot tidak cukup', { lot: kurang });
  }
  // (3) nomor
  const epoch = s.epoch_pengirim ?? (pengirim === 'gb' ? await epochGb(tx) : 1);
  const nomor = s.nomor ?? (await ambilNomor(tx, k, s.jenis));
  await sisip(tx, 'dokumen', {
    uuid: s.uuid, jenis: s.jenis, pengirim, epoch_pengirim: epoch, nomor, versi_kontrak: s.versi_kontrak ?? VERSI_KONTRAK,
    versi_inti: pengirim === 'gb' ? VERSI_INTI : null, tanggal_bisnis: s.tanggal_bisnis, dibuat_pada: k.jam(),
    dibuat_oleh: s.dibuat_oleh, disetujui_oleh: s.disetujui_oleh ?? null, override_oleh: s.override?.oleh ?? null,
    override_alasan: s.override?.alasan ?? null, membalik_uuid: s.membalik_uuid ?? null, tanda,
  });
  await s.sebelumKepala?.();
  if (s.salinDari) {
    await salinBaris(tx, tabelKepala(s.jenis), 'uuid', s.salinDari, s.uuid);
    for (const t of TABEL_BUTIR[s.jenis] ?? []) await salinBaris(tx, t, 'dokumen_uuid', s.salinDari, s.uuid);
  } else {
    await sisip(tx, tabelKepala(s.jenis), { uuid: s.uuid, ...(s.kepala ?? {}) });
  }
  for (const l of s.lot ?? []) await sisip(tx, 'lot', { asal_dokumen_uuid: s.uuid, asal_jenis: s.jenis, ...l });
  for (const b of s.butir ?? []) for (const r of b.baris) await sisip(tx, b.tabel, { dokumen_uuid: s.uuid, ...r });
  if (mutasi.length) {
    const telat = tanda.includes('telat') || tanda.includes('override_kunci') || s.membalik_uuid;
    const periode = await periodeUntuk(tx, telat ? hariIni(k) : s.tanggal_bisnis);
    const urut = mutasi.map((m, i) => ({ m, i })).sort((a, b) =>
      a.m.lokasi_id === b.m.lokasi_id ? (a.m.lot_id === b.m.lot_id ? a.i - b.i : a.m.lot_id < b.m.lot_id ? -1 : 1) : a.m.lokasi_id < b.m.lokasi_id ? -1 : 1);
    for (const { m } of urut) {
      await sisip(tx, 'buku_mutasi', {
        dokumen_uuid: s.uuid, jenis_dokumen: s.jenis, baris_dokumen: m.baris_dokumen, jenis_mutasi: m.jenis_mutasi,
        lokasi_id: m.lokasi_id, zona_id: m.zona_id ?? null, bahan_id: m.bahan_id, lot_id: m.lot_id, jumlah: m.jumlah,
        kiriman_uuid: m.kiriman_uuid ?? null, harga_standar_versi: m.harga_standar_versi ?? null, nilai_rp: m.nilai_rp ?? null,
        tanggal_bisnis: s.tanggal_bisnis, periode_stok: periode, tanda, membalik_mutasi_id: m.membalik_mutasi_id ?? null,
      });
    }
  }
  for (const st of s.status ?? []) await tulisStatus(tx, k, s.uuid, st.status, st.oleh, st.alasan ?? null);
  if (s.terbit) {
    const payload = {
      uuid: s.uuid, jenis: s.jenis, nomor, pengirim, epoch_pengirim: epoch, versi_kontrak: s.versi_kontrak ?? VERSI_KONTRAK,
      dibuat_pada: k.jam().toISOString(), tanggal_bisnis: s.tanggal_bisnis, membalik_uuid: s.membalik_uuid ?? null, isi: s.terbit,
    };
    await sisip(tx, 'kotak_keluar', { dokumen_uuid: s.uuid, penerima: 'pos', jenis: s.jenis, nomor, payload, coba_lagi_pada: k.jam(), dibuat_pada: k.jam() });
  }
  return { uuid: s.uuid, nomor, epoch_pengirim: epoch };
}

// ---------------- pembalik generik ----------------
export const TABEL_BUTIR: Partial<Record<JenisDokumenGb, readonly string[]>> = {
  bahan: ['satuan_konversi'], po: ['po_item'], penerimaan: ['penerimaan_item'], permintaan: ['permintaan_item'],
  keputusan_permintaan: ['keputusan_permintaan_item'], kiriman: ['kiriman_item'], terima_kiriman: ['terima_kiriman_item'],
  retur: ['retur_item'], terima_retur: ['terima_retur_item'], verifikasi_selisih: ['verifikasi_selisih_item'],
  keluar_manual: ['keluar_manual_item'], breakdown: ['breakdown_asal', 'breakdown_hasil'], opname: ['opname_item'],
  waste: ['waste_item'], penyesuaian: ['penyesuaian_item'], saldo_awal: ['saldo_awal_item'],
};

const kolomCache = new Map<string, string[]>();
async function kolomSalin(tx: Db, tabel: string): Promise<string[]> {
  const ada = kolomCache.get(tabel);
  if (ada) return ada;
  const r = await tx.query<{ a: string }>(
    `SELECT attname AS a FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped
       AND attgenerated = '' AND attidentity = '' AND attname NOT IN ('xid8', 'nomor_baris') ORDER BY attnum`, [`gb.${tabel}`]);
  const kolom = r.rows.map((x) => x.a);
  kolomCache.set(tabel, kolom);
  return kolom;
}

async function salinBaris(tx: Db, tabel: string, kunciKolom: string, asal: string, baru: string): Promise<void> {
  const kolom = await kolomSalin(tx, tabel);
  await tx.query(
    `INSERT INTO gb.${tabel} (${kolom.join(', ')}) SELECT ${kolom.map((c) => (c === kunciKolom ? '$1::uuid' : c)).join(', ')}
     FROM gb.${tabel} WHERE ${kunciKolom} = $2`, [baru, asal]);
}

export interface OpsiBalik {
  asal: string;
  oleh: string | null;
  /** Status yang ditulis pada dokumen asal (default `Dibalik`). */
  statusAsal?: string | null;
  alasan?: string | null;
  /** Untuk pembalik dari intake: identitas pengirim. */
  uuid?: string;
  pengirim?: string;
  epoch_pengirim?: number;
  nomor?: number;
  versi_kontrak?: string;
  tanda?: readonly string[];
}

/**
 * 3(d): pembalik = dokumen sejenis dengan `membalik_uuid`, kepala + butir disalin,
 * mutasi sejenis bertanda berlawanan (`membalik_mutasi_id`), tanggal hari ini,
 * periode berjalan, tidak pernah ditolak karena kunci. Saldo < 0 → `STOK_KURANG`.
 */
export async function balikDokumen(tx: Db, k: Konteks, o: OpsiBalik): Promise<HasilSimpan> {
  await kunciInduk(tx, k, [o.asal]);
  const d = await dokumen(tx, o.asal);
  if (d.membalik_uuid) galat('STATUS_TIDAK_SAH', 'pembalik tidak bisa dibalik');
  if (d.dibalik) galat('SUDAH_DIBALIK', `dokumen ${o.asal} sudah dibalik`);
  const jenis = d.jenis as JenisDokumenGb;
  const uuid = o.uuid ?? uuidTurunan(o.asal, 'balik');
  const mutasiAsal = (await tx.query<MutasiBaru & { mutasi_id: number; nilai_rp: string | null }>(
    `SELECT mutasi_id::int, baris_dokumen, jenis_mutasi, lokasi_id, zona_id, bahan_id, lot_id::text, jumlah::text,
            kiriman_uuid::text, harga_standar_versi, nilai_rp::text
     FROM gb.buku_mutasi WHERE dokumen_uuid = $1 ORDER BY mutasi_id`, [o.asal])).rows;
  const asalKeluar = await satu<{ payload: { isi: Record<string, unknown> } }>(tx, 'SELECT payload FROM gb.kotak_keluar WHERE dokumen_uuid = $1', [o.asal]);
  const pengirim = o.pengirim ?? 'gb';
  const hasil = await simpanDokumen(tx, k, {
    uuid, jenis, pengirim, epoch_pengirim: o.epoch_pengirim, nomor: o.nomor, versi_kontrak: o.versi_kontrak,
    tanggal_bisnis: hariIni(k), dibuat_oleh: pengirim === 'gb' ? o.oleh : null, membalik_uuid: o.asal, tanda: o.tanda ?? [],
    salinDari: o.asal,
    mutasi: mutasiAsal.map((m) => ({
      ...m, jumlah: neg(m.jumlah), nilai_rp: m.nilai_rp === null ? null : -BigInt(m.nilai_rp), membalik_mutasi_id: m.mutasi_id,
    })),
    terbit: asalKeluar ? asalKeluar.payload.isi : null,
  });
  if (o.statusAsal !== null) await tulisStatus(tx, k, o.asal, o.statusAsal ?? 'Dibalik', o.oleh, o.alasan ?? null);
  return hasil;
}

// ---------------- pelaksana aksi + audit (3(b), 3(c), 4.8) ----------------
export interface InfoAksi {
  aksi: string;
  oleh: string | null;
  objek?: string | null;
  /** Idempotensi web 3(c): uuid dokumen + isi permintaan. */
  idempoten?: { uuid: string; isi: unknown };
  /** STOK_KURANG pada pembalik → butir masuk antrean KG (3(d)). */
  antreanBilaKurang?: boolean;
}

async function tulisAudit(tx: Db, k: Konteks, info: InfoAksi, hasil: 'diizinkan' | 'ditolak' | 'galat', kode: string | null, detail: Record<string, unknown>): Promise<void> {
  const ada = info.oleh ? await satu(tx, 'SELECT 1 FROM gb.pengguna_gb WHERE pengguna_id = $1', [info.oleh]) : undefined;
  // `pada` = jam konteks (bukan now()): jam palsu uji dan laporan pengguna aktif memakai jam yang sama dengan dokumen.
  await tx.query('INSERT INTO gb.audit_log (pada, pengguna_id, aksi, objek, hasil, kode, detail) VALUES ($1, $2, $3, $4, $5, $6, $7)', [
    k.jam(), ada ? info.oleh : null, info.aksi, info.objek ?? info.idempoten?.uuid ?? null, hasil, kode,
    // id tak dikenal dari masukan tak tepercaya: dipotong (audit hanya-tambah)
    JSON.stringify(ada || !info.oleh ? detail : { ...detail, pengguna_dilaporkan: info.oleh.slice(0, 64) }),
  ]);
}

/**
 * Jalankan satu aksi dalam satu transaksi. Sukses → audit "diizinkan" di tx yang
 * sama. Gagal → ROLLBACK, lalu audit "ditolak"/"galat" (dan antrean KG) di tx
 * terpisah. Deadlock 40P01 → ulang sekali, lalu `COBA_LAGI`.
 */
export async function jalankan<T>(k: Konteks, info: InfoAksi, fn: (tx: Db) => Promise<T>): Promise<T> {
  const hash = info.idempoten ? hashObjek(info.idempoten.isi) : null;
  for (let coba = 0; ; coba++) {
    try {
      return await k.db.transaksi(async (tx) => {
        if (info.idempoten) {
          // permintaan identik serentak: yang kedua menunggu commit yang pertama lalu membaca hasilnya
          await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`idem:${info.idempoten.uuid}`]);
          const lama = await satu<{ detail: { hash: string; hasil: T } }>(tx,
            "SELECT detail FROM gb.audit_log WHERE objek = $1 AND aksi = $2 AND hasil = 'diizinkan' ORDER BY id LIMIT 1", [info.idempoten.uuid, info.aksi]);
          if (lama) {
            if (lama.detail.hash !== hash) galat('KONFLIK_ISI', `uuid ${info.idempoten.uuid} dengan isi berbeda`);
            return lama.detail.hasil;
          }
          if (await satu(tx, 'SELECT 1 FROM gb.dokumen WHERE uuid = $1', [info.idempoten.uuid])) galat('KONFLIK_ISI', 'uuid sudah dipakai');
        }
        const hasil = await fn(tx);
        await tulisAudit(tx, k, info, 'diizinkan', null, { hash, hasil: hasil as unknown });
        return hasil;
      });
    } catch (e) {
      const pg = (e as { code?: string }).code;
      if (pg === '40P01' && coba === 0) continue;
      const g = e instanceof GalatLayanan ? e : petakanGalatPg(e);
      await k.db.transaksi(async (tx) => {
        await tulisAudit(tx, k, info, g ? 'ditolak' : 'galat', g ? g.kode : (pg ?? null), {
          pesan: (e as Error).message, ...(g?.detail ? { detail: g.detail } : {}), ...(hash ? { hash } : {}),
        });
        if (g?.kode === 'STOK_KURANG' && info.antreanBilaKurang) {
          await antreanKg(tx, k, info.objek ?? null, 'pembalik_stok_kurang', { aksi: info.aksi, ...(g.detail ?? {}) });
        }
      });
      throw g ?? e;
    }
  }
}

/** SAVEPOINT bernama: galat di `fn` → ROLLBACK TO SAVEPOINT, kembalikan galatnya. */
export async function denganSavepoint<T>(tx: Db, nama: string, fn: () => Promise<T>): Promise<{ ok: true; nilai: T } | { ok: false; galat: unknown }> {
  await tx.exec(`SAVEPOINT ${nama}`);
  try {
    const nilai = await fn();
    await tx.exec(`RELEASE SAVEPOINT ${nama}`);
    return { ok: true, nilai };
  } catch (e) {
    await tx.exec(`ROLLBACK TO SAVEPOINT ${nama}`);
    return { ok: false, galat: e };
  }
}
