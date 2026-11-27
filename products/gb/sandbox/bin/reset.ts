/**
 * `pnpm sandbox:reset`: hentikan sandbox, kosongkan SEMUA (klaster, bucket/berkas lokal, keadaan POS tiruan, hasil
 * skenario, token lama, sandi lama), lalu sediakan ulang dari nol (migrasi, fixture, token, sandi acak baru).
 * Sandbox tidak dinyalakan; jalankan `pnpm sandbox:up`.
 */
import { bacaPort, jalurData } from '../lib/konfig.ts';
import { hapusData } from '../lib/klaster.ts';
import { bukaDanSediakan, hentikanSandbox } from '../lib/siklus.ts';

const log = (p: string): void => { console.log(`[sandbox] ${p}`); };
const t0 = Date.now();
const jalur = jalurData();
await hentikanSandbox(jalur, log);
hapusData(jalur.akar);
log('data lama dihapus');
const { klaster, detik } = await bukaDanSediakan({ jalur, port: bacaPort(), log });
await klaster.hentikan();
console.log(`Reset selesai dalam ${Math.round((Date.now() - t0) / 100) / 10} s (klaster ${detik.klaster} s, migrasi + fixture ${detik.sediakan} s). Jalankan "pnpm sandbox:up".`);
