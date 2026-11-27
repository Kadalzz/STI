/**
 * Inti POS TIRUAN untuk sandbox GB (SB3). Tanpa HTTP server di sini (lihat `server.ts`).
 *
 * Dua sisi:
 *  - penerima GB→POS (GB-RINCI 5.b): idempoten per uuid, hash isi, `nomor_berurutan`/`epoch_penerima`,
 *    gangguan yang bisa diatur (5xx, 401, lambat, tidak menjawab, soket diputus);
 *  - pengirim POS→GB (5.a): "perangkat" membuat dokumen bernomor tanpa bolong per jenis dengan epoch,
 *    kotak keluar sendiri, mode kirim (normal, 3 salinan, urutan acak, putus-sambung), pulih (epoch naik).
 *
 * Tanpa batasan [contoh]: nilai harga/waktu tunggu hanyalah pilihan sandbox, bukan keputusan bisnis.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { VERSI_KONTRAK, hashIsi } from '@sti/kontrak-dokumen';
import { BAHAN } from '../../../../db/seed/gb/muat.ts';
import { JamSim, tanggalWib } from '../lib/jam.ts';

export type JenisPos = 'permintaan' | 'terima_kiriman' | 'retur' | 'usulan_data' | 'outlet';

export interface DokPos {
  uuid: string;
  jenis: string;
  nomor: number;
  pengirim: string;
  epoch_pengirim: number;
  versi_kontrak: string;
  dibuat_pada: string;
  tanggal_bisnis: string;
  membalik_uuid: string | null;
  isi: Record<string, any>;
}

export interface ResponsGb {
  status: number;
  json: Record<string, any> | null;
  /** Galat jaringan (tidak ada respons). */
  galat?: string;
}

export interface BarisKeluar {
  dok: DokPos;
  status: 'antre' | 'terkirim' | 'ditolak';
  percobaan: number;
  /** Berapa kali permintaan HTTP benar-benar dikirim (termasuk salinan ke-2, ke-3). */
  terkirim_kali: number;
  respons: ResponsGb | null;
  perangkat: string;
  awal_epoch: Record<string, number> | null;
}

export interface Gangguan {
  jenis: 'normal' | 'status' | 'lambat' | 'timeout' | 'putus';
  /** Untuk `status`: kode HTTP (500, 502, 503, 401, 422, ...). */
  status?: number;
  /** Untuk `lambat`: tunda sebelum menjawab (ms). */
  ms?: number;
  /** Banyak permintaan yang terkena; null = sampai diatur ulang. */
  sisa: number | null;
  /** `dokumen`: hanya POST dokumen (GET nomor-terakhir lolos); bawaan semua jalur. */
  jalur?: 'dokumen' | 'semua';
}

export interface BalasanTerima {
  status: number;
  badan: unknown;
  /** Tunda sebelum menulis balasan (ms). */
  tunda?: number;
  /** Tahan tanpa menjawab (klien timeout) lalu putus. */
  tahan?: boolean;
  /** Putus soket tanpa jawaban. */
  putus?: boolean;
}

export interface OpsiPos {
  alamatGb: string;
  tokenMasuk: string;
  tokenKeluar: string;
  pengirim?: string;
  jam?: JamSim;
  /** Benih uuid dan urutan acak: menjamin skenario bisa diulang. */
  benih?: number;
  fileState?: string;
  timeoutMs?: number;
  /** Penyedia fetch (uji). */
  ambil?: typeof fetch;
}

interface NegaraSimpan {
  epoch: number;
  penghitung: Record<string, number>;
  nomorAwalEpoch: Record<string, number>;
  keluar: BarisKeluar[];
  terima: Array<{ dok: DokPos; hash: string; pada: string }>;
  epochPenerima: number;
  nomorAwalTerima: Record<string, number>;
  urut: number;
}

const POLA_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const SAMA = (a: string, b: string): boolean => {
  const x = createHash('sha256').update(a).digest();
  const y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y);
};

