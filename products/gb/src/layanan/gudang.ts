/** Stok inti 5b: keluar_manual, waste, penyesuaian, saldo_awal, opname, breakdown (GB-RINCI 3.8-3.11; tugas 11-14a, 22). */
import { bandingkan, tambah } from '@sti/inti';
import type { Db } from '../db/db.ts';
import {
  bagiBiayaBreakdown, kedaluwarsaHasil, nilaiMutasi, perluPersetujuan, pilihLot, susutWajar, type LevelSetuju, type ModePilih,
} from '../rumus/index.ts';
import {
  LOKASI_GUDANG, PENGGUNA_SYS, balikDokumen, bahanAktif, barisPertama, d3, denganSavepoint, dokumen, hargaPada, hariIni, jalankan,
  kunciSaldo, lotBersaldo, neg, periksaTanggalWeb, periodeUntuk, positif, saldoLot, simpanDokumen, statusTerakhir,
  tulisStatus, uuidTurunan, wajibIzin, antreanKg, lokasiDokumen, wajibLokasiGudang, type Konteks, type MutasiBaru, type Override,
} from './dasar.ts';
import { GalatLayanan, galat } from './galat.ts';
import { levelDiperlukan, memenuhiLevel, type Aksi } from './izin.ts';
import { batasPersetujuan } from './pengadaan.ts';

export interface PilihanLot {
  lot_id: string;
  jumlah: string;
  zona_id: string | null;
  kedaluwarsa: string | null;
}

/** FEFO lewat titik sambung R5 setelah saldo lot dikunci berurutan; kurang → STOK_KURANG (bila `wajibPenuh`). */
export async function ambilFefo(tx: Db, k: Konteks, bahanId: string, jumlah: string, mode: ModePilih, wajibPenuh = true): Promise<PilihanLot[]> {
  const lot = await lotBersaldo(tx, k, bahanId);
  const { pilihan, kurang } = pilihLot(lot, jumlah, hariIni(k), mode);
  if (wajibPenuh && positif(kurang)) {
    galat('STOK_KURANG', `${bahanId}: kurang ${kurang}`, { bahan_id: bahanId, tersedia: tambah(jumlah, `-${kurang}`), lot: lot.map((l) => ({ lot_id: l.lot_id, saldo: l.saldo, kedaluwarsa: l.kedaluwarsa })) });
  }
  return pilihan.map((p) => {
    const l = lot.find((x) => x.lot_id === p.lot_id)!;
    return { ...p, zona_id: l.zona_id, kedaluwarsa: l.kedaluwarsa };
  });
}

async function nilaiPada(tx: Db, k: Konteks, bahanId: string, jumlah: string): Promise<{ versi: number | null; nilai: bigint | null }> {
  const h = await hargaPada(tx, bahanId, k.jam());
  return h ? { versi: h.versi, nilai: nilaiMutasi(jumlah, h.harga_rp) } : { versi: null, nilai: null };
}

const abs = (x: bigint) => (x < 0n ? -x : x);

async function nilaiDokumen(tx: Db, uuid: string): Promise<bigint> {
  const r = await barisPertama<{ n: string }>(tx, 'SELECT coalesce(sum(abs(nilai_rp)), 0)::text AS n FROM gb.buku_mutasi WHERE dokumen_uuid = $1', [uuid]);
  return BigInt(r!.n);
}

// ======================= keluar_manual =======================
export function simpanKeluarManual(k: Konteks, m: { uuid: string; oleh: string; outlet_id: string; keterangan?: string | null; item: Array<{ bahan_id: string; jumlah: string }> }) {
  return jalankan(k, { aksi: 'keluar_manual.simpan', oleh: m.oleh, idempoten: { uuid: m.uuid, isi: m } }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'keluar_manual.simpan');
    if (k.bendera?.keluarManual === false) galat('IZIN', 'bendera keluar_manual mati (setelah 6a)');
    const o = await barisPertama<{ aktif: boolean }>(tx, 'SELECT aktif FROM gb.outlet WHERE outlet_id = $1 ORDER BY versi DESC LIMIT 1', [m.outlet_id]);
    if (!o?.aktif) galat('INDUK_NONAKTIF', `outlet ${m.outlet_id}`);
    const butir: Record<string, unknown>[] = [];
    const mutasi: MutasiBaru[] = [];
    for (const it of m.item) {
      if (!positif(it.jumlah)) galat('BENTUK_RUSAK', 'jumlah harus > 0');
      await bahanAktif(tx, it.bahan_id);
      for (const p of await ambilFefo(tx, k, it.bahan_id, it.jumlah, 'kirim')) {
        const baris = butir.length + 1;
        const n = await nilaiPada(tx, k, it.bahan_id, p.jumlah);
        butir.push({ baris, bahan_id: it.bahan_id, lot_id: p.lot_id, jumlah_dasar: p.jumlah, harga_standar_versi: n.versi, nilai_rp: n.nilai });
        mutasi.push({ baris_dokumen: baris, jenis_mutasi: 'kirim_keluar', lokasi_id: LOKASI_GUDANG, zona_id: p.zona_id, bahan_id: it.bahan_id, lot_id: p.lot_id, jumlah: neg(p.jumlah), harga_standar_versi: n.versi, nilai_rp: n.nilai === null ? null : -n.nilai });
      }
    }
    const h = await simpanDokumen(tx, k, {
      uuid: m.uuid, jenis: 'keluar_manual', tanggal_bisnis: hariIni(k), dibuat_oleh: m.oleh,
      kepala: { outlet_id: m.outlet_id, keterangan: m.keterangan ?? null }, butir: [{ tabel: 'keluar_manual_item', baris: butir }], mutasi,
      status: [{ status: 'Disimpan', oleh: m.oleh }],
    });
    return { uuid: h.uuid, nomor: h.nomor, lot: butir.map((b) => ({ lot_id: b.lot_id as string, jumlah: b.jumlah_dasar as string })) };
  });
}

