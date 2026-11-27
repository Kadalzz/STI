/** Uji kontrak (GB-RINCI 5.a dan 5.b) sebagai skenario: intake GB dari sisi POS tiruan, dan penerima POS tiruan dari sisi GB. */
import { ujiKontrakIntake, type HasilUji } from '../kontrak/uji-intake.ts';
import { ujiKontrakPenerima } from '../kontrak/uji-penerima.ts';
import { Catatan, pos, type Lingkungan, type Skenario } from './lingkungan.ts';

function catat(c: Catatan, hasil: HasilUji[]): void {
  for (const h of hasil) c.periksa(h.nama, h.lulus, h.lulus ? undefined : { harap: h.harap, dapat: h.dapat });
  c.ringkas.kasus = hasil.length;
  c.ringkas.lulus = hasil.filter((h) => h.lulus).length;
}

export const kontrakIntake: Skenario = {
  id: 'KONTRAK-INTAKE',
  judul: 'Kontrak intake GB (5.a): 200/duplikat, 400, 401, 403, 409, 413, 422, tidak pernah menolak karena aturan bisnis',
  async jalankan(e: Lingkungan, c: Catatan) {
    const epoch = ((await pos(e, 'GET', '/status')).json.epoch_pengirim as number) ?? 1;
    catat(c, await ujiKontrakIntake({ urlGb: e.urlGb, token: e.akses.tokenPosMasuk, pengirim: 'pos', epoch }));
    // dokumen uji memakai nomor berikutnya milik pengirim pos: POS tiruan menyusul agar nomornya tetap tanpa bolong
    c.periksa('POS tiruan menyelaraskan penghitung dengan nomor terakhir GB', (await pos(e, 'POST', '/adopsi')).json.ok === true);
  },
};

export const kontrakPenerima: Skenario = {
  id: 'KONTRAK-PENERIMA',
  judul: 'Kontrak penerima POS (5.b): idempoten, 409, 401/403/400, nomor_berurutan dan epoch_penerima',
  async jalankan(e: Lingkungan, c: Catatan) {
    catat(c, await ujiKontrakPenerima({ urlPos: e.urlPos, tokenKeluar: e.akses.tokenPosKeluar }));
  },
};
