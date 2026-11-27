-- 0011: epoch mitra sebagai PENERIMA dokumen GB dipisah dari epoch mitra sebagai PENGIRIM.
-- `epoch_mitra` (0007) dipakai view `nomor_diterima` untuk dokumen MASUK (epoch pengirim +
-- nomor_awal_epoch dari header X-Nomor-Awal-Epoch). Rekonsiliasi pengantar (5.b) dulu menulis
-- `epoch_penerima` POS ke baris yang sama tanpa peta nomor awal, sehingga intake epoch yang sama
-- tidak lagi bisa mencatat peta itu dan `nomor_berurutan` macet. Epoch penerima kini di tabel
-- sendiri dan hanya naik.

CREATE TABLE IF NOT EXISTS gb.epoch_penerima (
  mitra        text PRIMARY KEY,
  epoch        bigint NOT NULL CHECK (epoch >= 0),
  diamati_pada timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON gb.epoch_penerima FROM PUBLIC;
GRANT SELECT, INSERT ON gb.epoch_penerima TO gb_app;
GRANT UPDATE (epoch, diamati_pada) ON gb.epoch_penerima TO gb_app;

-- Salinan lokal foto saat bucket mati (`draf` jenis `berkas_tertunda`) dicari per kunci bucket oleh pekerja unggah.
CREATE INDEX IF NOT EXISTS draf_berkas_tertunda_kunci_idx ON gb.draf ((isi ->> 'kunci_bucket')) WHERE jenis = 'berkas_tertunda';
