/**
 * Penangan API web GB tanpa soket (GB-RINCI 5.d): sesi cookie, router tertutup,
 * satu pemeriksa izin (dengan pembuat dan lokasi), audit penolakan, kode galat 5.d,
 * dan pembungkus respons tunggal yang menyaring kolom nilai untuk SG.
 */
import type { DenganKonteks } from '../http/intake.ts';
import { LOKASI_GUDANG, jalankan, muatPengguna, type Konteks } from '../layanan/dasar.ts';
import { GalatLayanan, galat } from '../layanan/galat.ts';
import { MATRIKS_IZIN, periksaIzin, type Aksi, type Pengguna } from '../layanan/izin.ts';
import { RUTE, adalahUuid, type Balasan, type Rute } from './rute.ts';
import { keCsv, keJson, kunciTerlarang, perluSaring, saringNilai } from './saring.ts';
import { HASH_TIRUAN, cocokSandi, hashSandi } from './sandi.ts';
import { LAJU_IP_BAWAAN, PembatasLaju } from './laju.ts';
import { POLA_PENGGUNA_ID } from './aksi-web.ts';
import {
  NAMA_COOKIE, PenyimpanSesiMemori, UMUR_SESI_DETIK, bacaCookie, cookieHapus, cookieSesi, kunciToken, tokenBaru, type PenyimpanSesi,
} from './sesi.ts';
import type { ImporInduk, Laporan } from './titik-sambung.ts';

export const PREFIKS_API = '/api/v1';
const PATH_SESI = `${PREFIKS_API}/sesi`;
/** Batas badan /sesi dan /sesi/sandi [contoh]: 4 KiB; sandi maksimal 1024 karakter. */
export const BATAS_BADAN_SESI = 4096;
const MAKS_SANDI = 1024;
/** Ganti sandi sendiri; di luar tabel matriks seperti `/sesi`. */
export const PATH_SESI_SANDI = `${PREFIKS_API}/sesi/sandi`;

/** Header keamanan dasar untuk semua respons (API dan berkas statis). */
export const HEADER_KEAMANAN: Readonly<Record<string, string>> = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; font-src 'self'; "
    + "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

export interface PermintaanWeb {
  metode: string;
  /** Path + query string. */
  url: string;
  /** Nama header huruf kecil. */
  header: Record<string, string | undefined>;
  badan: Buffer;
  /** Alamat klien (soket) untuk pembatas laju login; tanpa → '-'. */
  ip?: string;
  /** Sesi yang sudah diperiksa server sebelum membaca badan (undefined = belum diperiksa). */
  sesi?: { kunci: string; pengguna_id: string } | null;
}

export interface ResponsWeb {
  status: number;
  header: Record<string, string>;
  badan: string | Buffer;
}

export interface OpsiApiWeb {
  dengan: DenganKonteks;
  sesi?: PenyimpanSesi;
  umurSesiDetik?: number;
  /** Atribut `Secure` pada cookie (bawaan true; localhost tetap jalan di peramban modern). */
  cookieAman?: boolean;
  impor?: ImporInduk;
  laporan?: Laporan;
  /** Jam sesi (ms); bawaan `Date.now`. */
  jam?: () => number;
  /** Pencatat galat tak terduga (500). */
  catat?: (e: unknown) => void;
  /** Pembatas laju kegagalan login/ganti sandi; bawaan 5 per 15 menit [contoh]. */
  laju?: PembatasLaju;
  /** Batas kegagalan per IP lintas pengguna (penyemprotan sandi); bawaan 20 per 15 menit [contoh]. */
  lajuIp?: PembatasLaju;
  /** Terima hash fixture `contoh$` (uji/dev saja); bawaan dari `GB_TERIMA_HASH_CONTOH=ya`, selain itu tidak. */
  terimaHashContoh?: boolean;
}

function json(status: number, badan: unknown, tambahan: Record<string, string> = {}): ResponsWeb {
  return { status, header: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...tambahan }, badan: keJson(badan) };
}

