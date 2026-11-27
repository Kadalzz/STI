-- 0006: tabel dokumen per jenis dan butirnya (GB-RINCI 2.3, 2.4, 2.5).
-- Kepala: PK uuid, jenis CHECK konstan, FK bertipe (uuid, jenis) → dokumen(uuid, jenis).
-- Butir: PK (dokumen_uuid, baris), FK dokumen_uuid → kepala(uuid).
-- bahan_versi dirujuk dengan FK (bahan_id, bahan_versi) → bahan hanya pada butir web.

-- ================= pengadaan =================
CREATE TABLE IF NOT EXISTS gb.po (
  uuid           uuid PRIMARY KEY,
  jenis          text NOT NULL DEFAULT 'po' CHECK (jenis = 'po'),
  vendor_id      text NOT NULL REFERENCES gb.id_vendor (vendor_id),
  vendor_versi   integer NOT NULL,
  lokasi_id      text NOT NULL,
  total_rp       bigint NOT NULL CHECK (total_rp >= 0),
  rencana_datang date NULL,
  xid8           xid8 NOT NULL,
  nomor_baris    bigint NOT NULL,
  CONSTRAINT po_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis),
  CONSTRAINT po_vendor_fk FOREIGN KEY (vendor_id, vendor_versi) REFERENCES gb.vendor (vendor_id, versi)
);

CREATE TABLE IF NOT EXISTS gb.po_item (
  dokumen_uuid  uuid NOT NULL REFERENCES gb.po (uuid),
  baris         integer NOT NULL CHECK (baris >= 1),
  bahan_id      text NOT NULL,
  bahan_versi   integer NOT NULL,
  jumlah_beli   numeric(18,3) NOT NULL CHECK (jumlah_beli > 0),
  satuan_id     text NOT NULL,
  jumlah_dasar  numeric(18,3) NOT NULL CHECK (jumlah_dasar > 0),
  harga_beli_rp bigint NOT NULL CHECK (harga_beli_rp >= 0),  -- total baris
  xid8          xid8 NOT NULL,
  nomor_baris   bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CONSTRAINT po_item_bahan_fk FOREIGN KEY (bahan_id, bahan_versi) REFERENCES gb.bahan (bahan_id, versi)
);

CREATE TABLE IF NOT EXISTS gb.penerimaan (
  uuid               uuid PRIMARY KEY,
  jenis              text NOT NULL DEFAULT 'penerimaan' CHECK (jenis = 'penerimaan'),
  po_uuid            uuid NULL REFERENCES gb.dokumen (uuid),
  vendor_id          text NOT NULL REFERENCES gb.id_vendor (vendor_id),
  vendor_versi       integer NOT NULL,
  nomor_faktur       text NOT NULL CHECK (length(btrim(nomor_faktur)) > 0),
  tanggal_faktur     date NOT NULL,
  jatuh_tempo        date NULL,
  termin_hari        integer NULL CHECK (termin_hari >= 0),
  berkas_surat_jalan uuid NULL REFERENCES gb.berkas (berkas_id),
  xid8               xid8 NOT NULL,
  nomor_baris        bigint NOT NULL,
  CONSTRAINT penerimaan_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis),
  CONSTRAINT penerimaan_vendor_fk FOREIGN KEY (vendor_id, vendor_versi) REFERENCES gb.vendor (vendor_id, versi),
  -- jatuh tempo ATAU termin, tepat salah satu
  CONSTRAINT penerimaan_jatuh_tempo_atau_termin CHECK (num_nonnulls(jatuh_tempo, termin_hari) = 1)
);
-- Faktur ganda (vendor_id, nomor_faktur) = peringatan layar, bukan UNIQUE.
CREATE INDEX IF NOT EXISTS penerimaan_faktur_idx ON gb.penerimaan (vendor_id, nomor_faktur);

