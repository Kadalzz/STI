# Migrasi skema `gb`

SQL polos untuk PostgreSQL ≥ 15 (tanpa ekstensi di luar bawaan, tanpa ORM). Dijalankan oleh peran pemilik skema (peran migrasi GB), bukan `gb_app`. Sumber kebenaran: `docs/modul/GB-RINCI.md` bagian 2 dan 4, `docs/modul/KONTRAK.md`.

Pelari: `products/gb/src/db/migrasi.ts` (`terapkanMigrasi(db)`): tiap berkas satu transaksi, dicatat di `gb.migrasi_terpasang`; berkas yang tercatat dilewati. Setiap berkas juga aman dieksekusi ulang (`IF NOT EXISTS`, `CREATE OR REPLACE`, `ON CONFLICT DO NOTHING`, pemasang trigger idempoten); diuji di `products/gb/test/db/skema.test.ts`.

## Urutan

| Berkas | Isi |
| --- | --- |
| `0001_skema_peran_fungsi.sql` | Skema `gb`; peran grup `gb_app`, `pembaca_terbitan` (NOLOGIN); `REVOKE ... FROM PUBLIC` dan default privileges; sekuens `nomor_baris_seq`; domain `tanda_t`; fungsi trigger `isi_terbitan` (SECURITY DEFINER), `tolak_ubah`; pemasang `pasang_terbitan(regclass)` dan `pasang_hanya_tambah(regclass)` |
| `0002_pengguna_audit.sql` | `pengguna_gb`, `peran`, `pengguna_peran` (beri/cabut, hanya-tambah), view `peran_aktif`, `audit_log` |
| `0003_dokumen.sql` | Supertype `dokumen`, `penghitung_nomor`, `riwayat_status` |
| `0004_identitas_induk.sql` | `id_bahan`, `id_vendor`, `id_outlet`; data induk berversi `satuan`, `lokasi_gudang`, `zona`, `par_gudang`, `batas_persetujuan`, `porsi_breakdown`; dokumen induk `bahan` + `satuan_konversi`, `vendor`, `harga_standar`, `outlet` |
| `0005_stok_lot_mutasi.sql` | `berkas`, `unggah_tertunda`, `periode_stok`, `lot`, `jenis_dokumen_mutasi` (M5), `buku_mutasi`, `saldo_lot`, trigger mutasi (pembalik, saldo, M6), view `sisa_dp`, `kunci_stok` |
| `0006_dokumen_per_jenis.sql` | Semua tabel kepala dokumen per jenis dan butirnya (pengadaan, distribusi, pengolahan, kontrol) |
| `0007_jalur_operasi.sql` | `kotak_keluar` (+ trigger penjaga), `kotak_masuk`, `epoch_pemulihan`, `epoch_mitra`, view `nomor_diterima`, `detak` (partisi harian), `ringkasan_harian`, `token_mitra`, `pekerjaan`, `draf` |
| `0008_hak_gb_app.sql` | Hak minimum `gb_app` (SELECT/INSERT; UPDATE tingkat kolom hanya pada tabel non-dokumen) |
| `0009_terbitan.sql` | 56 view `terbit_*` berkolom eksplisit + `terbit_versi`; SELECT hanya `pembaca_terbitan` |
| `0010_sesi.sql` | `sesi_web` (sesi cookie web di basis data: kunci = sha256 token, `pengguna_id`, kedaluwarsa); `gb_app` SELECT/INSERT/DELETE |
| `0011_epoch_penerima.sql` | `epoch_penerima` (epoch mitra sebagai PENERIMA dokumen GB, dari rekonsiliasi 5.b; hanya naik), dipisah dari `epoch_mitra` (mitra sebagai pengirim, dipakai `nomor_diterima`); indeks `draf` `berkas_tertunda` per `isi->>'kunci_bucket'` |

`0009` dihasilkan sekali dari katalog (daftar kolom tabel, tanpa `*_oleh`, `hash_*`, `payload`) lalu ditinjau dan disimpan sebagai SQL biasa; perubahan berikutnya ditulis tangan sebagai berkas baru (hanya tambah kolom/view; ganti/hapus = view `_v2`).

