# Modul Gudang Besar (GB): desain rinci

Status: **draf rinci revisi 2**, siap dibangun di sandbox SB3; isi dan logika rumus menyusul (hanya titik sambung, bagian 8). Singkatan: GB = `GB.md`, V2 = `docs/RANCANGAN-V2.md`, KONTRAK = `docs/modul/KONTRAK.md`, `K#` = `docs/DECISIONS.md`. Peran: **SG** staf gudang, **KG** kepala gudang, **AP** admin/purchasing, **OW** owner, **SYS** proses GB (intake, pekerja; pengguna sistem `sys`). `[contoh]` bukan keputusan bisnis; `[usulan]` menunggu pihak di V2 bagian 10.

**Klausul prioritas.** KONTRAK dan V2 berlaku di atas dokumen ini. Aturan atau tugas bertanda **[ADR]** bergantung pada keputusan di 11.1 dan **diblokir sampai ADR `kontrak-dokumen` mengesahkannya**: boleh dibangun di sandbox, tetapi gerbang tahap tidak ditutup dan nama tidak dibekukan. `kontrak-dokumen` dimiliki Dev-A; nama dan aturan baru dari bagian 11 butuh koordinasi paket (usulan: ADR diputuskan bersama sebelum serah-terima).

## 1. Lingkup

`GB.md` menetapkan tujuan, batas, peran dasar, alur, dan skenario G-S1..G-S25; KONTRAK menetapkan jenis dokumen, jenis mutasi, pembalik, penomoran, dan fixture; V2 menetapkan aturan I1-I3, mekanisme (4.1-4.6), dan ketentuan gudang (5.6, 5.8). Dokumen ini menambahkan: tabel skema `gb`, mesin status dengan efek mutasi, invarian yang ditegakkan basis data, kontrak HTTP, view terbitan, matriks izin per titik API, layar, kegagalan, titik sambung rumus, data uji, dan rencana bangun yang diperiksa mesin. GB tidak membaca data POS selain dokumen yang masuk lewat intake.

## 2. Model data

**Aturan umum skema `gb`** (V2 4.1, 4.4). PostgreSQL ≥ 15, satu skema `gb`. Peran aplikasi `gb_app`: SELECT/INSERT pada tabel dokumen, data induk berversi, buku mutasi, `riwayat_status`, `audit_log`; tanpa UPDATE/DELETE/TRUNCATE. Tabel non-dokumen (`kotak_keluar`, `kotak_masuk`, `penghitung_nomor`, `draf`, `pekerjaan`, `unggah_tertunda`, `epoch_mitra`, `token_mitra`, `pengguna_gb`) boleh UPDATE sebatas yang disebut. Tipe: uang `bigint` Rupiah; **kuantitas `numeric(18,3)` dalam satuan dasar (g, ml, pcs)**; faktor konversi `numeric(18,6)`; waktu `timestamptz` UTC; tanggal bisnis `date` (kalender WIB). Isolasi READ COMMITTED; urutan kunci di 4.8. Setiap fungsi `SECURITY DEFINER` wajib `SET search_path = gb, pg_temp`. **Setiap tabel sumber view `terbit_*` wajib punya `xid8` dan `nomor_baris`** yang diisi trigger BEFORE INSERT `ENABLE ALWAYS` (selalu menimpa; `nomor_baris` dari satu sekuens skema), indeks `(xid8, nomor_baris)`.

### 2.0 Supertype `dokumen` dan kolom baku

Setiap simpan dokumen (web, SYS, intake) menulis satu baris `dokumen` lalu satu baris di tabel per jenis. Semua kolom `*_uuid` di skema ber-FK ke `dokumen(uuid)`; tabel per jenis ber-FK `(uuid, jenis) → dokumen(uuid, jenis)` dengan `jenis` CHECK konstan, sehingga FK bertipe.

| Kolom `dokumen` | Tipe; batasan |
| --- | --- |
| `uuid` | uuid PK; UNIQUE `(uuid, jenis)` |
| `jenis` | teks; CHECK ∈ nama KONTRAK 1.1 dan 1.3 |
| `pengirim`, `epoch_pengirim` | `gb` atau mitra dari token; bigint: epoch GB saat simpan atau `X-Epoch-Pengirim` |
| `nomor` | bigint; GB dari `penghitung_nomor`; intake = nomor pengirim. UNIQUE `(pengirim, epoch_pengirim, jenis, nomor)` WHERE NOT `tanda @> '{nomor_ganda}'` |
| `versi_kontrak`, `versi_inti` | teks |
| `tanggal_bisnis` | date (4.6) |
| `dibuat_pada`, `dibuat_oleh` | timestamptz; → `pengguna_gb`, null hanya untuk intake; selalu pembuat asli |
| `disetujui_oleh` | → `pengguna_gb` null (dokumen yang dibuat saat persetujuan: `opname`, `saldo_awal`) |
| `override_oleh`, `override_alasan` | null; wajib berdua bila tanda `override_kunci` (CHECK) |
| `membalik_uuid` | uuid null; FK `(membalik_uuid, jenis) → dokumen(uuid, jenis)` (pembalik sejenis); UNIQUE (satu pembalik per dokumen) |
| `tanda` | teks[]; CHECK subset dari daftar di bawah |
| `xid8`, `nomor_baris` | trigger |

**Daftar `tanda` (CHECK):** `telat`, `override_kunci`, `ditandai_nonaktif`, `tanpa_foto`, `fefo_diganti`, `kelebihan`, `versi_baru`, `outlet_tak_dikenal`, `bahan_tak_dikenal`, `konversi_gagal`, `rujukan_asing`, `kiriman_dibalik`, `nomor_ganda`, `versi_ganda`, `setuju_otomatis`, `selisih_berubah`, `efek_gagal`. Status sementara `menunggu_asal` **bukan** tanda: hanya di `kotak_masuk.status` (dokumen belum dibuat, 3.5). Kolom tanda yang sama ada di `buku_mutasi`.

**Pemetaan jenis ↔ tabel ↔ view.** Tabel kepala bernama sama dengan jenis dan butirnya `<tabel>_item` dengan PK `(dokumen_uuid, baris)`, FK `dokumen_uuid → <tabel>(uuid)`; view `terbit_<tabel>` dan `terbit_<tabel>_item`. Pengecualian: jenis `retur` → tabel `retur_dok`/`retur_item`, view `terbit_retur`/`terbit_retur_item` (menghindari tabrakan dengan mutasi `retur_masuk`); `bahan` → butir `satuan_konversi` (`terbit_satuan_konversi`); `breakdown` → `breakdown_asal`, `breakdown_hasil`; `vendor`, `harga_standar`, `outlet`, `usulan_data` tanpa butir; jenis lain mengikuti aturan umum. `ringkasan_harian` adalah tabel operasi (2.6), `tanda_batas` berkas bucket. **Tiga hal bernama mirip dibedakan:** mutasi `dalam_perjalanan` (jenis mutasi KONTRAK), lokasi `DP` (baris `lokasi_gudang` virtual), view `sisa_dp` (turunan, tidak diterbitkan).

### 2.1 Identitas dan data induk

| Tabel | Jenis | Kolom kunci; batasan | Terbit |
| --- | --- | --- | --- |
| `id_bahan` | identitas | `bahan_id` teks PK; `sku` UNIQUE; SKU tidak pernah diganti (ganti = bahan baru) | `terbit_id_bahan` |
| `id_vendor` | identitas | `vendor_id` PK; `kode` UNIQUE | `terbit_id_vendor` |
| `id_outlet` | identitas | `outlet_id` PK; `dikenal_dari` (dokumen `outlet` / rujukan intake); ditulis intake `ON CONFLICT DO NOTHING` | `terbit_id_outlet` |
| `bahan` | Dok `bahan` | `bahan_id` → `id_bahan`; `versi` int ≥ 1; UNIQUE `(bahan_id, versi)`; `nama`; `golongan` CHECK (baku, kemasan, hasil_breakdown); `satuan_dasar` → `satuan`; `dimensi`; `berkedaluwarsa`; `zona_default`; `aktif`; `usulan_uuid` null | ya |
| `satuan_konversi` | butir `bahan` | `satuan_id`; `faktor` > 0; satuan dasar faktor 1; UNIQUE `(dokumen_uuid, satuan_id)` | ya |
| `vendor` | Dok `vendor` | `vendor_id` → `id_vendor`; `versi`; UNIQUE; `nama`; `npwp` null; `kirim_ke` CHECK (gudang, outlet); `termin_default_hari`; `aktif`; `usulan_uuid` null | ya |
| `harga_standar` | Dok `harga_standar` | `bahan_id` → `id_bahan`; `versi`; UNIQUE; `berlaku_sejak` timestamptz; `harga_rp` bigint ≥ 0 per satuan dasar (skala R1 [menyusul]); `alasan` | ya |
| `outlet` | Dok `outlet` (intake) | `outlet_id` → `id_outlet`; `versi`; `nama`, `badan_usaha`, `alamat_kirim`, `aktif`; **tanpa** UNIQUE `(outlet_id, versi)`: uuid lain dengan kunci sama → tanda `versi_ganda`, antrean AP; berlaku = baris pertama tanpa tanda | ya |
| `satuan`, `lokasi_gudang`, `zona` | Ver | PK `(id, versi)`; `satuan.dimensi` (massa, volume, hitung); `lokasi_gudang.virtual` (`GB-01` fisik, `DP` virtual); `zona.suhu` | `terbit_satuan`, `terbit_lokasi_gudang`, `terbit_zona` |
| `par_gudang`, `batas_persetujuan` | Ver | par/ideal ≥ 0; `kode` (waste, penyesuaian, opname, po_nominal, verifikasi_hari), `nilai`, ditetapkan OW | `terbit_par_gudang`, `terbit_batas_persetujuan` |
| `porsi_breakdown` | Ver | PK `(bahan_asal_id, bahan_hasil_id, versi)`; `porsi` numeric(9,6) > 0; Σ porsi = 1 per (asal, versi) diperiksa fungsi simpan | `terbit_porsi_breakdown` |

Ver = `versi`, `aktif`, `dibuat_pada`, `dibuat_oleh`, `xid8`, `nomor_baris`; nonaktif = versi baru `aktif=false`. Data induk yang juga jenis dokumen (`bahan`, `vendor`, `harga_standar`, `outlet`) membawa kolom baku 2.0 (uuid, nomor dari penghitung, versi_kontrak, tanggal_bisnis) agar bisa diterbitkan dan direkonsiliasi lewat nomor. Lot, harga, mutasi, dan butir merujuk `bahan_id → id_bahan`; versi dirujuk sebagai kolom `bahan_versi` dengan FK `(bahan_id, bahan_versi) → bahan(bahan_id, versi)` hanya pada butir web.

### 2.2 Stok, lot, periode

| Tabel | Kolom kunci; batasan | Terbit |
| --- | --- | --- |
| `lot` | `lot_id` uuid PK; **UNIQUE `(lot_id, bahan_id)`** (target FK M7); `kode_lot`; `bahan_id` → `id_bahan`; `kedaluwarsa` date null; `masuk_pada`; `asal_dokumen_uuid` → dokumen (jenis ∈ penerimaan, breakdown, saldo_awal, terima_retur, opname); `lot_asal_id` null → lot; indeks FEFO `(bahan_id, kedaluwarsa NULLS LAST, masuk_pada, lot_id)` | `terbit_lot` |
| `buku_mutasi` | `mutasi_id` bigint identity PK; `dokumen_uuid` → dokumen; `jenis_dokumen`; `baris_dokumen`; `jenis_mutasi` CHECK ∈ {`penerimaan`, `kirim_keluar`, `dalam_perjalanan`, `retur_masuk`, `breakdown_keluar`, `breakdown_masuk`, `waste`, `penyesuaian`, `opname_adj`, `saldo_awal`}; `lokasi_id`, `zona_id`; `bahan_id`, `lot_id` + FK `(lot_id, bahan_id) → lot`; `jumlah` numeric(18,3) ≠ 0; `kiriman_uuid` null → dokumen, CHECK wajib bila `lokasi_id='DP'`; `harga_standar_versi` int null; `nilai_rp` bigint null (fakta informatif saat kejadian, R2); `tanggal_bisnis`; `periode_stok` → `periode_stok`; `tanda`; `membalik_mutasi_id` UNIQUE null | `terbit_buku_mutasi` |
| `saldo_lot` | PK `(lokasi_id, lot_id)`; `bahan_id`; `jumlah` numeric(18,3) **CHECK ≥ 0 untuk semua lokasi termasuk `DP`**; hanya ditulis fungsi `terapkan_mutasi` (SECURITY DEFINER, `INSERT ... ON CONFLICT DO UPDATE`) | tidak (turunan) |
| `sisa_dp` (view) | Per `(kiriman_uuid, lot_id)`: `dikirim`, `diterapkan`, `diterima_verifikasi`, `ditulis_lepas`, `sisa` dari `buku_mutasi` lokasi `DP` | tidak |
| `periode_stok` | `periode` teks PK format `YYYY-MM` = bulan tanggal akhir; `mulai` (tgl 26 bulan sebelumnya), `akhir` (tgl 25), `tanggal_opname` (= akhir [contoh]); diisi pekerja SYS tiap bulan, tiga periode ke depan; K19 | `terbit_periode_stok` |
| `kunci_stok` | `kunci_id` PK; `lokasi_id`; `tanggal_kunci` date (dokumen dengan `tanggal_bisnis < tanggal_kunci` terkunci); `opname_uuid` → dokumen | `terbit_kunci_stok` |

