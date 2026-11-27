# RANCANGAN V2

Status: **draf menunggu persetujuan manusia.** Tanpa kode. "V2" = dokumen ini (`docs/RANCANGAN-V2.md`), versi kedua rancangan setelah analisis celah; urutan bangunnya (bagian 8) menggantikan roadmap blueprint (B:579-588) dan berbeda darinya di dua hal: replay sebelum pilot dan akuntansi paralel dengan stok. Isi blueprint tidak disalin; rujukan `B:NNN` ke nomor baris BLUEPRINT.md di commit `eb0c9e4` (715 baris, sebelum catatan penyelarasan), "DASAR D#" ke bagian DASAR.md, `T#` dan "D2 no. N" ke CELAH.md, `P#` ke DESAIN-DARI-DASAR.md, `K#` ke jawaban pengguna di DECISIONS.md.

Keputusan D2 CELAH.md diterima, kecuali no. 1, 7, dan 9 (menunggu konfirmasi, bagian 10). Jawaban pengguna K1-K30 diterima sesuai DECISIONS.md (K1, K11-K14 tanpa pembahasan khusus di sini); yang berbeda dari D2 atau blueprint dicatat di bagian 7.

---

## 1. Aturan tetap (dibuat bisa diuji)

| No | Aturan | Penegakan dan uji (rinci di bagian 11, Langkah 0) |
| --- | --- | --- |
| I1 | Tiga produk saja: **POS** (kasir, shift, kas, stok outlet WR, QR meja), **GB** (Gudang Besar, dulu "Gudang Utama"), **AKT** (Akuntansi). Backoffice pusat (B:43) dibubarkan. Layanan luar (penyimpanan berkas, pemantau, MDM, gateway) bukan produk. | Uji katalog: skema aplikasi persis `pos` dan `gb` (klaster-1) dan `akt` (klaster-2), di luar skema sistem dan skema ORM; tidak ada tabel milik bersama. |
| I2 | Hanya AKT yang boleh membaca data POS dan GB. POS dan GB tidak membaca data satu sama lain; keduanya hanya mengirim dokumen lewat HTTP intake milik penerima. | Peran database POS tidak punya hak apa pun ke skema `gb` dan sebaliknya. Matriks hak memakai peran aplikasi asli. |
| I3 | POS dan GB tidak membaca, memanggil, atau menunggu AKT, langsung maupun tidak langsung. | **(a)** Kode dan perilaku produk (`products/pos`, `products/gb`, `packages/`, migrasi POS/GB) tidak punya pengetahuan tentang AKT; yang ada hanya "kontrak terbitan" generik. Konfigurasi akses di `infra/` milik operasi, bernama netral, diuji perilakunya (kriteria 3, 4); **(b)** peran POS/GB tidak punya hak ke klaster AKT, dan VPS-1 tidak menerima koneksi masuk dari VPS-2 sama sekali (AKT membaca replika; replika dibangun dari base backup dan arsip WAL di bucket, 4.3); **(c)** perilaku POS/GB tidak berubah saat AKT mati, lambat, rusak, dirilis, atau dimigrasi (kriteria 9, 10); **(d)** AKT hanya membaca, tidak pernah menulis ke POS/GB. Gerbang jadwal pilot tidak menunggu aturan posting dan jurnal AKT (5.4); pembaca AKT dibangun di Langkah 0. |

Arah: data mengalir **dari POS dan GB ke AKT**; AKT hanya membaca. Tidak ada aliran dari AKT ke POS/GB: tidak untuk koreksi, kunci periode, status terjurnal, pemetaan akun, login, maupun notifikasi. Satu-satunya hubungan lain adalah proses manusia (rekomendasi harga standar dari akuntan ke admin GB; memberi tahu outlet tentang temuan akuntan).

---

## 2. Bentuk sistem

```
 Tablet (n) --dokumen naik / data POS turun--> POS --HTTP intake (dua arah)--> GB      [VPS-1, klaster-1]
                                                 \_______ arsip WAL (ke bucket sendiri) ______
                                                                                              \
                                                    replika log-shipping (baca-saja) --> AKT  [VPS-2: replika + klaster-2]
```

- **Dua VPS Jakarta.** VPS-1: klaster-1 PostgreSQL (`pos`, `gb`), proses server pos dan gb. VPS-2: **replika log-shipping baca-saja** dari klaster-1 (memutar arsip WAL dari bucket, tanpa koneksi ke VPS-1 dan tanpa slot replikasi; dibangun dari base backup harian di bucket), klaster-2 PostgreSQL (`akt`, disk dan cadangan sendiri), dan proses server akt. AKT membaca replika, menyalin ke klaster-2, dan menjurnal di sana. Kueri berat AKT hanya memakai sumber daya VPS-2; satu-satunya yang dibaca VPS-2 dari sisi VPS-1 adalah base backup harian dan arsip WAL di bucket (dibaca `restore_command` replika; memang dibutuhkan untuk PITR), ditambah berkas bucket produk dan prefiks `epoch/` yang dibaca AKT; semuanya lewat bucket, bukan koneksi.
- Satu repositori, **tiga alur CI/rilis terpisah**; tiap produk = satu proses server dan pekerjanya; tiga web UI terpisah; satu aplikasi tablet; halaman QR dilayani proses POS dengan pembatas laju.
- Paket pustaka: `kontrak-dokumen` (bentuk dokumen, berversi, hanya-tambah), `inti` (uang integer, tanggal bisnis, konversi satuan, **mesin harga**; versinya dicap di dokumen), `ui`. Dimiliki Dev-A (CODEOWNERS), diterbitkan sebagai versi (registry privat atau tag), lockfile per produk; AKT tidak boleh membutuhkan perubahan paket untuk rilis; tiap perubahan paket menjalankan seluruh uji POS.
- Pekerjaan latar: satu tabel pekerjaan per skema, pekerja di prosesnya sendiri (tanpa Redis); pekerja tidak menahan transaksi database saat memanggil HTTP. Penyimpanan berkas S3-kompatibel: bucket dan kredensial terpisah per produk; AKT menarik berkas bucket produk (kecuali prefiks `tanda-batas/`) dan prefiks `epoch/` ke penyimpanannya sendiri dengan kredensial baca-saja dan laju dibatasi; arsip WAL hanya dibaca `restore_command` milik `infra/`.

---

## 3. Pemilik data

Tabel rinci mengikuti ERD (B:322-413) tanpa tabel "Bersama", reservasi, dan permintaan koreksi (bagian 6).

| Pemilik | Data induk | Data transaksi |
| --- | --- | --- |
| POS | outlet dan WR (kolom `badan_usaha`/pemilik sejak awal, K2), menu, varian, pilihan tambahan, resep porsi dan batch, **bahan setengah jadi dengan harga standar per periode**, harga jual (berlaku sejak), pajak, metode bayar, meja, pelanggan, promosi, kategori kas keluar, bahan kunci per outlet, jatah pemakaian, batas persetujuan outlet, pengguna dan peran POS | pesanan, bayar, shift, kas, void, waste, hitung sampel, produksi di outlet, buku mutasi stok WR, permintaan ke GB, PO outlet |
| GB | bahan baku dan kemasan (SKU, satuan, konversi), vendor, harga standar (berversi), lokasi GB, par gudang, batas persetujuan gudang, pengguna dan peran GB | PO, penerimaan, buku mutasi stok gudang, kiriman, retur, **breakdown (satu-satunya pengolahan di gudang)**, opname, waste gudang |
| AKT | bagan akun, pemetaan akun, periode 26-25, pengguna dan peran AKT | salinan baca dokumen, jurnal, hutang/piutang, bank, biaya, aset tetap, catatan akuntan |

GB → POS menerbitkan dokumen `bahan`, `vendor`, harga standar efektif; POS → GB: `outlet`, `usulan_data`. Semua data induk di kontrak terbitan berbentuk **versi hanya-tambah** (perubahan dan nonaktif = versi baru). Bahan atau vendor nonaktif ditolak di layar dokumen baru dan ditandai di server (dokumen tablet yang sah tidak pernah ditolak). Menu dengan bahan yang usulannya belum disetujui boleh dijual "tanpa resep" (stok tidak dipotong); AKT menampilkan daftarnya karena HPP-nya nol. **Kunci stok** setelah opname (B:481), kalender opname tanggal 25, dan periode stok dimiliki POS dan GB sendiri, terpisah dari periode 26-25 milik AKT; kunci hanya untuk penyesuaian manual. Kontrak terbitan tidak memuat hash PIN dan data pribadi pelanggan (diuji).

---

## 4. Mekanisme