## Aturan yang ditegakkan basis data

- **Kontrak terbitan.** Setiap tabel sumber view `terbit_*` punya `xid8` dan `nomor_baris` yang diisi trigger `a_isi_terbitan` BEFORE INSERT `ENABLE ALWAYS` (selalu menimpa nilai dari klien, juga saat `session_replication_role = replica`), `nomor_baris` dari satu sekuens skema, indeks `(xid8, nomor_baris)`. View bukan `security_invoker`, dimiliki peran migrasi, hak SELECT hanya `pembaca_terbitan` (`gb_app` dan PUBLIC tidak).
- **Hanya-tambah.** Tabel dokumen, data induk, identitas, buku mutasi, lot, berkas, periode, kunci, `riwayat_status`, `audit_log`, `pengguna_peran`, `peran`, `epoch_pemulihan`, `detak`, `ringkasan_harian`, `jenis_dokumen_mutasi`: `gb_app` hanya SELECT/INSERT, ditambah trigger `z_tolak_ubah` (UPDATE/DELETE) dan `z_tolak_truncate` (TRUNCATE) `ENABLE ALWAYS` yang juga menolak pemilik skema.
- **Tabel non-dokumen** (`gb_app` boleh UPDATE sebatas kolom): `kotak_keluar (status, percobaan, coba_lagi_pada, galat_terakhir)` + trigger yang menolak perubahan `payload`/`dokumen_uuid`/`jenis`/`nomor`/`penerima`; `kotak_masuk (status, tanda)`; `penghitung_nomor (terakhir)`; `draf (isi, status, diubah_pada)`; `pekerjaan (status, percobaan, jalankan_pada, galat_terakhir)` + DELETE; `unggah_tertunda (percobaan, coba_lagi_pada)` + DELETE; `epoch_mitra (epoch, nomor_awal_epoch, diamati_pada)`; `token_mitra (dicabut_pada)`; `pengguna_gb (nama, hash_sandi, aktif, lokasi_id)`; `epoch_penerima (epoch, diamati_pada)` (0011); `sesi_web` SELECT/INSERT/DELETE tanpa UPDATE (0010: logout, cabut sesi lain saat ganti sandi, pekerja membuang yang kedaluwarsa).
- **Invarian buku mutasi.** M1: trigger `c_terapkan_mutasi` (SECURITY DEFINER, `search_path = gb, pg_temp`) menjaga `saldo_lot` di transaksi yang sama; `gb_app` tidak punya hak tulis ke `saldo_lot`. M2: `CHECK (jumlah >= 0)` untuk semua lokasi termasuk `DP` (galat 23514 `saldo_lot_tidak_negatif` → `STOK_KURANG` di aplikasi). M3: FK bertipe `(dokumen_uuid, jenis_dokumen) → dokumen(uuid, jenis)`. M5: FK `(jenis_dokumen, jenis_mutasi) → jenis_dokumen_mutasi`. M6: constraint trigger `m6_seimbang` DEFERRABLE INITIALLY DEFERRED (dicek saat COMMIT). M7: FK `(lot_id, bahan_id) → lot`. Pembalik mutasi: trigger `b_periksa_pembalik` (sejenis, lot/lokasi/bahan/kiriman sama, jumlah berlawanan, dari dokumen pembalik dokumen asal), `membalik_mutasi_id` UNIQUE. Baris `DP` wajib `kiriman_uuid`.
- **Dokumen.** Nomor unik per `(pengirim, epoch_pengirim, jenis)` kecuali bertanda `nomor_ganda`; satu pembalik per dokumen; pembalik sejenis (FK `(membalik_uuid, jenis)`); tanda ∈ daftar 2.0 (domain `tanda_t`); override berdua; penyetuju ≠ pembuat; `dibuat_oleh` wajib untuk dokumen buatan GB. Tidak ada indeks unik "satu aktif per induk" (3(e)); simpan → balik → simpan pengganti diuji untuk `terima_retur`.