### 2.3 Pengadaan

| Tabel | Kolom kunci; batasan |
| --- | --- |
| `po` (Dok) | `vendor_id`, `vendor_versi`; `lokasi_id`; `total_rp`; `rencana_datang` |
| `po_item` | `bahan_id`, `bahan_versi`; `jumlah_beli`, `satuan_id`; `jumlah_dasar`; `harga_beli_rp` (total baris) |
| `penerimaan` (Dok) | `po_uuid` → dokumen (wajib [usulan] untuk vendor `kirim_ke=gudang`); `vendor_id`, `vendor_versi`; `nomor_faktur`, `tanggal_faktur`, `jatuh_tempo` null, `termin_hari` null, CHECK salah satu; `berkas_surat_jalan` → `berkas` null; faktur ganda `(vendor_id, nomor_faktur)` = peringatan layar, bukan CHECK |
| `penerimaan_item` | `po_baris`; `bahan_id`, `bahan_versi`; `jumlah_asal`, `satuan_id`, `jumlah_dasar` > 0; `kedaluwarsa` (wajib bila `berkedaluwarsa`); `lot_id`; `zona_id`; `harga_faktur_rp` (**total baris**); `harga_standar_versi` |
| `berkas` | `berkas_id` uuid PK; `kunci_bucket`; `sha256`; append-only, terbit lewat `terbit_berkas`. Status unggah di tabel non-dokumen `unggah_tertunda(berkas_id, percobaan, coba_lagi_pada)`, baris dihapus pekerja saat tersimpan |

### 2.4 Distribusi

| Tabel | Kolom kunci; batasan |
| --- | --- |
| `permintaan` (Dok intake) | `outlet_id` → `id_outlet`; `catatan` |
| `permintaan_item` | `bahan_id` null → `id_bahan` (null + `bahan_dilaporkan` bila tak dikenal, tanda `bahan_tak_dikenal`); `bahan_versi`; `jumlah_asal`, `satuan_id`; `jumlah_dasar` null bila konversi gagal |
| `keputusan_permintaan` (Dok) | `permintaan_uuid` |
| `keputusan_permintaan_item` | `permintaan_baris`; `bahan_id`; `diminta`; `jumlah_kirim` ≥ 0; `hasil` CHECK (penuh, sebagian, tolak); `alasan` (wajib bila < diminta) |
| `kiriman` (Dok) | `keputusan_uuid`, `permintaan_uuid`; `outlet_id`, `outlet_versi`; `dikirim_pada`; `batas_terima_pada` (R14) |
| `kiriman_item` | `keputusan_baris`; `bahan_id`, `bahan_versi`; `lot_id` (FK `(lot_id, bahan_id)`); `kedaluwarsa`; `jumlah_dasar` > 0; `harga_standar_versi`; `nilai_rp` |
| `terima_kiriman` (Dok intake) | `kiriman_uuid`; `outlet_id`; `diterima_pada` |
| `terima_kiriman_item` | `bahan_id`, `bahan_versi`; `jumlah_asal`, `satuan_id`; `jumlah_diterima` null bila konversi gagal; **`jumlah_diterapkan` ≥ 0, `jumlah_kelebihan` ≥ 0**, CHECK `diterapkan + kelebihan = diterima` |
| `retur_dok` (Dok intake, jenis `retur`) | `outlet_id`; `alasan` CHECK (berlebih, mendekati_kedaluwarsa, salah_kirim); `rujukan_kiriman` uuid tanpa FK (informatif; kiriman bisa hilang setelah pemulihan GB) |
| `retur_item` | `bahan_id`; `lot_dilaporkan` uuid null; `kedaluwarsa_usulan` null; `jumlah_dasar` |
| `terima_retur` (Dok) | `retur_uuid` |
| `terima_retur_item` | `retur_baris`; `bahan_id`; `lot_id` (sama atau baru); `kedaluwarsa` (diisi SG dari label bila `berkedaluwarsa`); `jumlah_dikirim`; `jumlah_fisik` ≥ 0; `zona_id` |
| `verifikasi_selisih` (Dok) | `kiriman_uuid` |
| `verifikasi_selisih_item` | `bahan_id`, `lot_id`; `selisih` > 0; `hasil` CHECK (diterima, tulis_lepas, lebih_dicatat); `alasan` NOT NULL |
| `keluar_manual` (Dok) / `_item` | `outlet_id`; `keterangan` / `bahan_id`, `lot_id`, `jumlah_dasar`, `harga_standar_versi`, `nilai_rp` |
| `usulan_data` (Dok intake) | `outlet_id`; `tipe` CHECK (bahan, vendor); `isi` jsonb; `alasan` |

### 2.5 Pengolahan dan kontrol

| Tabel | Kolom kunci; batasan |
| --- | --- |
| `breakdown` (Dok) | `bahan_asal_id`; `jumlah_asal`; `dimensi`; `susut` = asal − Σ hasil; `porsi_versi` null; UNIQUE `(uuid, dimensi)` |
| `breakdown_asal` | `lot_id`, `bahan_id`, `jumlah` |
| `breakdown_hasil` | `bahan_hasil_id`; `dimensi` + FK `(dokumen_uuid, dimensi) → breakdown(uuid, dimensi)` (**dimensi hasil = dimensi asal**); `jumlah_aktual` > 0; `lot_id` baru; `kedaluwarsa` (R7); `nilai_rp` (R6) |
| `opname` (Dok, dibuat saat Disetujui) | `lokasi_id`; `tanggal_opname`; `draf_id` |
| `opname_item` | `lot_id`, `bahan_id`; `sistem_saat_hitung`; `saldo_saat_setuju`; `fisik` ≥ 0; `jumlah_asal`, `satuan_hitung`; `adj` = fisik − saldo_saat_setuju |
| `waste` (Dok) / `_item` | `alasan`; `berkas_foto` → `berkas` NOT NULL / `lot_id`, `bahan_id`, `jumlah_dasar` > 0 |
| `penyesuaian` (Dok) / `_item` | `alasan` NOT NULL; `rujukan_uuid` null / `lokasi_id`, `lot_id`, `bahan_id`, `jumlah` bertanda, `kiriman_uuid` null |
| `saldo_awal` (Dok, dibuat saat Disetujui) / `_item` | `lokasi_id` / `bahan_id`, `kode_lot`, `kedaluwarsa`, `jumlah_dasar`, `zona_id`, `lot_id` |
| `riwayat_status` | `id` PK; `dokumen_uuid` → dokumen; `status`; `pada`; `oleh` null; `alasan` |
| `draf` | Non-dokumen: PO draf, siapkan kiriman, sesi opname (Dibuka/Dihitung/Ditolak), `saldo_awal` Diajukan, breakdown diproses; `draf_id`, `jenis`, `isi`, `pemilik`, `status`, `diubah_pada` |

### 2.6 Jalur dokumen dan operasi

| Tabel | Kolom kunci; batasan | Terbit |
| --- | --- | --- |
| `kotak_keluar` | `id` PK; `dokumen_uuid` UNIQUE → dokumen; `penerima`; `jenis`, `nomor`; `payload`; `status` CHECK (antre, terkirim, ditahan); `percobaan`; `coba_lagi_pada`; `galat_terakhir`. `gb_app`: INSERT, SELECT, **GRANT UPDATE (status, percobaan, coba_lagi_pada, galat_terakhir)** saja + trigger BEFORE UPDATE menolak perubahan `payload`/`dokumen_uuid`/`jenis`/`nomor` | tidak |
| `kotak_masuk` | `id` PK; `pengirim`, `epoch_pengirim`, `jenis`, `nomor`; `dokumen_uuid`; **UNIQUE `(pengirim, dokumen_uuid)`**; `hash_isi`; `versi_kontrak`; `payload`; `diterima_pada`; `status` CHECK (diproses, menunggu_asal); `tanda` | tidak |
| `penghitung_nomor` | `jenis` PK; `terakhir` bigint ≥ 0; `UPDATE ... SET terakhir = terakhir+1 RETURNING` di dalam tx dokumen (tanpa bolong; bukan sekuens) | tidak |
| `nomor_diterima` (view) | Per `(pengirim, jenis)`: `nomor_tertinggi`, `nomor_berurutan` = tertinggi tanpa bolong mulai `nomor_awal_epoch` epoch berjalan | tidak |
| `epoch_pemulihan` | `epoch` PK; `dinaikkan_pada`; `alasan` | `terbit_epoch` |
| `epoch_mitra` | `mitra` PK; `epoch`; `nomor_awal_epoch` jsonb per jenis; `diamati_pada` | tidak |
| `detak` | `id`, `pada`; partisi per hari; retensi = DROP partisi oleh tugas migrasi/pemilik skema [ADR], **bukan** UPDATE/DELETE aplikasi | `terbit_detak` |
| `ringkasan_harian` | PK `(tanggal_bisnis, versi)`; `isi` (R16) | `terbit_ringkasan_harian` |
| `tanda_batas` | **Berkas** `tanda-batas/gb/terbaru.json` di bucket GB tiap 5 menit [contoh]: nomor terakhir per jenis, epoch, jumlah baris `buku_mutasi` | - |
| `token_mitra` | `id`; `mitra`; `arah` (masuk, keluar); `hash_token`; `berlaku_sejak`; `dicabut_pada`; maks dua aktif per (mitra, arah) | tidak |
| `pekerjaan`, `unggah_tertunda` | Antrean latar (Langkah 0) | tidak |
| `pengguna_gb` | `pengguna_id` PK; `nama`; `hash_sandi`; `aktif`; `lokasi_id` null; perubahan dicatat `audit_log` | tidak |
| `peran` / `pengguna_peran` | `peran` PK / `id` PK; `pengguna_id`; `peran`; `aksi` CHECK (beri, cabut); `oleh`; `pada`; `alasan`. Peran aktif = baris terakhir per (pengguna, peran) ber-`aksi=beri` | tidak |
| `audit_log` | `id` PK; `pada`; `pengguna_id`; `aksi`; `objek`; `hasil` (diizinkan, ditolak, galat); `kode`; `detail` | tidak |
| `riwayat_status` | 2.5 | `terbit_status` (tanpa `oleh`) |

### 2.7 View kontrak terbitan

Semua view di skema `gb`, prefiks `terbit_`, **bukan `security_invoker`**, pemilik = peran migrasi GB, **daftar kolom eksplisit** (tanpa `SELECT *`), `GRANT SELECT` hanya ke `pembaca_terbitan`; kolom hanya bertambah (V2 4.3). Kolom wajib: `xid8`, `nomor_baris` (dari tabel sumber utama; view gabungan memakai kolom tabel per jenis/butir); view dokumen juga `uuid`, `jenis`, `nomor`, `pengirim`, `epoch_pengirim`, `tanggal_bisnis`, `dibuat_pada`, `membalik_uuid`, `tanda`, `versi_kontrak`, `override_alasan`. Tanpa `hash_sandi`, nama pengguna, `payload`, token (G-S21).

