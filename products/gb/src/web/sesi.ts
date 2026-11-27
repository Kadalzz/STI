/**
 * Sesi cookie web GB (GB-RINCI 5.d). Token acak 32 byte di cookie HttpOnly
 * SameSite=Strict; penyimpan hanya memegang sha256 token (bocor memori ≠ token
 * terpakai). `PenyimpanSesi` bisa diganti (mis. tabel) tanpa mengubah router.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '../db/db.ts';

export interface DataSesi {
  pengguna_id: string;
  /** ms epoch. */
  dibuat_pada: number;
  kedaluwarsa_pada: number;
}

export interface PenyimpanSesi {
  /** `db` (opsional) = koneksi permintaan yang sedang dipegang (hindari pinjam klien kolam kedua). */
  simpan(kunci: string, s: DataSesi, db?: Db): Promise<void>;
  /** Sesi kedaluwarsa atau tidak ada → null. */
  ambil(kunci: string): Promise<DataSesi | null>;
  hapus(kunci: string, db?: Db): Promise<void>;
  /** Cabut semua sesi pengguna kecuali `kunci` (ganti sandi: sesi yang dipakai tetap). Kembalikan jumlah yang dicabut. */
  cabutSemuaKecuali(pengguna_id: string, kunci: string | null, tx?: Db): Promise<number>;
}

export class PenyimpanSesiMemori implements PenyimpanSesi {
  readonly isi = new Map<string, DataSesi>();
  constructor(private readonly jam: () => number = Date.now) {}

  async simpan(kunci: string, s: DataSesi): Promise<void> {
    const kini = this.jam();
    for (const [k, v] of this.isi) if (v.kedaluwarsa_pada <= kini) this.isi.delete(k);
    this.isi.set(kunci, s);
  }

  async ambil(kunci: string): Promise<DataSesi | null> {
    const s = this.isi.get(kunci);
    if (!s) return null;
    if (s.kedaluwarsa_pada <= this.jam()) {
      this.isi.delete(kunci);
      return null;
    }
    return s;
  }

  async hapus(kunci: string): Promise<void> {
    this.isi.delete(kunci);
  }

  /**
   * `tx` diabaikan dengan sengaja: penyimpan memori (dev/uji, satu proses) mencabut SEKETIKA, sebelum
   * tx pemanggil commit. Bila tx lalu gagal, sesi sudah hilang (arah aman: pengguna masuk ulang), tidak
   * pernah sebaliknya. Produksi memakai `PenyimpanSesiDb` (`GB_SESI=db`) yang ikut tx.
   */
  async cabutSemuaKecuali(pengguna_id: string, kunci: string | null): Promise<number> {
    let n = 0;
    for (const [k, v] of this.isi) {
      if (v.pengguna_id === pengguna_id && k !== kunci) {
        this.isi.delete(k);
        n++;
      }
    }
    return n;
  }
}

/**
 * Sesi di tabel `gb.sesi_web` (migrasi 0010): selamat dari restart proses dan berbagi
 * antar-proses. Kunci = sha256 token. Baris kedaluwarsa tidak pernah dibaca dan
 * dibersihkan pekerja (`bersihkanSesi`, src/pekerja/tugas.ts).
 */
export class PenyimpanSesiDb implements PenyimpanSesi {
  constructor(private readonly db: Db, private readonly jam: () => number = Date.now) {}

  async simpan(kunci: string, s: DataSesi, db?: Db): Promise<void> {
    await (db ?? this.db).query('INSERT INTO gb.sesi_web (kunci, pengguna_id, dibuat_pada, kedaluwarsa_pada) VALUES ($1, $2, $3, $4)', [
      kunci, s.pengguna_id, new Date(s.dibuat_pada), new Date(s.kedaluwarsa_pada)]);
  }

  async ambil(kunci: string): Promise<DataSesi | null> {
    const r = (await this.db.query<{ pengguna_id: string; dibuat_pada: Date; kedaluwarsa_pada: Date }>(
      'SELECT pengguna_id, dibuat_pada, kedaluwarsa_pada FROM gb.sesi_web WHERE kunci = $1 AND kedaluwarsa_pada > $2', [kunci, new Date(this.jam())])).rows[0];
    return r ? { pengguna_id: r.pengguna_id, dibuat_pada: new Date(r.dibuat_pada).getTime(), kedaluwarsa_pada: new Date(r.kedaluwarsa_pada).getTime() } : null;
  }

  async hapus(kunci: string, db?: Db): Promise<void> {
    await (db ?? this.db).query('DELETE FROM gb.sesi_web WHERE kunci = $1', [kunci]);
  }

  /** `tx` (opsional) = transaksi pemanggil: pencabutan ikut commit/rollback perubahan sandi. */
  async cabutSemuaKecuali(pengguna_id: string, kunci: string | null, tx?: Db): Promise<number> {
    const r = await (tx ?? this.db).query('DELETE FROM gb.sesi_web WHERE pengguna_id = $1 AND kunci IS DISTINCT FROM $2 RETURNING kunci', [pengguna_id, kunci]);
    return r.rows.length;
  }
}

export const NAMA_COOKIE = 'gb_sesi';
/** Umur sesi [contoh]: 12 jam. */
export const UMUR_SESI_DETIK = 12 * 60 * 60;

export const tokenBaru = (): string => randomBytes(32).toString('base64url');
export const kunciToken = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

export function bacaCookie(header: string | undefined, nama: string): string | undefined {
  if (!header) return undefined;
  for (const bagian of header.split(';')) {
    const i = bagian.indexOf('=');
    if (i > 0 && bagian.slice(0, i).trim() === nama) return bagian.slice(i + 1).trim();
  }
  return undefined;
}

export function cookieSesi(token: string, umurDetik: number, aman: boolean): string {
  return `${NAMA_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${umurDetik}${aman ? '; Secure' : ''}`;
}

export function cookieHapus(aman: boolean): string {
  return `${NAMA_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${aman ? '; Secure' : ''}`;
}
