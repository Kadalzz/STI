# DESAIN DARI DASAR: prinsip arsitektur paling sederhana yang cukup

Sumber tunggal: `docs/DASAR.md`. Dokumen ini sengaja tidak merujuk rancangan teknis lain. Konteks tambahan dari pengguna: stack TypeScript, dua developer dibantu agen AI, lingkup penuh (POS, gudang utama, akuntansi lengkap, migrasi dari Runchise), tanpa tenggat.

Cara membaca rujukan: "D3.1" berarti DASAR bagian 3 (Nilai inti) poin 1. "D4" = Kegagalan paling mahal (baris disebut namanya), "D5" = Kendala, "D6" = Ukuran berhasil, "D2" = Pengguna dan alur kerja.

Aturan memilih: bila ada dua jalan, dipilih yang bagian bergeraknya lebih sedikit. Fitur yang tidak dituntut DASAR tidak ditambahkan.

---

## Prinsip 1. Satu server pusat, satu database, satu deploy

**Pernyataan.** Semua logika bisnis di luar kasir (data induk, stok, gudang, akuntansi, integrasi, laporan) hidup dalam satu aplikasi server TypeScript bermodul dengan satu database relasional, di-deploy sebagai satu unit.

**Melayani DASAR.**
- D5 Tim: tim kecil, dua orang dengan agen AI. Satu deploy berarti satu tempat untuk diuji, dipantau, dan dipulihkan.
- D3.3 dan D4 "Transaksi hilang di jalan ke pembukuan": perpindahan data antar-modul (penjualan ke stok ke jurnal) terjadi di dalam satu transaksi database, bukan lewat jaringan antar-layanan, jadi tidak ada "jalan" tempat data bisa hilang.
- D3.4: stok outlet dan gudang dalam satu sistem.
- D6 Ketahanan data: backup harian dan pemulihan ke titik waktu cukup dilakukan pada satu database.

**Konsekuensi arsitektur.**
- Batas modul ditegakkan di dalam kode (folder per modul, modul lain hanya memanggil fungsi publik modul itu), bukan lewat batas jaringan. Modul: Data Induk, Penjualan, Stok, Gudang dan Pembelian, Akuntansi, Integrasi, Pengguna dan Audit.
- Satu skema database dengan prefiks atau skema per modul; tabel modul lain tidak ditulis langsung.
- Backup harian ditambah log transaksi berkelanjutan untuk pemulihan ke titik waktu (D6). Ini fitur bawaan database relasional umum, bukan komponen tambahan.
- Kode bersama (tipe, aturan uang integer, aturan tanggal bisnis) dipakai juga oleh aplikasi kasir karena satu bahasa (D5 Bahasa/stack).

**Sengaja tidak dibangun.** Microservices, message broker, database per modul, orkestrasi kontainer, multi-region. "POS tetap jalan saat gudang atau akuntansi mati" (D3.1) dipenuhi oleh Prinsip 2 (kasir lokal), bukan dengan memecah server. **Tinjau ulang bila:** satu modul terbukti membebani server sampai respons kasir atau sinkronisasi melambat, atau tim tumbuh sehingga dua tim perlu rilis terpisah.

---

## Prinsip 2. Kasir bekerja lokal; transaksi mengalir satu arah ke pusat

**Pernyataan.** Setiap tablet kasir menyimpan dan menyelesaikan transaksinya sendiri di penyimpanan lokal, lalu mengirimnya ke server pusat lewat antrean kirim yang idempoten; data induk mengalir sebaliknya sebagai salinan baca.

**Melayani DASAR.**
- D3.1 "Jualan tidak pernah berhenti"; D4 "Penjualan terhenti saat internet atau listrik mati"; D5 Internet dan Listrik.
- D6 Kecepatan: respons < 300 ms untuk tambah item. Tambah item hanya menyentuh data lokal.
- D6 Pemakaian: indikator online/offline dan jumlah transaksi belum terkirim = panjang antrean kirim.
- D4 "Transaksi hilang": tiap dokumen punya ID unik buatan tablet dan nomor urut per perangkat; server menolak duplikat dan mendeteksi nomor yang bolong.