Daftar: data induk dan identitas (2.1: `terbit_bahan`, `terbit_satuan_konversi`, `terbit_vendor`, `terbit_harga_standar`, `terbit_outlet`, `terbit_id_bahan`, `terbit_id_vendor`, `terbit_id_outlet`, `terbit_satuan`, `terbit_lokasi_gudang`, `terbit_zona`, `terbit_par_gudang`, `terbit_batas_persetujuan`, `terbit_porsi_breakdown`); dokumen dan butir per pemetaan 2.0 (`po`, `penerimaan`, `permintaan`, `keputusan_permintaan`, `kiriman`, `terima_kiriman`, `retur`, `terima_retur`, `verifikasi_selisih`, `keluar_manual`, `usulan_data`, `breakdown` + `_asal`/`_hasil`, `opname`, `waste`, `penyesuaian`, `saldo_awal`); stok (`terbit_buku_mutasi`, `terbit_lot`, `terbit_periode_stok`, `terbit_kunci_stok`, `terbit_berkas`); operasi (`terbit_epoch`, `terbit_detak`, `terbit_ringkasan_harian`, `terbit_status`). Versi: `terbit_versi` (satu baris `versi_skema_terbitan`); ganti/hapus kolom = view baru `_v2`.

## 3. Mesin status per dokumen

**Aturan bersama.**
- (a) Status di `riwayat_status` atau diturunkan dari dokumen lanjutan; keadaan sebelum dokumen ada (draf, sesi opname, `saldo_awal` Diajukan) di `draf`. Dokumen tidak di-UPDATE.
- (b) Satu dokumen = satu tx: `dokumen` + tabel jenis + butir + `buku_mutasi` + `saldo_lot` + `riwayat_status` + `kotak_keluar` + `audit_log` "diizinkan". Penolakan dan galat ditulis ke `audit_log` dalam **tx terpisah setelah rollback**.
- (c) Idempotensi web: uuid dibangkitkan saat layar dibuka; simpan ulang uuid sama + hash isi sama = respons pertama; hash beda → `409 KONFLIK_ISI`.
- (d) **Pembalik** = dokumen sejenis dengan `membalik_uuid`, mutasi sejenis bertanda berlawanan dengan `membalik_mutasi_id`, `tanggal_bisnis` = hari ini; **tidak pernah ditolak karena kunci stok**. Bila pembalik akan membuat saldo < 0 (mis. `penerimaan` yang lotnya terpakai, `penyesuaian` + yang ditolak, koreksi atas `opname_adj`): tx batal `STOK_KURANG`, butir masuk antrean KG, diselesaikan dengan `penyesuaian` beralasan lalu pembalik diulang.
- (e) **Kunci induk.** Setiap aksi yang memeriksa dokumen lanjutan wajib `SELECT ... FOR UPDATE` baris dokumen induk (`po`, `permintaan`, `keputusan_permintaan`, `kiriman`, `retur_dok`) **lebih dulu**, lalu memeriksa tidak ada dokumen non-pembalik yang belum dibalik ("aktif"). **Tidak ada indeks/keunikan "satu aktif per ..."**. Uji: simpan → balik → simpan baru lulus.
- (f) Semua dokumen tidak boleh diubah; koreksi = pembalik + dokumen baru.
- (g) **Persetujuan**: penyetuju ≠ pembuat; level yang diperlukan = max(level matriks 5.d, level R9/R10). Dokumen buatan OW yang membutuhkan level OW disetujui otomatis oleh SYS dengan tanda `setuju_otomatis` dan audit.
- (h) **Tanggal bisnis web = hari ini (WIB)**; hanya `penerimaan` dan `waste` boleh mundur (≤ hari ini). Kunci di 4.5.

### 3.1 `po`
| Dari → ke | Pelaku | Syarat | Efek |
| --- | --- | --- | --- |
| (draf) → Diajukan | AP, KG, OW | Vendor aktif `kirim_ke=gudang`; bahan aktif; jumlah > 0; konversi ada | Dokumen `po`; tanpa mutasi |
| Diajukan → Disetujui | OW ≠ pembuat bila R10; di bawah batas SYS; PO OW di atas batas: SYS `setuju_otomatis` | - | `riwayat_status` |
| Diajukan → Ditolak | OW ≠ pembuat | Alasan | Status akhir |
| Disetujui → Dikirim ke supplier | AP, KG, OW | Pesan/PDF [format menyusul] | - |
| → Diterima sebagian / Selesai | SYS turunan | Σ penerimaan aktif per butir < / ≥ PO | - |
| Diterima sebagian → Selesai (tutup) | AP, KG, OW | Alasan | - |
| Diajukan/Disetujui/Dikirim → Batal | AP, OW | `FOR UPDATE po`; tidak ada penerimaan aktif | - |

Balapan batal vs penerimaan: keduanya mengunci `po` dulu; yang kedua melihat status/penerimaan baru dan gagal `409 STATUS_TIDAK_SAH`.

### 3.2 `penerimaan`
| Dari → ke | Pelaku | Syarat | Efek |
| --- | --- | --- | --- |
| → Disimpan | SG, KG | `FOR UPDATE po`; PO Disetujui/Dikirim/Diterima sebagian; vendor, bahan aktif; kedaluwarsa bila `berkedaluwarsa`; faktur, tanggal, jatuh tempo/termin; tanggal ≤ hari ini dan tidak terkunci (4.5); foto (tidak ada → `tanpa_foto`) | Per butir lot baru; `penerimaan` + di `GB-01`/zona; `harga_standar_versi` = R3 pada `dibuat_pada`; `nilai_rp` = R1 |
| Disimpan → Dibalik | KG ≠ pembuat, OW | Saldo tiap lot cukup, bila tidak 3(d) | `penerimaan` − per lot |
| Koreksi faktur | KG ≠ pembuat, OW | Satu tx: penerimaan baru **memakai ulang `lot_id`** (mutasi + lebih dulu), lalu pembalik asal; saldo bersih ≥ 0 | `penerimaan` +baru, −asal |

### 3.3 `permintaan` → `keputusan_permintaan`
| Dari → ke | Pelaku | Syarat | Efek |
| --- | --- | --- | --- |
| - → Diajukan | SYS intake | Selalu; tanda `ditandai_nonaktif`, `outlet_tak_dikenal`, `bahan_tak_dikenal`, `konversi_gagal` | Tanpa |
| Diajukan → Diputuskan | KG, OW | `FOR UPDATE permintaan`; tidak ada keputusan aktif; per butir `jumlah_kirim` ≤ saldo tersedia (4.3) saat simpan; alasan bila < diminta | Keputusan + `kotak_keluar`; tanpa mutasi, tanpa reservasi (K9) |
| Diputuskan → Dalam kiriman / Selesai | SYS turunan | Σ kiriman aktif per (permintaan, bahan), lintas rantai keputusan, < / = `jumlah_kirim` keputusan aktif | - |
| Diputuskan → Dikoreksi | KG, OW | `FOR UPDATE permintaan`; `jumlah_kirim` baru ≥ Σ kiriman aktif per butir; alasan | Satu tx: pembalik keputusan + keputusan pengganti, keduanya terbit; kiriman berikut merujuk pengganti |
| Diajukan/Diputuskan → Dibatalkan pengirim | SYS | Pembalik `permintaan` dari POS; belum ada kiriman aktif | Keputusan aktif dibalik otomatis SYS (terbit); draf kiriman ditutup |
| (pembalik `permintaan`, kiriman ada) | SYS | - | Disimpan; antrean KG; tanpa efek otomatis |

**Sisa**: GB tidak membuat `permintaan`. Bila lot habis antara keputusan dan kirim, KG mengoreksi keputusan (pengganti `jumlah_kirim` = Σ dikirim, alasan "stok habis"); outlet mengajukan `permintaan` baru (V2 5.6).

### 3.4 `kiriman`
| Dari → ke | Pelaku | Syarat | Efek |
| --- | --- | --- | --- |
| (draf) → Dikirim | SG, KG | `FOR UPDATE keputusan_permintaan` (aktif); `pilih_lot` mode kirim; lot tidak kedaluwarsa; Σ ≤ sisa `jumlah_kirim`; kunci `saldo_lot` urut `lot_id`; kurang → kirim sebisanya | Per lot `kirim_keluar` − di `GB-01`, `dalam_perjalanan` + di `DP` (`kiriman_uuid`); harga R3 pada `dikirim_pada`; `kotak_keluar` |
| Dikirim → Terlambat | SYS pekerja | `now()` > `batas_terima_pada`, belum ada terima | `riwayat_status` |
| Dikirim/Terlambat/Ada selisih → Diterima | SYS | Σ `jumlah_diterima` semua terima aktif = Σ dikirim, **untuk setiap bahan** | Dari 3.5 |
| Dikirim/Terlambat → Ada selisih | SYS | Ada bahan kurang atau lebih | Antrean verifikasi |
| Terlambat/Ada selisih → Terverifikasi | KG, OW | `verifikasi_selisih` (3.7) | Sisa DP = 0 (M8) |
| Dikirim/Terlambat → Dibalik | KG, OW | `FOR UPDATE kiriman`; tidak ada terima aktif | `kirim_keluar` +, `dalam_perjalanan` − (lot sama); **wajib terbit ke POS** |

### 3.5 `terima_kiriman` (intake, aditif)
| Keadaan | Syarat | Efek |
| --- | --- | --- |
| Diproses | `kiriman` ada dan aktif | `FOR UPDATE kiriman`; per bahan `jumlah_diterapkan` = min(diterima, sisa DP bahan itu); dibagi ke lot oleh R5b; `dalam_perjalanan` −diterapkan di `DP`; `jumlah_kelebihan` tanpa mutasi, tanda `kelebihan`, antrean KG; status kiriman diturunkan ulang |
| Asal belum ada | Kiriman tidak dikenal (mis. GB dipulihkan) | Hanya `kotak_masuk.status = menunggu_asal`; dokumen dibuat dan diterapkan di tx yang menyimpan kiriman (termasuk "ketik ulang", 6); > 1 jam [contoh] → antrean KG |
| Kiriman sudah dibalik | - | Disimpan, diterapkan 0, tanda `kiriman_dibalik`, antrean KG |
| Konversi gagal | `satuan_id`/`bahan_versi` tak bisa dikonversi | Disimpan, `jumlah_diterima` null, tanda `konversi_gagal`, antrean KG |
| Pembalik dari POS | Asal ada | `dalam_perjalanan` + sebesar mutasi terapan asal per lot (kelebihan tidak punya mutasi); tiba lebih dulu → `menunggu_asal` (M4, G-S18); kiriman bisa kembali Ada selisih |

### 3.6 `retur` → `terima_retur`
| Dari → ke | Pelaku | Syarat | Efek |
| --- | --- | --- | --- |
| - → Menunggu hitung | SYS intake | Selalu | Tanpa (`retur_keluar` milik POS) |
| → Diterima / Tidak lengkap | SG, KG | `FOR UPDATE retur_dok`; tidak ada `terima_retur` aktif; fisik ≥ 0; lot dikenal (ada, bahan sama) → lot sama; tak dikenal → lot baru, `kedaluwarsa` **wajib diisi SG dari label** bila berkedaluwarsa (nilai POS hanya usulan) | `retur_masuk` + fisik di `GB-01`; `kotak_keluar`; selisih di butir tanpa mutasi |
| → Dibalik (kembali Menunggu hitung) | KG ≠ pembuat, OW | Saldo lot cukup, bila tidak 3(d) | `retur_masuk` −; terbit ke POS |

### 3.7 `verifikasi_selisih`
| Dari → ke | Pelaku | Syarat | Efek |
| --- | --- | --- | --- |
| Terlambat / Ada selisih → Terverifikasi | KG, OW | `FOR UPDATE kiriman`; tidak ada verifikasi aktif; satu butir per lot bersisa DP dan per bahan berkelebihan; alasan | `diterima`: `dalam_perjalanan` −sisa; `tulis_lepas`: `penyesuaian` −sisa di `DP`; `lebih_dicatat`: tanpa mutasi. Sesudahnya sisa DP kiriman = 0 |
| Umur > `verifikasi_hari` | SYS | - | Peringatan saja [usulan] |
| Terverifikasi → Dibalik | KG/OW ≠ pembuat | - | Mutasi dibalik (DP +); kiriman kembali ke status turunan |

Barang yang dibawa balik ke gudang = `retur` dari POS (V2 5.8). `terima_kiriman` yang tiba setelah Terverifikasi: sisa DP 0 → seluruhnya kelebihan (3.5).

