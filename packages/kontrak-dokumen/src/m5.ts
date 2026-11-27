import type { JenisDokumenGb, JenisMutasiGb } from './jenis.ts';

/**
 * M5 (GB-RINCI 4.1): jenis mutasi yang boleh ditulis per jenis dokumen.
 * Pembalik memakai jenis mutasi yang sama dengan tanda berlawanan.
 * `verifikasi_selisih` → `dalam_perjalanan` (diterima) atau `penyesuaian`
 * (tulis lepas) [ADR, GB-RINCI 11.1 no. 1].
 */
export const M5: Readonly<Record<JenisDokumenGb, readonly JenisMutasiGb[]>> = {
  bahan: [],
  vendor: [],
  harga_standar: [],
  outlet: [],
  usulan_data: [],
  permintaan: [],
  keputusan_permintaan: [],
  kiriman: ['kirim_keluar', 'dalam_perjalanan'],
  terima_kiriman: ['dalam_perjalanan'],
  retur: [],
  terima_retur: ['retur_masuk'],
  po: [],
  penerimaan: ['penerimaan'],
  breakdown: ['breakdown_keluar', 'breakdown_masuk'],
  waste: ['waste'],
  penyesuaian: ['penyesuaian'],
  opname: ['opname_adj'],
  saldo_awal: ['saldo_awal'],
  verifikasi_selisih: ['dalam_perjalanan', 'penyesuaian'],
  keluar_manual: ['kirim_keluar'],
};

/** Pasangan (jenis dokumen, jenis mutasi) yang sah, urut stabil. */
export function pasanganM5(): Array<readonly [JenisDokumenGb, JenisMutasiGb]> {
  return (Object.entries(M5) as Array<[JenisDokumenGb, readonly JenisMutasiGb[]]>)
    .flatMap(([d, ms]) => ms.map((m) => [d, m] as const))
    .sort((a, b) => (a[0] + '/' + a[1]).localeCompare(b[0] + '/' + b[1]));
}
