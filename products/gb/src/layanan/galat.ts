import { GALAT_INTAKE, GALAT_WEB, type KodeGalatIntake, type KodeGalatWeb } from '@sti/kontrak-dokumen';

export type KodeGalat = KodeGalatWeb | KodeGalatIntake;

/** Galat layanan bernama kode `kontrak-dokumen` (GB-RINCI 5.a, 5.d). */
export class GalatLayanan extends Error {
  readonly status: number;
  constructor(
    readonly kode: KodeGalat,
    pesan?: string,
    readonly detail?: Record<string, unknown>,
  ) {
    super(pesan ?? kode);
    this.status = (GALAT_WEB as Record<string, number>)[kode] ?? (GALAT_INTAKE as Record<string, number>)[kode] ?? 500;
  }
}

export function galat(kode: KodeGalat, pesan?: string, detail?: Record<string, unknown>): never {
  throw new GalatLayanan(kode, pesan, detail);
}

interface GalatPg {
  code?: string;
  constraint?: string;
  message?: string;
}

/** Galat PostgreSQL yang punya arti bisnis → kode layanan; selain itu null. */
export function petakanGalatPg(e: unknown): GalatLayanan | null {
  const g = e as GalatPg;
  if (g?.code === '23514' && (g.constraint === 'saldo_lot_tidak_negatif' || /saldo_lot_tidak_negatif/.test(g.message ?? ''))) {
    return new GalatLayanan('STOK_KURANG', 'saldo lot tidak cukup (M2)');
  }
  if (g?.code === '23505' && /dokumen_satu_pembalik/.test(`${g.constraint ?? ''} ${g.message ?? ''}`)) {
    return new GalatLayanan('SUDAH_DIBALIK');
  }
  if (g?.code === '40P01') return new GalatLayanan('COBA_LAGI', 'deadlock berulang');
  return null;
}