### 3.8 `breakdown`
| Dari → ke | Pelaku | Syarat | Efek |
| --- | --- | --- | --- |
| (draf) → Selesai | SG, KG | Asal aktif `golongan=baku`; hasil `hasil_breakdown` aktif, dimensi sama; Σ hasil ≤ asal; asal ≤ saldo tersedia | `breakdown_keluar` − asal (`pilih_lot` mode kirim); `breakdown_masuk` + lot baru per hasil; nilai R6 dengan `porsi_breakdown`; kedaluwarsa R7 |
| Selesai → Dibalik | KG ≠ pembuat, OW | Saldo lot hasil cukup | Kedua mutasi dibalik |

### 3.9 `opname`
| Dari → ke | Pelaku | Syarat | Efek |
| --- | --- | --- | --- |
| - → Dibuka (draf) | KG; OW bila KG absen, dengan alasan | Hari ini = `periode_stok.tanggal_opname`, atau opname ulang dengan alasan | Tanpa |
| Dibuka → Dihitung (draf) | SG, KG | Semua lot bersaldo di lokasi terisi; `sistem_saat_hitung` direkam; lot tak dikenal → butir baru | Tanpa |
| Dihitung → Disetujui | KG ≠ pembuat; OW bila R9 | `FOR UPDATE saldo_lot` urut `lot_id`; lot yang saldonya berubah sejak hitung → tanda `selisih_berubah`, layar meminta hitung ulang lot itu atau alasan | Dokumen `opname` dibuat; `opname_adj` = fisik − **saldo saat persetujuan**; `kunci_stok` baru `tanggal_kunci` = `tanggal_opname` |
| Dihitung → Ditolak | KG, OW ≠ pembuat | Alasan | Draf ditutup; audit |

`DP` tidak dihitung. Opname tidak dibalik; koreksi = `penyesuaian` dengan `rujukan_uuid` (3(d) bila minus).

### 3.10 `waste` dan `penyesuaian`
| Dok | Transisi | Pelaku | Syarat | Efek |
| --- | --- | --- | --- | --- |
| `waste` | → Dicatat | SG, KG | Foto (berkas ada, boleh tertunda); alasan; `pilih_lot` mode waste; ≤ saldo lot | `waste` − saat dicatat |
| `waste` | Dicatat → Menunggu persetujuan | SYS | Level R9 di atas pembuat | Hanya alur kerja |
| `waste` | Menunggu → Disetujui / Ditolak | Level R9, ≠ pembuat | Alasan bila tolak | Ditolak → pembalik `waste` + otomatis SYS dalam tx yang sama |
| `waste` | Dicatat → Dibalik | KG ≠ pembuat, OW | - | `waste` + |
| `penyesuaian` | → Dicatat | KG, OW | Alasan; hanya `GB-01` (`DP` lewat 3.7); hasil saldo ≥ 0 | `penyesuaian` ± |
| `penyesuaian` | Menunggu (R9) → Disetujui / Ditolak | OW ≠ pembuat | Ditolak: pembalik otomatis; bila minus → status Ditolak tetap, pembalik tertunda di antrean KG (3(d)) | - |
| `penyesuaian` | Dicatat → Dibalik | KG ≠ pembuat, OW | 3(d) | `penyesuaian` ∓ |

### 3.11 `keluar_manual` dan `saldo_awal`
| Dok | Transisi | Pelaku | Syarat | Efek |
| --- | --- | --- | --- | --- |
| `keluar_manual` | → Disimpan | SG, KG | Bendera aktif (sebelum 6a); outlet dikenal dan aktif (17a); `pilih_lot` mode kirim; ≤ saldo | `kirim_keluar` −; tanpa `DP`, tidak terbit ke POS |
| `keluar_manual` | → Dibalik | KG ≠ pembuat, OW | - | `kirim_keluar` + |
| `saldo_awal` | → Diajukan (draf) → Disetujui | KG buat, OW ≠ menyetujui [usulan] | Belum ada mutasi lain untuk (lokasi, bahan); kedaluwarsa bila berkedaluwarsa | Saat Disetujui dokumen dibuat: lot baru, `saldo_awal` + |
| `saldo_awal` | → Dibalik | OW ≠ pembuat | 3(d) | `saldo_awal` − |

### 3.12 Data induk dan `usulan_data`
| Objek | Status | Pelaku | Efek |
| --- | --- | --- | --- |
| `bahan`, `vendor` | Berlaku → Digantikan (versi baru) / Nonaktif (versi baru `aktif=false`) | AP, OW | Dokumen + `kotak_keluar` ke POS |
| `harga_standar` | Terjadwal (`berlaku_sejak` > sekarang) → Berlaku → Digantikan | AP, OW; turunan R3 | Dokumen + `kotak_keluar` |
| `outlet` | Diterima / Ganda (`versi_ganda`, antrean AP) | SYS intake | `id_outlet` dikenal |
| `usulan_data` | Baru → Disetujui / Ditolak | AP, OW; alasan tolak | Disetujui membuka form data induk; versi baru membawa `usulan_uuid` |

## 4. Buku mutasi dan lot

### 4.1 Invarian (diuji CI; pekerja harian membandingkan)
| No | Invarian | Penegakan |
| --- | --- | --- |
| M1 | `saldo_lot(lokasi, lot)` = Σ `buku_mutasi.jumlah` | `terapkan_mutasi` dalam tx yang sama; pekerja rekonsiliasi harian, beda = alarm |
| M2 | Saldo setiap lokasi, termasuk `DP`, tidak pernah < 0, semua jalur | Validasi layar + CHECK `saldo_lot.jumlah ≥ 0` tanpa pengecualian; galat `STOK_KURANG` |
| M3 | Tidak ada mutasi tanpa dokumen; mutasi ditulis hanya di tx yang membuat dokumennya | FK; hanya fungsi simpan yang memanggil `terapkan_mutasi` |
| M4 | Pembalik yang tiba lebih dulu menunggu di `kotak_masuk`; diterapkan dalam tx asal | G-S18 |
| M5 | Jenis mutasi per jenis dokumen tetap: `penerimaan`→`penerimaan`; `kiriman`→`kirim_keluar`+`dalam_perjalanan`; `terima_kiriman`→`dalam_perjalanan`(−); `terima_retur`→`retur_masuk`; `breakdown`→`breakdown_keluar`+`breakdown_masuk`; `waste`→`waste`; `penyesuaian`→`penyesuaian`; `opname`→`opname_adj`; `saldo_awal`→`saldo_awal`; `verifikasi_selisih`→`dalam_perjalanan` (diterima) atau `penyesuaian` (tulis_lepas) [ADR]; `keluar_manual`→`kirim_keluar` | CHECK + uji tabel (tugas 3) |
| M6 | Per `kiriman`: Σ `kirim_keluar` + `dalam_perjalanan` = 0; per `breakdown`: −asal + Σ hasil + susut = 0 | Uji properti |
| M7 | Satu lot satu bahan | FK `(lot_id, bahan_id) → lot` UNIQUE |
| M8 | Kiriman Diterima/Terverifikasi → sisa DP = 0; Σ `jumlah_diterapkan` per (kiriman, bahan) ≤ dikirim | Uji properti + pemeriksaan pekerja harian |

### 4.2 FEFO (kontrak perilaku `pilih_lot`, R5)
**Mode kirim** (`kiriman`, `keluar_manual`, asal `breakdown`): (1) kedaluwarsa terdekat dulu; (2) lot tanpa kedaluwarsa sesudahnya, urut `masuk_pada` [usulan]; (3) lot dengan `kedaluwarsa ≤ tanggal_bisnis` **tidak pernah** dipilih; (4) deterministik, pemecah seri `(kedaluwarsa, masuk_pada, lot_id)`; (5) satu butir boleh banyak lot; (6) ganti lot di draf hanya dengan alasan KG, tanda `fefo_diganti`. **Mode waste**: lot kedaluwarsa didahulukan (paling lama lewat dulu), lalu urutan mode kirim. Lot kedaluwarsa hanya keluar lewat `waste`.

### 4.3 Saldo tersedia dan konversi
- **Saldo tersedia** (keputusan, kirim, breakdown) = Σ `saldo_lot` di `GB-01` untuk lot tanpa kedaluwarsa atau `kedaluwarsa > hari ini`; tidak dikurangi keputusan lain (tanpa reservasi). Mengecualikan lot kedaluwarsa = penyimpangan yang dicatat (11.1).
- **Kuantitas**: disimpan `numeric(18,3)` satuan dasar, tanpa pembulatan lanjutan; R11 hanya membulatkan masukan layar (kemasan → dasar); satuan dan jumlah asal disimpan di butir untuk tampilan. Konversi R12 memakai `satuan_konversi` versi bahan yang dirujuk dokumen.

### 4.4 Lokasi `DP`
`DP` (`virtual=true`) masuk lewat `dalam_perjalanan` + saat kirim; keluar lewat `dalam_perjalanan` − (terima, verifikasi "diterima"), `penyesuaian` − (tulis lepas), dan pembalik kiriman. Tiap baris `DP` membawa `kiriman_uuid`; sisa per kiriman = view `sisa_dp`. `DP` tidak pernah negatif (kelebihan terima tidak dimutasi), tidak masuk saldo tersedia, tidak dihitung opname.

### 4.5 Kunci stok dan override
- `tanggal_kunci` per lokasi = tanggal opname terakhir yang Disetujui; dokumen dengan **`tanggal_bisnis < tanggal_kunci`** terkunci (hari opname sendiri tidak terkunci).
- **Intake** terkunci: diterima, tanda `telat`, `periode_stok` mutasi = periode berjalan.
- **Web** terkunci (hanya mungkin untuk `penerimaan`, `waste`): `422 TANGGAL_TERKUNCI`, kecuali **override**: KG atas dokumen buatan SG; OW atas dokumen buatan KG; alasan wajib. Dokumen tetap berjenis sendiri, tanda `override_kunci`, `override_oleh`, `override_alasan`, `dibuat_oleh` tetap pembuat; mutasi ke periode berjalan; audit.
- Pembalik bertanggal hari ini dan tidak pernah ditolak karena kunci.

### 4.6 Tanggal bisnis dan periode
Web: hari ini WIB (3(h)); intake: dari dokumen pengirim; tanpa cut-off. `buku_mutasi.periode_stok` = periode yang memuat `tanggal_bisnis`, kecuali `telat`/`override_kunci` → periode berjalan. `ringkasan_harian` tanggal D dibuat setelah D+1 00:00 WIB + 2 jam [usulan]; dokumen telat untuk D → versi baru.

### 4.7 Nilai (informatif)
Buku mutasi menyimpan fakta saat kejadian: `harga_standar_versi` dan `nilai_rp` (R2). **Tidak ada invarian "nilai persediaan = Σ `nilai_rp`".** Laporan nilai GB = saldo × harga efektif hari ini (R4), berlabel "informatif". R6 membagi nilai asal pada basis kejadian breakdown saja; basis tidak dicampur.

### 4.8 Transaksi, kunci, dan balapan
READ COMMITTED. Urutan kunci dalam satu tx: (1) dokumen induk `FOR UPDATE` (urut uuid bila lebih dari satu); (2) `saldo_lot` urut `(lokasi_id, lot_id)`; (3) `penghitung_nomor` terakhir (memperpendek tahanan). `saldo_lot` ditulis `INSERT ... ON CONFLICT DO UPDATE`. Deadlock (40P01) → ulang sekali, lalu `503 COBA_LAGI`. **Uji balapan wajib** (dua tx paralel, penghalang di titik kunci): dua keputusan untuk satu permintaan (satu lulus, satu `409 STATUS_TIDAK_SAH`); kirim vs koreksi keputusan; batal PO vs penerimaan; dua kiriman berebut lot (`STOK_KURANG`); dua pembalik dokumen sama (`409 SUDAH_DIBALIK`); verifikasi vs `terima_kiriman` telat (M8 tetap).

## 5. Kontrak API

