/** PO, penerimaan, berkas (GB-RINCI 3.1, 3.2; tugas 10). */
import { KonversiTidakAda, konversiSatuan } from '@sti/inti';
import type { Db } from '../db/db.ts';
import { nilaiPenerimaan, poPerluOwner } from '../rumus/index.ts';
import {
  LOKASI_GUDANG, PENGGUNA_SYS, SQL_AKTIF, balikDokumen, bahanAktif, barisPertama, d3, dokumen, hargaPada, hariIni, jalankan,
  konversiBahan, kunciInduk, periksaTanggalWeb, positif, simpanDokumen, statusTerakhir, tulisStatus, uuidTurunan, wajibIzin,
  type Konteks, type MutasiBaru, type Override,
} from './dasar.ts';
import { galat } from './galat.ts';
import type { Pengguna } from './izin.ts';
import { bandingkan, tambah } from '@sti/inti';

export async function batasPersetujuan(tx: Db, kode: string): Promise<bigint> {
  const r = await barisPertama<{ n: string }>(tx, 'SELECT nilai::text AS n FROM gb.batas_persetujuan WHERE kode = $1 AND aktif ORDER BY versi DESC LIMIT 1', [kode]);
  if (!r) throw new Error(`batas_persetujuan ${kode} tidak ada`);
  return BigInt(r.n);
}

export async function vendorAktif(tx: Db, vendorId: string): Promise<{ versi: number; kirim_ke: string; termin_default_hari: number }> {
  const v = await barisPertama<{ versi: number; kirim_ke: string; termin_default_hari: number; aktif: boolean }>(tx,
    'SELECT versi, kirim_ke, termin_default_hari, aktif FROM gb.vendor WHERE vendor_id = $1 ORDER BY versi DESC LIMIT 1', [vendorId]);
  if (!v || !v.aktif) galat('INDUK_NONAKTIF', `vendor ${vendorId} tidak aktif`);
  return v;
}

export function keDasar(jumlah: string, satuanId: string, konversi: ReadonlyArray<{ satuan_id: string; faktor: string }>): string {
  try {
    return konversiSatuan(jumlah, satuanId, konversi);
  } catch (e) {
    if (e instanceof KonversiTidakAda) galat('KONVERSI_TIDAK_ADA', e.message);
    galat('BENTUK_RUSAK', (e as Error).message);
  }
}

// ======================= PO =======================
export interface MasukanPo {
  uuid: string;
  oleh: string;
  vendor_id: string;
  rencana_datang?: string | null;
  item: Array<{ bahan_id: string; jumlah: string; satuan_id: string; harga_beli_rp: string }>;
}

export function buatPo(k: Konteks, m: MasukanPo) {
  return jalankan(k, { aksi: 'po.buat', oleh: m.oleh, idempoten: { uuid: m.uuid, isi: m } }, async (tx) => {
    const p = await wajibIzin(tx, m.oleh, 'po.buat');
    const v = await vendorAktif(tx, m.vendor_id);
    if (v.kirim_ke !== 'gudang') galat('BENTUK_RUSAK', 'PO gudang hanya untuk vendor kirim_ke=gudang');
    if (!m.item.length) galat('BENTUK_RUSAK', 'PO tanpa butir');
    const butir: Record<string, unknown>[] = [];
    let total = 0n;
    for (const [i, it] of m.item.entries()) {
      if (!positif(it.jumlah)) galat('BENTUK_RUSAK', 'jumlah harus > 0');
      const b = await bahanAktif(tx, it.bahan_id);
      const dasar = keDasar(it.jumlah, it.satuan_id, await konversiBahan(tx, b.uuid));
      total += BigInt(it.harga_beli_rp);
      butir.push({ baris: i + 1, bahan_id: b.bahan_id, bahan_versi: b.versi, jumlah_beli: d3(it.jumlah), satuan_id: it.satuan_id, jumlah_dasar: dasar, harga_beli_rp: it.harga_beli_rp });
    }
    const perluOw = poPerluOwner(total, await batasPersetujuan(tx, 'po_nominal'));
    const ow = p.peran.includes('OW');
    const status = [{ status: 'Diajukan', oleh: m.oleh }];
    if (!perluOw || ow) status.push({ status: 'Disetujui', oleh: PENGGUNA_SYS });
    const h = await simpanDokumen(tx, k, {
      uuid: m.uuid, jenis: 'po', tanggal_bisnis: hariIni(k), dibuat_oleh: m.oleh, tanda: perluOw && ow ? ['setuju_otomatis'] : [],
      kepala: { vendor_id: m.vendor_id, vendor_versi: v.versi, lokasi_id: LOKASI_GUDANG, total_rp: total, rencana_datang: m.rencana_datang ?? null },
      butir: [{ tabel: 'po_item', baris: butir }], status,
    });
    return { uuid: h.uuid, nomor: h.nomor, status: status.at(-1)!.status, total_rp: total.toString() };
  });
}

