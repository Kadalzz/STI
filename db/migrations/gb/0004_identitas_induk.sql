-- 0004: identitas dan data induk berversi (GB-RINCI 2.1).
-- Ver = versi, aktif, dibuat_pada, dibuat_oleh, xid8, nomor_baris; nonaktif = versi baru aktif=false.

-- ---------- identitas ----------
CREATE TABLE IF NOT EXISTS gb.id_bahan (
  bahan_id    text PRIMARY KEY,
  sku         text NOT NULL UNIQUE,  -- SKU tidak pernah diganti; ganti = bahan baru
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  xid8        xid8 NOT NULL,
  nomor_baris bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS gb.id_vendor (
  vendor_id   text PRIMARY KEY,
  kode        text NOT NULL UNIQUE,
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  xid8        xid8 NOT NULL,
  nomor_baris bigint NOT NULL
);

-- Ditulis intake dengan ON CONFLICT DO NOTHING.
CREATE TABLE IF NOT EXISTS gb.id_outlet (
  outlet_id         text PRIMARY KEY,
  dikenal_dari      text NOT NULL CHECK (dikenal_dari IN ('dokumen_outlet', 'rujukan_intake')),
  dikenal_dari_uuid uuid NULL REFERENCES gb.dokumen (uuid),
  dibuat_pada       timestamptz NOT NULL DEFAULT now(),
  xid8              xid8 NOT NULL,
  nomor_baris       bigint NOT NULL
);

-- ---------- data induk berversi (bukan jenis dokumen) ----------
CREATE TABLE IF NOT EXISTS gb.satuan (
  satuan_id   text NOT NULL,
  versi       integer NOT NULL CHECK (versi >= 1),
  nama        text NOT NULL,
  dimensi     text NOT NULL CHECK (dimensi IN ('massa', 'volume', 'hitung')),
  aktif       boolean NOT NULL DEFAULT true,
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  dibuat_oleh text NOT NULL REFERENCES gb.pengguna_gb (pengguna_id),
  xid8        xid8 NOT NULL,
  nomor_baris bigint NOT NULL,
  PRIMARY KEY (satuan_id, versi)
);

CREATE TABLE IF NOT EXISTS gb.lokasi_gudang (
  lokasi_id   text NOT NULL,
  versi       integer NOT NULL CHECK (versi >= 1),
  nama        text NOT NULL,
  virtual     boolean NOT NULL,
  aktif       boolean NOT NULL DEFAULT true,
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  dibuat_oleh text NOT NULL REFERENCES gb.pengguna_gb (pengguna_id),
  xid8        xid8 NOT NULL,
  nomor_baris bigint NOT NULL,
  PRIMARY KEY (lokasi_id, versi)
);

CREATE TABLE IF NOT EXISTS gb.zona (
  zona_id     text NOT NULL,
  versi       integer NOT NULL CHECK (versi >= 1),
  lokasi_id   text NOT NULL,
  nama        text NOT NULL,
  suhu        text NOT NULL CHECK (suhu IN ('kering', 'dingin', 'beku')),
  aktif       boolean NOT NULL DEFAULT true,
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  dibuat_oleh text NOT NULL REFERENCES gb.pengguna_gb (pengguna_id),
  xid8        xid8 NOT NULL,
  nomor_baris bigint NOT NULL,
  PRIMARY KEY (zona_id, versi)
);

CREATE TABLE IF NOT EXISTS gb.par_gudang (
  bahan_id    text NOT NULL REFERENCES gb.id_bahan (bahan_id),
  lokasi_id   text NOT NULL,
  versi       integer NOT NULL CHECK (versi >= 1),
  par         numeric(18,3) NOT NULL CHECK (par >= 0),
  ideal       numeric(18,3) NOT NULL CHECK (ideal >= 0),
  aktif       boolean NOT NULL DEFAULT true,
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  dibuat_oleh text NOT NULL REFERENCES gb.pengguna_gb (pengguna_id),
  xid8        xid8 NOT NULL,
  nomor_baris bigint NOT NULL,
  PRIMARY KEY (bahan_id, lokasi_id, versi)
);

CREATE TABLE IF NOT EXISTS gb.batas_persetujuan (
  kode        text NOT NULL CHECK (kode IN ('waste', 'penyesuaian', 'opname', 'po_nominal', 'verifikasi_hari')),
  versi       integer NOT NULL CHECK (versi >= 1),
  nilai       bigint NOT NULL CHECK (nilai >= 0),
  aktif       boolean NOT NULL DEFAULT true,
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  dibuat_oleh text NOT NULL REFERENCES gb.pengguna_gb (pengguna_id),
  xid8        xid8 NOT NULL,
  nomor_baris bigint NOT NULL,
  PRIMARY KEY (kode, versi)
);

-- Σ porsi = 1 per (asal, versi) diperiksa fungsi simpan (bukan CHECK lintas baris).
CREATE TABLE IF NOT EXISTS gb.porsi_breakdown (
  bahan_asal_id  text NOT NULL REFERENCES gb.id_bahan (bahan_id),
  bahan_hasil_id text NOT NULL REFERENCES gb.id_bahan (bahan_id),
  versi          integer NOT NULL CHECK (versi >= 1),
  porsi          numeric(9,6) NOT NULL CHECK (porsi > 0 AND porsi <= 1),
  aktif          boolean NOT NULL DEFAULT true,
  dibuat_pada    timestamptz NOT NULL DEFAULT now(),
  dibuat_oleh    text NOT NULL REFERENCES gb.pengguna_gb (pengguna_id),
  xid8           xid8 NOT NULL,
  nomor_baris    bigint NOT NULL,
  PRIMARY KEY (bahan_asal_id, bahan_hasil_id, versi),
  CHECK (bahan_asal_id <> bahan_hasil_id)
);

-- ---------- data induk yang juga jenis dokumen ----------
CREATE TABLE IF NOT EXISTS gb.bahan (
  uuid           uuid PRIMARY KEY,
  jenis          text NOT NULL DEFAULT 'bahan' CHECK (jenis = 'bahan'),
  bahan_id       text NOT NULL REFERENCES gb.id_bahan (bahan_id),
  versi          integer NOT NULL CHECK (versi >= 1),
  nama           text NOT NULL,
  golongan       text NOT NULL CHECK (golongan IN ('baku', 'kemasan', 'hasil_breakdown')),
  satuan_dasar   text NOT NULL,
  dimensi        text NOT NULL CHECK (dimensi IN ('massa', 'volume', 'hitung')),
  berkedaluwarsa boolean NOT NULL,
  zona_default   text NULL,
  aktif          boolean NOT NULL DEFAULT true,
  usulan_uuid    uuid NULL REFERENCES gb.dokumen (uuid),
  xid8           xid8 NOT NULL,
  nomor_baris    bigint NOT NULL,
  CONSTRAINT bahan_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis),
  CONSTRAINT bahan_versi_unik UNIQUE (bahan_id, versi)
);

