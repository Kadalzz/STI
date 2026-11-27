/**
 * `pnpm sandbox:skenario [id ...]`: jalankan skenario otomatis terhadap sandbox yang sedang berjalan
 * (`pnpm sandbox:up`). Hasil: `.sandbox-data/hasil/<id>.json` dan ringkasan di layar. Kode keluar 1 bila ada yang gagal.
 * Tanpa argumen = semua skenario. `SANDBOX_BENIH` (bawaan 1) mengatur benih urutan acak dan uuid.
 */
import { bacaAkses, bacaPort, jalurData, NAMA_DB } from '../lib/konfig.ts';
import { bacaJalan, prosesHidup } from '../lib/siklus.ts';
import { SEMUA_SKENARIO } from '../skenario/daftar.ts';
import { jalankanSkenario, type Lingkungan } from '../skenario/lingkungan.ts';
import { buatLingkunganDariKlaster } from '../skenario/pabrik.ts';

const jalur = jalurData();
const info = bacaJalan(jalur);
if (!info || !prosesHidup(info.pid)) {
  console.error('Sandbox tidak berjalan. Jalankan "pnpm sandbox:up" di terminal lain.');
  process.exit(2);
}
const akses = bacaAkses(jalur);
const port = bacaPort();
const benih = Number(process.env.SANDBOX_BENIH ?? 1);

const e: Lingkungan = {
  urlGb: info.urlGb, urlPos: info.urlPos, urlKendali: info.urlKendali, akses,
  urlPemilik: `postgres://postgres:${encodeURIComponent(akses.sandiPemilik)}@127.0.0.1:${port.pg}/${NAMA_DB}`,
  dirHasil: jalur.hasil, benih,
  buatLingkungan: (nama) => buatLingkunganDariKlaster({ akses, port, jalur, nama, benih }),
};

const pilihan = process.argv.slice(2).map((s) => s.toUpperCase());
const daftar = pilihan.length ? SEMUA_SKENARIO.filter((s) => pilihan.includes(s.id.toUpperCase())) : SEMUA_SKENARIO;
if (daftar.length === 0) {
  console.error(`Tidak ada skenario cocok. Tersedia: ${SEMUA_SKENARIO.map((s) => s.id).join(', ')}`);
  process.exit(2);
}

let gagal = 0;
for (const s of daftar) {
  const h = await jalankanSkenario(s, e);
  console.log(`\n${h.lulus ? 'LULUS' : 'GAGAL'}  ${s.id}  ${s.judul}  (${Math.round(h.durasi_ms / 100) / 10} s)`);
  for (const l of h.langkah) if (!l.lulus) console.log(`    - gagal: ${l.nama}${l.detail === undefined ? '' : ` ${JSON.stringify(l.detail).slice(0, 400)}`}`);
  if (h.galat) console.log(`    galat: ${h.galat.split('\n')[0]}`);
  console.log(`    ${h.langkah.filter((l) => l.lulus).length}/${h.langkah.length} pemeriksaan lulus -> ${jalur.hasil}/${s.id}.json`);
  if (!h.lulus) gagal++;
}
console.log(`\n${daftar.length - gagal}/${daftar.length} skenario lulus.`);
process.exit(gagal === 0 ? 0 : 1);
