-- 0003: supertype dokumen, penghitung nomor tanpa bolong, riwayat status (GB-RINCI 2.0, 2.5, 2.6).

CREATE TABLE IF NOT EXISTS gb.dokumen (
  uuid            uuid PRIMARY KEY,
  jenis           text NOT NULL CHECK (jenis IN (
                    'bahan', 'vendor', 'harga_standar', 'outlet', 'usulan_data', 'permintaan',
                    'keputusan_permintaan', 'kiriman', 'terima_kiriman', 'retur', 'terima_retur',
                    'po', 'penerimaan', 'breakdown', 'waste', 'penyesuaian', 'opname', 'saldo_awal',
                    'verifikasi_selisih', 'keluar_manual')),
  pengirim        text NOT NULL CHECK (pengirim ~ '^[a-z0-9][a-z0-9_-]*$'),
  epoch_pengirim  bigint NOT NULL CHECK (epoch_pengirim >= 0),
  nomor           bigint NOT NULL CHECK (nomor > 0),
  versi_kontrak   text NOT NULL CHECK (versi_kontrak ~ '^\d+\.\d+\.\d+$'),
  versi_inti      text NULL,
  tanggal_bisnis  date NOT NULL,
  dibuat_pada     timestamptz NOT NULL DEFAULT now(),
  dibuat_oleh     text NULL REFERENCES gb.pengguna_gb (pengguna_id),
  disetujui_oleh  text NULL REFERENCES gb.pengguna_gb (pengguna_id),
  override_oleh   text NULL REFERENCES gb.pengguna_gb (pengguna_id),
  override_alasan text NULL,
  membalik_uuid   uuid NULL,
  tanda           gb.tanda_t,
  xid8            xid8 NOT NULL,
  nomor_baris     bigint NOT NULL,
  CONSTRAINT dokumen_uuid_jenis_unik UNIQUE (uuid, jenis),
  CONSTRAINT dokumen_satu_pembalik UNIQUE (membalik_uuid),
  CONSTRAINT dokumen_pembalik_sejenis FOREIGN KEY (membalik_uuid, jenis) REFERENCES gb.dokumen (uuid, jenis),
  CONSTRAINT dokumen_tidak_membalik_diri CHECK (membalik_uuid IS DISTINCT FROM uuid),
  -- dibuat_oleh null hanya untuk dokumen intake (pengirim bukan gb)
  CONSTRAINT dokumen_pembuat_web CHECK (pengirim <> 'gb' OR dibuat_oleh IS NOT NULL),
  CONSTRAINT dokumen_penyetuju_bukan_pembuat CHECK (disetujui_oleh IS NULL OR disetujui_oleh IS DISTINCT FROM dibuat_oleh),
  CONSTRAINT dokumen_override_berdua CHECK (
    (override_oleh IS NULL) = (override_alasan IS NULL)
    AND (NOT (tanda @> ARRAY['override_kunci']::text[]) OR (override_oleh IS NOT NULL AND length(btrim(override_alasan)) > 0))
    AND (override_oleh IS NULL OR tanda @> ARRAY['override_kunci']::text[]))
);
-- Nomor unik per (pengirim, epoch_pengirim, jenis); nomor ganda dari intake disimpan bertanda.
CREATE UNIQUE INDEX IF NOT EXISTS dokumen_nomor_unik ON gb.dokumen (pengirim, epoch_pengirim, jenis, nomor)
  WHERE NOT (tanda @> ARRAY['nomor_ganda']::text[]);
CREATE INDEX IF NOT EXISTS dokumen_jenis_tanggal_idx ON gb.dokumen (jenis, tanggal_bisnis);
SELECT gb.pasang_terbitan('gb.dokumen');
SELECT gb.pasang_hanya_tambah('gb.dokumen');

-- Penghitung tanpa bolong: UPDATE ... SET terakhir = terakhir + 1 RETURNING di dalam tx dokumen.
CREATE TABLE IF NOT EXISTS gb.penghitung_nomor (
  jenis    text PRIMARY KEY CHECK (jenis IN (
             'bahan', 'vendor', 'harga_standar', 'keputusan_permintaan', 'kiriman', 'terima_retur',
             'po', 'penerimaan', 'breakdown', 'waste', 'penyesuaian', 'opname', 'saldo_awal',
             'verifikasi_selisih', 'keluar_manual')),
  terakhir bigint NOT NULL DEFAULT 0 CHECK (terakhir >= 0)
);
INSERT INTO gb.penghitung_nomor (jenis)
SELECT j FROM unnest(ARRAY[
  'bahan', 'vendor', 'harga_standar', 'keputusan_permintaan', 'kiriman', 'terima_retur',
  'po', 'penerimaan', 'breakdown', 'waste', 'penyesuaian', 'opname', 'saldo_awal',
  'verifikasi_selisih', 'keluar_manual']) AS j
ON CONFLICT (jenis) DO NOTHING;

CREATE TABLE IF NOT EXISTS gb.riwayat_status (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dokumen_uuid uuid NOT NULL REFERENCES gb.dokumen (uuid),
  status       text NOT NULL CHECK (length(status) > 0),
  pada         timestamptz NOT NULL DEFAULT now(),
  oleh         text NULL REFERENCES gb.pengguna_gb (pengguna_id),
  alasan       text NULL,
  xid8         xid8 NOT NULL,
  nomor_baris  bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS riwayat_status_dokumen_idx ON gb.riwayat_status (dokumen_uuid, id);
SELECT gb.pasang_terbitan('gb.riwayat_status');
SELECT gb.pasang_hanya_tambah('gb.riwayat_status');
