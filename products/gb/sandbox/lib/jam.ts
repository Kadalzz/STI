/** Jam simulasi: berjalan sebesar waktu nyata sejak `awal`, bisa dimajukan atau diatur (X2: "2 jam" tanpa menunggu). */
export class JamSim {
  private jangkar: number;
  private dasar: number;

  constructor(awalIso: string) {
    this.dasar = Date.parse(awalIso);
    this.jangkar = Date.now();
  }

  sekarang(): Date {
    return new Date(this.dasar + (Date.now() - this.jangkar));
  }

  atur(iso: string): void {
    const t = Date.parse(iso);
    if (Number.isNaN(t)) throw new Error(`waktu tidak sah: ${iso}`);
    this.dasar = t;
    this.jangkar = Date.now();
  }

  majukan(ms: number): Date {
    this.dasar = this.sekarang().getTime() + ms;
    this.jangkar = Date.now();
    return this.sekarang();
  }

  /** Fungsi jam untuk `Konteks.jam`. */
  readonly jam = (): Date => this.sekarang();
}

/** Tanggal bisnis (WIB, UTC+7) dari satu waktu. */
export function tanggalWib(d: Date): string {
  return new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}