/** Pembalik generik dokumen 5b (`<jenis>.balik`: KG ≠ pembuat, OW). */
export function balikStok(k: Konteks, jenis: 'keluar_manual' | 'waste' | 'penyesuaian' | 'breakdown' | 'saldo_awal', m: { uuid: string; oleh: string; alasan?: string }) {
  const aksi = `${jenis}.balik` as Aksi;
  return jalankan(k, { aksi, oleh: m.oleh, objek: m.uuid, antreanBilaKurang: true }, async (tx) => {
    const d = await dokumen(tx, m.uuid, jenis);
    await wajibIzin(tx, m.oleh, aksi, { pembuat: d.dibuat_oleh, lokasi_id: await lokasiDokumen(tx, m.uuid) });
    const h = await balikDokumen(tx, k, { asal: m.uuid, oleh: m.oleh, alasan: m.alasan ?? null });
    return { uuid: h.uuid, nomor: h.nomor };
  });
}

// ======================= waste =======================
export interface MasukanWaste {
  uuid: string;
  oleh: string;
  alasan: string;
  berkas_foto?: string | null;
  tanggal_bisnis?: string;
  override?: Override | null;
  item: Array<{ bahan_id: string; jumlah: string; lot_id?: string | null }>;
}

/** 3.10: stok turun saat dicatat; level R9 di atas pembuat → Menunggu persetujuan. */
export function catatWaste(k: Konteks, m: MasukanWaste) {
  return jalankan(k, { aksi: 'waste.catat', oleh: m.oleh, idempoten: { uuid: m.uuid, isi: m } }, async (tx) => {
    const p = await wajibIzin(tx, m.oleh, 'waste.catat');
    if (!m.berkas_foto) galat('BENTUK_RUSAK', 'foto wajib untuk waste');
    if (!m.alasan?.trim()) galat('ALASAN_WAJIB');
    const tanggal = m.tanggal_bisnis ?? hariIni(k);
    const tgl = await periksaTanggalWeb(tx, k, { jenis: 'waste', tanggal, pembuat: p, override: m.override ?? null });
    const butir: Record<string, unknown>[] = [];
    const mutasi: MutasiBaru[] = [];
    let nilai = 0n;
    for (const it of m.item) {
      if (!positif(it.jumlah)) galat('BENTUK_RUSAK', 'jumlah harus > 0');
      let pilihan: PilihanLot[];
      if (it.lot_id) {
        const l = await barisPertama<{ bahan_id: string; kedaluwarsa: string | null }>(tx, 'SELECT bahan_id, kedaluwarsa::text FROM gb.lot WHERE lot_id = $1', [it.lot_id]);
        if (!l || l.bahan_id !== it.bahan_id) galat('BENTUK_RUSAK', 'lot bukan milik bahan');
        await kunciSaldo(tx, k, [{ lokasi_id: LOKASI_GUDANG, lot_id: it.lot_id }]);
        pilihan = [{ lot_id: it.lot_id, jumlah: d3(it.jumlah), zona_id: null, kedaluwarsa: l.kedaluwarsa }];
      } else {
        pilihan = await ambilFefo(tx, k, it.bahan_id, it.jumlah, 'waste');
      }
      for (const pl of pilihan) {
        const baris = butir.length + 1;
        const n = await nilaiPada(tx, k, it.bahan_id, pl.jumlah);
        nilai += n.nilai ?? 0n;
        butir.push({ baris, lot_id: pl.lot_id, bahan_id: it.bahan_id, jumlah_dasar: pl.jumlah });
        mutasi.push({ baris_dokumen: baris, jenis_mutasi: 'waste', lokasi_id: LOKASI_GUDANG, zona_id: pl.zona_id, bahan_id: it.bahan_id, lot_id: pl.lot_id, jumlah: neg(pl.jumlah), harga_standar_versi: n.versi, nilai_rp: n.nilai === null ? null : -n.nilai });
      }
    }
    const level = perluPersetujuan('waste', nilai, await batasPersetujuan(tx, 'waste'));
    const status = [{ status: 'Dicatat', oleh: m.oleh }];
    const menunggu = level !== 'tidak' && !memenuhiLevel(p, level);
    if (menunggu) status.push({ status: 'Menunggu persetujuan', oleh: PENGGUNA_SYS });
    const h = await simpanDokumen(tx, k, {
      uuid: m.uuid, jenis: 'waste', tanggal_bisnis: tanggal, dibuat_oleh: m.oleh, override: tgl.override, tanda: tgl.tanda,
      kepala: { alasan: m.alasan, berkas_foto: m.berkas_foto }, butir: [{ tabel: 'waste_item', baris: butir }], mutasi, status,
    });
    return { uuid: h.uuid, nomor: h.nomor, status: status.at(-1)!.status, level, nilai_rp: nilai.toString() };
  });
}