1. **Dokumen**: satu kejadian bisnis, bernomor, tidak diubah atau dihapus; koreksi = dokumen pembalik (P3); pembalik yang tiba lebih dulu disimpan dan berlaku setelah asalnya tiba. Peran aplikasi tidak punya UPDATE, DELETE, TRUNCATE pada tabel dokumen. `kotak_keluar`/`kotak_masuk` bukan tabel dokumen. **Intake tidak pernah menolak dokumen karena tanggal atau kunci**: dokumen telat diterima dan ditandai, efeknya masuk periode stok berikut.
2. **POS ↔ GB**: pengirim menulis dokumen dan `kotak_keluar` dalam satu transaksi; pengantar milik pengirim memanggil **HTTP intake** penerima, idempoten, diulang tanpa batas. Intake penerima juga menyebut **nomor terakhir diterima per pengirim per jenis** (sekuens per jenis); pengantar merekonsiliasi dan mengirim ulang dokumen yang lebih baru, sehingga pemulihan satu skema (POS atau GB) tidak menghilangkan dokumen dari sisi lain. Tanpa hak database lintas skema, tanpa broker.
3. **Kontrak terbitan dan replika**: view baca-saja generik per skema POS dan GB (dokumen, buku mutasi append-only, data induk berversi) dengan peran baca generik `pembaca_terbitan`; hak dibuat oleh migrasi POS/GB. AKT membaca view itu **di replika VPS-2**. Isi kontrak: dokumen, buku mutasi, data induk berversi, **epoch pemulihan**, `ringkasan_harian`, dan **detak** (baris sintetis tiap 10 detik untuk mengukur lag); rinci di `docs/modul/KONTRAK.md`. Peran login pembaca dibuat oleh `infra/` di klaster-1 (peran ikut direplikasi; AKT tidak menulis ke klaster-1). Parameter ditetapkan di ADR: `archive_timeout` [usulan 60 detik], `wal_retrieve_retry_interval`, `max_standby_archive_delay` [usulan 5 menit]; parameter replika (`max_connections`, `max_worker_processes`, `max_locks_per_transaction`) minimal sama dengan primary; lag diukur dari detak, bukan dari waktu pemutaran terakhir. Biaya WAL (segmen ditutup paksa tiap `archive_timeout`, berkas tetap penuh) dikendalikan dengan kompresi di `archive_command`, retensi arsip dan base backup; di sandbox `wal_segment_size` kecil dan `pg_switch_wal()` per skenario. Replika adalah salinan baca, **bukan cadangan** (ia ikut memutar DROP dan migrasi salah) dan **tidak dipromosikan menjadi server POS** (itu penyimpangan I3 yang butuh keputusan Richard). `restore_command` dan kredensialnya milik `infra/` dan dipakai proses PostgreSQL replika saja; proses AKT hanya memegang koneksi `pembaca_terbitan` ke replika dan akses baca bucket berkas. Superuser VPS-2 dapat melihat seluruh data klaster-1 (termasuk hash PIN di tabel dasar): batas kepercayaan yang diterima. Tidak ada pooler, penjaga, atau batas sesi pembaca di VPS-1 karena tidak ada pembaca di VPS-1. Di replika, konflik pemutaran ulang dapat membatalkan kueri AKT; AKT memakai batch kecil dan mengulang. Migrasi POS memakai `lock_timeout` kecil dengan percobaan ulang berjeda acak.
4. **AKT menarik**: tiap baris terbitan memuat `xid8` transaksi penyisip, diisi **trigger BEFORE INSERT `ENABLE ALWAYS` yang selalu menimpa nilai**, dan `nomor_baris` dari satu sekuens per skema; keduanya diindeks `(xid8, nomor_baris)`. Kursor AKT = `(xid8, nomor_baris)`; AKT hanya membaca baris dengan xid di bawah `pg_snapshot_xmin(pg_current_snapshot())` (fungsi ini dibuktikan di replika, kriteria 8; xmin dan SELECT memakai snapshot yang sama: satu pernyataan atau REPEATABLE READ), boleh berhenti di tengah satu xid. Transaksi penulis yang lama hanya menunda AKT. Duplikat dibuang berdasarkan UUID dokumen. **Epoch pemulihan** adalah penghitung monoton yang **dinaikkan prosedur pulih klaster-1** (PITR atau pemulihan skema, yaitu data mundur) sebelum intake dibuka. **Pembangunan ulang replika saja tidak menaikkan epoch** dan tidak menyentuh klaster-1 atau tablet; kursor AKT melanjutkan. Bila epoch berubah: replika dibangun ulang dari base backup baru (PITR membuat timeline baru), kursor AKT direset dengan penghapusan duplikat UUID, AKT mencocokkan ulang salinan per hari bisnis dan membalik jurnal dokumen yang hilang, dan tablet melakukan sinkron penuh data turun. Epoch juga ditulis sebagai berkas kecil di prefiks `epoch/` bucket produk yang boleh dibaca AKT, karena replika yang tertinggal di timeline lama tidak melihat kenaikannya. Semua laporan AKT berjalan dari salinannya di klaster-2.
5. **Dokumen hilang**: tablet→POS memakai nomor urut per perangkat (POS melaporkan nomor bolong). POS dan GB menerbitkan `ringkasan_harian` per hari bisnis setelah hari ditutup + jeda; dokumen telat → versi baru; AKT mencocokkan versi terbaru. Selain itu POS dan GB **menyimpan sendiri tanda batas** (nomor dokumen terakhir per jenis dan ringkasan) di bucket masing-masing (prefiks `tanda-batas/`, tidak bisa dibaca AKT) tiap beberapa menit; prosedur pulih membandingkan klaster hasil pulih dengan tanda batas itu, tanpa bergantung pada AKT.
6. **Waktu dan uang**: uang integer Rupiah; UTC, tampil WIB; cut-off hari penjualan (B:482). PostgreSQL ≥ 15, versi tepatnya di ADR Langkah 0.

---

## 5. Perilaku

**Diterima dari CELAH.md tanpa diulang:** T2, T3, T4, T5, T7 (cetak tiket; layar dapur di 5.7), T8, T13, T14, T15, T17, T18, T19, T21, T23 dan D2 no. 3, 6, 8, 10 (sesuai K). Stok minus boleh; FEFO paling dekat kedaluwarsa; PPh ditunda. **D2 no. 5 diganti K23**: QR meja dan QRIS dinamis masuk pilot. Penyimpangan dan tambahan:

### 5.1 Tablet dan sinkronisasi (menggantikan usulan T1)
- Satu tablet = satu laci = satu shift aktif; tablet tambahan untuk melayani pesanan ditunda (B:588). Tiap outlet punya **tablet cadangan** yang menyala, sinkron harian, diperbarui lewat MDM; status "cadangan siap" tampil di web POS (K27).
- **Tutup paksa shift** oleh supervisor (PIN + alasan, berlaku offline) di tablet pengganti: wajib hitung kas buta; hasilnya menjadi penutup shift lama (selisih dicatat) dan modal shift baru. Prosedur tertulis: supervisor menyita atau mematikan tablet lama; tablet yang aplikasinya dibuka ulang setelah kehilangan kontak > 4 jam [usulan] meminta PIN supervisor sebelum melanjutkan shift; saat sinkron berikut menerima status "ditinggalkan", tablet lama mengunci shift-nya dan dokumennya yang menyusul masuk sebagai penyesuaian bertanda tanpa membuka ulang ACC. Bill terbuka yang hanya ada di tablet mati: dicetak ulang dari server bila sempat sinkron, bila tidak dicatat ulang manual. Tablet hilang/dicuri: token perangkat dan PIN dicabut dari web POS (K28).
- Tablet menyimpan dokumen yang sudah terkirim 7 hari; tiap sinkron server menyebut nomor urut terakhir per perangkat dan tablet mengirim ulang dari situ. Status QRIS diambil ulang dari gateway setelah pemulihan.
- Aplikasi tidak bisa mencegah hapus data/reset dari pengaturan Android. Perangkat diasumsikan terkelola dengan mode kiosk (K26); bukti per model di kriteria 15, daftar modelnya prasyarat (bagian 10). SQLite terenkripsi (kunci di keystore); tablet rusak tidak bisa diselamatkan lewat berkas. Sinkron latar harus lolos Doze/hemat baterai (diuji).
- Kirim tiap kejadian; layar menampilkan umur antrean tertua; > 15 menit peringatan keras. PIN: hash lambat, percobaan dibatasi, dicek lokal.
- Jam: selisih tablet-server dihitung tiap sinkron untuk tanggal bisnis; > 5 menit peringatan dan tanda pada shift; > 15 menit peringatan ke supervisor. **Tidak pernah menahan penjualan atau pembukaan shift.**
- Versi: intake menerima semua versi dokumen yang pernah dirilis. Batas versi hanya peringatan (shift dibuka tanpa PIN, dengan tanda dan peringatan ke supervisor). **Tiap aturan, promo, atau menu di data turun membawa versi mesin harga minimum**; tablet dengan mesin lebih lama menonaktifkan aturan/menu itu dengan pesan yang terlihat, bukan menghitung tanpa aturan tersebut.
- Struk bernomor per perangkat; tutup shift mencetak ringkasan (jumlah dokumen dan total) yang dicocokkan POS setelah sinkron.

