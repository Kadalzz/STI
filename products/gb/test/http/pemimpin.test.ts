/** Putaran pengantar hanya berjalan bila proses ini pemimpin (`opsi.pemimpin.coba()`); antarproses nyata diuji di test-pg/web.test.ts. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mulaiPutaranPengantar } from '../../src/http/putaran-pengantar.ts';
import { simpanHargaStandar } from '../../src/layanan/induk.ts';
import { PosTiruan, siapkan, uuidBaru, type Lingkungan } from '../layanan/bantu.ts';

let e: Lingkungan;
beforeAll(async () => { e = await siapkan(); });
afterAll(() => e.tutup());

describe('putaran pengantar + kunci pemimpin', () => {
  it('bukan pemimpin → tidak mengirim; menjadi pemimpin → mengirim', async () => {
    const u = uuidBaru('harga-pemimpin');
    await simpanHargaStandar(e.k, { uuid: u, oleh: 'ap1', bahan_id: 'BHN-015', berlaku_sejak: '2031-03-25T03:00:00Z', harga_rp: '7' });
    const pos = new PosTiruan();
    let pemimpin = false;
    let putaran = 0;
    const p = mulaiPutaranPengantar(e.k, pos, {
      pemimpin: { coba: async () => pemimpin },
      tidur: async () => { putaran++; await new Promise((r) => setTimeout(r, 0)); },
    });
    while (putaran < 3) await new Promise((r) => setTimeout(r, 1));
    expect(pos.log).toEqual([]);
    pemimpin = true;
    const batas = Date.now() + 5000;
    while (!pos.salinan.has(u) && Date.now() < batas) await new Promise((r) => setTimeout(r, 1));
    await p.henti();
    expect(pos.salinan.has(u)).toBe(true);
  });
});
