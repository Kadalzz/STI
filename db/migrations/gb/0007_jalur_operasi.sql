-- 0007: jalur dokumen dan operasi (GB-RINCI 2.5 draf, 2.6).

CREATE TABLE IF NOT EXISTS gb.kotak_keluar (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dokumen_uuid   uuid NOT NULL UNIQUE REFERENCES gb.dokumen (uuid),
  penerima       text NOT NULL,
  jenis          text NOT NULL,
  nomor          bigint NOT NULL,
  payload        jsonb NOT NULL,
  status         text NOT NULL DEFAULT 'antre' CHECK (status IN ('antre', 'terkirim', 'ditahan')),
  percobaan      integer NOT NULL DEFAULT 0 CHECK (percobaan >= 0),
  coba_lagi_pada timestamptz NOT NULL DEFAULT now(),
  galat_terakhir text NULL,
  dibuat_pada    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kotak_keluar_antre_idx ON gb.kotak_keluar (penerima, id) WHERE status = 'antre';

-- Lapis kedua di samping GRANT UPDATE tingkat kolom: isi baris tidak bisa diubah siapa pun.
CREATE OR REPLACE FUNCTION gb.jaga_kotak_keluar() RETURNS trigger
  LANGUAGE plpgsql SET search_path = gb, pg_temp AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.dokumen_uuid IS DISTINCT FROM OLD.dokumen_uuid
     OR NEW.penerima IS DISTINCT FROM OLD.penerima
     OR NEW.jenis IS DISTINCT FROM OLD.jenis
     OR NEW.nomor IS DISTINCT FROM OLD.nomor
     OR NEW.payload IS DISTINCT FROM OLD.payload
     OR NEW.dibuat_pada IS DISTINCT FROM OLD.dibuat_pada THEN
    RAISE EXCEPTION 'kotak_keluar: hanya status/percobaan/coba_lagi_pada/galat_terakhir yang boleh diubah'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS b_jaga_kotak_keluar ON gb.kotak_keluar;
CREATE TRIGGER b_jaga_kotak_keluar BEFORE UPDATE ON gb.kotak_keluar
  FOR EACH ROW EXECUTE FUNCTION gb.jaga_kotak_keluar();
ALTER TABLE gb.kotak_keluar ENABLE ALWAYS TRIGGER b_jaga_kotak_keluar;

-- dokumen_uuid tanpa FK: dokumen belum dibuat selama status menunggu_asal (3.5).
CREATE TABLE IF NOT EXISTS gb.kotak_masuk (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pengirim       text NOT NULL,
  epoch_pengirim bigint NOT NULL CHECK (epoch_pengirim >= 0),
  jenis          text NOT NULL,
  nomor          bigint NOT NULL CHECK (nomor > 0),
  dokumen_uuid   uuid NOT NULL,
  hash_isi       text NOT NULL CHECK (hash_isi ~ '^[0-9a-f]{64}$'),
  versi_kontrak  text NOT NULL,
  payload        jsonb NOT NULL,
  diterima_pada  timestamptz NOT NULL DEFAULT now(),
  status         text NOT NULL CHECK (status IN ('diproses', 'menunggu_asal')),
  tanda          gb.tanda_t,
  CONSTRAINT kotak_masuk_idempoten UNIQUE (pengirim, dokumen_uuid)
);
CREATE INDEX IF NOT EXISTS kotak_masuk_nomor_idx ON gb.kotak_masuk (pengirim, jenis, epoch_pengirim, nomor);

CREATE TABLE IF NOT EXISTS gb.epoch_pemulihan (
  epoch          bigint PRIMARY KEY CHECK (epoch >= 1),
  dinaikkan_pada timestamptz NOT NULL DEFAULT now(),
  alasan         text NOT NULL,
  xid8           xid8 NOT NULL,
  nomor_baris    bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS gb.epoch_mitra (
  mitra            text PRIMARY KEY,
  epoch            bigint NOT NULL CHECK (epoch >= 0),
  nomor_awal_epoch jsonb NOT NULL DEFAULT '{}'::jsonb,
  diamati_pada     timestamptz NOT NULL DEFAULT now()
);

-- Per (pengirim, jenis): nomor tertinggi dan nomor berurutan tanpa bolong mulai nomor_awal_epoch epoch berjalan.
CREATE OR REPLACE VIEW gb.nomor_diterima AS
WITH dasar AS (
  SELECT k.pengirim, k.jenis, k.nomor, k.epoch_pengirim,
         coalesce(e.epoch, k.epoch_pengirim) AS epoch_berjalan,
         coalesce((e.nomor_awal_epoch ->> k.jenis)::bigint, 1) AS awal
  FROM gb.kotak_masuk k
  LEFT JOIN gb.epoch_mitra e ON e.mitra = k.pengirim
), berjalan AS (
  SELECT DISTINCT pengirim, jenis, nomor, awal
  FROM dasar
  WHERE epoch_pengirim = epoch_berjalan AND nomor >= awal
), pulau AS (
  SELECT pengirim, jenis, nomor, awal,
         nomor - row_number() OVER (PARTITION BY pengirim, jenis ORDER BY nomor) AS kunci
  FROM berjalan
)
SELECT d.pengirim,
       d.jenis,
       max(d.nomor) AS nomor_tertinggi,
       coalesce((SELECT max(p.nomor) FROM pulau p
                 WHERE p.pengirim = d.pengirim AND p.jenis = d.jenis AND p.kunci = p.awal - 1),
                min(d.awal) - 1) AS nomor_berurutan
FROM dasar d
GROUP BY d.pengirim, d.jenis;

-- Detak: partisi per hari; retensi = DROP partisi oleh pemilik skema, bukan UPDATE/DELETE aplikasi.
CREATE TABLE IF NOT EXISTS gb.detak (
  id          bigint GENERATED ALWAYS AS IDENTITY,
  pada        timestamptz NOT NULL DEFAULT now(),
  xid8        xid8 NOT NULL,
  nomor_baris bigint NOT NULL,
  PRIMARY KEY (id, pada)
) PARTITION BY RANGE (pada);
CREATE TABLE IF NOT EXISTS gb.detak_bawaan PARTITION OF gb.detak DEFAULT;

-- Membuat partisi harian [hari WIB]; dipanggil pekerja milik pemilik skema.
CREATE OR REPLACE FUNCTION gb.buat_partisi_detak(hari date) RETURNS void
  LANGUAGE plpgsql SET search_path = gb, pg_temp AS $$
DECLARE
  nama text := 'detak_' || to_char(hari, 'YYYYMMDD');
  awal timestamptz := (hari::timestamp AT TIME ZONE 'Asia/Jakarta');
BEGIN
  EXECUTE format('CREATE TABLE IF NOT EXISTS gb.%I PARTITION OF gb.detak FOR VALUES FROM (%L) TO (%L)',
                 nama, awal, awal + interval '1 day');
END
$$;
REVOKE ALL ON FUNCTION gb.buat_partisi_detak(date) FROM PUBLIC;

CREATE TABLE IF NOT EXISTS gb.ringkasan_harian (
  tanggal_bisnis date NOT NULL,
  versi          integer NOT NULL CHECK (versi >= 1),
  isi            jsonb NOT NULL,
  dibuat_pada    timestamptz NOT NULL DEFAULT now(),
  xid8           xid8 NOT NULL,
  nomor_baris    bigint NOT NULL,
  PRIMARY KEY (tanggal_bisnis, versi)
);

CREATE TABLE IF NOT EXISTS gb.token_mitra (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mitra         text NOT NULL,
  arah          text NOT NULL CHECK (arah IN ('masuk', 'keluar')),
  hash_token    text NOT NULL UNIQUE,
  berlaku_sejak timestamptz NOT NULL DEFAULT now(),
  dicabut_pada  timestamptz NULL
);

-- Maks dua token aktif per (mitra, arah) (rotasi).
CREATE OR REPLACE FUNCTION gb.periksa_token_mitra() RETURNS trigger
  LANGUAGE plpgsql SET search_path = gb, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('gb.token_mitra:' || NEW.mitra || ':' || NEW.arah));
  IF NEW.dicabut_pada IS NULL AND (
       SELECT count(*) FROM gb.token_mitra
       WHERE mitra = NEW.mitra AND arah = NEW.arah AND dicabut_pada IS NULL AND id <> NEW.id) >= 2 THEN
    RAISE EXCEPTION 'token_mitra: sudah ada dua token aktif untuk % %', NEW.mitra, NEW.arah USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS b_periksa_token ON gb.token_mitra;
CREATE TRIGGER b_periksa_token BEFORE INSERT OR UPDATE ON gb.token_mitra
  FOR EACH ROW EXECUTE FUNCTION gb.periksa_token_mitra();
ALTER TABLE gb.token_mitra ENABLE ALWAYS TRIGGER b_periksa_token;

-- Antrean latar (Langkah 0).
CREATE TABLE IF NOT EXISTS gb.pekerjaan (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  jenis          text NOT NULL,
  isi            jsonb NOT NULL DEFAULT '{}'::jsonb,
  status         text NOT NULL DEFAULT 'antre' CHECK (status IN ('antre', 'jalan', 'selesai', 'gagal')),
  percobaan      integer NOT NULL DEFAULT 0 CHECK (percobaan >= 0),
  jalankan_pada  timestamptz NOT NULL DEFAULT now(),
  galat_terakhir text NULL,
  dibuat_pada    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pekerjaan_antre_idx ON gb.pekerjaan (jalankan_pada) WHERE status = 'antre';

-- Keadaan sebelum dokumen ada (draf PO, siapkan kiriman, sesi opname, saldo_awal Diajukan, breakdown diproses).
CREATE TABLE IF NOT EXISTS gb.draf (
  draf_id     uuid PRIMARY KEY,
  jenis       text NOT NULL,
  isi         jsonb NOT NULL DEFAULT '{}'::jsonb,
  pemilik     text NOT NULL REFERENCES gb.pengguna_gb (pengguna_id),
  status      text NOT NULL,
  diubah_pada timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['epoch_pemulihan', 'detak', 'ringkasan_harian'] LOOP
    PERFORM gb.pasang_terbitan(('gb.' || t)::regclass);
    PERFORM gb.pasang_hanya_tambah(('gb.' || t)::regclass);
  END LOOP;
END
$$;