CREATE TABLE IF NOT EXISTS gb.satuan_konversi (
  dokumen_uuid uuid NOT NULL REFERENCES gb.bahan (uuid),
  baris        integer NOT NULL CHECK (baris >= 1),
  satuan_id    text NOT NULL,
  faktor       numeric(18,6) NOT NULL CHECK (faktor > 0),
  xid8         xid8 NOT NULL,
  nomor_baris  bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CONSTRAINT satuan_konversi_unik UNIQUE (dokumen_uuid, satuan_id)
);

-- Satuan dasar bahan wajib berfaktor 1.
CREATE OR REPLACE FUNCTION gb.periksa_satuan_konversi() RETURNS trigger
  LANGUAGE plpgsql SET search_path = gb, pg_temp AS $$
BEGIN
  IF NEW.faktor <> 1 AND EXISTS (
       SELECT 1 FROM gb.bahan b WHERE b.uuid = NEW.dokumen_uuid AND b.satuan_dasar = NEW.satuan_id) THEN
    RAISE EXCEPTION 'faktor satuan dasar % harus 1', NEW.satuan_id USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS b_periksa_konversi ON gb.satuan_konversi;
CREATE TRIGGER b_periksa_konversi BEFORE INSERT ON gb.satuan_konversi
  FOR EACH ROW EXECUTE FUNCTION gb.periksa_satuan_konversi();