### 5.a Intake dari POS
| Butir | Ketentuan |
| --- | --- |
| Path | `POST /intake/v1/dokumen`; `GET /intake/v1/nomor-terakhir` (pengirim dari token) |
| Jenis | `permintaan`, `terima_kiriman`, `retur`, `usulan_data`, `outlet` |
| Autentikasi | `Authorization: Bearer` token arah POS→GB (`token_mitra`, dua aktif saat rotasi). **Pengirim diturunkan dari token**; `X-Pengirim` berbeda → `403 PENGIRIM`; header ≠ badan (pengirim, jenis, nomor, uuid, versi, epoch) → `400 BENTUK_RUSAK` |
| Header | `Idempotency-Key` (uuid), `X-Pengirim`, `X-Jenis-Dokumen`, `X-Nomor-Dokumen`, `X-Versi-Kontrak`, `X-Waktu-Kirim` (RFC 3339 UTC), `X-Epoch-Pengirim`, `X-Nomor-Awal-Epoch` [ADR] |
| Badan | `uuid`, `jenis`, `nomor`, `pengirim`, `epoch_pengirim`, `versi_kontrak`, `dibuat_pada`, `tanggal_bisnis`, `membalik_uuid`, `isi` |
| `isi` | `permintaan`: `outlet_id`, `item[]{bahan_id, bahan_versi, jumlah, satuan_id}`; `terima_kiriman`: `kiriman_uuid`, `outlet_id`, `diterima_pada`, `item[]{bahan_id, bahan_versi, jumlah_diterima, satuan_id}`; `retur`: `outlet_id`, `alasan`, `kiriman_uuid`, `item[]{bahan_id, lot_id, kedaluwarsa, jumlah, satuan_id}`; `usulan_data`: `outlet_id`, `tipe`, `usulan`, `alasan`; `outlet`: `outlet_id`, `versi`, `nama`, `badan_usaha`, `alamat_kirim`, `aktif` |
| Versi kontrak | Minor lebih baru: disimpan utuh, tanda `versi_baru`, field yang dikenal diproses; hanya mayor tak kompatibel → `422 VERSI_MAYOR` |
| `hash_isi` | sha256 atas kanonikalisasi JSON RFC 8785 (JCS) dari objek yang hanya memuat field bisnis yang dikenal untuk `(jenis, versi_kontrak)` dokumen itu (daftar per jenis di `kontrak-dokumen` [ADR]) |
| Idempotensi | Kunci **hanya `(pengirim, uuid)`**: hash sama → `200 duplikat`; beda → `409 KONFLIK_ISI`, audit, alarm |
| Nomor | Unik per `(pengirim, epoch_pengirim, jenis)`; nomor sama uuid lain → disimpan, tanda `nomor_ganda`, antrean, `200` (bukan 500). `outlet` dengan `(outlet_id, versi)` sama uuid lain → `versi_ganda` |
| Rujukan | Asal/`kiriman_uuid` belum ada → `menunggu_asal` (3.5); `membalik_uuid` ke jenis/pengirim lain → disimpan, tanda `rujukan_asing`, tidak diterapkan; konversi gagal → `konversi_gagal` + antrean |
| Transaksi | `kotak_masuk` + dokumen dalam satu tx; efek (mutasi, status) di dalam `SAVEPOINT`; galat efek → `ROLLBACK TO SAVEPOINT`, dokumen tetap disimpan dengan tanda `efek_gagal` + antrean KG; tx tidak gagal karena aturan bisnis |
| Sukses | `200 {status: "diterima"\|"duplikat", uuid, tanda[], nomor_terakhir{jenis}, nomor_berurutan{jenis}, epoch_penerima}` |
| Tidak pernah ditolak karena | Tanggal lampau, kunci, bahan/outlet nonaktif atau tak dikenal, asal belum ada, field tambahan, nomor ganda |
| Kode intake | `400 BENTUK_RUSAK`, `401 TOKEN`, `403 PENGIRIM`, `409 KONFLIK_ISI`, `413 TERLALU_BESAR`, `422 JENIS_TIDAK_DIKENAL`, `422 VERSI_MAYOR`, `503 PEMULIHAN`, `500` (ulang) |

### 5.b Pengantar keluar ke POS
| Butir | Ketentuan |
| --- | --- |
| Jenis | `bahan`, `vendor`, `harga_standar`, `keputusan_permintaan`, `kiriman`, `terima_retur`, termasuk pembaliknya |
| Bentuk | Sama dengan 5.a; token arah GB→POS; nomor dari `penghitung_nomor`; `X-Nomor-Awal-Epoch` setelah pemulihan |
| Urutan | Per penerima urut `kotak_keluar.id`; satu baris ditahan tidak menghalangi yang lain |
| Ulang | Tanpa batas; jeda 1 s, 2 s, ... maks 5 menit [contoh] ±20%; tidak menahan tx saat HTTP |
| Rekonsiliasi | Tiap respons dan tiap 5 menit [contoh] `GET nomor-terakhir` POS: **semua baris dengan nomor > `nomor_berurutan[jenis]`** penerima dikembalikan ke `antre`; epoch penerima berubah → sama; kunci idempotensi tetap |
| Penolakan | `400/409/422` → `ditahan`, alarm, Kesehatan, AP/OW coba lagi; `401/403` → alarm konfigurasi, ulang; `5xx`/timeout → ulang |
| Umur | `antre` tertua tampil; > 15 menit peringatan (V2 5.1) |

### 5.c Kontrak terbitan
Daftar di 2.7. Hanya tambah kolom/view; `terbit_versi` naik; hak dibuat migrasi GB; detak tiap 10 detik; epoch dari `terbit_epoch` dan berkas `epoch/` bucket GB.

### 5.d API web GB
Prefiks `/api/v1`; sesi cookie per host; satu pemeriksa izin; audit 3(b). Idempotensi 3(c). **Saring kolom nilai**: untuk SG semua respons, tampilan, unduhan, dan kartu stok membuang `harga_*`, `nilai_rp`, `total_rp` (serializer per peran; diuji per titik).

| Kode web | HTTP | Arti |
| --- | --- | --- |
| `BENTUK_RUSAK` / `ALASAN_WAJIB` | 400 | Masukan tidak valid / alasan kosong |
| `SESI` / `IZIN` / `PEMBUAT_SAMA` | 401 / 403 / 403 | Belum masuk / di luar matriks / penyetuju = pembuat |
| `TIDAK_ADA` | 404 | Objek tidak ada |
| `KONFLIK_ISI` / `STATUS_TIDAK_SAH` / `SUDAH_DIBALIK` | 409 | uuid sama isi beda / transisi atau dokumen lanjutan aktif / pembalik sudah ada |
| `STOK_KURANG` | 422 | Saldo kurang; badan memuat jumlah tersedia per lot |
| `TANGGAL_TERKUNCI` / `TANGGAL_TIDAK_SAH` | 422 | Tanggal < kunci / tanggal bukan hari ini atau di masa depan |
| `LOT_KEDALUWARSA` / `INDUK_NONAKTIF` / `KONVERSI_TIDAK_ADA` / `HARGA_TIDAK_ADA` / `MELEBIHI_SISA` | 422 | Lot lewat / bahan, vendor, outlet nonaktif / konversi / R3 / di atas sisa keputusan atau PO |
| `FOTO_TERTUNDA` | 201 | Tersimpan; foto antre unggah (peringatan) |
| `TERLALU_SERING` | 429 | Terlalu banyak kegagalan login/ganti sandi per IP + pengguna (jendela geser [contoh] 5 per 15 menit); `Retry-After` |
| `COBA_LAGI` / `PEMULIHAN` | 503 | Deadlock berulang / pemulihan berjalan |

**Matriks izin tertutup** (Y = boleh; ≠ = boleh bila bukan pembuat; - = `403 IZIN` + audit). Setiap titik = satu aksi = satu baris; uji tugas 9 gagal bila ada rute tanpa baris atau baris tanpa rute. Bila `pengguna_gb.lokasi_id` terisi, aksi dibatasi lokasi itu.

| Aksi | Titik | SG | KG | AP | OW |
| --- | --- | --- | --- | --- | --- |
| `induk.lihat` | `GET /induk/{tabel}` | Y | Y | Y | Y |
| `induk.ubah` | `POST /induk/{tabel}` (versi baru, nonaktif) | - | - | Y | Y |
| `harga.lihat` | `GET /harga-standar` | - | Y | Y | Y |
| `harga.ubah` | `POST /harga-standar` | - | - | Y | Y |
| `induk.impor` | `POST /impor/{templat}` | - | - | Y | Y |
| `usulan.lihat` | `GET /usulan` | - | - | Y | Y |
| `usulan.setujui` | `POST /usulan/{id}/setujui` | - | - | Y | Y |
| `usulan.tolak` | `POST /usulan/{id}/tolak` | - | - | Y | Y |
| `po.lihat` | `GET /po` | Y | Y | Y | Y |
| `po.buat` | `POST /po` | - | Y | Y | Y |
| `po.setujui` | `POST /po/{id}/setujui` | - | - | - | ≠ |
| `po.tolak` | `POST /po/{id}/tolak` | - | - | - | ≠ |
| `po.kirim` | `POST /po/{id}/kirim` | - | Y | Y | Y |
| `po.tutup` | `POST /po/{id}/tutup` | - | Y | Y | Y |
| `po.batal` | `POST /po/{id}/batal` | - | - | Y | Y |
| `penerimaan.simpan` | `POST /penerimaan` | Y | Y | - | - |
| `penerimaan.balik` | `POST /penerimaan/{id}/balik` | - | ≠ | - | Y |
| `penerimaan.koreksi` | `POST /penerimaan/{id}/koreksi` | - | ≠ | - | Y |
| `berkas.unggah` | `POST /berkas` | Y | Y | Y | Y |
| `permintaan.lihat` | `GET /permintaan` | Y | Y | Y | Y |
| `permintaan.putus` | `POST /keputusan` | - | Y | - | Y |
| `keputusan.koreksi` | `POST /keputusan/{id}/koreksi` | - | Y | - | Y |
| `kiriman.siapkan` | `POST /kiriman/draf` | Y | Y | - | - |
| `kiriman.kirim` | `POST /kiriman` | Y | Y | - | - |
| `kiriman.balik` | `POST /kiriman/{id}/balik` | - | Y | - | Y |
| `terima_retur.simpan` | `POST /terima-retur` | Y | Y | - | - |
| `terima_retur.balik` | `POST /terima-retur/{id}/balik` | - | ≠ | - | Y |
| `verifikasi.simpan` | `POST /verifikasi-selisih` | - | Y | - | Y |
| `verifikasi.balik` | `POST /verifikasi-selisih/{id}/balik` | - | ≠ | - | ≠ |
| `keluar_manual.simpan` | `POST /keluar-manual` (hanya bila bendera aktif) | Y | Y | - | - |
| `keluar_manual.balik` | `POST /keluar-manual/{id}/balik` | - | ≠ | - | Y |
| `dokumen_hilang.ketik` | `POST /pemulihan/ketik-ulang` | - | Y | - | Y |
| `stok.lihat` | `GET /stok/{tampilan}` (stok, lot, kartu) | Y | Y | Y | Y |
| `breakdown.simpan` | `POST /breakdown` | Y | Y | - | - |
| `breakdown.balik` | `POST /breakdown/{id}/balik` | - | ≠ | - | Y |
| `opname.buka` | `POST /opname` | - | Y | - | Y (KG absen, alasan) |
| `opname.hitung` | `POST /opname/{id}/hitung` | Y | Y | - | - |
| `opname.setujui` | `POST /opname/{id}/setujui` | - | ≠ | - | ≠ |
| `opname.tolak` | `POST /opname/{id}/tolak` | - | ≠ | - | ≠ |
| `waste.catat` | `POST /waste` | Y | Y | - | - |
| `waste.setujui` | `POST /waste/{id}/setujui` | - | ≠ | - | ≠ |
| `waste.tolak` | `POST /waste/{id}/tolak` | - | ≠ | - | ≠ |
| `waste.balik` | `POST /waste/{id}/balik` | - | ≠ | - | Y |
| `penyesuaian.catat` | `POST /penyesuaian` | - | Y | - | Y |
| `penyesuaian.setujui` | `POST /penyesuaian/{id}/setujui` | - | - | - | ≠ |
| `penyesuaian.tolak` | `POST /penyesuaian/{id}/tolak` | - | - | - | ≠ |
| `penyesuaian.balik` | `POST /penyesuaian/{id}/balik` | - | ≠ | - | Y |
| `saldo_awal.buat` | `POST /saldo-awal` | - | Y | - | - |
| `saldo_awal.setujui` | `POST /saldo-awal/{id}/setujui` | - | - | - | ≠ |
| `saldo_awal.balik` | `POST /saldo-awal/{id}/balik` | - | - | - | ≠ |
| `override.kunci` | `POST /override-kunci` (KG atas dokumen SG; OW atas dokumen KG) | - | Y | - | Y |
| `laporan.stok` | `GET /laporan/stok` | - | Y | Y | Y |
| `laporan.nilai` | `GET /laporan/nilai` | - | Y | Y | Y |
| `laporan.waste_pengguna` | `GET /laporan/waste-per-pengguna` | - | Y | Y | Y |
| `laporan.pengguna_aktif` | `GET /laporan/pengguna-aktif` | - | - | - | Y |
| `kesehatan.lihat` | `GET /kesehatan/{tampilan}` | Y | Y | Y | Y |
| `antrean.coba_lagi` | `POST /kotak-keluar/{id}/coba-lagi` | - | - | Y | Y |
| `pengguna.kelola` | `POST /pengguna`, `/pengguna/{id}` | - | - | - | Y |
| `peran.ubah` | `POST /pengguna/{id}/peran` (beri/cabut) | - | - | - | Y |
| `batas.ubah` | `POST /batas` | - | - | - | Y |
| `audit.lihat` | `GET /audit` | - | - | - | Y |