function galatKeRespons(e: unknown, saring: boolean, catat?: (e: unknown) => void): ResponsWeb {
  if (e instanceof GalatLayanan) {
    const badan = { galat: { kode: e.kode, pesan: e.message, ...(e.detail ? { detail: e.detail } : {}) } };
    return json(e.status, saring ? saringNilai(badan) : badan);
  }
  catat?.(e);
  return json(500, { galat: { kode: 'GALAT_INTERNAL', pesan: 'galat tak terduga; ulangi' } });
}

/** Satu titik keluaran: saring nilai SG berlaku untuk JSON dan CSV. */
function balas(h: Balasan, saring: boolean): ResponsWeb {
  if ('unduhCsv' in h) {
    const nama = h.unduhCsv.nama.replace(/[^A-Za-z0-9_-]/g, '_');
    return {
      status: h.status ?? 200,
      header: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${nama}.csv"`, 'Cache-Control': 'no-store' },
      badan: h.unduhCsv.isi,
    };
  }
  if ('csv' in h) {
    const baris = saring ? (saringNilai(h.csv.baris) as Array<Record<string, unknown>>) : h.csv.baris;
    const nama = h.csv.nama.replace(/[^A-Za-z0-9_-]/g, '_');
    return {
      status: h.status ?? 200,
      header: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${nama}.csv"`, 'Cache-Control': 'no-store' },
      badan: keCsv(baris, (h.csv.kolom ?? []).filter((k) => !saring || !kunciTerlarang(k))),
    };
  }
  return json(h.status ?? 200, saring ? saringNilai(h.badan) : h.badan);
}

function cocokPola(pola: readonly string[], path: readonly string[]): Record<string, string> | null {
  if (pola.length !== path.length) return null;
  const param: Record<string, string> = {};
  for (const [i, s] of pola.entries()) {
    const p = path[i]!;
    if (s.startsWith(':')) {
      if (!p) return null;
      param[s.slice(1)] = p;
    } else if (s !== p) return null;
  }
  return param;
}

const PUNYA_SEL_B = new Set(Object.entries(MATRIKS_IZIN).filter(([, b]) => (b as readonly string[]).includes('B')).map(([a]) => a));

/** Pembuat objek `:id` untuk sel ≠: `dokumen.dibuat_oleh`, atau `draf.pemilik` (opname, saldo_awal). */
async function pembuatObjek(k: Konteks, id: string | undefined): Promise<string | null> {
  if (!adalahUuid(id)) return null;
  const d = await k.db.query<{ p: string | null }>('SELECT dibuat_oleh AS p FROM gb.dokumen WHERE uuid = $1', [id]);
  if (d.rows[0]) return d.rows[0].p;
  const f = await k.db.query<{ p: string }>('SELECT pemilik AS p FROM gb.draf WHERE draf_id = $1', [id]);
  return f.rows[0]?.p ?? null;
}

/** Aksi yang diizinkan matriks untuk pengguna (tanpa memperhitungkan ≠). */
export function aksiPengguna(p: Pengguna): Aksi[] {
  const kolom: Record<string, number> = { SG: 0, KG: 1, AP: 2, OW: 3 };
  return (Object.keys(MATRIKS_IZIN) as Aksi[]).filter((a) =>
    p.peran.some((r) => r in kolom && (MATRIKS_IZIN[a] as readonly string[])[kolom[r]!] !== 'N'));
}

function badanJson(req: PermintaanWeb): Record<string, unknown> {
  if (req.badan.length === 0) return {};
  if (!/^application\/json\b/i.test(req.header['content-type'] ?? '')) galat('BENTUK_RUSAK', 'Content-Type harus application/json');
  let b: unknown;
  try {
    b = JSON.parse(req.badan.toString('utf8'));
  } catch {
    return galat('BENTUK_RUSAK', 'badan bukan JSON');
  }
  if (!b || typeof b !== 'object' || Array.isArray(b)) galat('BENTUK_RUSAK', 'badan bukan objek');
  return b as Record<string, unknown>;
}

