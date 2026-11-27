/** Alur POS↔GB sisi GB (GB-RINCI 3.3-3.7, 3.12; tugas 18-21, 23) sebagai fungsi layanan. */
import { bandingkan, tambah } from '@sti/inti';
import type { Db } from '../db/db.ts';
import { batasWaktuTerima } from '../rumus/index.ts';
import {
  LOKASI_DP, LOKASI_GUDANG, SQL_AKTIF, balikDokumen, bahanAktif, bahanVersi, barisPertama, d3, dokumen, hargaPada, hariIni, jalankan,
  kunciInduk, kunciSaldo, neg, positif, saldoTersedia, simpanDokumen, statusTerakhir, tulisStatus, tulisStatusBila, uuidTurunan, wajibIzin,
  type Konteks, type MutasiBaru,
} from './dasar.ts';
import { galat } from './galat.ts';
import { ambilFefo } from './gudang.ts';
import { nilaiMutasi } from '../rumus/index.ts';

const kurangi = (a: string, b: string) => tambah(a, b.startsWith('-') ? b.slice(1) : `-${b}`);

/** Nomor dan epoch asli dokumen GB yang diketik ulang (pemulihan, GB-RINCI 6). */
export interface NomorAsli {
  nomor: number;
  epoch_pengirim: number;
}

// ======================= status turunan =======================
async function keputusanAktif(tx: Db, permintaan: string): Promise<string | null> {
  return (await barisPertama<{ uuid: string }>(tx,
    `SELECT d.uuid::text FROM gb.keputusan_permintaan kp JOIN gb.dokumen d ON d.uuid = kp.uuid
     WHERE kp.permintaan_uuid = $1 AND ${SQL_AKTIF('d')} ORDER BY d.nomor DESC LIMIT 1`, [permintaan]))?.uuid ?? null;
}

/** Σ kiriman aktif per bahan untuk satu permintaan (lintas rantai keputusan). */
async function dikirimPerBahan(tx: Db, permintaan: string): Promise<Map<string, string>> {
  const r = await tx.query<{ bahan_id: string; n: string }>(
    `SELECT ki.bahan_id, sum(ki.jumlah_dasar)::numeric(18,3)::text AS n
     FROM gb.kiriman_item ki JOIN gb.kiriman k ON k.uuid = ki.dokumen_uuid JOIN gb.dokumen d ON d.uuid = k.uuid
     WHERE k.permintaan_uuid = $1 AND ${SQL_AKTIF('d')} GROUP BY ki.bahan_id`, [permintaan]);
  return new Map(r.rows.map((x) => [x.bahan_id, x.n]));
}

export async function turunkanStatusPermintaan(tx: Db, k: Konteks, permintaan: string): Promise<string | null> {
  const s = await statusTerakhir(tx, permintaan);
  if (s === 'Dibatalkan pengirim') return s;
  const kp = await keputusanAktif(tx, permintaan);
  if (!kp) return s;
  const kirim = await tx.query<{ bahan_id: string; n: string }>(
    'SELECT bahan_id, sum(jumlah_kirim)::numeric(18,3)::text AS n FROM gb.keputusan_permintaan_item WHERE dokumen_uuid = $1 GROUP BY bahan_id', [kp]);
  const dikirim = await dikirimPerBahan(tx, permintaan);
  if (dikirim.size === 0) return tulisStatusBila(tx, k, permintaan, 'Diputuskan');
  const selesai = kirim.rows.every((r) => bandingkan(dikirim.get(r.bahan_id) ?? '0', r.n) >= 0);
  return tulisStatusBila(tx, k, permintaan, selesai ? 'Selesai' : 'Dalam kiriman');
}