ALTER TABLE gb.satuan_konversi ENABLE ALWAYS TRIGGER b_periksa_konversi;

CREATE TABLE IF NOT EXISTS gb.vendor (
  uuid                uuid PRIMARY KEY,
  jenis               text NOT NULL DEFAULT 'vendor' CHECK (jenis = 'vendor'),
  vendor_id           text NOT NULL REFERENCES gb.id_vendor (vendor_id),
  versi               integer NOT NULL CHECK (versi >= 1),
  nama                text NOT NULL,
  npwp                text NULL,
  kirim_ke            text NOT NULL CHECK (kirim_ke IN ('gudang', 'outlet')),
  termin_default_hari integer NOT NULL CHECK (termin_default_hari >= 0),
  aktif               boolean NOT NULL DEFAULT true,
  usulan_uuid         uuid NULL REFERENCES gb.dokumen (uuid),
  xid8                xid8 NOT NULL,
  nomor_baris         bigint NOT NULL,
  CONSTRAINT vendor_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis),
  CONSTRAINT vendor_versi_unik UNIQUE (vendor_id, versi)
);

CREATE TABLE IF NOT EXISTS gb.harga_standar (
  uuid          uuid PRIMARY KEY,
  jenis         text NOT NULL DEFAULT 'harga_standar' CHECK (jenis = 'harga_standar'),
  bahan_id      text NOT NULL REFERENCES gb.id_bahan (bahan_id),
  versi         integer NOT NULL CHECK (versi >= 1),
  berlaku_sejak timestamptz NOT NULL,
  harga_rp      bigint NOT NULL CHECK (harga_rp >= 0),  -- per satuan dasar; skala R1 [menyusul]
  alasan        text NULL,
  xid8          xid8 NOT NULL,
  nomor_baris   bigint NOT NULL,
  CONSTRAINT harga_standar_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis),
  CONSTRAINT harga_standar_versi_unik UNIQUE (bahan_id, versi)
);

-- Tanpa UNIQUE (outlet_id, versi): uuid lain dengan kunci sama → tanda versi_ganda (di dokumen).
CREATE TABLE IF NOT EXISTS gb.outlet (
  uuid         uuid PRIMARY KEY,
  jenis        text NOT NULL DEFAULT 'outlet' CHECK (jenis = 'outlet'),
  outlet_id    text NOT NULL REFERENCES gb.id_outlet (outlet_id),
  versi        integer NOT NULL CHECK (versi >= 1),
  nama         text NOT NULL,
  badan_usaha  text NOT NULL,
  alamat_kirim text NULL,
  aktif        boolean NOT NULL DEFAULT true,
  xid8         xid8 NOT NULL,
  nomor_baris  bigint NOT NULL,
  CONSTRAINT outlet_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis)
);
CREATE INDEX IF NOT EXISTS outlet_kunci_idx ON gb.outlet (outlet_id, versi);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['id_bahan', 'id_vendor', 'id_outlet', 'satuan', 'lokasi_gudang', 'zona', 'par_gudang',
                           'batas_persetujuan', 'porsi_breakdown', 'bahan', 'satuan_konversi', 'vendor',
                           'harga_standar', 'outlet'] LOOP
    PERFORM gb.pasang_terbitan(('gb.' || t)::regclass);
    PERFORM gb.pasang_hanya_tambah(('gb.' || t)::regclass);
  END LOOP;
END
$$;