async function levelPersetujuan(tx: Db, kode: string, uuid: string, matriks: 'KG' | 'OW'): Promise<'KG' | 'OW'> {
  const r9: LevelSetuju = perluPersetujuan(kode, await nilaiDokumen(tx, uuid), await batasPersetujuan(tx, kode));
  return levelDiperlukan(matriks, r9);
}

/**
 * Persetujuan/penolakan dokumen Menunggu persetujuan (waste, penyesuaian):
 * penyetuju ≠ pembuat, level = max(matriks, R9). Ditolak → pembalik otomatis SYS
 * dalam tx yang sama; pembalik minus → status Ditolak tetap, pembalik di antrean KG.
 */
export function putuskanPersetujuan(k: Konteks, jenis: 'waste' | 'penyesuaian', keputusan: 'setujui' | 'tolak', m: { uuid: string; oleh: string; alasan?: string | null }) {
  const aksi = `${jenis}.${keputusan}` as Aksi;
  return jalankan(k, { aksi, oleh: m.oleh, objek: m.uuid }, async (tx) => {
    const d = await dokumen(tx, m.uuid, jenis);
    const p = await wajibIzin(tx, m.oleh, aksi, { pembuat: d.dibuat_oleh });
    if (keputusan === 'tolak' && !m.alasan?.trim()) galat('ALASAN_WAJIB');
    if ((await statusTerakhir(tx, m.uuid)) !== 'Menunggu persetujuan' || d.dibalik) galat('STATUS_TIDAK_SAH');
    const level = await levelPersetujuan(tx, jenis, m.uuid, jenis === 'waste' ? 'KG' : 'OW');
    if (!memenuhiLevel(p, level)) galat('IZIN', `butuh level ${level}`);
    if (keputusan === 'setujui') {
      await tulisStatus(tx, k, m.uuid, 'Disetujui', m.oleh, m.alasan ?? null);
      return { uuid: m.uuid, status: 'Disetujui', pembalik: null as string | null, tertunda: false };
    }
    const balik = await denganSavepoint(tx, 'balik_tolak', () => balikDokumen(tx, k, { asal: m.uuid, oleh: PENGGUNA_SYS, statusAsal: null }));
    if (!balik.ok) {
      if (!(balik.galat instanceof GalatLayanan && balik.galat.kode === 'STOK_KURANG')) throw balik.galat;
      await antreanKg(tx, k, m.uuid, 'pembalik_tertunda', { detail: balik.galat.detail ?? {} });
    }
    await tulisStatus(tx, k, m.uuid, 'Ditolak', m.oleh, m.alasan ?? null);
    return { uuid: m.uuid, status: 'Ditolak', pembalik: balik.ok ? balik.nilai.uuid : null, tertunda: !balik.ok };
  });
}