const TRANSISI_PO = {
  setujui: { aksi: 'po.setujui', dari: ['Diajukan'], ke: 'Disetujui', alasan: false },
  tolak: { aksi: 'po.tolak', dari: ['Diajukan'], ke: 'Ditolak', alasan: true },
  kirim: { aksi: 'po.kirim', dari: ['Disetujui'], ke: 'Dikirim ke supplier', alasan: false },
  tutup: { aksi: 'po.tutup', dari: ['Diterima sebagian'], ke: 'Selesai', alasan: true },
  batal: { aksi: 'po.batal', dari: ['Diajukan', 'Disetujui', 'Dikirim ke supplier'], ke: 'Batal', alasan: false },
} as const;

/** Transisi PO (3.1). `batal` mengunci PO dan menolak bila ada penerimaan aktif. */
export function ubahStatusPo(k: Konteks, aksi: keyof typeof TRANSISI_PO, m: { uuid: string; oleh: string; alasan?: string | null }) {
  const t = TRANSISI_PO[aksi];
  return jalankan(k, { aksi: t.aksi, oleh: m.oleh, objek: m.uuid }, async (tx) => {
    await kunciInduk(tx, k, [m.uuid]);
    const d = await dokumen(tx, m.uuid, 'po');
    await wajibIzin(tx, m.oleh, t.aksi, { pembuat: d.dibuat_oleh });
    if (t.alasan && !m.alasan?.trim()) galat('ALASAN_WAJIB');
    const s = await statusTerakhir(tx, m.uuid);
    if (!s || !(t.dari as readonly string[]).includes(s)) galat('STATUS_TIDAK_SAH', `PO ${s} → ${t.ke}`);
    if (aksi === 'batal' && (await penerimaanAktif(tx, m.uuid)).length) galat('STATUS_TIDAK_SAH', 'PO punya penerimaan aktif');
    await tulisStatus(tx, k, m.uuid, t.ke, m.oleh, m.alasan ?? null);
    return { uuid: m.uuid, status: t.ke };
  });
}

async function penerimaanAktif(tx: Db, po: string, kecuali?: string): Promise<string[]> {
  return (await tx.query<{ uuid: string }>(
    `SELECT d.uuid::text FROM gb.penerimaan p JOIN gb.dokumen d ON d.uuid = p.uuid
     WHERE p.po_uuid = $1 AND ${SQL_AKTIF('d')} AND d.uuid IS DISTINCT FROM $2::uuid`, [po, kecuali ?? null])).rows.map((r) => r.uuid);
}

/** Σ diterima aktif per butir PO. */
async function sisaPo(tx: Db, po: string, kecuali?: string): Promise<Map<number, { bahan_id: string; dipesan: string; diterima: string }>> {
  const r = await tx.query<{ baris: number; bahan_id: string; dipesan: string; diterima: string }>(
    `SELECT i.baris, i.bahan_id, i.jumlah_dasar::text AS dipesan,
            coalesce((SELECT sum(pi.jumlah_dasar) FROM gb.penerimaan_item pi JOIN gb.penerimaan p ON p.uuid = pi.dokumen_uuid
                      JOIN gb.dokumen d ON d.uuid = p.uuid
                      WHERE p.po_uuid = i.dokumen_uuid AND pi.po_baris = i.baris AND ${SQL_AKTIF('d')}
                        AND d.uuid IS DISTINCT FROM $2::uuid), 0)::numeric(18,3)::text AS diterima
     FROM gb.po_item i WHERE i.dokumen_uuid = $1 ORDER BY i.baris`, [po, kecuali ?? null]);
  return new Map(r.rows.map((x) => [x.baris, x]));
}

