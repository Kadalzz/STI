/**
 * Titik masuk proses GB: `pnpm start` (node --experimental-transform-types src/main/bin.ts).
 * Konfigurasi dari variabel lingkungan `GB_*` (lihat `konfigurasi.ts`).
 */
import { GalatKonfigurasi, bacaKonfigurasi } from './konfigurasi.ts';
import { mulaiGb, pasangSinyalHenti } from './proses.ts';

const log = (pesan: string): void => { console.log(`[gb] ${pesan}`); };

try {
  const proses = await mulaiGb(bacaKonfigurasi(), { log });
  pasangSinyalHenti(proses, log);
} catch (e) {
  console.error(e instanceof GalatKonfigurasi ? e.message : `[gb] gagal mulai: ${(e as Error).message}`);
  process.exit(1);
}