/** 3.4: status kiriman diturunkan dari terima aktif, verifikasi aktif, batas terima. */
export async function turunkanStatusKiriman(tx: Db, k: Konteks, kiriman: string): Promise<string> {
  const d = await dokumen(tx, kiriman, 'kiriman');
  if (d.dibalik) return tulisStatusBila(tx, k, kiriman, 'Dibalik');
  if (await barisPertama(tx, `SELECT 1 FROM gb.verifikasi_selisih v JOIN gb.dokumen d ON d.uuid = v.uuid WHERE v.kiriman_uuid = $1 AND ${SQL_AKTIF('d')}`, [kiriman])) {
    return tulisStatusBila(tx, k, kiriman, 'Terverifikasi');
  }
  const dikirim = (await tx.query<{ bahan_id: string; n: string }>(
    'SELECT bahan_id, sum(jumlah_dasar)::numeric(18,3)::text AS n FROM gb.kiriman_item WHERE dokumen_uuid = $1 GROUP BY bahan_id', [kiriman])).rows;
  const diterima = (await tx.query<{ bahan_id: string; n: string }>(
    `SELECT ti.bahan_id, coalesce(sum(ti.jumlah_diterima), 0)::numeric(18,3)::text AS n
     FROM gb.terima_kiriman_item ti JOIN gb.terima_kiriman t ON t.uuid = ti.dokumen_uuid JOIN gb.dokumen d ON d.uuid = t.uuid
     WHERE t.kiriman_uuid = $1 AND ${SQL_AKTIF('d')} AND ti.bahan_id IS NOT NULL GROUP BY ti.bahan_id`, [kiriman])).rows;
  const adaTerima = await barisPertama(tx, `SELECT 1 FROM gb.terima_kiriman t JOIN gb.dokumen d ON d.uuid = t.uuid WHERE t.kiriman_uuid = $1 AND ${SQL_AKTIF('d')}`, [kiriman]);
  if (!adaTerima) {
    const batas = (await barisPertama<{ b: Date }>(tx, 'SELECT batas_terima_pada AS b FROM gb.kiriman WHERE uuid = $1', [kiriman]))!.b;
    return tulisStatusBila(tx, k, kiriman, k.jam() > new Date(batas) ? 'Terlambat' : 'Dikirim');
  }
  const peta = new Map(diterima.map((r) => [r.bahan_id, r.n]));
  const sama = dikirim.every((r) => bandingkan(peta.get(r.bahan_id) ?? '0', r.n) === 0) && diterima.every((r) => dikirim.some((x) => x.bahan_id === r.bahan_id));
  return tulisStatusBila(tx, k, kiriman, sama ? 'Diterima' : 'Ada selisih');
}

/** Pekerja SYS: kiriman lewat batas tanpa terima → Terlambat (tugas 28). */
export async function tandaiTerlambat(k: Konteks): Promise<string[]> {
  return k.db.transaksi(async (tx) => {
    const r = await tx.query<{ uuid: string }>(
      `SELECT d.uuid::text FROM gb.kiriman ki JOIN gb.dokumen d ON d.uuid = ki.uuid
       WHERE ${SQL_AKTIF('d')} AND ki.batas_terima_pada < $1 ORDER BY d.nomor`, [k.jam()]);
    const hasil: string[] = [];
    for (const { uuid } of r.rows) if ((await turunkanStatusKiriman(tx, k, uuid)) === 'Terlambat') hasil.push(uuid);
    return hasil;
  });
}

// ======================= keputusan =======================
export interface MasukanKeputusan {
  uuid: string;
  oleh: string;
  permintaan_uuid: string;
  item: Array<{ permintaan_baris: number; jumlah_kirim: string; alasan?: string | null }>;
}

async function bangunKeputusan(tx: Db, k: Konteks, m: MasukanKeputusan, dikirim: Map<string, string>) {
  const pi = (await tx.query<{ baris: number; bahan_id: string | null; jumlah_dasar: string | null }>(
    'SELECT baris, bahan_id, jumlah_dasar::text FROM gb.permintaan_item WHERE dokumen_uuid = $1 ORDER BY baris', [m.permintaan_uuid])).rows;
  const butir: Array<Record<string, unknown>> = [];
  const perBahan = new Map<string, string>();
  for (const it of m.item) {
    const p = pi.find((x) => x.baris === it.permintaan_baris);
    if (!p) galat('BENTUK_RUSAK', `permintaan_baris ${it.permintaan_baris}`);
    if (!p.bahan_id) {
      if (positif(it.jumlah_kirim)) galat('BENTUK_RUSAK', 'bahan tak dikenal tidak bisa dikirim');
      continue;
    }
    const diminta = p.jumlah_dasar ?? '0.000';
    const kirim = d3(it.jumlah_kirim);
    if (bandingkan(kirim, '0') < 0) galat('BENTUK_RUSAK');
    if (bandingkan(kirim, diminta) < 0 && !it.alasan?.trim()) galat('ALASAN_WAJIB', `butir ${p.baris}: alasan wajib bila < diminta`);
    perBahan.set(p.bahan_id, tambah(perBahan.get(p.bahan_id) ?? '0', kirim));
    butir.push({
      baris: butir.length + 1, permintaan_baris: p.baris, bahan_id: p.bahan_id, diminta, jumlah_kirim: kirim,
      hasil: !positif(kirim) ? 'tolak' : bandingkan(kirim, diminta) >= 0 ? 'penuh' : 'sebagian', alasan: it.alasan ?? null,
    });
  }
  const hari = hariIni(k);
  for (const [bahan, total] of perBahan) {
    const sudah = dikirim.get(bahan) ?? '0.000';
    if (bandingkan(total, sudah) < 0) galat('STATUS_TIDAK_SAH', `${bahan}: jumlah_kirim baru < Σ kiriman (${sudah})`);
    const tersedia = await saldoTersedia(tx, bahan, hari);
    if (bandingkan(kurangi(total, sudah), tersedia) > 0) galat('STOK_KURANG', `${bahan}: melebihi saldo tersedia`, { bahan_id: bahan, tersedia });
  }
  return butir;
}

