/**
 * Titik sambung rumus R1-R17 (GB-RINCI 8). Antarmuka bernama + implementasi
 * stub deterministik [contoh]. Fungsi murni (tanpa I/O), dipanggil di dalam
 * transaksi simpan. Nilai bisnis BELUM ditetapkan: uji hanya mengunci invarian.
 * Kuantitas = string desimal numeric(18,3); Rupiah = bigint.
 */
import { bagiSebanding, bandingkan, kali, rupiah, tambah, tanggal as keTanggal, tambahHari, urai, konversiSatuan, bulatkanMasukan, type BarisKonversi, type Rupiah, type TanggalBisnis } from '@sti/inti';

const NOL = '0.000';
const min = (a: string, b: string) => (bandingkan(a, b) <= 0 ? a : b);
const kurang = (a: string, b: string) => tambah(a, `-${b}`.replace('--', ''));

/** Bagian bilangan bulat (dibulatkan setengah menjauhi nol) dari desimal. */
function keRupiah(desimal: string): Rupiah {
  return rupiah(kali(desimal, '1', 0));
}

// ---------------- R1, R2 ----------------
export interface HargaVersi {
  readonly versi: number;
  readonly berlaku_sejak: Date;
  readonly harga_rp: bigint;
}

/** R2 `nilai_mutasi` [contoh]: jumlah × harga per satuan dasar, dibulatkan ke rupiah. Fakta saat kejadian. */
export function nilaiMutasi(jumlah: string, hargaRp: bigint): Rupiah {
  return keRupiah(kali(jumlah, hargaRp.toString(), 3));
}

/** R1 `nilai_penerimaan` [contoh]: nilai_stok = R2; selisih = faktur − nilai_stok (nilai_stok + selisih = faktur). */
export function nilaiPenerimaan(jumlahDasar: string, hargaRp: bigint, hargaFakturRp: bigint): { nilai_stok_rp: Rupiah; selisih_harga_rp: Rupiah } {
  const nilai = nilaiMutasi(jumlahDasar, hargaRp);
  return { nilai_stok_rp: nilai, selisih_harga_rp: rupiah(hargaFakturRp - nilai) };
}

// ---------------- R3, R4 ----------------
export class HargaTidakAda extends Error {
  readonly kode = 'HARGA_TIDAK_ADA';
}

/** R3 `harga_standar_efektif` [contoh]: versi dengan `berlaku_sejak` terbesar ≤ waktu; seri → versi terbesar. */
export function hargaStandarEfektif(waktu: Date, daftar: readonly HargaVersi[]): HargaVersi {
  let pilih: HargaVersi | undefined;
  for (const h of daftar) {
    if (h.berlaku_sejak.getTime() > waktu.getTime()) continue;
    if (!pilih || h.berlaku_sejak > pilih.berlaku_sejak || (h.berlaku_sejak.getTime() === pilih.berlaku_sejak.getTime() && h.versi > pilih.versi)) pilih = h;
  }
  if (!pilih) throw new HargaTidakAda('harga standar efektif tidak ada');
  return pilih;
}

/** R4 `nilai_informatif` [contoh]: Σ saldo × harga efektif hari ini, per bahan. Hanya laporan. */
export function nilaiInformatif(saldo: ReadonlyArray<{ bahan_id: string; jumlah: string }>, harga: ReadonlyMap<string, readonly HargaVersi[]>, saat: Date): Map<string, Rupiah> {
  const hasil = new Map<string, Rupiah>();
  for (const s of saldo) {
    const h = hargaStandarEfektif(saat, harga.get(s.bahan_id) ?? []);
    hasil.set(s.bahan_id, rupiah((hasil.get(s.bahan_id) ?? 0n) + nilaiMutasi(s.jumlah, h.harga_rp)));
  }
  return hasil;
}

// ---------------- R5, R5b ----------------
export interface LotSaldo {
  readonly lot_id: string;
  readonly kedaluwarsa: string | null;
  readonly masuk_pada: string;
  readonly saldo: string;
}
export type ModePilih = 'kirim' | 'waste';