**Konsekuensi arsitektur.**
- Aplikasi kasir = aplikasi TypeScript yang dibungkus sebagai aplikasi Android (tablet, D5 Perangkat) dengan database lokal tertanam. Pembungkus native dibutuhkan karena printer LAN/Bluetooth (D5 Printer) dan penyimpanan yang tahan tutup paksa tidak bisa diandalkan dari peramban biasa.
- Arah data dibuat sederhana: **naik** = dokumen tablet (pesanan, pembayaran, kas keluar, void, tutup shift, hitung sampel, waste), tidak pernah diubah setelah dikirim; **turun** = data induk (menu, harga, resep, pengguna, PIN, batas persetujuan) sebagai salinan berversi. Tidak ada penggabungan konflik dua arah karena tablet tidak pernah mengubah data induk dan server tidak pernah mengubah dokumen tablet.
- Tablet tidak bergantung satu sama lain. Satu shift dan satu laci melekat pada satu tablet (D2: satu laci bergantian, 3 shift). Bill terbuka milik tablet yang membuatnya.
- Cetak struk dan tiket dapur langsung dari tablet ke printer di LAN outlet, tanpa melewati server. Pemotongan stok saat kirim ke dapur (D2 Kasir) dicatat sebagai bagian dokumen penjualan dan dibukukan di server saat dokumen tiba.
- Validasi yang butuh otoritas (PIN supervisor, batas diskon) dicek terhadap salinan lokal dan tercatat dalam dokumen, jadi tetap jalan offline.
- Pembayaran yang wajib online (QRIS dinamis, D5 Internet) hanya tersedia saat online; tunai, EDC, dan "lainnya" selalu tersedia.
- Hari penjualan dihitung dari jam cut-off (D2: lewat tengah malam), waktu disimpan UTC dan ditampilkan WIB, uang integer Rupiah (D6 Ketepatan). Aturan ini ditulis sekali di kode bersama.

**Sengaja tidak dibangun.** Server lokal/hub di tiap outlet, sinkronisasi antar-tablet, replikasi database dua arah, pengecekan stok real-time di kasir (stok outlet boleh minus lalu ditindaklanjuti, D2 Supervisor). Hub lokal ditolak karena menambah satu mesin per outlet yang harus dirawat, di-UPS, dan disinkronkan, padahal DASAR hanya menuntut jualan tidak berhenti, bukan berbagi bill antar-tablet saat offline. **Tinjau ulang bila:** outlet nyata butuh memindah atau menggabung bill antar-tablet saat internet mati, atau satu laci dipakai dua tablet bersamaan.

---

## Prinsip 3. Dokumen bisnis tidak pernah diubah; koreksi selalu dokumen baru

**Pernyataan.** Setiap kejadian bisnis (penjualan, void, refund, kas keluar, setoran, terima barang, kirim, opname, waste, produksi, PO, pembayaran hutang/piutang) disimpan sebagai dokumen bernomor yang tidak bisa diedit atau dihapus; pembatalan dan koreksi dilakukan dengan dokumen pembalik yang merujuk dokumen asal.

**Melayani DASAR.**
- D4 "Fraud oleh orang dalam": jejak void, refund, diskon, kas keluar tidak bisa dihapus; audit log tidak bisa diedit.
- D4 "Transaksi hilang": nomor urut dan total kontrol harian.
- D4 "Pembukuan salah atau tidak bisa ditutup": periode terkunci tetap konsisten karena dokumen lama tidak berubah.
- D3.2: selisih stok dan kas bisa ditelusuri ke dokumen asal.
- Membuat Prinsip 2 aman: dokumen yang tidak berubah bisa dikirim ulang tanpa konflik.