## Peta jenis ↔ tabel ↔ view

| Jenis (KONTRAK) | Tabel kepala / butir | View terbitan | Mutasi (M5) |
| --- | --- | --- | --- |
| `bahan` | `bahan` / `satuan_konversi` | `terbit_bahan`, `terbit_satuan_konversi` | - |
| `vendor` | `vendor` | `terbit_vendor` | - |
| `harga_standar` | `harga_standar` | `terbit_harga_standar` | - |
| `outlet` | `outlet` | `terbit_outlet` | - |
| `usulan_data` | `usulan_data` | `terbit_usulan_data` | - |
| `permintaan` | `permintaan` / `permintaan_item` | `terbit_permintaan`, `terbit_permintaan_item` | - |
| `keputusan_permintaan` | `keputusan_permintaan` / `_item` | `terbit_keputusan_permintaan`, `_item` | - |
| `kiriman` | `kiriman` / `kiriman_item` | `terbit_kiriman`, `terbit_kiriman_item` | `kirim_keluar`, `dalam_perjalanan` |
| `terima_kiriman` | `terima_kiriman` / `_item` | `terbit_terima_kiriman`, `_item` | `dalam_perjalanan` (−) |
| `retur` | `retur_dok` / `retur_item` | `terbit_retur`, `terbit_retur_item` | - |
| `terima_retur` | `terima_retur` / `_item` | `terbit_terima_retur`, `_item` | `retur_masuk` |
| `po` | `po` / `po_item` | `terbit_po`, `terbit_po_item` | - |
| `penerimaan` | `penerimaan` / `_item` | `terbit_penerimaan`, `_item` | `penerimaan` |
| `breakdown` | `breakdown` / `breakdown_asal`, `breakdown_hasil` | `terbit_breakdown`, `_asal`, `_hasil` | `breakdown_keluar`, `breakdown_masuk` |
| `waste` | `waste` / `waste_item` | `terbit_waste`, `_item` | `waste` |
| `penyesuaian` | `penyesuaian` / `_item` | `terbit_penyesuaian`, `_item` | `penyesuaian` |
| `opname` | `opname` / `opname_item` | `terbit_opname`, `_item` | `opname_adj` |
| `saldo_awal` | `saldo_awal` / `_item` | `terbit_saldo_awal`, `_item` | `saldo_awal` |
| `verifikasi_selisih` | `verifikasi_selisih` / `_item` | `terbit_verifikasi_selisih`, `_item` | `dalam_perjalanan` (diterima), `penyesuaian` (tulis lepas) [ADR] |
| `keluar_manual` | `keluar_manual` / `_item` | `terbit_keluar_manual`, `_item` | `kirim_keluar` |
| `ringkasan_harian` | `ringkasan_harian` (tabel operasi, bukan baris `dokumen`) | `terbit_ringkasan_harian` | - |
| `tanda_batas` | berkas bucket, bukan tabel | - | - |

Lainnya: `terbit_id_bahan`, `terbit_id_vendor`, `terbit_id_outlet`, `terbit_satuan`, `terbit_lokasi_gudang`, `terbit_zona`, `terbit_par_gudang`, `terbit_batas_persetujuan`, `terbit_porsi_breakdown`, `terbit_buku_mutasi`, `terbit_lot`, `terbit_periode_stok`, `terbit_kunci_stok`, `terbit_berkas`, `terbit_epoch` (`epoch_pemulihan`), `terbit_detak`, `terbit_status` (`riwayat_status` tanpa `oleh`), `terbit_versi`. View dokumen menggabungkan `dokumen` (kolom baku) dengan tabel kepala; `xid8`/`nomor_baris` diambil dari tabel kepala/butir. Tidak diterbitkan: `saldo_lot`, `sisa_dp`, `nomor_diterima`, `peran_aktif`, tabel jalur/operasi lain.

## Keputusan dan celah

Keputusan (penyimpangan kecil atau tafsiran atas GB-RINCI; pilihan paling sederhana):