### 5.2 Stok, produksi outlet, dan QR
- Bahan kritis yang diblokir bisa dibuka paksa dengan PIN supervisor. Menu hanya diberi peringatan saat stok 0; blokir keras hanya untuk bahan yang ditandai kritis (K8). Bahan kunci: 20-30 per outlet dipilih owner dan kepala gudang; sistem mengambil acak 5-10 tiap shift (K7); penyesuaian hitung sampel langsung mengubah stok dan menunggu persetujuan bila di atas batas.
- **Produksi di outlet** (K6): resep batch dikerjakan di WR lewat dokumen `produksi_outlet` (dibuat di tablet atau web POS, tercatat di shift aktif): bahan baku keluar, bahan setengah jadi masuk, hasil aktual. Bahan setengah jadi dinilai dengan **harga standar per periode** (data induk POS, ditinjau akuntan tiap periode, B:299), bukan cap per dokumen; setengah jadi dari setengah jadi lain juga memakai harga standarnya. Selisih antara biaya bahan baku (harga standar efektif GB) dan nilai setengah jadi masuk dicatat AKT ke akun "Selisih produksi".
- **QR meja dan QRIS dinamis (K23)**: halaman QR, adaptor QRIS, dan webhook pembayaran di server POS (Langkah 2a); tablet penerima menerima pesanan QR dan memberi tanda "diterima" (Langkah 4a). Tablet penerima ditetapkan per outlet, pesanan tercatat di shift aktifnya; halaman QR dibatasi laju. Tanpa tanda terima dalam N menit pesanan muncul di dasbor supervisor dan halaman QR menampilkan "belum diterima outlet" dengan jalur refund; QR "tidak melayani" bila tak ada tablet outlet online 2 menit terakhir.
- Alokasi lot FEFO di outlet oleh server dijadwalkan di Langkah 6b; sebelum itu outlet mencatat per bahan.

### 5.3 Akuntansi (menggantikan usulan T11 dan T16)
- AKT menyalin, memetakan, dan menjurnal; dokumen gagal jurnal masuk antrean "perlu diperbaiki" di AKT. Akrual, laporan kas diturunkan (K15); HPP harian dari pemakaian stok, plus food cost per menu (K16), **dinilai dengan harga standar efektif pada waktu kejadian** dari kontrak terbitan (bahan baku: harga GB; setengah jadi: harga standar POS); cap harga di dokumen POS hanya informatif. Dokumen untuk periode tertutup diposting AKT ke periode terbuka dengan penanda (B:52).
- Koreksi akuntan = jurnal pembalik + catatan akuntan di AKT; memberi tahu outlet adalah proses manusia.
- Harga standar diubah di GB (bahan baku) dan di POS (setengah jadi) atas rekomendasi akuntan. Penilaian ulang: laporan sederhana (saldo × selisih harga efektif), posting manual. Akun selisih: persediaan, waste (K21), produksi, dan breakdown.
- Kiriman gudang→outlet: perpindahan stok pada harga standar, satu jurnal, tanpa margin, tanpa piutang/hutang antar-unit (K17, menunggu konfirmasi). Laba rugi per outlet tanpa alokasi biaya gudang dan pusat (K20). PB1 saja (K18).
- Dasbor owner di AKT hanya angka keuangan; dasbor penjualan ringkas ada di web POS sebelum pilot.
- **Buku resmi**: Excel/Runchise tetap buku resmi sampai Langkah 7; sebelum itu AKT menjurnal outlet pilot sebagai bayangan. Di Langkah 7 AKT menjadi buku resmi pada awal periode 26: outlet yang sudah pindah dari dokumen, yang belum dari impor jurnal ringkasan Runchise dalam format Excel standar dari akuntan internal (K30, B:76, B:590). Stok awal dimasukkan per outlet di POS (opname ulang); hutang dan piutang awal dimasukkan akuntan di AKT.

### 5.4 Replay dan pilot (aturan: replay sebelum pilot)
Ekspor Runchise tidak tersedia (K30): riwayat penjualan **tidak dimigrasi** dan Runchise menjadi arsip baca-saja (mengubah B:605 dan B:587, bagian 7 dan 10). Replay memakai sampel.
- **Sampel replay** dari outlet pilot untuk ≥ 14 hari berturut-turut [usulan]: laporan harian per metode bayar; laporan item/modifier/diskon/void Runchise; struk (cetak/foto). Komposisi: tiap kombinasi tipe pesanan × metode bayar × diskon × modifier yang tercantum di laporan item/modifier atau di daftar yang disetujui Richard punya ≥ 5 struk [usulan]; void dan refund diuji dari laporan void; ≥ 2 hari [usulan] seluruh strukturnya lengkap. Struk transkripsi manual diketik dua kali dan dicocokkan. Pilot tidak dimulai sebelum sampel ada dan replay lulus.
- **Jalur**: Langkah 3 memakai jalur server dan mesin harga `inti`; Langkah 4a mengulang dengan pembangun dokumen tablet *headless* dan harus lulus gerbang penuh. Sebelum pilot dimulai: impor ulang data induk, replay ulang dengan sampel 7 hari terakhir sebelum pilot, dan daftar harga ditandatangani Richard.
- **Gerbang replay**: (i) tiap struk sampel dihitung ulang dari baris item = total struk, tepat sampai rupiah; (ii) harga baris struk = harga jual POS (hasil impor, berlaku sejak) pada tanggal itu; (iii) untuk hari yang seluruh struknya lengkap: total harian per metode bayar = laporan harian Runchise. Selisih sah bila 100% dijelaskan aturan pembulatan/pajak terdokumentasi; selisih tak terjelaskan = gagal. Pemakaian stok dari resep informatif. Jurnal AKT dibandingkan di Langkah 7.
- **Peralihan kanal di outlet pilot**: kode QR meja Runchise dicabut dan diganti kode baru; akun merchant QRIS baru aktif (pengajuan di Langkah 1b); integrasi Runchise ke GoFood/GrabFood diputus di outlet itu (pesanan masuk lewat aplikasi merchant, diinput manual ke POS). Outlet pilot dipilih yang anggota loyaltinya sedikit **dan** porsi delivery kecil (K25, K23).
- **Gerbang pilot** (2-4 minggu, diperpanjang bila belum tercapai): ≥ 14 hari berturut-turut tanpa selisih tak terjelaskan antara laporan web POS dan pembanding independen (settlement QRIS/EDC dari bank/gateway, setoran tunai dihitung fisik, payout platform delivery); selisih kas per shift 100% terjelaskan [ambang usulan, ditetapkan Bu Maya]. Pembandingnya lembar kerja akuntan dari ekspor laporan web POS, bukan AKT. Ringkasan harian ke Runchise dibuat dari laporan web POS dan diinput manual.

### 5.5 Identitas dan operasi
- Pengguna, peran, audit per produk; tanpa SSO (K29). Layar nonaktifkan pengguna di tiap produk untuk owner, daftar periksa offboarding tiga tempat, laporan bulanan "akun aktif" disusun tiap produk untuk dirinya sendiri. Matriks peran lengkap (T18) per produk: ditambah Staf outlet, terima barang vendor, hitung sampel, PO outlet.
- Backup dan pemulihan **per klaster**: klaster-1 (harian + arsip WAL + `pg_dump` harian per skema), klaster-2 sendiri. Pemulihan AKT tidak menyentuh POS/GB; AKT dapat dibangun ulang dari dokumen sumber kecuali jurnal manual. **Uji pulihkan sebelum pilot** dan tiap kuartal. Target [usulan]: RPO ≤ 5 menit, RTO ≤ 2 jam. Dokumen web GB/POS (persetujuan, data induk) yang hilang dalam RPO ditemukan lewat tanda batas (4.5) dan diketik ulang manual.
- Proses mengirim metrik kesehatan (bukan data bisnis, tanpa memblokir) ke pemantau luar. Cookie per host. Satu ORM dipilih di Langkah 0 lewat percobaan lulus/gagal.