/** Status turunan PO (SYS): Diterima sebagian / Selesai, atau kembali ke status dasar. */
export async function turunkanStatusPo(tx: Db, k: Konteks, po: string): Promise<string | null> {
  const s = await statusTerakhir(tx, po);
  if (s === 'Batal' || s === 'Ditolak') return s;
  const sisa = [...(await sisaPo(tx, po)).values()];
  const semua = sisa.every((x) => bandingkan(x.diterima, x.dipesan) >= 0);
  const ada = sisa.some((x) => positif(x.diterima));
  let baru: string;
  if (ada && semua) baru = 'Selesai';
  else if (ada) baru = s === 'Selesai' ? 'Selesai' : 'Diterima sebagian';
  else {
    const dasar = await barisPertama<{ status: string }>(tx,
      "SELECT status FROM gb.riwayat_status WHERE dokumen_uuid = $1 AND status IN ('Disetujui', 'Dikirim ke supplier') ORDER BY id DESC LIMIT 1", [po]);
    baru = dasar?.status ?? 'Disetujui';
  }
  if (baru !== s) await tulisStatus(tx, k, po, baru, PENGGUNA_SYS);
  return baru;
}

// ======================= berkas =======================
export function simpanBerkas(k: Konteks, m: { oleh: string; berkas_id: string; sha256: string; kunci_bucket: string; tertunda: boolean; isi_base64?: string }) {
  return jalankan(k, { aksi: 'berkas.unggah', oleh: m.oleh, objek: m.berkas_id }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'berkas.unggah');
    // unggah serentak id sama: yang kedua menunggu lalu melihat baris yang pertama
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`berkas:${m.berkas_id}`]);
    if (await barisPertama(tx, 'SELECT 1 FROM gb.berkas WHERE berkas_id = $1', [m.berkas_id])) galat('KONFLIK_ISI', `berkas ${m.berkas_id} sudah ada`);
    if (m.tertunda && m.isi_base64 !== undefined) {
      // draf_id = berkas_id: bentrok dengan draf jenis lain (uuid sama dipakai klien) → 409, bukan 23505 → 500
      if (await barisPertama(tx, 'SELECT 1 FROM gb.draf WHERE draf_id = $1', [m.berkas_id])) galat('KONFLIK_ISI', `uuid ${m.berkas_id} sudah dipakai draf lain`);
      await tx.query(
        `INSERT INTO gb.draf (draf_id, jenis, isi, pemilik, status, diubah_pada) VALUES ($1, 'berkas_tertunda', $2, $3, 'antre', $4)`,
        [m.berkas_id, JSON.stringify({ kunci_bucket: m.kunci_bucket, sha256: m.sha256, isi_base64: m.isi_base64 }), m.oleh, k.jam()]);
    }
    await tx.query('INSERT INTO gb.berkas (berkas_id, kunci_bucket, sha256, dibuat_pada) VALUES ($1, $2, $3, $4)', [m.berkas_id, m.kunci_bucket, m.sha256, k.jam()]);
    if (m.tertunda) await tx.query('INSERT INTO gb.unggah_tertunda (berkas_id, coba_lagi_pada) VALUES ($1, $2)', [m.berkas_id, k.jam()]);
    return { berkas_id: m.berkas_id, kode: m.tertunda ? 'FOTO_TERTUNDA' : null };
  });
}

// ======================= penerimaan =======================
export interface MasukanPenerimaan {
  uuid: string;
  oleh: string;
  po_uuid?: string | null;
  vendor_id: string;
  nomor_faktur: string;
  tanggal_faktur: string;
  jatuh_tempo?: string | null;
  termin_hari?: number | null;
  tanggal_bisnis?: string;
  berkas_surat_jalan?: string | null;
  override?: Override | null;
  item: Array<{ po_baris?: number | null; bahan_id: string; jumlah: string; satuan_id: string; kedaluwarsa?: string | null; zona_id?: string | null; harga_faktur_rp: string }>;
}

