/**
 * Skema kolom semua templat impor di satu tempat (GB-RINCI 2.1, 6; tugas 7).
 * Dipakai tiga arah: unduhan templat kosong, pembacaan header berkas, dan
 * penangan per templat. Urutan kolom di berkas bebas; nama kolom tidak peka huruf.
 */
import { galat } from '../layanan/galat.ts';
import { uraiCsv, tulisCsv, GalatCsv } from './csv.ts';
import { NAMA_TEMPLAT, type Masalah, type NamaTemplat } from './tipe.ts';

export interface KolomTemplat {
  nama: string;
  wajib: boolean;
  /** Nilai contoh di baris contoh templat kosong. */
  contoh: string;
  keterangan: string;
}

export interface SpekTemplat {
  nama: NamaTemplat;
  judul: string;
  /** Kolom kunci alami (urutan = bentuk kunci `a|b` di laporan). */
  kunci: readonly string[];
  kolom: readonly KolomTemplat[];
}

/** Batas baris data per berkas [contoh]; di atasnya berkas ditolak utuh. */
export const MAKS_BARIS = 5000;

export const TEMPLAT: Readonly<Record<NamaTemplat, SpekTemplat>> = {
  bahan: {
    nama: 'bahan',
    judul: 'Bahan dan konversi satuan',
    kunci: ['sku'],
    kolom: [
      { nama: 'sku', wajib: true, contoh: 'SKU-044', keterangan: 'Kode tetap bahan; tidak pernah diganti (ganti = bahan baru).' },
      { nama: 'bahan_id', wajib: false, contoh: 'BHN-044', keterangan: 'Id bahan untuk bahan baru; kosong = sama dengan SKU. Tidak bisa diganti.' },
      { nama: 'nama', wajib: true, contoh: 'Tepung roti', keterangan: 'Nama bahan.' },
      { nama: 'golongan', wajib: true, contoh: 'baku', keterangan: 'baku, kemasan, atau hasil_breakdown.' },
      { nama: 'satuan_dasar', wajib: true, contoh: 'g', keterangan: 'Satuan dasar (kode satuan yang sudah ada); tidak bisa diubah setelah bahan ada.' },
      { nama: 'dimensi', wajib: true, contoh: 'massa', keterangan: 'massa, volume, atau hitung; semua satuan konversi harus berdimensi sama.' },
      { nama: 'berkedaluwarsa', wajib: true, contoh: 'ya', keterangan: 'ya atau tidak.' },
      { nama: 'zona_default', wajib: false, contoh: 'Z-KERING', keterangan: 'Kode zona yang sudah ada; boleh kosong.' },
      { nama: 'aktif', wajib: false, contoh: 'ya', keterangan: 'ya atau tidak; kosong = ya. tidak = versi baru nonaktif.' },
      { nama: 'konversi', wajib: false, contoh: 'kg=1000;karung=25000', keterangan: 'satuan=faktor dipisah titik koma; faktor > 0 per satuan dasar, titik untuk desimal. Satuan dasar (faktor 1) ditambahkan otomatis.' },
    ],
  },
  vendor: {
    nama: 'vendor',
    judul: 'Vendor',
    kunci: ['kode'],
    kolom: [
      { nama: 'kode', wajib: true, contoh: 'V008', keterangan: 'Kode tetap vendor; tidak pernah diganti.' },
      { nama: 'vendor_id', wajib: false, contoh: 'VND-8', keterangan: 'Id vendor untuk vendor baru; kosong = sama dengan kode. Tidak bisa diganti.' },
      { nama: 'nama', wajib: true, contoh: 'Vendor Contoh', keterangan: 'Nama vendor.' },
      { nama: 'npwp', wajib: false, contoh: '01.000.000.8-008.000', keterangan: 'Boleh kosong.' },
      { nama: 'kirim_ke', wajib: true, contoh: 'gudang', keterangan: 'gudang atau outlet.' },
      { nama: 'termin_default_hari', wajib: false, contoh: '14', keterangan: 'Bilangan bulat >= 0; kosong = 0.' },
      { nama: 'aktif', wajib: false, contoh: 'ya', keterangan: 'ya atau tidak; kosong = ya.' },
    ],
  },
  harga_standar: {
    nama: 'harga_standar',
    judul: 'Harga standar (riwayat)',
    kunci: ['sku', 'berlaku_sejak'],
    kolom: [
      { nama: 'sku', wajib: true, contoh: 'SKU-001', keterangan: 'SKU bahan yang sudah ada.' },
      { nama: 'berlaku_sejak', wajib: true, contoh: '2031-04-01', keterangan: 'YYYY-MM-DD (dibaca 00:00 WIB) atau YYYY-MM-DDTHH:MM:SS+07:00.' },
      { nama: 'harga_rp', wajib: true, contoh: '50', keterangan: 'Rupiah bulat >= 0 per satuan dasar.' },
      { nama: 'alasan', wajib: false, contoh: 'penyesuaian harga', keterangan: 'Catatan; boleh kosong.' },
    ],
  },
  par_gudang: {
    nama: 'par_gudang',
    judul: 'Par dan ideal gudang',
    kunci: ['sku', 'lokasi_id'],
    kolom: [
      { nama: 'sku', wajib: true, contoh: 'SKU-001', keterangan: 'SKU bahan yang sudah ada.' },
      { nama: 'lokasi_id', wajib: true, contoh: 'GB-01', keterangan: 'Lokasi gudang fisik yang sudah ada (bukan DP).' },
      { nama: 'par', wajib: true, contoh: '1000', keterangan: 'Satuan dasar, >= 0, maksimal 3 angka di belakang titik.' },
      { nama: 'ideal', wajib: true, contoh: '2000', keterangan: 'Satuan dasar, >= 0, maksimal 3 angka di belakang titik.' },
      { nama: 'aktif', wajib: false, contoh: 'ya', keterangan: 'ya atau tidak; kosong = ya.' },
    ],
  },
  porsi_breakdown: {
    nama: 'porsi_breakdown',
    judul: 'Porsi breakdown',
    kunci: ['sku_asal', 'sku_hasil'],
    kolom: [
      { nama: 'sku_asal', wajib: true, contoh: 'SKU-010', keterangan: 'SKU bahan asal; semua baris bahan asal yang sama dibaca sebagai satu set.' },
      { nama: 'sku_hasil', wajib: true, contoh: 'SKU-041', keterangan: 'SKU bahan hasil; dimensi harus sama dengan bahan asal.' },
      { nama: 'porsi', wajib: true, contoh: '1', keterangan: 'Lebih dari 0 sampai 1, maksimal 6 angka di belakang titik; jumlah per bahan asal harus tepat 1. Set baru menggantikan seluruh set sebelumnya.' },
    ],
  },
  satuan: {
    nama: 'satuan',
    judul: 'Satuan',
    kunci: ['satuan_id'],
    kolom: [
      { nama: 'satuan_id', wajib: true, contoh: 'ltr', keterangan: 'Kode tetap satuan.' },
      { nama: 'nama', wajib: true, contoh: 'liter', keterangan: 'Nama satuan.' },
      { nama: 'dimensi', wajib: true, contoh: 'volume', keterangan: 'massa, volume, atau hitung; tidak bisa diubah setelah satuan ada.' },
      { nama: 'aktif', wajib: false, contoh: 'ya', keterangan: 'ya atau tidak; kosong = ya.' },
    ],
  },
  lokasi_gudang: {
    nama: 'lokasi_gudang',
    judul: 'Lokasi gudang',
    kunci: ['lokasi_id'],
    kolom: [
      { nama: 'lokasi_id', wajib: true, contoh: 'GB-02', keterangan: 'Kode tetap lokasi.' },
      { nama: 'nama', wajib: true, contoh: 'Gudang Besar 02', keterangan: 'Nama lokasi.' },
      { nama: 'virtual', wajib: false, contoh: 'tidak', keterangan: 'ya untuk lokasi virtual (seperti DP); kosong = tidak. Tidak bisa diubah setelah ada.' },
      { nama: 'aktif', wajib: false, contoh: 'ya', keterangan: 'ya atau tidak; kosong = ya.' },
    ],
  },
  zona: {
    nama: 'zona',
    judul: 'Zona gudang',
    kunci: ['zona_id'],
    kolom: [
      { nama: 'zona_id', wajib: true, contoh: 'Z-BARU', keterangan: 'Kode tetap zona.' },
      { nama: 'lokasi_id', wajib: true, contoh: 'GB-01', keterangan: 'Lokasi gudang fisik yang sudah ada; tidak bisa diubah setelah zona ada.' },
      { nama: 'nama', wajib: true, contoh: 'Zona baru', keterangan: 'Nama zona.' },
      { nama: 'suhu', wajib: true, contoh: 'kering', keterangan: 'kering, dingin, atau beku.' },
      { nama: 'aktif', wajib: false, contoh: 'ya', keterangan: 'ya atau tidak; kosong = ya.' },
    ],
  },
  batas_persetujuan: {
    nama: 'batas_persetujuan',
    judul: 'Batas persetujuan (hanya Owner)',
    kunci: ['kode'],
    kolom: [
      { nama: 'kode', wajib: true, contoh: 'waste', keterangan: 'waste, penyesuaian, opname, po_nominal, atau verifikasi_hari.' },
      { nama: 'nilai', wajib: true, contoh: '500000', keterangan: 'Bilangan bulat >= 0 (Rupiah; hari untuk verifikasi_hari).' },
      { nama: 'aktif', wajib: false, contoh: 'ya', keterangan: 'ya atau tidak; kosong = ya.' },
    ],
  },
};