/** Tolak permintaan pengubah lintas asal (lapis kedua di samping SameSite=Strict). */
function periksaAsal(req: PermintaanWeb): void {
  const asal = req.header.origin;
  if (!asal || req.metode === 'GET' || req.metode === 'HEAD') return;
  let host: string;
  try {
    host = new URL(asal).host;
  } catch {
    return galat('IZIN', 'Origin tidak sah');
  }
  if (host !== req.header.host) galat('IZIN', 'permintaan lintas asal');
}

const RUTE_TERURAI = RUTE.map((r) => ({ rute: r, segmen: r.pola.split('/').slice(1) }));

/** Penangan API web + pemeriksa sesi murah (dipakai server memilih batas badan SEBELUM membaca badan). */
export type SesiTerperiksa = { kunci: string; pengguna_id: string } | null;
const POLA_TOKEN = /^[A-Za-z0-9_-]{43}$/;
export type ApiWeb = ((req: PermintaanWeb) => Promise<ResponsWeb>) & { cariSesi(cookie: string | undefined): Promise<SesiTerperiksa> };

export function buatApiWeb(o: OpsiApiWeb): ApiWeb {
  const jam = o.jam ?? Date.now;
  const sesi = o.sesi ?? new PenyimpanSesiMemori(jam);
  const umur = o.umurSesiDetik ?? UMUR_SESI_DETIK;
  const aman = o.cookieAman ?? true;
  const laju = o.laju ?? new PembatasLaju();
  const lajuIp = o.lajuIp ?? new PembatasLaju(LAJU_IP_BAWAAN);
  const terimaContoh = o.terimaHashContoh ?? process.env.GB_TERIMA_HASH_CONTOH === 'ya';

  /** Token sesi dari cookie; bentuk selain base64url 43 karakter (32 byte) ditolak sebelum ke penyimpan. */
  async function cariSesi(cookie: string | undefined): Promise<SesiTerperiksa> {
    const token = bacaCookie(cookie, NAMA_COOKIE);
    if (!token || !POLA_TOKEN.test(token)) return null;
    const kunci = kunciToken(token);
    const s = await sesi.ambil(kunci);
    return s ? { kunci, pengguna_id: s.pengguna_id } : null;
  }

  /** Sesi yang sudah diperiksa server (`req.sesi`, tanpa query ganda) atau dicari sekarang. */
  async function sesiAktif(req: PermintaanWeb): Promise<SesiTerperiksa> {
    return req.sesi !== undefined ? req.sesi : cariSesi(req.header.cookie);
  }

  /** Pengguna sesi yang masih ada dan aktif; selain itu sesi dihapus → `SESI`. */
  async function penggunaSesi(k: Konteks, s: { kunci: string; pengguna_id: string }): Promise<Pengguna> {
    let p: Pengguna | null = null;
    try {
      p = await muatPengguna(k.db, s.pengguna_id);
    } catch (e) {
      if (!(e instanceof GalatLayanan)) throw e;
    }
    if (!p || !p.aktif) {
      await sesi.hapus(s.kunci, k.db); // koneksi permintaan ini (tanpa meminjam klien kolam kedua)
      galat('SESI', 'sesi tidak berlaku');
    }
    return p;
  }

  /** Kunci laju = IP + pengguna_id (penyerang satu IP tidak bisa mengunci pengguna dari IP lain). */
  const kunciLaju = (req: PermintaanWeb, id: string) => `${req.ip ?? '-'}|${id}`;

  /**
   * Reservasi satu percobaan SEBELUM verifikasi (permintaan paralel tidak bisa menembus batas):
   * tertahan → audit `ditolak TERLALU_SERING` (tx terpisah, 3(b)) lalu 429. Kembalikan cap waktu
   * reservasi untuk `laju.lepas` (galat bukan kegagalan autentikasi) atau `laju.sukses`.
   */
  async function reservasiLaju(k: Konteks, req: PermintaanWeb, aksi: string, id: string): Promise<{ lepas(): void; sukses(): void }> {
    const t = jam();
    const kunci = kunciLaju(req, id);
    const kunciIp = req.ip ?? '-';
    // dua batas: per (IP, pengguna) dan per IP lintas pengguna (penyemprotan sandi ke banyak id)
    let detik = laju.coba(kunci, t);
    if (detik === null) {
      detik = lajuIp.coba(kunciIp, t);
      if (detik !== null) laju.lepas(kunci, t);
    }
    if (detik === null) {
      return {
        lepas: () => { laju.lepas(kunci, t); lajuIp.lepas(kunciIp, t); },
        // sukses mengosongkan hitungan (IP, pengguna); jatah per IP hanya dikembalikan (bukan dikosongkan),
        // agar satu pengguna sah tidak bisa dipakai menyetel ulang hitungan penyemprotan
        sukses: () => { laju.sukses(kunci); lajuIp.lepas(kunciIp, t); },
      };
    }
    const d = detik;
    return jalankan(k, { aksi, oleh: id }, async () => galat('TERLALU_SERING', `terlalu banyak percobaan gagal; ulangi ${d} detik lagi`, { coba_lagi_detik: d }));
  }

  /** Badan /sesi dan /sesi/sandi kecil (endpoint tanpa autentikasi / pra-verifikasi). */
  function badanKecil(req: PermintaanWeb): Record<string, unknown> {
    if (req.badan.length > BATAS_BADAN_SESI) galat('TERLALU_BESAR', `badan > ${BATAS_BADAN_SESI} byte`);
    return badanJson(req);
  }

  /** Galat 429 membawa `Retry-After`. */
  function denganRetryAfter(r: ResponsWeb, e: unknown): ResponsWeb {
    const d = e instanceof GalatLayanan && e.kode === 'TERLALU_SERING' ? e.detail?.coba_lagi_detik : undefined;
    return typeof d === 'number' ? { ...r, header: { ...r.header, 'Retry-After': String(d) } } : r;
  }

  /** `POST /sesi/sandi` (di luar matriks, seperti `/sesi`): ganti sandi sendiri; sandi lama wajib; sesi lain dicabut. */
  async function tanganiSandi(req: PermintaanWeb): Promise<ResponsWeb> {
    if (req.metode !== 'POST') return json(405, { galat: { kode: 'METODE', pesan: 'metode tidak diizinkan' } });
    const s = await sesiAktif(req);
    if (!s) galat('SESI', 'belum masuk');
    periksaAsal(req);
    const b = badanKecil(req);
    if (typeof b.sandi_lama !== 'string' || typeof b.sandi_baru !== 'string') galat('BENTUK_RUSAK', 'sandi_lama dan sandi_baru wajib');
    const lama = b.sandi_lama;
    const baru = b.sandi_baru;
    if (baru.length < 8) galat('BENTUK_RUSAK', 'sandi_baru minimal 8 karakter');
    if (lama.length > MAKS_SANDI || baru.length > MAKS_SANDI) galat('BENTUK_RUSAK', `sandi maksimal ${MAKS_SANDI} karakter`);
    return o.dengan(async (k) => {
      const p = await penggunaSesi(k, s);
      try {
        const rv = await reservasiLaju(k, req, 'sesi.sandi', p.pengguna_id);
        let cocok = false;
        let hashBaru: string | null = null;
        try {
          const r = (await k.db.query<{ hash_sandi: string }>('SELECT hash_sandi FROM gb.pengguna_gb WHERE pengguna_id = $1', [p.pengguna_id])).rows[0];
          cocok = await cocokSandi(lama, r?.hash_sandi ?? HASH_TIRUAN, { terimaContoh });
          hashBaru = cocok ? await hashSandi(baru) : null;
          await jalankan(k, { aksi: 'sesi.sandi', oleh: p.pengguna_id, objek: p.pengguna_id }, async (tx) => {
            // 403 (bukan 401): layar memperlakukan 401 sebagai sesi habis.
            if (!hashBaru) galat('IZIN', 'sandi lama salah');
            await tx.query('UPDATE gb.pengguna_gb SET hash_sandi = $2 WHERE pengguna_id = $1', [p.pengguna_id, hashBaru]);
            // sesi lain dicabut di tx yang sama; sesi yang sedang dipakai tetap
            await sesi.cabutSemuaKecuali(p.pengguna_id, s.kunci, tx);
            return { diubah: true };
          });
        } catch (e) {
          // reservasi tetap terhitung hanya untuk sandi lama salah; galat lain melepasnya
          if (cocok || !(e instanceof GalatLayanan && e.kode === 'IZIN')) rv.lepas();
          throw e;
        }
        rv.sukses();
        return json(200, { diubah: true });
      } catch (e) {
        return denganRetryAfter(galatKeRespons(e, false, o.catat), e);
      }
    });
  }

  async function tanganiSesi(req: PermintaanWeb): Promise<ResponsWeb> {
    if (req.metode === 'POST') {
      periksaAsal(req);
      const b = badanKecil(req);
      if (typeof b.pengguna_id !== 'string' || typeof b.sandi !== 'string') galat('BENTUK_RUSAK', 'pengguna_id dan sandi wajib');
      const id = b.pengguna_id;
      const sandi = b.sandi;
      // divalidasi sebelum DB, pembatas laju, dan audit (tanpa autentikasi: masukan tak tepercaya)
      if (id.length > 64 || !POLA_PENGGUNA_ID.test(id)) galat('BENTUK_RUSAK', 'pengguna_id tidak sah');
      if (sandi.length > MAKS_SANDI) galat('BENTUK_RUSAK', `sandi maksimal ${MAKS_SANDI} karakter`);
      return o.dengan(async (k) => {
        let rv: { lepas(): void; sukses(): void };
        try {
          rv = await reservasiLaju(k, req, 'sesi.masuk', id);
        } catch (e) {
          return denganRetryAfter(galatKeRespons(e, false, o.catat), e);
        }
        let info: { pengguna_id: string; peran: string[]; lokasi_id: string | null };
        const token = tokenBaru();
        const kini = jam();
        try {
          // query dan scrypt di dalam try: galat DB bukan kegagalan login → reservasi dilepas
          const r = (await k.db.query<{ hash_sandi: string; aktif: boolean }>('SELECT hash_sandi, aktif FROM gb.pengguna_gb WHERE pengguna_id = $1', [id])).rows[0];
          const cocok = await cocokSandi(sandi, r?.hash_sandi ?? HASH_TIRUAN, { terimaContoh });
          info = await jalankan(k, { aksi: 'sesi.masuk', oleh: id }, async (tx) => {
            if (!r || !cocok || !r.aktif) galat('SESI', 'pengguna atau sandi salah');
            const p = await muatPengguna(tx, id);
            // audit + sesi atomik (token sendiri tidak masuk hasil/audit; hanya sha256-nya di penyimpan)
            await sesi.simpan(kunciToken(token), { pengguna_id: id, dibuat_pada: kini, kedaluwarsa_pada: kini + umur * 1000 }, tx);
            return { pengguna_id: p.pengguna_id, peran: [...p.peran], lokasi_id: p.lokasi_id };
          });
        } catch (e) {
          if (!(e instanceof GalatLayanan && e.kode === 'SESI')) rv.lepas();
          throw e;
        }
        rv.sukses();
        return json(200, { ...info, aksi: aksiPengguna({ ...info, aktif: true }) }, { 'Set-Cookie': cookieSesi(token, umur, aman) });
      });
    }
    if (req.metode === 'DELETE') {
      periksaAsal(req);
      const s = await sesiAktif(req);
      if (s) await sesi.hapus(s.kunci);
      return json(200, { keluar: true }, { 'Set-Cookie': cookieHapus(aman) });
    }
    if (req.metode === 'GET') {
      const s = await sesiAktif(req);
      if (!s) galat('SESI', 'belum masuk');
      return o.dengan(async (k) => {
        const p = await penggunaSesi(k, s);
        return json(200, { pengguna_id: p.pengguna_id, peran: p.peran, lokasi_id: p.lokasi_id, aksi: aksiPengguna(p) });
      });
    }
    return json(405, { galat: { kode: 'METODE', pesan: 'metode tidak diizinkan' } });
  }

  async function jalankanRute(req: PermintaanWeb, rute: Rute, param: Record<string, string>, kueri: URLSearchParams): Promise<ResponsWeb> {
    const s = await sesiAktif(req);
    if (!s) galat('SESI', 'belum masuk');
    periksaAsal(req);
    const badan = rute.mentah || rute.metode === 'GET' ? {} : badanJson(req);
    return o.dengan(async (k) => {
      const p = await penggunaSesi(k, s);
      const saring = perluSaring(p);
      try {
        const pembuat = PUNYA_SEL_B.has(rute.aksi) ? await pembuatObjek(k, param.id) : null;
        // Lokasi klien TIDAK menentukan izin aksi tulis: layanan menghitung lokasi efektif dari objek
        // (draf/kepala/mutasi, atau GB-01) dan memeriksanya di dalam tx (wajibIzin). Untuk GET, lokasi
        // pengguna berlokasi dipaksa menjadi filter; ?lokasi_id lain ditolak.
        // Satu titik normalisasi ?lokasi_id (semua metode, termasuk format=csv): ganda atau kosong → 400;
        // pengguna berlokasi: nilai lain → 403, lalu SELALU dipaksa ke lokasinya.
        const lokasiKlien = kueri.getAll('lokasi_id');
        if (lokasiKlien.length > 1) galat('BENTUK_RUSAK', 'lokasi_id ganda');
        if (lokasiKlien.length === 1 && lokasiKlien[0]!.trim() === '') galat('BENTUK_RUSAK', 'lokasi_id kosong');
        let lokasi: string | null = null;
        if (rute.metode === 'GET') {
          lokasi = lokasiKlien[0] ?? p.lokasi_id;
          if (p.lokasi_id) kueri.set('lokasi_id', p.lokasi_id);
        }
        try {
          // Rute berlingkup gudang GB-01 tanpa filter lokasi: pengguna berlokasi lain ditolak.
          if (rute.lingkup === 'gudang' && p.lokasi_id && p.lokasi_id !== LOKASI_GUDANG) galat('IZIN', `${rute.pola} hanya untuk lokasi ${LOKASI_GUDANG}`);
          periksaIzin(p, rute.aksi, { pembuat, lokasi_id: lokasi });
        } catch (e) {
          // Penolakan dicatat lewat jalur audit yang sama dengan layanan (tx terpisah, 3(b)).
          await jalankan(k, { aksi: rute.aksi, oleh: p.pengguna_id, objek: param.id ?? null }, async () => { throw e; });
        }
        const h = await rute.tangani({
          k, pengguna: p, param, kueri, badan, mentah: req.badan, jenisKonten: req.header['content-type'] ?? '', titik: { impor: o.impor, laporan: o.laporan }, sesi,
        });
        return balas(h, saring);
      } catch (e) {
        return galatKeRespons(e, saring, o.catat);
      }
    });
  }

  const tangani = async (req: PermintaanWeb): Promise<ResponsWeb> => {
    try {
      const url = new URL(req.url, 'http://gb.invalid');
      const path = url.pathname;
      if (path === PATH_SESI) return await tanganiSesi(req);
      if (path === PATH_SESI_SANDI) return await tanganiSandi(req);
      if (!path.startsWith(`${PREFIKS_API}/`)) galat('TIDAK_ADA', 'path tidak dikenal');
      const segmen = path.slice(PREFIKS_API.length).split('/').slice(1).map((x) => decodeURIComponent(x));
      let metodeLain = false;
      for (const { rute, segmen: pola } of RUTE_TERURAI) {
        const param = cocokPola(pola, segmen);
        if (!param) continue;
        if (rute.metode !== req.metode) {
          metodeLain = true;
          continue;
        }
        return await jalankanRute(req, rute, param, url.searchParams);
      }
      if (metodeLain) return json(405, { galat: { kode: 'METODE', pesan: 'metode tidak diizinkan' } });
      return galat('TIDAK_ADA', 'path tidak dikenal');
    } catch (e) {
      if (e instanceof URIError) return json(400, { galat: { kode: 'BENTUK_RUSAK', pesan: 'path tidak sah' } });
      return galatKeRespons(e, false, o.catat);
    }
  };
  return Object.assign(tangani, { cariSesi });
}