CREATE TABLE IF NOT EXISTS gb.penerimaan_item (
  dokumen_uuid        uuid NOT NULL REFERENCES gb.penerimaan (uuid),
  baris               integer NOT NULL CHECK (baris >= 1),
  po_baris            integer NULL,
  bahan_id            text NOT NULL,
  bahan_versi         integer NOT NULL,
  jumlah_asal         numeric(18,3) NOT NULL CHECK (jumlah_asal > 0),
  satuan_id           text NOT NULL,
  jumlah_dasar        numeric(18,3) NOT NULL CHECK (jumlah_dasar > 0),
  kedaluwarsa         date NULL,
  lot_id              uuid NOT NULL,
  zona_id             text NOT NULL,
  harga_faktur_rp     bigint NOT NULL CHECK (harga_faktur_rp >= 0),  -- total baris
  harga_standar_versi integer NULL,
  xid8                xid8 NOT NULL,
  nomor_baris         bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CONSTRAINT penerimaan_item_bahan_fk FOREIGN KEY (bahan_id, bahan_versi) REFERENCES gb.bahan (bahan_id, versi),
  CONSTRAINT penerimaan_item_lot_fk FOREIGN KEY (lot_id, bahan_id) REFERENCES gb.lot (lot_id, bahan_id),
  CONSTRAINT penerimaan_item_harga_fk FOREIGN KEY (bahan_id, harga_standar_versi) REFERENCES gb.harga_standar (bahan_id, versi)
);

-- ================= distribusi =================
CREATE TABLE IF NOT EXISTS gb.permintaan (
  uuid        uuid PRIMARY KEY,
  jenis       text NOT NULL DEFAULT 'permintaan' CHECK (jenis = 'permintaan'),
  outlet_id   text NOT NULL REFERENCES gb.id_outlet (outlet_id),
  catatan     text NULL,
  xid8        xid8 NOT NULL,
  nomor_baris bigint NOT NULL,
  CONSTRAINT permintaan_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis)
);

CREATE TABLE IF NOT EXISTS gb.permintaan_item (
  dokumen_uuid     uuid NOT NULL REFERENCES gb.permintaan (uuid),
  baris            integer NOT NULL CHECK (baris >= 1),
  bahan_id         text NULL REFERENCES gb.id_bahan (bahan_id),  -- null bila tak dikenal (tanda bahan_tak_dikenal)
  bahan_dilaporkan text NULL,
  bahan_versi      integer NULL,
  jumlah_asal      numeric(18,3) NOT NULL,
  satuan_id        text NOT NULL,
  jumlah_dasar     numeric(18,3) NULL,  -- null bila konversi gagal
  xid8             xid8 NOT NULL,
  nomor_baris      bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CHECK (bahan_id IS NOT NULL OR bahan_dilaporkan IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS gb.keputusan_permintaan (
  uuid            uuid PRIMARY KEY,
  jenis           text NOT NULL DEFAULT 'keputusan_permintaan' CHECK (jenis = 'keputusan_permintaan'),
  permintaan_uuid uuid NOT NULL REFERENCES gb.dokumen (uuid),
  xid8            xid8 NOT NULL,
  nomor_baris     bigint NOT NULL,
  CONSTRAINT keputusan_permintaan_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis)
);
-- Bukan UNIQUE: "satu keputusan aktif" ditegakkan kunci induk FOR UPDATE (3(e)).
CREATE INDEX IF NOT EXISTS keputusan_permintaan_induk_idx ON gb.keputusan_permintaan (permintaan_uuid);

CREATE TABLE IF NOT EXISTS gb.keputusan_permintaan_item (
  dokumen_uuid     uuid NOT NULL REFERENCES gb.keputusan_permintaan (uuid),
  baris            integer NOT NULL CHECK (baris >= 1),
  permintaan_baris integer NOT NULL,
  bahan_id         text NOT NULL REFERENCES gb.id_bahan (bahan_id),
  diminta          numeric(18,3) NOT NULL CHECK (diminta >= 0),
  jumlah_kirim     numeric(18,3) NOT NULL CHECK (jumlah_kirim >= 0),
  hasil            text NOT NULL CHECK (hasil IN ('penuh', 'sebagian', 'tolak')),
  alasan           text NULL,
  xid8             xid8 NOT NULL,
  nomor_baris      bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CONSTRAINT keputusan_alasan_wajib CHECK (jumlah_kirim >= diminta OR length(btrim(alasan)) > 0)
);

CREATE TABLE IF NOT EXISTS gb.kiriman (
  uuid              uuid PRIMARY KEY,
  jenis             text NOT NULL DEFAULT 'kiriman' CHECK (jenis = 'kiriman'),
  keputusan_uuid    uuid NOT NULL REFERENCES gb.dokumen (uuid),
  permintaan_uuid   uuid NOT NULL REFERENCES gb.dokumen (uuid),
  outlet_id         text NOT NULL REFERENCES gb.id_outlet (outlet_id),
  outlet_versi      integer NOT NULL,
  dikirim_pada      timestamptz NOT NULL,
  batas_terima_pada timestamptz NOT NULL,
  xid8              xid8 NOT NULL,
  nomor_baris       bigint NOT NULL,
  CONSTRAINT kiriman_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis),
  CONSTRAINT kiriman_batas_terima CHECK (batas_terima_pada > dikirim_pada)  -- R14
);
CREATE INDEX IF NOT EXISTS kiriman_keputusan_idx ON gb.kiriman (keputusan_uuid);

