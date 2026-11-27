/** Data induk berversi yang terbit ke POS: bahan, vendor, harga_standar (GB-RINCI 3.12; tugas 7-8, minimal). */
import { barisPertama, hariIni, jalankan, simpanDokumen, wajibIzin, type Konteks } from './dasar.ts';
import { galat } from './galat.ts';
import { periksaIzin } from './izin.ts';
import { muatPengguna } from './dasar.ts';

export interface MasukanBahan {
  uuid: string;
  oleh: string;
  bahan_id: string;
  sku?: string;
  nama: string;
  golongan: 'baku' | 'kemasan' | 'hasil_breakdown';
  satuan_dasar: string;
  dimensi: 'massa' | 'volume' | 'hitung';
  berkedaluwarsa: boolean;
  zona_default: string | null;
  aktif: boolean;
  usulan_uuid?: string | null;
  konversi: Array<{ satuan_id: string; faktor: string }>;
}

/** Versi baru bahan (atau nonaktif = versi baru `aktif=false`); SKU tidak pernah diganti. */
export function simpanBahan(k: Konteks, m: MasukanBahan) {
  return jalankan(k, { aksi: 'induk.ubah', oleh: m.oleh, idempoten: { uuid: m.uuid, isi: m } }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'induk.ubah');
    const id = await barisPertama<{ sku: string }>(tx, 'SELECT sku FROM gb.id_bahan WHERE bahan_id = $1', [m.bahan_id]);
    if (!id) {
      if (!m.sku) galat('BENTUK_RUSAK', 'SKU wajib untuk bahan baru');
      await tx.query('INSERT INTO gb.id_bahan (bahan_id, sku, dibuat_pada) VALUES ($1, $2, $3)', [m.bahan_id, m.sku, k.jam()]);
    } else if (m.sku && m.sku !== id.sku) galat('BENTUK_RUSAK', 'SKU tidak bisa diganti');
    if (!m.konversi.some((c) => c.satuan_id === m.satuan_dasar)) galat('BENTUK_RUSAK', 'konversi satuan dasar wajib');
    const versi = ((await barisPertama<{ v: number }>(tx, 'SELECT coalesce(max(versi), 0)::int AS v FROM gb.bahan WHERE bahan_id = $1', [m.bahan_id]))!.v) + 1;
    const h = await simpanDokumen(tx, k, {
      uuid: m.uuid, jenis: 'bahan', tanggal_bisnis: hariIni(k), dibuat_oleh: m.oleh,
      kepala: {
        bahan_id: m.bahan_id, versi, nama: m.nama, golongan: m.golongan, satuan_dasar: m.satuan_dasar, dimensi: m.dimensi,
        berkedaluwarsa: m.berkedaluwarsa, zona_default: m.zona_default, aktif: m.aktif, usulan_uuid: m.usulan_uuid ?? null,
      },
      butir: [{ tabel: 'satuan_konversi', baris: m.konversi.map((c, i) => ({ baris: i + 1, satuan_id: c.satuan_id, faktor: c.faktor })) }],
      terbit: {
        bahan_id: m.bahan_id, sku: m.sku ?? id!.sku, versi, nama: m.nama, golongan: m.golongan, satuan_dasar: m.satuan_dasar, dimensi: m.dimensi,
        berkedaluwarsa: m.berkedaluwarsa, zona_default: m.zona_default, aktif: m.aktif, usulan_uuid: m.usulan_uuid ?? null, konversi: m.konversi,
      },
    });
    return { uuid: h.uuid, nomor: h.nomor, versi };
  });
}

export interface MasukanVendor {
  uuid: string;
  oleh: string;
  vendor_id: string;
  kode?: string;
  nama: string;
  npwp: string | null;
  kirim_ke: 'gudang' | 'outlet';
  termin_default_hari: number;
  aktif: boolean;
  usulan_uuid?: string | null;
}

export function simpanVendor(k: Konteks, m: MasukanVendor) {
  return jalankan(k, { aksi: 'induk.ubah', oleh: m.oleh, idempoten: { uuid: m.uuid, isi: m } }, async (tx) => {
    await wajibIzin(tx, m.oleh, 'induk.ubah');
    const id = await barisPertama<{ kode: string }>(tx, 'SELECT kode FROM gb.id_vendor WHERE vendor_id = $1', [m.vendor_id]);
    if (!id) {
      if (!m.kode) galat('BENTUK_RUSAK', 'kode wajib untuk vendor baru');
      await tx.query('INSERT INTO gb.id_vendor (vendor_id, kode, dibuat_pada) VALUES ($1, $2, $3)', [m.vendor_id, m.kode, k.jam()]);
    }
    if (m.usulan_uuid) {
      const s = await barisPertama<{ status: string }>(tx, 'SELECT status FROM gb.riwayat_status WHERE dokumen_uuid = $1 ORDER BY id DESC LIMIT 1', [m.usulan_uuid]);
      if (s?.status !== 'Disetujui') galat('STATUS_TIDAK_SAH', 'usulan belum disetujui');
    }
    const versi = ((await barisPertama<{ v: number }>(tx, 'SELECT coalesce(max(versi), 0)::int AS v FROM gb.vendor WHERE vendor_id = $1', [m.vendor_id]))!.v) + 1;
    const h = await simpanDokumen(tx, k, {
      uuid: m.uuid, jenis: 'vendor', tanggal_bisnis: hariIni(k), dibuat_oleh: m.oleh,
      kepala: { vendor_id: m.vendor_id, versi, nama: m.nama, npwp: m.npwp, kirim_ke: m.kirim_ke, termin_default_hari: m.termin_default_hari, aktif: m.aktif, usulan_uuid: m.usulan_uuid ?? null },
      terbit: { vendor_id: m.vendor_id, kode: m.kode ?? id!.kode, versi, nama: m.nama, npwp: m.npwp, kirim_ke: m.kirim_ke, termin_default_hari: m.termin_default_hari, aktif: m.aktif, usulan_uuid: m.usulan_uuid ?? null },
    });
    return { uuid: h.uuid, nomor: h.nomor, versi };
  });
}

export function simpanHargaStandar(k: Konteks, m: { uuid: string; oleh: string; bahan_id: string; berlaku_sejak: string; harga_rp: string; alasan?: string | null }) {
  return jalankan(k, { aksi: 'harga.ubah', oleh: m.oleh, idempoten: { uuid: m.uuid, isi: m } }, async (tx) => {
    periksaIzin(await muatPengguna(tx, m.oleh), 'harga.ubah');
    if (!/^\d+$/.test(m.harga_rp)) galat('BENTUK_RUSAK', 'harga ≥ 0 integer');
    const versi = ((await barisPertama<{ v: number }>(tx, 'SELECT coalesce(max(versi), 0)::int AS v FROM gb.harga_standar WHERE bahan_id = $1', [m.bahan_id]))!.v) + 1;
    const h = await simpanDokumen(tx, k, {
      uuid: m.uuid, jenis: 'harga_standar', tanggal_bisnis: hariIni(k), dibuat_oleh: m.oleh,
      kepala: { bahan_id: m.bahan_id, versi, berlaku_sejak: new Date(m.berlaku_sejak), harga_rp: m.harga_rp, alasan: m.alasan ?? null },
      terbit: { bahan_id: m.bahan_id, versi, berlaku_sejak: new Date(m.berlaku_sejak).toISOString(), harga_rp: m.harga_rp, alasan: m.alasan ?? null },
    });
    return { uuid: h.uuid, nomor: h.nomor, versi };
  });
}