1. **`saldo_lot` diperbarui trigger AFTER INSERT pada `buku_mutasi`** (fungsi `terapkan_mutasi`), bukan dipanggil fungsi simpan. Tulisannya: sisip baris nol `ON CONFLICT DO NOTHING`, lalu `UPDATE ... SET jumlah = jumlah + delta`. `INSERT ... ON CONFLICT DO UPDATE` (2.2) tidak dipakai karena PostgreSQL menilai CHECK `jumlah >= 0` pada baris sisipan sebelum konflik, sehingga delta negatif selalu gagal.
2. **M5 sebagai tabel acuan + FK** (`jenis_dokumen_mutasi`), bukan CHECK; isinya sama dengan `M5` di `@sti/kontrak-dokumen` (diuji).
3. **`lot.asal_jenis`** ditambahkan agar FK `(asal_dokumen_uuid, asal_jenis) → dokumen(uuid, jenis)` menegakkan jenis asal lot.
4. **`dokumen.jenis`** = KONTRAK 1.1 + 1.3 tanpa `ringkasan_harian` (tabel operasi 2.6) dan `tanda_batas` (berkas).
5. **Kolom rujukan induk** (`permintaan_uuid`, `keputusan_uuid`, `kiriman_uuid`, `retur_uuid`, `po_uuid`, `rujukan_uuid`, `usulan_uuid`, `opname_uuid`) ber-FK ke `dokumen(uuid)` tanpa jenis; FK bertipe hanya untuk tabel kepala, pembalik, lot asal, dan buku mutasi. Pengecualian FK: `kotak_masuk.dokumen_uuid` (dokumen belum ada selama `menunggu_asal`), `retur_dok.rujukan_kiriman`, `retur_item.lot_dilaporkan` (informatif dari POS).
6. **Butir intake** (`permintaan_item`, `terima_kiriman_item`, `retur_item`): `bahan_id` boleh null dengan `bahan_dilaporkan` (intake tidak pernah menolak bahan tak dikenal); `retur_item` diberi `jumlah_asal` dan `satuan_id` (isi 5.a memuat `jumlah`, `satuan_id`) dan `jumlah_dasar` null bila konversi gagal.
7. **`verifikasi_selisih_item.lot_id`** boleh null hanya untuk `lebih_dicatat` (kelebihan per bahan, tanpa lot).
8. **`penerimaan`**: `jatuh_tempo` dan `termin_hari` tepat salah satu (`num_nonnulls = 1`).
9. **`opname_item.adj`** kolom GENERATED (`fisik − saldo_saat_setuju`).
10. **M6** ditegakkan constraint trigger tertunda; untuk dokumen pembalik `breakdown` tandanya berlawanan (Σ = +susut).
11. **Domain `tanda_t`** untuk daftar tanda (CHECK tanpa fungsi, sehingga `gb_app` tidak butuh EXECUTE).
12. **`isi_terbitan` SECURITY DEFINER** agar `gb_app` tidak punya hak pada `nomor_baris_seq` (tidak bisa memajukan sekuens sendiri). Fungsi SECURITY DEFINER hanya `isi_terbitan` dan `terapkan_mutasi`, keduanya `SET search_path = gb, pg_temp`. Tidak ada fungsi `gb` yang bisa dieksekusi PUBLIC/`gb_app`.
13. **View terbitan juga membuang `dibuat_oleh`, `disetujui_oleh`, `override_oleh`** (data pengguna), lebih ketat dari 2.7; `override_alasan` dan `versi_inti` tetap ada. `terbit_versi` tidak punya `xid8`/`nomor_baris` (tanpa tabel sumber).
14. **`gb_app` hanya SELECT** pada `epoch_pemulihan` (epoch dinaikkan prosedur pulih dengan peran pemilik), `saldo_lot`, `peran`, `jenis_dokumen_mutasi`.
15. **`gb_app` dan `pembaca_terbitan` = peran grup NOLOGIN.** Peran login bernama netral dibuat `infra/` sebagai anggota; migrasi tidak membuat login.
16. **`detak`** berpartisi RANGE harian dengan partisi `DEFAULT`; partisi harian dibuat `gb.buat_partisi_detak(hari)` oleh pemilik skema; retensi = `DROP TABLE` partisi [ADR].
17. **`batas_persetujuan.nilai`** bigint (Rupiah atau hari, menurut `kode`); `peran` memuat `SYS`.
18. **`dokumen`**: CHECK penyetuju ≠ pembuat (3(g)); `dibuat_oleh` wajib bila `pengirim = 'gb'`.
19. **`gb.migrasi_terpasang`** dibuat pelari di skema `gb` (tanpa hak untuk peran aplikasi).
20. **`hash_isi`** (paket `kontrak-dokumen`): objek bisnis = field amplop tanpa `versi_kontrak` + field `isi` yang dikenal; `versi_kontrak` hanya memilih daftar field, sehingga kirim ulang dengan versi minor lebih baru tidak memicu `KONFLIK_ISI`. Kuantitas dikirim sebagai string desimal, Rupiah sebagai string integer.

