-- 0010: sesi web GB di basis data (GB-RINCI 5.d), agar sesi selamat dari restart proses.
-- Kunci = sha256 hex token cookie (token mentah tidak pernah disimpan). Tabel operasi,
-- bukan dokumen: tanpa trigger hanya-tambah, tidak diterbitkan. gb_app boleh
-- SELECT/INSERT/DELETE (logout, cabut sesi lain saat ganti sandi, pembersihan kedaluwarsa oleh pekerja).

CREATE TABLE IF NOT EXISTS gb.sesi_web (
  kunci            text PRIMARY KEY CHECK (kunci ~ '^[0-9a-f]{64}$'),
  pengguna_id      text NOT NULL REFERENCES gb.pengguna_gb (pengguna_id),
  dibuat_pada      timestamptz NOT NULL,
  kedaluwarsa_pada timestamptz NOT NULL,
  CHECK (kedaluwarsa_pada > dibuat_pada)
);
CREATE INDEX IF NOT EXISTS sesi_web_pengguna_idx ON gb.sesi_web (pengguna_id);
CREATE INDEX IF NOT EXISTS sesi_web_kedaluwarsa_idx ON gb.sesi_web (kedaluwarsa_pada);

REVOKE ALL ON gb.sesi_web FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON gb.sesi_web TO gb_app;