function urutKirim(a: LotSaldo, b: LotSaldo): number {
  if (a.kedaluwarsa !== b.kedaluwarsa) {
    if (a.kedaluwarsa === null) return 1;
    if (b.kedaluwarsa === null) return -1;
    return a.kedaluwarsa < b.kedaluwarsa ? -1 : 1;
  }
  if (a.masuk_pada !== b.masuk_pada) return a.masuk_pada < b.masuk_pada ? -1 : 1;
  return a.lot_id < b.lot_id ? -1 : a.lot_id > b.lot_id ? 1 : 0;
}

/**
 * R5 `pilih_lot` (GB-RINCI 4.2). Kontrak perilaku tetap; aturan [usulan]:
 * mode kirim: kedaluwarsa terdekat dulu, tanpa kedaluwarsa terakhir, lot dengan
 * kedaluwarsa ≤ tanggal tidak pernah dipilih; mode waste: lot lewat dulu (paling
 * lama lewat dulu), lalu urutan mode kirim. Pemecah seri (kedaluwarsa, masuk_pada, lot_id).
 */
export function pilihLot(lot: readonly LotSaldo[], jumlah: string, tanggalBisnis: string, mode: ModePilih): { pilihan: Array<{ lot_id: string; jumlah: string }>; kurang: string } {
  const lewat = (l: LotSaldo) => l.kedaluwarsa !== null && l.kedaluwarsa <= tanggalBisnis;
  const ada = lot.filter((l) => bandingkan(l.saldo, NOL) > 0);
  const urut = mode === 'kirim'
    ? ada.filter((l) => !lewat(l)).sort(urutKirim)
    : [...ada.filter(lewat).sort(urutKirim), ...ada.filter((l) => !lewat(l)).sort(urutKirim)];
  let sisa = tambah(jumlah, NOL);
  const pilihan: Array<{ lot_id: string; jumlah: string }> = [];
  for (const l of urut) {
    if (bandingkan(sisa, NOL) <= 0) break;
    const ambil = min(sisa, tambah(l.saldo, NOL));
    pilihan.push({ lot_id: l.lot_id, jumlah: ambil });
    sisa = kurang(sisa, ambil);
  }
  return { pilihan, kurang: sisa };
}

/**
 * R5b `bagi_terima_ke_lot` [contoh, GB-RINCI 11.1 no. 6]: isi baris kiriman
 * berurutan (urut baris = FEFO); kekurangan jatuh ke lot terakhir. Σ = diterapkan; per lot ≤ sisa.
 */
export function bagiTerimaKeLot(baris: ReadonlyArray<{ lot_id: string; sisa: string }>, diterapkan: string): Array<{ lot_id: string; jumlah: string }> {
  let sisa = tambah(diterapkan, NOL);
  return baris.map((b) => {
    const ambil = bandingkan(sisa, NOL) > 0 ? min(sisa, tambah(b.sisa, NOL)) : NOL;
    sisa = kurang(sisa, ambil);
    return { lot_id: b.lot_id, jumlah: ambil };
  });
}

// ---------------- R6, R7, R8 ----------------
/** R6 `bagi_biaya_breakdown` [contoh]: Σ = asal tepat rupiah; bobot = porsi, tanpa porsi = rata. */
export function bagiBiayaBreakdown(nilaiAsalRp: bigint, hasil: ReadonlyArray<{ bahan_hasil_id: string; porsi: string | null }>): Rupiah[] {
  const bobot = hasil.map((h) => (h.porsi === null ? 1_000_000n : urai(kali(h.porsi, '1000000', 0)).nilai));
  return bagiSebanding(rupiah(nilaiAsalRp), bobot.every((b) => b > 0n) ? bobot : hasil.map(() => 1n));
}

/** R7 `kedaluwarsa_hasil` [usulan]: = kedaluwarsa asal terdekat (≤ asal); asal tanpa kedaluwarsa → tanggal + 3 hari [contoh]. */
export function kedaluwarsaHasil(kedaluwarsaAsal: readonly (string | null)[], tanggalBisnis: string): string {
  const ada = kedaluwarsaAsal.filter((k): k is string => k !== null).sort();
  return ada[0] ?? tambahHari(keTanggal(tanggalBisnis), 3);
}