**Konsekuensi arsitektur.**
- Tabel dokumen hanya ditambah (append-only). Status dokumen (mis. "diajukan", "di-ACC", "ditolak") dicatat sebagai dokumen persetujuan terpisah atau baris status bertambah, bukan menimpa.
- Audit log = tabel append-only yang mencatat siapa, kapan, perangkat, PIN siapa yang menyetujui. Hak tulis aplikasi ke tabel itu hanya INSERT.
- Pengecualian yang boleh diubah: data induk (menu, harga, resep, vendor). Perubahan data induk disimpan berversi dengan tanggal berlaku (D4 "Salah harga, salah HPP": versi resep dan harga), sehingga dokumen lama selalu merujuk versi yang berlaku saat itu.

**Sengaja tidak dibangun.** Event sourcing penuh (status sistem dibangun ulang dari event), rantai hash atau tanda tangan kriptografis untuk audit. Tabel append-only plus hak akses database sudah cukup untuk "tidak bisa diedit" dalam skala satu badan usaha. **Tinjau ulang bila:** auditor eksternal atau regulasi pajak (D5 Pajak, masih terbuka) menuntut bukti anti-rusak yang lebih kuat.

---

## Prinsip 4. Satu buku mutasi stok untuk semua lokasi

**Pernyataan.** Stok di semua 11 lokasi (outlet, gudang utama, pusat) dicatat dalam satu buku mutasi barang yang sama; saldo selalu hasil penjumlahan mutasi, dan setiap pergerakan antar-lokasi adalah pasangan mutasi keluar dan masuk.

**Melayani DASAR.**
- D3.4 dan D6 Gudang: permintaan, ACC, kirim, terima, retur, produksi, transfer terhubung ke stok outlet.
- D3.2: stok akhir otomatis per shift = saldo buku mutasi; selisih hitung sampel = dokumen penyesuaian.
- D4 "Salah penilaian stok": nilai stok dihitung dari mutasi yang sama yang dipakai jurnal.
- D2 Staf gudang: produksi bahan setengah jadi dan breakdown = mutasi keluar bahan + mutasi masuk hasil.

**Konsekuensi arsitektur.**
- Satu model mutasi: (lokasi, bahan, jumlah, nilai, dokumen asal, waktu). Penjualan memotong bahan lewat resep berversi; waste, opname, terima, kirim, produksi semuanya jenis mutasi.
- Barang dalam perjalanan = lokasi virtual "dalam perjalanan" sehingga kiriman yang belum diterima terlihat (D2 Kepala gudang: kejar kiriman terlambat diterima).
- Lot dan tanggal kedaluwarsa disimpan pada mutasi untuk memenuhi FEFO (D5 Lingkup), lihat Asumsi A6.
- Metode penilaian (harga standar dengan selisih harga beli, atau rata-rata) adalah satu aturan di modul Stok yang ditetapkan di tahap berikut; buku mutasi menyimpan nilai per mutasi sehingga aturan bisa dipilih tanpa mengubah struktur.
- Stok minus diizinkan (penjualan offline tidak boleh diblokir), dan dilaporkan untuk ditindaklanjuti.

**Sengaja tidak dibangun.** Gudang multi-rak/bin, pemindai barcode wajib, perencanaan kebutuhan otomatis (reorder otomatis), sistem gudang terpisah dari sistem outlet. **Tinjau ulang bila:** jumlah bahan atau volume gudang (D2: tidak disebut) ternyata besar sehingga staf gudang butuh lokasi rak atau pemindaian.

---

## Prinsip 5. Jurnal diturunkan otomatis dari dokumen oleh satu aturan posting

**Pernyataan.** Pembukuan tidak diinput, melainkan diturunkan: setiap dokumen yang diterima server dipetakan menjadi jurnal oleh satu tabel aturan posting di modul Akuntansi, dan jurnal manual hanya untuk penyesuaian oleh akuntan.