// ======================= penyesuaian =======================
export function catatPenyesuaian(k: Konteks, m: { uuid: string; oleh: string; alasan: string; rujukan_uuid?: string | null; lokasi_id?: string; item: Array<{ lot_id: string; jumlah: string }> }) {
  return jalankan(k, { aksi: 'penyesuaian.catat', oleh: m.oleh, idempoten: { uuid: m.uuid, isi: m } }, async (tx) => {
    const p = await wajibIzin(tx, m.oleh, 'penyesuaian.catat');
    if (!m.alasan?.trim()) galat('ALASAN_WAJIB');
    if ((m.lokasi_id ?? LOKASI_GUDANG) !== LOKASI_GUDANG) galat('BENTUK_RUSAK', 'penyesuaian hanya GB-01 (DP lewat verifikasi_selisih)');
    const butir: Record<string, unknown>[] = [];
    const mutasi: MutasiBaru[] = [];
    let nilai = 0n;
    for (const [i, it] of m.item.entries()) {
      if (bandingkan(it.jumlah, '0') === 0) galat('BENTUK_RUSAK', 'jumlah ≠ 0');
      const l = await barisPertama<{ bahan_id: string }>(tx, 'SELECT bahan_id FROM gb.lot WHERE lot_id = $1', [it.lot_id]);
      if (!l) galat('TIDAK_ADA', `lot ${it.lot_id}`);
      const n = await nilaiPada(tx, k, l.bahan_id, it.jumlah);
      nilai += abs(n.nilai ?? 0n);
      butir.push({ baris: i + 1, lokasi_id: LOKASI_GUDANG, lot_id: it.lot_id, bahan_id: l.bahan_id, jumlah: d3(it.jumlah) });
      mutasi.push({ baris_dokumen: i + 1, jenis_mutasi: 'penyesuaian', lokasi_id: LOKASI_GUDANG, bahan_id: l.bahan_id, lot_id: it.lot_id, jumlah: d3(it.jumlah), harga_standar_versi: n.versi, nilai_rp: n.nilai });
    }
    const r9 = perluPersetujuan('penyesuaian', nilai, await batasPersetujuan(tx, 'penyesuaian'));
    const ow = p.peran.includes('OW');
    const status = [{ status: 'Dicatat', oleh: m.oleh }];
    const tanda: string[] = [];
    if (r9 !== 'tidak') {
      if (ow) {
        tanda.push('setuju_otomatis');
        status.push({ status: 'Disetujui', oleh: PENGGUNA_SYS });
      } else status.push({ status: 'Menunggu persetujuan', oleh: PENGGUNA_SYS });
    }
    const h = await simpanDokumen(tx, k, {
      uuid: m.uuid, jenis: 'penyesuaian', tanggal_bisnis: hariIni(k), dibuat_oleh: m.oleh, tanda,
      kepala: { alasan: m.alasan, rujukan_uuid: m.rujukan_uuid ?? null }, butir: [{ tabel: 'penyesuaian_item', baris: butir }], mutasi, status,
    });
    return { uuid: h.uuid, nomor: h.nomor, status: status.at(-1)!.status, tanda };
  });
}

// ======================= saldo_awal =======================
interface ButirSaldoAwal {
  bahan_id: string;
  kode_lot: string;
  kedaluwarsa?: string | null;
  jumlah: string;
  zona_id: string;
}

export function ajukanSaldoAwal(k: Konteks, m: { draf_id: string; oleh: string; lokasi_id?: string; item: ButirSaldoAwal[] }) {
  return jalankan(k, { aksi: 'saldo_awal.buat', oleh: m.oleh, objek: m.draf_id }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'saldo_awal.buat', { lokasi_id: m.lokasi_id ?? LOKASI_GUDANG });
    await wajibLokasiGudang(tx, m.lokasi_id ?? LOKASI_GUDANG);
    await tx.query("INSERT INTO gb.draf (draf_id, jenis, isi, pemilik, status, diubah_pada) VALUES ($1, 'saldo_awal', $2, $3, 'Diajukan', $4)", [
      m.draf_id, JSON.stringify({ lokasi_id: m.lokasi_id ?? LOKASI_GUDANG, item: m.item }), m.oleh, k.jam()]);
    return { draf_id: m.draf_id, status: 'Diajukan' };
  });
}

async function draf<T>(tx: Db, id: string, jenis: string): Promise<{ isi: T; pemilik: string; status: string }> {
  const r = await barisPertama<{ isi: T; pemilik: string; status: string }>(tx, 'SELECT isi, pemilik, status FROM gb.draf WHERE draf_id = $1 AND jenis = $2', [id, jenis]);
  if (!r) galat('TIDAK_ADA', `draf ${jenis} ${id}`);
  return r;
}

async function ubahDraf(tx: Db, k: Konteks, id: string, status: string, isi?: unknown): Promise<void> {
  await tx.query('UPDATE gb.draf SET status = $2, isi = coalesce($3::jsonb, isi), diubah_pada = $4 WHERE draf_id = $1', [id, status, isi === undefined ? null : JSON.stringify(isi), k.jam()]);
}

