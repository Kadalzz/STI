/**
 * Aksi web yang belum punya fungsi layanan: siapkan kiriman (draf), unggah berkas,
 * override kunci, coba lagi kotak keluar, pengguna/peran/batas. Semua lewat
 * `jalankan` (satu tx + audit 3(b)); data hanya-tambah lewat INSERT.
 */
import { createHash } from 'node:crypto';
import type { Db } from '../db/db.ts';
import {
  barisPertama, dokumen, hashObjek, jalankan, positif, wajibIzin, type Konteks,
} from '../layanan/dasar.ts';
import { galat } from '../layanan/galat.ts';
import { ambilFefo, catatWaste, type MasukanWaste } from '../layanan/gudang.ts';
import { simpanBerkas, simpanPenerimaan, type MasukanPenerimaan } from '../layanan/pengadaan.ts';

const kunciNama = (tx: Db, nama: string) => tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [nama]);

// ======================= kiriman.siapkan =======================
export interface MasukanSiapkan {
  uuid: string;
  oleh: string;
  keputusan_uuid: string;
  item: Array<{ keputusan_baris: number; jumlah: string }>;
}

/** Draf kiriman (`draf` jenis `kiriman`, id = uuid kiriman nanti) + usulan lot FEFO mode kirim. */
export function siapkanKiriman(k: Konteks, m: MasukanSiapkan) {
  return jalankan(k, { aksi: 'kiriman.siapkan', oleh: m.oleh, objek: m.uuid }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'kiriman.siapkan');
    const kd = await dokumen(tx, m.keputusan_uuid, 'keputusan_permintaan');
    if (kd.dibalik || kd.membalik_uuid) galat('STATUS_TIDAK_SAH', 'keputusan tidak aktif');
    if (await barisPertama(tx, 'SELECT 1 FROM gb.dokumen WHERE uuid = $1', [m.uuid])) galat('STATUS_TIDAK_SAH', 'kiriman sudah dikirim');
    const kpi = (await tx.query<{ baris: number; bahan_id: string }>(
      'SELECT baris, bahan_id FROM gb.keputusan_permintaan_item WHERE dokumen_uuid = $1', [m.keputusan_uuid])).rows;
    const usulan = [];
    for (const it of m.item) {
      const b = kpi.find((x) => x.baris === it.keputusan_baris);
      if (!b) galat('BENTUK_RUSAK', `keputusan_baris ${it.keputusan_baris}`);
      if (typeof it.jumlah !== 'string' || !positif(it.jumlah)) galat('BENTUK_RUSAK', 'jumlah harus > 0');
      const lot = await ambilFefo(tx, k, b.bahan_id, it.jumlah, 'kirim', false);
      usulan.push({ keputusan_baris: b.baris, bahan_id: b.bahan_id, jumlah: it.jumlah, lot });
    }
    const isi = JSON.stringify({ keputusan_uuid: m.keputusan_uuid, item: m.item, usulan });
    const ada = await barisPertama<{ jenis: string }>(tx, 'SELECT jenis FROM gb.draf WHERE draf_id = $1', [m.uuid]);
    if (ada && ada.jenis !== 'kiriman') galat('KONFLIK_ISI', 'uuid sudah dipakai draf lain');
    if (ada) await tx.query("UPDATE gb.draf SET isi = $2, status = 'Disiapkan', diubah_pada = $3 WHERE draf_id = $1", [m.uuid, isi, k.jam()]);
    else await tx.query("INSERT INTO gb.draf (draf_id, jenis, isi, pemilik, status, diubah_pada) VALUES ($1, 'kiriman', $2, $3, 'Disiapkan', $4)", [m.uuid, isi, m.oleh, k.jam()]);
    return { draf_id: m.uuid, status: 'Disiapkan', usulan };
  });
}

// ======================= berkas.unggah =======================
/**
 * Berkas (foto) dikirim base64 dalam JSON. Ditulis ke penyimpan bila ada; gagal
 * atau tanpa penyimpan → `FOTO_TERTUNDA`: isi disimpan di `draf` jenis
 * `berkas_tertunda` (id = berkas_id, dalam tx yang sama dengan baris `berkas`) agar pekerja
 * unggah bisa mengulang. Kunci bucket = `berkas/<sha256>`; berkas_id yang sudah ada → 409.
 */