/** uuid deterministik (bentuk v4) dari benih dan label. */
export function uuidPos(benih: number, ...bagian: Array<string | number>): string {
  const h = createHash('sha256').update(`pos-tiruan:${benih}:${bagian.join(':')}`).digest('hex');
  const v = ((parseInt(h.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${v}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** PRNG mulberry32. */
export function prng(benih: number): () => number {
  let a = benih >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// desimal 3 angka sebagai bilangan bulat milli
const keMilli = (s: string): bigint => {
  const m = /^(-?)(\d+)(?:\.(\d{1,3}))?\d*$/.exec(s.trim());
  if (!m) throw new Error(`desimal tidak sah: ${s}`);
  const v = BigInt(m[2]!) * 1000n + BigInt((m[3] ?? '').padEnd(3, '0'));
  return m[1] ? -v : v;
};
const dariMilli = (v: bigint): string => `${v < 0n ? '-' : ''}${(v < 0n ? -v : v) / 1000n}.${String((v < 0n ? -v : v) % 1000n).padStart(3, '0')}`;

export const JENIS_KIRIM_POS = ['permintaan', 'terima_kiriman', 'retur', 'usulan_data', 'outlet'] as const;

export class PosTiruan {
  readonly pengirim: string;
  readonly jam: JamSim;
  readonly benih: number;
  gangguan: Gangguan = { jenis: 'normal', sisa: null };
  jaringanPutus = false;
  /** Statistik permintaan GB→POS menurut status jawaban. */
  statistikTerima: Record<string, number> = {};

  private epoch = 1;
  private penghitung: Record<string, number> = {};
  private nomorAwalEpoch: Record<string, number> = {};
  private keluar: BarisKeluar[] = [];
  private terima = new Map<string, { dok: DokPos; hash: string; pada: string }>();
  private epochPenerima = 1;
  private nomorAwalTerima: Record<string, number> = {};
  private urut = 0;
  private simpanTunda: NodeJS.Timeout | null = null;

  private readonly o: OpsiPos;

  constructor(opsi: OpsiPos) {
    this.o = { ...opsi };
    this.pengirim = opsi.pengirim ?? 'pos';
    this.jam = opsi.jam ?? new JamSim('2031-03-26T03:00:00.000Z');
    this.benih = opsi.benih ?? 1;
    if (opsi.fileState && existsSync(opsi.fileState)) {
      try {
        const n = JSON.parse(readFileSync(opsi.fileState, 'utf8')) as NegaraSimpan;
        this.epoch = n.epoch; this.penghitung = n.penghitung; this.nomorAwalEpoch = n.nomorAwalEpoch; this.keluar = n.keluar;
        this.terima = new Map(n.terima.map((t) => [t.dok.uuid, t]));
        this.epochPenerima = n.epochPenerima; this.nomorAwalTerima = n.nomorAwalTerima; this.urut = n.urut;
      } catch {
        /* berkas rusak: mulai kosong */
      }
    }
  }

  /** GB di port acak: alamat baru diketahui setelah GB mendengar. */
  aturAlamatGb(url: string): void {
    this.o.alamatGb = url;
  }

  // ======================= penyimpanan keadaan =======================
  private ubah(): void {
    if (!this.o.fileState || this.simpanTunda) return;
    this.simpanTunda = setTimeout(() => { this.simpanTunda = null; this.simpanSekarang(); }, 250);
    this.simpanTunda.unref();
  }

  simpanSekarang(): void {
    if (!this.o.fileState) return;
    const n: NegaraSimpan = {
      epoch: this.epoch, penghitung: this.penghitung, nomorAwalEpoch: this.nomorAwalEpoch, keluar: this.keluar,
      terima: [...this.terima.values()], epochPenerima: this.epochPenerima, nomorAwalTerima: this.nomorAwalTerima, urut: this.urut,
    };
    writeFileSync(this.o.fileState, JSON.stringify(n));
  }

  tutup(): void {
    if (this.simpanTunda) clearTimeout(this.simpanTunda);
    this.simpanTunda = null;
    this.simpanSekarang();
  }

  /** Kosongkan semuanya (kecuali jam dan konfigurasi). */
  reset(): void {
    this.epoch = 1; this.penghitung = {}; this.nomorAwalEpoch = {}; this.keluar = []; this.terima = new Map();
    this.epochPenerima = 1; this.nomorAwalTerima = {}; this.urut = 0; this.gangguan = { jenis: 'normal', sisa: null };
    this.jaringanPutus = false; this.statistikTerima = {};
    this.ubah();
  }

  // ======================= penerima GB → POS =======================
  private ambilGangguan(path: string): Gangguan | null {
    const g = this.gangguan;
    if (g.jenis === 'normal') return null;
    if (g.jalur === 'dokumen' && path !== '/intake/v1/dokumen') return null;
    if (g.sisa !== null) {
      if (g.sisa <= 0) { this.gangguan = { jenis: 'normal', sisa: null }; return null; }
      g.sisa -= 1;
      if (g.sisa === 0) this.gangguan = { jenis: 'normal', sisa: null };
    }
    return g;
  }

  private catat(status: number): void {
    this.statistikTerima[String(status)] = (this.statistikTerima[String(status)] ?? 0) + 1;
  }

  /** Nomor tertinggi tanpa bolong per jenis, di epoch GB yang berjalan (mengikuti `nomor_diterima` GB). */
  nomorDiterima(): { nomor_terakhir: Record<string, number>; nomor_berurutan: Record<string, number>; epoch_penerima: number } {
    const dok = [...this.terima.values()].map((t) => t.dok).filter((d) => !d.jenis.startsWith('_'));
    const epochGb = Math.max(1, ...dok.map((d) => d.epoch_pengirim));
    const nomorTerakhir: Record<string, number> = {};
    const berurutan: Record<string, number> = {};
    const jenis = new Set(dok.map((d) => d.jenis));
    for (const j of jenis) {
      const semua = dok.filter((d) => d.jenis === j);
      nomorTerakhir[j] = Math.max(...semua.map((d) => d.nomor));
      const ada = new Set(semua.filter((d) => d.epoch_pengirim === epochGb).map((d) => d.nomor));
      const awal = this.nomorAwalTerima[j] ?? 1;
      let n = awal - 1;
      while (ada.has(n + 1)) n++;
      berurutan[j] = Math.max(0, n);
    }
    return { nomor_terakhir: nomorTerakhir, nomor_berurutan: berurutan, epoch_penerima: this.epochPenerima };
  }

  /** Tangani satu permintaan GB → POS. `header` bernama huruf kecil. */
  async tanganiTerima(metode: string, path: string, header: Record<string, string | undefined>, badanMentah: Buffer): Promise<BalasanTerima> {
    const g = this.ambilGangguan(path);
    let tunda: number | undefined;
    if (g?.jenis === 'putus') { this.catat(0); return { status: 0, badan: null, putus: true }; }
    if (g?.jenis === 'timeout') { this.catat(0); return { status: 0, badan: null, tahan: true }; }
    if (g?.jenis === 'status') { this.catat(g.status ?? 503); return { status: g.status ?? 503, badan: { galat: { kode: 'GANGGUAN', pesan: 'gangguan sengaja (panel kendali)' } } }; }
    if (g?.jenis === 'lambat') tunda = g.ms ?? 1000;
    const hasil = this.prosesTerima(metode, path, header, badanMentah);
    this.catat(hasil.status);
    return tunda ? { ...hasil, tunda } : hasil;
  }

  private prosesTerima(metode: string, path: string, h: Record<string, string | undefined>, mentah: Buffer): BalasanTerima {
    const galat = (status: number, kode: string, pesan: string): BalasanTerima => ({ status, badan: { galat: { kode, pesan } } });
    const dokumen = path === '/intake/v1/dokumen';
    const nomor = path === '/intake/v1/nomor-terakhir';
    if (!dokumen && !nomor) return galat(404, 'TIDAK_ADA', 'path tidak dikenal');
    if ((dokumen && metode !== 'POST') || (nomor && metode !== 'GET')) return galat(405, 'METODE', 'metode tidak diizinkan');
    const m = /^Bearer +(\S+)$/i.exec(h.authorization ?? '');
    if (!m || !SAMA(m[1]!, this.o.tokenKeluar)) return galat(401, 'TOKEN', 'token tidak dikenal');
    if (nomor) return { status: 200, badan: this.nomorDiterima() };

    if (mentah.length > 1024 * 1024) return galat(413, 'TERLALU_BESAR', 'badan > 1 MiB');
    if (h['x-pengirim'] !== 'gb') return galat(403, 'PENGIRIM', `X-Pengirim ${h['x-pengirim']} bukan gb`);
    let b: DokPos;
    try {
      b = JSON.parse(mentah.toString('utf8')) as DokPos;
    } catch {
      return galat(400, 'BENTUK_RUSAK', 'badan bukan JSON');
    }
    if (!b || typeof b !== 'object' || Array.isArray(b)) return galat(400, 'BENTUK_RUSAK', 'badan bukan objek');
    for (const n of ['idempotency-key', 'x-jenis-dokumen', 'x-nomor-dokumen', 'x-versi-kontrak', 'x-epoch-pengirim']) {
      if (!h[n]) return galat(400, 'BENTUK_RUSAK', `header ${n} tidak ada`);
    }
    const sama: Array<[string, unknown, string]> = [
      ['Idempotency-Key', b.uuid, h['idempotency-key']!], ['X-Jenis-Dokumen', b.jenis, h['x-jenis-dokumen']!], ['X-Nomor-Dokumen', b.nomor, h['x-nomor-dokumen']!],
      ['X-Versi-Kontrak', b.versi_kontrak, h['x-versi-kontrak']!], ['X-Epoch-Pengirim', b.epoch_pengirim, h['x-epoch-pengirim']!],
    ];
    for (const [nama, dariBadan, dariHeader] of sama) if (String(dariBadan) !== dariHeader) return galat(400, 'BENTUK_RUSAK', `${nama} ≠ badan`);
    if (typeof b.uuid !== 'string' || !POLA_UUID.test(b.uuid) || b.pengirim !== 'gb' || !Number.isSafeInteger(b.nomor) || !b.isi || typeof b.isi !== 'object') {
      return galat(400, 'BENTUK_RUSAK', 'badan tidak berbentuk dokumen');
    }
    const mayor = (v: string) => Number(v.split('.')[0]);
    if (mayor(b.versi_kontrak) !== mayor(VERSI_KONTRAK)) return galat(422, 'VERSI_MAYOR', b.versi_kontrak);

    const hash = hashIsi(b as unknown as Parameters<typeof hashIsi>[0]);
    const ada = this.terima.get(b.uuid);
    if (ada) {
      if (ada.hash !== hash) return galat(409, 'KONFLIK_ISI', `uuid ${b.uuid} isi berbeda`);
      return { status: 200, badan: { status: 'duplikat', uuid: b.uuid, tanda: [], ...this.nomorDiterima() } };
    }
    const awal = h['x-nomor-awal-epoch'];
    if (awal) {
      try {
        const a = JSON.parse(awal) as Record<string, number>;
        this.nomorAwalTerima = { ...this.nomorAwalTerima, ...a };
      } catch {
        return galat(400, 'BENTUK_RUSAK', 'X-Nomor-Awal-Epoch bukan JSON');
      }
    }
    this.terima.set(b.uuid, { dok: b, hash, pada: this.jam.sekarang().toISOString() });
    this.ubah();
    return { status: 200, badan: { status: 'diterima', uuid: b.uuid, tanda: [], ...this.nomorDiterima() } };
  }

  /**
   * POS "pulih mundur": dokumen GB yang diterima hilang (mis. pulih dari cadangan) dan epoch penerima naik.
   * `simpan[jenis]` = nomor tertinggi yang masih dimiliki; jenis tak disebut = semua dokumen jenis itu hilang.
   * Tanpa `simpan`: buang `hilang` dokumen terakhir tiap jenis.
   */
  pulihPenerima(o: { simpan?: Record<string, number>; hilang?: number }): { dibuang: number; epoch_penerima: number } {
    let dibuang = 0;
    const perJenis = new Map<string, DokPos[]>();
    for (const { dok } of this.terima.values()) perJenis.set(dok.jenis, [...(perJenis.get(dok.jenis) ?? []), dok]);
    for (const [jenis, dok] of perJenis) {
      const urut = [...dok].sort((a, b) => a.nomor - b.nomor);
      const buang = o.simpan ? urut.filter((d) => d.nomor > (o.simpan![jenis] ?? 0)) : urut.slice(Math.max(0, urut.length - (o.hilang ?? 0)));
      for (const d of buang) { this.terima.delete(d.uuid); dibuang++; }
    }
    this.epochPenerima += 1;
    this.ubah();
    return { dibuang, epoch_penerima: this.epochPenerima };
  }

  dokumenDiterima(jenis?: string): Array<{ dok: DokPos; pada: string }> {
    return [...this.terima.values()]
      .filter((t) => !jenis || t.dok.jenis === jenis)
      .sort((a, b) => (a.dok.jenis === b.dok.jenis ? a.dok.nomor - b.dok.nomor : a.dok.jenis < b.dok.jenis ? -1 : 1))
      .map(({ dok, pada }) => ({ dok, pada }));
  }

  jumlahDiterima(): number {
    return this.terima.size;
  }

  /** Satuan dasar bahan dari dokumen `bahan` yang diterima, jatuh ke fixture. */
  satuanDasar(bahanId: string): string {
    const b = this.dokumenDiterima('bahan').filter((x) => x.dok.isi.bahan_id === bahanId).sort((a, c) => (c.dok.isi.versi ?? 0) - (a.dok.isi.versi ?? 0))[0];
    return (b?.dok.isi.satuan_dasar as string | undefined) ?? BAHAN.find((x) => x.id === bahanId)?.dasar ?? 'g';
  }

  /** Kiriman dari GB beserta jumlah yang sudah diterima POS ini (aditif, pembalik dikurangkan). */
  daftarKiriman(): Array<Record<string, unknown>> {
    const semua = this.dokumenDiterima('kiriman').map((x) => x.dok);
    const dibalik = new Set(semua.filter((d) => d.membalik_uuid).map((d) => d.membalik_uuid!));
    return semua.filter((d) => !d.membalik_uuid).map((d) => {
      const dikirim = new Map<string, { jumlah: bigint; bahan_versi: number }>();
      for (const it of (d.isi.item ?? []) as Array<Record<string, any>>) {
        const lama = dikirim.get(it.bahan_id);
        dikirim.set(it.bahan_id, { jumlah: (lama?.jumlah ?? 0n) + keMilli(String(it.jumlah_dasar)), bahan_versi: it.bahan_versi });
      }
      const diterima = this.sudahDiterima(d.uuid);
      return {
        uuid: d.uuid, nomor: d.nomor, outlet_id: d.isi.outlet_id, permintaan_uuid: d.isi.permintaan_uuid, dikirim_pada: d.isi.dikirim_pada,
        batas_terima_pada: d.isi.batas_terima_pada, dibalik: dibalik.has(d.uuid),
        item: [...dikirim].map(([bahan_id, v]) => ({
          bahan_id, bahan_versi: v.bahan_versi, satuan_id: this.satuanDasar(bahan_id), dikirim: dariMilli(v.jumlah), diterima: dariMilli(diterima.get(bahan_id) ?? 0n),
        })),
      };
    });
  }

  private sudahDiterima(kirimanUuid: string): Map<string, bigint> {
    const dibalik = new Set(this.keluar.filter((k) => k.dok.membalik_uuid).map((k) => k.dok.membalik_uuid!));
    const hasil = new Map<string, bigint>();
    for (const k of this.keluar) {
      if (k.dok.jenis !== 'terima_kiriman' || k.dok.membalik_uuid || dibalik.has(k.dok.uuid) || k.dok.isi.kiriman_uuid !== kirimanUuid) continue;
      for (const it of k.dok.isi.item as Array<Record<string, any>>) hasil.set(it.bahan_id, (hasil.get(it.bahan_id) ?? 0n) + keMilli(String(it.jumlah_diterima)));
    }
    return hasil;
  }

  // ======================= pengirim POS → GB =======================
  /** Adopsi nomor yang sudah dikenal GB (fixture memuat dokumen `pos`): penghitung ≥ nomor tertinggi GB. */
  async adopsiNomorGb(): Promise<boolean> {
    const r = await this.panggil('GET', '/intake/v1/nomor-terakhir');
    if (r.status !== 200 || !r.json) return false;
    for (const [j, n] of Object.entries((r.json.nomor_terakhir ?? {}) as Record<string, number>)) this.penghitung[j] = Math.max(this.penghitung[j] ?? 0, n);
    this.ubah();
    return true;
  }

  private nomorBerikut(jenis: string): number {
    this.penghitung[jenis] = (this.penghitung[jenis] ?? 0) + 1;
    return this.penghitung[jenis]!;
  }

  /** Buat dokumen bernomor (masuk kotak keluar POS, belum dikirim). */
  buat(jenis: JenisPos, isi: Record<string, any>, o: { membalik?: string | null; perangkat?: string; tanggal?: string } = {}): BarisKeluar {
    const nomor = this.nomorBerikut(jenis);
    const sekarang = this.jam.sekarang();
    this.urut += 1;
    const dok: DokPos = {
      uuid: uuidPos(this.benih, this.pengirim, this.epoch, jenis, nomor, this.urut), jenis, nomor, pengirim: this.pengirim, epoch_pengirim: this.epoch,
      versi_kontrak: VERSI_KONTRAK, dibuat_pada: sekarang.toISOString(), tanggal_bisnis: o.tanggal ?? tanggalWib(sekarang), membalik_uuid: o.membalik ?? null, isi,
    };
    const baris: BarisKeluar = {
      dok, status: 'antre', percobaan: 0, terkirim_kali: 0, respons: null, perangkat: o.perangkat ?? 'TAB-1',
      awal_epoch: Object.keys(this.nomorAwalEpoch).length ? { ...this.nomorAwalEpoch } : null,
    };
    this.keluar.push(baris);
    this.ubah();
    return baris;
  }

  permintaan(outletId: string, item: Array<{ bahan_id: string; jumlah: string; satuan_id?: string; bahan_versi?: number }>, o: { catatan?: string; perangkat?: string } = {}): BarisKeluar {
    return this.buat('permintaan', {
      outlet_id: outletId, ...(o.catatan ? { catatan: o.catatan } : {}),
      item: item.map((x) => ({ bahan_id: x.bahan_id, bahan_versi: x.bahan_versi ?? 1, jumlah: x.jumlah, satuan_id: x.satuan_id ?? this.satuanDasar(x.bahan_id) })),
    }, o);
  }

  /** `terima_kiriman` aditif: `penuh` = sisa belum diterima; `persen` dari jumlah dikirim; atau `item` eksplisit. */
  terimaKiriman(kirimanUuid: string, o: { penuh?: boolean; persen?: number; item?: Array<{ bahan_id: string; jumlah_diterima: string }>; perangkat?: string }): BarisKeluar {
    const k = this.daftarKiriman().find((x) => x.uuid === kirimanUuid) as { outlet_id: string; item: Array<Record<string, any>> } | undefined;
    if (!k) throw new Error(`kiriman ${kirimanUuid} belum diterima dari GB`);
    const item = k.item.flatMap((it) => {
      const dikirim = keMilli(it.dikirim), sudah = keMilli(it.diterima);
      let jumlah: bigint;
      if (o.item) {
        const e = o.item.find((x) => x.bahan_id === it.bahan_id);
        if (!e) return [];
        jumlah = keMilli(e.jumlah_diterima);
      } else if (o.persen !== undefined) jumlah = (dikirim * BigInt(Math.round(o.persen * 100))) / 10000n - sudah;
      else jumlah = dikirim - sudah;
      if (jumlah <= 0n && !o.item) return [];
      return [{ bahan_id: it.bahan_id, bahan_versi: it.bahan_versi, jumlah_diterima: dariMilli(jumlah), satuan_id: it.satuan_id }];
    });
    if (item.length === 0) throw new Error('tidak ada butir untuk diterima');
    return this.buat('terima_kiriman', { kiriman_uuid: kirimanUuid, outlet_id: k.outlet_id, diterima_pada: this.jam.sekarang().toISOString(), item }, { perangkat: o.perangkat });
  }

  retur(outletId: string, alasan: 'berlebih' | 'mendekati_kedaluwarsa' | 'salah_kirim', item: Array<{ bahan_id: string; jumlah: string; lot_id?: string | null; kedaluwarsa?: string | null }>,
    o: { kiriman_uuid?: string | null; perangkat?: string } = {}): BarisKeluar {
    return this.buat('retur', {
      outlet_id: outletId, alasan, kiriman_uuid: o.kiriman_uuid ?? null,
      item: item.map((x) => ({ bahan_id: x.bahan_id, lot_id: x.lot_id ?? null, kedaluwarsa: x.kedaluwarsa ?? null, jumlah: x.jumlah, satuan_id: this.satuanDasar(x.bahan_id) })),
    }, o);
  }

  usulanData(outletId: string, tipe: 'bahan' | 'vendor', usulan: Record<string, unknown>, alasan: string, o: { perangkat?: string } = {}): BarisKeluar {
    return this.buat('usulan_data', { outlet_id: outletId, tipe, usulan, alasan }, o);
  }

  outlet(isi: { outlet_id: string; versi: number; nama: string; badan_usaha: string; alamat_kirim: string; aktif: boolean }, o: { perangkat?: string } = {}): BarisKeluar {
    return this.buat('outlet', isi, o);
  }

  /** Pembalik dokumen sendiri: jenis sama, `membalik_uuid` = asal. */
  balik(uuid: string): BarisKeluar {
    const asal = this.keluar.find((k) => k.dok.uuid === uuid)?.dok;
    if (!asal) throw new Error(`dokumen ${uuid} bukan milik POS ini`);
    const isi: Record<string, any> = asal.jenis === 'terima_kiriman' ? { kiriman_uuid: asal.isi.kiriman_uuid, outlet_id: asal.isi.outlet_id } : { outlet_id: asal.isi.outlet_id };
    return this.buat(asal.jenis as JenisPos, isi, { membalik: uuid });
  }

  daftarKeluar(): BarisKeluar[] {
    return this.keluar;
  }

  /**
   * POS pulih (G-S30): `hilang` dokumen terakhir tiap jenis hilang dari kotak keluar dan penghitung mundur
   * seperti dipulihkan dari cadangan; lalu epoch naik, penghitung dimajukan melewati nomor terakhir yang
   * GB laporkan (dan `tanda_batas`, nomor terakhir yang POS ketahui sebelum rusak), dan `nomor_awal_epoch` = nomor
   * pertama epoch baru (header `X-Nomor-Awal-Epoch`).
   */
  async pulihPengirim(o: { hilang?: number; jenis?: string[]; tanda_batas?: Record<string, number> } = {}): Promise<{ epoch: number; nomor_awal_epoch: Record<string, number>; dibuang: number }> {
    let dibuang = 0;
    const hilang = o.hilang ?? 0;
    if (hilang > 0) {
      for (const jenis of new Set(this.keluar.map((k) => k.dok.jenis).filter((j) => !o.jenis || o.jenis.includes(j)))) {
        const baris = this.keluar.filter((k) => k.dok.jenis === jenis);
        const buang = new Set(baris.slice(Math.max(0, baris.length - hilang)).map((k) => k.dok.uuid));
        this.keluar = this.keluar.filter((k) => !buang.has(k.dok.uuid));
        dibuang += buang.size;
        this.penghitung[jenis] = Math.max(0, ...this.keluar.filter((k) => k.dok.jenis === jenis).map((k) => k.dok.nomor));
      }
    }
    const gb = await this.panggil('GET', '/intake/v1/nomor-terakhir');
    const terakhirGb = (gb.json?.nomor_terakhir ?? {}) as Record<string, number>;
    this.epoch += 1;
    const awal: Record<string, number> = {};
    for (const j of new Set([...JENIS_KIRIM_POS, ...Object.keys(this.penghitung), ...Object.keys(terakhirGb)])) {
      this.penghitung[j] = Math.max(this.penghitung[j] ?? 0, terakhirGb[j] ?? 0, o.tanda_batas?.[j] ?? 0);
      awal[j] = this.penghitung[j]! + 1;
    }
    this.nomorAwalEpoch = awal;
    this.ubah();
    return { epoch: this.epoch, nomor_awal_epoch: awal, dibuang };
  }

  keadaan(): Record<string, unknown> {
    const hitung = (s: BarisKeluar['status']) => this.keluar.filter((k) => k.status === s).length;
    return {
      pengirim: this.pengirim, jam: this.jam.sekarang().toISOString(), epoch_pengirim: this.epoch, penghitung: this.penghitung, nomor_awal_epoch: this.nomorAwalEpoch,
      kotak_keluar: { antre: hitung('antre'), terkirim: hitung('terkirim'), ditolak: hitung('ditolak'), total: this.keluar.length },
      jaringan_putus: this.jaringanPutus, gangguan_penerima: this.gangguan, epoch_penerima: this.epochPenerima, diterima_dari_gb: this.terima.size,
      statistik_terima: this.statistikTerima, nomor_diterima: this.nomorDiterima(),
    };
  }

  // ======================= kirim ke GB =======================
  private async panggil(metode: string, path: string, o: { header?: Record<string, string>; badan?: string; token?: string } = {}): Promise<ResponsGb> {
    try {
      const r = await (this.o.ambil ?? fetch)(`${this.o.alamatGb.replace(/\/+$/, '')}${path}`, {
        method: metode,
        headers: { ...(o.token === '' ? {} : { Authorization: `Bearer ${o.token ?? this.o.tokenMasuk}` }), ...(o.badan === undefined ? {} : { 'Content-Type': 'application/json' }), ...(o.header ?? {}) },
        body: o.badan,
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 15_000),
      });
      const teks = await r.text();
      let json: Record<string, any> | null = null;
      try { json = JSON.parse(teks) as Record<string, any>; } catch { /* bukan JSON */ }
      return { status: r.status, json };
    } catch (e) {
      return { status: 0, json: null, galat: (e as Error).message };
    }
  }

  private header(d: DokPos, awalEpoch: Record<string, number> | null): Record<string, string> {
    return {
      'Idempotency-Key': d.uuid, 'X-Pengirim': d.pengirim, 'X-Jenis-Dokumen': d.jenis, 'X-Nomor-Dokumen': String(d.nomor), 'X-Versi-Kontrak': d.versi_kontrak,
      'X-Waktu-Kirim': this.jam.sekarang().toISOString(), 'X-Epoch-Pengirim': String(d.epoch_pengirim), ...(awalEpoch ? { 'X-Nomor-Awal-Epoch': JSON.stringify(awalEpoch) } : {}),
    };
  }

  /** Kirim mentah (uji kontrak): header dan token bisa diganti; tidak mengubah kotak keluar. */
  kirimMentah(dok: unknown, o: { header?: Record<string, string>; hapusHeader?: string[]; token?: string; teks?: string } = {}): Promise<ResponsGb> {
    const d = dok as DokPos;
    const header = { ...this.header(d, null), ...(o.header ?? {}) };
    for (const n of o.hapusHeader ?? []) delete header[n];
    return this.panggil('POST', '/intake/v1/dokumen', { header, badan: o.teks ?? JSON.stringify(dok), token: o.token });
  }

  nomorTerakhirGb(o: { token?: string } = {}): Promise<ResponsGb> {
    return this.panggil('GET', '/intake/v1/nomor-terakhir', { token: o.token });
  }

  /** Satu permintaan kirim untuk satu baris; memperbarui status baris. */
  async kirimSatu(b: BarisKeluar): Promise<ResponsGb> {
    if (this.jaringanPutus) return { status: 0, json: null, galat: 'jaringan putus (simulasi)' };
    b.percobaan += 1;
    b.terkirim_kali += 1;
    const r = await this.panggil('POST', '/intake/v1/dokumen', { header: this.header(b.dok, b.awal_epoch), badan: JSON.stringify(b.dok) });
    b.respons = r;
    if (r.status >= 200 && r.status < 300) b.status = 'terkirim';
    else if ([400, 403, 409, 413, 422].includes(r.status)) b.status = 'ditolak';
    this.ubah();
    return r;
  }

  /**
   * Kirim kotak keluar yang masih `antre` (atau semua bila `ulangi`).
   *  - `salinan`: tiap dokumen dikirim sebanyak ini (3 = X2),
   *  - `urutan`: `menaik` atau `acak` (berbenih),
   *  - `paralel`: permintaan serentak,
   *  - `putusSetiapKe`: tiap permintaan ke-N gagal di jaringan (putus-sambung); putaran diulang sampai tuntas.
   */
  async kirim(o: { salinan?: number; urutan?: 'menaik' | 'acak'; benih?: number; paralel?: number; putusSetiapKe?: number; ulangi?: boolean } = {}): Promise<{ permintaan: number; putus: number; tertahan: number; antre: number }> {
    const salinan = Math.max(1, o.salinan ?? 1);
    const acak = prng(o.benih ?? this.benih);
    let target = this.keluar.filter((b) => o.ulangi || b.status === 'antre');
    let antrean = target.flatMap((b) => Array.from({ length: salinan }, () => b));
    if (o.urutan === 'acak') {
      for (let i = antrean.length - 1; i > 0; i--) {
        const j = Math.floor(acak() * (i + 1));
        [antrean[i], antrean[j]] = [antrean[j]!, antrean[i]!];
      }
    }
    let permintaan = 0, putus = 0, hitung = 0;
    if (this.jaringanPutus) return { permintaan: 0, putus: 0, tertahan: antrean.length, antre: this.keluar.filter((b) => b.status === 'antre').length };
    const jalankan = async (b: BarisKeluar): Promise<void> => {
      hitung += 1;
      if (o.putusSetiapKe && hitung % o.putusSetiapKe === 0) { putus += 1; return; }
      permintaan += 1;
      await this.kirimSatu(b);
    };
    const lari = async (): Promise<void> => {
      const paralel = Math.max(1, o.paralel ?? 1);
      const sisa = [...antrean];
      await Promise.all(Array.from({ length: paralel }, async () => {
        for (let b = sisa.shift(); b; b = sisa.shift()) await jalankan(b);
      }));
    };
    await lari();
    // putus-sambung: ulangi yang belum terkirim sampai tuntas (maks 20 putaran)
    for (let i = 0; o.putusSetiapKe && i < 20; i++) {
      target = this.keluar.filter((b) => b.status === 'antre');
      if (target.length === 0) break;
      antrean = target;
      await lari();
    }
    return { permintaan, putus, tertahan: 0, antre: this.keluar.filter((b) => b.status === 'antre').length };
  }
}
