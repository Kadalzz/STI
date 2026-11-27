/**
 * Lingkungan tambahan sekali pakai di klaster yang SUDAH berjalan: basis data baru (migrasi + fixture + token +
 * sandi) dengan GB dan POS tiruan di port acak, dalam proses ini. Dipakai G-S22 (dua urutan acak harus
 * menghasilkan hasil yang sama, jadi butuh dua basis data segar dengan fixture yang sama).
 */
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { JamSim } from '../lib/jam.ts';
import type { Akses, JalurData, Port } from '../lib/konfig.ts';
import { JAM_AWAL_SIM } from '../lib/konfig.ts';
import type { Klaster } from '../lib/klaster.ts';
import { nyalakanSandbox } from '../lib/sandbox.ts';
import { sediakanDatabase } from '../lib/sediakan.ts';
import type { Lingkungan } from './lingkungan.ts';

/** `Klaster` untuk klaster yang dimiliki proses lain (tidak menghentikannya). */
export function klasterEksternal(port: number, sandiPemilik: string): Klaster {
  const url = (db: string) => `postgres://postgres:${encodeURIComponent(sandiPemilik)}@127.0.0.1:${port}/${db}`;
  const klien = async (db = 'postgres'): Promise<pg.Client> => {
    const c = new pg.Client({ connectionString: url(db) });
    c.on('error', () => undefined);
    await c.connect();
    return c;
  };
  return {
    port,
    urlPemilik: (db = 'postgres') => url(db),
    urlApp: (sandi, db) => `postgres://gb_app:${encodeURIComponent(sandi)}@127.0.0.1:${port}/${db}`,
    klien,
    async buatDatabase(nama) {
      if (!/^[a-z][a-z0-9_]*$/.test(nama)) throw new Error(`nama basis data tidak sah: ${nama}`);
      const c = await klien();
      try {
        if ((await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [nama])).rowCount === 0) {
          await c.query(`CREATE DATABASE ${nama} ENCODING 'UTF8' TEMPLATE template0 LC_COLLATE 'C' LC_CTYPE 'C'`);
        }
      } finally {
        await c.end();
      }
    },
    async hentikan() { /* dimiliki proses lain */ },
  };
}

export async function buatLingkunganDariKlaster(o: {
  akses: Akses;
  port: Port;
  jalur: JalurData;
  nama: string;
  benih: number;
  klaster?: Klaster;
  /** Hapus basis data setelah selesai. */
  bersihkan?: boolean;
}): Promise<{ lingkungan: Lingkungan; tutup(): Promise<void> }> {
  const klaster = o.klaster ?? klasterEksternal(o.port.pg, o.akses.sandiPemilik);
  const db = o.nama.replace(/[^a-z0-9_]/gi, '_').toLowerCase();
  // basis data lama dengan nama sama (pengulangan) dibuang agar fixture selalu segar
  {
    const c = await klaster.klien('postgres');
    try {
      await c.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    } finally {
      await c.end();
    }
  }
  await sediakanDatabase(klaster, { db, akses: o.akses });
  const bucket = join(o.jalur.akar, `bucket-${db}`);
  rmSync(bucket, { recursive: true, force: true });
  const sandbox = await nyalakanSandbox({
    klaster, db, akses: o.akses, jalur: { ...o.jalur, bucket }, port: { pg: o.port.pg, gb: 0, pos: 0, kendali: 0 }, posTerpisah: false, jam: new JamSim(JAM_AWAL_SIM),
    benihPos: o.benih, statePos: null,
  });
  const lingkungan: Lingkungan = {
    urlGb: sandbox.urlGb, urlPos: sandbox.urlPos, urlKendali: sandbox.urlKendali, akses: o.akses, urlPemilik: klaster.urlPemilik(db),
    dirHasil: o.jalur.hasil, benih: o.benih,
  };
  return {
    lingkungan,
    async tutup() {
      await sandbox.hentikan();
      rmSync(bucket, { recursive: true, force: true });
      if (o.bersihkan !== false) {
        const c = await klaster.klien('postgres');
        try {
          await c.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
        } finally {
          await c.end();
        }
      }
    },
  };
}