**Rute tambahan per aksi yang sama** (satu rute = satu aksi; sel matriks di atas berlaku; saring nilai SG berlaku):

- `induk.lihat`: `GET /induk/{tabel}` dengan tabel `bahan`, `vendor`, `outlet`, `satuan`, `lokasi`, `zona`, `par`, `porsi`, `batas` (batas persetujuan berlaku), `periode` (periode stok + tanggal opname).
- `induk.impor`: `GET /impor/{templat}` (CSV templat kosong).
- `po.lihat`: `GET /po/saran` (R13), `GET /penerimaan?vendor_id=&nomor_faktur=` (faktur ganda).
- `permintaan.lihat`: `GET /kiriman?status=&tanggal=&permintaan_uuid=` (status, batas terima, sisa jam, pembuat), `GET /retur?status=`; `GET /permintaan` memuat `keputusan_aktif`.
- `stok.lihat`: `GET /persetujuan` (waste/penyesuaian menunggu), `GET /opname`, `GET /opname/{draf_id}`, `GET /saldo-awal`, `GET /saldo-awal/{draf_id}`; `GET /stok/lot` memuat `harga_rp` efektif (R3).
- `dokumen_hilang.ketik`: `GET /pemulihan/ketik-ulang` (nomor hilang, `tanda_batas`, `menunggu_asal`).
- `kesehatan.lihat`: tampilan `kotak-keluar`, `nomor` (termasuk nomor hilang dan epoch penerima), `antrean`, `detak`, `alarm` (merah > 15 menit).
- `pengguna.kelola`: `GET /pengguna` (tanpa hash sandi); reset sandi atau nonaktif mencabut semua sesi pengguna itu.

**Di luar matriks** (seperti `/sesi`): `POST/GET/DELETE /sesi` dan `POST /sesi/sandi` (ganti sandi sendiri; sandi lama wajib; sesi lain dicabut). Keduanya dibatasi laju (`TERLALU_SERING`), badan ≤ 4 KiB, `pengguna_id` ≤ 64 karakter berpola, sandi ≤ 1024 karakter. Pembatas laju dua lapis: per (IP, pengguna) [contoh] 5 kegagalan/15 menit (`GB_LAJU_LOGIN_MAKS`) dan per IP lintas pengguna [contoh] 20/15 menit (`GB_LAJU_IP_MAKS`, penyemprotan sandi), jendela `GB_LAJU_JENDELA_MS`; disimpan di memori **per proses** (beberapa proses GB = batas efektif dikali jumlah proses; sesi tetap di basis data). IP klien = alamat soket; `X-Forwarded-For` dipakai hanya bila soket termasuk `GB_PROXY_TEPERCAYA` (daftar IP/CIDR IPv4 atau IP IPv6 tepat, bawaan kosong = header diabaikan), dibaca dari kanan melewati proxy tepercaya.

**Lokasi efektif** (`pengguna_gb.lokasi_id`): lokasi dari klien (`?lokasi_id`, badan) tidak pernah menentukan izin aksi tulis. Layanan menghitung lokasi dari objek (draf opname/saldo awal, mutasi dokumen yang dibalik) atau gudang bawaan `GB-01` untuk aksi yang hanya bekerja di GB-01, lalu memeriksanya di dalam tx (`wajibIzin`, daftar `AKSI_BERLOKASI`). GET: pengguna berlokasi dipaksa memakai lokasinya sebagai filter (`?lokasi_id` lain → `403 IZIN`); daftar draf, persetujuan, dan PO tersaring per lokasi; daftar yang hanya ada di GB-01 (permintaan, kiriman, retur, penerimaan) kosong untuk lokasi lain; Kesehatan hanya untuk pengguna tanpa lokasi atau GB-01. Pengguna tanpa lokasi = semua lokasi.

- `?lokasi_id` dinormalkan di satu titik (router, semua metode termasuk `format=csv`): kosong atau ganda → `400 BENTUK_RUSAK` untuk semua pengguna; pengguna berlokasi: nilai lain → `403 IZIN`, lalu selalu dipaksa ke lokasinya. Laporan menerima kueri bernilai tunggal.
- Setiap rute punya **lingkup**: `bebas` (induk, pengguna, audit), `lokasi` (GET tersaring), `gudang` (data GB-01 tanpa filter: `/po/saran`, `/laporan/waste-per-pengguna`, `/pemulihan/ketik-ulang`, `/kesehatan/*`; pengguna berlokasi selain GB-01 → `403`), `layanan` (aksi tulis; lokasi dari objek). `/laporan/stok?per=jenis` juga hanya untuk tanpa lokasi atau GB-01. `antrean.coba_lagi` berlokasi GB-01. Diuji enumeratif (`test/web/api.test.ts`, "P3 enumerasi").
- Draf opname/saldo awal hanya di gudang nyata yang aktif (bukan `DP`). Lokasi dokumen saldo awal/opname = kepala `lokasi_id`; dokumen lain = lokasi mutasinya selain DP, bawaan GB-01.
- **OW tidak berlokasi**: membuat OW berlokasi, memberi peran OW kepada pengguna berlokasi, atau memberi lokasi kepada OW → `400 BENTUK_RUSAK` (OW mengelola pengguna, batas, impor, audit lintas lokasi).
- Sesi: `GB_SESI=db` (bawaan) mencabut sesi di transaksi yang sama dengan perubahan sandi/nonaktif; `memori` (dev) mencabut seketika tanpa ikut transaksi (arah aman). Login: audit dan sesi dalam satu transaksi. Token cookie selain base64url 43 karakter ditolak tanpa membaca penyimpan.
- Penerapan: pemimpin pengantar memakai kunci advisory **sesi**, sehingga GB tidak boleh di balik PgBouncer mode transaksi; penerima (POS) wajib idempoten per uuid karena pergantian pemimpin bisa mengirim satu dokumen dua kali (lihat `products/gb/README.md`).

## 6. Layar web GB

| Layar | Peran | Data | Aksi | Validasi; kosong/galat |
| --- | --- | --- | --- | --- |
| Permintaan masuk | KG, OW; lihat SG, AP | Permintaan Diajukan urut umur, butir, tanda, saldo tersedia | Buka keputusan | "Tidak ada permintaan baru" |
| Keputusan dan siapkan kiriman | KG/OW putus, koreksi; SG/KG siapkan, kirim | Diminta, saldo tersedia segar, usulan lot FEFO | Penuh/sebagian/tolak; koreksi; siapkan; kirim | `STOK_KURANG` → jumlah bisa dikirim; `MELEBIHI_SISA` |
| Kiriman berjalan | KG, OW; lihat SG | Per status, batas terima, sisa jam; Terlambat di atas | Buka; balik (KG, OW) | "Semua kiriman diterima" |
| Verifikasi selisih | KG, OW | Kiriman Terlambat/Ada selisih: per lot dikirim/diterapkan/sisa DP, kelebihan, umur | Diterima / tulis lepas / lebih dicatat + alasan | Umur > 7 hari [usulan] berwarna |
| Retur dan terima retur | SG, KG; balik KG/OW | Retur Menunggu hitung; lot dilaporkan, kedaluwarsa usulan | Hitung fisik; pilih lot sama/baru; isi kedaluwarsa dari label | Fisik ≥ 0; kedaluwarsa wajib untuk lot baru berkedaluwarsa |
| PO dan penerimaan | AP/KG/OW (PO), SG/KG (terima) | PO per status termasuk Ditolak/Batal, saran PO (R13) | Buat/ajukan/setujui/tolak/kirim/tutup/batal; terima; koreksi faktur | Faktur ganda → peringatan; `FOTO_TERTUNDA`; `TANGGAL_TERKUNCI` → tawarkan override |
| Stok per lot | Semua (SG tanpa nilai) | Per bahan/zona/lot: saldo, kedaluwarsa, `DP` terpisah | Kartu stok; filter kedaluwarsa | "Belum ada stok" |
| Breakdown | SG, KG | Saldo asal, hasil, porsi | Mulai, isi hasil, selesai | Σ hasil ≤ asal; dimensi sama |
| Opname | KG/OW buka, KG/OW setujui/tolak, SG/KG hitung | Lot per zona, fisik, selisih, `selisih_berubah` | Buka; hitung; setujui/tolak; hitung ulang | Bukan tanggal opname → tombol nonaktif kecuali opname ulang beralasan |
| Waste dan penyesuaian | SG/KG waste; KG/OW penyesuaian | Lot (mode waste), saldo, foto, antrean persetujuan | Catat; setujui/tolak; balik | Foto wajib; ≤ saldo |
| Saldo awal | KG buat, OW setujui | Per lokasi: bahan, lot, kedaluwarsa, jumlah | Ajukan; setujui; balik | Ditolak bila (lokasi, bahan) sudah bermutasi |
| Override kunci | KG (dokumen SG), OW (dokumen KG) | Dokumen tertolak `TANGGAL_TERKUNCI`, pembuat, tanggal | Setujui override + alasan | Alasan wajib |
| Keluar manual | SG, KG | Outlet, bahan, lot FEFO | Simpan; balik | Baca-saja setelah 6a |
| Ketik ulang dokumen hilang | KG, OW | Nomor hilang per jenis dari `tanda_batas`; `kotak_masuk` `menunggu_asal` | Buat ulang dengan uuid dan nomor asli | Nomor harus ≤ penghitung dan belum dipakai |
| Data induk | AP, OW; lihat lainnya | Bahan, konversi, vendor, harga (riwayat), par, lokasi, zona, porsi | Versi baru, nonaktif, impor | SKU tetap; faktor > 0; harga ≥ 0 |
| Usulan data | AP, OW | Usulan Baru, outlet, alasan | Setujui (form terisi) / tolak | Alasan tolak wajib |
| Laporan | KG, AP, OW; pengguna aktif OW | Stok per periode, mutasi per jenis, nilai informatif (R4), waste per pengguna, pengguna aktif bulanan | Unduh CSV | Periode tanpa data |
| Kesehatan | Semua; coba lagi AP/OW | `kotak_keluar` per status, `ditahan`, nomor diterima/berurutan, nomor hilang, epoch GB dan POS, detak, `tanda_batas`, antrean KG | Coba lagi | Merah > 15 menit |
| Pengguna dan peran | OW | Pengguna, peran aktif, riwayat beri/cabut, audit | Tambah, beri/cabut, nonaktif, reset sandi | Minimal satu OW aktif |

## 7. Penanganan kegagalan

| Skenario | Perilaku GB | Pengguna melihat | Tercatat |
| --- | --- | --- | --- |
| POS mati | Layar jalan; `kotak_keluar` diulang | Umur antrean, > 15 menit merah | `percobaan`, `galat_terakhir` |
| Dokumen ganda | `200 duplikat` | - | Satu baris `kotak_masuk` |
| uuid sama isi beda | `409 KONFLIK_ISI` | Kesehatan | `audit_log` dua hash |
| Nomor dipakai ulang (POS pulih tanpa naik epoch) | Disimpan `nomor_ganda`, `200` | Antrean KG | Kesehatan: nomor ganda |
| Urutan terbalik | Rujukan belum ada → `menunggu_asal` | Antrean KG > 1 jam [contoh] | `nomor_berurutan` < `nomor_terakhir` |
| Dokumen telat | Tanda `telat`, periode berjalan, ringkasan versi baru | Label "telat" | Tanda di mutasi |
| Terima kurang/lebih | Kurang: sisa di `DP`; lebih: `jumlah_kelebihan` tanpa mutasi | Antrean verifikasi | Butir terima |
| Harga berubah di tengah kiriman | Harga R3 pada `dikirim_pada` | "Harga diambil saat kirim" | `harga_standar_versi` |
| Lot kedaluwarsa saat kirim | `422 LOT_KEDALUWARSA` | Usulan lot baru | Audit (tx terpisah) |
| Balapan saldo | `422 STOK_KURANG` | Jumlah tersedia | Audit |
| Pembalik membuat minus | `422 STOK_KURANG`; antrean KG | "Selesaikan dengan penyesuaian" | Audit |
| Efek intake gagal | Dokumen disimpan `efek_gagal` | Antrean KG | `kotak_masuk`, alarm |
| Pemulihan GB | `503 PEMULIHAN` sampai prosedur pulih (tugas 29) selesai | Layar pemulihan, nomor hilang | `epoch_pemulihan`, berkas `epoch/` |
| Epoch POS berubah | Rekonsiliasi segera (5.b) | Kesehatan | `epoch_mitra` |
| Bucket mati | Foto di disk server, `unggah_tertunda`; `tanda_batas` gagal → alarm | `FOTO_TERTUNDA` | Metrik |