Celah (belum ditegakkan basis data; milik fungsi simpan fase berikut atau ADR):

- `lokasi_id`, `zona_id`, `satuan_id`, `satuan_dasar`, `zona_default`, `pengguna_gb.lokasi_id` tidak ber-FK: data induk Ver ber-PK `(id, versi)` tanpa tabel identitas. Diperiksa aplikasi.
- Kedaluwarsa wajib bila `berkedaluwarsa`, Σ porsi = 1, saldo tersedia (lot kedaluwarsa dikecualikan), kunci stok/override, persetujuan dan level R9/R10, kunci induk `FOR UPDATE`, FEFO, faktur ganda, satu keputusan/terima aktif: logika fungsi simpan (bukan CHECK).
- M4 (pembalik menunggu di `kotak_masuk`) dan M8 (Σ diterapkan ≤ dikirim; sisa DP = 0 setelah Terverifikasi) hanya sebagian di basis data (DP tidak pernah negatif); sisanya uji properti dan pekerja harian.
- `nomor_diterima`: tanpa baris `epoch_mitra`, setiap epoch dihitung terhadap epochnya sendiri.
- Fixture belum memuat transaksi H0-H+1 (tugas 14b) dan baris `kotak_keluar` untuk penerbitan data induk.

## PGlite vs PostgreSQL asli

Uji memakai `@electric-sql/pglite` 0.5.15 (PostgreSQL 18.6 WASM, satu koneksi, superuser `postgres`). Yang **teruji** di PGlite: trigger `ENABLE ALWAYS` (`tgenabled = 'A'`) dan penimpaan `xid8` termasuk di `session_replication_role = replica`; `SET ROLE gb_app` / `pembaca_terbitan` dengan galat 42501; GRANT UPDATE tingkat kolom; trigger TRUNCATE; constraint trigger tertunda; partisi + trigger turunan; `pg_current_xact_id()`; reloptions view; `pg_proc.proconfig`; paritas pembulatan `numeric(18,3)`.

Yang **tidak bisa diuji** di PGlite dan wajib diuji ulang di PostgreSQL asli (sandbox SB3, "PG = P"):

- Konkurensi: uji balapan 4.8 (dua keputusan, kirim vs koreksi, batal PO vs penerimaan, dua kiriman berebut lot, dua pembalik, verifikasi vs terima telat), 50 tx paralel pada `penghitung_nomor` (9.4 baris 4; di PGlite hanya urutan berurutan dengan rollback), urutan kunci dan deadlock 40P01, `pg_advisory_xact_lock` di `token_mitra`. PGlite hanya punya satu koneksi.
- Peran login nyata dan hak koneksi (CONNECT, `pg_hba`), proses menolak start sebagai pemilik/superuser (kriteria 5), peran pemilik skema yang bukan superuser (di PGlite semua migrasi berjalan sebagai superuser, sehingga kepemilikan fungsi SECURITY DEFINER = superuser).
- Replika log-shipping, `pg_snapshot_xmin(pg_current_snapshot())` di standby, arsip WAL, epoch setelah PITR.
- PostgreSQL 15 sendiri: SQL hanya memakai fitur ≤ 15 (`xid8`/`pg_current_xact_id` 13+, trigger baris pada tabel berpartisi 13+, `security_invoker` 15+), tetapi uji berjalan di mesin 18.6; menjalankannya di 15 belum dilakukan.
- Zona waktu `Asia/Jakarta` di `buat_partisi_detak` tidak diuji.

