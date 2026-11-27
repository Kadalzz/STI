-- 0009: kontrak terbitan (GB-RINCI 2.7, 5.c). Dihasilkan sekali dari katalog lalu ditinjau;
-- daftar kolom eksplisit (tanpa SELECT *), bukan security_invoker, pemilik = peran migrasi,
-- SELECT hanya untuk pembaca_terbitan. Tanpa kolom *_oleh, hash_*, payload.
-- Kolom hanya bertambah; ganti/hapus kolom = view baru _v2 dan terbit_versi naik.

CREATE OR REPLACE VIEW gb.terbit_bahan AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.bahan_id,
  t.versi,
  t.nama,
  t.golongan,
  t.satuan_dasar,
  t.dimensi,
  t.berkedaluwarsa,
  t.zona_default,
  t.aktif,
  t.usulan_uuid
FROM gb.bahan t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_vendor AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.vendor_id,
  t.versi,
  t.nama,
  t.npwp,
  t.kirim_ke,
  t.termin_default_hari,
  t.aktif,
  t.usulan_uuid
FROM gb.vendor t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_harga_standar AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.bahan_id,
  t.versi,
  t.berlaku_sejak,
  t.harga_rp,
  t.alasan
FROM gb.harga_standar t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_outlet AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.outlet_id,
  t.versi,
  t.nama,
  t.badan_usaha,
  t.alamat_kirim,
  t.aktif
FROM gb.outlet t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_usulan_data AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.outlet_id,
  t.tipe,
  t.isi,
  t.alasan
FROM gb.usulan_data t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_permintaan AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.outlet_id,
  t.catatan
FROM gb.permintaan t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_keputusan_permintaan AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.permintaan_uuid
FROM gb.keputusan_permintaan t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_kiriman AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.keputusan_uuid,
  t.permintaan_uuid,
  t.outlet_id,
  t.outlet_versi,
  t.dikirim_pada,
  t.batas_terima_pada
FROM gb.kiriman t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_terima_kiriman AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.kiriman_uuid,
  t.outlet_id,
  t.diterima_pada
FROM gb.terima_kiriman t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_retur AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.outlet_id,
  t.alasan,
  t.rujukan_kiriman
FROM gb.retur_dok t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_terima_retur AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.retur_uuid
FROM gb.terima_retur t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_po AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.vendor_id,
  t.vendor_versi,
  t.lokasi_id,
  t.total_rp,
  t.rencana_datang
FROM gb.po t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_penerimaan AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.po_uuid,
  t.vendor_id,
  t.vendor_versi,
  t.nomor_faktur,
  t.tanggal_faktur,
  t.jatuh_tempo,
  t.termin_hari,
  t.berkas_surat_jalan
FROM gb.penerimaan t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_breakdown AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.bahan_asal_id,
  t.jumlah_asal,
  t.dimensi,
  t.susut,
  t.porsi_versi
FROM gb.breakdown t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_waste AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.alasan,
  t.berkas_foto
FROM gb.waste t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_penyesuaian AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.alasan,
  t.rujukan_uuid
FROM gb.penyesuaian t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_opname AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.lokasi_id,
  t.tanggal_opname,
  t.draf_id
FROM gb.opname t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_saldo_awal AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.lokasi_id
FROM gb.saldo_awal t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_verifikasi_selisih AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.kiriman_uuid
FROM gb.verifikasi_selisih t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_keluar_manual AS
SELECT
  t.xid8,
  t.nomor_baris,
  d.uuid,
  d.jenis,
  d.nomor,
  d.pengirim,
  d.epoch_pengirim,
  d.versi_kontrak,
  d.versi_inti,
  d.tanggal_bisnis,
  d.dibuat_pada,
  d.membalik_uuid,
  d.tanda,
  d.override_alasan,
  t.outlet_id,
  t.keterangan
FROM gb.keluar_manual t
JOIN gb.dokumen d ON d.uuid = t.uuid;

CREATE OR REPLACE VIEW gb.terbit_satuan_konversi AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  satuan_id,
  faktor
FROM gb.satuan_konversi;

CREATE OR REPLACE VIEW gb.terbit_po_item AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  bahan_id,
  bahan_versi,
  jumlah_beli,
  satuan_id,
  jumlah_dasar,
  harga_beli_rp
FROM gb.po_item;

CREATE OR REPLACE VIEW gb.terbit_penerimaan_item AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  po_baris,
  bahan_id,
  bahan_versi,
  jumlah_asal,
  satuan_id,
  jumlah_dasar,
  kedaluwarsa,
  lot_id,
  zona_id,
  harga_faktur_rp,
  harga_standar_versi
