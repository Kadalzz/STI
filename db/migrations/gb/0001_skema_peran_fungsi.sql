-- 0001: skema gb, peran aplikasi, sekuens nomor_baris, fungsi trigger bersama.
-- Dijalankan oleh peran pemilik skema (peran migrasi GB). PostgreSQL >= 15.

CREATE SCHEMA IF NOT EXISTS gb;

-- Peran grup tanpa login. Peran login dibuat infra/ dan menjadi anggota peran ini.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gb_app') THEN
    CREATE ROLE gb_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pembaca_terbitan') THEN
    CREATE ROLE pembaca_terbitan NOLOGIN;
  END IF;
END
$$;

REVOKE ALL ON SCHEMA gb FROM PUBLIC;
GRANT USAGE ON SCHEMA gb TO gb_app, pembaca_terbitan;

-- Objek baru di skema gb tidak memberi hak apa pun ke PUBLIC.
ALTER DEFAULT PRIVILEGES IN SCHEMA gb REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA gb REVOKE USAGE ON TYPES FROM PUBLIC;

-- Satu sekuens per skema untuk nomor_baris semua tabel sumber terbitan.
CREATE SEQUENCE IF NOT EXISTS gb.nomor_baris_seq AS bigint;
REVOKE ALL ON SEQUENCE gb.nomor_baris_seq FROM PUBLIC;

-- Daftar tanda (GB-RINCI 2.0). Domain tanpa fungsi agar CHECK tidak butuh hak EXECUTE.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                 WHERE n.nspname = 'gb' AND t.typname = 'tanda_t') THEN
    CREATE DOMAIN gb.tanda_t AS text[] NOT NULL DEFAULT '{}'
      CHECK (VALUE <@ ARRAY[
        'telat', 'override_kunci', 'ditandai_nonaktif', 'tanpa_foto', 'fefo_diganti', 'kelebihan',
        'versi_baru', 'outlet_tak_dikenal', 'bahan_tak_dikenal', 'konversi_gagal', 'rujukan_asing',
        'kiriman_dibalik', 'nomor_ganda', 'versi_ganda', 'setuju_otomatis', 'selisih_berubah', 'efek_gagal'
      ]::text[] AND array_position(VALUE, NULL) IS NULL);
  END IF;
END
$$;
GRANT USAGE ON TYPE gb.tanda_t TO gb_app, pembaca_terbitan;

-- Trigger BEFORE INSERT kontrak terbitan: SELALU menimpa xid8 dan nomor_baris.
-- SECURITY DEFINER agar gb_app tidak butuh hak pada sekuens (tidak bisa memajukannya sendiri).
CREATE OR REPLACE FUNCTION gb.isi_terbitan() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = gb, pg_temp AS $$
BEGIN
  NEW.xid8 := pg_current_xact_id();
  NEW.nomor_baris := nextval('gb.nomor_baris_seq');
  RETURN NEW;
END
$$;

-- Trigger append-only: UPDATE/DELETE (baris) dan TRUNCATE (pernyataan) selalu ditolak.
CREATE OR REPLACE FUNCTION gb.tolak_ubah() RETURNS trigger
  LANGUAGE plpgsql SET search_path = gb, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'tabel % hanya-tambah: % ditolak', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'P0001', HINT = 'koreksi lewat dokumen pembalik';
END
$$;

-- Pemasang: dipakai migrasi saja (EXECUTE tidak diberikan ke peran aplikasi).
CREATE OR REPLACE FUNCTION gb.pasang_terbitan(tabel regclass) RETURNS void
  LANGUAGE plpgsql SET search_path = gb, pg_temp AS $$
DECLARE
  nama text := (SELECT relname FROM pg_class WHERE oid = tabel);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = tabel AND tgname = 'a_isi_terbitan') THEN
    EXECUTE format('CREATE TRIGGER a_isi_terbitan BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION gb.isi_terbitan()', tabel);
  END IF;
  EXECUTE format('ALTER TABLE %s ENABLE ALWAYS TRIGGER a_isi_terbitan', tabel);
  EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %s (xid8, nomor_baris)', nama || '_xid8_idx', tabel);
END
$$;

CREATE OR REPLACE FUNCTION gb.pasang_hanya_tambah(tabel regclass) RETURNS void
  LANGUAGE plpgsql SET search_path = gb, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = tabel AND tgname = 'z_tolak_ubah') THEN
    EXECUTE format('CREATE TRIGGER z_tolak_ubah BEFORE UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION gb.tolak_ubah()', tabel);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = tabel AND tgname = 'z_tolak_truncate') THEN
    EXECUTE format('CREATE TRIGGER z_tolak_truncate BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION gb.tolak_ubah()', tabel);
  END IF;
  EXECUTE format('ALTER TABLE %s ENABLE ALWAYS TRIGGER z_tolak_ubah', tabel);
  EXECUTE format('ALTER TABLE %s ENABLE ALWAYS TRIGGER z_tolak_truncate', tabel);
END
$$;

REVOKE ALL ON FUNCTION gb.isi_terbitan(), gb.tolak_ubah(), gb.pasang_terbitan(regclass), gb.pasang_hanya_tambah(regclass) FROM PUBLIC;
