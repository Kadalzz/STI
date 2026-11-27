-- 0005: berkas, periode, lot, buku mutasi, saldo lot, sisa DP, kunci stok (GB-RINCI 2.2, 2.3, 4.1).

CREATE TABLE IF NOT EXISTS gb.berkas (
  berkas_id    uuid PRIMARY KEY,
  kunci_bucket text NOT NULL UNIQUE,
  sha256       text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  dibuat_pada  timestamptz NOT NULL DEFAULT now(),
  xid8         xid8 NOT NULL,
  nomor_baris  bigint NOT NULL
);

-- Non-dokumen: baris dihapus pekerja saat berkas tersimpan di bucket.
CREATE TABLE IF NOT EXISTS gb.unggah_tertunda (
  berkas_id      uuid PRIMARY KEY REFERENCES gb.berkas (berkas_id),
  percobaan      integer NOT NULL DEFAULT 0 CHECK (percobaan >= 0),
  coba_lagi_pada timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS gb.periode_stok (
  periode        text PRIMARY KEY CHECK (periode ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  mulai          date NOT NULL,
  akhir          date NOT NULL,
  tanggal_opname date NOT NULL,
  dibuat_pada    timestamptz NOT NULL DEFAULT now(),
  xid8           xid8 NOT NULL,
  nomor_baris    bigint NOT NULL,
  CHECK (to_char(akhir, 'YYYY-MM') = periode AND extract(day FROM akhir) = 25),
  CHECK (mulai = (akhir - interval '1 month')::date + 1),
  CHECK (tanggal_opname BETWEEN mulai AND akhir)
);

CREATE TABLE IF NOT EXISTS gb.lot (
  lot_id            uuid PRIMARY KEY,
  kode_lot          text NOT NULL,
  bahan_id          text NOT NULL REFERENCES gb.id_bahan (bahan_id),
  kedaluwarsa       date NULL,
  masuk_pada        timestamptz NOT NULL,
  asal_dokumen_uuid uuid NOT NULL,
  asal_jenis        text NOT NULL CHECK (asal_jenis IN ('penerimaan', 'breakdown', 'saldo_awal', 'terima_retur', 'opname')),
  lot_asal_id       uuid NULL REFERENCES gb.lot (lot_id),
  xid8              xid8 NOT NULL,
  nomor_baris       bigint NOT NULL,
  CONSTRAINT lot_bahan_unik UNIQUE (lot_id, bahan_id),  -- target FK M7
  CONSTRAINT lot_asal_fk FOREIGN KEY (asal_dokumen_uuid, asal_jenis) REFERENCES gb.dokumen (uuid, jenis)
);
CREATE INDEX IF NOT EXISTS lot_fefo_idx ON gb.lot (bahan_id, kedaluwarsa NULLS LAST, masuk_pada, lot_id);

-- M5 sebagai data: pasangan (jenis dokumen, jenis mutasi) yang sah. buku_mutasi ber-FK ke sini.
CREATE TABLE IF NOT EXISTS gb.jenis_dokumen_mutasi (
  jenis_dokumen text NOT NULL,
  jenis_mutasi  text NOT NULL CHECK (jenis_mutasi IN (
                  'penerimaan', 'kirim_keluar', 'dalam_perjalanan', 'retur_masuk', 'breakdown_keluar',
                  'breakdown_masuk', 'waste', 'penyesuaian', 'opname_adj', 'saldo_awal')),
  PRIMARY KEY (jenis_dokumen, jenis_mutasi)
);
INSERT INTO gb.jenis_dokumen_mutasi (jenis_dokumen, jenis_mutasi) VALUES
  ('penerimaan', 'penerimaan'),
  ('kiriman', 'kirim_keluar'), ('kiriman', 'dalam_perjalanan'),
  ('terima_kiriman', 'dalam_perjalanan'),
  ('terima_retur', 'retur_masuk'),
  ('breakdown', 'breakdown_keluar'), ('breakdown', 'breakdown_masuk'),
  ('waste', 'waste'),
  ('penyesuaian', 'penyesuaian'),
  ('opname', 'opname_adj'),
  ('saldo_awal', 'saldo_awal'),
  ('verifikasi_selisih', 'dalam_perjalanan'), ('verifikasi_selisih', 'penyesuaian'),
  ('keluar_manual', 'kirim_keluar')
ON CONFLICT DO NOTHING;
SELECT gb.pasang_hanya_tambah('gb.jenis_dokumen_mutasi');

CREATE TABLE IF NOT EXISTS gb.buku_mutasi (
  mutasi_id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dokumen_uuid        uuid NOT NULL,
  jenis_dokumen       text NOT NULL,
  baris_dokumen       integer NOT NULL CHECK (baris_dokumen >= 1),
  jenis_mutasi        text NOT NULL,
  lokasi_id           text NOT NULL,
  zona_id             text NULL,
  bahan_id            text NOT NULL,
  lot_id              uuid NOT NULL,
  jumlah              numeric(18,3) NOT NULL CHECK (jumlah <> 0),
  kiriman_uuid        uuid NULL REFERENCES gb.dokumen (uuid),
  harga_standar_versi integer NULL,
  nilai_rp            bigint NULL,
  tanggal_bisnis      date NOT NULL,
  periode_stok        text NOT NULL REFERENCES gb.periode_stok (periode),
  tanda               gb.tanda_t,
  membalik_mutasi_id  bigint NULL UNIQUE REFERENCES gb.buku_mutasi (mutasi_id),
  xid8                xid8 NOT NULL,
  nomor_baris         bigint NOT NULL,
  -- M3: tidak ada mutasi tanpa dokumen; FK bertipe ke dokumen
  CONSTRAINT buku_mutasi_dokumen_fk FOREIGN KEY (dokumen_uuid, jenis_dokumen) REFERENCES gb.dokumen (uuid, jenis),
  -- M5: jenis mutasi per jenis dokumen tetap
  CONSTRAINT buku_mutasi_m5_fk FOREIGN KEY (jenis_dokumen, jenis_mutasi) REFERENCES gb.jenis_dokumen_mutasi (jenis_dokumen, jenis_mutasi),
  -- M7: satu lot satu bahan
  CONSTRAINT buku_mutasi_lot_fk FOREIGN KEY (lot_id, bahan_id) REFERENCES gb.lot (lot_id, bahan_id),
  CONSTRAINT buku_mutasi_harga_fk FOREIGN KEY (bahan_id, harga_standar_versi) REFERENCES gb.harga_standar (bahan_id, versi),
  -- Lokasi DP selalu membawa kiriman_uuid
  CONSTRAINT buku_mutasi_dp_kiriman CHECK (lokasi_id <> 'DP' OR kiriman_uuid IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS buku_mutasi_dokumen_idx ON gb.buku_mutasi (dokumen_uuid, baris_dokumen);
CREATE INDEX IF NOT EXISTS buku_mutasi_lot_idx ON gb.buku_mutasi (lokasi_id, lot_id);
CREATE INDEX IF NOT EXISTS buku_mutasi_dp_idx ON gb.buku_mutasi (kiriman_uuid, lot_id) WHERE lokasi_id = 'DP';

-- Saldo turunan. Hanya ditulis gb.terapkan_mutasi (SECURITY DEFINER). M2: tidak pernah < 0, termasuk DP.
CREATE TABLE IF NOT EXISTS gb.saldo_lot (
  lokasi_id text NOT NULL,
  lot_id    uuid NOT NULL,
  bahan_id  text NOT NULL,
  jumlah    numeric(18,3) NOT NULL,
  PRIMARY KEY (lokasi_id, lot_id),
  CONSTRAINT saldo_lot_tidak_negatif CHECK (jumlah >= 0),
  CONSTRAINT saldo_lot_lot_fk FOREIGN KEY (lot_id, bahan_id) REFERENCES gb.lot (lot_id, bahan_id)
);

-- Pembalik mutasi: sejenis, lot/lokasi/bahan sama, jumlah berlawanan, dari dokumen pembalik asal.
CREATE OR REPLACE FUNCTION gb.periksa_pembalik_mutasi() RETURNS trigger
  LANGUAGE plpgsql SET search_path = gb, pg_temp AS $$
DECLARE
  asal gb.buku_mutasi%ROWTYPE;
BEGIN
  IF NEW.membalik_mutasi_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO asal FROM gb.buku_mutasi WHERE mutasi_id = NEW.membalik_mutasi_id;
  IF NOT FOUND
     OR asal.jenis_mutasi <> NEW.jenis_mutasi OR asal.jenis_dokumen <> NEW.jenis_dokumen
     OR asal.lot_id <> NEW.lot_id OR asal.lokasi_id <> NEW.lokasi_id OR asal.bahan_id <> NEW.bahan_id
     OR asal.jumlah <> -NEW.jumlah
     OR asal.kiriman_uuid IS DISTINCT FROM NEW.kiriman_uuid
     OR NOT EXISTS (SELECT 1 FROM gb.dokumen d WHERE d.uuid = NEW.dokumen_uuid AND d.membalik_uuid = asal.dokumen_uuid) THEN
    RAISE EXCEPTION 'mutasi pembalik % tidak cocok dengan mutasi asal %', NEW.mutasi_id, NEW.membalik_mutasi_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;

-- M1: saldo_lot = Σ buku_mutasi.jumlah, dijaga di tx yang sama.
-- Baris nol disisipkan dulu lalu di-UPDATE, sehingga CHECK >= 0 menilai saldo hasil
-- (INSERT ... ON CONFLICT DO UPDATE dengan nilai negatif akan gagal CHECK di jalur INSERT).
CREATE OR REPLACE FUNCTION gb.terapkan_mutasi() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = gb, pg_temp AS $$
BEGIN
  INSERT INTO gb.saldo_lot (lokasi_id, lot_id, bahan_id, jumlah)
  VALUES (NEW.lokasi_id, NEW.lot_id, NEW.bahan_id, 0)
  ON CONFLICT (lokasi_id, lot_id) DO NOTHING;
  UPDATE gb.saldo_lot SET jumlah = jumlah + NEW.jumlah
  WHERE lokasi_id = NEW.lokasi_id AND lot_id = NEW.lot_id;
  RETURN NULL;
END
$$;

-- M6 (ditunda ke COMMIT): per kiriman Σ kirim_keluar + dalam_perjalanan = 0;
-- per breakdown −asal + Σ hasil + susut = 0 (pembalik: tanda berlawanan).
CREATE OR REPLACE FUNCTION gb.periksa_m6() RETURNS trigger
  LANGUAGE plpgsql SET search_path = gb, pg_temp AS $$
DECLARE
  total numeric;
  susut numeric;
  arah  integer;
BEGIN
  SELECT coalesce(sum(jumlah), 0) INTO total FROM gb.buku_mutasi WHERE dokumen_uuid = NEW.dokumen_uuid;
  IF NEW.jenis_dokumen = 'kiriman' THEN
    IF total <> 0 THEN
      RAISE EXCEPTION 'M6: mutasi kiriman % tidak seimbang (%)', NEW.dokumen_uuid, total USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.jenis_dokumen = 'breakdown' THEN
    SELECT b.susut, CASE WHEN d.membalik_uuid IS NULL THEN 1 ELSE -1 END INTO susut, arah
    FROM gb.breakdown b JOIN gb.dokumen d ON d.uuid = b.uuid WHERE b.uuid = NEW.dokumen_uuid;
    IF NOT FOUND OR total + arah * susut <> 0 THEN
      RAISE EXCEPTION 'M6: breakdown % tidak seimbang (Σ % , susut %)', NEW.dokumen_uuid, total, susut USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

SELECT gb.pasang_terbitan('gb.buku_mutasi');
SELECT gb.pasang_hanya_tambah('gb.buku_mutasi');

DROP TRIGGER IF EXISTS b_periksa_pembalik ON gb.buku_mutasi;
CREATE TRIGGER b_periksa_pembalik BEFORE INSERT ON gb.buku_mutasi
  FOR EACH ROW EXECUTE FUNCTION gb.periksa_pembalik_mutasi();
ALTER TABLE gb.buku_mutasi ENABLE ALWAYS TRIGGER b_periksa_pembalik;

DROP TRIGGER IF EXISTS c_terapkan_mutasi ON gb.buku_mutasi;
CREATE TRIGGER c_terapkan_mutasi AFTER INSERT ON gb.buku_mutasi
  FOR EACH ROW EXECUTE FUNCTION gb.terapkan_mutasi();
ALTER TABLE gb.buku_mutasi ENABLE ALWAYS TRIGGER c_terapkan_mutasi;

DROP TRIGGER IF EXISTS m6_seimbang ON gb.buku_mutasi;
CREATE CONSTRAINT TRIGGER m6_seimbang AFTER INSERT ON gb.buku_mutasi
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.jenis_dokumen IN ('kiriman', 'breakdown'))
  EXECUTE FUNCTION gb.periksa_m6();
ALTER TABLE gb.buku_mutasi ENABLE ALWAYS TRIGGER m6_seimbang;

-- Sisa DP per (kiriman, lot) dari buku mutasi lokasi DP (turunan, tidak diterbitkan).
CREATE OR REPLACE VIEW gb.sisa_dp AS
SELECT
  m.kiriman_uuid,
  m.lot_id,
  m.bahan_id,
  coalesce(sum(m.jumlah) FILTER (WHERE m.jenis_dokumen = 'kiriman'), 0)                    AS dikirim,
  -coalesce(sum(m.jumlah) FILTER (WHERE m.jenis_dokumen = 'terima_kiriman'), 0)            AS diterapkan,
  -coalesce(sum(m.jumlah) FILTER (WHERE m.jenis_dokumen = 'verifikasi_selisih'
                                    AND m.jenis_mutasi = 'dalam_perjalanan'), 0)         AS diterima_verifikasi,
  -coalesce(sum(m.jumlah) FILTER (WHERE m.jenis_mutasi = 'penyesuaian'), 0)               AS ditulis_lepas,
  sum(m.jumlah)                                                                             AS sisa
FROM gb.buku_mutasi m
WHERE m.lokasi_id = 'DP'
GROUP BY m.kiriman_uuid, m.lot_id, m.bahan_id;

CREATE TABLE IF NOT EXISTS gb.kunci_stok (
  kunci_id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lokasi_id     text NOT NULL,
  tanggal_kunci date NOT NULL,
  opname_uuid   uuid NOT NULL REFERENCES gb.dokumen (uuid),
  dibuat_pada   timestamptz NOT NULL DEFAULT now(),
  xid8          xid8 NOT NULL,
  nomor_baris   bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS kunci_stok_lokasi_idx ON gb.kunci_stok (lokasi_id, tanggal_kunci DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['berkas', 'periode_stok', 'lot', 'kunci_stok'] LOOP
    PERFORM gb.pasang_terbitan(('gb.' || t)::regclass);
    PERFORM gb.pasang_hanya_tambah(('gb.' || t)::regclass);
  END LOOP;
END
$$;
