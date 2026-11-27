/**
 * Fixture transaksi 6a (GB-RINCI 9.1 baris "Transaksi H0-H+1", tugas 14b) di atas
 * fixture 5b (`muat.ts`), plus baris `kotak_keluar` awal untuk data induk yang terbit.
 *
 * Tafsir paling sempit: jumlah dokumen persis 9.1 (PO 2, penerimaan 3, permintaan 4,
 * keputusan 4, kiriman 5, terima 4, retur 1, terima_retur 1, breakdown 1, waste 2,
 * opname 1 pada H0), dibuat LEWAT FUNGSI LAYANAN (`products/gb/src/layanan`) dengan jam
 * palsu, sehingga M1-M8, penomoran, status, dan `kotak_keluar` dihasilkan aturan yang
 * sama dengan produksi (bukan SQL tangan). Akibatnya berkas ini bergantung pada layanan
 * GB (berbeda dengan `muat.ts` yang mandiri). Angka = [contoh].
 *
 * Dijalankan setelah `muatFixtureGb` + migrasi, di luar transaksi (tiap aksi = satu tx),
 * sebagai `gb_app` atau pemilik skema.
 */
import type { Db } from '../../../products/gb/src/db/db.ts';
import {
  bukaOpname, buatPo, catatWaste, hitungOpname, intake, kirim, putusPermintaan, setujuiOpname, simpanBerkas,
  simpanBreakdown, simpanPenerimaan, terimaRetur, type Konteks,
} from '../../../products/gb/src/layanan/index.ts';
import { TANGGAL, VERSI_KONTRAK_FIXTURE, uuidDari } from './muat.ts';

/** uuid dokumen fixture 6a menurut label. */
export const U6A = (label: string) => uuidDari(`6a:${label}`);

/** Jam fixture 6a (UTC). H0 08:00 WIB = 01:00Z; H+1 08:00 WIB = 2031-03-26T01:00Z. */
const MULAI_H0 = Date.parse('2031-03-25T01:00:00Z');
const MULAI_HP1 = Date.parse('2031-03-26T01:00:00Z');

export interface RingkasanTransaksi6a {
  kotak_keluar_awal: number;
  dokumen: Record<string, number>;
}

/**
 * Baris `kotak_keluar` awal: satu per dokumen data induk GB yang terbit ke POS
 * (`bahan`, `vendor`, `harga_standar`; GB-RINCI 5.b) yang dimuat fixture 5b tanpa
 * kotak keluar. Bentuk amplop dan `isi` sama dengan `simpanDokumen`/`induk.ts`.
 * Idempoten (`dokumen_uuid` unik).
 */
export async function muatKotakKeluarAwal(db: Db): Promise<number> {
  const dok = (await db.query<{ uuid: string; jenis: string; nomor: number; epoch: number; versi_kontrak: string; dibuat_pada: Date; tanggal_bisnis: string }>(
    `SELECT d.uuid::text, d.jenis, d.nomor::int, d.epoch_pengirim::int AS epoch, d.versi_kontrak, d.dibuat_pada, d.tanggal_bisnis::text
     FROM gb.dokumen d
     WHERE d.pengirim = 'gb' AND d.jenis IN ('bahan', 'vendor', 'harga_standar') AND d.membalik_uuid IS NULL
       AND NOT EXISTS (SELECT 1 FROM gb.kotak_keluar k WHERE k.dokumen_uuid = d.uuid)
     ORDER BY d.dibuat_pada, d.jenis, d.nomor`)).rows;
  let n = 0;
  for (const d of dok) {
    let isi: Record<string, unknown>;
    if (d.jenis === 'bahan') {
      const b = (await db.query<Record<string, unknown>>(
        `SELECT b.bahan_id, i.sku, b.versi, b.nama, b.golongan, b.satuan_dasar, b.dimensi, b.berkedaluwarsa, b.zona_default, b.aktif, b.usulan_uuid::text
         FROM gb.bahan b JOIN gb.id_bahan i ON i.bahan_id = b.bahan_id WHERE b.uuid = $1`, [d.uuid])).rows[0]!;
      const konversi = (await db.query<{ satuan_id: string; faktor: string }>(
        'SELECT satuan_id, faktor::text FROM gb.satuan_konversi WHERE dokumen_uuid = $1 ORDER BY baris', [d.uuid])).rows;
      isi = { ...b, konversi };
    } else if (d.jenis === 'vendor') {
      isi = (await db.query<Record<string, unknown>>(
        `SELECT v.vendor_id, i.kode, v.versi, v.nama, v.npwp, v.kirim_ke, v.termin_default_hari, v.aktif, v.usulan_uuid::text
         FROM gb.vendor v JOIN gb.id_vendor i ON i.vendor_id = v.vendor_id WHERE v.uuid = $1`, [d.uuid])).rows[0]!;
    } else {
      const h = (await db.query<{ bahan_id: string; versi: number; berlaku_sejak: Date; harga_rp: string; alasan: string | null }>(
        'SELECT bahan_id, versi, berlaku_sejak, harga_rp::text, alasan FROM gb.harga_standar WHERE uuid = $1', [d.uuid])).rows[0]!;
      isi = { bahan_id: h.bahan_id, versi: h.versi, berlaku_sejak: new Date(h.berlaku_sejak).toISOString(), harga_rp: h.harga_rp, alasan: h.alasan };
    }
    const pada = new Date(d.dibuat_pada);
    const payload = {
      uuid: d.uuid, jenis: d.jenis, nomor: d.nomor, pengirim: 'gb', epoch_pengirim: d.epoch, versi_kontrak: d.versi_kontrak,
      dibuat_pada: pada.toISOString(), tanggal_bisnis: d.tanggal_bisnis, membalik_uuid: null, isi,
    };
    await db.query(
      `INSERT INTO gb.kotak_keluar (dokumen_uuid, penerima, jenis, nomor, payload, coba_lagi_pada, dibuat_pada)
       VALUES ($1, 'pos', $2, $3, $4, $5, $5) ON CONFLICT (dokumen_uuid) DO NOTHING`,
      [d.uuid, d.jenis, d.nomor, JSON.stringify(payload), pada]);
    n++;
  }
  return n;
}