async function simpanPenerimaanTx(tx: Db, k: Konteks, p: Pengguna, m: MasukanPenerimaan, o: { kecuali?: string; lotPakaiUlang?: ReadonlyMap<number, string> } = {}) {
  const tanggal = m.tanggal_bisnis ?? hariIni(k);
  const tgl = await periksaTanggalWeb(tx, k, { jenis: 'penerimaan', tanggal, pembuat: p, override: m.override ?? null });
  const v = await vendorAktif(tx, m.vendor_id);
  if (v.kirim_ke === 'gudang' && !m.po_uuid) galat('BENTUK_RUSAK', 'penerimaan vendor gudang wajib PO');
  if (!m.nomor_faktur?.trim() || !m.tanggal_faktur) galat('BENTUK_RUSAK', 'faktur wajib');
  if (m.jatuh_tempo && m.termin_hari != null) galat('BENTUK_RUSAK', 'jatuh tempo ATAU termin');
  let sisa: Map<number, { bahan_id: string; dipesan: string; diterima: string }> | null = null;
  if (m.po_uuid) {
    await kunciInduk(tx, k, [m.po_uuid]);
    const po = await dokumen(tx, m.po_uuid, 'po');
    const s = await statusTerakhir(tx, m.po_uuid);
    const boleh = ['Disetujui', 'Dikirim ke supplier', 'Diterima sebagian', ...(o.kecuali ? ['Selesai'] : [])];
    if (po.dibalik || !boleh.includes(s ?? '')) galat('STATUS_TIDAK_SAH', `PO berstatus ${s}`);
    const vpo = await barisPertama<{ vendor_id: string }>(tx, 'SELECT vendor_id FROM gb.po WHERE uuid = $1', [m.po_uuid]);
    if (vpo?.vendor_id !== m.vendor_id) galat('BENTUK_RUSAK', 'vendor berbeda dengan PO');
    sisa = await sisaPo(tx, m.po_uuid, o.kecuali);
  }
  const tanda = [...tgl.tanda, ...(m.berkas_surat_jalan ? [] : ['tanpa_foto'])];
  const butir: Record<string, unknown>[] = [];
  const lot: Record<string, unknown>[] = [];
  const mutasi: MutasiBaru[] = [];
  for (const [i, it] of m.item.entries()) {
    const baris = i + 1;
    if (!positif(it.jumlah)) galat('BENTUK_RUSAK', 'jumlah harus > 0');
    const b = await bahanAktif(tx, it.bahan_id);
    if (b.berkedaluwarsa && !it.kedaluwarsa) galat('BENTUK_RUSAK', `kedaluwarsa wajib untuk ${b.bahan_id}`);
    const dasar = keDasar(it.jumlah, it.satuan_id, await konversiBahan(tx, b.uuid));
    if (sisa) {
      const pb = sisa.get(it.po_baris ?? -1);
      if (!pb || pb.bahan_id !== b.bahan_id) galat('BENTUK_RUSAK', `po_baris ${it.po_baris} tidak cocok`);
      const terima = tambah(pb.diterima, dasar);
      if (bandingkan(terima, pb.dipesan) > 0) galat('MELEBIHI_SISA', `butir ${it.po_baris} melebihi sisa PO`, { sisa: tambah(pb.dipesan, `-${pb.diterima}`) });
      pb.diterima = terima;
    }
    const h = await hargaPada(tx, b.bahan_id, k.jam());
    if (!h) galat('HARGA_TIDAK_ADA', b.bahan_id);
    const nilai = nilaiPenerimaan(dasar, h.harga_rp, BigInt(it.harga_faktur_rp));
    const lotId = o.lotPakaiUlang?.get(baris) ?? uuidTurunan(m.uuid, 'lot', String(baris));
    const zona = it.zona_id ?? b.zona_default;
    if (!zona) galat('BENTUK_RUSAK', 'zona wajib');
    if (!o.lotPakaiUlang?.has(baris)) {
      lot.push({ lot_id: lotId, kode_lot: `P-${m.uuid.slice(0, 8)}-${baris}`, bahan_id: b.bahan_id, kedaluwarsa: it.kedaluwarsa ?? null, masuk_pada: k.jam() });
    }
    butir.push({
      baris, po_baris: it.po_baris ?? null, bahan_id: b.bahan_id, bahan_versi: b.versi, jumlah_asal: d3(it.jumlah), satuan_id: it.satuan_id,
      jumlah_dasar: dasar, kedaluwarsa: it.kedaluwarsa ?? null, lot_id: lotId, zona_id: zona, harga_faktur_rp: it.harga_faktur_rp, harga_standar_versi: h.versi,
    });
    mutasi.push({ baris_dokumen: baris, jenis_mutasi: 'penerimaan', lokasi_id: LOKASI_GUDANG, zona_id: zona, bahan_id: b.bahan_id, lot_id: lotId, jumlah: dasar, harga_standar_versi: h.versi, nilai_rp: nilai.nilai_stok_rp });
  }
  const ganda = await barisPertama(tx,
    `SELECT 1 FROM gb.penerimaan p JOIN gb.dokumen d ON d.uuid = p.uuid WHERE p.vendor_id = $1 AND p.nomor_faktur = $2 AND ${SQL_AKTIF('d')}`, [m.vendor_id, m.nomor_faktur]);
  const h = await simpanDokumen(tx, k, {
    uuid: m.uuid, jenis: 'penerimaan', tanggal_bisnis: tanggal, dibuat_oleh: m.oleh, override: tgl.override, tanda,
    kepala: {
      po_uuid: m.po_uuid ?? null, vendor_id: m.vendor_id, vendor_versi: v.versi, nomor_faktur: m.nomor_faktur, tanggal_faktur: m.tanggal_faktur,
      jatuh_tempo: m.jatuh_tempo ?? null, termin_hari: m.jatuh_tempo ? null : (m.termin_hari ?? v.termin_default_hari), berkas_surat_jalan: m.berkas_surat_jalan ?? null,
    },
    lot, butir: [{ tabel: 'penerimaan_item', baris: butir }], mutasi, status: [{ status: 'Disimpan', oleh: m.oleh }],
  });
  const statusPo = m.po_uuid ? await turunkanStatusPo(tx, k, m.po_uuid) : null;
  return {
    uuid: h.uuid, nomor: h.nomor, tanda, status_po: statusPo, lot: butir.map((x) => x.lot_id as string),
    peringatan: [...(ganda ? ['FAKTUR_GANDA'] : []), ...(m.berkas_surat_jalan ? [] : ['FOTO_TERTUNDA'])],
  };
}

