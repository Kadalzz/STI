/** Kode galat intake (GB-RINCI 5.a) dengan status HTTP. */
export const GALAT_INTAKE = {
  BENTUK_RUSAK: 400,
  TOKEN: 401,
  PENGIRIM: 403,
  KONFLIK_ISI: 409,
  TERLALU_BESAR: 413,
  JENIS_TIDAK_DIKENAL: 422,
  VERSI_MAYOR: 422,
  PEMULIHAN: 503,
} as const;
export type KodeGalatIntake = keyof typeof GALAT_INTAKE;

/** Kode web GB (GB-RINCI 5.d) dengan status HTTP. */
export const GALAT_WEB = {
  BENTUK_RUSAK: 400,
  ALASAN_WAJIB: 400,
  SESI: 401,
  IZIN: 403,
  PEMBUAT_SAMA: 403,
  TIDAK_ADA: 404,
  KONFLIK_ISI: 409,
  STATUS_TIDAK_SAH: 409,
  SUDAH_DIBALIK: 409,
  STOK_KURANG: 422,
  TANGGAL_TERKUNCI: 422,
  TANGGAL_TIDAK_SAH: 422,
  LOT_KEDALUWARSA: 422,
  INDUK_NONAKTIF: 422,
  KONVERSI_TIDAK_ADA: 422,
  HARGA_TIDAK_ADA: 422,
  MELEBIHI_SISA: 422,
  FOTO_TERTUNDA: 201,
  /** Terlalu banyak kegagalan login/ganti sandi dalam jendela waktu (per IP + pengguna). */
  TERLALU_SERING: 429,
  COBA_LAGI: 503,
  PEMULIHAN: 503,
} as const;
export type KodeGalatWeb = keyof typeof GALAT_WEB;