/** R8 `susut_wajar` [contoh]: susut = asal − Σ hasil (≥ 0); persen dua desimal; wajar ≤ 10%. */
export function susutWajar(asal: string, jumlahHasil: string): { susut: string; persen: string; wajar: boolean } {
  const susut = kurang(asal, jumlahHasil);
  if (bandingkan(susut, NOL) < 0) throw new RangeError('Σ hasil melebihi asal');
  const p = urai(kali(susut, '100', 6));
  const a = urai(tambah(asal, NOL, 6));
  const persen = (Number(p.nilai) / Number(a.nilai)).toFixed(2);
  return { susut, persen, wajar: Number(persen) <= 10 };
}

// ---------------- R9, R10 ----------------
export type LevelSetuju = 'tidak' | 'KG' | 'OW';
/** R9 `perlu_persetujuan` [contoh]: nilai ≤ batas → tidak; ≤ 2× batas → KG; di atas → OW. Monoton. */
export function perluPersetujuan(kode: string, nilai: bigint, batas: bigint): LevelSetuju {
  void kode;
  if (nilai <= batas) return 'tidak';
  if (nilai <= batas * 2n) return 'KG';
  return 'OW';
}

/** R10 `po_perlu_owner` [contoh]: total > batas. Monoton. */
export function poPerluOwner(totalRp: bigint, batas: bigint): boolean {
  return totalRp > batas;
}

// ---------------- R11, R12 (inti) ----------------
export function bulatkanMasukanLayar(jumlahLayar: string, satuanId: string, konversi: readonly BarisKonversi[]): string {
  return bulatkanMasukan(jumlahLayar, satuanId, konversi);
}
export const konversiKeDasar = konversiSatuan;

// ---------------- R13 - R17 ----------------
/** R13 `saran_po` [contoh]: max(0, ideal − saldo tersedia − PO terbuka) bila saldo ≤ par; selain itu 0. */
export function saranPo(par: string, ideal: string, saldoTersedia: string, poTerbuka: string): string {
  if (bandingkan(saldoTersedia, par) > 0) return NOL;
  const s = kurang(kurang(ideal, saldoTersedia), poTerbuka);
  return bandingkan(s, NOL) > 0 ? s : NOL;
}

/** R14 `batas_waktu_terima` [usulan]: dikirim_pada + 24 jam. */
export function batasWaktuTerima(dikirimPada: Date): Date {
  return new Date(dikirimPada.getTime() + 24 * 3_600_000);
}

/** R15 `umur_verifikasi` [contoh]: hari penuh sejak selisih. Monoton. */
export function umurVerifikasi(sejak: Date, sekarang: Date): number {
  return Math.max(0, Math.floor((sekarang.getTime() - sejak.getTime()) / 86_400_000));
}

/** R16 `isi_ringkasan_harian` [contoh]: jumlah dokumen per jenis + Σ mutasi per jenis mutasi; deterministik (kunci terurut). */
export function isiRingkasanHarian(
  tanggalBisnis: string,
  dokumen: ReadonlyArray<{ jenis: string }>,
  mutasi: ReadonlyArray<{ jenis_mutasi: string; jumlah: string }>,
): Record<string, unknown> {
  const dok: Record<string, number> = {};
  for (const d of dokumen) dok[d.jenis] = (dok[d.jenis] ?? 0) + 1;
  const mut: Record<string, string> = {};
  for (const m of mutasi) mut[m.jenis_mutasi] = tambah(mut[m.jenis_mutasi] ?? NOL, m.jumlah);
  const urut = <T>(o: Record<string, T>) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k] as T]));
  return { tanggal_bisnis: tanggalBisnis, dokumen: urut(dok), mutasi: urut(mut) };
}

export type StatusKedaluwarsa = 'aman' | 'mendekati' | 'lewat';
/** R17 `status_kedaluwarsa` [contoh]: lewat bila ≤ tanggal; mendekati bila ≤ tanggal + 3 hari. */
export function statusKedaluwarsa(kedaluwarsa: string | null, tanggalBisnis: string): StatusKedaluwarsa {
  if (kedaluwarsa === null) return 'aman';
  if (kedaluwarsa <= tanggalBisnis) return 'lewat';
  if (kedaluwarsa <= tambahHari(keTanggal(tanggalBisnis), 3)) return 'mendekati';
  return 'aman';
}

export type { TanggalBisnis };