CREATE TABLE IF NOT EXISTS gb.kiriman_item (
  dokumen_uuid        uuid NOT NULL REFERENCES gb.kiriman (uuid),
  baris               integer NOT NULL CHECK (baris >= 1),
  keputusan_baris     integer NOT NULL,
  bahan_id            text NOT NULL,
  bahan_versi         integer NOT NULL,
  lot_id              uuid NOT NULL,
  kedaluwarsa         date NULL,
  jumlah_dasar        numeric(18,3) NOT NULL CHECK (jumlah_dasar > 0),
  harga_standar_versi integer NULL,
  nilai_rp            bigint NULL,
  xid8                xid8 NOT NULL,
  nomor_baris         bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CONSTRAINT kiriman_item_bahan_fk FOREIGN KEY (bahan_id, bahan_versi) REFERENCES gb.bahan (bahan_id, versi),
  CONSTRAINT kiriman_item_lot_fk FOREIGN KEY (lot_id, bahan_id) REFERENCES gb.lot (lot_id, bahan_id),
  CONSTRAINT kiriman_item_harga_fk FOREIGN KEY (bahan_id, harga_standar_versi) REFERENCES gb.harga_standar (bahan_id, versi)
);

CREATE TABLE IF NOT EXISTS gb.terima_kiriman (
  uuid          uuid PRIMARY KEY,
  jenis         text NOT NULL DEFAULT 'terima_kiriman' CHECK (jenis = 'terima_kiriman'),
  kiriman_uuid  uuid NOT NULL REFERENCES gb.dokumen (uuid),  -- asal belum ada → hanya kotak_masuk (menunggu_asal)
  outlet_id     text NOT NULL REFERENCES gb.id_outlet (outlet_id),
  diterima_pada timestamptz NOT NULL,
  xid8          xid8 NOT NULL,
  nomor_baris   bigint NOT NULL,
  CONSTRAINT terima_kiriman_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis)
);
CREATE INDEX IF NOT EXISTS terima_kiriman_kiriman_idx ON gb.terima_kiriman (kiriman_uuid);

CREATE TABLE IF NOT EXISTS gb.terima_kiriman_item (
  dokumen_uuid      uuid NOT NULL REFERENCES gb.terima_kiriman (uuid),
  baris             integer NOT NULL CHECK (baris >= 1),
  bahan_id          text NULL REFERENCES gb.id_bahan (bahan_id),
  bahan_dilaporkan  text NULL,
  bahan_versi       integer NULL,
  jumlah_asal       numeric(18,3) NOT NULL,
  satuan_id         text NOT NULL,
  jumlah_diterima   numeric(18,3) NULL CHECK (jumlah_diterima >= 0),  -- null bila konversi gagal
  jumlah_diterapkan numeric(18,3) NOT NULL DEFAULT 0 CHECK (jumlah_diterapkan >= 0),
  jumlah_kelebihan  numeric(18,3) NOT NULL DEFAULT 0 CHECK (jumlah_kelebihan >= 0),
  xid8              xid8 NOT NULL,
  nomor_baris       bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CHECK (bahan_id IS NOT NULL OR bahan_dilaporkan IS NOT NULL),
  CONSTRAINT terima_kiriman_item_seimbang CHECK (
    (jumlah_diterima IS NULL AND jumlah_diterapkan = 0 AND jumlah_kelebihan = 0)
    OR jumlah_diterapkan + jumlah_kelebihan = jumlah_diterima)
);