export function simpanPenerimaan(k: Konteks, m: MasukanPenerimaan) {
  return jalankan(k, { aksi: 'penerimaan.simpan', oleh: m.oleh, idempoten: { uuid: m.uuid, isi: m } }, async (tx) =>
    simpanPenerimaanTx(tx, k, await wajibIzin(tx, m.oleh, 'penerimaan.simpan'), m));
}

export function balikPenerimaan(k: Konteks, m: { uuid: string; oleh: string; alasan?: string }) {
  return jalankan(k, { aksi: 'penerimaan.balik', oleh: m.oleh, objek: m.uuid, antreanBilaKurang: true }, async (tx) => {
    const d = await dokumen(tx, m.uuid, 'penerimaan');
    const po = (await barisPertama<{ po: string | null }>(tx, 'SELECT po_uuid::text AS po FROM gb.penerimaan WHERE uuid = $1', [m.uuid]))!.po;
    await kunciInduk(tx, k, po ? [po, m.uuid] : [m.uuid]);
    await wajibIzin(tx, m.oleh, 'penerimaan.balik', { pembuat: d.dibuat_oleh });
    const h = await balikDokumen(tx, k, { asal: m.uuid, oleh: m.oleh, alasan: m.alasan ?? null });
    return { uuid: h.uuid, nomor: h.nomor, status_po: po ? await turunkanStatusPo(tx, k, po) : null };
  });
}

/** Koreksi faktur (3.2): satu tx, penerimaan baru memakai ulang lot (mutasi + lebih dulu), lalu pembalik asal. */
export function koreksiPenerimaan(k: Konteks, m: { asal: string; oleh: string; baru: Omit<MasukanPenerimaan, 'oleh'> }) {
  return jalankan(k, { aksi: 'penerimaan.koreksi', oleh: m.oleh, objek: m.asal, antreanBilaKurang: true }, async (tx) => {
    const d = await dokumen(tx, m.asal, 'penerimaan');
    const p = await wajibIzin(tx, m.oleh, 'penerimaan.koreksi', { pembuat: d.dibuat_oleh });
    if (d.dibalik || d.membalik_uuid) galat('SUDAH_DIBALIK');
    const lama = (await tx.query<{ baris: number; lot_id: string; bahan_id: string }>(
      'SELECT baris, lot_id::text, bahan_id FROM gb.penerimaan_item WHERE dokumen_uuid = $1 ORDER BY baris', [m.asal])).rows;
    const pakai = new Map<number, string>();
    m.baru.item.forEach((it, i) => {
      const l = lama[i];
      if (l && l.bahan_id === it.bahan_id) pakai.set(i + 1, l.lot_id);
    });
    const baru = await simpanPenerimaanTx(tx, k, p, { ...m.baru, oleh: m.oleh, tanggal_bisnis: m.baru.tanggal_bisnis ?? d.tanggal_bisnis }, { kecuali: m.asal, lotPakaiUlang: pakai });
    const balik = await balikDokumen(tx, k, { asal: m.asal, oleh: m.oleh, alasan: 'koreksi faktur', statusAsal: 'Dikoreksi' });
    const po = (await barisPertama<{ po: string | null }>(tx, 'SELECT po_uuid::text AS po FROM gb.penerimaan WHERE uuid = $1', [m.asal]))!.po;
    return { baru: baru.uuid, pembalik: balik.uuid, status_po: po ? await turunkanStatusPo(tx, k, po) : null };
  });
}