function isiKeputusan(permintaan: string, butir: Array<Record<string, unknown>>) {
  return {
    permintaan_uuid: permintaan,
    item: butir.map((b) => ({ permintaan_baris: b.permintaan_baris, bahan_id: b.bahan_id, diminta: b.diminta, jumlah_kirim: b.jumlah_kirim, hasil: b.hasil, alasan: b.alasan })),
  };
}

/** Diajukan → Diputuskan (3.3): kunci permintaan; tidak ada keputusan aktif; ≤ saldo tersedia; tanpa reservasi. */
export function putusPermintaan(k: Konteks, m: MasukanKeputusan) {
  return jalankan(k, { aksi: 'permintaan.putus', oleh: m.oleh, idempoten: { uuid: m.uuid, isi: m } }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'permintaan.putus');
    return putusPermintaanTx(tx, k, m);
  });
}

/** Isi `putusPermintaan` di dalam tx pemanggil; `asli` = ketik ulang dengan nomor/epoch asli (penghitung tidak dinaikkan). */
export async function putusPermintaanTx(tx: Db, k: Konteks, m: MasukanKeputusan, asli?: NomorAsli) {
  await kunciInduk(tx, k, [m.permintaan_uuid]);
  const p = await dokumen(tx, m.permintaan_uuid, 'permintaan');
  if (p.dibalik || p.membalik_uuid) galat('STATUS_TIDAK_SAH', 'permintaan dibatalkan pengirim');
  if (await keputusanAktif(tx, m.permintaan_uuid)) galat('STATUS_TIDAK_SAH', 'sudah ada keputusan aktif');
  const butir = await bangunKeputusan(tx, k, m, new Map());
  const h = await simpanDokumen(tx, k, {
    ...asli,
    uuid: m.uuid, jenis: 'keputusan_permintaan', tanggal_bisnis: hariIni(k), dibuat_oleh: m.oleh,
    kepala: { permintaan_uuid: m.permintaan_uuid }, butir: [{ tabel: 'keputusan_permintaan_item', baris: butir }],
    status: [{ status: 'Diputuskan', oleh: m.oleh }], terbit: isiKeputusan(m.permintaan_uuid, butir),
  });
  await tulisStatus(tx, k, m.permintaan_uuid, 'Diputuskan', m.oleh);
  return { uuid: h.uuid, nomor: h.nomor };
}

/** Diputuskan → Dikoreksi (3.3): pembalik keputusan + pengganti, keduanya terbit; jumlah_kirim baru ≥ Σ kiriman aktif. */
export function koreksiKeputusan(k: Konteks, m: MasukanKeputusan & { keputusan_uuid: string; alasan: string }) {
  return jalankan(k, { aksi: 'keputusan.koreksi', oleh: m.oleh, objek: m.keputusan_uuid }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'keputusan.koreksi');
    if (!m.alasan?.trim()) galat('ALASAN_WAJIB');
    await kunciInduk(tx, k, [m.permintaan_uuid, m.keputusan_uuid]);
    const kp = await dokumen(tx, m.keputusan_uuid, 'keputusan_permintaan');
    if (kp.dibalik) galat('SUDAH_DIBALIK');
    const butir = await bangunKeputusan(tx, k, m, await dikirimPerBahan(tx, m.permintaan_uuid));
    const balik = await balikDokumen(tx, k, { asal: m.keputusan_uuid, oleh: m.oleh, statusAsal: 'Dikoreksi', alasan: m.alasan });
    const h = await simpanDokumen(tx, k, {
      uuid: m.uuid, jenis: 'keputusan_permintaan', tanggal_bisnis: hariIni(k), dibuat_oleh: m.oleh,
      kepala: { permintaan_uuid: m.permintaan_uuid }, butir: [{ tabel: 'keputusan_permintaan_item', baris: butir }],
      status: [{ status: 'Diputuskan', oleh: m.oleh, alasan: m.alasan }], terbit: isiKeputusan(m.permintaan_uuid, butir),
    });
    await turunkanStatusPermintaan(tx, k, m.permintaan_uuid);
    return { uuid: h.uuid, nomor: h.nomor, pembalik: balik.uuid };
  });
}