### 5.6 Gudang Besar ↔ POS
Permintaan → ACC (jumlah kirim) → kirim → terima (batas waktu terima, selisih ditanggung gudang sampai diverifikasi, B:46) → retur. Tanpa reservasi stok; sisa diajukan ulang oleh outlet sebagai `permintaan` baru; GB tidak membuat `permintaan`, kepala gudang hanya mengoreksi keputusan (K9, menunggu kepala gudang). GB hanya melakukan **breakdown**, tanpa produksi (K5). Pilot memakai form "terima kiriman tanpa dokumen gudang" di POS sampai GB online. Vendor dikelola admin pusat di GB; outlet mengusulkan (K10).

### 5.7 Kanal dan fitur tambahan
- **Delivery**: pilot input manual (kanal dipilih kasir, satu pesanan = satu `external_ref`); integrasi minimal GoFood dan GrabFood (terima pesanan + sinkron menu) sebelum outlet ke-2, ShopeeFood menyusul (K23).
- **Layar dapur** (K22): tampilan baca-saja yang menerima tiket dari tablet kasir lewat LAN outlet dengan tanda terima di tingkat transport (bukan sinkron dua arah, tanpa server lokal). Tanpa tanda terima dalam N detik, tiket dicetak otomatis; layar dapur mengambil ulang tiket terbuka dari tablet saat menyala. Urutan terhadap pilot menunggu keputusan (bagian 10), default Langkah 6c setelah pilot; sebelum itu hanya cetak tiket.
- **Affiliate** (K24): tipe pesanan terpisah; harga, komisi, pembayaran menunggu definisi; sampai ada, harga mengikuti tabel harga tipe itu, bayar "lainnya", komisi tidak dihitung.
- **Loyalti** (K25, menunggu konfirmasi): ditunda tetapi akan ada. Selama pilot pesanan mencatat nomor anggota bila disebut pelanggan; penukaran poin di outlet pilot tidak dilayani (pemberitahuan ke pelanggan); poin dikreditkan nanti dari pesanan pilot yang bernomor anggota, bukan dari daftar saldo manual.

### 5.8 Ketentuan tambahan dari rancangan modul (`docs/modul/`)

Celah yang ditemukan saat merancang modul, ditutup dengan default berikut. Nama jenis dokumen dan fixture kanonik ada di `docs/modul/KONTRAK.md`, disahkan di ADR `kontrak-dokumen` (Langkah 0). Bertanda [usulan] = menunggu pihak di bagian 10.

| Topik | Ketentuan |
| --- | --- |
| Jenis dokumen dan mutasi stok | Daftar kanonik (nama dokumen, pembuat, arah, jenis mutasi) ada di `docs/modul/KONTRAK.md` bagian 1; V2 tidak mengulangnya |
| Faktur vendor | Dokumen terima vendor (POS) dan penerimaan (GB) memuat nomor faktur, tanggal, dan jatuh tempo/termin; sumber hutang vendor |
| Bank dan settlement | Mutasi rekening, settlement QRIS/EDC, dan payout delivery masuk AKT lewat impor berkas rekening koran/laporan (format menyusul) |
| Periode | POS/GB bekerja dengan tanggal bisnis; AKT memetakannya ke periode 26-25 sendiri. `ringkasan_harian` tidak pernah dijurnal; pencocokan hari di periode tertutup diberi status "dijelaskan oleh dokumen telat X" (dokumen telatnya yang diposting ke periode terbuka dengan penanda); hanya selisih tak terjelaskan masuk daftar akuntan. Kalender opname tanggal 25 dan periode stok dikelola POS/GB sendiri; tanggal bisnis gudang = tanggal kalender WIB tanpa cut-off |
| Siap tutup periode (AKT) | [usulan] replika menyusul sampai akhir periode, semua hari cocok dengan `ringkasan_harian` atau selisihnya dijelaskan, antrean "perlu diperbaiki" kosong; ditetapkan Bu Maya |
| Jurnal manual | Disimpan terpisah dari jurnal turunan dan tidak ikut pembangunan ulang; bila dokumen yang dirujuknya menjadi hantu, jurnal manual ditandai untuk ditinjau akuntan, tidak dibalik otomatis |
| Tanda batas | Milik POS/GB untuk prosedur pulih, di prefiks `tanda-batas/` yang tidak bisa dibaca AKT (uji 403); AKT hanya membaca bucket berkas dan prefiks `epoch/` |
| Gudang | Stok minus hanya di penjualan outlet; di gudang ACC dan kirim tidak boleh melebihi saldo (dicek saat ACC dan saat kirim); sisa jadi permintaan baru. Batas waktu terima [usulan] 24 jam setelah kirim; selisih diverifikasi kepala gudang lewat dokumen `verifikasi_selisih`. Dokumen internal web (GB maupun POS) bertanggal sebelum kunci stok ditolak di layar kecuali override kepala gudang/supervisor dengan alasan (dokumen tetap berjenis sendiri dengan tanda `override_kunci`, `override_oleh`, `override_alasan`); dokumen tablet telat tetap diterima server. Kiriman dinilai dengan harga standar saat kirim; harga berlaku sejak tanggal efektif; nilai stok lama tidak berubah (selisihnya masuk penilaian ulang). Nomor dokumen per jenis dari sekuens per jenis (dasar tanda batas dokumen web). GB tidak menerima PO outlet ke vendor |
| POS | Tablet penerima pesanan QR = tablet laci dengan shift aktif (berpindah saat tutup paksa); batas tanpa tanda terima 3 menit [usulan]. Tablet yang kembali setelah > 4 jam tanpa kontak meminta PIN supervisor, tetapi bila tak ada supervisor penjualan boleh lanjut dengan tanda "tanpa verifikasi" hanya sampai tutup hari bisnis yang sama atau 4 jam [usulan], struk bertanda, dan peringatan ke owner saat sinkron (trade-off antara "tidak pernah menahan penjualan" dan kontrol tablet yang seharusnya disita; keputusan Richard). Hash PIN owner disimpan di tablet sehingga refund di atas batas bisa dicek lokal. Penyesuaian hitung sampel di atas batas memakai hasil hitung segera; bila ditolak, dibalik dengan dokumen pembalik. PO outlet dan terima vendor hanya dokumen internal POS. Bahan kunci dipilih owner lewat web POS (masukan kepala gudang di luar sistem). Refund QRIS manual: dokumen `refund_manual` dengan bukti transfer; cetak ulang tiket oleh kasir, struk ulang oleh supervisor, keduanya tercatat |
| Tambahan (dari rancangan modul) | `terima_manual` (form pilot "terima kiriman tanpa dokumen gudang") hanya internal POS, tidak dikirim ke GB. Sebelum 6a GB mencatat barang keluar dengan `keluar_manual` (internal GB, mutasi `kirim_keluar`); pencocokannya dengan `terima_manual` adalah proses manusia, dan AKT memperlakukan keduanya sebagai perpindahan antar-lokasi, bukan pembelian. `tanda_terima_qr` adalah dokumen terpisah dari tablet ke server. `pembayaran` memuat total, diskon, PB1, pembulatan, dan metode, dan menjadi dasar pengakuan pendapatan; `pesanan_dikirim` memuat item dan versi mesin harga. Batas "tanpa verifikasi" = mana yang tercapai lebih dulu (hari bisnis atau 4 jam). Stok gudang tidak boleh minus untuk semua jalur (waste, breakdown, keluar). Override kunci stok atas dokumen buatan kepala gudang sendiri disetujui owner. `verifikasi_selisih` paling lama 7 hari [usulan]; "diterima" = mutasi `dalam_perjalanan` −selisih (menutup saldo dalam perjalanan kiriman itu ke nol); "tulis lepas" = `penyesuaian` −selisih di `dalam_perjalanan`; barang yang dibawa balik = `retur` dari POS. Jeda `ringkasan_harian` 2 jam setelah hari bisnis ditutup [usulan]. Cut-off hari bisnis outlet menunggu Richard (bagian 10) |

---

## 6. Tidak dibangun

SSO, tabel bersama, IdP; broker peristiwa dan Redis/BullMQ; pooler dan penjaga pembaca di VPS-1 (digantikan replika); kanal permintaan koreksi, penanda "perlu dicek", kunci periode terbaca operasional; reservasi stok; produksi terjadwal di GB (hanya breakdown); piutang/hutang antar-unit; alokasi lot FEFO sebelum pilot; sinkron antar-tablet dan server lokal outlet (layar dapur hanya baca-saja); tablet tambahan untuk melayani pesanan; migrasi riwayat penjualan; royalti, kiosk, course, multi-brand.

