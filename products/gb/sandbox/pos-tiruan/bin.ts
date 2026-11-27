/**
 * POS tiruan sebagai proses terpisah: `node --experimental-transform-types sandbox/pos-tiruan/bin.ts`.
 * Konfigurasi dari lingkungan (nilai bawaan membaca `.sandbox-data/akses.txt`):
 *   POS_TIRUAN_PORT (8781), SANDBOX_GB_URL (http://127.0.0.1:8780), SANDBOX_TOKEN_POS_MASUK, SANDBOX_TOKEN_POS_KELUAR,
 *   POS_TIRUAN_STATE (berkas keadaan), POS_TIRUAN_BENIH.
 * Berhenti anggun: baris `henti` di stdin (Windows tidak punya sinyal lunak), atau SIGINT/SIGTERM.
 */
import { JAM_AWAL_SIM, bacaAkses, bacaPort, jalurData } from '../lib/konfig.ts';
import { JamSim } from '../lib/jam.ts';
import { PosTiruan } from './pos.ts';
import { mulaiServerPos } from './server.ts';

const log = (p: string): void => { console.log(`[pos] ${p}`); };
const env = process.env;
const jalur = jalurData();
const port = bacaPort(env);

let tokenMasuk = env.SANDBOX_TOKEN_POS_MASUK;
let tokenKeluar = env.SANDBOX_TOKEN_POS_KELUAR;
if (!tokenMasuk || !tokenKeluar) {
  const a = bacaAkses(jalur);
  tokenMasuk ??= a.tokenPosMasuk;
  tokenKeluar ??= a.tokenPosKeluar;
}

const alamatGb = env.SANDBOX_GB_URL ?? `http://127.0.0.1:${port.gb}`;
const pos = new PosTiruan({
  alamatGb, tokenMasuk, tokenKeluar, jam: new JamSim(env.SANDBOX_JAM_AWAL ?? JAM_AWAL_SIM),
  benih: Number(env.POS_TIRUAN_BENIH ?? 1), fileState: env.POS_TIRUAN_STATE ?? jalur.statePos,
});
const server = await mulaiServerPos(pos, { port: Number(env.POS_TIRUAN_PORT ?? port.pos), log });

// mengadopsi nomor yang sudah dikenal GB (fixture memuat dokumen `pos`); GB bisa lebih lambat nyala
const batas = Date.now() + 60_000;
for (;;) {
  if (await pos.adopsiNomorGb()) { log('nomor dokumen diselaraskan dengan GB'); break; }
  if (Date.now() > batas) { log('PERINGATAN: GB tidak menjawab; nomor belum diselaraskan'); break; }
  await new Promise((r) => setTimeout(r, 500));
}
log('siap');

let berhenti = false;
const henti = async (): Promise<void> => {
  if (berhenti) return;
  berhenti = true;
  await server.tutup();
  process.exit(0);
};
process.stdin.on('data', (c: Buffer) => { if (c.toString().includes('henti')) void henti(); });
process.stdin.on('end', () => { void henti(); });
process.on('SIGINT', () => { void henti(); });
process.on('SIGTERM', () => { void henti(); });