// ======================= kiriman =======================
export interface MasukanKiriman {
  uuid: string;
  oleh: string;
  keputusan_uuid: string;
  item: Array<{ keputusan_baris: number; jumlah: string }>;
}

/** (draf) → Dikirim (3.4): FEFO mode kirim, Σ ≤ sisa keputusan, kurang → kirim sebisanya; DP + kiriman_uuid; terbit. */
export function kirim(k: Konteks, m: MasukanKiriman) {
  return jalankan(k, { aksi: 'kiriman.kirim', oleh: m.oleh, idempoten: { uuid: m.uuid, isi: m } }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'kiriman.kirim');
    return kirimTx(tx, k, m);
  });
}

/** Isi `kirim` di dalam tx pemanggil; `asli` = ketik ulang dengan nomor/epoch asli (penghitung tidak dinaikkan). */
export async function kirimTx(tx: Db, k: Konteks, m: MasukanKiriman, asli?: NomorAsli) {
  const kp = await barisPertama<{ permintaan_uuid: string }>(tx, 'SELECT permintaan_uuid::text FROM gb.keputusan_permintaan WHERE uuid = $1', [m.keputusan_uuid]);
  if (!kp) galat('TIDAK_ADA', `keputusan ${m.keputusan_uuid}`);
  // 4.8 (1): induk urut uuid, termasuk uuid kiriman ini (terima_kiriman menunggu_asal diproses di akhir tx dan mengunci kiriman)
  await kunciInduk(tx, k, [kp.permintaan_uuid, m.keputusan_uuid, m.uuid]);
  const kd = await dokumen(tx, m.keputusan_uuid, 'keputusan_permintaan');
  if (kd.dibalik || kd.membalik_uuid) galat('STATUS_TIDAK_SAH', 'keputusan tidak aktif');
  const outletId = (await barisPertama<{ o: string }>(tx, 'SELECT outlet_id AS o FROM gb.permintaan WHERE uuid = $1', [kp.permintaan_uuid]))!.o;
  const outlet = await barisPertama<{ versi: number; aktif: boolean }>(tx, 'SELECT versi, aktif FROM gb.outlet WHERE outlet_id = $1 ORDER BY versi DESC LIMIT 1', [outletId]);
  if (!outlet?.aktif) galat('INDUK_NONAKTIF', `outlet ${outletId}`);
  const kpi = (await tx.query<{ baris: number; bahan_id: string; jumlah_kirim: string }>(
    'SELECT baris, bahan_id, jumlah_kirim::text FROM gb.keputusan_permintaan_item WHERE dokumen_uuid = $1', [m.keputusan_uuid])).rows;
  // 4.8 (2): kunci saldo SEMUA lot kandidat semua butir sekaligus, urut (lokasi, lot), termasuk pasangan DP
  // yang disentuh mutasi dalam_perjalanan; kunci ulang di ambilFefo/simpanDokumen sudah dipegang (tanpa tunggu).
  const bahanButir = [...new Set(m.item.map((it) => kpi.find((x) => x.baris === it.keputusan_baris)?.bahan_id).filter((x): x is string => !!x))];
  const calon = (await tx.query<{ lot_id: string }>(
    'SELECT lot_id::text FROM gb.saldo_lot WHERE lokasi_id = $1 AND bahan_id = ANY($2::text[]) AND jumlah > 0', [LOKASI_GUDANG, bahanButir])).rows;
  await kunciSaldo(tx, k, calon.flatMap((c) => [{ lokasi_id: LOKASI_GUDANG, lot_id: c.lot_id }, { lokasi_id: LOKASI_DP, lot_id: c.lot_id }]));
  const dikirim = await dikirimPerBahan(tx, kp.permintaan_uuid);
  const dikirimPada = k.jam();
  const butir: Array<Record<string, unknown>> = [];
  const mutasi: MutasiBaru[] = [];
  const kurang: Array<{ keputusan_baris: number; kurang: string }> = [];
  for (const it of m.item) {
    const b = kpi.find((x) => x.baris === it.keputusan_baris);
    if (!b) galat('BENTUK_RUSAK', `keputusan_baris ${it.keputusan_baris}`);
    if (!positif(it.jumlah)) galat('BENTUK_RUSAK');
    const sisa = kurangi(b.jumlah_kirim, dikirim.get(b.bahan_id) ?? '0');
    if (bandingkan(d3(it.jumlah), sisa) > 0) galat('MELEBIHI_SISA', `butir ${b.baris}: sisa ${sisa}`, { sisa });
    const bv = (await bahanVersi(tx, b.bahan_id))!;
    const harga = await hargaPada(tx, b.bahan_id, dikirimPada);
    if (!harga) galat('HARGA_TIDAK_ADA', b.bahan_id);
    const pilihan = await ambilFefo(tx, k, b.bahan_id, it.jumlah, 'kirim', false);
    let total = '0.000';
    for (const p of pilihan) {
      const baris = butir.length + 1;
      const nilai = nilaiMutasi(p.jumlah, harga.harga_rp);
      total = tambah(total, p.jumlah);
      butir.push({
        baris, keputusan_baris: b.baris, bahan_id: b.bahan_id, bahan_versi: bv.versi, lot_id: p.lot_id, kedaluwarsa: p.kedaluwarsa,
        jumlah_dasar: p.jumlah, harga_standar_versi: harga.versi, nilai_rp: nilai,
      });
      mutasi.push({ baris_dokumen: baris, jenis_mutasi: 'kirim_keluar', lokasi_id: LOKASI_GUDANG, zona_id: p.zona_id, bahan_id: b.bahan_id, lot_id: p.lot_id, jumlah: neg(p.jumlah), harga_standar_versi: harga.versi, nilai_rp: -nilai });
      mutasi.push({ baris_dokumen: baris, jenis_mutasi: 'dalam_perjalanan', lokasi_id: LOKASI_DP, bahan_id: b.bahan_id, lot_id: p.lot_id, jumlah: p.jumlah, kiriman_uuid: m.uuid, harga_standar_versi: harga.versi, nilai_rp: nilai });
    }
    dikirim.set(b.bahan_id, tambah(dikirim.get(b.bahan_id) ?? '0', total));
    if (bandingkan(total, d3(it.jumlah)) < 0) kurang.push({ keputusan_baris: b.baris, kurang: kurangi(d3(it.jumlah), total) });
  }
  if (!butir.length) galat('STOK_KURANG', 'tidak ada lot yang bisa dikirim', { kurang });
  const batas = batasWaktuTerima(dikirimPada);
  const h = await simpanDokumen(tx, k, {
    ...asli,
    uuid: m.uuid, jenis: 'kiriman', tanggal_bisnis: hariIni(k), dibuat_oleh: m.oleh,
    kepala: { keputusan_uuid: m.keputusan_uuid, permintaan_uuid: kp.permintaan_uuid, outlet_id: outletId, outlet_versi: outlet.versi, dikirim_pada: dikirimPada, batas_terima_pada: batas },
    butir: [{ tabel: 'kiriman_item', baris: butir }], mutasi, status: [{ status: 'Dikirim', oleh: m.oleh }],
    terbit: {
      keputusan_uuid: m.keputusan_uuid, permintaan_uuid: kp.permintaan_uuid, outlet_id: outletId, outlet_versi: outlet.versi,
      dikirim_pada: dikirimPada.toISOString(), batas_terima_pada: batas.toISOString(),
      item: butir.map((b) => ({
        keputusan_baris: b.keputusan_baris, bahan_id: b.bahan_id, bahan_versi: b.bahan_versi, lot_id: b.lot_id, kedaluwarsa: b.kedaluwarsa,
        jumlah_dasar: b.jumlah_dasar, harga_standar_versi: b.harga_standar_versi, nilai_rp: String(b.nilai_rp),
      })),
    },
  });
  await turunkanStatusPermintaan(tx, k, kp.permintaan_uuid);
  // terima_kiriman yang datang lebih dulu (mis. ketik ulang setelah pemulihan GB) diterapkan di tx ini
  const { prosesMenunggu } = await import('./intake.ts');
  await prosesMenunggu(tx, k, m.uuid);
  return { uuid: h.uuid, nomor: h.nomor, item: butir.map((b) => ({ lot_id: b.lot_id as string, jumlah: b.jumlah_dasar as string })), kurang };
}

