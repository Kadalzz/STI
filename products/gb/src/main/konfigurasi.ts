/**
 * Konfigurasi proses GB dari variabel lingkungan (`GB_*`). Semua galat dikumpulkan
 * dan dilaporkan sekaligus (`GalatKonfigurasi`) agar operator tidak memperbaiki satu per satu.
 *
 * Wajib: `GB_DATABASE_URL` (login sebagai `gb_app`). Selebihnya punya bawaan atau opsional.
 * Angka bawaan bertanda [contoh] sampai disahkan.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BATAS_BADAN_BYTE } from '../http/intake.ts';
import { periksaDaftarProksi } from '../web/proksi.ts';

/** Bawaan `GB_DIREKTORI_WEB`: `products/gb/web` bila ada. */
export const DIREKTORI_WEB_BAWAAN = fileURLToPath(new URL('../../web/', import.meta.url));

export type ModeMigrasi = 'nonaktif' | 'otomatis';
/** Penyimpan sesi web: `db` (tabel `sesi_web`, selamat dari restart; bawaan) atau `memori`. */
export type ModeSesi = 'db' | 'memori';

export interface KonfigurasiGb {
  /** Login peran aplikasi `gb_app` (hak minimum). */
  databaseUrl: string;
  /** Login pemilik skema; hanya dipakai untuk migrasi otomatis. */
  databaseUrlPemilik: string | null;
  host: string;
  port: number;
  migrasi: ModeMigrasi;
  /** Alamat dasar intake POS; null = putaran pengantar tidak dinyalakan. */
  posAlamat: string | null;
  /** Token arah GB→POS (ada bila `posAlamat` ada). */
  posTokenKeluar: string | null;
  /** Nama penerima di `kotak_keluar` (bawaan klien: `pos`). */
  posPenerima: string | null;
  posTimeoutMs: number;
  jedaPutaranMs: number;
  jedaRekonsiliasiMs: number;
  /** Layar web statis; bawaan `products/gb/web` bila ada, null = hanya API. */
  direktoriWeb: string | null;
  /** Bucket GB di disk lokal (tanda_batas, epoch, foto); null = tanpa bucket. */
  direktoriBerkas: string | null;
  sesi: ModeSesi;
  /** Atribut `Secure` cookie sesi (bawaan ya; `tidak` hanya untuk HTTP lokal tanpa TLS). */
  cookieAman: boolean;
  /** Pekerja latar menyala di proses ini (bawaan ya; matikan bila beberapa proses web). */
  pekerja: boolean;
  /** Putaran pengantar ke POS di proses ini (bawaan ya bila POS dikonfigurasi); antarproses tetap dikunci pemimpin. */
  pengantar: boolean;
  /** Login menerima hash fixture `contoh$` (uji/dev saja; bawaan tidak). */
  terimaHashContoh: boolean;
  /** IP/CIDR proxy balik tepercaya untuk `X-Forwarded-For` (bawaan kosong = abaikan header). */
  proksiTepercaya: string[];
  /** Batas kegagalan login per (IP, pengguna) dan per IP; jendela geser (ms). Per proses (memori). */
  lajuLoginMaks: number;
  lajuIpMaks: number;
  lajuJendelaMs: number;
  jedaPekerjaMs: number;
  batasBadanByte: number;
  /** Ukuran maksimum kolam koneksi. */
  kolamMaks: number;
  /** Batas satu pernyataan SQL [contoh]: 30 s. */
  batasQueryMs: number;
  /** Waktu tunggu shutdown anggun sebelum koneksi dipaksa tutup [contoh]: 10 s. */
  batasShutdownMs: number;
}

export class GalatKonfigurasi extends Error {
  constructor(readonly masalah: readonly string[]) {
    super(`konfigurasi GB tidak valid:\n${masalah.map((m) => `  - ${m}`).join('\n')}`);
    this.name = 'GalatKonfigurasi';
  }
}

type Lingkungan = Readonly<Record<string, string | undefined>>;

function teks(env: Lingkungan, nama: string): string | null {
  const v = env[nama]?.trim();
  return v ? v : null;
}

function bilangan(env: Lingkungan, nama: string, bawaan: number, min: number, maks: number, masalah: string[]): number {
  const v = teks(env, nama);
  if (v === null) return bawaan;
  if (!/^\d+$/.test(v) || Number(v) < min || Number(v) > maks) {
    masalah.push(`${nama} harus bilangan bulat ${min}..${maks}, bukan "${v}"`);
    return bawaan;
  }
  return Number(v);
}