---

## 7. Perubahan dari versi sebelumnya

| No | Perubahan | Alasan | Dikorbankan |
| --- | --- | --- | --- |
| 1 | Backoffice pusat dibubarkan; data induk dibagi: bahan/vendor/harga standar di GB, menu/resep/harga jual/outlet/bahan setengah jadi di POS (mengubah B:43, T9) | I1 | Tidak ada satu layar kelola semua data induk; usulan data baru menunggu admin GB |
| 2 | Tanda "perlu dicek" (T16, D2 no. 2) dihapus; diganti catatan akuntan di AKT + proses manusia | AKT menulis ke POS/GB = aliran balik | Tidak ada notifikasi otomatis ke outlet |
| 3 | "Kunci periode AKT terbaca operasional" (T16) dihapus; intake tidak menolak dokumen karena tanggal; kunci stok hanya untuk penyesuaian manual | I3; penolakan menghilangkan transaksi offline | Dokumen bertanggal mundur tidak dicegah |
| 4 | Posting jurnal keluar dari transaksi penerimaan; tidak ada status "terjurnal" di dokumen (P5) | POS menunggu AKT secara tidak langsung | Jurnal tertunda beberapa menit |
| 5 | D2 no. 2 ("batas produk hanya di kode, satu deploy") **dibalik sebagian**: POS+GB satu klaster di VPS-1; AKT di VPS-2 dengan klaster sendiri dan **replika log-shipping** dari klaster-1; tiga proses, tiga alur rilis | Pembaca AKT langsung di VPS-1 menekan koneksi, kunci, xmin, memori POS dan butuh pooler, penjaga, batas memori yang rapuh (ditemukan berulang di tinjauan); replika menghilangkan kopling itu (replika adalah salinan baca, bukan cadangan) | Dua VPS dan dua cadangan; replika menyalin seluruh data POS/GB ke VPS-2; AKT tertinggal ≤ beberapa menit; kueri replika bisa dibatalkan konflik pemutaran ulang (diulang); kontrak berversi |
| 6 | Tabel "Bersama" dan SSO (B:342, B:122, B:714) dihapus; pengguna per produk | I1, kesederhanaan | Admin/Purchasing punya akun di POS dan GB; penonaktifan terlewat berisiko, ditutup layar nonaktifkan + daftar periksa |
| 7 | POS↔GB lewat HTTP intake + `kotak_keluar/masuk` (usulan T6 menyebut outbox/inbox hanya tablet dan adaptor luar) | I2 | Satu mekanisme pengiriman-ulang lagi |
| 8 | Kontrak terbitan generik + `pembaca_terbitan`, infra di `infra/` | I3a | Keanggotaan peran dijaga operasi |
| 9 | Kursor `(xid8, nomor_baris)` + `pg_snapshot_xmin`, trigger penimpa `ENABLE ALWAYS`, indeks, epoch monoton dinaikkan prosedur pulih, data induk hanya-tambah, tanda batas dokumen di bucket sendiri | Waktu tulis ≠ waktu commit; xid bisa diisi; restore memutar xid; deteksi kehilangan tidak boleh bergantung AKT | Penulis lama menunda AKT; kerja tambahan di migrasi dan pemulihan |
| 10 | `ringkasan_harian` berversi; tabel pekerjaan per skema; metrik ke pemantau luar | Selisih palsu harian; tabel bersama dilarang | Satu alat pemantau luar |
| 11 | HPP dari harga standar efektif saat kejadian (D2 no. 6, T11); penilaian ulang laporan sederhana | Cap harga basi di POS | Satu jurnal manual |
| 12 | Replay dari sampel struk + laporan (K30), dua jalur, gerbang pilot independen dan tidak menunggu jurnal AKT; impor ulang dan sampel 7 hari sebelum pilot; buka paksa bahan kritis (melonggarkan D2 no. 3); GB siap (6a) dan kanal delivery (6b) syarat outlet ke-2 (D2 no. 10) | Aturan replay; tanpa ekspor; gerbang lama tautologis | Cakupan replay terbatas pada sampel; jurnal AKT baru diperiksa di Langkah 7 |
| 13 | Satu tablet = satu laci + cadangan, tutup paksa dengan hitung kas dan prosedur sita, retensi 7 hari, jam dan versi tidak menahan jualan, versi mesin harga minimum per aturan | Titik gagal T1, T15 | Satu tablet lagi per outlet; enkripsi mempersulit penyelamatan |
| 14 | Alokasi lot FEFO outlet digeser ke 6b; GB tahap 1 paralel dengan pilot; ShopeeFood menyusul | Beban sebelum pilot | Outlet pilot tanpa alokasi lot |
| 15 | Dasbor penjualan POS sebelum pilot; vendor diterbitkan ke POS; paket pustaka diterbitkan berversi dan dimiliki Dev-A | Terlewat di versi lama | Pekerjaan tambahan kecil |
| 16 | Gudang Utama → Gudang Besar | Permintaan pengguna | Blueprint memakai nama lama sampai diselaraskan |
| 17 | §5 hanya memuat penyimpangan dan tambahan | Satu sumber kebenaran | Pembaca membuka CELAH.md |
| 18 | **K5/K6**: GB hanya breakdown; resep batch di outlet; setengah jadi memakai harga standar per periode di POS, selisih ke akun "Selisih produksi" (mengubah B:13, B:296-300, B:686, B:709, D2 no. 3 bagian persiapan) | Jawaban pengguna | Produksi dan harga standar setengah jadi di POS; satu akun selisih lagi |
| 19 | **K22**: layar dapur akan ada (menggantikan "KDS ditunda", D2 no. 4); baca-saja lewat LAN dengan tanda terima, cetak otomatis bila gagal | Jawaban pengguna | Satu jalur LAN lokal; urutan menunggu keputusan |
| 20 | **K30**: riwayat penjualan tidak dimigrasi, Runchise arsip baca-saja (mengubah B:605, B:587, B:571, B:581, B:646, B:711) | Ekspor tidak tersedia | Tidak ada perbandingan historis di sistem baru |
| 21 | **K2, K24, K25**: kolom `badan_usaha`; affiliate tipe pesanan terpisah; loyalti ditunda, pesanan pilot mencatat nomor anggota | Jawaban pengguna | Definisi affiliate dan data poin belum ada |
| 22 | **K23**: QR meja + QRIS dinamis masuk pilot (menggantikan D2 no. 5 yang menaruhnya setelah pilot) dengan daftar peralihan kanal outlet pilot | Jawaban pengguna | Pilot lebih berat (gateway QRIS, webhook, pengajuan merchant di Langkah 1b) |

---

## 8. Urutan bangun

PJ = penanggung jawab tunggal. Dev-A = POS, tablet, kanal, paket pustaka. Dev-B = AKT, GB, basis data. Paket pustaka diserahkan Dev-B ke Dev-A di akhir Langkah 0. **Keluaran pertama adalah sandbox** (`docs/SANDBOX.md`): lingkungan yang bisa dinyalakan dengan satu perintah, berisi Langkah 0 dan versi minimal 2a/2b/5b/6a, replay (Langkah 3), dan penutupan/impor AKT (SB5), dengan isi dan rumus menyusul; rancangan per modul ada di `docs/modul/`.

