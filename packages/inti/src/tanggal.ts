/**
 * Waktu disimpan UTC (timestamptz). Tanggal bisnis = tanggal kalender WIB
 * (UTC+7, tanpa DST, tanpa cut-off; V2 5.8, GB-RINCI 4.6).
 */
export type TanggalBisnis = string & { readonly __tanggal: unique symbol };

const OFFSET_WIB_MS = 7 * 60 * 60 * 1000;
const POLA_TANGGAL = /^(\d{4})-(\d{2})-(\d{2})$/;

export function tanggal(teks: string): TanggalBisnis {
  const m = POLA_TANGGAL.exec(teks);
  if (!m) throw new RangeError(`bukan tanggal YYYY-MM-DD: ${teks}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.toISOString().slice(0, 10) !== teks) throw new RangeError(`tanggal tidak sah: ${teks}`);
  return teks as TanggalBisnis;
}

/** Instan UTC → tanggal kalender WIB. */
export function tanggalBisnisWib(saat: Date): TanggalBisnis {
  if (Number.isNaN(saat.getTime())) throw new RangeError('waktu tidak sah');
  return new Date(saat.getTime() + OFFSET_WIB_MS).toISOString().slice(0, 10) as TanggalBisnis;
}

/** 00:00 WIB pada tanggal bisnis → instan UTC. */
export function awalHariWib(t: TanggalBisnis): Date {
  return new Date(Date.parse(`${t}T00:00:00Z`) - OFFSET_WIB_MS);
}

export function tambahHari(t: TanggalBisnis, hari: number): TanggalBisnis {
  const d = new Date(Date.parse(`${t}T00:00:00Z`) + hari * 86_400_000);
  return d.toISOString().slice(0, 10) as TanggalBisnis;
}

export interface PeriodeStok {
  /** `YYYY-MM` = bulan tanggal akhir. */
  readonly periode: string;
  readonly mulai: TanggalBisnis;
  readonly akhir: TanggalBisnis;
}

function dua(n: number): string {
  return String(n).padStart(2, '0');
}

/** Periode stok 26-25 (K19): tanggal 26 bulan sebelumnya s.d. tanggal 25. */
export function periodeStok(t: TanggalBisnis): PeriodeStok {
  const [th, bl, hr] = t.split('-').map(Number) as [number, number, number];
  let tahun = th;
  let bulan = bl;
  if (hr > 25) {
    bulan += 1;
    if (bulan > 12) {
      bulan = 1;
      tahun += 1;
    }
  }
  const akhir = tanggal(`${tahun}-${dua(bulan)}-25`);
  const tahunSebelum = bulan === 1 ? tahun - 1 : tahun;
  const bulanSebelum = bulan === 1 ? 12 : bulan - 1;
  const mulai = tanggal(`${tahunSebelum}-${dua(bulanSebelum)}-26`);
  return { periode: akhir.slice(0, 7), mulai, akhir };
}