## 8. Titik sambung rumus (menyusul)

Antarmuka saja; fungsi murni (tanpa I/O), dipanggil di dalam tx simpan. Tanggal contoh: **H-1, H0, H+1** = tanggal 24, 25, 26 fixture.

| Id | Nama | Masukan | Keluaran | Invarian wajib | [contoh] uji |
| --- | --- | --- | --- | --- | --- |
| R1 | `nilai_penerimaan` | jumlah_dasar, versi harga, `harga_faktur_rp` (total baris) | `nilai_stok_rp`, `selisih_harga_rp` | Integer; nilai_stok + selisih = faktur | 10.000 g × Rp 50, faktur 520.000 → 500.000; 20.000 |
| R2 | `nilai_mutasi` | jumlah, versi harga | Rp | Fakta saat kejadian; tidak dihitung ulang | 5.000 g × Rp 50 → 250.000 |
| R3 | `harga_standar_efektif` | bahan, waktu, **daftar versi harga** | versi | Tepat satu atau `HARGA_TIDAK_ADA`; deterministik [aturan seri menyusul] | v1 sejak H0 00:00, v2 sejak H+1 00:00; H0 15:00 → v1 |
| R4 | `nilai_informatif` | saldo per lot, daftar versi harga, hari ini | Rp per bahan | Hanya laporan; tidak disimpan | Saldo 3 lot × harga hari ini |
| R5 | `pilih_lot` | bahan, lokasi, jumlah, tanggal, mode (kirim, waste), lot+saldo | [(lot, jumlah)] | Σ = jumlah atau kurang; 4.2 | Lot 15/20/30, minta 40 → 15, 20, 5 (G-S9) |
| R5b | `bagi_terima_ke_lot` | butir kiriman (urut baris = FEFO), sisa DP per lot, jumlah diterapkan per bahan | per lot | Sementara deterministik: isi baris berurutan, kekurangan jatuh ke lot terakhir; Σ = diterapkan; per lot ≤ sisa. `lot_id` dari POS lewat versi kontrak di 6b [ADR] | Kirim 15+20+5, terima 32 → 15, 17, 0 |
| R6 | `bagi_biaya_breakdown` | nilai asal Rp, hasil, `porsi_breakdown` | nilai per hasil | Σ = asal tepat rupiah; tanpa porsi = rata [usulan] | 400.000 → 3 hasil |
| R7 | `kedaluwarsa_hasil` | bahan hasil, kedaluwarsa asal, tanggal | date | **Kebijakan [usulan]**: ≤ kedaluwarsa asal | Asal H0+5 → ≤ H0+5 |
| R8 | `susut_wajar` | asal, jumlah, Σ hasil | wajar + persen | Susut ≥ 0 | 0,8 dari 10 kg = 8% |
| R9 | `perlu_persetujuan` | kode, nilai/jumlah, versi batas | {tidak, KG, OW} | Monoton | Rp 500.000 [contoh] |
| R10 | `po_perlu_owner` | `total_rp`, batas | bool | Monoton | Rp 5.000.000 [contoh] |
| R11 | `bulatkan_masukan` | jumlah layar, satuan | numeric(18,3) | Idempoten; hanya di layar | 1,23456 kg → 1.234,560 g |
| R12 | `konversi_satuan` (`inti`) | jumlah, satuan, konversi versi bahan | dasar | Bolak-balik dalam R11 | 2 karung × 25.000 g |
| R13 | `saran_po` | par, ideal, saldo tersedia, PO terbuka | jumlah | ≥ 0 | Ideal 100, saldo 30, PO 20 → 50 |
| R14 | `batas_waktu_terima` | `dikirim_pada` | timestamptz | > `dikirim_pada` | +24 jam [usulan] |
| R15 | `umur_verifikasi` | waktu selisih, sekarang | hari | Monoton | 7 hari [usulan] |
| R16 | `isi_ringkasan_harian` | tanggal, dokumen dan mutasi | jsonb | Deterministik | Jumlah per jenis |
| R17 | `status_kedaluwarsa` | kedaluwarsa, tanggal | {aman, mendekati, lewat} | `lewat` bila ≤ tanggal | ≤ 3 hari [contoh] |

## 9. Sandbox GB rinci

### 9.1 Data uji (subset KONTRAK 2; id dan jumlah [contoh])
| Tabel | Baris | Catatan |
| --- | --- | --- |
| `id_outlet`, `outlet` | 3 | `OUT-P`, `OUT-2`, `OUT-3`, `BU-1`; dari POS tiruan (tugas 17a) |
| `satuan` | 6 | `g`, `ml`, `pcs`, `kg`, `karung`, `dus` |
| `id_bahan`, `bahan` | 43 (+1 versi) | `BHN-001..032` baku, `033..040` kemasan, `041..043` hasil; `BHN-010` ayam utuh; `BHN-007` v2 nonaktif |
| `satuan_konversi` | ≥ 86 | Satu baris impor sengaja salah |
| `id_vendor`, `vendor` | 7 | `VND-1..4` gudang, `VND-5..7` outlet; `VND-4` tanpa NPWP |
| `harga_standar` | 86 | v2 `BHN-012` berlaku H+1 (G-S15) |
| `lokasi_gudang`, `zona`, `periode_stok` | 2, 3, 3 | `GB-01`, `DP`; tiga zona; periode berjalan dan dua berikut |
| `par_gudang`, `batas_persetujuan`, `porsi_breakdown` | 43, 5, 3 | Waste Rp 500.000, PO Rp 5.000.000 [contoh] |
| `saldo_awal` → `lot` | 1, 20 | Tanggal H-1; 3 mendekati, 2 lewat, 3 tanpa kedaluwarsa; `BHN-015` lot 15/20/30 |
| `pengguna_gb` | 6 | `sg1`, `kg1`, `ap1`, `ow1`, `sg-nonaktif`, `sys` |
| Transaksi H0-H+1 | - | PO 2, penerimaan 3, permintaan 4, keputusan 4, kiriman 5, terima 4, retur 1, terima_retur 1, breakdown 1, waste 2, opname 1 (H0) |

### 9.2 Skenario
Skenario G-S1..G-S25 = GB.md 8(c) dengan perbaikan di bawah; G-S26..G-S32 adalah tambahan usulan (11.1).

| No | Langkah | Diperiksa |
| --- | --- | --- |
| G-S1 | AP PO 3 butir → OW setujui → SG terima penuh | 3 lot; harga efektif; PO Selesai; `terbit_penerimaan` memuat faktur |
| G-S5 | Saldo `BHN-005` 50; minta 100; putus 100 ditolak, 50 lulus; lot habis sebelum kirim → kirim sebagian, KG koreksi keputusan | Tanpa reservasi; M2; koreksi pengganti terbit |
| G-S6 | Kirim 50, terima 40; verifikasi tulis lepas; kasus kedua "diterima" | Ada selisih; sisa DP 10; tulis lepas `penyesuaian` −10 di `DP`; diterima `dalam_perjalanan` −10; M8 |
| G-S9 | Kirim 40 `BHN-015` | `pilih_lot` mode kirim; tiga butir berurutan |
| G-S11 | Breakdown 10 kg → 9,2 kg | −10.000 g, +9.200 g, susut 800 g; dimensi sama; M6 |
| G-S13 | Opname H0 disetujui; intake terima bertanggal H-1; SG penerimaan web H-1; KG override | Kunci < H0; intake `telat`; web `TANGGAL_TERKUNCI`; override berjenis `penerimaan` bertanda; dokumen bertanggal H0 tidak terkunci |
| G-S14 | Waste tanpa foto; dengan foto di atas batas; ditolak; melebihi saldo | Tanpa foto ditolak; stok turun saat dicatat; Menunggu persetujuan; ditolak → pembalik otomatis; minus ditolak |
| G-S18 | Pembalik `terima_kiriman` sebelum asal | `menunggu_asal` di `kotak_masuk`; saldo akhir = urutan normal |
| G-S22 | 1000 dokumen × 3, acak, pengantar mati di tengah | `kotak_masuk` unik; hash emas; ringkasan v2 ada |
| G-S25 | POS pulih mundur 6 jenis | Semua nomor > `nomor_berurutan` dikirim ulang; satu salinan |
| G-S26 | KG `penyesuaian` +5 dan −3 mandiri; −saldo+1 ditolak; di atas batas → OW | M2; persetujuan; ditolak → pembalik |
| G-S27 | KG ajukan `saldo_awal`, OW setujui; KG coba setujui sendiri | `PEMBUAT_SAMA`/`IZIN`; dokumen dibuat saat Disetujui |
| G-S28 | PO ditolak OW; PO lain dibatalkan AP; batal vs penerimaan paralel | Status Ditolak/Batal; satu menang (4.8) |
| G-S29 | `terima_retur` lalu pembalik; lot terpakai sebagian | Pembalik terbit; saldo kurang → `STOK_KURANG` + antrean |
| G-S30 | POS tiruan pulih: nomor 101-105 hilang, epoch naik, `nomor_awal_epoch` 106; POS juga memakai ulang 104 tanpa naik epoch | Intake tidak macet; `nomor_berurutan` maju; ganda bertanda `nomor_ganda` |
| G-S31 | Dua KG memutus satu permintaan bersamaan | Satu keputusan; `409 STATUS_TIDAK_SAH` |
| G-S32 | Kiriman Terlambat tanpa terima; KG verifikasi "diterima"; terima telat tiba | Terverifikasi, sisa DP 0; terima telat seluruhnya kelebihan, antrean KG |

### 9.3 Hasil emas
Per skenario: (1) `saldo_lot`; (2) sha256 kolom bisnis `buku_mutasi`, **diurutkan menurut kunci alami** (`jenis_dokumen`, `pengirim`, `nomor`, `baris_dokumen`, `jenis_mutasi`, `lokasi_id`), tanpa `mutasi_id`, `xid8`, `nomor_baris`, waktu tulis, dan uuid/`lot_id` yang dibangkitkan (lot diganti kode lot); emas **di-rebase** saat R5b final; (3) jumlah `kotak_masuk`/`kotak_keluar` per jenis; (4) status terakhir; (5) salinan POS tiruan; (6) aksi × peran → kode. Rupiah tidak masuk emas sampai R1/R2/R6 ditetapkan.

### 9.4 Klaim PostgreSQL [perlu bukti]
| Klaim | Bukti di sandbox (tugas) |
| --- | --- |
| Trigger `ENABLE ALWAYS` menimpa `xid8` pada **semua** tabel sumber terbitan, juga saat `session_replication_role=replica` | Uji katalog `pg_trigger.tgenabled='A'` per tabel sumber + INSERT nilai palsu (1, 15) |
| View bukan `security_invoker` dengan kolom eksplisit: `pembaca_terbitan` membaca view tanpa hak tabel dasar; kolom baru di tabel tidak bocor | `pg_class.reloptions`, SELECT tabel dasar → 42501, ADD COLUMN lalu cek view (15) |
| GRANT UPDATE tingkat kolom `kotak_keluar` | UPDATE `payload` → 42501; trigger menolak lewat pemilik (2) |
| Penghitung tanpa bolong | 50 tx paralel dengan rollback acak → nomor berurutan tanpa celah (6) |
| SECURITY DEFINER dengan `search_path` tetap | `pg_proc.proconfig` (2) |

## 10. Rencana bangun GB

