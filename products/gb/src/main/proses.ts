/**
 * Proses GB: migrasi (bila diminta), satu server untuk intake POS + API web + layar
 * statis (`buatServerGb`), liveness, putaran pengantar ke POS, pekerja latar, dan
 * shutdown anggun. `mulaiGb` tidak memasang penangan sinyal; itu tugas `bin.ts` lewat
 * `pasangSinyalHenti` agar uji bisa memulai dan menghentikan proses berulang kali.
 */
import type { IncomingMessage, RequestListener, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { dbPg } from '../db/pgasli.ts';
import { terapkanMigrasi } from '../db/migrasi.ts';
import { KlienHttpPos } from '../http/klien-pos.ts';
import { mulaiPutaranPengantar, type PutaranBerjalan } from '../http/putaran-pengantar.ts';
import { imporWeb } from '../impor/web.ts';
import { buatLaporanWeb } from '../laporan/index.ts';
import type { Konteks } from '../layanan/dasar.ts';
import { PenyimpanBerkasLokal, type Penyimpan } from '../layanan/penyimpan.ts';
import { mulaiPekerja, type PekerjaBerjalan } from '../pekerja/penjadwal.ts';
import { sumberBerkasDraf } from '../pekerja/tugas.ts';
import { PembatasLaju } from '../web/laju.ts';
import { buatServerGb } from '../web/server.ts';
import { PenyimpanSesiDb, PenyimpanSesiMemori, type PenyimpanSesi } from '../web/sesi.ts';
import type { HasilLaporan, Laporan } from '../web/titik-sambung.ts';
import type { KonfigurasiGb } from './konfigurasi.ts';
import { bukaKolam, periksaPeranAplikasi, type KolamGb, type KunciPemimpin } from './kolam.ts';

export const PATH_HIDUP = '/kesehatan/hidup';

export interface OpsiMulai {
  log?: (pesan: string) => void;
  /** Bucket; bawaan dari `GB_DIREKTORI_BERKAS` (disk lokal). */
  penyimpan?: Penyimpan;
  bendera?: Konteks['bendera'];
  /** Jam proses (uji). Bawaan jam dinding. */
  jam?: () => Date;
}

export interface ProsesGb {
  readonly server: Server;
  readonly alamat: { host: string; port: number };
  readonly kolam: KolamGb;
  /** Kolam pemilik skema (hanya DDL partisi `detak` oleh pekerja); null bila tidak dikonfigurasi. */
  readonly kolamPemilik: KolamGb | null;
  readonly sesi: PenyimpanSesi;
  readonly penyimpan: Penyimpan | undefined;
  readonly pekerja: PekerjaBerjalan | null;
  /** Berhenti menerima, tunggu permintaan berjalan, hentikan putaran + pekerja, tutup kolam. Idempoten. */
  hentikan(): Promise<void>;
}

function tulisJson(res: ServerResponse, status: number, badan: unknown, tutup = false): void {
  const teks = JSON.stringify(badan);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(teks),
    ...(tutup ? { Connection: 'close' } : {}),
  });
  res.end(teks);
}

async function migrasiPemilik(url: string, log: (p: string) => void): Promise<void> {
  const c = new pg.Client({ connectionString: url, application_name: 'gb-migrasi' });
  await c.connect();
  try {
    const dipasang = await terapkanMigrasi(dbPg(c));
    log(dipasang.length > 0 ? `migrasi dipasang: ${dipasang.join(', ')}` : 'migrasi: sudah terkini');
  } finally {
    await c.end();
  }
}

