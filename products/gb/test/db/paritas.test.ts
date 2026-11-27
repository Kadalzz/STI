import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bulatkanMasukan, jumlah3, kali } from '@sti/inti';
import type { Db } from '../../src/db/db.ts';
import { siapkanDb } from './bantu.ts';

let db: Db;
let tutup: () => Promise<void>;

beforeAll(async () => {
  const s = await siapkanDb();
  db = s.db;
  tutup = () => s.pg.close();
});
afterAll(() => tutup());

describe('paritas pembulatan inti vs numeric(18,3) PostgreSQL (GB-RINCI 10 tugas 4)', () => {
  it('jumlah × faktor dibulatkan sama persis', async () => {
    // Deret tetap (bukan acak) agar hasil uji deterministik; termasuk kasus .5 dan negatif.
    const jumlah = ['0.0005', '-0.0005', '1.23456', '2.0015', '-2.0015', '7.0005', '12345.6789', '0.3333', '999.9995', '1'];
    const faktor = ['1', '1000.000000', '25000', '0.333333', '12000', '30', '0.000001', '2.5'];
    for (const j of jumlah) {
      for (const f of faktor) {
        const r = await db.query<{ x: string }>('SELECT ($1::numeric * $2::numeric(18,6))::numeric(18,3)::text x', [j, f]);
        expect(kali(j, f, 3), `${j} × ${f}`).toBe(r.rows[0]!.x);
      }
      const r = await db.query<{ x: string }>('SELECT $1::numeric(18,3)::text x', [j]);
      expect(jumlah3(j), j).toBe(r.rows[0]!.x);
    }
    expect(bulatkanMasukan('1.23456', 'kg', [{ satuan_id: 'kg', faktor: '1000' }])).toBe('1234.560');
  });
});