/** Dikirim/Terlambat → Dibalik (3.4): kunci kiriman; tidak ada terima aktif; wajib terbit. */
export function balikKiriman(k: Konteks, m: { uuid: string; oleh: string; alasan?: string }) {
  return jalankan(k, { aksi: 'kiriman.balik', oleh: m.oleh, objek: m.uuid }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'kiriman.balik');
    const pm = await barisPertama<{ p: string }>(tx, 'SELECT permintaan_uuid::text AS p FROM gb.kiriman WHERE uuid = $1', [m.uuid]);
    if (!pm) galat('TIDAK_ADA');
    await kunciInduk(tx, k, [pm.p, m.uuid]);
    if (await barisPertama(tx, `SELECT 1 FROM gb.terima_kiriman t JOIN gb.dokumen d ON d.uuid = t.uuid WHERE t.kiriman_uuid = $1 AND ${SQL_AKTIF('d')}`, [m.uuid])) {
      galat('STATUS_TIDAK_SAH', 'kiriman punya terima aktif');
    }
    const h = await balikDokumen(tx, k, { asal: m.uuid, oleh: m.oleh, alasan: m.alasan ?? null });
    await turunkanStatusPermintaan(tx, k, pm.p);
    return { uuid: h.uuid, nomor: h.nomor };
  });
}