**Melayani DASAR.**
- D3.3 "Transaksi menjadi pembukuan tanpa input ulang"; D1 masalah tersirat (a) menggantikan Excel.
- D4 "Transaksi hilang di jalan ke pembukuan" dan "Pembukuan salah atau tidak bisa ditutup".
- D6 Pembukuan: jurnal harian cocok dengan penjualan dan nilai stok; tutup buku pertama disetujui akuntan.
- D2 Akuntan: antrian jurnal gagal, hutang/piutang, rekonsiliasi bank, penyesuaian, aset tetap, tutup buku 26–25, ekspor Excel; satu orang boleh koreksi dan membuka periode.
- D5 Keuangan: 14 rekening bank + 1 kas, QRIS langsung ke bank, piutang online food H+1 = akun dan aturan posting, bukan fitur khusus.

**Konsekuensi arsitektur.**
- Posting berjalan di server pada transaksi database yang sama dengan penerimaan dokumen. Bila aturan posting tidak lengkap (mis. akun belum dipetakan), dokumen tetap diterima dan ditandai "belum terjurnal"; daftar itulah antrian jurnal gagal. Setelah aturan diperbaiki, posting diulang (idempoten: satu dokumen, satu jurnal).
- Total kontrol harian: laporan pembanding otomatis antara jumlah dan total dokumen per outlet per hari dengan jurnal hari itu, plus daftar nomor urut bolong dari Prinsip 2.
- Periode akuntansi 26–25 punya status buka/tutup. Dokumen yang tiba terlambat untuk periode tertutup diposting ke periode terbuka berikutnya dengan penanda, bukan membuka periode lama (lihat Asumsi A8).
- Hutang, piutang, rekonsiliasi bank, aset tetap adalah tampilan dan dokumen di atas buku besar yang sama, bukan sub-sistem terpisah.
- Laporan (laba rugi, arus kas, neraca, laba per outlet) dihitung dari jurnal; dasbor owner (D2 Owner) membaca data yang sama.

**Sengaja tidak dibangun.** Integrasi ke perangkat lunak akuntansi luar (Jurnal tidak dipakai, D1), multi-entitas/konsolidasi (satu badan usaha, D2), multi-mata uang, modul pajak PPh dan laporan pajak (masih terbuka, D5 Pajak), gudang data atau mesin BI terpisah. **Tinjau ulang bila:** klien memutuskan PPh/laporan pajak dibutuhkan, atau laporan mulai memperlambat server sehingga perlu replika baca.

---

## Prinsip 6. Pengawasan melekat pada shift dan persetujuan yang tercatat

**Pernyataan.** Semua kontrol kebocoran (hitung kas buta, sampel stok acak, waste beralasan dan berfoto, PIN untuk diskon/void/refund, ACC selisih, batas persetujuan) diwujudkan sebagai langkah wajib di alur kerja yang menghasilkan dokumen, dengan shift sebagai satuan tanggung jawab; tidak ada modul pengawasan terpisah.

**Melayani DASAR.**
- D3.2 "Stok dan kas outlet bisa dipercaya per shift"; D4 "Kas laci atau stok bocor tanpa terdeteksi" dan "Fraud oleh orang dalam".
- D6 Kas dan stok: selisih kas shift bisa dijelaskan.
- D3.5 dan D5 Perilaku pengguna: SDM standar. Kontrol yang menjadi langkah layar berurutan lebih mudah daripada aturan yang harus diingat.
- D2 Kasir, Supervisor, Staf outlet, Owner.

**Konsekuensi arsitektur.**
- Shift adalah dokumen pembungkus: buka shift (kas awal) sampai tutup shift (hitung per pecahan tanpa melihat angka sistem, sampel 5–10 bahan dipilih acak oleh tablet, alasan selisih, setoran). Angka sistem baru ditampilkan setelah hitungan dikunci.
- Selisih kumulatif per orang/outlet = laporan atas dokumen tutup shift, bukan data tersimpan terpisah.
- Hak akses berbasis peran (D2 tabel pengguna) dengan layar per peran: kasir hanya melihat layar kasir; istilah akuntansi hanya di layar akuntan (D2 Tingkat kemampuan).
- Foto (waste, surat jalan, nota) disimpan di penyimpanan berkas dan dirujuk dari dokumen; foto diambil tablet dan ikut antrean kirim.
- Batas angka (batas persetujuan, jatah pemakaian) adalah data induk yang bisa diubah owner, karena nilainya belum ditetapkan (D6 Batas angka).