/** 3.11: dokumen dibuat saat Disetujui (OW ≠ pembuat); (lokasi, bahan) belum bermutasi. */
export function setujuiSaldoAwal(k: Konteks, m: { draf_id: string; oleh: string }) {
  return jalankan(k, { aksi: 'saldo_awal.setujui', oleh: m.oleh, objek: m.draf_id }, async (tx) => {
    const df = await draf<{ lokasi_id: string; item: ButirSaldoAwal[] }>(tx, m.draf_id, 'saldo_awal');
    await wajibIzin(tx, m.oleh, 'saldo_awal.setujui', { pembuat: df.pemilik, lokasi_id: df.isi.lokasi_id });
    if (df.status !== 'Diajukan') galat('STATUS_TIDAK_SAH');
    const lokasi = df.isi.lokasi_id;
    const lot: Record<string, unknown>[] = [];
    const butir: Record<string, unknown>[] = [];
    const mutasi: MutasiBaru[] = [];
    for (const [i, it] of df.isi.item.entries()) {
      const b = await bahanAktif(tx, it.bahan_id);
      if (b.berkedaluwarsa && !it.kedaluwarsa) galat('BENTUK_RUSAK', `kedaluwarsa wajib ${b.bahan_id}`);
      if (await barisPertama(tx, 'SELECT 1 FROM gb.buku_mutasi WHERE lokasi_id = $1 AND bahan_id = $2 LIMIT 1', [lokasi, b.bahan_id])) {
        galat('STATUS_TIDAK_SAH', `(${lokasi}, ${b.bahan_id}) sudah bermutasi`);
      }
      const lotId = uuidTurunan(m.draf_id, 'lot', String(i + 1));
      const n = await nilaiPada(tx, k, b.bahan_id, it.jumlah);
      lot.push({ lot_id: lotId, kode_lot: it.kode_lot, bahan_id: b.bahan_id, kedaluwarsa: it.kedaluwarsa ?? null, masuk_pada: k.jam() });
      butir.push({ baris: i + 1, bahan_id: b.bahan_id, kode_lot: it.kode_lot, kedaluwarsa: it.kedaluwarsa ?? null, jumlah_dasar: d3(it.jumlah), zona_id: it.zona_id, lot_id: lotId });
      mutasi.push({ baris_dokumen: i + 1, jenis_mutasi: 'saldo_awal', lokasi_id: lokasi, zona_id: it.zona_id, bahan_id: b.bahan_id, lot_id: lotId, jumlah: d3(it.jumlah), harga_standar_versi: n.versi, nilai_rp: n.nilai });
    }
    const h = await simpanDokumen(tx, k, {
      uuid: m.draf_id, jenis: 'saldo_awal', tanggal_bisnis: hariIni(k), dibuat_oleh: df.pemilik, disetujui_oleh: m.oleh,
      kepala: { lokasi_id: lokasi }, lot, butir: [{ tabel: 'saldo_awal_item', baris: butir }], mutasi,
      status: [{ status: 'Diajukan', oleh: df.pemilik }, { status: 'Disetujui', oleh: m.oleh }],
    });
    await ubahDraf(tx, k, m.draf_id, 'Disetujui');
    return { uuid: h.uuid, nomor: h.nomor };
  });
}

// ======================= opname =======================
interface IsiOpname {
  lokasi_id: string;
  tanggal_opname: string;
  alasan: string | null;
  penghitung?: string;
  item?: Array<{ lot_id: string | null; bahan_id: string; fisik: string; sistem_saat_hitung: string; kedaluwarsa?: string | null; jumlah_asal?: string | null; satuan_hitung?: string | null }>;
}

export function bukaOpname(k: Konteks, m: { draf_id: string; oleh: string; lokasi_id?: string; alasan?: string | null }) {
  return jalankan(k, { aksi: 'opname.buka', oleh: m.oleh, objek: m.draf_id }, async (tx) => {
    const p = await wajibIzin(tx, m.oleh, 'opname.buka', { lokasi_id: m.lokasi_id ?? LOKASI_GUDANG });
    await wajibLokasiGudang(tx, m.lokasi_id ?? LOKASI_GUDANG);
    if (!p.peran.includes('KG') && !m.alasan?.trim()) galat('ALASAN_WAJIB', 'OW membuka opname bila KG absen, dengan alasan');
    const hari = hariIni(k);
    const periode = await periodeUntuk(tx, hari);
    const tgl = (await barisPertama<{ t: string }>(tx, 'SELECT tanggal_opname::text AS t FROM gb.periode_stok WHERE periode = $1', [periode]))!.t;
    if (tgl !== hari && !m.alasan?.trim()) galat('TANGGAL_TIDAK_SAH', `hari ini bukan tanggal opname (${tgl}); opname ulang wajib beralasan`);
    const isi: IsiOpname = { lokasi_id: m.lokasi_id ?? LOKASI_GUDANG, tanggal_opname: hari, alasan: m.alasan ?? null };
    await tx.query("INSERT INTO gb.draf (draf_id, jenis, isi, pemilik, status, diubah_pada) VALUES ($1, 'opname', $2, $3, 'Dibuka', $4)", [m.draf_id, JSON.stringify(isi), m.oleh, k.jam()]);
    return { draf_id: m.draf_id, status: 'Dibuka' };
  });
}