// ======================= verifikasi selisih =======================
export interface MasukanVerifikasi {
  uuid: string;
  oleh: string;
  kiriman_uuid: string;
  item: Array<{ bahan_id: string; lot_id?: string | null; hasil: 'diterima' | 'tulis_lepas' | 'lebih_dicatat'; alasan: string }>;
}

/** Terlambat/Ada selisih → Terverifikasi (3.7, 11.1 no. 1); sesudahnya sisa DP = 0 (M8). */
export function verifikasiSelisih(k: Konteks, m: MasukanVerifikasi) {
  return jalankan(k, { aksi: 'verifikasi.simpan', oleh: m.oleh, idempoten: { uuid: m.uuid, isi: m } }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'verifikasi.simpan');
    await kunciInduk(tx, k, [m.kiriman_uuid]);
    const status = await turunkanStatusKiriman(tx, k, m.kiriman_uuid);
    if (!['Terlambat', 'Ada selisih'].includes(status)) galat('STATUS_TIDAK_SAH', `kiriman berstatus ${status}`);
    const sisa = (await tx.query<{ lot_id: string; bahan_id: string; sisa: string }>(
      'SELECT lot_id::text, bahan_id, sisa::text FROM gb.sisa_dp WHERE kiriman_uuid = $1 AND sisa > 0 ORDER BY lot_id', [m.kiriman_uuid])).rows;
    const lebih = (await tx.query<{ bahan_id: string; n: string }>(
      `SELECT ti.bahan_id, sum(ti.jumlah_kelebihan)::numeric(18,3)::text AS n FROM gb.terima_kiriman_item ti
       JOIN gb.terima_kiriman t ON t.uuid = ti.dokumen_uuid JOIN gb.dokumen d ON d.uuid = t.uuid
       WHERE t.kiriman_uuid = $1 AND ${SQL_AKTIF('d')} AND ti.bahan_id IS NOT NULL GROUP BY ti.bahan_id HAVING sum(ti.jumlah_kelebihan) > 0`, [m.kiriman_uuid])).rows;
    const harap = sisa.length + lebih.length;
    if (m.item.length !== harap) galat('BENTUK_RUSAK', 'satu butir per lot bersisa DP dan per bahan berkelebihan', { sisa, lebih });
    const butir: Array<Record<string, unknown>> = [];
    const mutasi: MutasiBaru[] = [];
    for (const [i, it] of m.item.entries()) {
      if (!it.alasan?.trim()) galat('ALASAN_WAJIB');
      const baris = i + 1;
      if (it.hasil === 'lebih_dicatat') {
        const l = lebih.find((x) => x.bahan_id === it.bahan_id);
        if (!l) galat('BENTUK_RUSAK', `tidak ada kelebihan ${it.bahan_id}`);
        butir.push({ baris, bahan_id: it.bahan_id, lot_id: null, selisih: l.n, hasil: it.hasil, alasan: it.alasan });
        continue;
      }
      const s = sisa.find((x) => x.lot_id === it.lot_id && x.bahan_id === it.bahan_id);
      if (!s) galat('BENTUK_RUSAK', `lot ${it.lot_id} tidak bersisa DP`);
      butir.push({ baris, bahan_id: it.bahan_id, lot_id: s.lot_id, selisih: s.sisa, hasil: it.hasil, alasan: it.alasan });
      mutasi.push({
        baris_dokumen: baris, jenis_mutasi: it.hasil === 'diterima' ? 'dalam_perjalanan' : 'penyesuaian', lokasi_id: LOKASI_DP,
        bahan_id: s.bahan_id, lot_id: s.lot_id, jumlah: neg(s.sisa), kiriman_uuid: m.kiriman_uuid,
      });
    }
    if (new Set(butir.filter((b) => b.lot_id).map((b) => b.lot_id)).size !== sisa.length) galat('BENTUK_RUSAK', 'lot ganda');
    const h = await simpanDokumen(tx, k, {
      uuid: m.uuid, jenis: 'verifikasi_selisih', tanggal_bisnis: hariIni(k), dibuat_oleh: m.oleh,
      kepala: { kiriman_uuid: m.kiriman_uuid }, butir: [{ tabel: 'verifikasi_selisih_item', baris: butir }], mutasi,
      status: [{ status: 'Terverifikasi', oleh: m.oleh }],
    });
    const sisaAkhir = (await barisPertama<{ s: string }>(tx, 'SELECT coalesce(sum(sisa), 0)::numeric(18,3)::text AS s FROM gb.sisa_dp WHERE kiriman_uuid = $1', [m.kiriman_uuid]))!.s;
    if (bandingkan(sisaAkhir, '0') !== 0) throw new Error(`M8 dilanggar: sisa DP ${sisaAkhir}`);
    await turunkanStatusKiriman(tx, k, m.kiriman_uuid);
    return { uuid: h.uuid, nomor: h.nomor };
  });
}

