-- 0002: pengguna, peran, audit (L0-E; GB-RINCI 2.6).

CREATE TABLE IF NOT EXISTS gb.pengguna_gb (
  pengguna_id text PRIMARY KEY CHECK (pengguna_id ~ '^[a-z0-9][a-z0-9_-]*$'),
  nama        text NOT NULL,
  hash_sandi  text NOT NULL,
  aktif       boolean NOT NULL DEFAULT true,
  lokasi_id   text NULL,
  dibuat_pada timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS gb.peran (
  peran      text PRIMARY KEY CHECK (peran IN ('SG', 'KG', 'AP', 'OW', 'SYS')),
  keterangan text NOT NULL
);
INSERT INTO gb.peran (peran, keterangan) VALUES
  ('SG', 'staf gudang'), ('KG', 'kepala gudang'), ('AP', 'admin/purchasing'),
  ('OW', 'owner'), ('SYS', 'proses GB (intake, pekerja)')
ON CONFLICT (peran) DO NOTHING;
SELECT gb.pasang_hanya_tambah('gb.peran');

-- Riwayat beri/cabut; peran aktif = baris terakhir per (pengguna, peran) ber-aksi beri.
CREATE TABLE IF NOT EXISTS gb.pengguna_peran (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pengguna_id text NOT NULL REFERENCES gb.pengguna_gb (pengguna_id),
  peran       text NOT NULL REFERENCES gb.peran (peran),
  aksi        text NOT NULL CHECK (aksi IN ('beri', 'cabut')),
  oleh        text NULL REFERENCES gb.pengguna_gb (pengguna_id),
  pada        timestamptz NOT NULL DEFAULT now(),
  alasan      text NULL
);
CREATE INDEX IF NOT EXISTS pengguna_peran_kunci_idx ON gb.pengguna_peran (pengguna_id, peran, id);
SELECT gb.pasang_hanya_tambah('gb.pengguna_peran');

CREATE OR REPLACE VIEW gb.peran_aktif AS
SELECT t.pengguna_id, t.peran
FROM (
  SELECT DISTINCT ON (pengguna_id, peran) pengguna_id, peran, aksi
  FROM gb.pengguna_peran
  ORDER BY pengguna_id, peran, id DESC
) t
WHERE t.aksi = 'beri';

CREATE TABLE IF NOT EXISTS gb.audit_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pada        timestamptz NOT NULL DEFAULT now(),
  pengguna_id text NULL REFERENCES gb.pengguna_gb (pengguna_id),
  aksi        text NOT NULL,
  objek       text NULL,
  hasil       text NOT NULL CHECK (hasil IN ('diizinkan', 'ditolak', 'galat')),
  kode        text NULL,
  detail      jsonb NULL
);
SELECT gb.pasang_hanya_tambah('gb.audit_log');
