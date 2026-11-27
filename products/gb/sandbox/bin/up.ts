/**
 * `pnpm sandbox:up`: klaster PostgreSQL tertanam + migrasi + fixture (bila belum), GB asli, POS tiruan,
 * server kendali. Mencetak URL dan waktu nyala. Ctrl+C menghentikan semuanya dengan bersih.
 */
import { JAM_AWAL_SIM, bacaJamTersimpan, bacaPort, jalurData, simpanJam } from '../lib/konfig.ts';
import { JamSim } from '../lib/jam.ts';
import { bacaJalan, bukaDanSediakan, hapusJalan, prosesHidup, tulisJalan } from '../lib/siklus.ts';
import { nyalakanSandbox } from '../lib/sandbox.ts';

const log = (p: string): void => { console.log(`[sandbox] ${p}`); };
const t0 = Date.now();
const jalur = jalurData();
const port = bacaPort();

const lama = bacaJalan(jalur);
if (lama && prosesHidup(lama.pid)) {
  console.error(`Sandbox sudah berjalan (pid ${lama.pid}): GB ${lama.urlGb}, POS tiruan ${lama.urlPos}. Hentikan dengan "pnpm sandbox:down".`);
  process.exit(1);
}

let keluarkan: () => Promise<void> = async () => undefined;
let berhenti = false;
const henti = async (sebab: string): Promise<void> => {
  if (berhenti) return;
  berhenti = true;
  log(`${sebab}: berhenti`);
  try {
    await keluarkan();
  } catch (e) {
    console.error(`[sandbox] galat saat berhenti: ${(e as Error).message}`);
  }
  hapusJalan(jalur);
  process.exit(0);
};
process.on('SIGINT', () => { void henti('SIGINT'); });
process.on('SIGTERM', () => { void henti('SIGTERM'); });

try {
  const { klaster, akses, dingin, detik } = await bukaDanSediakan({ jalur, port, log });
  let simpanJamSekarang = (): void => undefined;
  const sandbox = await nyalakanSandbox({
    klaster, db: 'gb_sandbox', akses, port, jalur, posTerpisah: true, jam: new JamSim(bacaJamTersimpan(jalur) ?? JAM_AWAL_SIM), log: (p) => log(p), saatHenti: () => { void henti('permintaan henti'); }, saatJamBerubah: () => simpanJamSekarang(),
  });
  const simpan = () => simpanJam(jalur, sandbox.jam.sekarang().toISOString());
  simpanJamSekarang = simpan;
  const berkala = setInterval(simpan, 5000);
  berkala.unref();
  keluarkan = async () => { clearInterval(berkala); simpan(); await sandbox.hentikan(); await klaster.hentikan(); };
  tulisJalan(jalur, { pid: process.pid, mulai: new Date().toISOString(), urlGb: sandbox.urlGb, urlPos: sandbox.urlPos, urlKendali: sandbox.urlKendali, portPg: port.pg });
  const total = Math.round((Date.now() - t0) / 100) / 10;
  console.log('');
  console.log('SANDBOX GB SIAP');
  console.log(`  GB (layar web + API)  ${sandbox.urlGb}/`);
  console.log(`  POS tiruan (panel)    ${sandbox.urlPos}/`);
  console.log(`  Kendali sandbox       ${sandbox.urlKendali}/sandbox/status`);
  console.log(`  PostgreSQL            127.0.0.1:${port.pg} (basis data gb_sandbox)`);
  console.log(`  Akses (sandi, token)  ${jalur.akses}   <- dibuat acak per reset; jangan disalin ke log atau chat`);
  console.log(`  Pengguna web uji      sg1, kg1, ap1, ow1`);
  console.log(`  Waktu nyala           ${total} s (${dingin ? `dingin: klaster ${detik.klaster} s + migrasi/fixture ${detik.sediakan} s` : 'hangat: data lama dipakai'})`);
  console.log('  Ctrl+C untuk berhenti.');
} catch (e) {
  console.error(`[sandbox] gagal menyala: ${(e as Error).message}`);
  try {
    await keluarkan();
  } catch { /* abaikan */ }
  process.exit(1);
}