| Langkah | Isi | PJ | Gerbang |
| --- | --- | --- | --- |
| 0 | Fondasi (pekerjaan di bagian 11); Dev-A menjalankan percobaan tablet sasaran paralel dan menulis tablet tiruan | Dev-B | Kriteria Langkah 0 nomor 1-8, 9a, 10f, 11, 12, 13a, 13c, 14 (kriteria 15 = prasyarat Langkah 4a, bukan gerbang Langkah 0) |
| 1b | Data induk GB (bahan lebih dulu), dokumen `bahan` dan `vendor`; pengajuan akses partner delivery dan **akun merchant QRIS** (Richard) | Dev-B | Kriteria Langkah 1 nomor 1, 2, 6 |
| 1a | Data induk POS (impor dari template, resep memakai bahan dari 1b), pilih outlet pilot, spesifikasi sampel replay | Dev-A | Kriteria Langkah 1 nomor 1, 3, 5, 6, 8 |
| 2a | Server POS inti: penjualan, mesin harga, shift, kas keluar, refund/diskon/PIN, stok WR, produksi outlet, void/waste, hitung sampel, PO outlet dan terima vendor, "terima kiriman tanpa dokumen gudang", **halaman QR, adaptor QRIS, webhook** | Dev-A | Uji penerimaan POS lulus dengan AKT mati (kriteria 9b, gerbang CI permanen); kriteria Langkah 1 nomor 4 dan 7; kriteria 14 per aksi |
| 2b | AKT inti: replika dan pembaca, aturan posting, jurnal, antrean perbaikan, buku besar, neraca saldo | Dev-B | Dibangun ulang dari dokumen sumber, saldo dan jurnal sama; pembalikan jurnal dokumen hantu lulus (kriteria 13b) |
| 3 | Replay sampel Runchise sisi POS (jalur server + `inti`) + laporan pembanding | Dev-A | Gerbang replay (5.4) |
| 4a | Aplikasi tablet: offline, cetak, **penerimaan pesanan QR dengan tanda terima**, shift dua tahap, tutup paksa, peran lengkap, enkripsi/kiosk, jam/versi, dasbor penjualan, harness replay headless | Dev-A | Kriteria 15 lulus (daftar model dari Richard); uji ketahanan (cabut internet/listrik, tablet mati tengah shift, cadangan usang dipakai offline, layar mati 30 menit); replay diulang lulus gerbang penuh |
| 4b | AKT lanjutan: hutang vendor outlet, laporan pembanding AKT | Dev-B | Neraca saldo outlet pilot dari dokumen replay seimbang |
| 5 | **Pilot 1 outlet** | Dev-A | Prasyarat: Langkah 3 dan 4a lulus; kriteria 10k; uji pulihkan; impor ulang + replay 7 hari + daftar harga ditandatangani; peralihan kanal (5.4); gerbang pilot (5.4) |
| 5b | GB tahap 1 (bahan, PO, penerimaan, stok, breakdown), paralel dengan pilot | Dev-B | Uji penerimaan GB lulus; hasil breakdown sesuai fixture |
| 6a | GB lengkap: permintaan, kirim, terima, retur, opname | Dev-B | Opname pertama selesai; transfer menggantikan "terima tanpa dokumen gudang" |
| 6b | Integrasi delivery minimal (GoFood, GrabFood) + alokasi lot FEFO outlet; kontrak per jalur dibekukan | Dev-A | 6a dan 6b keduanya syarat outlet ke-2 |
| 6c | Layar dapur (urutan menunggu keputusan, bagian 10) | Dev-A | Layar dapur mati atau LAN putus → tiket tercetak dalam N detik tanpa duplikat; layar restart mengambil ulang tiket terbuka |
| 7 | Penutupan dan laporan AKT, impor jurnal ringkasan Runchise, pemeriksaan jurnal vs laporan Runchise, 15 laporan, bank, dasbor owner | Dev-B | Tutup buku pertama disetujui akuntan |
| 8 | Migrasi dan go-live bertahap: tiap outlet ke-2 dst. bergerbang 6a dan 6b, tidak menunggu Langkah 7; Runchise menjadi arsip baca-saja setelah semua pindah | Dev-A | Semua outlet pindah |

---

## 9. Risiko tersisa (urut, dengan pemilik dan penutup)

| No | Risiko | Pemilik | Penutup |
| --- | --- | --- | --- |
| 1 | Sampel struk/laporan tidak cukup mewakili aturan harga dan pajak (tanpa ekspor) | Richard, Dev-A | 5.4; gerbang pilot independen; tidak tertutup penuh |
| 2 | Tablet hilang atau rusak sebelum antrean terkirim | Dev-A | 5.1; tidak tertutup penuh |
| 3 | Aplikasi tablet terbesar dan tersulit diuji (offline, cetak, enkripsi, kiosk, QR, layar dapur) | Dev-A | Kriteria 15 di Langkah 0 |
| 4 | Kontrol shift dilewati orang | Supervisor outlet, Richard | 5.1; CELAH T4 |
| 5 | Resep dan data induk tidak lengkap karena tanpa ekspor | Richard, Admin/Purchasing | Kriteria Langkah 1 (95% menu pilot) |
| 6 | Pemulihan klaster-1 menggulung POS dan GB sekaligus; replika harus dibangun ulang | Dev-B | 4.4, 5.5; kriteria 13; tidak tertutup penuh |
| 7 | Replika AKT tertinggal atau kueri dibatalkan konflik pemutaran ulang | Dev-B | 4.3; kriteria 10f dan 10k |
| 7b | Arsip WAL gagal: RPO memburuk dan `pg_wal` VPS-1 menumpuk (bukan karena AKT) | Dev-B | Kriteria 14 (alarm `pg_stat_archiver`) |
| 8 | Persetujuan partner delivery dan merchant QRIS menentukan jadwal pilot dan outlet ke-2 | Richard | Langkah 1b |
| 9 | Aturan posting salah | Bu Maya | Langkah 7 |
| 10 | Dua developer; jalur kritis pilot (2a, 3, 4a, 5) di Dev-A, AKT/GB/basis data di Dev-B | Richard | Paralel 2a/2b dan 5/5b; tidak tertutup |
| 11 | ORM tidak mendukung skema ganda, `xid8`, trigger penimpa | Dev-B | Kriteria 12 |
| 12 | Harga standar setengah jadi salah atau basi di POS mempengaruhi HPP | Dev-A, Bu Maya | 5.2, 5.3; diperiksa di Langkah 7 |
| 13 | Layar dapur menambah jalur LAN dan kegagalan baru | Dev-A | 6c; cetak otomatis bila tanpa tanda terima |

---

## 10. Menunggu konfirmasi manusia

| Item | Dari siapa | Default V2 |
| --- | --- | --- |
| D2 no. 1 / K4: alasan pindah; mohon konfirmasi final | Richard (klien) | Seperti jawaban |
| D2 no. 7 / K17 / K9: kiriman gudang tanpa hutang/piutang antar-unit dan tanpa margin (menyimpang dari B:599); tanpa reservasi (menyimpang dari B:47) | Antar-unit: Bu Maya dan Richard; reservasi: kepala gudang | Operasional netral; AKT satu jurnal; tanpa reservasi |
| D2 no. 9 / K25: loyalti ditunda; pesanan pilot mencatat nomor anggota; penukaran tidak dilayani di outlet pilot | Richard (klien) | Seperti 5.7 |
| Riwayat penjualan tidak dimigrasi dan Runchise arsip baca-saja (mengubah B:605, B:587): apakah paket Runchise mengizinkan baca-saja setelah berhenti | Richard | Seperti K30 |
| Apakah data induk (menu, resep, bahan, harga) juga tak bisa diekspor; bila ya, template Excel dari laporan Runchise | Richard / penyedia Runchise | Template Excel |
| Sampel replay: sumber struk, laporan item/modifier/diskon/void, jumlah hari | Richard, Bu Maya | 5.4 |
| Daftar merek dan model tablet dan printer (prasyarat kriteria 15) | Richard | Diaudit sebelum Langkah 4a |
| Urutan layar dapur terhadap pilot (K22) | Richard | Langkah 6c, setelah pilot |
| Definisi affiliate: harga, komisi, pembayaran (K24) | Richard | 5.7 |
| Angka batas persetujuan penyesuaian stok dan kas keluar, jatah bahan non-resep (K11) | Richard (owner) | Batas rendah dulu, dilonggarkan setelah 1 bulan pilot |
| "Urutan mengikuti roadmap": roadmap blueprint (B:579-588) atau urutan bangun V2 (bagian 8) | Richard | Bagian 8 |
| Keputusan baru V2: data induk dibagi POS/GB; AKT di VPS-2 dengan replika log-shipping | Richard | Bagian 2, 3 |
| Sumber nilai awal harga standar (Runchise mungkin tidak punya); harga standar setengah jadi; ambang gerbang pilot | Bu Maya | Harga beli terakhir yang disetujui akuntan; 14 hari |
| Gateway QRIS mendukung refund lewat API | Dev-A, Richard | Jalur manual bila tidak |
| Ketentuan 5.8: batas QR 3 menit; batas "tanpa verifikasi" (hari bisnis atau 4 jam); replika tidak dipromosikan jadi server POS | Richard | Seperti 5.8 dan 4.3 |
| Cut-off hari bisnis outlet (B:482, contoh 04:00) | Richard | 04:00 |
| Batas kepercayaan: replika dan arsip WAL di VPS-2 memuat seluruh data klaster-1 (hash PIN, data pelanggan); siapa memegang akses superuser VPS-2 dan kredensial arsip | Richard (pemilik data) | Hanya operator `infra/`; proses AKT tidak memegangnya |
| Ketentuan 5.8: batas waktu terima kiriman (24 jam) dan pemverifikasi selisih; kepastian ACC tanpa reservasi | Kepala gudang | Seperti 5.8 |
| Ketentuan 5.8: syarat "siap tutup periode", format impor rekening koran, perlakuan jurnal manual | Bu Maya | Seperti 5.8 |