/** Dibuka → Dihitung: semua lot bersaldo di lokasi wajib terisi; `sistem_saat_hitung` direkam. */
export function hitungOpname(k: Konteks, m: { draf_id: string; oleh: string; item: Array<{ lot_id?: string | null; bahan_id?: string; fisik: string; kedaluwarsa?: string | null }> }) {
  return jalankan(k, { aksi: 'opname.hitung', oleh: m.oleh, objek: m.draf_id }, async (tx) => {
    const df = await draf<IsiOpname>(tx, m.draf_id, 'opname');
    await wajibIzin(tx, m.oleh, 'opname.hitung', { lokasi_id: df.isi.lokasi_id });
    if (!['Dibuka', 'Dihitung'].includes(df.status)) galat('STATUS_TIDAK_SAH');
    const lokasi = df.isi.lokasi_id;
    const bersaldo = (await tx.query<{ lot_id: string; bahan_id: string; jumlah: string }>(
      'SELECT lot_id::text, bahan_id, jumlah::text FROM gb.saldo_lot WHERE lokasi_id = $1 AND jumlah > 0 ORDER BY lot_id', [lokasi])).rows;
    const diisi = new Set(m.item.map((i) => i.lot_id).filter(Boolean));
    const kosong = bersaldo.filter((b) => !diisi.has(b.lot_id)).map((b) => b.lot_id);
    if (kosong.length) galat('BENTUK_RUSAK', 'semua lot bersaldo wajib dihitung', { lot: kosong });
    const item: NonNullable<IsiOpname['item']> = [];
    for (const it of m.item) {
      if (bandingkan(it.fisik, '0') < 0) galat('BENTUK_RUSAK', 'fisik ≥ 0');
      if (it.lot_id) {
        const l = await barisPertama<{ bahan_id: string }>(tx, 'SELECT bahan_id FROM gb.lot WHERE lot_id = $1', [it.lot_id]);
        if (!l) galat('TIDAK_ADA', `lot ${it.lot_id}`);
        item.push({ lot_id: it.lot_id, bahan_id: l.bahan_id, fisik: d3(it.fisik), sistem_saat_hitung: await saldoLot(tx, lokasi, it.lot_id) });
      } else {
        if (!it.bahan_id) galat('BENTUK_RUSAK', 'lot baru butuh bahan_id');
        const b = await bahanAktif(tx, it.bahan_id);
        if (b.berkedaluwarsa && !it.kedaluwarsa) galat('BENTUK_RUSAK', 'kedaluwarsa wajib untuk lot baru');
        item.push({ lot_id: null, bahan_id: b.bahan_id, fisik: d3(it.fisik), sistem_saat_hitung: '0.000', kedaluwarsa: it.kedaluwarsa ?? null });
      }
    }
    await ubahDraf(tx, k, m.draf_id, 'Dihitung', { ...df.isi, penghitung: m.oleh, item });
    return { draf_id: m.draf_id, status: 'Dihitung' };
  });
}

/**
 * Dihitung → Disetujui (3.9): kunci saldo lot urut; saldo berubah sejak hitung →
 * tanda `selisih_berubah` (tanpa alasan → minta hitung ulang); `opname_adj` =
 * fisik − saldo saat persetujuan; `kunci_stok` baru.
 */