export function balikVerifikasi(k: Konteks, m: { uuid: string; oleh: string }) {
  return jalankan(k, { aksi: 'verifikasi.balik', oleh: m.oleh, objek: m.uuid }, async (tx) => {
    const d = await dokumen(tx, m.uuid, 'verifikasi_selisih');
    await wajibIzin(tx, m.oleh, 'verifikasi.balik', { pembuat: d.dibuat_oleh });
    const ki = (await barisPertama<{ k: string }>(tx, 'SELECT kiriman_uuid::text AS k FROM gb.verifikasi_selisih WHERE uuid = $1', [m.uuid]))!.k;
    await kunciInduk(tx, k, [ki, m.uuid]);
    const h = await balikDokumen(tx, k, { asal: m.uuid, oleh: m.oleh });
    return { uuid: h.uuid, status_kiriman: await turunkanStatusKiriman(tx, k, ki) };
  });
}

// ======================= terima retur =======================
export interface MasukanTerimaRetur {
  uuid: string;
  oleh: string;
  retur_uuid: string;
  item: Array<{ retur_baris: number; jumlah_fisik: string; kedaluwarsa?: string | null; zona_id?: string | null }>;
}

/** 3.6: kunci retur; tidak ada terima_retur aktif; lot dikenal → lot sama; tak dikenal → lot baru (kedaluwarsa dari label). */
export function terimaRetur(k: Konteks, m: MasukanTerimaRetur) {
  return jalankan(k, { aksi: 'terima_retur.simpan', oleh: m.oleh, idempoten: { uuid: m.uuid, isi: m } }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'terima_retur.simpan');
    return terimaReturTx(tx, k, m);
  });
}