---

## 11. Ralplan Langkah 0 dan Langkah 1

### Langkah 0. Fondasi (mode deliberate: uang dan aturan akses)

**Prinsip:** (1) I1-I3 ditegakkan mesin, bukan niat; (2) dokumen tidak berubah sehingga aman dikirim ulang; (3) satu penanggung jawab; (4) pembaca AKT dan replika dibangun di sini, karena I3c harus teruji sebelum produk lain jalan.
**Pendorong:** (1) tidak ada ketergantungan balik ke AKT, termasuk lewat sumber daya; (2) transaksi tidak hilang; (3) dua developer sanggup merawat.

| Opsi | Kelebihan | Kekurangan |
| --- | --- | --- |
| A. klaster-1 (`pos`,`gb`) di VPS-1; replika log-shipping + klaster-2 (`akt`) di VPS-2 (dipilih) | Tidak ada pembaca di VPS-1; kopling sumber daya hilang; operasi PostgreSQL standar | Dua VPS; data POS/GB disalin ke VPS-2; AKT tertinggal beberapa menit; kueri replika bisa dibatalkan |
| B. AKT membaca langsung VPS-1 lewat pooler, penjaga, batas memori | Satu salinan data; AKT hampir real-time | Kopling sumber daya tersisa; banyak mekanisme rapuh (batas sesi bisa dilepas klien, OOM, kunci, xmin) |
| C. Satu klaster dan satu VPS | Paling murah | Disk, koneksi, memori, VACUUM, PITR bersama |
| D. Satu proses dan satu skema | Paling sedikit bagian | I2/I3 hanya konvensi |

**Pekerjaan:** repositori + tiga alur CI; ADR ORM + percobaan; klaster-1, base backup harian dan arsip WAL ke bucket, replika di VPS-2 dibangun dari bucket, klaster-2, peran, kontrak terbitan (kolom `xid8`, `nomor_baris`, trigger, indeks), `infra/`; dokumen append-only; kotak keluar/masuk + pengantar + HTTP intake; pembaca AKT berkursor `(xid8, nomor_baris)`; epoch pemulihan dan prosedur pulih; sinkron data turun (versi, epoch) dan `ringkasan_harian` + tanda batas untuk dokumen sintetis; pemindai I3a dan harness uji hak; kerangka pengguna/peran/audit; backup + uji pulihkan; metrik dan pemantau; tablet tiruan; percobaan tablet sasaran (Dev-A); serah-terima paket pustaka ke Dev-A.

**Kriteria penerimaan** (otomatis di CI kecuali 12, 13a, 15; angka [usulan] ditetapkan di ADR; kriteria 6, 8, 9a, 14 memakai **dokumen dan buku mutasi sintetis (fixture)** karena jenis dokumen asli baru ada di Langkah 2a):

| No | Kriteria | Input / hasil yang diharapkan |
| --- | --- | --- |
| 1 | I1 | Katalog: skema aplikasi persis `pos`,`gb` di klaster-1 dan `akt` di klaster-2, di luar skema sistem dan ORM yang didaftar eksplisit; tidak ada tabel milik bersama |
| 2 | I3a statis | Pemindai atas `products/pos`, `products/gb`, `packages/`, migrasi POS/GB, dan katalog gagal bila ada token utuh `akt`, `akuntansi`, `akuntan`, `accounting`, `journal`, `jurnal`, `terjurnal` (pencocokan token; "aktif" tidak cocok; `ledger`/`posting` tidak dilarang karena dipakai blueprint untuk stok); uji mutasi: token ditanam, pemindai harus gagal; migrasi hanya GRANT ke peran aplikasi produk itu dan `pembaca_terbitan`; `infra/` di luar cakupan |
| 3 | Hak database | Matriks semua peran asli × skema × SELECT/INSERT/UPDATE/DELETE/TRUNCATE/DDL/CREATE/USAGE/EXECUTE/sekuens/kolom, koneksi nyata, harapan SQLSTATE 42501: POS↛`gb`, GB↛`pos`; `pembaca_terbitan` hanya SELECT pada kontrak terbitan, tidak pada tabel dasar; INSERT dengan nilai `xid8` eksplisit ditimpa trigger (juga saat `session_replication_role=replica`); PUBLIC dicabut; tabel baru mewarisi hak benar; katalog (`pg_depend`, `pg_rewrite`, `prosecdef`) bersih dari view/fungsi lintas skema; kontrak terbitan tidak memuat kolom hash PIN dan data pribadi pelanggan; matriks dijalankan juga berkala terhadap katalog produksi; uji kolom hash PIN dan data pelanggan diulang di gerbang 2a dan 2b setelah tabelnya ada (arsip WAL dan replika memuat semua tabel dasar, 4.3) |
| 4 | Jaringan dan berkas | VPS-1 tidak menerima koneksi masuk dari VPS-2 sama sekali, termasuk saat membangun ulang replika (uji dengan pemindai port dan log koneksi); peran POS/GB tidak bisa menyambung ke klaster-2; kredensial S3 POS tidak bisa membaca bucket GB (403) dan sebaliknya; AKT tidak punya kredensial `restore_command` (milik `infra/`); kredensial AKT ke bucket berkas hanya baca dan tidak bisa menulis, dan tidak bisa membaca prefiks `tanda-batas/` (403) |
| 5 | Peran aman | Proses menolak start bila tersambung sebagai pemilik skema atau superuser |
| 6 | Intake | 1000 dokumen sintetis [usulan], tiap dokumen 3 kali dengan urutan diacak (benih tetap), pengantar dimatikan di tengah: baris `kotak_masuk` = 1000, saldo buku mutasi sintetis dan hash kolom bisnis = hasil emas yang dihasilkan satu kali dari proses tanpa duplikat; pembalik yang tiba lebih dulu berlaku setelah asal tiba; dokumen bertanggal sebelum kunci stok tetap diterima dan ditandai |
| 7 | Append-only | UPDATE/DELETE/TRUNCATE ditolak untuk peran aplikasi pada tabel dokumen |
| 8 | Kursor | Pada replika: `pg_current_snapshot()`/`pg_snapshot_xmin` berfungsi. Deterministik: A BEGIN+INSERT tertahan, B INSERT+COMMIT: pembaca tidak membaca B sampai A commit. Properti: penulis konkuren berdurasi acak sampai 120 detik, transaksi berisi 1 sampai 500 baris, batch lebih kecil dari transaksi (boleh berhenti di tengah satu xid), savepoint, kueri dibatalkan konflik replay lalu diulang: nol dokumen hilang, nol ganda. Uji negatif memakai kursor berbasis waktu dan harus memperlihatkan kehilangan |
| 9a | I3c baseline (Langkah 0) | Rangkaian intake + tablet tiruan dijalankan dengan klaster-2 dan proses AKT dimatikan: hasil sama dengan hasil emas |
| 9b | I3c permanen (mulai Langkah 2a) | Seluruh uji penerimaan POS/GB dijalankan dengan AKT dan replika mati; gerbang CI permanen |
| 10f / 10k | I3c "AKT nakal" | **10f (fungsional, sandbox, syarat SB0)**: tidak ada koneksi VPS-2→VPS-1, kursor melanjutkan setelah kueri dibatalkan konflik replay, replika menyusul, migrasi POS selesai; sumber daya kontainer dibatasi agar uji memori tidak mematikan `vps1-db`. **10k (kinerja, dua VM staging, syarat Langkah 5)**: beban dasar: tablet tiruan 20 dokumen/detik selama 10 menit [usulan] di VPS-1. Di VPS-2: kueri berat, koneksi dibanjiri, transaksi dibiarkan terbuka, replika sengaja dibuat tertinggal dan dibatalkan konflik replay, proses AKT memakan memori sampai dimatikan sistem. Hasil: p95 intake VPS-1 naik ≤ 5% atau 20 ms [usulan] dibanding baseline; tidak ada koneksi dari VPS-2 ke VPS-1; disk dan memori VPS-1 tidak berubah di luar noise; setelah beban selesai replika menyusul ≤ 5 menit dan kursor AKT melanjutkan tanpa kehilangan; migrasi POS (`ADD COLUMN`, `CREATE OR REPLACE VIEW`) berjalan selama beban dan selesai ≤ 5 menit dengan `lock_timeout` 500 ms [usulan] |
| 11 | Rilis terpisah | POS dirilis penuh saat build/uji AKT merah; AKT menerima dokumen dengan field baru yang tidak dikenal; perubahan `inti` demi AKT diterbitkan sebagai versi baru dan hash artefak build POS tidak berubah (build reproducible dibuktikan lebih dulu) |
| 12 | ORM dan migrasi (manual, tertulis) | Percobaan lulus/gagal: skema ganda, peran per koneksi, kolom `xid8` dengan trigger `ENABLE ALWAYS`, migrasi terpisah per produk, `lock_timeout` per migrasi, alat migrasi tetap jalan |
| 13 | Pulihkan (manual, terukur) | **13a (Langkah 0)**: pulihkan klaster-1 ke T-10 menit di lingkungan lain, lewat `pg_dump` per skema di klaster yang sama, dan bangun ulang replika dari base backup: dokumen dari tablet lengkap lewat retensi 7 hari (tablet tiruan mengisi celah); dokumen POS↔GB dalam 24 jam sebelum pemulihan skema lengkap lewat rekonsiliasi nomor terakhir diterima (dua arah); dokumen yang dibuat setelah pulih sampai ke salinan AKT (epoch dinaikkan prosedur, kursor reset, UUID dedup); perubahan harga setelah pulih sampai ke tablet tiruan lewat sinkron penuh; dokumen web yang hilang dalam RPO terdeteksi lewat tanda batas di bucket produk, tanpa AKT; klaster-2 dipulihkan sendiri tanpa menyentuh klaster-1; RPO/RTO terukur vs target 5 menit/2 jam, melampaui = gagal. **13b (Langkah 2b)**: AKT membalik jurnal dokumen hantu. **13c (Langkah 0)**: bangun ulang replika saja, tanpa pemulihan klaster-1: tidak ada tulis ke klaster-1, tidak ada sinkron penuh tablet, latensi intake tidak berubah, kursor AKT melanjutkan |
| 14 | Pengguna dan detak | Mekanisme peran diuji dengan aksi contoh (matriks lengkap per aksi diuji ulang di 2a, 4a, 5b); tiap produk menolak aksi di luar peran; audit append-only; matikan satu proses, replika, atau bucket arsip: peringatan ke pemantau luar ≤ 10 menit (termasuk `pg_stat_archiver` gagal) |
| 15 | Tablet sasaran (manual) | Prasyarat: daftar model dari Richard. Hasil per model: provisioning kiosk, jalur hapus data (Pengaturan, "Clear data", recovery, `adb`), enkripsi SQLite dengan keystore, cetak LAN, antrean tetap terkirim saat layar mati 30 menit dan hemat baterai. **Lulus** = kiosk menutup semua jalur yang diuji; **gagal** = keputusan Richard (ganti perangkat, atau terima "hanya deteksi" tertulis) sebelum Langkah 4a |