**Sengaja tidak dibangun.** Mesin alur kerja/approval yang bisa dikonfigurasi bebas, deteksi fraud otomatis, notifikasi real-time ke owner. Alur persetujuan yang ada di DASAR cukup sedikit untuk ditulis langsung di kode. **Tinjau ulang bila:** jumlah jenis persetujuan atau variasi antar-outlet tumbuh sampai perubahan alur butuh rilis tiap minggu.

---

## Prinsip 7. Kanal luar masuk sebagai dokumen penjualan biasa lewat adaptor tipis

**Pernyataan.** QR meja, GoFood/GrabFood/ShopeeFood, dan QRIS diperlakukan sebagai sumber dokumen penjualan atau pembayaran yang sama bentuknya dengan dokumen kasir, lewat satu adaptor kecil per kanal di modul Integrasi.

**Melayani DASAR.**
- D3.6 dan D4 "Kehilangan kanal pelanggan saat pindah": QR order dan GoFood/GrabFood di 8 lokasi sudah dipakai.
- D2 Pelanggan: pesan dari HP tanpa install, bayar dulu.
- D5 Lingkup: integrasi delivery sejak awal.
- D5 Keuangan: piutang online food H+1 = aturan posting di Prinsip 5.

**Konsekuensi arsitektur.**
- QR meja = halaman web ringan yang dilayani server pusat. Karena pelanggan bayar dulu lewat pembayaran online, kanal ini memang butuh internet; pesanan yang sudah dibayar diteruskan ke tablet outlet sebagai pesanan masuk lewat jalur data turun.
- Pesanan delivery dari platform masuk ke server, lalu turun ke tablet. Bila outlet offline atau integrasi platform gagal, kasir tetap bisa mencatat pesanan delivery secara manual dengan tipe pesanan yang sama; tidak ada jalur kedua yang harus dirawat.
- Setiap adaptor hanya menerjemahkan format luar ke dokumen internal; aturan harga, stok, dan jurnal tidak diduplikasi di adaptor.

**Sengaja tidak dibangun.** Loyalti di luar satu program poin yang aktif, royalti, OTP loyalti, integrasi Cloudbeds dan Jurnal (semuanya tidak dipakai, D1), aplikasi pelanggan yang perlu di-install, dasbor kanal terpisah. **Tinjau ulang bila:** platform delivery mensyaratkan bentuk integrasi tertentu (lihat Asumsi A9) atau klien mengaktifkan fitur yang kini tidak dipakai.

---

## Prinsip 8. Migrasi adalah impor satu arah plus laporan pembanding, bukan integrasi dengan Runchise

**Pernyataan.** Peralihan dilakukan dengan mengimpor berkas ekspor Runchise (data induk, saldo awal per cut-off, riwayat penjualan, hutang/piutang, poin loyalti) ke sistem baru, lalu membandingkan hasil kedua sistem lewat laporan selama uji paralel; sistem baru tidak pernah membaca atau menulis ke Runchise secara langsung.

**Melayani DASAR.**
- D4 "Peralihan dari Runchise gagal".
- D5 Peralihan: satu outlet percontohan paralel, cut-off awal periode 26, Runchise hidup sampai go-live penuh.
- D6 Data induk terimpor dan terperiksa; D6 POS uji paralel 1 outlet; D6 Puncak: semua outlet pindah, Runchise dimatikan.
- D5 Lingkup: migrasi semua riwayat penjualan.