export function adalahTemplat(nama: string): nama is NamaTemplat {
  return (NAMA_TEMPLAT as readonly string[]).includes(nama);
}

export function spekTemplat(nama: string): SpekTemplat {
  if (!adalahTemplat(nama)) galat('TIDAK_ADA', `templat "${nama}" tidak dikenal; yang tersedia: ${NAMA_TEMPLAT.join(', ')}`);
  return TEMPLAT[nama];
}

/** CSV templat kosong: header + satu baris contoh. */
export function templatKosong(nama: string): string {
  const s = spekTemplat(nama);
  return tulisCsv([s.kolom.map((c) => c.nama), s.kolom.map((c) => c.contoh)]);
}

export interface BarisMentah {
  nomor: number;
  /** Nilai sel (sudah di-trim) per nama kolom; kolom opsional yang tak ada di header = ''. */
  nilai: Record<string, string>;
}

export interface TabelMentah {
  /** Masalah tingkat berkas (header, CSV rusak, kosong, kebanyakan baris). */
  masalahBerkas: Masalah[];
  baris: BarisMentah[];
  /** Baris yang jumlah selnya tidak sama dengan header. */
  rusak: Array<{ nomor: number; alasan: string }>;
}

/** Urai CSV dan cocokkan dengan skema templat. Tidak menyentuh basis data. */
export function bacaTabel(spek: SpekTemplat, csv: string): TabelMentah {
  const hasil: TabelMentah = { masalahBerkas: [], baris: [], rusak: [] };
  let catatan;
  try {
    catatan = uraiCsv(csv);
  } catch (e) {
    if (e instanceof GalatCsv) {
      hasil.masalahBerkas.push({ baris: e.baris, kolom: null, alasan: `CSV tidak sah: ${e.message}` });
      return hasil;
    }
    throw e;
  }
  const kepala = catatan[0];
  if (!kepala) {
    hasil.masalahBerkas.push({ baris: 0, kolom: null, alasan: 'berkas kosong; baris pertama harus header' });
    return hasil;
  }
  const header = kepala.sel.map((h) => h.trim().toLowerCase());
  const dikenal = new Set(spek.kolom.map((c) => c.nama));
  const lihat = new Set<string>();
  for (const h of header) {
    if (!dikenal.has(h)) hasil.masalahBerkas.push({ baris: kepala.nomor, kolom: h, alasan: `kolom "${h}" tidak dikenal; kolom templat ${spek.nama}: ${spek.kolom.map((c) => c.nama).join(', ')}` });
    else if (lihat.has(h)) hasil.masalahBerkas.push({ baris: kepala.nomor, kolom: h, alasan: `kolom "${h}" muncul dua kali` });
    lihat.add(h);
  }
  for (const c of spek.kolom) {
    if (c.wajib && !lihat.has(c.nama)) hasil.masalahBerkas.push({ baris: kepala.nomor, kolom: c.nama, alasan: `kolom wajib "${c.nama}" tidak ada di header` });
  }
  const data = catatan.slice(1);
  if (data.length === 0 && hasil.masalahBerkas.length === 0) hasil.masalahBerkas.push({ baris: kepala.nomor, kolom: null, alasan: 'berkas tidak memuat baris data' });
  if (data.length > MAKS_BARIS) hasil.masalahBerkas.push({ baris: kepala.nomor, kolom: null, alasan: `terlalu banyak baris (${data.length}; maksimal ${MAKS_BARIS} per berkas)` });
  if (hasil.masalahBerkas.length) return hasil;

  for (const b of data) {
    if (b.sel.length !== header.length) {
      hasil.rusak.push({ nomor: b.nomor, alasan: `jumlah kolom ${b.sel.length}, seharusnya ${header.length} (sesuai header)` });
      continue;
    }
    const nilai: Record<string, string> = Object.fromEntries(spek.kolom.map((c) => [c.nama, '']));
    header.forEach((h, i) => {
      nilai[h] = (b.sel[i] ?? '').trim();
    });
    hasil.baris.push({ nomor: b.nomor, nilai });
  }
  return hasil;
}