Komponen Langkah 0 (V2 11): **L0-A** append-only + harness hak; **L0-B** kotak keluar/masuk + pengantar + intake; **L0-C** terbitan (trigger, `nomor_baris`, `pembaca_terbitan`); **L0-D** epoch, pulih, `tanda_batas`, ringkasan; **L0-E** pengguna/peran/audit; **L0-F** `inti` dan `kontrak-dokumen`; **L0-G** pemindai I3a; **L0-H** detak, metrik; **L0-I** sandbox. **Subset minimum GB-dulu oleh satu developer: A, B, C, E, F, I wajib; D, G, H boleh stub** (gerbang 6a menuntut D asli). "PG": **M** logika murni; **P** PostgreSQL asli.

| No | Butir | Butuh | Selesai bila (mesin) | Tahap | PG |
| --- | --- | --- | --- | --- | --- |
| 1 | Migrasi skema 2.0-2.6, `dokumen`, identitas, CHECK | 3, L0-A, L0-B, L0-C, L0-E | Uji katalog: skema persis `gb`; **setiap tabel sumber `terbit_*` punya trigger `xid8` `ENABLE ALWAYS`**; setiap `*_uuid` ber-FK ke `dokumen`; tidak ada indeks "satu aktif" | 5b | P |
| 2 | Hak `gb_app`, kolom `kotak_keluar`, SECURITY DEFINER | 1 | G-S20, G-S21; 9.4 baris 3, 5 | 5b | P |
| 3 | Jenis dokumen × mutasi dari `kontrak-dokumen` | L0-F | Uji tabel = KONTRAK terbaru (pembalik, penomoran, `terima_kiriman` = `dalam_perjalanan` −) dan M5 | 5b | M |
| 4 | Konversi dan pembulatan masukan (R11, R12) | L0-F | Uji properti bolak-balik; **paritas pembulatan aplikasi vs `numeric(18,3)` PostgreSQL** | 5b | M+P |
| 5 | `pilih_lot` mode kirim/waste | - | Properti: Σ, tanpa lot lewat (kirim), lewat dulu (waste); **pemecah seri `lot_id` diuji**; G-S9 di memori | 5b | M |
| 6 | Fungsi simpan generik: dokumen, penghitung, kunci induk, savepoint, audit terpisah | 1 | M1-M3; 9.4 baris 4; uji balapan 4.8; simpan → balik → simpan lulus | 5b | P |
| 7 | Data induk berversi + identitas + impor + layar Data induk | 1, 6, L0-E | Impor ulang tidak menambah versi; SKU tidak bisa diganti; oracle: uji e2e layar Data induk | 1b/5b | P |
| 8 | Penerbitan `bahan`, `vendor`, `harga_standar` | 7, L0-B | POS tiruan 1 salinan per versi (kirim 3× → 1) | 1b/5b | P |
| 9 | Pengguna, `pengguna_peran`, matriks 5.d, saring kolom SG | 1, L0-E | Uji aksi × peran → kode; **uji gagal bila ada rute tanpa baris matriks**; G-S19 bagian 5b | 5b | M+P |
| 10 | PO + penerimaan + berkas + koreksi faktur | 4, 6, 7, 9 | G-S1, G-S2, G-S28 | 5b | P |
| 11 | Breakdown (R6, R7, R8 stub) | 5, 6, 7 | G-S11; M6; dimensi | 5b | P |
| 12 | Waste, penyesuaian, persetujuan (R9 stub) | 6, 7, 9, 10 | G-S14, G-S26 | 5b | P |
| 13 | `keluar_manual` + bendera | 5, 6, 17a | G-S24 | 5b | P |
| 14a | `saldo_awal` + fixture 5b | 6, 7, L0-I | G-S27; fixture 9.1 termuat; saldo = emas | 5b | P |
| 14b | Fixture 6a (transaksi H0-H+1) | 14a, 17, 31 | Saldo = emas | 6a | P |
| 15 | View `terbit_*` + `terbit_versi` + detak | 1, L0-C, L0-H | Tanpa hash/nama/token; 9.4 baris 1, 2 | 5b | P |
| 16 | `tanda_batas`, epoch, `ringkasan_harian` | 6, L0-D | G-S23; telat → versi baru | 5b | P |
| 17a | Intake inti (token, hash JCS, idempotensi, `nomor_berurutan`, epoch, `nomor_ganda`) + jenis `outlet` | 1, 6, L0-B | Uji 401/403/409/422; `id_outlet` terisi | 5b | P |
| 17 | Intake `permintaan`, `terima_kiriman`, `retur`, `usulan_data` + `menunggu_asal` | 17a | G-S3, G-S18 | 6a | P |
| 18 | Permintaan → keputusan, koreksi, dibatalkan pengirim | 6, 17 | G-S5 (keputusan), G-S16, G-S31, **G-S19 bagian 6a** | 6a | P |
| 19 | Kiriman + `DP` + R14 + Terlambat + pembalik | 5, 6, 8, 18 | G-S4, G-S7, G-S9, G-S15; uji kirim vs koreksi | 6a | P |
| 20 | `terima_kiriman` aditif + R5b + verifikasi | 17, 19 | G-S6, G-S32, X5; M8 | 6a | P |
| 21 | Retur + `terima_retur` + pembalik | 6, 17 | G-S10, G-S29 | 6a | P |
| 22 | Opname + kunci + override | 6, 9, 17, 19, 20 | G-S12, G-S13 | 6a | P |
| 23 | Usulan data | 7, 17 | G-S17 | 6a | P |
| 24 | Rekonsiliasi pengantar | 8, 16-21, L0-D | G-S8, G-S22, G-S25 | 6a | P |
| 25 | Layar 6a: Permintaan, Keputusan dan siapkan, Kiriman berjalan, Verifikasi, Retur, Opname, Override, Usulan, Ketik ulang | 9, 17-23, 29 | Oracle: e2e tiap layar memuat, aksi sesuai matriks lulus, aksi luar peran `403`, SG tanpa kolom nilai | 6a | P |
| 26 | Stub R1, R2, R3, R4, R8, R10, R13, R15, R16, R17 | L0-F | Antarmuka 8 + uji contoh | 5b | M |
| 27 | Laporan (stok, nilai informatif, waste per pengguna, pengguna aktif) | 9, 26 | Uji isi terhadap emas; SG `403` | 5b | P |
| 28 | Pekerja: rekonsiliasi harian M1/M8, unggah foto tertunda, Terlambat, `periode_stok` | 6, 16; Terlambat: 19 | Bucket mati → foto terunggah setelah hidup; periode terbuat | 5b/6a | P |
| 29 | Prosedur pulih GB: tutup intake, epoch = max(tabel, prefiks `epoch/` bucket)+1, majukan penghitung ke max(`tanda_batas`, nomor terakhir POS)+1, buka intake | 16, 17a, 31 | G-S23 + uji pulih: tidak ada nomor dipakai ulang | 5b | P |
| 30 | Layar 5b: Data induk, PO dan penerimaan, Stok, Breakdown, Waste dan penyesuaian, Saldo awal, Keluar manual, Laporan, Kesehatan, Pengguna | 7, 9-14a, 27 | Oracle seperti 25 | 5b | P |
| 31 | POS tiruan: terima 6 jenis, `GET nomor-terakhir` dengan `nomor_berurutan`, mode GB.md 8(b) + pulih dengan `nomor_awal_epoch` | L0-I | Uji kontrak tiruan; G-S30 | 5b | P |

**Gerbang 5b** = tugas API 5b lulus: 1-12, 13, 14a, 15, 16, 17a, 26-29, 31 (28 tanpa Terlambat). Layar 5b (30) diperiksa sebagai tugas tersendiri dan tidak menahan gerbang. **Gerbang 6a** = 14b, 17-25 + X5. Semua dijalankan dengan pembaca kontrak terbitan mati (kriteria 9b) dan pemindai L0-G atas `products/gb`. Tugas yang menyentuh aturan [ADR] (3, 17a, 20, 24, 29, 31) tidak menutup gerbang sebelum ADR disahkan.

## 11. Keputusan dan pertanyaan terbuka

### 11.1 Diadopsi [usulan], disahkan di ADR `kontrak-dokumen`
| No | Keputusan | Sumber | Catatan |
| --- | --- | --- | --- |
| 1 | "Diterima" = `dalam_perjalanan` −selisih; tulis lepas = `penyesuaian` −selisih di `DP`; dibawa balik = `retur` | V2 5.8 | KONTRAK 1.3 baris `verifikasi_selisih` perlu ditambah `dalam_perjalanan`; GB.md G-S6 ("tanpa mutasi") perlu diperbarui |
| 2 | Pembalik sejenis + `membalik_uuid`; `terima_kiriman` = `dalam_perjalanan` −, aditif, paling banyak sisa; kelebihan tanpa mutasi; `DP` tidak pernah negatif | KONTRAK 1.1 | Kolom `jumlah_diterapkan`, `jumlah_kelebihan`; hasil `lebih_dicatat` di verifikasi (baru) |
| 3 | Override kunci = dokumen berjenis sendiri bertanda | V2 5.8 | GB.md G-S13 ("`penyesuaian` bertanda") perlu diperbarui; OW atas dokumennya sendiri: belum diatur (11.2) |
| 4 | Penomoran tanpa bolong `penghitung_nomor`; `nomor_berurutan`; kirim ulang semua di atasnya | KONTRAK 1.1 | Tambahan baru: `epoch_pengirim` di kunci nomor, `X-Nomor-Awal-Epoch` agar bolong dari pemulihan pengirim tidak membuat intake macet; butuh POS |
| 5 | GB tidak membuat `permintaan`; sisa = koreksi keputusan + permintaan baru | V2 5.6 | - |
| 6 | R5b sementara deterministik (urut baris, kurang di lot terakhir); `lot_id` di terima lewat versi kontrak 6b | Tinjauan | Emas di-rebase saat final |
| 7 | Retur: lot dikenal = lot sama; tak dikenal = lot baru, kedaluwarsa dari label oleh SG | GB 5.3 vs GB 10 | - |
| 8 | Waste: stok turun saat dicatat; ditolak = pembalik otomatis | GB 5.6 vs G-S14 | GB.md G-S14 diperbaiki sesuai 9.2 |
| 9 | `saldo_awal` KG buat, OW setujui; penerimaan wajib PO untuk vendor gudang | GB 2 | - |
| 10 | Saldo tersedia mengecualikan lot kedaluwarsa | Tinjauan | Penyimpangan dari "tidak melebihi saldo" V2 5.8 (lebih ketat) |
| 11 | Nama baru: tabel `retur_dok`, identitas `id_bahan`/`id_vendor`/`id_outlet` (nama `id_*` dipilih agar tidak sama dengan kolom), view `sisa_dp`, kolom `rujukan_kiriman` tanpa FK, daftar `tanda` 2.0, kode galat 5.a/5.d, tabel `token_mitra` | Revisi ini | Koordinasi Dev-A |
| 12 | `opname` dan `saldo_awal` menjadi dokumen saat Disetujui (sebelumnya draf), agar mutasi selalu sejalan dengan tx dokumen (M3); `opname_adj` memakai saldo saat persetujuan + `selisih_berubah` | Revisi ini | Risiko: hari opname yang sibuk menuntut hitung ulang |
| 13 | Kunci `tanggal_bisnis < tanggal_kunci`; web hanya hari ini kecuali `penerimaan`/`waste` | Tinjauan | - |
| 14 | `numeric(18,3)` satuan dasar; R11 hanya masukan | Tinjauan | - |
| 15 | Skenario G-S26..G-S32 | Revisi ini | Perlu ditambahkan ke GB.md 8(c) |

### 11.2 Masih terbuka
| No | Pertanyaan | Asumsi sementara |
| --- | --- | --- |
| 1 | Angka batas (waste, penyesuaian, opname, PO), batas terima 24 jam, verifikasi 7 hari, K9 | V2 5.8; `[contoh]` di fixture |
| 2 | Akibat bila verifikasi tidak dibuat setelah 7 hari | Peringatan saja |
| 3 | OW membuat dokumen web bertanggal terkunci: siapa memberi override | OW memberi override atas dokumennya sendiri dengan alasan, tanda dan audit |
| 4 | Retensi foto bucket dan partisi `detak` | Ditetapkan ADR operasi |
| 5 | R14 jam kalender atau jam kerja; aturan seri R3; pengecualian FEFO | Jam kalender; [menyusul] |
| 6 | Bila `usulan_data` ditolak dan outlet tetap butuh bahan | Proses manusia |
| 7 | Rumus nilai (R1, R2, R4, R6) dan skala `harga_rp` | Rupiah di luar emas sampai ditetapkan |
