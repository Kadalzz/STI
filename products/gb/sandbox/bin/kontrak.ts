/**
 * `pnpm sandbox:kontrak [intake|penerima|semua]`: uji kontrak antar-produk (GB-RINCI 5.a dan 5.b) lewat HTTP.
 *  - `intake`: bertindak sebagai POS, mengirim dokumen contoh ke intake GB.
 *  - `penerima`: bertindak sebagai GB, mengirim dokumen contoh ke penerima POS.
 * Target dan token diganti lewat lingkungan (untuk POS asli); bawaan = sandbox lokal (berkas akses):
 *   KONTRAK_GB_URL, KONTRAK_TOKEN_MASUK (POS→GB), KONTRAK_PENGIRIM (bawaan pos),
 *   KONTRAK_POS_URL, KONTRAK_TOKEN_KELUAR (GB→POS), KONTRAK_EPOCH (bawaan 1).
 */
import { bacaAkses, bacaPort, jalurData } from '../lib/konfig.ts';
import { ujiKontrakIntake, type HasilUji } from '../kontrak/uji-intake.ts';
import { ujiKontrakPenerima } from '../kontrak/uji-penerima.ts';

const mode = process.argv[2] ?? 'semua';
if (!['intake', 'penerima', 'semua'].includes(mode)) {
  console.error('Pemakaian: pnpm sandbox:kontrak [intake|penerima|semua]');
  process.exit(2);
}
const env = process.env;
const port = bacaPort();
const jalur = jalurData();
const akses = (() => { try { return bacaAkses(jalur); } catch { return null; } })();

function wajib(nama: string, bawaan: string | undefined): string {
  const v = env[nama] ?? bawaan;
  if (!v) {
    console.error(`${nama} wajib diisi (tidak ada berkas akses sandbox untuk nilai bawaan).`);
    process.exit(2);
  }
  return v;
}

function cetak(judul: string, hasil: HasilUji[]): number {
  console.log(`\n${judul}`);
  for (const h of hasil) console.log(`  ${h.lulus ? 'LULUS' : 'GAGAL'}  ${h.nama}${h.lulus ? '' : `  [harap ${h.harap}, dapat ${h.dapat}]`}`);
  const gagal = hasil.filter((h) => !h.lulus).length;
  console.log(`  ${hasil.length - gagal}/${hasil.length} lulus`);
  return gagal;
}

let gagal = 0;
if (mode === 'intake' || mode === 'semua') {
  const hasil = await ujiKontrakIntake({
    urlGb: wajib('KONTRAK_GB_URL', `http://127.0.0.1:${port.gb}`), token: wajib('KONTRAK_TOKEN_MASUK', akses?.tokenPosMasuk),
    pengirim: env.KONTRAK_PENGIRIM ?? 'pos', epoch: Number(env.KONTRAK_EPOCH ?? 1),
  });
  gagal += cetak('Intake GB (POS → GB), GB-RINCI 5.a', hasil);
}
if (mode === 'penerima' || mode === 'semua') {
  const hasil = await ujiKontrakPenerima({
    urlPos: wajib('KONTRAK_POS_URL', `http://127.0.0.1:${port.pos}`), tokenKeluar: wajib('KONTRAK_TOKEN_KELUAR', akses?.tokenPosKeluar), epoch: Number(env.KONTRAK_EPOCH ?? 1),
  });
  gagal += cetak('Penerima POS (GB → POS), GB-RINCI 5.b', hasil);
}
process.exit(gagal === 0 ? 0 : 1);
