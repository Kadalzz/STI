/**
 * Pembatas laju kegagalan login/ganti sandi (per IP + nama pengguna), jendela geser
 * di memori proses. Hanya KEGAGALAN yang dihitung; sukses menghapus hitungan kunci itu.
 * Bawaan [contoh]: 5 kegagalan per 15 menit. Memori dibatasi: kunci yang semua
 * catatannya keluar jendela dibuang saat disapu.
 */
export interface OpsiLaju {
  maks: number;
  jendelaMs: number;
}

export const LAJU_BAWAAN: OpsiLaju = { maks: 5, jendelaMs: 15 * 60_000 };
/** Per IP lintas pengguna (penyemprotan sandi) [contoh]: 20 kegagalan per 15 menit. */
export const LAJU_IP_BAWAAN: OpsiLaju = { maks: 20, jendelaMs: 15 * 60_000 };

export class PembatasLaju {
  private readonly catatan = new Map<string, number[]>();
  private sapuBerikut = 0;
  constructor(private readonly o: OpsiLaju = LAJU_BAWAAN) {}

  private segar(kunci: string, kini: number): number[] {
    const ada = (this.catatan.get(kunci) ?? []).filter((t) => t > kini - this.o.jendelaMs);
    if (ada.length) this.catatan.set(kunci, ada);
    else this.catatan.delete(kunci);
    return ada;
  }

  /** null = boleh mencoba; selain itu detik sampai percobaan berikut diizinkan. */
  tertahan(kunci: string, kini: number): number | null {
    const ada = this.segar(kunci, kini);
    if (ada.length < this.o.maks) return null;
    return Math.max(1, Math.ceil((ada[ada.length - this.o.maks]! + this.o.jendelaMs - kini) / 1000));
  }

  /**
   * Reservasi atomik (tanpa await): tertahan → detik tunggu; selain itu catat satu percobaan
   * SEKARANG (dihitung gagal sampai `sukses`/`lepas`) dan kembalikan null.
   */
  coba(kunci: string, kini: number): number | null {
    const d = this.tertahan(kunci, kini);
    if (d !== null) return d;
    this.gagal(kunci, kini);
    return null;
  }

  /** Batalkan satu reservasi (galat yang bukan kegagalan autentikasi). */
  lepas(kunci: string, cap: number): void {
    const ada = this.catatan.get(kunci);
    if (!ada) return;
    const i = ada.lastIndexOf(cap);
    if (i >= 0) ada.splice(i, 1);
    if (!ada.length) this.catatan.delete(kunci);
  }

  gagal(kunci: string, kini: number): void {
    if (kini >= this.sapuBerikut) {
      for (const k of [...this.catatan.keys()]) this.segar(k, kini);
      this.sapuBerikut = kini + this.o.jendelaMs;
    }
    this.catatan.set(kunci, [...this.segar(kunci, kini), kini]);
  }

  sukses(kunci: string): void {
    this.catatan.delete(kunci);
  }

  get ukuran(): number {
    return this.catatan.size;
  }
}