-- Jenis dokumen `retur` → tabel retur_dok (menghindari tabrakan nama dengan mutasi retur_masuk).
CREATE TABLE IF NOT EXISTS gb.retur_dok (
  uuid            uuid PRIMARY KEY,
  jenis           text NOT NULL DEFAULT 'retur' CHECK (jenis = 'retur'),
  outlet_id       text NOT NULL REFERENCES gb.id_outlet (outlet_id),
  alasan          text NOT NULL CHECK (alasan IN ('berlebih', 'mendekati_kedaluwarsa', 'salah_kirim')),
  rujukan_kiriman uuid NULL,  -- informatif, tanpa FK (kiriman bisa hilang setelah pemulihan GB)
  xid8            xid8 NOT NULL,
  nomor_baris     bigint NOT NULL,
  CONSTRAINT retur_dok_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis)
);

CREATE TABLE IF NOT EXISTS gb.retur_item (
  dokumen_uuid       uuid NOT NULL REFERENCES gb.retur_dok (uuid),
  baris              integer NOT NULL CHECK (baris >= 1),
  bahan_id           text NULL REFERENCES gb.id_bahan (bahan_id),
  bahan_dilaporkan   text NULL,
  lot_dilaporkan     uuid NULL,  -- dari POS, tanpa FK
  kedaluwarsa_usulan date NULL,
  jumlah_asal        numeric(18,3) NOT NULL,
  satuan_id          text NOT NULL,
  jumlah_dasar       numeric(18,3) NULL CHECK (jumlah_dasar >= 0),
  xid8               xid8 NOT NULL,
  nomor_baris        bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CHECK (bahan_id IS NOT NULL OR bahan_dilaporkan IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS gb.terima_retur (
  uuid        uuid PRIMARY KEY,
  jenis       text NOT NULL DEFAULT 'terima_retur' CHECK (jenis = 'terima_retur'),
  retur_uuid  uuid NOT NULL REFERENCES gb.dokumen (uuid),
  xid8        xid8 NOT NULL,
  nomor_baris bigint NOT NULL,
  CONSTRAINT terima_retur_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis)
);
-- Bukan UNIQUE (3(e)): simpan → balik → simpan pengganti harus lulus.
CREATE INDEX IF NOT EXISTS terima_retur_retur_idx ON gb.terima_retur (retur_uuid);

CREATE TABLE IF NOT EXISTS gb.terima_retur_item (
  dokumen_uuid   uuid NOT NULL REFERENCES gb.terima_retur (uuid),
  baris          integer NOT NULL CHECK (baris >= 1),
  retur_baris    integer NOT NULL,
  bahan_id       text NOT NULL,
  lot_id         uuid NOT NULL,
  kedaluwarsa    date NULL,
  jumlah_dikirim numeric(18,3) NOT NULL CHECK (jumlah_dikirim >= 0),
  jumlah_fisik   numeric(18,3) NOT NULL CHECK (jumlah_fisik >= 0),
  zona_id        text NOT NULL,
  xid8           xid8 NOT NULL,
  nomor_baris    bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CONSTRAINT terima_retur_item_lot_fk FOREIGN KEY (lot_id, bahan_id) REFERENCES gb.lot (lot_id, bahan_id)
);

CREATE TABLE IF NOT EXISTS gb.verifikasi_selisih (
  uuid         uuid PRIMARY KEY,
  jenis        text NOT NULL DEFAULT 'verifikasi_selisih' CHECK (jenis = 'verifikasi_selisih'),
  kiriman_uuid uuid NOT NULL REFERENCES gb.dokumen (uuid),
  xid8         xid8 NOT NULL,
  nomor_baris  bigint NOT NULL,
  CONSTRAINT verifikasi_selisih_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis)
);
CREATE INDEX IF NOT EXISTS verifikasi_selisih_kiriman_idx ON gb.verifikasi_selisih (kiriman_uuid);

