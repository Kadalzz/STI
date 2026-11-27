/**
 * Matriks izin tertutup GB-RINCI 5.d: satu aksi = satu baris.
 * Y = boleh; B = boleh bila bukan pembuat (≠); N = 403 IZIN.
 */
import type { LevelSetuju } from '../rumus/index.ts';
import { galat } from './galat.ts';

export type Peran = 'SG' | 'KG' | 'AP' | 'OW';
type Sel = 'Y' | 'B' | 'N';
type Baris = readonly [SG: Sel, KG: Sel, AP: Sel, OW: Sel];

export const MATRIKS_IZIN = {
  'induk.lihat': ['Y', 'Y', 'Y', 'Y'],
  'induk.ubah': ['N', 'N', 'Y', 'Y'],
  'harga.lihat': ['N', 'Y', 'Y', 'Y'],
  'harga.ubah': ['N', 'N', 'Y', 'Y'],
  'induk.impor': ['N', 'N', 'Y', 'Y'],
  'usulan.lihat': ['N', 'N', 'Y', 'Y'],
  'usulan.setujui': ['N', 'N', 'Y', 'Y'],
  'usulan.tolak': ['N', 'N', 'Y', 'Y'],
  'po.lihat': ['Y', 'Y', 'Y', 'Y'],
  'po.buat': ['N', 'Y', 'Y', 'Y'],
  'po.setujui': ['N', 'N', 'N', 'B'],
  'po.tolak': ['N', 'N', 'N', 'B'],
  'po.kirim': ['N', 'Y', 'Y', 'Y'],
  'po.tutup': ['N', 'Y', 'Y', 'Y'],
  'po.batal': ['N', 'N', 'Y', 'Y'],
  'penerimaan.simpan': ['Y', 'Y', 'N', 'N'],
  'penerimaan.balik': ['N', 'B', 'N', 'Y'],
  'penerimaan.koreksi': ['N', 'B', 'N', 'Y'],
  'berkas.unggah': ['Y', 'Y', 'Y', 'Y'],
  'permintaan.lihat': ['Y', 'Y', 'Y', 'Y'],
  'permintaan.putus': ['N', 'Y', 'N', 'Y'],
  'keputusan.koreksi': ['N', 'Y', 'N', 'Y'],
  'kiriman.siapkan': ['Y', 'Y', 'N', 'N'],
  'kiriman.kirim': ['Y', 'Y', 'N', 'N'],
  'kiriman.balik': ['N', 'Y', 'N', 'Y'],
  'terima_retur.simpan': ['Y', 'Y', 'N', 'N'],
  'terima_retur.balik': ['N', 'B', 'N', 'Y'],
  'verifikasi.simpan': ['N', 'Y', 'N', 'Y'],
  'verifikasi.balik': ['N', 'B', 'N', 'B'],
  'keluar_manual.simpan': ['Y', 'Y', 'N', 'N'],
  'keluar_manual.balik': ['N', 'B', 'N', 'Y'],
  'dokumen_hilang.ketik': ['N', 'Y', 'N', 'Y'],
  'stok.lihat': ['Y', 'Y', 'Y', 'Y'],
  'breakdown.simpan': ['Y', 'Y', 'N', 'N'],
  'breakdown.balik': ['N', 'B', 'N', 'Y'],
  'opname.buka': ['N', 'Y', 'N', 'Y'],
  'opname.hitung': ['Y', 'Y', 'N', 'N'],
  'opname.setujui': ['N', 'B', 'N', 'B'],
  'opname.tolak': ['N', 'B', 'N', 'B'],
  'waste.catat': ['Y', 'Y', 'N', 'N'],
  'waste.setujui': ['N', 'B', 'N', 'B'],
  'waste.tolak': ['N', 'B', 'N', 'B'],
  'waste.balik': ['N', 'B', 'N', 'Y'],
  'penyesuaian.catat': ['N', 'Y', 'N', 'Y'],
  'penyesuaian.setujui': ['N', 'N', 'N', 'B'],
  'penyesuaian.tolak': ['N', 'N', 'N', 'B'],
  'penyesuaian.balik': ['N', 'B', 'N', 'Y'],
  'saldo_awal.buat': ['N', 'Y', 'N', 'N'],
  'saldo_awal.setujui': ['N', 'N', 'N', 'B'],
  'saldo_awal.balik': ['N', 'N', 'N', 'B'],
  'override.kunci': ['N', 'Y', 'N', 'Y'],
  'laporan.stok': ['N', 'Y', 'Y', 'Y'],
  'laporan.nilai': ['N', 'Y', 'Y', 'Y'],
  'laporan.waste_pengguna': ['N', 'Y', 'Y', 'Y'],
  'laporan.pengguna_aktif': ['N', 'N', 'N', 'Y'],
  'kesehatan.lihat': ['Y', 'Y', 'Y', 'Y'],
  'antrean.coba_lagi': ['N', 'N', 'Y', 'Y'],
  'pengguna.kelola': ['N', 'N', 'N', 'Y'],
  'peran.ubah': ['N', 'N', 'N', 'Y'],
  'batas.ubah': ['N', 'N', 'N', 'Y'],
  'audit.lihat': ['N', 'N', 'N', 'Y'],
} as const satisfies Record<string, Baris>;