const LOT = (kode: string) => uuidDari(`lot:${kode}`);

/** Badan intake POS→GB untuk fixture. */
function badan(jenis: string, nomor: number, label: string, tanggal: string, pada: Date, isi: Record<string, unknown>) {
  return {
    uuid: U6A(label), jenis, nomor, pengirim: 'pos', epoch_pengirim: 1, versi_kontrak: VERSI_KONTRAK_FIXTURE,
    dibuat_pada: pada.toISOString(), tanggal_bisnis: tanggal, membalik_uuid: null, isi,
  };
}

/**
 * Muat transaksi 6a. `db` = koneksi tanpa transaksi terbuka. Mengembalikan jumlah
 * dokumen per jenis yang dibuat (pengirim gb dan pos). Tidak idempoten: panggil sekali
 * per basis data (uuid tetap → panggilan kedua ditolak `KONFLIK_ISI`/duplikat).
 */
export async function muatTransaksi6a(db: Db): Promise<RingkasanTransaksi6a> {
  let jam = MULAI_H0;
  const k: Konteks = { db, jam: () => new Date(jam) };
  /** Majukan jam 5 menit per langkah agar urutan waktu tegas. */
  const langkah = () => { jam += 5 * 60_000; return new Date(jam); };
  const { H0, HP1 } = TANGGAL;
  const tambahHari = (t: string, n: number) => new Date(Date.parse(`${t}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const pos = { permintaan: 0, terima_kiriman: 0, retur: 0 };
  const masuk = async (jenis: keyof typeof pos, label: string, tanggal: string, isi: Record<string, unknown>) => {
    const pada = langkah();
    pos[jenis]++;
    return intake(k, { pengirim: 'pos', badan: badan(jenis, pos[jenis], label, tanggal, pada, isi) });
  };

  const kotakAwal = await muatKotakKeluarAwal(db);

  // ======================= H0 =======================
  // PO (AP), di bawah batas OW → Disetujui otomatis
  langkah();
  await buatPo(k, { uuid: U6A('po-1'), oleh: 'ap1', vendor_id: 'VND-1', item: [
    { bahan_id: 'BHN-001', jumlah: '2', satuan_id: 'karung', harga_beli_rp: '600000' },
    { bahan_id: 'BHN-003', jumlah: '1', satuan_id: 'karung', harga_beli_rp: '300000' },
  ] });
  langkah();
  await buatPo(k, { uuid: U6A('po-2'), oleh: 'ap1', vendor_id: 'VND-2', item: [
    { bahan_id: 'BHN-010', jumlah: '20', satuan_id: 'kg', harga_beli_rp: '1000000' },
    { bahan_id: 'BHN-011', jumlah: '10', satuan_id: 'kg', harga_beli_rp: '1500000' },
  ] });
  // penerimaan 1 (PO-1 penuh), 2 (PO-2 sebagian)
  langkah();
  await simpanPenerimaan(k, {
    uuid: U6A('penerimaan-1'), oleh: 'sg1', po_uuid: U6A('po-1'), vendor_id: 'VND-1', nomor_faktur: 'F-6A-001', tanggal_faktur: H0,
    item: [
      { po_baris: 1, bahan_id: 'BHN-001', jumlah: '2', satuan_id: 'karung', kedaluwarsa: tambahHari(H0, 200), harga_faktur_rp: '600000' },
      { po_baris: 2, bahan_id: 'BHN-003', jumlah: '1', satuan_id: 'karung', harga_faktur_rp: '300000' },
    ],
  });
  langkah();
  await simpanPenerimaan(k, {
    uuid: U6A('penerimaan-2'), oleh: 'sg1', po_uuid: U6A('po-2'), vendor_id: 'VND-2', nomor_faktur: 'F-6A-002', tanggal_faktur: H0,
    item: [{ po_baris: 1, bahan_id: 'BHN-010', jumlah: '10', satuan_id: 'kg', kedaluwarsa: tambahHari(H0, 10), harga_faktur_rp: '500000' }],
  });

  // permintaan POS (intake) 1-3
  await masuk('permintaan', 'permintaan-1', H0, { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-015', bahan_versi: 1, jumlah: '40', satuan_id: 'pcs' }] });
  await masuk('permintaan', 'permintaan-2', H0, { outlet_id: 'OUT-2', item: [{ bahan_id: 'BHN-005', bahan_versi: 1, jumlah: '30', satuan_id: 'ml' }] });
  await masuk('permintaan', 'permintaan-3', H0, { outlet_id: 'OUT-3', item: [
    { bahan_id: 'BHN-001', bahan_versi: 1, jumlah: '10000', satuan_id: 'g' },
    { bahan_id: 'BHN-008', bahan_versi: 1, jumlah: '1000', satuan_id: 'g' },
  ] });

  // keputusan 1-3 (KG, penuh)
  for (const [n, baris] of [[1, [1]], [2, [1]], [3, [1, 2]]] as const) {
    const jumlah = n === 1 ? ['40'] : n === 2 ? ['30'] : ['10000', '1000'];
    langkah();
    await putusPermintaan(k, {
      uuid: U6A(`keputusan-${n}`), oleh: 'kg1', permintaan_uuid: U6A(`permintaan-${n}`),
      item: baris.map((b, i) => ({ permintaan_baris: b, jumlah_kirim: jumlah[i]! })),
    });
  }

  // kiriman 1-4 (SG): FEFO BHN-015 15/20/5 (G-S9); permintaan-3 dikirim dua kali
  langkah();
  await kirim(k, { uuid: U6A('kiriman-1'), oleh: 'sg1', keputusan_uuid: U6A('keputusan-1'), item: [{ keputusan_baris: 1, jumlah: '40' }] });
  langkah();
  await kirim(k, { uuid: U6A('kiriman-2'), oleh: 'sg1', keputusan_uuid: U6A('keputusan-2'), item: [{ keputusan_baris: 1, jumlah: '30' }] });
  langkah();
  await kirim(k, { uuid: U6A('kiriman-3'), oleh: 'sg1', keputusan_uuid: U6A('keputusan-3'), item: [{ keputusan_baris: 1, jumlah: '6000' }] });
  langkah();
  await kirim(k, { uuid: U6A('kiriman-4'), oleh: 'sg1', keputusan_uuid: U6A('keputusan-3'), item: [{ keputusan_baris: 1, jumlah: '4000' }, { keputusan_baris: 2, jumlah: '1000' }] });

  // terima_kiriman (intake) 1-4: kiriman-2 kurang 5 ml → Ada selisih (sisa DP 5)
  const terima = async (n: number, outlet: string, item: Array<[string, string, string]>) =>
    masuk('terima_kiriman', `terima-${n}`, H0, {
      kiriman_uuid: U6A(`kiriman-${n}`), outlet_id: outlet, diterima_pada: new Date(jam + 60_000).toISOString(),
      item: item.map(([bahan_id, jumlah_diterima, satuan_id]) => ({ bahan_id, bahan_versi: 1, jumlah_diterima, satuan_id })),
    });
  await terima(1, 'OUT-P', [['BHN-015', '40', 'pcs']]);
  await terima(2, 'OUT-2', [['BHN-005', '25', 'ml']]);
  await terima(3, 'OUT-3', [['BHN-001', '6000', 'g']]);
  await terima(4, 'OUT-3', [['BHN-001', '4000', 'g'], ['BHN-008', '1000', 'g']]);

  // retur (intake) lot dikenal L-015-A, terima_retur (SG) lengkap
  await masuk('retur', 'retur-1', H0, {
    outlet_id: 'OUT-P', alasan: 'berlebih', kiriman_uuid: U6A('kiriman-1'),
    item: [{ bahan_id: 'BHN-015', lot_id: LOT('L-015-A'), kedaluwarsa: tambahHari(H0, 5), jumlah: '5', satuan_id: 'pcs' }],
  });
  langkah();
  await terimaRetur(k, { uuid: U6A('terima-retur-1'), oleh: 'sg1', retur_uuid: U6A('retur-1'), item: [{ retur_baris: 1, jumlah_fisik: '5' }] });

  // breakdown ayam utuh 10 kg → 9,2 kg (G-S11)
  langkah();
  await simpanBreakdown(k, { uuid: U6A('breakdown-1'), oleh: 'sg1', bahan_asal_id: 'BHN-010', jumlah_asal: '10000', hasil: [
    { bahan_hasil_id: 'BHN-041', jumlah_aktual: '4000' }, { bahan_hasil_id: 'BHN-042', jumlah_aktual: '3500' }, { bahan_hasil_id: 'BHN-043', jumlah_aktual: '1700' },
  ] });

  // waste 2 (lot lewat; foto wajib → berkas tersimpan)
  for (const [n, oleh, bahan, jumlah] of [[1, 'sg1', 'BHN-017', '1500'], [2, 'kg1', 'BHN-019', '500']] as const) {
    const berkas = U6A(`berkas-waste-${n}`);
    langkah();
    await simpanBerkas(k, { oleh, berkas_id: berkas, sha256: `${n}`.repeat(64), kunci_bucket: `foto/6a/waste-${n}.jpg`, tertunda: false });
    langkah();
    await catatWaste(k, { uuid: U6A(`waste-${n}`), oleh, alasan: 'kedaluwarsa', berkas_foto: berkas, item: [{ bahan_id: bahan, jumlah }] });
  }

  // opname H0 (tanggal opname periode 2031-03): KG buka, SG hitung (garam −10 g), OW setujui
  const opname = U6A('opname-1');
  langkah();
  await bukaOpname(k, { draf_id: opname, oleh: 'kg1' });
  const bersaldo = (await db.query<{ lot_id: string; jumlah: string }>(
    "SELECT lot_id::text, jumlah::text FROM gb.saldo_lot WHERE lokasi_id = 'GB-01' AND jumlah > 0 ORDER BY lot_id")).rows;
  langkah();
  await hitungOpname(k, { draf_id: opname, oleh: 'sg1', item: bersaldo.map((b) => ({ lot_id: b.lot_id, fisik: b.lot_id === LOT('L-004-A') ? '4990' : b.jumlah })) });
  langkah();
  await setujuiOpname(k, { draf_id: opname, oleh: 'ow1' });

  // ======================= H+1 =======================
  jam = MULAI_HP1;
  await masuk('permintaan', 'permintaan-4', HP1, { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-010', bahan_versi: 1, jumlah: '5000', satuan_id: 'g' }] });
  langkah();
  await putusPermintaan(k, { uuid: U6A('keputusan-4'), oleh: 'kg1', permintaan_uuid: U6A('permintaan-4'), item: [{ permintaan_baris: 1, jumlah_kirim: '5000' }] });
  langkah();
  // kiriman-5 tanpa terima: Dikirim, lalu Terlambat setelah batas (pekerja)
  await kirim(k, { uuid: U6A('kiriman-5'), oleh: 'sg1', keputusan_uuid: U6A('keputusan-4'), item: [{ keputusan_baris: 1, jumlah: '5000' }] });
  langkah();
  await simpanPenerimaan(k, {
    uuid: U6A('penerimaan-3'), oleh: 'sg1', po_uuid: U6A('po-2'), vendor_id: 'VND-2', nomor_faktur: 'F-6A-003', tanggal_faktur: HP1,
    item: [
      { po_baris: 1, bahan_id: 'BHN-010', jumlah: '10', satuan_id: 'kg', kedaluwarsa: tambahHari(HP1, 10), harga_faktur_rp: '500000' },
      { po_baris: 2, bahan_id: 'BHN-011', jumlah: '10', satuan_id: 'kg', kedaluwarsa: tambahHari(H0, 30), harga_faktur_rp: '1500000' },
    ],
  });

  const r = await db.query<{ jenis: string; n: number }>(
    `SELECT jenis, count(*)::int AS n FROM gb.dokumen WHERE tanggal_bisnis IN ($1, $2) GROUP BY jenis ORDER BY jenis`, [H0, HP1]);
  return { kotak_keluar_awal: kotakAwal, dokumen: Object.fromEntries(r.rows.map((x) => [x.jenis, x.n])) };
}