CREATE TABLE IF NOT EXISTS gb.verifikasi_selisih_item (
  dokumen_uuid uuid NOT NULL REFERENCES gb.verifikasi_selisih (uuid),
  baris        integer NOT NULL CHECK (baris >= 1),
  bahan_id     text NOT NULL REFERENCES gb.id_bahan (bahan_id),
  lot_id       uuid NULL,  -- null untuk butir kelebihan per bahan (lebih_dicatat)
  selisih      numeric(18,3) NOT NULL CHECK (selisih > 0),
  hasil        text NOT NULL CHECK (hasil IN ('diterima', 'tulis_lepas', 'lebih_dicatat')),
  alasan       text NOT NULL CHECK (length(btrim(alasan)) > 0),
  xid8         xid8 NOT NULL,
  nomor_baris  bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CONSTRAINT verifikasi_selisih_item_lot_fk FOREIGN KEY (lot_id, bahan_id) REFERENCES gb.lot (lot_id, bahan_id),
  CHECK (hasil = 'lebih_dicatat' OR lot_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS gb.keluar_manual (
  uuid        uuid PRIMARY KEY,
  jenis       text NOT NULL DEFAULT 'keluar_manual' CHECK (jenis = 'keluar_manual'),
  outlet_id   text NOT NULL REFERENCES gb.id_outlet (outlet_id),
  keterangan  text NULL,
  xid8        xid8 NOT NULL,
  nomor_baris bigint NOT NULL,
  CONSTRAINT keluar_manual_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis)
);

CREATE TABLE IF NOT EXISTS gb.keluar_manual_item (
  dokumen_uuid        uuid NOT NULL REFERENCES gb.keluar_manual (uuid),
  baris               integer NOT NULL CHECK (baris >= 1),
  bahan_id            text NOT NULL,
  lot_id              uuid NOT NULL,
  jumlah_dasar        numeric(18,3) NOT NULL CHECK (jumlah_dasar > 0),
  harga_standar_versi integer NULL,
  nilai_rp            bigint NULL,
  xid8                xid8 NOT NULL,
  nomor_baris         bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CONSTRAINT keluar_manual_item_lot_fk FOREIGN KEY (lot_id, bahan_id) REFERENCES gb.lot (lot_id, bahan_id),
  CONSTRAINT keluar_manual_item_harga_fk FOREIGN KEY (bahan_id, harga_standar_versi) REFERENCES gb.harga_standar (bahan_id, versi)
);

CREATE TABLE IF NOT EXISTS gb.usulan_data (
  uuid        uuid PRIMARY KEY,
  jenis       text NOT NULL DEFAULT 'usulan_data' CHECK (jenis = 'usulan_data'),
  outlet_id   text NOT NULL REFERENCES gb.id_outlet (outlet_id),
  tipe        text NOT NULL CHECK (tipe IN ('bahan', 'vendor')),
  isi         jsonb NOT NULL,
  alasan      text NULL,
  xid8        xid8 NOT NULL,
  nomor_baris bigint NOT NULL,
  CONSTRAINT usulan_data_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis)
);

-- ================= pengolahan dan kontrol =================
CREATE TABLE IF NOT EXISTS gb.breakdown (
  uuid          uuid PRIMARY KEY,
  jenis         text NOT NULL DEFAULT 'breakdown' CHECK (jenis = 'breakdown'),
  bahan_asal_id text NOT NULL REFERENCES gb.id_bahan (bahan_id),
  jumlah_asal   numeric(18,3) NOT NULL CHECK (jumlah_asal > 0),
  dimensi       text NOT NULL CHECK (dimensi IN ('massa', 'volume', 'hitung')),
  susut         numeric(18,3) NOT NULL CHECK (susut >= 0),  -- = asal − Σ hasil (dijaga M6)
  porsi_versi   integer NULL,
  xid8          xid8 NOT NULL,
  nomor_baris   bigint NOT NULL,
  CONSTRAINT breakdown_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis),
  CONSTRAINT breakdown_uuid_dimensi_unik UNIQUE (uuid, dimensi),
  CHECK (susut <= jumlah_asal)
);