**Konsekuensi arsitektur.**
- Modul impor: berkas masuk, divalidasi, ditampilkan laporan pemeriksaan (jumlah baris, total, data yang ditolak), lalu dimuat. Impor bisa diulang dengan aman sampai dinyatakan benar.
- Saldo awal (stok, kas/bank, hutang, piutang, poin) dimuat sebagai dokumen saldo awal per tanggal cut-off, sehingga masuk buku mutasi dan buku besar lewat jalur Prinsip 3 sampai 5.
- Riwayat penjualan lama disimpan sebagai arsip baca saja untuk laporan dan perbandingan, tidak dijurnal ulang (pembukuan lama ada di Excel, D1).
- Uji paralel: laporan harian pembanding total penjualan per metode bayar antara sistem baru dan ekspor Runchise.
- Peluncuran per outlet: outlet adalah data, jadi menambah outlet berikutnya = mengaktifkan lokasi dan memasang tablet, tanpa perubahan arsitektur.

**Sengaja tidak dibangun.** Sinkronisasi dua arah atau konektor API ke Runchise, alat migrasi generik, kemampuan menjalankan kedua sistem sebagai satu sumber kebenaran. **Tinjau ulang bila:** Runchise tidak menyediakan ekspor yang memadai untuk data tertentu (lihat Asumsi A10), sehingga perlu jalur pengambilan lain.

---

## (a) Asumsi eksplisit karena DASAR.md diam

| No | Asumsi | Dasar diam di | Dampak bila salah |
| --- | --- | --- | --- |
| A1 | Volume transaksi per outlet, jumlah menu, bahan, dan pengguna cukup kecil untuk satu server dan satu database (skala satu badan usaha, 11 lokasi) | D2 Konteks (volume tidak disebut) | Perlu replika baca atau memecah beban laporan |
| A2 | Server pusat di-hosting di cloud dengan layanan database terkelola yang menyediakan backup harian dan pemulihan titik waktu | D5 Anggaran tidak disebut; D6 Ketahanan data | Bila harus on-premise, tim menanggung operasi backup sendiri |
| A3 | Satu shift dan satu laci melekat pada satu tablet; tablet lain di outlet yang sama (bila ada) menjual dengan shift masing-masing atau hanya mengambil pesanan | D2 "beberapa tablet" dan "satu laci bergantian" tanpa rincian | Perlu berbagi bill/shift antar-tablet, memicu tinjauan Prinsip 2 |
| A4 | Bill terbuka tidak perlu dipindah antar-tablet saat offline | Tidak disebut | Sama dengan A3 |
| A5 | Tablet Android yang ada mampu menjalankan aplikasi dengan database lokal; printer LAN mendukung protokol cetak struk standar | D5 Perangkat dan Printer (merek tidak diketahui) | Perlu daftar perangkat yang didukung atau penggantian perangkat |
| A6 | FEFO dan pelacakan lot/kedaluwarsa wajib di gudang utama; di outlet cukup tanggal kedaluwarsa pada penerimaan tanpa pemilihan lot saat penjualan | D5 Lingkup menyebut FEFO tanpa rincian lokasi | Penjualan perlu memotong per lot, menambah kerumitan di kasir |
| A7 | Satu program loyalti poin cukup dihitung di server; poin tidak perlu ditukar saat outlet offline | D1 menyebut satu program aktif, perilaku offline tidak disebut | Perlu salinan saldo poin di tablet |
| A8 | Dokumen yang tiba setelah periode ditutup diposting ke periode terbuka berikutnya dengan penanda, kecuali akuntan membuka kembali periode | D6 "batas transaksi telat" belum ditetapkan | Aturan periode perlu disesuaikan |
| A9 | Platform delivery menyediakan cara integrasi yang bisa dipakai (API atau minimal ekspor); bila tidak, input manual di kasir menjadi jalur utama | Mekanisme integrasi tidak disebut | Kanal delivery kembali manual; rekonsiliasi H+1 lebih berat |
| A10 | Runchise menyediakan ekspor berkas untuk data induk, saldo, riwayat penjualan, hutang/piutang, dan poin | Tidak disebut | Perlu pengambilan data alternatif |
| A11 | Pembayaran QR meja memakai penyedia pembayaran online yang sama dengan QRIS dinamis | D2 "bayar dulu", penyedia tidak disebut | Satu adaptor pembayaran tambahan |
| A12 | Laporan pajak selain PB1 tidak dibutuhkan di awal | D5 Pajak (masih terbuka) | Tambah aturan posting dan laporan, tanpa ubah arsitektur |
| A13 | Prioritas antar-nilai inti: jualan tidak berhenti dan tidak kehilangan transaksi di atas kenyamanan fitur lain | D3 urutan prioritas tidak disebut | Bila klien memprioritaskan hal lain, trade-off Prinsip 2 perlu ditimbang ulang |