Tidak ada uji yang ditandai `skip`.

## Fase 2: lapisan layanan (catatan)

Layanan TypeScript ada di `products/gb/src/layanan/` (tanpa HTTP) dan titik sambung R1-R17 di `products/gb/src/rumus/` (stub `[contoh]`, uji hanya mengunci invarian). Semua uji layanan (`products/gb/test/layanan/`) berjalan sebagai `gb_app` (`SET ROLE`), sehingga hak minimum 0008 ikut teruji; fixture dan prosedur pulih memakai pemilik skema. **Tidak ada migrasi yang diubah atau ditambah**: layanan tidak menemukan cacat SQL yang menuntut perubahan.

Keputusan (lanjutan):

21. **Kunci induk dan saldo = `pg_advisory_xact_lock(hashtextextended(label, 0))`, bukan `SELECT ... FOR UPDATE`.** `FOR UPDATE` butuh hak UPDATE pada tabel; `gb_app` sengaja tidak punya UPDATE di tabel hanya-tambah, dan menambah GRANT UPDATE sekolom hanya untuk mengunci melemahkan lapis pertama. Label `dokumen:<uuid>` (urut uuid), lalu `saldo:<lokasi>|<lot>` (urut lokasi, lot), lalu `UPDATE penghitung_nomor` (4.8). Baris `saldo_lot` tetap dikunci baris oleh trigger `terapkan_mutasi`; mutasi disisipkan urut `(lokasi_id, lot_id)`.
22. **Status = `riwayat_status`** (termasuk status turunan SYS: PO Diterima sebagian/Selesai, kiriman Dikirim/Terlambat/Diterima/Ada selisih/Terverifikasi, permintaan Dalam kiriman/Selesai), ditulis hanya bila berubah. Keadaan sebelum dokumen (opname Dibuka/Dihitung, saldo_awal Diajukan) di `draf`; dokumen `opname`/`saldo_awal` dibuat saat Disetujui dengan uuid = `draf_id`.
23. **Pembalik generik** menyalin kepala + butir asal (daftar kolom dari katalog, tanpa `xid8`/`nomor_baris`/kolom generated) dan membalik setiap mutasi asal (`membalik_mutasi_id`, `nilai_rp` negatif), tanggal hari ini, periode berjalan; payload `kotak_keluar` asal dipakai ulang sehingga pembalik dokumen terbitan selalu terbit. Pembalik dari POS memakai jalur yang sama dengan uuid/nomor/epoch pengirim.
24. **Idempotensi web 3(c)** memakai `audit_log` baris "diizinkan" (objek = uuid dokumen, `detail.hash` = sha256 kanonik masukan, `detail.hasil` = respons pertama); uuid dokumen yang sudah ada tanpa baris audit → `KONFLIK_ISI`.
25. **Antrean KG** = baris `pekerjaan` jenis `antrean_kg` (`isi.sebab`: `nomor_ganda`, `efek_gagal`, `kelebihan`, `kiriman_dibalik`, `pembalik_stok_kurang`, `pembalik_tertunda`, `intake_bertanda`, `versi_ganda_outlet`, `pembatalan_*`). Pembalik yang membuat saldo < 0: tx dibatalkan `STOK_KURANG`, antrean ditulis bersama audit di tx terpisah.
26. **Pemulihan** ditandai baris `draf` jenis `pemulihan` (uuid tetap) berstatus `berjalan` → intake `503 PEMULIHAN`; isi menyimpan `nomor_awal_epoch` GB yang dikirim pengantar sebagai `X-Nomor-Awal-Epoch`. Penghitung dimajukan ke max(penghitung, tanda_batas, nomor dilaporkan POS) sehingga nomor berikut = max + 1.
27. **Lot baru** ber-uuid turunan deterministik `(uuid dokumen, 'lot', baris)`; koreksi faktur memakai ulang `lot_id` asal per baris (bahan sama). Hash emas (`test/layanan/bantu.ts`) mengganti lot dengan `kode_lot`.
28. **`tanda` larik**: PGlite menyerialkan larik JS kosong sebagai `""`; layanan mengirim literal `text[]` (`teksArray`).