export function setujuiOpname(k: Konteks, m: { draf_id: string; oleh: string; alasan?: string | null }) {
  return jalankan(k, { aksi: 'opname.setujui', oleh: m.oleh, objek: m.draf_id }, async (tx) => {
    const df = await draf<IsiOpname>(tx, m.draf_id, 'opname');
    const p = await wajibIzin(tx, m.oleh, 'opname.setujui', { pembuat: df.pemilik, lokasi_id: df.isi.lokasi_id });
    if (df.status !== 'Dihitung' || !df.isi.item) galat('STATUS_TIDAK_SAH');
    const lokasi = df.isi.lokasi_id;
    await kunciSaldo(tx, k, df.isi.item.filter((i) => i.lot_id).map((i) => ({ lokasi_id: lokasi, lot_id: i.lot_id! })));
    const lot: Record<string, unknown>[] = [];
    const butir: Record<string, unknown>[] = [];
    const mutasi: MutasiBaru[] = [];
    const berubah: string[] = [];
    let nilai = 0n;
    for (const [i, it] of df.isi.item.entries()) {
      const baris = i + 1;
      const lotId = it.lot_id ?? uuidTurunan(m.draf_id, 'lot', String(baris));
      const saldo = it.lot_id ? await saldoLot(tx, lokasi, it.lot_id) : '0.000';
      if (bandingkan(saldo, it.sistem_saat_hitung) !== 0) berubah.push(lotId);
      if (!it.lot_id) lot.push({ lot_id: lotId, kode_lot: `O-${m.draf_id.slice(0, 8)}-${baris}`, bahan_id: it.bahan_id, kedaluwarsa: it.kedaluwarsa ?? null, masuk_pada: k.jam() });
      butir.push({ baris, lot_id: lotId, bahan_id: it.bahan_id, sistem_saat_hitung: it.sistem_saat_hitung, saldo_saat_setuju: saldo, fisik: it.fisik });
      const adj = tambah(it.fisik, `-${saldo}`.replace('--', ''));
      if (bandingkan(adj, '0') !== 0) {
        const n = await nilaiPada(tx, k, it.bahan_id, adj);
        nilai += abs(n.nilai ?? 0n);
        mutasi.push({ baris_dokumen: baris, jenis_mutasi: 'opname_adj', lokasi_id: lokasi, bahan_id: it.bahan_id, lot_id: lotId, jumlah: adj, harga_standar_versi: n.versi, nilai_rp: n.nilai });
      }
    }
    if (berubah.length && !m.alasan?.trim()) galat('STATUS_TIDAK_SAH', 'saldo berubah sejak hitung: hitung ulang lot itu atau beri alasan', { lot: berubah });
    const level = levelDiperlukan('KG', perluPersetujuan('opname', nilai, await batasPersetujuan(tx, 'opname')));
    if (!memenuhiLevel(p, level)) galat('IZIN', `opname butuh level ${level}`);
    const h = await simpanDokumen(tx, k, {
      uuid: m.draf_id, jenis: 'opname', tanggal_bisnis: df.isi.tanggal_opname, dibuat_oleh: df.pemilik, disetujui_oleh: m.oleh,
      tanda: berubah.length ? ['selisih_berubah'] : [], kepala: { lokasi_id: lokasi, tanggal_opname: df.isi.tanggal_opname, draf_id: m.draf_id },
      lot, butir: [{ tabel: 'opname_item', baris: butir }], mutasi, tanpaPeriksaSaldo: false,
      status: [{ status: 'Disetujui', oleh: m.oleh, alasan: m.alasan ?? null }],
    });
    await tx.query('INSERT INTO gb.kunci_stok (lokasi_id, tanggal_kunci, opname_uuid, dibuat_pada) VALUES ($1, $2, $3, $4)', [lokasi, df.isi.tanggal_opname, h.uuid, k.jam()]);
    await ubahDraf(tx, k, m.draf_id, 'Disetujui');
    return { uuid: h.uuid, nomor: h.nomor, selisih_berubah: berubah, tanggal_kunci: df.isi.tanggal_opname };
  });
}

export function tolakOpname(k: Konteks, m: { draf_id: string; oleh: string; alasan: string }) {
  return jalankan(k, { aksi: 'opname.tolak', oleh: m.oleh, objek: m.draf_id }, async (tx) => {
    const df = await draf<IsiOpname>(tx, m.draf_id, 'opname');
    await wajibIzin(tx, m.oleh, 'opname.tolak', { pembuat: df.pemilik, lokasi_id: df.isi.lokasi_id });
    if (!m.alasan?.trim()) galat('ALASAN_WAJIB');
    if (df.status !== 'Dihitung') galat('STATUS_TIDAK_SAH');
    await ubahDraf(tx, k, m.draf_id, 'Ditolak', { ...df.isi, alasan_tolak: m.alasan });
    return { draf_id: m.draf_id, status: 'Ditolak' };
  });
}