FROM gb.penerimaan_item;

CREATE OR REPLACE VIEW gb.terbit_permintaan_item AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  bahan_id,
  bahan_dilaporkan,
  bahan_versi,
  jumlah_asal,
  satuan_id,
  jumlah_dasar
FROM gb.permintaan_item;

CREATE OR REPLACE VIEW gb.terbit_keputusan_permintaan_item AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  permintaan_baris,
  bahan_id,
  diminta,
  jumlah_kirim,
  hasil,
  alasan
FROM gb.keputusan_permintaan_item;

CREATE OR REPLACE VIEW gb.terbit_kiriman_item AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  keputusan_baris,
  bahan_id,
  bahan_versi,
  lot_id,
  kedaluwarsa,
  jumlah_dasar,
  harga_standar_versi,
  nilai_rp
FROM gb.kiriman_item;

CREATE OR REPLACE VIEW gb.terbit_terima_kiriman_item AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  bahan_id,
  bahan_dilaporkan,
  bahan_versi,
  jumlah_asal,
  satuan_id,
  jumlah_diterima,
  jumlah_diterapkan,
  jumlah_kelebihan
FROM gb.terima_kiriman_item;

CREATE OR REPLACE VIEW gb.terbit_retur_item AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  bahan_id,
  bahan_dilaporkan,
  lot_dilaporkan,
  kedaluwarsa_usulan,
  jumlah_asal,
  satuan_id,
  jumlah_dasar
FROM gb.retur_item;

CREATE OR REPLACE VIEW gb.terbit_terima_retur_item AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  retur_baris,
  bahan_id,
  lot_id,
  kedaluwarsa,
  jumlah_dikirim,
  jumlah_fisik,
  zona_id
FROM gb.terima_retur_item;

CREATE OR REPLACE VIEW gb.terbit_verifikasi_selisih_item AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  bahan_id,
  lot_id,
  selisih,
  hasil,
  alasan
FROM gb.verifikasi_selisih_item;

CREATE OR REPLACE VIEW gb.terbit_keluar_manual_item AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  bahan_id,
  lot_id,
  jumlah_dasar,
  harga_standar_versi,
  nilai_rp
FROM gb.keluar_manual_item;

CREATE OR REPLACE VIEW gb.terbit_breakdown_asal AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  lot_id,
  bahan_id,
  jumlah
FROM gb.breakdown_asal;

CREATE OR REPLACE VIEW gb.terbit_breakdown_hasil AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  bahan_hasil_id,
  dimensi,
  jumlah_aktual,
  lot_id,
  kedaluwarsa,
  nilai_rp
FROM gb.breakdown_hasil;

CREATE OR REPLACE VIEW gb.terbit_opname_item AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  lot_id,
  bahan_id,
  sistem_saat_hitung,
  saldo_saat_setuju,
  fisik,
  jumlah_asal,
  satuan_hitung,
  adj
FROM gb.opname_item;

CREATE OR REPLACE VIEW gb.terbit_waste_item AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  lot_id,
  bahan_id,
  jumlah_dasar
FROM gb.waste_item;

CREATE OR REPLACE VIEW gb.terbit_penyesuaian_item AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  lokasi_id,
  lot_id,
  bahan_id,
  jumlah,
  kiriman_uuid
FROM gb.penyesuaian_item;

CREATE OR REPLACE VIEW gb.terbit_saldo_awal_item AS
SELECT
  xid8,
  nomor_baris,
  dokumen_uuid,
  baris,
  bahan_id,
  kode_lot,
  kedaluwarsa,
  jumlah_dasar,
  zona_id,
  lot_id
FROM gb.saldo_awal_item;

CREATE OR REPLACE VIEW gb.terbit_id_bahan AS
SELECT
  xid8,
  nomor_baris,
  bahan_id,
  sku,
  dibuat_pada
FROM gb.id_bahan;

CREATE OR REPLACE VIEW gb.terbit_id_vendor AS
SELECT
  xid8,
  nomor_baris,
  vendor_id,
  kode,
  dibuat_pada
FROM gb.id_vendor;

CREATE OR REPLACE VIEW gb.terbit_id_outlet AS
SELECT
  xid8,
  nomor_baris,
  outlet_id,
  dikenal_dari,
  dikenal_dari_uuid,
  dibuat_pada
FROM gb.id_outlet;

CREATE OR REPLACE VIEW gb.terbit_satuan AS
SELECT
  xid8,
  nomor_baris,
  satuan_id,
  versi,
  nama,
  dimensi,
  aktif,
  dibuat_pada