export async function unggahBerkas(k: Konteks, m: { oleh: string; berkas_id: string; isi: Buffer }) {
  const sha256 = createHash('sha256').update(m.isi).digest('hex');
  // Beralamat isi: unggahan lain (id sama/beda) tidak pernah bisa menimpa isi yang sudah tercatat.
  const kunci = `berkas/${sha256}`;
  await wajibIzin(k.db, m.oleh, 'berkas.unggah');
  // id yang sudah ada ditolak SEBELUM menyentuh bucket (diperiksa ulang di tx bertanda kunci)
  if (await barisPertama(k.db, 'SELECT 1 FROM gb.berkas WHERE berkas_id = $1', [m.berkas_id])) {
    // lewat jalankan agar penolakan tercatat di audit (tx terpisah, 3(b))
    await jalankan(k, { aksi: 'berkas.unggah', oleh: m.oleh, objek: m.berkas_id }, async () => galat('KONFLIK_ISI', `berkas ${m.berkas_id} sudah ada`));
  }
  let tertunda = true;
  if (k.penyimpan) {
    try {
      await k.penyimpan.tulis(kunci, m.isi.toString('base64'));
      tertunda = false;
    } catch {
      tertunda = true;
    }
  }
  return simpanBerkas(k, {
    oleh: m.oleh, berkas_id: m.berkas_id, sha256, kunci_bucket: kunci, tertunda, ...(tertunda ? { isi_base64: m.isi.toString('base64') } : {}),
  });
}

// ======================= override.kunci =======================
/**
 * 4.5: dokumen `penerimaan`/`waste` yang ditolak `TANGGAL_TERKUNCI` disimpan ulang
 * dengan override. Pembuat diambil dari baris audit penolakan; isi harus sama
 * (hash audit) sehingga penyetuju tidak bisa mengganti isi atas nama pembuat.
 */
export async function overrideKunci(k: Konteks, m: { oleh: string; jenis: 'penerimaan' | 'waste'; isi: Record<string, unknown>; alasan: string }) {
  const aksiAsal = m.jenis === 'penerimaan' ? 'penerimaan.simpan' : 'waste.catat';
  const tolak = await barisPertama<{ pengguna_id: string | null; detail: { hash?: string } | null }>(k.db,
    `SELECT pengguna_id, detail FROM gb.audit_log
     WHERE aksi = $1 AND objek = $2 AND hasil = 'ditolak' AND kode = 'TANGGAL_TERKUNCI' ORDER BY id DESC LIMIT 1`, [aksiAsal, m.isi.uuid]);
  if (!tolak?.pengguna_id) galat('TIDAK_ADA', `tidak ada ${m.jenis} ${String(m.isi.uuid)} yang ditolak TANGGAL_TERKUNCI`);
  const asal = { ...m.isi, oleh: tolak.pengguna_id };
  if (hashObjek(asal) !== tolak.detail?.hash) galat('KONFLIK_ISI', 'isi berbeda dari dokumen yang ditolak');
  const override = { oleh: m.oleh, alasan: m.alasan };
  return m.jenis === 'penerimaan'
    ? simpanPenerimaan(k, { ...(asal as unknown as MasukanPenerimaan), override })
    : catatWaste(k, { ...(asal as unknown as MasukanWaste), override });
}

// ======================= antrean.coba_lagi =======================
export function cobaLagiKotakKeluar(k: Konteks, m: { oleh: string; id: number }) {
  return jalankan(k, { aksi: 'antrean.coba_lagi', oleh: m.oleh, objek: String(m.id) }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'antrean.coba_lagi');
    const r = await barisPertama<{ status: string }>(tx, 'SELECT status FROM gb.kotak_keluar WHERE id = $1', [m.id]);
    if (!r) galat('TIDAK_ADA', `kotak_keluar ${m.id}`);
    if (r.status === 'terkirim') galat('STATUS_TIDAK_SAH', 'baris sudah terkirim');
    await tx.query("UPDATE gb.kotak_keluar SET status = 'antre', coba_lagi_pada = $2 WHERE id = $1", [m.id, k.jam()]);
    return { id: m.id, status: 'antre' };
  });
}