export type Aksi = keyof typeof MATRIKS_IZIN;

/**
 * Aksi tulis yang menyentuh stok/dokumen suatu lokasi gudang. Lokasi efektif ditentukan
 * LAYANAN (dari objek: draf, kepala, mutasi; selain itu gudang bawaan GB-01), bukan dari
 * masukan klien, lalu diperiksa terhadap `pengguna_gb.lokasi_id` lewat `wajibIzin`.
 */
export const AKSI_BERLOKASI: ReadonlySet<Aksi> = new Set<Aksi>([
  'po.buat', 'po.setujui', 'po.tolak', 'po.kirim', 'po.tutup', 'po.batal',
  'penerimaan.simpan', 'penerimaan.balik', 'penerimaan.koreksi',
  'permintaan.putus', 'keputusan.koreksi', 'kiriman.siapkan', 'kiriman.kirim', 'kiriman.balik',
  'terima_retur.simpan', 'terima_retur.balik', 'verifikasi.simpan', 'verifikasi.balik',
  'keluar_manual.simpan', 'keluar_manual.balik', 'dokumen_hilang.ketik',
  'breakdown.simpan', 'breakdown.balik', 'opname.buka', 'opname.hitung', 'opname.setujui', 'opname.tolak',
  'waste.catat', 'waste.setujui', 'waste.tolak', 'waste.balik',
  'penyesuaian.catat', 'penyesuaian.setujui', 'penyesuaian.tolak', 'penyesuaian.balik',
  'saldo_awal.buat', 'saldo_awal.setujui', 'saldo_awal.balik', 'override.kunci',
  // kotak_keluar = dokumen terbitan gudang GB-01
  'antrean.coba_lagi',
]);
const KOLOM: Record<Peran, number> = { SG: 0, KG: 1, AP: 2, OW: 3 };

export interface Pengguna {
  readonly pengguna_id: string;
  readonly aktif: boolean;
  readonly peran: readonly string[];
  readonly lokasi_id: string | null;
}

/**
 * Pemeriksa izin tunggal. `pembuat` wajib untuk baris ≠: bila semua peran yang
 * memberi hanya ≠ dan pengguna = pembuat → `PEMBUAT_SAMA`; tanpa sel → `IZIN`.
 */
export function periksaIzin(p: Pengguna, aksi: Aksi, o: { pembuat?: string | null; lokasi_id?: string | null } = {}): void {
  if (!p.aktif) galat('IZIN', `pengguna ${p.pengguna_id} nonaktif`);
  if (p.lokasi_id && o.lokasi_id && p.lokasi_id !== o.lokasi_id) galat('IZIN', 'di luar lokasi pengguna');
  const baris: Baris = MATRIKS_IZIN[aksi];
  let adaB = false;
  for (const r of p.peran) {
    if (!(r in KOLOM)) continue;
    const sel = baris[KOLOM[r as Peran]];
    if (sel === 'Y') return;
    if (sel === 'B') {
      if (o.pembuat !== p.pengguna_id) return;
      adaB = true;
    }
  }
  galat(adaB ? 'PEMBUAT_SAMA' : 'IZIN', `${p.pengguna_id} tidak boleh ${aksi}`);
}

const PERINGKAT: Record<string, number> = { SG: 1, AP: 1, KG: 2, OW: 3 };

/** Peringkat tertinggi pengguna (SG/AP=1, KG=2, OW=3). */
export function peringkat(p: Pengguna): number {
  return Math.max(0, ...p.peran.map((r) => PERINGKAT[r] ?? 0));
}

/** Level yang diperlukan = max(level matriks, level R9/R10) (GB-RINCI 3(g)). */
export function levelDiperlukan(levelMatriks: Exclude<LevelSetuju, 'tidak'>, levelRumus: LevelSetuju): Exclude<LevelSetuju, 'tidak'> {
  return levelRumus === 'OW' || levelMatriks === 'OW' ? 'OW' : 'KG';
}

export function memenuhiLevel(p: Pengguna, level: LevelSetuju): boolean {
  return level === 'tidak' || peringkat(p) >= (PERINGKAT[level] ?? 9);
}