Celah fase 2 (belum ditegakkan; untuk fase berikut/ADR):

- **Efek intake gagal untuk `terima_kiriman`**: dokumen disimpan tanpa mutasi dengan `jumlah_diterapkan = 0` dan `jumlah_kelebihan = jumlah_diterima` (CHECK `terima_kiriman_item_seimbang`), sehingga tanda `kelebihan` ikut muncul; penyelesaian lewat antrean KG belum dirancang.
- **R5b bergantung urutan kedatangan** bila satu kiriman menerima lebih dari satu `terima_kiriman` non-pembalik: pembagian per lot berbeda menurut urutan (Σ per bahan sama). G-S22 memakai satu terima (+ pembalik) per kiriman; emas di-rebase saat R5b final (`lot_id` dari POS, 6b).
- **Butir permintaan bahan tak dikenal** tidak bisa masuk `keputusan_permintaan_item` (`bahan_id` NOT NULL FK); keputusan melewatinya (setara tolak) tanpa baris.
- **Pembalik intake dengan rujukan asing** (jenis/pengirim lain, asal sudah dibalik) disimpan tanpa `membalik_uuid` (FK sejenis) bertanda `rujukan_asing`.
- Belum ada: HTTP/token/`401`/`413`, serializer saring kolom nilai SG, impor data induk, laporan (tugas 27), pekerja rekonsiliasi M1/M8 harian dan unggah foto tertunda (tugas 28; hanya `tandaiTerlambat`), layar (25, 30), fixture 6a (14b), `GET nomor-terakhir` GB untuk POS (hanya `nomor_diterima` dalam respons intake).
- Pemeriksaan `pengguna_gb.lokasi_id` hanya bila objek membawa lokasi (gudang tunggal `GB-01`).

### Uji yang tidak bisa dijalankan paralel di PGlite

PGlite satu koneksi, sehingga semua balapan 4.8 diuji **berurutan** (yang kedua melihat hasil yang pertama): dua keputusan satu permintaan (G-S31 → `STATUS_TIDAK_SAH`), kirim vs koreksi keputusan, batal PO vs penerimaan (dua arah), dua kiriman berebut lot (kirim sebisanya lalu `STOK_KURANG`), dua pembalik (`SUDAH_DIBALIK`), verifikasi vs terima telat (G-S32, M8). Urutan perolehan kunci dalam satu tx diuji lewat pelacak `Konteks.lacakKunci` (induk urut uuid → saldo urut lokasi/lot → penghitung). Yang wajib diuji ulang di PostgreSQL asli dengan dua koneksi dan penghalang: pemblokiran nyata advisory lock, deadlock 40P01 + ulang sekali (`jalankan`) → `COBA_LAGI`, dan 50 tx paralel penghitung. Tidak ada uji yang di-`skip`.

## Catatan klaster (ditemukan di PostgreSQL asli)

Klaster PostgreSQL untuk GB **wajib UTF8** (`initdb --encoding=UTF8 --locale=C`). Bawaan Windows (WIN1252) membuat migrasi gagal karena ada karakter non-ASCII di SQL. Uji `pnpm test:pg` (di `products/gb`) memakai `embedded-postgres` dengan `--encoding=UTF8`. Bukti di PostgreSQL 18.7 asli: `FOR UPDATE` ditolak untuk `gb_app` (42501), kunci advisory bernama berurutan tanpa deadlock, penghitung nomor 40 transaksi paralel tanpa bolong. Lihat `docs/modul/GB-STATUS.md`.