export async function mulaiGb(konf: KonfigurasiGb, opsi: OpsiMulai = {}): Promise<ProsesGb> {
  const log = opsi.log ?? (() => undefined);
  const jam = opsi.jam ?? (() => new Date());

  if (konf.migrasi === 'otomatis') {
    if (!konf.databaseUrlPemilik) throw new Error('GB_MIGRASI=otomatis butuh GB_DATABASE_URL_PEMILIK');
    await migrasiPemilik(konf.databaseUrlPemilik, log);
  }

  const penyimpan = opsi.penyimpan ?? (konf.direktoriBerkas ? new PenyimpanBerkasLokal(konf.direktoriBerkas) : undefined);
  const kolam = bukaKolam({
    url: konf.databaseUrl,
    maks: konf.kolamMaks,
    batasQueryMs: konf.batasQueryMs,
    penyimpan,
    bendera: opsi.bendera,
    jam,
    saatGalat: (e) => log(`galat kolam: ${(e as Error).message}`),
  });
  let kolamPemilik: KolamGb | null = null;

  let server: Server | undefined;
  let putaran: PutaranBerjalan | undefined;
  let pekerja: PekerjaBerjalan | null = null;
  try {
    await periksaPeranAplikasi(kolam.db);

    // Baris laporan bertipe tetap (tanpa index signature); bentuk JSON-nya = HasilLaporan.
    const lap = buatLaporanWeb();
    const laporan: Laporan = { buat: async (kk, jenis, kueri) => (await lap.buat(kk, jenis, kueri)) as unknown as HasilLaporan };
    const sesi: PenyimpanSesi = konf.sesi === 'db' ? new PenyimpanSesiDb(kolam.db, () => jam().getTime()) : new PenyimpanSesiMemori(() => jam().getTime());
    server = buatServerGb({
      dengan: kolam.denganKonteks,
      sesi,
      cookieAman: konf.cookieAman,
      terimaHashContoh: konf.terimaHashContoh,
      proksiTepercaya: konf.proksiTepercaya,
      laju: new PembatasLaju({ maks: konf.lajuLoginMaks, jendelaMs: konf.lajuJendelaMs }),
      lajuIp: new PembatasLaju({ maks: konf.lajuIpMaks, jendelaMs: konf.lajuJendelaMs }),
      jam: () => jam().getTime(),
      impor: imporWeb,
      laporan,
      direktoriStatis: konf.direktoriWeb ?? undefined,
      batasBadanIntake: konf.batasBadanByte,
      catat: (e) => log(`galat tak terduga: ${(e as Error)?.stack ?? String(e)}`),
    });
    const s = server;
    let menutup = false;
    let berjalan = 0;
    const layani = s.listeners('request') as RequestListener[];
    s.removeAllListeners('request');
    s.on('request', (req: IncomingMessage, res: ServerResponse) => {
      const path = (req.url ?? '').split('?')[0];
      if (path === PATH_HIDUP) {
        if (req.method !== 'GET') {
          tulisJson(res, 405, { galat: { kode: 'METODE', pesan: 'metode tidak diizinkan' } });
          return;
        }
        kolam.db.query('SELECT 1 AS ok').then(
          () => tulisJson(res, 200, { status: 'hidup' }),
          () => tulisJson(res, 503, { status: 'basis_data_tidak_menjawab' }),
        );
        return;
      }
      if (menutup) {
        tulisJson(res, 503, { galat: { kode: 'MEMATIKAN', pesan: 'GB sedang berhenti; ulangi' } }, true);
        return;
      }
      berjalan++;
      res.once('close', () => { berjalan--; });
      for (const l of layani) l.call(s, req, res);
    });

    await new Promise<void>((selesai, gagal) => {
      s.once('error', gagal);
      s.listen(konf.port, konf.host, () => { s.off('error', gagal); selesai(); });
    });
    const a = s.address() as AddressInfo;
    log(`sesi web: ${konf.sesi === 'db' ? 'tabel gb.sesi_web (selamat dari restart)' : 'memori (hilang saat restart)'}`);
    log(konf.direktoriWeb ? `layar web dari ${konf.direktoriWeb}` : 'layar web tidak dikonfigurasi: hanya API dan intake');
    if (!penyimpan) log('PERINGATAN: GB_DIREKTORI_BERKAS tidak diisi: tanda_batas, epoch berkas, dan unggah foto dilewati; foto web tertunda');

    const k: Konteks = { db: kolam.db, jam, penyimpan, bendera: opsi.bendera };
    let pemimpin: KunciPemimpin | undefined;
    if (!konf.pengantar) {
      log('putaran pengantar dimatikan (GB_PENGANTAR=tidak)');
    } else if (konf.posAlamat && konf.posTokenKeluar) {
      const penerimaPos = konf.posPenerima ?? 'pos';
      pemimpin = kolam.kunciPemimpin(`pengantar:${penerimaPos}`);
      const klien = new KlienHttpPos({ alamat: konf.posAlamat, token: konf.posTokenKeluar, timeoutMs: konf.posTimeoutMs });
      putaran = mulaiPutaranPengantar(k, klien, {
        ...(konf.posPenerima ? { penerima: konf.posPenerima } : {}),
        jedaPutaranMs: konf.jedaPutaranMs,
        jedaRekonsiliasiMs: konf.jedaRekonsiliasiMs,
        saatGalat: (e) => log(`galat putaran pengantar: ${(e as Error).message}`),
        pemimpin,
      });
      log(`putaran pengantar menyala ke ${konf.posAlamat}`);
    } else {
      log('POS tidak dikonfigurasi: putaran pengantar tidak menyala');
    }

    if (konf.pekerja) {
      if (konf.databaseUrlPemilik) {
        kolamPemilik = bukaKolam({ url: konf.databaseUrlPemilik, maks: 1, batasQueryMs: konf.batasQueryMs, jam, saatGalat: (e) => log(`galat kolam pemilik: ${(e as Error).message}`) });
      } else {
        log('PERINGATAN: GB_DATABASE_URL_PEMILIK tidak diisi: tugas partisi detak (buat/retensi) dilewati; baris detak jatuh ke partisi detak_bawaan');
      }
      pekerja = mulaiPekerja(k, {
        jedaPutaranMs: konf.jedaPekerjaMs,
        sumberBerkas: sumberBerkasDraf(kolam.db),
        ...(kolamPemilik ? { dbPemilik: kolamPemilik.db } : {}),
        saatGalat: (e, t) => log(`galat pekerja${t ? ` (${t})` : ''}: ${(e as Error).message}`),
      });
      log('pekerja latar menyala');
    } else {
      log('pekerja latar dimatikan (GB_PEKERJA=tidak)');
    }
    log(`GB mendengar di http://${a.address}:${a.port}`);

    let berhenti: Promise<void> | undefined;
    const hentikan = (): Promise<void> => (berhenti ??= (async () => {
      menutup = true;
      await new Promise<void>((selesai) => {
        const paksa = setTimeout(() => { s.closeAllConnections(); }, konf.batasShutdownMs);
        // Koneksi keep-alive yang menganggur ditutup berkala; yang sedang melayani selesai dulu.
        const sapu = setInterval(() => s.closeIdleConnections(), 25);
        s.close(() => { clearTimeout(paksa); clearInterval(sapu); selesai(); });
        s.closeIdleConnections();
      });
      await putaran?.henti();
      await pemimpin?.lepas();
      await pekerja?.henti();
      await kolam.tutup();
      await kolamPemilik?.tutup();
      log(`GB berhenti (permintaan berjalan saat berhenti: ${berjalan})`);
    })());

    return { server: s, alamat: { host: a.address, port: a.port }, kolam, kolamPemilik, sesi, penyimpan, pekerja, hentikan };
  } catch (e) {
    await putaran?.henti().catch(() => undefined);
    await pekerja?.henti().catch(() => undefined);
    if (server?.listening) await new Promise<void>((ok) => { server!.closeAllConnections(); server!.close(() => ok()); });
    await kolam.tutup().catch(() => undefined);
    await kolamPemilik?.tutup().catch(() => undefined);
    throw e;
  }
}

/** Pasang SIGINT/SIGTERM: sinyal pertama berhenti anggun, kedua memaksa keluar. Mengembalikan pelepas. */
export function pasangSinyalHenti(proses: ProsesGb, log: (pesan: string) => void = () => undefined): () => void {
  let sudah = false;
  const tangani = (sinyal: string): void => {
    if (sudah) {
      log(`${sinyal} kedua: keluar paksa`);
      process.exit(1);
    }
    sudah = true;
    log(`${sinyal} diterima: berhenti anggun`);
    proses.hentikan().then(
      () => process.exit(0),
      (e: unknown) => { log(`galat saat berhenti: ${(e as Error).message}`); process.exit(1); },
    );
  };
  const intr = (): void => tangani('SIGINT');
  const term = (): void => tangani('SIGTERM');
  process.on('SIGINT', intr);
  process.on('SIGTERM', term);
  return () => { process.off('SIGINT', intr); process.off('SIGTERM', term); };
}