// ======================= breakdown =======================
export function simpanBreakdown(k: Konteks, m: { uuid: string; oleh: string; bahan_asal_id: string; jumlah_asal: string; hasil: Array<{ bahan_hasil_id: string; jumlah_aktual: string }> }) {
  return jalankan(k, { aksi: 'breakdown.simpan', oleh: m.oleh, idempoten: { uuid: m.uuid, isi: m } }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'breakdown.simpan');
    const asal = await bahanAktif(tx, m.bahan_asal_id);
    if (asal.golongan !== 'baku') galat('BENTUK_RUSAK', 'asal breakdown harus golongan baku');
    if (!positif(m.jumlah_asal) || !m.hasil.length) galat('BENTUK_RUSAK');
    let totalHasil = '0.000';
    const hasil = [];
    for (const h of m.hasil) {
      const b = await bahanAktif(tx, h.bahan_hasil_id);
      if (b.golongan !== 'hasil_breakdown') galat('BENTUK_RUSAK', `${b.bahan_id} bukan hasil_breakdown`);
      if (b.dimensi !== asal.dimensi) galat('BENTUK_RUSAK', 'dimensi hasil ≠ dimensi asal');
      if (!positif(h.jumlah_aktual)) galat('BENTUK_RUSAK');
      totalHasil = tambah(totalHasil, h.jumlah_aktual);
      hasil.push({ ...h, bahan: b });
    }
    if (bandingkan(totalHasil, d3(m.jumlah_asal)) > 0) galat('BENTUK_RUSAK', 'Σ hasil melebihi asal');
    const susut = susutWajar(d3(m.jumlah_asal), totalHasil);
    const pilihan = await ambilFefo(tx, k, asal.bahan_id, m.jumlah_asal, 'kirim');
    const mutasi: MutasiBaru[] = [];
    const butirAsal: Record<string, unknown>[] = [];
    let nilaiAsal = 0n;
    let adaNilai = true;
    for (const [i, p] of pilihan.entries()) {
      const n = await nilaiPada(tx, k, asal.bahan_id, p.jumlah);
      if (n.nilai === null) adaNilai = false;
      nilaiAsal += n.nilai ?? 0n;
      butirAsal.push({ baris: i + 1, lot_id: p.lot_id, bahan_id: asal.bahan_id, jumlah: p.jumlah });
      mutasi.push({ baris_dokumen: i + 1, jenis_mutasi: 'breakdown_keluar', lokasi_id: LOKASI_GUDANG, zona_id: p.zona_id, bahan_id: asal.bahan_id, lot_id: p.lot_id, jumlah: neg(p.jumlah), harga_standar_versi: n.versi, nilai_rp: n.nilai === null ? null : -n.nilai });
    }
    // versi terkini per (asal, hasil) DULU, baru saring aktif: penonaktifan = versi baru aktif=false (2.1)
    const porsi = await tx.query<{ bahan_hasil_id: string; porsi: string; versi: number }>(
      `SELECT bahan_hasil_id, porsi, versi FROM (
         SELECT DISTINCT ON (bahan_hasil_id) bahan_hasil_id, porsi::text, versi, aktif FROM gb.porsi_breakdown
         WHERE bahan_asal_id = $1 ORDER BY bahan_hasil_id, versi DESC) t
       WHERE aktif ORDER BY versi DESC, bahan_hasil_id`, [asal.bahan_id]);
    const peta = new Map(porsi.rows.map((r) => [r.bahan_hasil_id, r]));
    const nilaiHasil = bagiBiayaBreakdown(nilaiAsal, hasil.map((h) => ({ bahan_hasil_id: h.bahan_hasil_id, porsi: peta.get(h.bahan_hasil_id)?.porsi ?? null })));
    const kedaluwarsa = kedaluwarsaHasil(pilihan.map((p) => p.kedaluwarsa), hariIni(k));
    const lot: Record<string, unknown>[] = [];
    const butirHasil: Record<string, unknown>[] = [];
    for (const [i, h] of hasil.entries()) {
      const baris = i + 1;
      const lotId = uuidTurunan(m.uuid, 'lot', String(baris));
      const kd = h.bahan.berkedaluwarsa ? kedaluwarsa : null;
      lot.push({ lot_id: lotId, kode_lot: `B-${m.uuid.slice(0, 8)}-${baris}`, bahan_id: h.bahan_hasil_id, kedaluwarsa: kd, masuk_pada: k.jam(), lot_asal_id: pilihan[0]?.lot_id ?? null });
      const nilai = adaNilai ? nilaiHasil[i]! : null;
      butirHasil.push({ baris, bahan_hasil_id: h.bahan_hasil_id, dimensi: asal.dimensi, jumlah_aktual: d3(h.jumlah_aktual), lot_id: lotId, kedaluwarsa: kd, nilai_rp: nilai });
      mutasi.push({ baris_dokumen: butirAsal.length + baris, jenis_mutasi: 'breakdown_masuk', lokasi_id: LOKASI_GUDANG, zona_id: h.bahan.zona_default, bahan_id: h.bahan_hasil_id, lot_id: lotId, jumlah: d3(h.jumlah_aktual), nilai_rp: nilai });
    }
    const h = await simpanDokumen(tx, k, {
      uuid: m.uuid, jenis: 'breakdown', tanggal_bisnis: hariIni(k), dibuat_oleh: m.oleh,
      kepala: { bahan_asal_id: asal.bahan_id, jumlah_asal: d3(m.jumlah_asal), dimensi: asal.dimensi, susut: susut.susut, porsi_versi: porsi.rows[0]?.versi ?? null },
      lot, butir: [{ tabel: 'breakdown_asal', baris: butirAsal }, { tabel: 'breakdown_hasil', baris: butirHasil }], mutasi,
      status: [{ status: 'Selesai', oleh: m.oleh }],
    });
    return { uuid: h.uuid, nomor: h.nomor, susut: susut.susut, susut_persen: susut.persen, lot_hasil: lot.map((l) => l.lot_id as string) };
  });
}
