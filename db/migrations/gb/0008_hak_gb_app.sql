-- 0008: hak minimum peran aplikasi gb_app (GB-RINCI 2; V2 4.1).
-- Tabel dokumen, data induk, buku mutasi, riwayat, audit: SELECT/INSERT saja.
-- Tabel non-dokumen: UPDATE/DELETE hanya sebatas yang disebut di bawah.

REVOKE ALL ON ALL TABLES IN SCHEMA gb FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA gb FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA gb FROM PUBLIC;

DO $$
DECLARE
  r record;
  hanya_baca constant text[] := ARRAY['saldo_lot', 'jenis_dokumen_mutasi', 'peran', 'epoch_pemulihan'];
  tanpa_hak  constant text[] := ARRAY['migrasi_terpasang'];
BEGIN
  FOR r IN
    SELECT c.relname, c.relkind
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'gb' AND c.relkind IN ('r', 'p', 'v') AND NOT c.relispartition
      AND c.relname NOT LIKE 'terbit\_%'
  LOOP
    CONTINUE WHEN r.relname = ANY (tanpa_hak);
    IF r.relkind = 'v' OR r.relname = ANY (hanya_baca) THEN
      EXECUTE format('GRANT SELECT ON gb.%I TO gb_app', r.relname);
    ELSE
      EXECUTE format('GRANT SELECT, INSERT ON gb.%I TO gb_app', r.relname);
    END IF;
  END LOOP;
END
$$;

-- UPDATE tingkat kolom pada tabel non-dokumen.
GRANT UPDATE (status, percobaan, coba_lagi_pada, galat_terakhir) ON gb.kotak_keluar TO gb_app;
GRANT UPDATE (status, tanda) ON gb.kotak_masuk TO gb_app;
GRANT UPDATE (terakhir) ON gb.penghitung_nomor TO gb_app;
GRANT UPDATE (isi, status, diubah_pada) ON gb.draf TO gb_app;
GRANT UPDATE (status, percobaan, jalankan_pada, galat_terakhir) ON gb.pekerjaan TO gb_app;
GRANT DELETE ON gb.pekerjaan TO gb_app;
GRANT UPDATE (percobaan, coba_lagi_pada) ON gb.unggah_tertunda TO gb_app;
GRANT DELETE ON gb.unggah_tertunda TO gb_app;
GRANT UPDATE (epoch, nomor_awal_epoch, diamati_pada) ON gb.epoch_mitra TO gb_app;
GRANT UPDATE (dicabut_pada) ON gb.token_mitra TO gb_app;
GRANT UPDATE (nama, hash_sandi, aktif, lokasi_id) ON gb.pengguna_gb TO gb_app;