function url(env: Lingkungan, nama: string, protokol: readonly string[], masalah: string[]): string | null {
  const v = teks(env, nama);
  if (v === null) return null;
  try {
    const u = new URL(v);
    if (!protokol.includes(u.protocol)) throw new Error('protokol');
    return v;
  } catch {
    masalah.push(`${nama} bukan URL ${protokol.map((p) => `${p}//`).join(' atau ')} yang sah`);
    return null;
  }
}

export function bacaKonfigurasi(env: Lingkungan = process.env): KonfigurasiGb {
  const masalah: string[] = [];
  const databaseUrl = url(env, 'GB_DATABASE_URL', ['postgres:', 'postgresql:'], masalah);
  if (teks(env, 'GB_DATABASE_URL') === null) masalah.push('GB_DATABASE_URL wajib diisi (login peran gb_app)');
  const databaseUrlPemilik = url(env, 'GB_DATABASE_URL_PEMILIK', ['postgres:', 'postgresql:'], masalah);

  const modeMentah = teks(env, 'GB_MIGRASI') ?? 'nonaktif';
  if (modeMentah !== 'nonaktif' && modeMentah !== 'otomatis') masalah.push(`GB_MIGRASI harus "nonaktif" atau "otomatis", bukan "${modeMentah}"`);
  const migrasi: ModeMigrasi = modeMentah === 'otomatis' ? 'otomatis' : 'nonaktif';
  if (migrasi === 'otomatis' && databaseUrlPemilik === null && teks(env, 'GB_DATABASE_URL_PEMILIK') === null) {
    masalah.push('GB_MIGRASI=otomatis butuh GB_DATABASE_URL_PEMILIK (gb_app tidak boleh mengubah skema)');
  }

  const sesiMentah = teks(env, 'GB_SESI') ?? 'db';
  if (sesiMentah !== 'db' && sesiMentah !== 'memori') masalah.push(`GB_SESI harus "db" atau "memori", bukan "${sesiMentah}"`);
  const yaTidak = (nama: string, bawaan: boolean): boolean => {
    const v = teks(env, nama);
    if (v === null) return bawaan;
    if (v !== 'ya' && v !== 'tidak') masalah.push(`${nama} harus "ya" atau "tidak", bukan "${v}"`);
    return v === 'ya';
  };

  const proksiTepercaya = (teks(env, 'GB_PROXY_TEPERCAYA') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const proksiSalah = periksaDaftarProksi(proksiTepercaya);
  if (proksiSalah.length) masalah.push(`GB_PROXY_TEPERCAYA berisi bukan IP/CIDR IPv4: ${proksiSalah.join(', ')}`);

  const posAlamat = url(env, 'GB_POS_ALAMAT', ['http:', 'https:'], masalah);
  const posTokenKeluar = teks(env, 'GB_POS_TOKEN_KELUAR');
  if (teks(env, 'GB_POS_ALAMAT') !== null && posTokenKeluar === null) masalah.push('GB_POS_ALAMAT butuh GB_POS_TOKEN_KELUAR');
  if (teks(env, 'GB_POS_ALAMAT') === null && posTokenKeluar !== null) masalah.push('GB_POS_TOKEN_KELUAR tanpa GB_POS_ALAMAT');

  const hasil: KonfigurasiGb = {
    databaseUrl: databaseUrl ?? '',
    databaseUrlPemilik,
    host: teks(env, 'GB_HOST') ?? '127.0.0.1',
    port: bilangan(env, 'GB_PORT', 8080, 0, 65535, masalah),
    migrasi,
    posAlamat,
    posTokenKeluar,
    posPenerima: teks(env, 'GB_POS_PENERIMA'),
    posTimeoutMs: bilangan(env, 'GB_POS_TIMEOUT_MS', 10_000, 100, 600_000, masalah),
    jedaPutaranMs: bilangan(env, 'GB_PUTARAN_JEDA_MS', 1000, 10, 3_600_000, masalah),
    jedaRekonsiliasiMs: bilangan(env, 'GB_REKONSILIASI_JEDA_MS', 300_000, 1000, 86_400_000, masalah),
    direktoriWeb: teks(env, 'GB_DIREKTORI_WEB') ?? (existsSync(DIREKTORI_WEB_BAWAAN) ? DIREKTORI_WEB_BAWAAN : null),
    direktoriBerkas: teks(env, 'GB_DIREKTORI_BERKAS'),
    sesi: sesiMentah === 'memori' ? 'memori' : 'db',
    cookieAman: yaTidak('GB_COOKIE_AMAN', true),
    pekerja: yaTidak('GB_PEKERJA', true),
    pengantar: yaTidak('GB_PENGANTAR', true),
    terimaHashContoh: yaTidak('GB_TERIMA_HASH_CONTOH', false),
    proksiTepercaya,
    lajuLoginMaks: bilangan(env, 'GB_LAJU_LOGIN_MAKS', 5, 1, 1000, masalah),
    lajuIpMaks: bilangan(env, 'GB_LAJU_IP_MAKS', 20, 1, 100_000, masalah),
    lajuJendelaMs: bilangan(env, 'GB_LAJU_JENDELA_MS', 900_000, 1000, 86_400_000, masalah),
    jedaPekerjaMs: bilangan(env, 'GB_PEKERJA_JEDA_MS', 1000, 10, 3_600_000, masalah),
    batasBadanByte: bilangan(env, 'GB_BATAS_BADAN_BYTE', BATAS_BADAN_BYTE, 1024, 64 * 1024 * 1024, masalah),
    // ≥ 2: satu permintaan memegang satu klien sementara penyimpan sesi DB meminjam klien kedua
    kolamMaks: bilangan(env, 'GB_KOLAM_MAKS', 10, 2, 200, masalah),
    batasQueryMs: bilangan(env, 'GB_BATAS_QUERY_MS', 30_000, 100, 3_600_000, masalah),
    batasShutdownMs: bilangan(env, 'GB_BATAS_SHUTDOWN_MS', 10_000, 0, 600_000, masalah),
  };
  if (masalah.length > 0) throw new GalatKonfigurasi(masalah);
  return hasil;
}
