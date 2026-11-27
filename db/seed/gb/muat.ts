/**
 * Fixture kanonik subset GB (KONTRAK 2; GB-RINCI 9.1). Deterministik: uuid
 * diturunkan dari label tetap, angka dari PRNG berbenih tetap. Semua angka,
 * harga, dan batas = [contoh], bukan keputusan bisnis.
 *
 * Dijalankan oleh pemilik skema (bukan gb_app), setelah semua migrasi gb.
 * Tidak mengimpor paket lain agar bisa dipakai dari mana saja: cukup klien
 * yang punya `query(sql, params)`.
 */
import { createHash } from 'node:crypto';

export interface KlienSql {
  query(sql: string, params?: readonly unknown[]): Promise<{ rows: unknown[] }>;
}

export const BENIH = 20310325;
export const VERSI_KONTRAK_FIXTURE = '1.0.0';
export const VERSI_INTI_FIXTURE = '0.1.0';

/** H-1, H0, H+1 = tanggal 24, 25, 26 bulan fiktif (GB-RINCI 8). */
export const TANGGAL = { HM1: '2031-03-24', H0: '2031-03-25', HP1: '2031-03-26' } as const;
/** 00:00 WIB dalam UTC. */
const AWAL_WIB = { HM1: '2031-03-23T17:00:00Z', H0: '2031-03-24T17:00:00Z', HP1: '2031-03-25T17:00:00Z' } as const;