// ======================= pengguna, peran, batas =======================
export const PERAN_WEB = ['SG', 'KG', 'AP', 'OW'] as const;
export const POLA_PENGGUNA_ID = /^[a-z0-9][a-z0-9_-]*$/;

/** Minimal satu OW aktif selain `kecuali` (GB-RINCI 6, Pengguna dan peran). */
async function wajibOwLain(tx: Db, kecuali: string): Promise<void> {
  await kunciNama(tx, 'pengguna:ow');
  const r = await barisPertama<{ n: number }>(tx,
    `SELECT count(*)::int AS n FROM gb.peran_aktif a JOIN gb.pengguna_gb p ON p.pengguna_id = a.pengguna_id
     WHERE a.peran = 'OW' AND p.aktif AND p.pengguna_id <> $1`, [kecuali]);
  if (!r || r.n === 0) galat('STATUS_TIDAK_SAH', 'minimal satu OW aktif');
}

async function peranAktif(tx: Db, id: string): Promise<string[]> {
  return (await tx.query<{ peran: string }>('SELECT peran FROM gb.peran_aktif WHERE pengguna_id = $1', [id])).rows.map((r) => r.peran);
}

/**
 * OW = pengelola lintas lokasi (pengguna, peran, batas, impor, audit tidak berlokasi): OW tidak boleh
 * punya `lokasi_id` (GB-RINCI 5.d). Ditolak saat membuat, mengubah lokasi, atau memberi peran OW.
 */
const OW_TANPA_LOKASI = 'pengguna ber-peran OW tidak boleh punya lokasi_id (OW = semua lokasi)';

export function buatPengguna(k: Konteks, m: { oleh: string; pengguna_id: string; nama: string; hash_sandi: string; lokasi_id: string | null; peran: string[] }) {
  return jalankan(k, { aksi: 'pengguna.kelola', oleh: m.oleh, objek: m.pengguna_id }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'pengguna.kelola');
    if (await barisPertama(tx, 'SELECT 1 FROM gb.pengguna_gb WHERE pengguna_id = $1', [m.pengguna_id])) galat('STATUS_TIDAK_SAH', 'pengguna sudah ada');
    if (m.lokasi_id && m.peran.includes('OW')) galat('BENTUK_RUSAK', OW_TANPA_LOKASI);
    await tx.query('INSERT INTO gb.pengguna_gb (pengguna_id, nama, hash_sandi, aktif, lokasi_id, dibuat_pada) VALUES ($1, $2, $3, true, $4, $5)', [
      m.pengguna_id, m.nama, m.hash_sandi, m.lokasi_id, k.jam()]);
    for (const p of new Set(m.peran)) {
      await tx.query("INSERT INTO gb.pengguna_peran (pengguna_id, peran, aksi, oleh, pada, alasan) VALUES ($1, $2, 'beri', $3, $4, 'pengguna baru')", [
        m.pengguna_id, p, m.oleh, k.jam()]);
    }
    return { pengguna_id: m.pengguna_id, peran: await peranAktif(tx, m.pengguna_id) };
  });
}

