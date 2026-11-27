/**
 * `POST /berkas` (unggahBerkas): berkas_id yang sudah ada → 409 tanpa menyentuh isi lama;
 * kunci bucket beralamat isi; salinan tertunda (bucket mati) dibuat dalam tx yang sama dan
 * dibersihkan setelah unggah ulang sukses.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unggahBerkas } from '../../src/web/aksi-web.ts';
import { unggahTertunda, sumberBerkasDraf } from '../../src/pekerja/tugas.ts';
import { harapKode, siapkan, uuidBaru, type Lingkungan } from '../layanan/bantu.ts';

let e: Lingkungan;
beforeAll(async () => { e = await siapkan(); });
afterAll(() => e.tutup());

const kunciDb = async (id: string) => (await e.db.query<{ k: string }>('SELECT kunci_bucket AS k FROM gb.berkas WHERE berkas_id = $1', [id])).rows[0]!.k;

describe('unggah berkas', () => {
  it('berkas_id sudah ada → 409 KONFLIK_ISI; isi lama di bucket tetap', async () => {
    const id = uuidBaru('foto');
    await unggahBerkas(e.k, { oleh: 'sg1', berkas_id: id, isi: Buffer.from('foto asli') });
    const k = await kunciDb(id);
    expect(Buffer.from(e.k.penyimpan.isi.get(k)!, 'base64').toString()).toBe('foto asli');
    await harapKode(unggahBerkas(e.k, { oleh: 'sg1', berkas_id: id, isi: Buffer.from('foto palsu') }), 'KONFLIK_ISI');
    expect(Buffer.from(e.k.penyimpan.isi.get(k)!, 'base64').toString()).toBe('foto asli');
    expect([...e.k.penyimpan.isi.values()].map((v) => Buffer.from(v, 'base64').toString())).not.toContain('foto palsu');
  });

  it('dua unggah serentak id sama isi beda: satu lulus, satu KONFLIK_ISI; bucket memuat isi yang tercatat', async () => {
    const id = uuidBaru('foto-paralel');
    const h = await Promise.allSettled([
      unggahBerkas(e.k, { oleh: 'sg1', berkas_id: id, isi: Buffer.from('A') }),
      unggahBerkas(e.k, { oleh: 'kg1', berkas_id: id, isi: Buffer.from('B') }),
    ]);
    expect(h.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect((h.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason.kode).toBe('KONFLIK_ISI');
    const sha = (await e.db.query<{ s: string }>('SELECT sha256 AS s FROM gb.berkas WHERE berkas_id = $1', [id])).rows[0]!.s;
    expect(await kunciDb(id)).toBe(`berkas/${sha}`);
  });

  it('bucket mati → FOTO_TERTUNDA + salinan draf; unggah ulang sukses membersihkan isi salinan', async () => {
    const id = uuidBaru('foto-tunda');
    e.k.penyimpan.mati = true;
    try {
      expect(await unggahBerkas(e.k, { oleh: 'sg1', berkas_id: id, isi: Buffer.from('tunda') })).toMatchObject({ kode: 'FOTO_TERTUNDA' });
    } finally {
      e.k.penyimpan.mati = false;
    }
    const k = await kunciDb(id);
    expect(await sumberBerkasDraf(e.db).baca(k)).toBe(Buffer.from('tunda').toString('base64'));
    const h = await unggahTertunda(e.k, sumberBerkasDraf(e.db), e.k.penyimpan);
    expect(h.terunggah).toContain(id);
    expect(await sumberBerkasDraf(e.db).baca(k)).toBeNull();
    expect((await e.db.query("SELECT status FROM gb.draf WHERE draf_id = $1 AND jenis = 'berkas_tertunda'", [id])).rows).toEqual([{ status: 'selesai' }]);
  });
});

describe('berkas_id bentrok dengan draf jenis lain', () => {
  it('bucket mati + berkas_id = draf_id opname → 409 KONFLIK_ISI (bukan 500); tidak ada baris berkas', async () => {
    const id = uuidBaru('draf-bentrok');
    await e.pemilik((db) => db.query("INSERT INTO gb.draf (draf_id, jenis, isi, pemilik, status, diubah_pada) VALUES ($1, 'opname', '{}', 'kg1', 'Dibuka', now())", [id]));
    e.k.penyimpan.mati = true;
    try {
      await harapKode(unggahBerkas(e.k, { oleh: 'sg1', berkas_id: id, isi: Buffer.from('x') }), 'KONFLIK_ISI');
    } finally {
      e.k.penyimpan.mati = false;
    }
    expect((await e.db.query('SELECT 1 FROM gb.berkas WHERE berkas_id = $1', [id])).rows).toEqual([]);
  });
});