CREATE TABLE IF NOT EXISTS gb.breakdown_asal (
  dokumen_uuid uuid NOT NULL REFERENCES gb.breakdown (uuid),
  baris        integer NOT NULL CHECK (baris >= 1),
  lot_id       uuid NOT NULL,
  bahan_id     text NOT NULL,
  jumlah       numeric(18,3) NOT NULL CHECK (jumlah > 0),
  xid8         xid8 NOT NULL,
  nomor_baris  bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CONSTRAINT breakdown_asal_lot_fk FOREIGN KEY (lot_id, bahan_id) REFERENCES gb.lot (lot_id, bahan_id)
);

CREATE TABLE IF NOT EXISTS gb.breakdown_hasil (
  dokumen_uuid   uuid NOT NULL,
  baris          integer NOT NULL CHECK (baris >= 1),
  bahan_hasil_id text NOT NULL,
  dimensi        text NOT NULL,
  jumlah_aktual  numeric(18,3) NOT NULL CHECK (jumlah_aktual > 0),
  lot_id         uuid NOT NULL,
  kedaluwarsa    date NULL,
  nilai_rp       bigint NULL,
  xid8           xid8 NOT NULL,
  nomor_baris    bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  -- dimensi hasil = dimensi asal
  CONSTRAINT breakdown_hasil_dimensi_fk FOREIGN KEY (dokumen_uuid, dimensi) REFERENCES gb.breakdown (uuid, dimensi),
  CONSTRAINT breakdown_hasil_lot_fk FOREIGN KEY (lot_id, bahan_hasil_id) REFERENCES gb.lot (lot_id, bahan_id)
);

CREATE TABLE IF NOT EXISTS gb.opname (
  uuid           uuid PRIMARY KEY,
  jenis          text NOT NULL DEFAULT 'opname' CHECK (jenis = 'opname'),
  lokasi_id      text NOT NULL CHECK (lokasi_id <> 'DP'),  -- DP tidak dihitung
  tanggal_opname date NOT NULL,
  draf_id        uuid NULL,
  xid8           xid8 NOT NULL,
  nomor_baris    bigint NOT NULL,
  CONSTRAINT opname_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis)
);

CREATE TABLE IF NOT EXISTS gb.opname_item (
  dokumen_uuid       uuid NOT NULL REFERENCES gb.opname (uuid),
  baris              integer NOT NULL CHECK (baris >= 1),
  lot_id             uuid NOT NULL,
  bahan_id           text NOT NULL,
  sistem_saat_hitung numeric(18,3) NOT NULL CHECK (sistem_saat_hitung >= 0),
  saldo_saat_setuju  numeric(18,3) NOT NULL CHECK (saldo_saat_setuju >= 0),
  fisik              numeric(18,3) NOT NULL CHECK (fisik >= 0),
  jumlah_asal        numeric(18,3) NULL,
  satuan_hitung      text NULL,
  adj                numeric(18,3) GENERATED ALWAYS AS (fisik - saldo_saat_setuju) STORED,
  xid8               xid8 NOT NULL,
  nomor_baris        bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CONSTRAINT opname_item_lot_fk FOREIGN KEY (lot_id, bahan_id) REFERENCES gb.lot (lot_id, bahan_id)
);

CREATE TABLE IF NOT EXISTS gb.waste (
  uuid        uuid PRIMARY KEY,
  jenis       text NOT NULL DEFAULT 'waste' CHECK (jenis = 'waste'),
  alasan      text NOT NULL CHECK (length(btrim(alasan)) > 0),
  berkas_foto uuid NOT NULL REFERENCES gb.berkas (berkas_id),
  xid8        xid8 NOT NULL,
  nomor_baris bigint NOT NULL,
  CONSTRAINT waste_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis)
);