---

## (b) Komponen minimal

```
                     +-------------------------------------------------+
  Tablet kasir (n)   |  SERVER PUSAT (satu deploy, TypeScript)         |
  +---------------+  |                                                 |
  | Aplikasi POS  |  |  Modul: Data Induk | Penjualan | Stok           |
  | (Android,     |--+-> Gudang & Pembelian | Akuntansi | Integrasi   |
  |  DB lokal,    |<-+-- Pengguna & Audit | Impor Migrasi | Laporan     |
  |  antrean      |  |                                                 |
  |  kirim)       |  |  API: terima dokumen (naik) / data induk (turun)|
  +-------+-------+  +----------+-----------------+--------------------+
          | LAN                  |                 |
  +-------v-------+     +--------v--------+  +-----v--------------+
  | Printer struk |     | Database        |  | Penyimpanan berkas |
  | & dapur       |     | relasional      |  | (foto nota, waste, |
  +---------------+     | + backup harian |  |  surat jalan)      |
                        | + pemulihan PIT |  +--------------------+
                        +-----------------+
  Pengguna web (back-office per peran: supervisor, gudang, admin,
  akuntan, owner)  ---> aplikasi web dilayani server pusat yang sama
  Pelanggan (HP)   ---> halaman QR meja dilayani server pusat yang sama
  Platform luar    ---> adaptor GoFood/GrabFood/ShopeeFood, pembayaran QRIS
  Runchise         ---> berkas ekspor (satu arah, hanya saat migrasi)
```

Daftar bagian yang harus dirawat: (1) aplikasi POS Android, (2) satu server pusat dengan aplikasi web back-office dan halaman QR meja, (3) satu database relasional, (4) satu penyimpanan berkas. Ditambah kode bersama TypeScript (tipe dokumen, aturan uang dan tanggal bisnis) yang dipakai (1) dan (2).

---

## (c) Risiko terbesar desain ini

Risiko terbesar ada di Prinsip 2: karena tablet sengaja tidak saling sinkron dan tidak ada hub lokal, semua kebenaran operasional outlet saat offline tersebar di beberapa tablet yang masing-masing menyimpan dokumen belum terkirim. Bila sebuah tablet rusak, hilang, direset, atau datanya terhapus sebelum internet kembali, transaksi di dalamnya hilang permanen, dan ini persis kegagalan "transaksi hilang" yang paling dijaga DASAR. Nomor urut per perangkat hanya mendeteksi kehilangan itu, tidak mencegahnya. Asumsi A3 dan A4 (satu laci satu tablet, bill tidak berpindah saat offline) juga belum diuji pada alur outlet nyata; bila keliru, jalan keluarnya adalah menambah hub lokal atau sinkronisasi antar-tablet, yang justru komponen paling rumit yang dihindari desain ini. Mitigasi yang masih sederhana: penyimpanan lokal yang tahan matinya daya, peringatan keras bila antrean kirim menua, larangan logout/reset tablet selama antrean belum kosong, dan uji ketahanan di outlet percontohan sebelum peluncuran ke outlet lain.