/** uuid deterministik dari label (bentuk v4 agar valid; isi = sha256 label). */
export function uuidDari(label: string): string {
  const h = createHash('sha256').update(`gb-fixture:${BENIH}:${label}`).digest('hex');
  const v = ((parseInt(h.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${v}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** PRNG mulberry32 berbenih tetap. */
function prng(benih: number): () => number {
  let a = benih >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const PENGGUNA = [
  { id: 'sg1', nama: 'Staf Gudang 1', peran: 'SG', aktif: true },
  { id: 'kg1', nama: 'Kepala Gudang 1', peran: 'KG', aktif: true },
  { id: 'ap1', nama: 'Admin Purchasing 1', peran: 'AP', aktif: true },
  { id: 'ow1', nama: 'Owner 1', peran: 'OW', aktif: true },
  { id: 'sg-nonaktif', nama: 'Staf Gudang Nonaktif', peran: 'SG', aktif: false },
  { id: 'sys', nama: 'Proses GB', peran: 'SYS', aktif: true },
] as const;

type Golongan = 'baku' | 'kemasan' | 'hasil_breakdown';
interface SpesBahan {
  id: string;
  nama: string;
  dasar: 'g' | 'ml' | 'pcs';
  golongan: Golongan;
  kedaluwarsa: boolean;
  zona: 'Z-KERING' | 'Z-DINGIN' | 'Z-BEKU';
  kemasan: { satuan: 'kg' | 'karung' | 'dus'; faktor: string };
}

const DAFTAR_BAKU: Array<[string, SpesBahan['dasar'], boolean, SpesBahan['zona']]> = [
  ['Beras', 'g', true, 'Z-KERING'], ['Tepung terigu', 'g', true, 'Z-KERING'], ['Gula pasir', 'g', false, 'Z-KERING'],
  ['Garam', 'g', false, 'Z-KERING'], ['Minyak goreng', 'ml', true, 'Z-KERING'], ['Kecap manis', 'ml', true, 'Z-KERING'],
  ['Saus sambal', 'ml', true, 'Z-KERING'], ['Bawang merah', 'g', true, 'Z-DINGIN'], ['Bawang putih', 'g', true, 'Z-DINGIN'],
  ['Ayam utuh', 'g', true, 'Z-BEKU'], ['Daging sapi', 'g', true, 'Z-BEKU'], ['Telur ayam', 'pcs', true, 'Z-DINGIN'],
  ['Susu cair', 'ml', true, 'Z-DINGIN'], ['Mentega', 'g', true, 'Z-DINGIN'], ['Roti tawar', 'pcs', true, 'Z-DINGIN'],
  ['Cabai merah', 'g', true, 'Z-DINGIN'], ['Tomat', 'g', true, 'Z-DINGIN'], ['Kentang', 'g', true, 'Z-KERING'],
  ['Wortel', 'g', true, 'Z-DINGIN'], ['Kol', 'g', true, 'Z-DINGIN'], ['Udang', 'g', true, 'Z-BEKU'],
  ['Ikan dori', 'g', true, 'Z-BEKU'], ['Tahu', 'g', true, 'Z-DINGIN'], ['Tempe', 'g', true, 'Z-DINGIN'],
  ['Santan', 'ml', true, 'Z-DINGIN'], ['Kopi bubuk', 'g', true, 'Z-KERING'], ['Teh celup', 'pcs', true, 'Z-KERING'],
  ['Coklat bubuk', 'g', true, 'Z-KERING'], ['Merica bubuk', 'g', false, 'Z-KERING'], ['Kaldu bubuk', 'g', true, 'Z-KERING'],
  ['Mi kering', 'g', true, 'Z-KERING'], ['Air mineral galon', 'ml', false, 'Z-KERING'],
];
const DAFTAR_KEMASAN = ['Cup plastik 12oz', 'Tutup cup', 'Sedotan', 'Kotak nasi', 'Kantong plastik', 'Sendok plastik', 'Tisu', 'Label stiker'];
const DAFTAR_HASIL = ['Dada ayam', 'Paha ayam', 'Sayap ayam'];

function kemasanUntuk(id: string, dasar: SpesBahan['dasar']): SpesBahan['kemasan'] {
  if (['BHN-001', 'BHN-002', 'BHN-003'].includes(id)) return { satuan: 'karung', faktor: '25000' };
  if (dasar === 'g') return { satuan: 'kg', faktor: '1000' };
  if (dasar === 'ml') return { satuan: 'dus', faktor: '12000' };
  return { satuan: 'dus', faktor: id === 'BHN-012' ? '30' : '50' };
}

export const BAHAN: readonly SpesBahan[] = [
  ...DAFTAR_BAKU.map(([nama, dasar, kedaluwarsa, zona], i) => {
    const id = `BHN-${String(i + 1).padStart(3, '0')}`;
    return { id, nama, dasar, golongan: 'baku' as const, kedaluwarsa, zona, kemasan: kemasanUntuk(id, dasar) };
  }),
  ...DAFTAR_KEMASAN.map((nama, i) => {
    const id = `BHN-${String(i + 33).padStart(3, '0')}`;
    return { id, nama, dasar: 'pcs' as const, golongan: 'kemasan' as const, kedaluwarsa: false, zona: 'Z-KERING' as const, kemasan: kemasanUntuk(id, 'pcs') };
  }),
  ...DAFTAR_HASIL.map((nama, i) => {
    const id = `BHN-${String(i + 41).padStart(3, '0')}`;
    return { id, nama, dasar: 'g' as const, golongan: 'hasil_breakdown' as const, kedaluwarsa: true, zona: 'Z-BEKU' as const, kemasan: kemasanUntuk(id, 'g') };
  }),
];

/** Satu baris impor sengaja salah (GB-RINCI 9.1): karung tepung 2.500 g, seharusnya 25.000 g. */
export const KONVERSI_SENGAJA_SALAH = { bahan_id: 'BHN-002', satuan_id: 'karung', faktor: '2500', benar: '25000' } as const;

export const VENDOR = [
  { id: 'VND-1', kode: 'V001', nama: 'Vendor Beras Sejahtera', kirim_ke: 'gudang', npwp: '01.000.000.1-001.000', termin: 30 },
  { id: 'VND-2', kode: 'V002', nama: 'Vendor Ayam Segar', kirim_ke: 'gudang', npwp: '01.000.000.2-002.000', termin: 14 },
  { id: 'VND-3', kode: 'V003', nama: 'Vendor Sayur Makmur', kirim_ke: 'gudang', npwp: '01.000.000.3-003.000', termin: 7 },
  { id: 'VND-4', kode: 'V004', nama: 'Vendor Kemasan Tanpa NPWP', kirim_ke: 'gudang', npwp: null, termin: 0 },
  { id: 'VND-5', kode: 'V005', nama: 'Vendor Roti Outlet', kirim_ke: 'outlet', npwp: '01.000.000.5-005.000', termin: 7 },
  { id: 'VND-6', kode: 'V006', nama: 'Vendor Es Batu Outlet', kirim_ke: 'outlet', npwp: '01.000.000.6-006.000', termin: 0 },
  { id: 'VND-7', kode: 'V007', nama: 'Vendor Galon Outlet', kirim_ke: 'outlet', npwp: '01.000.000.7-007.000', termin: 14 },
] as const;

export const OUTLET = [
  { id: 'OUT-P', nama: 'Outlet Pilot', alamat: 'Jl. Contoh No. 1' },
  { id: 'OUT-2', nama: 'Outlet Dua', alamat: 'Jl. Contoh No. 2' },
  { id: 'OUT-3', nama: 'Outlet Tiga', alamat: 'Jl. Contoh No. 3' },
] as const;
export const BADAN_USAHA = 'BU-1';

export type KategoriLot = 'biasa' | 'mendekati' | 'lewat' | 'tanpa';
/** 20 lot saldo awal (H-1). Kedaluwarsa = selisih hari dari H0; null = tanpa kedaluwarsa. */
export const LOT_AWAL: ReadonlyArray<{ kode: string; bahan_id: string; jumlah: number; hari: number | null; kategori: KategoriLot }> = [
  { kode: 'L-015-A', bahan_id: 'BHN-015', jumlah: 15, hari: 5, kategori: 'biasa' },
  { kode: 'L-015-B', bahan_id: 'BHN-015', jumlah: 20, hari: 10, kategori: 'biasa' },
  { kode: 'L-015-C', bahan_id: 'BHN-015', jumlah: 30, hari: 20, kategori: 'biasa' },
  { kode: 'L-005-A', bahan_id: 'BHN-005', jumlah: 50, hari: 60, kategori: 'biasa' },
  { kode: 'L-010-A', bahan_id: 'BHN-010', jumlah: 10000, hari: 7, kategori: 'biasa' },
  { kode: 'L-008-A', bahan_id: 'BHN-008', jumlah: 3000, hari: 1, kategori: 'mendekati' },
  { kode: 'L-016-A', bahan_id: 'BHN-016', jumlah: 2000, hari: 2, kategori: 'mendekati' },
  { kode: 'L-013-A', bahan_id: 'BHN-013', jumlah: 12000, hari: 3, kategori: 'mendekati' },
  { kode: 'L-017-A', bahan_id: 'BHN-017', jumlah: 1500, hari: -2, kategori: 'lewat' },
  { kode: 'L-019-A', bahan_id: 'BHN-019', jumlah: 2500, hari: 0, kategori: 'lewat' },
  { kode: 'L-003-A', bahan_id: 'BHN-003', jumlah: 25000, hari: null, kategori: 'tanpa' },
  { kode: 'L-004-A', bahan_id: 'BHN-004', jumlah: 5000, hari: null, kategori: 'tanpa' },
  { kode: 'L-033-A', bahan_id: 'BHN-033', jumlah: 500, hari: null, kategori: 'tanpa' },
  { kode: 'L-001-A', bahan_id: 'BHN-001', jumlah: 50000, hari: 180, kategori: 'biasa' },
  { kode: 'L-002-A', bahan_id: 'BHN-002', jumlah: 25000, hari: 120, kategori: 'biasa' },
  { kode: 'L-012-A', bahan_id: 'BHN-012', jumlah: 300, hari: 14, kategori: 'biasa' },
  { kode: 'L-011-A', bahan_id: 'BHN-011', jumlah: 5000, hari: 30, kategori: 'biasa' },
  { kode: 'L-021-A', bahan_id: 'BHN-021', jumlah: 3000, hari: 45, kategori: 'biasa' },
  { kode: 'L-026-A', bahan_id: 'BHN-026', jumlah: 2000, hari: 200, kategori: 'biasa' },
  { kode: 'L-009-A', bahan_id: 'BHN-009', jumlah: 4000, hari: 20, kategori: 'biasa' },
];

function tambahHari(tanggal: string, hari: number): string {
  return new Date(Date.parse(`${tanggal}T00:00:00Z`) + hari * 86_400_000).toISOString().slice(0, 10);
}

function detik(basis: string, n: number): string {
  return new Date(Date.parse(basis) + n * 1000).toISOString();
}

export interface RingkasanFixture {
  pengguna: number;
  outlet: number;
  bahan: number;
  versiBahan: number;
  konversi: number;
  vendor: number;
  harga: number;
  lot: number;
}

export async function muatFixtureGb(db: KlienSql): Promise<RingkasanFixture> {
  const acak = prng(BENIH);
  const antara = (min: number, maks: number) => min + Math.floor(acak() * (maks - min + 1));
  let jam = 0;
  const waktu = () => detik('2031-03-24T01:00:00Z', jam++);
  const nomorIntake = new Map<string, number>();
  let konversi = 0;

  async function dokumen(
    jenis: string,
    label: string,
    o: { pengirim?: string; oleh?: string | null; setuju?: string | null; tanggal?: string; pada?: string } = {},
  ): Promise<string> {
    const uuid = uuidDari(`dokumen:${label}`);
    const pengirim = o.pengirim ?? 'gb';
    let nomor: number;
    if (pengirim === 'gb') {
      const r = await db.query('UPDATE gb.penghitung_nomor SET terakhir = terakhir + 1 WHERE jenis = $1 RETURNING terakhir', [jenis]);
      nomor = Number((r.rows[0] as { terakhir: string | number }).terakhir);
    } else {
      nomor = (nomorIntake.get(`${pengirim}/${jenis}`) ?? 0) + 1;
      nomorIntake.set(`${pengirim}/${jenis}`, nomor);
    }
    await db.query(
      `INSERT INTO gb.dokumen (uuid, jenis, pengirim, epoch_pengirim, nomor, versi_kontrak, versi_inti, tanggal_bisnis,
         dibuat_pada, dibuat_oleh, disetujui_oleh)
       VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9, $10)`,
      [uuid, jenis, pengirim, nomor, VERSI_KONTRAK_FIXTURE, pengirim === 'gb' ? VERSI_INTI_FIXTURE : null,
        o.tanggal ?? TANGGAL.HM1, o.pada ?? waktu(), pengirim === 'gb' ? (o.oleh ?? 'ap1') : null, o.setuju ?? null],
    );
    return uuid;
  }

  // ---- pengguna dan peran ----
  for (const p of PENGGUNA) {
    await db.query('INSERT INTO gb.pengguna_gb (pengguna_id, nama, hash_sandi, aktif, dibuat_pada) VALUES ($1, $2, $3, $4, $5)', [
      p.id, p.nama, `contoh$${createHash('sha256').update(`sandi:${p.id}`).digest('hex')}`, p.aktif, waktu(),
    ]);
  }
  for (const p of PENGGUNA) {
    await db.query('INSERT INTO gb.pengguna_peran (pengguna_id, peran, aksi, oleh, pada, alasan) VALUES ($1, $2, $3, $4, $5, $6)', [
      p.id, p.peran, 'beri', p.id === 'ow1' ? null : 'ow1', waktu(), 'fixture',
    ]);
    if (!p.aktif) {
      await db.query('INSERT INTO gb.pengguna_peran (pengguna_id, peran, aksi, oleh, pada, alasan) VALUES ($1, $2, $3, $4, $5, $6)', [
        p.id, p.peran, 'cabut', 'ow1', waktu(), 'pengguna nonaktif',
      ]);
    }
  }

  // ---- satuan, lokasi, zona, periode, epoch ----
  const satuan: Array<[string, string, string]> = [
    ['g', 'gram', 'massa'], ['ml', 'mililiter', 'volume'], ['pcs', 'buah', 'hitung'],
    ['kg', 'kilogram', 'massa'], ['karung', 'karung', 'massa'], ['dus', 'dus', 'hitung'],
  ];
  for (const [id, nama, dimensi] of satuan) {
    await db.query('INSERT INTO gb.satuan (satuan_id, versi, nama, dimensi, dibuat_pada, dibuat_oleh) VALUES ($1, 1, $2, $3, $4, $5)', [id, nama, dimensi, waktu(), 'ap1']);
  }
  await db.query(`INSERT INTO gb.lokasi_gudang (lokasi_id, versi, nama, virtual, dibuat_pada, dibuat_oleh) VALUES
    ('GB-01', 1, 'Gudang Besar 01', false, $1, 'ap1'), ('DP', 1, 'Dalam perjalanan', true, $1, 'ap1')`, [waktu()]);
  for (const [id, nama, suhu] of [['Z-KERING', 'Zona kering', 'kering'], ['Z-DINGIN', 'Zona dingin', 'dingin'], ['Z-BEKU', 'Zona beku', 'beku']]) {
    await db.query('INSERT INTO gb.zona (zona_id, versi, lokasi_id, nama, suhu, dibuat_pada, dibuat_oleh) VALUES ($1, 1, $2, $3, $4, $5, $6)', [id, 'GB-01', nama, suhu, waktu(), 'ap1']);
  }
  for (const [periode, mulai, akhir] of [['2031-03', '2031-02-26', '2031-03-25'], ['2031-04', '2031-03-26', '2031-04-25'], ['2031-05', '2031-04-26', '2031-05-25']]) {
    await db.query('INSERT INTO gb.periode_stok (periode, mulai, akhir, tanggal_opname, dibuat_pada) VALUES ($1, $2, $3, $3, $4)', [periode, mulai, akhir, waktu()]);
  }
  await db.query('INSERT INTO gb.epoch_pemulihan (epoch, dinaikkan_pada, alasan) VALUES (1, $1, $2)', [waktu(), 'awal']);

  // ---- bahan (identitas + dokumen versi + konversi) ----
  const hargaV1 = new Map<string, number>();
  for (const b of BAHAN) {
    await db.query('INSERT INTO gb.id_bahan (bahan_id, sku, dibuat_pada) VALUES ($1, $2, $3)', [b.id, `SKU-${b.id.slice(4)}`, waktu()]);
  }
  async function versiBahan(b: SpesBahan, versi: number, aktif: boolean) {
    const uuid = await dokumen('bahan', `bahan:${b.id}:v${versi}`);
    const dimensi = b.dasar === 'g' ? 'massa' : b.dasar === 'ml' ? 'volume' : 'hitung';
    await db.query(
      `INSERT INTO gb.bahan (uuid, bahan_id, versi, nama, golongan, satuan_dasar, dimensi, berkedaluwarsa, zona_default, aktif)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [uuid, b.id, versi, b.nama, b.golongan, b.dasar, dimensi, b.kedaluwarsa, b.zona, aktif],
    );
    const salah = b.id === KONVERSI_SENGAJA_SALAH.bahan_id && b.kemasan.satuan === KONVERSI_SENGAJA_SALAH.satuan_id;
    await db.query('INSERT INTO gb.satuan_konversi (dokumen_uuid, baris, satuan_id, faktor) VALUES ($1, 1, $2, 1), ($1, 2, $3, $4)', [
      uuid, b.dasar, b.kemasan.satuan, salah ? KONVERSI_SENGAJA_SALAH.faktor : b.kemasan.faktor,
    ]);
    konversi += 2;
  }
  for (const b of BAHAN) await versiBahan(b, 1, true);
  await versiBahan(BAHAN.find((b) => b.id === 'BHN-007') as SpesBahan, 2, false);

  // ---- harga standar: v1 sejak H-1, v2 sejak H0 (BHN-012: H+1, G-S15) ----
  for (const b of BAHAN) {
    const v1 = b.dasar === 'pcs' ? antara(100, 3000) : antara(5, 300);
    hargaV1.set(b.id, v1);
    for (const [versi, harga, sejak] of [
      [1, v1, AWAL_WIB.HM1],
      [2, Math.round((v1 * 105) / 100), b.id === 'BHN-012' ? AWAL_WIB.HP1 : AWAL_WIB.H0],
    ] as const) {
      const uuid = await dokumen('harga_standar', `harga:${b.id}:v${versi}`);
      await db.query('INSERT INTO gb.harga_standar (uuid, bahan_id, versi, berlaku_sejak, harga_rp, alasan) VALUES ($1, $2, $3, $4, $5, $6)', [
        uuid, b.id, versi, sejak, harga, '[contoh]',
      ]);
    }
  }

  // ---- vendor ----
  for (const v of VENDOR) {
    await db.query('INSERT INTO gb.id_vendor (vendor_id, kode, dibuat_pada) VALUES ($1, $2, $3)', [v.id, v.kode, waktu()]);
    const uuid = await dokumen('vendor', `vendor:${v.id}:v1`);
    await db.query(
      'INSERT INTO gb.vendor (uuid, vendor_id, versi, nama, npwp, kirim_ke, termin_default_hari) VALUES ($1, $2, 1, $3, $4, $5, $6)',
      [uuid, v.id, v.nama, v.npwp, v.kirim_ke, v.termin],
    );
  }

  // ---- outlet (dokumen intake dari POS) ----
  for (const o of OUTLET) {
    const uuid = await dokumen('outlet', `outlet:${o.id}:v1`, { pengirim: 'pos' });
    await db.query("INSERT INTO gb.id_outlet (outlet_id, dikenal_dari, dikenal_dari_uuid, dibuat_pada) VALUES ($1, 'dokumen_outlet', $2, $3)", [o.id, uuid, waktu()]);
    await db.query('INSERT INTO gb.outlet (uuid, outlet_id, versi, nama, badan_usaha, alamat_kirim) VALUES ($1, $2, 1, $3, $4, $5)', [
      uuid, o.id, o.nama, BADAN_USAHA, o.alamat,
    ]);
  }

  // ---- par, batas persetujuan, porsi breakdown ----
  for (const b of BAHAN) {
    const par = antara(1, 20) * 100;
    await db.query("INSERT INTO gb.par_gudang (bahan_id, lokasi_id, versi, par, ideal, dibuat_pada, dibuat_oleh) VALUES ($1, 'GB-01', 1, $2, $3, $4, 'ap1')", [
      b.id, par, par * 2, waktu(),
    ]);
  }
  for (const [kode, nilai] of [['waste', 500_000], ['penyesuaian', 500_000], ['opname', 1_000_000], ['po_nominal', 5_000_000], ['verifikasi_hari', 7]] as const) {
    await db.query("INSERT INTO gb.batas_persetujuan (kode, versi, nilai, dibuat_pada, dibuat_oleh) VALUES ($1, 1, $2, $3, 'ow1')", [kode, nilai, waktu()]);
  }
  for (const [hasil, porsi] of [['BHN-041', '0.400000'], ['BHN-042', '0.350000'], ['BHN-043', '0.250000']]) {
    await db.query("INSERT INTO gb.porsi_breakdown (bahan_asal_id, bahan_hasil_id, versi, porsi, dibuat_pada, dibuat_oleh) VALUES ('BHN-010', $1, 1, $2, $3, 'ap1')", [
      hasil, porsi, waktu(),
    ]);
  }

  // ---- saldo awal (KG buat, OW setujui; dokumen dibuat saat Disetujui) → 20 lot ----
  const padaSaldo = '2031-03-24T02:00:00Z';
  const saldoUuid = await dokumen('saldo_awal', 'saldo_awal:GB-01', { oleh: 'kg1', setuju: 'ow1', tanggal: TANGGAL.HM1, pada: padaSaldo });
  await db.query("INSERT INTO gb.saldo_awal (uuid, lokasi_id) VALUES ($1, 'GB-01')", [saldoUuid]);
  for (const [i, l] of LOT_AWAL.entries()) {
    const b = BAHAN.find((x) => x.id === l.bahan_id) as SpesBahan;
    const lotId = uuidDari(`lot:${l.kode}`);
    const kedaluwarsa = l.hari === null ? null : tambahHari(TANGGAL.H0, l.hari);
    await db.query(
      "INSERT INTO gb.lot (lot_id, kode_lot, bahan_id, kedaluwarsa, masuk_pada, asal_dokumen_uuid, asal_jenis) VALUES ($1, $2, $3, $4, $5, $6, 'saldo_awal')",
      [lotId, l.kode, l.bahan_id, kedaluwarsa, padaSaldo, saldoUuid],
    );
    await db.query(
      'INSERT INTO gb.saldo_awal_item (dokumen_uuid, baris, bahan_id, kode_lot, kedaluwarsa, jumlah_dasar, zona_id, lot_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [saldoUuid, i + 1, l.bahan_id, l.kode, kedaluwarsa, l.jumlah, b.zona, lotId],
    );
    await db.query(
      `INSERT INTO gb.buku_mutasi (dokumen_uuid, jenis_dokumen, baris_dokumen, jenis_mutasi, lokasi_id, zona_id, bahan_id, lot_id,
         jumlah, harga_standar_versi, nilai_rp, tanggal_bisnis, periode_stok)
       VALUES ($1, 'saldo_awal', $2, 'saldo_awal', 'GB-01', $3, $4, $5, $6, 1, $7, $8, '2031-03')`,
      [saldoUuid, i + 1, b.zona, l.bahan_id, lotId, l.jumlah, l.jumlah * (hargaV1.get(l.bahan_id) as number), TANGGAL.HM1],
    );
  }
  await db.query("INSERT INTO gb.riwayat_status (dokumen_uuid, status, pada, oleh) VALUES ($1, 'Diajukan', $2, 'kg1'), ($1, 'Disetujui', $3, 'ow1')", [
    saldoUuid, detik(padaSaldo, -600), padaSaldo,
  ]);

  return {
    pengguna: PENGGUNA.length,
    outlet: OUTLET.length,
    bahan: BAHAN.length,
    versiBahan: BAHAN.length + 1,
    konversi,
    vendor: VENDOR.length,
    harga: BAHAN.length * 2,
    lot: LOT_AWAL.length,
  };
}