/** Isi `terimaRetur` di dalam tx pemanggil; `asli` = ketik ulang dengan nomor/epoch asli (penghitung tidak dinaikkan). */
export async function terimaReturTx(tx: Db, k: Konteks, m: MasukanTerimaRetur, asli?: NomorAsli) {
  await kunciInduk(tx, k, [m.retur_uuid]);
  const r = await dokumen(tx, m.retur_uuid, 'retur');
  if (r.dibalik || r.membalik_uuid) galat('STATUS_TIDAK_SAH', 'retur dibatalkan');
  if (await barisPertama(tx, `SELECT 1 FROM gb.terima_retur t JOIN gb.dokumen d ON d.uuid = t.uuid WHERE t.retur_uuid = $1 AND ${SQL_AKTIF('d')}`, [m.retur_uuid])) {
    galat('STATUS_TIDAK_SAH', 'sudah ada terima_retur aktif');
  }
  const ri = (await tx.query<{ baris: number; bahan_id: string | null; lot_dilaporkan: string | null; jumlah_dasar: string | null }>(
    'SELECT baris, bahan_id, lot_dilaporkan::text, jumlah_dasar::text FROM gb.retur_item WHERE dokumen_uuid = $1 ORDER BY baris', [m.retur_uuid])).rows;
  const lot: Array<Record<string, unknown>> = [];
  const butir: Array<Record<string, unknown>> = [];
  const mutasi: MutasiBaru[] = [];
  let lengkap = true;
  for (const [i, it] of m.item.entries()) {
    const baris = i + 1;
    const x = ri.find((y) => y.baris === it.retur_baris);
    if (!x || !x.bahan_id) galat('BENTUK_RUSAK', `retur_baris ${it.retur_baris}`);
    if (bandingkan(it.jumlah_fisik, '0') < 0) galat('BENTUK_RUSAK', 'fisik ≥ 0');
    const b = await bahanAktif(tx, x.bahan_id).catch(async () => (await bahanVersi(tx, x.bahan_id!))!);
    const dikenal = x.lot_dilaporkan
      ? await barisPertama<{ kedaluwarsa: string | null }>(tx, 'SELECT kedaluwarsa::text FROM gb.lot WHERE lot_id = $1 AND bahan_id = $2', [x.lot_dilaporkan, x.bahan_id])
      : undefined;
    let lotId: string;
    let kd: string | null;
    if (dikenal) {
      lotId = x.lot_dilaporkan!;
      kd = dikenal.kedaluwarsa;
    } else {
      if (b.berkedaluwarsa && !it.kedaluwarsa) galat('BENTUK_RUSAK', 'kedaluwarsa wajib diisi dari label untuk lot baru');
      lotId = uuidTurunan(m.uuid, 'lot', String(baris));
      kd = it.kedaluwarsa ?? null;
      lot.push({ lot_id: lotId, kode_lot: `R-${m.uuid.slice(0, 8)}-${baris}`, bahan_id: x.bahan_id, kedaluwarsa: kd, masuk_pada: k.jam() });
    }
    const zona = it.zona_id ?? b.zona_default;
    if (!zona) galat('BENTUK_RUSAK', 'zona wajib');
    const dikirim = x.jumlah_dasar ?? '0.000';
    const fisik = d3(it.jumlah_fisik);
    if (bandingkan(fisik, dikirim) !== 0) lengkap = false;
    butir.push({ baris, retur_baris: x.baris, bahan_id: x.bahan_id, lot_id: lotId, kedaluwarsa: kd, jumlah_dikirim: dikirim, jumlah_fisik: fisik, zona_id: zona });
    if (positif(fisik)) mutasi.push({ baris_dokumen: baris, jenis_mutasi: 'retur_masuk', lokasi_id: LOKASI_GUDANG, zona_id: zona, bahan_id: x.bahan_id, lot_id: lotId, jumlah: fisik });
  }
  if (m.item.length !== ri.length) lengkap = false;
  const h = await simpanDokumen(tx, k, {
    ...asli,
    uuid: m.uuid, jenis: 'terima_retur', tanggal_bisnis: hariIni(k), dibuat_oleh: m.oleh,
    kepala: { retur_uuid: m.retur_uuid }, lot, butir: [{ tabel: 'terima_retur_item', baris: butir }], mutasi,
    status: [{ status: 'Disimpan', oleh: m.oleh }],
    terbit: {
      retur_uuid: m.retur_uuid,
      item: butir.map((b) => ({ retur_baris: b.retur_baris, bahan_id: b.bahan_id, lot_id: b.lot_id, kedaluwarsa: b.kedaluwarsa, jumlah_dikirim: b.jumlah_dikirim, jumlah_fisik: b.jumlah_fisik })),
    },
  });
  const statusRetur = lengkap ? 'Diterima' : 'Tidak lengkap';
  await tulisStatus(tx, k, m.retur_uuid, statusRetur, m.oleh);
  return { uuid: h.uuid, nomor: h.nomor, status_retur: statusRetur, lot: butir.map((b) => b.lot_id as string) };
}

export function balikTerimaRetur(k: Konteks, m: { uuid: string; oleh: string }) {
  return jalankan(k, { aksi: 'terima_retur.balik', oleh: m.oleh, objek: m.uuid, antreanBilaKurang: true }, async (tx) => {
    const d = await dokumen(tx, m.uuid, 'terima_retur');
    await wajibIzin(tx, m.oleh, 'terima_retur.balik', { pembuat: d.dibuat_oleh });
    const r = (await barisPertama<{ r: string }>(tx, 'SELECT retur_uuid::text AS r FROM gb.terima_retur WHERE uuid = $1', [m.uuid]))!.r;
    await kunciInduk(tx, k, [r, m.uuid]);
    const h = await balikDokumen(tx, k, { asal: m.uuid, oleh: m.oleh });
    await tulisStatus(tx, k, r, 'Menunggu hitung', m.oleh);
    return { uuid: h.uuid, nomor: h.nomor };
  });
}

// ======================= usulan data =======================
export function putuskanUsulan(k: Konteks, keputusan: 'setujui' | 'tolak', m: { uuid: string; oleh: string; alasan?: string | null }) {
  const aksi = keputusan === 'setujui' ? 'usulan.setujui' : 'usulan.tolak';
  return jalankan(k, { aksi, oleh: m.oleh, objek: m.uuid }, async (tx) => {
    await wajibIzin(tx, m.oleh, aksi);
    await kunciInduk(tx, k, [m.uuid]);
    await dokumen(tx, m.uuid, 'usulan_data');
    if (keputusan === 'tolak' && !m.alasan?.trim()) galat('ALASAN_WAJIB');
    if ((await statusTerakhir(tx, m.uuid)) !== 'Baru') galat('STATUS_TIDAK_SAH');
    const ke = keputusan === 'setujui' ? 'Disetujui' : 'Ditolak';
    await tulisStatus(tx, k, m.uuid, ke, m.oleh, m.alasan ?? null);
    return { uuid: m.uuid, status: ke };
  });
}

export { kurangi };