CREATE TABLE IF NOT EXISTS gb.waste_item (
  dokumen_uuid uuid NOT NULL REFERENCES gb.waste (uuid),
  baris        integer NOT NULL CHECK (baris >= 1),
  lot_id       uuid NOT NULL,
  bahan_id     text NOT NULL,
  jumlah_dasar numeric(18,3) NOT NULL CHECK (jumlah_dasar > 0),
  xid8         xid8 NOT NULL,
  nomor_baris  bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CONSTRAINT waste_item_lot_fk FOREIGN KEY (lot_id, bahan_id) REFERENCES gb.lot (lot_id, bahan_id)
);

CREATE TABLE IF NOT EXISTS gb.penyesuaian (
  uuid         uuid PRIMARY KEY,
  jenis        text NOT NULL DEFAULT 'penyesuaian' CHECK (jenis = 'penyesuaian'),
  alasan       text NOT NULL CHECK (length(btrim(alasan)) > 0),
  rujukan_uuid uuid NULL REFERENCES gb.dokumen (uuid),
  xid8         xid8 NOT NULL,
  nomor_baris  bigint NOT NULL,
  CONSTRAINT penyesuaian_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis)
);

CREATE TABLE IF NOT EXISTS gb.penyesuaian_item (
  dokumen_uuid uuid NOT NULL REFERENCES gb.penyesuaian (uuid),
  baris        integer NOT NULL CHECK (baris >= 1),
  lokasi_id    text NOT NULL,
  lot_id       uuid NOT NULL,
  bahan_id     text NOT NULL,
  jumlah       numeric(18,3) NOT NULL CHECK (jumlah <> 0),  -- bertanda
  kiriman_uuid uuid NULL REFERENCES gb.dokumen (uuid),
  xid8         xid8 NOT NULL,
  nomor_baris  bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CONSTRAINT penyesuaian_item_lot_fk FOREIGN KEY (lot_id, bahan_id) REFERENCES gb.lot (lot_id, bahan_id),
  CHECK (lokasi_id <> 'DP' OR kiriman_uuid IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS gb.saldo_awal (
  uuid        uuid PRIMARY KEY,
  jenis       text NOT NULL DEFAULT 'saldo_awal' CHECK (jenis = 'saldo_awal'),
  lokasi_id   text NOT NULL CHECK (lokasi_id <> 'DP'),
  xid8        xid8 NOT NULL,
  nomor_baris bigint NOT NULL,
  CONSTRAINT saldo_awal_dokumen_fk FOREIGN KEY (uuid, jenis) REFERENCES gb.dokumen (uuid, jenis)
);

CREATE TABLE IF NOT EXISTS gb.saldo_awal_item (
  dokumen_uuid uuid NOT NULL REFERENCES gb.saldo_awal (uuid),
  baris        integer NOT NULL CHECK (baris >= 1),
  bahan_id     text NOT NULL,
  kode_lot     text NOT NULL,
  kedaluwarsa  date NULL,
  jumlah_dasar numeric(18,3) NOT NULL CHECK (jumlah_dasar > 0),
  zona_id      text NOT NULL,
  lot_id       uuid NOT NULL,
  xid8         xid8 NOT NULL,
  nomor_baris  bigint NOT NULL,
  PRIMARY KEY (dokumen_uuid, baris),
  CONSTRAINT saldo_awal_item_lot_fk FOREIGN KEY (lot_id, bahan_id) REFERENCES gb.lot (lot_id, bahan_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'po', 'po_item', 'penerimaan', 'penerimaan_item', 'permintaan', 'permintaan_item',
    'keputusan_permintaan', 'keputusan_permintaan_item', 'kiriman', 'kiriman_item',
    'terima_kiriman', 'terima_kiriman_item', 'retur_dok', 'retur_item', 'terima_retur', 'terima_retur_item',
    'verifikasi_selisih', 'verifikasi_selisih_item', 'keluar_manual', 'keluar_manual_item', 'usulan_data',
    'breakdown', 'breakdown_asal', 'breakdown_hasil', 'opname', 'opname_item', 'waste', 'waste_item',
    'penyesuaian', 'penyesuaian_item', 'saldo_awal', 'saldo_awal_item'] LOOP
    PERFORM gb.pasang_terbitan(('gb.' || t)::regclass);
    PERFORM gb.pasang_hanya_tambah(('gb.' || t)::regclass);
  END LOOP;
END
$$;