**Rencana uji per lapis:** unit (mesin harga, konversi, kursor); integrasi (3, 6, 7, 8, 11); e2e (tablet tiruan → POS → replika → AKT di lingkungan uji); observabilitas (14, umur antrean, kursor, epoch, lag replika).
**Pre-mortem:** (1) peran dipakai bersama atau pemilik skema dipakai aplikasi → kriteria 3, 5; (2) AKT membebani POS → kriteria 4, 10; (3) ORM menghambat → kriteria 12; (4) dokumen hilang atau hantu setelah pulihkan → kriteria 13; (5) tablet sasaran tidak mendukung kiosk → kriteria 15 sebelum Langkah 4a; (6) fungsi snapshot tidak berfungsi di replika → kriteria 8 menolak opsi A sebelum kode produk, kembali ke opsi B dengan persetujuan Richard.
**Verifikasi:** semua kriteria dijalankan di CI atau uji manual terdokumentasi; bukti disimpan.

### Langkah 1. Data induk dan impor dari template

**Prinsip:** data induk hanya di pemilik; salinan hanya lewat dokumen; impor bisa diulang.
**Pendorong:** (1) replay bergantung pada data benar; (2) tidak ada Backoffice; (3) tidak ada ekspor Runchise (K30), sumber data = template Excel yang diisi Admin/Purchasing dari laporan Runchise.
**Opsi:** A. pengimpor berulang dari template dengan kunci alami dan laporan pemeriksaan (dipilih). B. entri manual lewat layar (tidak dipilih: tidak teruji, tidak bisa diulang).

**Pekerjaan:** (1) rancang template (bahan, satuan, konversi, vendor, harga standar; menu, varian, pilihan tambahan, resep porsi dan batch, bahan setengah jadi dengan harga standar, harga jual **dengan tanggal berlaku**, pajak, metode bayar, meja, outlet dengan `badan_usaha`, kategori kas keluar); (2) pilih outlet pilot (Richard); (3) 1b: GB bahan, satuan, konversi, vendor, harga standar berversi; dokumen `bahan`, `vendor`; (4) 1a: POS menu, resep (memakai bahan dari 1b), harga jual, dst.; dokumen `outlet`; (5) pengimpor + laporan pemeriksaan; (6) spesifikasi sampel replay dan format struk; (7) pengajuan akses partner delivery dan akun merchant QRIS (Richard).

**Kriteria penerimaan** (gerbang 1b: 1, 2, 6; gerbang 1a: 1, 3, 5, 6, 8; kriteria 4 dan 7 membutuhkan sisi POS dan diuji di gerbang 2a):

| No | Kriteria | Oracle / hasil |
| --- | --- | --- |
| 1 | Hitungan impor | terimpor + ditolak = baris template; ditolak ≤ 2% dan daftarnya dilaporkan |
| 2 | Bahan sampel | 20 bahan dipilih acak dari template oleh penguji; konversi satuan benar; harga standar cocok dengan harga beli terakhir yang disetujui akuntan; diperiksa Admin/Purchasing |
| 3 | Resep | ≥ 95% menu outlet pilot punya resep berversi; sisanya "tanpa resep" dengan daftar |
| 4 | Idempoten antar-produk (2a) | Dokumen `bahan` dikirim 3 kali lalu GB dimatikan: POS menyimpan satu salinan dengan resep terhubung dan memproses pesanan uji berresep tanpa GB |
| 5 | Format sampel | 10 struk sampel (foto atau cetak, bukan transkripsi) diurai penuh (item, modifier, diskon, PB1, pembulatan, metode bayar) dan total tiap struk terbaca sama dengan struk |
| 6 | Impor ulang | Checksum kolom bisnis (bukan waktu tulis) sama; data berversi memakai kunci alami per versi sehingga impor ulang tidak menambah versi |
| 7 | Penandaan nonaktif (2a) | Server menandai dokumen tablet sah untuk bahan/vendor nonaktif tanpa menolaknya; resep ditandai; layar menolak dokumen baru |
| 8 | Sampel replay | Sampel sesuai komposisi 5.4 diterima, atau transkripsi manual (diketik dua kali dan cocok) disetujui Richard |

**Verifikasi:** kriteria 2, 3, 8 diperiksa manusia (Admin/Purchasing, Richard); kriteria 1, 4-7 otomatis.

---

## 12. Ringkasan verifikasi

Enam putaran critic dan verifier yang berjalan terpisah (tanpa saling melihat hasil), tiap putaran diikuti perbaikan:

| Putaran | Critic | Verifier | Temuan berat |
| --- | --- | --- | --- |
| 1-2 | ITERATE | FAIL, lalu PASS bersyarat | I3 melawan view bernama AKT; batas pembaca tak bisa ditegakkan; kursor, kunci, rilis |
| 3 | ITERATE (1 BLOKIR: pilot tanpa replay) | PASS (0 BLOKIR) | xid bisa diisi aplikasi, batch memotong xid, epoch/kursor setelah pulih |
| 4 | ITERATE (1 BLOKIR: QR+QRIS K23 tak di pilot) | PASS (0 BLOKIR) | HPP setengah jadi, gerbang replay, rujukan gerbang |
| 5 | ITERATE (1 BLOKIR: bangun ulang replika menaikkan epoch) | PASS (0 BLOKIR) | pg_basebackup, archive_timeout, nama dokumen, gerbang SB1/SB2 |
| 6 (terakhir) | ITERATE (0 BLOKIR, 12 PERBAIKI) | PASS (0 BLOKIR, 10 PERBAIKI, 10 NIT) | pemulihan satu skema, kredensial arsip WAL, bootstrap sandbox |

Semua temuan putaran 6 sudah diperbaiki; setelah itu hanya pemeriksaan mekanis (kata terlarang di POS.md dan GB.md = 0, nama dokumen lama = 0). **Putaran ketujuh tidak dijalankan.** Klaim teknis PostgreSQL dan Android masih bertanda [perlu bukti]; pembuktiannya adalah kriteria Langkah 0 (bagian 11), bukan hasil verifikasi dokumen ini.