FROM gb.satuan;

CREATE OR REPLACE VIEW gb.terbit_lokasi_gudang AS
SELECT
  xid8,
  nomor_baris,
  lokasi_id,
  versi,
  nama,
  virtual,
  aktif,
  dibuat_pada
FROM gb.lokasi_gudang;

CREATE OR REPLACE VIEW gb.terbit_zona AS
SELECT
  xid8,
  nomor_baris,
  zona_id,
  versi,
  lokasi_id,
  nama,
  suhu,
  aktif,
  dibuat_pada
FROM gb.zona;

CREATE OR REPLACE VIEW gb.terbit_par_gudang AS
SELECT
  xid8,
  nomor_baris,
  bahan_id,
  lokasi_id,
  versi,
  par,
  ideal,
  aktif,
  dibuat_pada
FROM gb.par_gudang;

CREATE OR REPLACE VIEW gb.terbit_batas_persetujuan AS
SELECT
  xid8,
  nomor_baris,
  kode,
  versi,
  nilai,
  aktif,
  dibuat_pada
FROM gb.batas_persetujuan;

CREATE OR REPLACE VIEW gb.terbit_porsi_breakdown AS
SELECT
  xid8,
  nomor_baris,
  bahan_asal_id,
  bahan_hasil_id,
  versi,
  porsi,
  aktif,
  dibuat_pada
FROM gb.porsi_breakdown;

CREATE OR REPLACE VIEW gb.terbit_buku_mutasi AS
SELECT
  xid8,
  nomor_baris,
  mutasi_id,
  dokumen_uuid,
  jenis_dokumen,
  baris_dokumen,
  jenis_mutasi,
  lokasi_id,
  zona_id,
  bahan_id,
  lot_id,
  jumlah,
  kiriman_uuid,
  harga_standar_versi,
  nilai_rp,
  tanggal_bisnis,
  periode_stok,
  tanda,
  membalik_mutasi_id
FROM gb.buku_mutasi;

CREATE OR REPLACE VIEW gb.terbit_lot AS
SELECT
  xid8,
  nomor_baris,
  lot_id,
  kode_lot,
  bahan_id,
  kedaluwarsa,
  masuk_pada,
  asal_dokumen_uuid,
  asal_jenis,
  lot_asal_id
FROM gb.lot;

CREATE OR REPLACE VIEW gb.terbit_periode_stok AS
SELECT
  xid8,
  nomor_baris,
  periode,
  mulai,
  akhir,
  tanggal_opname,
  dibuat_pada
FROM gb.periode_stok;

CREATE OR REPLACE VIEW gb.terbit_kunci_stok AS
SELECT
  xid8,
  nomor_baris,
  kunci_id,
  lokasi_id,
  tanggal_kunci,
  opname_uuid,
  dibuat_pada
FROM gb.kunci_stok;

CREATE OR REPLACE VIEW gb.terbit_berkas AS
SELECT
  xid8,
  nomor_baris,
  berkas_id,
  kunci_bucket,
  sha256,
  dibuat_pada
FROM gb.berkas;

CREATE OR REPLACE VIEW gb.terbit_epoch AS
SELECT
  xid8,
  nomor_baris,
  epoch,
  dinaikkan_pada,
  alasan
FROM gb.epoch_pemulihan;

CREATE OR REPLACE VIEW gb.terbit_detak AS
SELECT
  xid8,
  nomor_baris,
  id,
  pada
FROM gb.detak;

CREATE OR REPLACE VIEW gb.terbit_ringkasan_harian AS
SELECT
  xid8,
  nomor_baris,
  tanggal_bisnis,
  versi,
  isi,
  dibuat_pada
FROM gb.ringkasan_harian;

CREATE OR REPLACE VIEW gb.terbit_status AS
SELECT
  xid8,
  nomor_baris,
  id,
  dokumen_uuid,
  status,
  pada,
  alasan
FROM gb.riwayat_status;

-- Versi kontrak terbitan (satu baris; tanpa tabel sumber).
CREATE OR REPLACE VIEW gb.terbit_versi AS
SELECT 1::integer AS versi_skema_terbitan;

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'gb' AND c.relkind = 'v' AND c.relname LIKE 'terbit\_%'
  LOOP
    EXECUTE format('ALTER VIEW gb.%I RESET (security_invoker)', r.relname);
    EXECUTE format('REVOKE ALL ON gb.%I FROM PUBLIC, gb_app', r.relname);
    EXECUTE format('GRANT SELECT ON gb.%I TO pembaca_terbitan', r.relname);
  END LOOP;
END
$$;