/** `diTx` dijalankan di tx yang sama setelah UPDATE (mis. pencabutan sesi: sandi berubah ⇔ sesi dicabut). */
export function ubahPengguna(k: Konteks, m: { oleh: string; pengguna_id: string; nama?: string; aktif?: boolean; lokasi_id?: string | null; hash_sandi?: string }, diTx?: (tx: Db) => Promise<unknown>) {
  return jalankan(k, { aksi: 'pengguna.kelola', oleh: m.oleh, objek: m.pengguna_id }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'pengguna.kelola');
    const ada = await barisPertama<{ aktif: boolean }>(tx, 'SELECT aktif FROM gb.pengguna_gb WHERE pengguna_id = $1', [m.pengguna_id]);
    if (!ada) galat('TIDAK_ADA', `pengguna ${m.pengguna_id}`);
    if (m.aktif === false && ada.aktif && (await peranAktif(tx, m.pengguna_id)).includes('OW')) await wajibOwLain(tx, m.pengguna_id);
    const set: string[] = [];
    const nilai: unknown[] = [m.pengguna_id];
    for (const kolom of ['nama', 'aktif', 'lokasi_id', 'hash_sandi'] as const) {
      if (m[kolom] === undefined) continue;
      nilai.push(m[kolom]);
      set.push(`${kolom} = $${nilai.length}`);
    }
    if (!set.length) galat('BENTUK_RUSAK', 'tidak ada yang diubah');
    if (m.lokasi_id && (await peranAktif(tx, m.pengguna_id)).includes('OW')) galat('BENTUK_RUSAK', OW_TANPA_LOKASI);
    await tx.query(`UPDATE gb.pengguna_gb SET ${set.join(', ')} WHERE pengguna_id = $1`, nilai);
    await diTx?.(tx);
    return { pengguna_id: m.pengguna_id, diubah: set.map((s) => s.split(' ')[0]!.replace('hash_sandi', 'sandi')) };
  });
}

export function ubahPeran(k: Konteks, m: { oleh: string; pengguna_id: string; peran: string; aksi: 'beri' | 'cabut'; alasan: string | null }) {
  return jalankan(k, { aksi: 'peran.ubah', oleh: m.oleh, objek: m.pengguna_id }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'peran.ubah');
    if (!(await barisPertama(tx, 'SELECT 1 FROM gb.pengguna_gb WHERE pengguna_id = $1', [m.pengguna_id]))) galat('TIDAK_ADA', `pengguna ${m.pengguna_id}`);
    await kunciNama(tx, `peran:${m.pengguna_id}`);
    const punya = (await peranAktif(tx, m.pengguna_id)).includes(m.peran);
    if (m.aksi === 'beri' && punya) galat('STATUS_TIDAK_SAH', `${m.pengguna_id} sudah ${m.peran}`);
    if (m.aksi === 'cabut' && !punya) galat('STATUS_TIDAK_SAH', `${m.pengguna_id} bukan ${m.peran}`);
    if (m.aksi === 'cabut' && m.peran === 'OW') await wajibOwLain(tx, m.pengguna_id);
    if (m.aksi === 'beri' && m.peran === 'OW' && (await barisPertama<{ l: string | null }>(tx, 'SELECT lokasi_id AS l FROM gb.pengguna_gb WHERE pengguna_id = $1', [m.pengguna_id]))?.l) {
      galat('BENTUK_RUSAK', OW_TANPA_LOKASI);
    }
    await tx.query('INSERT INTO gb.pengguna_peran (pengguna_id, peran, aksi, oleh, pada, alasan) VALUES ($1, $2, $3, $4, $5, $6)', [
      m.pengguna_id, m.peran, m.aksi, m.oleh, k.jam(), m.alasan]);
    return { pengguna_id: m.pengguna_id, peran: await peranAktif(tx, m.pengguna_id) };
  });
}

export const KODE_BATAS = ['waste', 'penyesuaian', 'opname', 'po_nominal', 'verifikasi_hari'] as const;

/** Versi baru `batas_persetujuan` (hanya-tambah). */
export function ubahBatas(k: Konteks, m: { oleh: string; kode: string; nilai: string; aktif: boolean }) {
  return jalankan(k, { aksi: 'batas.ubah', oleh: m.oleh, objek: m.kode }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'batas.ubah');
    await kunciNama(tx, `batas:${m.kode}`);
    const versi = (await barisPertama<{ v: number }>(tx, 'SELECT coalesce(max(versi), 0)::int + 1 AS v FROM gb.batas_persetujuan WHERE kode = $1', [m.kode]))!.v;
    await tx.query('INSERT INTO gb.batas_persetujuan (kode, versi, nilai, aktif, dibuat_pada, dibuat_oleh) VALUES ($1, $2, $3, $4, $5, $6)', [
      m.kode, versi, m.nilai, m.aktif, k.jam(), m.oleh]);
    return { kode: m.kode, versi, nilai: m.nilai, aktif: m.aktif };
  });
}
