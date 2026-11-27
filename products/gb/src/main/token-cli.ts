/**
 * CLI token mitra: `pnpm run token buat --mitra pos --arah masuk|keluar`, `cabut --id N`, `daftar`.
 * Memakai `GB_DATABASE_URL` (peran `gb_app`: SELECT, INSERT, UPDATE(dicabut_pada) cukup, 0008).
 * Token acak 32 byte (base64url) dicetak SEKALI; di basis data hanya sha256-nya.
 */
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import type { Db } from '../db/db.ts';
import { dbPg } from '../db/pgasli.ts';
import { hashToken } from '../http/token.ts';

export interface IoCli {
  keluar(teks: string): void;
  galat(teks: string): void;
}

const BANTUAN = `Pemakaian (pnpm run token <perintah>; "pnpm token" dipakai perintah bawaan pnpm):
  token buat --mitra <nama> --arah masuk|keluar   terbitkan token baru (dicetak sekali)
  token cabut --id <N>                            cabut token
  token daftar                                    daftar token (tanpa token/hash penuh)
arah masuk = POS ke GB (GB memeriksa hash); arah keluar = GB ke POS (isi GB_POS_TOKEN_KELUAR dengan token ini).`;

const POLA_MITRA = /^[a-z0-9][a-z0-9_-]{0,63}$/;

interface BarisToken {
  id: number;
  mitra: string;
  arah: string;
  hash_token: string;
  berlaku_sejak: Date;
  dicabut_pada: Date | null;
}

const tanggal = (d: Date | null): string => (d ? d.toISOString() : '-');

async function buat(db: Db, mitra: string | undefined, arah: string | undefined, io: IoCli): Promise<number> {
  if (!mitra || !POLA_MITRA.test(mitra)) {
    io.galat('--mitra wajib: huruf kecil, angka, "_" atau "-" (maks 64 karakter)');
    return 1;
  }
  if (arah !== 'masuk' && arah !== 'keluar') {
    io.galat('--arah wajib: "masuk" atau "keluar"');
    return 1;
  }
  const token = randomBytes(32).toString('base64url');
  try {
    const r = await db.query<{ id: number }>(
      'INSERT INTO gb.token_mitra (mitra, arah, hash_token) VALUES ($1, $2, $3) RETURNING id::int AS id', [mitra, arah, hashToken(token)]);
    io.keluar(`Token dibuat (id ${r.rows[0]!.id}, mitra ${mitra}, arah ${arah}).`);
    io.keluar('Simpan sekarang; token tidak bisa ditampilkan lagi:');
    io.keluar(token);
    return 0;
  } catch (e) {
    if ((e as { code?: string }).code === '23514') {
      io.galat(`Sudah ada dua token aktif untuk ${mitra} arah ${arah}: cabut salah satu dulu (token cabut --id N; lihat token daftar).`);
      return 3;
    }
    throw e;
  }
}

async function cabut(db: Db, idMentah: string | undefined, io: IoCli, sekarang: Date): Promise<number> {
  if (!idMentah || !/^\d+$/.test(idMentah) || !Number.isSafeInteger(Number(idMentah))) {
    io.galat('--id wajib: bilangan bulat positif');
    return 1;
  }
  const id = Number(idMentah);
  const r = await db.query<{ mitra: string; arah: string }>(
    'UPDATE gb.token_mitra SET dicabut_pada = $2 WHERE id = $1 AND dicabut_pada IS NULL RETURNING mitra, arah', [id, sekarang]);
  if (r.rows[0]) {
    io.keluar(`Token id ${id} (mitra ${r.rows[0].mitra}, arah ${r.rows[0].arah}) dicabut.`);
    return 0;
  }
  const ada = await db.query<{ dicabut_pada: Date | null }>('SELECT dicabut_pada FROM gb.token_mitra WHERE id = $1', [id]);
  io.galat(ada.rows[0] ? `Token id ${id} sudah dicabut pada ${tanggal(ada.rows[0].dicabut_pada)}.` : `Token id ${id} tidak ada.`);
  return 4;
}

async function daftar(db: Db, io: IoCli): Promise<number> {
  const r = await db.query<BarisToken>(
    'SELECT id::int AS id, mitra, arah, hash_token, berlaku_sejak, dicabut_pada FROM gb.token_mitra ORDER BY id');
  if (r.rows.length === 0) {
    io.keluar('Belum ada token.');
    return 0;
  }
  io.keluar(['id', 'mitra', 'arah', 'status', 'sidik', 'berlaku_sejak', 'dicabut_pada'].join('\t'));
  for (const t of r.rows) {
    io.keluar([t.id, t.mitra, t.arah, t.dicabut_pada ? 'dicabut' : 'aktif', `${t.hash_token.slice(0, 8)}…`, tanggal(t.berlaku_sejak), tanggal(t.dicabut_pada)].join('\t'));
  }
  return 0;
}

/** Jalankan satu perintah; kembalikan kode keluar (0 sukses). */
export async function jalankanTokenCli(argv: readonly string[], db: Db, io: IoCli, jam: () => Date = () => new Date()): Promise<number> {
  const [perintah, ...sisa] = argv;
  let nilai: { mitra?: string; arah?: string; id?: string };
  try {
    nilai = parseArgs({ args: [...sisa], options: { mitra: { type: 'string' }, arah: { type: 'string' }, id: { type: 'string' } }, allowPositionals: false }).values;
  } catch (e) {
    io.galat(`${(e as Error).message}\n${BANTUAN}`);
    return 1;
  }
  switch (perintah) {
    case 'buat': return buat(db, nilai.mitra, nilai.arah, io);
    case 'cabut': return cabut(db, nilai.id, io, jam());
    case 'daftar': return daftar(db, io);
    default:
      io.galat(BANTUAN);
      return 1;
  }
}

async function utama(): Promise<number> {
  const io: IoCli = { keluar: (t) => console.log(t), galat: (t) => console.error(t) };
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    (argv.length === 0 ? io.galat : io.keluar)(BANTUAN);
    return argv.length === 0 ? 1 : 0;
  }
  const url = process.env.GB_DATABASE_URL?.trim();
  if (!url) {
    io.galat('GB_DATABASE_URL wajib diisi (login peran gb_app).');
    return 1;
  }
  const c = new pg.Client({ connectionString: url, application_name: 'gb-token' });
  try {
    await c.connect();
    return await jalankanTokenCli(argv, dbPg(c), io);
  } catch (e) {
    io.galat(`gagal: ${(e as Error).message}`);
    return 2;
  } finally {
    await c.end().catch(() => undefined);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await utama();
}
