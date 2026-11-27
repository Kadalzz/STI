# DASAR: kebutuhan dasar dari blueprint

Sumber tunggal: `docs/BLUEPRINT.md` (715 baris, dibaca penuh). Tiap poin memuat nama bagian sumbernya dalam kurung siku.
Aturan dokumen ini:

- Bila blueprint tidak menyebut sesuatu, ditulis **"tidak disebut di blueprint"**.
- Bila poin bukan kutipan langsung melainkan rumusan dari beberapa bagian, ditandai **[tersirat]** dan bagian sumbernya disebut.
- Dokumen ini sengaja **tidak memuat pilihan solusi teknis** blueprint (arsitektur, tabel, teknologi). Itu bahan Tahap 3, bukan dasar.

---

## 1. Masalah dan alasan klien meninggalkan Runchise

| Poin | Isi | Sumber |
| --- | --- | --- |
| Tujuan dokumen | Sistem baru adalah "pengganti Runchise": POS F&B terintegrasi stok outlet dan gudang utama | [Judul dan paragraf pembuka] |
| **Alasan klien meninggalkan Runchise** | **Tidak disebut di blueprint.** Tidak ada bagian yang menulis keluhan, biaya langganan, kegagalan, atau pemicu keputusan pindah | [seluruh dokumen] |
| Kondisi Runchise saat ini (fakta, bukan alasan) | 11 lokasi (9 outlet/brand, 1 gudang, 1 lokasi pusat); langganan mencakup 10 lokasi dan 10 perangkat POS; gudang sudah tutup periode Oktober di Runchise | [Adaptasi dari Runchise > Temuan Runchise] |
| Fitur Runchise yang terpasang tapi tidak terpakai | Modul royalti tanpa skema terpasang; OTP loyalti saldo Rp 0; integrasi akuntansi (Jurnal) dan Cloudbeds "tidak dipakai saat ini" | [Adaptasi dari Runchise > Temuan Runchise; tabel Keputusan per fitur] |
| Fitur Runchise yang dipakai aktif | GoFood/GrabFood terintegrasi di 8 lokasi; QR order dipakai pelanggan (riwayat penjualan penuh transaksi "Online Ordering - QRIS"); dasbor penjualan harian dipakai owner; breakdown di gudang dipakai hampir tiap hari; satu program loyalti poin aktif | [Adaptasi dari Runchise > 3 hal yang perlu dinaikkan; Temuan Runchise] |
| Cara Runchise dipakai yang tidak diikuti | Stok opname ala Runchise tidak diikuti; diganti stok otomatis per shift, hitung kas buta, dan opname bulanan | [Adaptasi dari Runchise, paragraf pembuka] |
| Kondisi pembukuan saat ini | Akuntan internal, pembukuan "saat ini Excel" | [Keputusan klien > Keuangan] |
| Masalah yang diharapkan terpecahkan **[tersirat]** | (a) pembukuan otomatis dari transaksi (jurnal otomatis, hutang, piutang, laba rugi, arus kas, neraca) menggantikan Excel; (b) pengawasan stok dan kas lebih ketat daripada Runchise (hitung sampel tiap shift, hitung kas buta, selisih kumulatif); (c) stok outlet dan gudang utama dalam satu sistem | [Keputusan klien > Keuangan; Adaptasi dari Runchise; Pengaman stok] |

Catatan: poin "tersirat" di atas adalah dugaan dari fitur yang diminta, bukan alasan yang dinyatakan klien. Alasan sebenarnya perlu dikonfirmasi manusia (lihat Tahap 4).

---

## 2. Pengguna dan alur kerja harian

Sumber umum: [Role & hak akses; Kemudahan untuk karyawan; Flow transaksi POS; Flow tutup shift; Flow gudang].

Tingkat kemampuan: pengguna harian (kasir, staf outlet, staf gudang, supervisor) adalah "SDM dengan kemampuan standar"; bahasa layar sederhana, istilah akuntansi dan teknis hanya di produk Akuntansi [Kemudahan untuk karyawan].

| Pengguna | Alur kerja harian | Sumber |
| --- | --- | --- |
| Kasir | Buka shift (wajib) dengan konfirmasi kas awal → pilih tipe pesanan (dine-in, takeaway, delivery) → tambah item → kirim ke dapur (stok terpotong) → diskon → bayar (tunai, QRIS, EDC, lainnya, bisa gabungan) → cetak struk, laci terbuka → catat kas keluar → tutup shift: hitung stok sampel acak 5–10 bahan, hitung uang laci per pecahan tanpa melihat angka sistem, isi alasan selisih, tentukan kas sisa dan setoran | [Flow transaksi POS; Flow tutup shift; Kas laci] |
| Supervisor outlet | PIN untuk diskon di atas batas, void item/bill, ACC selisih kas dan tutup shift, catat setoran sementara, ajukan permintaan barang ke gudang, terima kiriman, tindak lanjut stok minus, tandai/koreksi waste | [Role & hak akses; Flow transaksi POS; Kas laci; Pengaman stok] |
| Staf outlet | Catat waste (alasan + foto), terima barang vendor langsung (PO outlet), hitung fisik sampel | [Pengaman stok; Peta alur stok; Role & hak akses] |
| Staf gudang | Siapkan dan kirim barang, terima barang supplier dengan foto surat jalan, produksi bahan setengah jadi dan breakdown | [Role & hak akses; Flow gudang] |
| Kepala gudang | ACC permintaan outlet (penuh/sebagian/tolak), buat PO, approve opname bulanan, kejar kiriman terlambat diterima | [Flow gudang; Role & hak akses] |
| Admin / Purchasing | Buat PO supplier, kelola data induk (bahan, vendor, menu, harga, resep, batas persetujuan), lihat HPP dan laba | [Role & hak akses] |
| Owner | Approve PO, refund (PIN owner), kelola pengguna dan role, lihat audit log, pantau dasbor penjualan, pembelian, biaya, laba per outlet dan periode | [Role & hak akses; Keputusan dari review celah > Dashboard owner] |
| Akuntan (Bu Maya menutup buku) | Jurnal otomatis dari transaksi, antrian jurnal gagal, hutang/piutang, rekonsiliasi bank, jurnal penyesuaian, biaya dan aset tetap, tutup buku periode 26–25, ekspor Excel; hanya satu orang boleh mengoreksi jurnal dan membuka kembali periode | [Keputusan klien > Keuangan; Keputusan dari review celah; Role & hak akses] |
| Pelanggan (QR meja) | Memesan dari HP tanpa install, bayar dulu | [Keputusan dari review celah > QR meja; Arsitektur] |

Konteks pemakaian:

- 9–10 outlet milik sendiri, satu badan usaha [Keputusan klien > Skala]. Jumlah go-live dan rencana 12 bulan masih terbuka [Keputusan terbuka].
- 3 shift per hari, satu laci bergantian [Keputusan klien > POS].
- Outlet bisa buka melewati tengah malam (jam cut-off hari penjualan, misal 04.00) [Aturan bisnis > Aturan lain].
- Beberapa tablet kasir di satu outlet [Offline & sinkronisasi].
- Tipe pesanan: dine-in, takeaway, delivery (GoFood, GrabFood, ShopeeFood, kurir sendiri), plus affiliate, compliment [Flow transaksi POS; Keputusan klien > POS; Adaptasi]. Arti "affiliate" terbuka [Keputusan terbuka].
- Pajak PB1 10% belum termasuk harga; tanpa service charge; pembulatan Rp 500 [Keputusan klien > POS].- 7 vendor mengirim langsung ke outlet; selebihnya barang lewat Gudang Utama [Keputusan klien > Struktur produk, Stok].
- Volume transaksi per outlet, jumlah menu, jumlah bahan, jumlah pengguna per outlet: **tidak disebut di blueprint**.

---

## 3. Nilai inti sistem

Blueprint **tidak punya bagian "nilai inti"**. Rumusan berikut **[tersirat]**, disusun dari bagian yang disebut.

1. **Jualan tidak pernah berhenti.** Kasir tidak menunggu internet; POS tetap jalan saat internet, gudang, atau akuntansi mati [Offline & sinkronisasi; Arsitektur sistem].
2. **Stok dan kas outlet bisa dipercaya per shift**, dengan pengawasan terhadap kebocoran: stok akhir otomatis, hitung sampel acak, hitung kas buta, waste wajib alasan, selisih tanpa toleransi [Pengaman stok; Flow tutup shift; Kas laci].
3. **Transaksi menjadi pembukuan tanpa input ulang**: jurnal otomatis, laba rugi, arus kas, neraca, tutup buku periode 26–25 [Keputusan klien > Keuangan; Integrasi antar-produk].
4. **Stok outlet dan gudang utama saling terhubung** (permintaan, ACC, kirim, terima, retur, produksi) [Flow gudang; Peta alur stok].
5. **Mudah dipakai SDM standar** [Kemudahan untuk karyawan].
6. **Tidak kehilangan kanal yang sudah dipakai pelanggan** (QR meja, GoFood/GrabFood) saat pindah [Adaptasi dari Runchise > 3 hal yang perlu dinaikkan; Keputusan klien > Pembayaran].

Urutan prioritas antar nilai di atas: **tidak disebut di blueprint**.

---

## 4. Kegagalan yang paling mahal

Blueprint **tidak merangking** kegagalan dan tidak punya bagian "risiko". Daftar berikut **[tersirat]** dari apa yang dijaga secara eksplisit, tanpa urutan resmi.

| Kegagalan | Mengapa mahal menurut blueprint | Sumber |
| --- | --- | --- |
| Penjualan terhenti saat internet atau listrik mati | Seluruh desain offline, UPS, dan modem cadangan ada untuk mencegahnya; "kasir tidak pernah menunggu internet" | [Offline & sinkronisasi; Arsitektur sistem] |
| Kas laci atau stok bocor tanpa terdeteksi | Pengaman berlapis (hitung buta, sampel acak, selisih kumulatif, batas persetujuan, foto nota) | [Kas laci; Pengaman stok; Keputusan lanjutan review ketiga] |
| Transaksi hilang di jalan ke pembukuan | Ada nomor urut dan total kontrol harian khusus untuk mendeteksinya | [Keputusan lanjutan review kedua; Aturan integrasi] |
| Pembukuan salah atau tidak bisa ditutup | Tutup buku pertama harus disetujui akuntan; jurnal gagal masuk antrian; periode terkunci | [Roadmap fase; Keputusan dari review celah] |
| Salah harga, salah HPP, salah penilaian stok | Harga standar, PPV, versi resep dan harga, penilaian ulang stok | [Keputusan lanjutan review kedua; Aturan bisnis & rumus] |
| Kehilangan kanal pelanggan saat pindah | QR order dan GoFood/GrabFood sudah dipakai di Runchise | [Adaptasi dari Runchise > 3 hal] |
| Peralihan dari Runchise gagal (saldo awal, riwayat, hutang/piutang, poin loyalti) | Peluncuran bertahap, paralel, impor saldo awal, migrasi riwayat | [Keputusan lanjutan review kedua; Roadmap fase 7; Keputusan klien > Migrasi; Temuan Runchise] |
| Fraud oleh orang dalam (void, refund, diskon, kas keluar) | PIN supervisor/owner, audit log yang tidak bisa diedit | [Flow transaksi POS > Void dan refund; Role & hak akses] |
| Jadwal tidak masuk akal | Target klien 2–4 bulan "belum cocok dengan lingkup" | [Roadmap fase paragraf bawah; Keputusan terbuka] |

Biaya uang dari tiap kegagalan (nilai rupiah, frekuensi): **tidak disebut di blueprint**.

---

## 5. Kendala

| Kendala | Isi | Sumber |
| --- | --- | --- |
| Perangkat kasir | Tablet Android. Merek dan perangkat yang sudah ada belum diketahui | [Keputusan klien > Perangkat; Keputusan terbuka] |
| Printer | Printer LAN (klien). Bagian offline menyebut LAN/Bluetooth. Merek: tidak disebut | [Keputusan klien > Perangkat; Offline & sinkronisasi] |
| Listrik | "Listrik kadang padam". Mitigasi yang tertulis: UPS untuk router, tablet, printer | [Keputusan klien > Perangkat; Offline & sinkronisasi > Perangkat keras] |
| Internet | Kadang terganggu (dasar desain offline); QRIS dinamis butuh internet. Kualitas, penyedia, kecepatan per outlet: **tidak disebut di blueprint**. Mitigasi tertulis: modem cadangan SIM data | [Offline & sinkronisasi] |
| Tim | "Tim kecil"; "satu orang satu modul". Jumlah dan keahlian tim developer: **tidak disebut di blueprint** (butir terbuka). Dari instruksi pengguna (di luar blueprint): dua orang dengan agen AI | [Stack teknis; Keputusan dari review celah > Arsitektur; Keputusan terbuka] |
| Waktu | Target klien go-live 2–4 bulan, dinilai belum cocok dengan lingkup. Durasi belum ditetapkan. Dari instruksi pengguna (di luar blueprint): tanpa tenggat | [Keputusan klien > Skala; Roadmap fase] |
| Anggaran | **Tidak disebut di blueprint** | — |
| Bahasa/stack | TypeScript di semua aplikasi (sudah ditetapkan di blueprint dan ditegaskan pengguna) | [Stack teknis & struktur proyek] |
| Lingkup | Penuh: POS, gudang utama, akuntansi lengkap, FEFO, integrasi delivery sejak awal, migrasi semua riwayat penjualan | [Keputusan klien; Roadmap fase] |
| Peralihan | Satu outlet percontohan paralel dengan Runchise; cut-off di awal periode 26; Runchise tetap hidup sampai go-live penuh | [Keputusan lanjutan review kedua; Roadmap fase 7] |
| Pajak/regulasi | PB1 10%; apakah PPh dan laporan pajak dibutuhkan masih terbuka | [Keputusan klien; Keputusan terbuka] |
| Perilaku pengguna | SDM standar; kemampuan teknis rendah | [Kemudahan untuk karyawan] |
| Keuangan | 14 rekening bank dan 1 kas; setoran outlet tunai; QRIS langsung ke bank; piutang online food H+1 | [Keputusan klien > Keuangan] |

---

## 6. Ukuran berhasil

Blueprint tidak punya bagian "ukuran keberhasilan" tunggal. Yang tertulis eksplisit adalah gerbang tiap fase dan beberapa angka non-fungsional.

| Ukuran | Isi | Sumber |
| --- | --- | --- |
| Puncak | Go-live penuh: semua outlet pindah, Runchise dimatikan | [Roadmap fase 7] |
| Data induk | Data induk Runchise terimpor dan terperiksa | [Roadmap fase 1] |
| POS | Uji coba 1 outlet paralel dengan Runchise | [Roadmap fase 2] |
| Kas dan stok | Resep semua menu terisi; selisih kas shift bisa dijelaskan | [Roadmap fase 3] |
| Gudang | Gudang utama siap melayani outlet percontohan; opname pertama selesai; transfer terhubung ke stok outlet | [Roadmap fase 4] |
| Pembukuan | Jurnal harian cocok dengan penjualan dan nilai stok; tutup buku pertama disetujui akuntan | [Roadmap fase 5 dan 6] |
| Kecepatan | Respons POS < 300 ms untuk tambah item | [Stack teknis > Non-fungsional] |
| Ketahanan data | Backup harian dan pemulihan ke titik waktu tertentu | [Stack teknis > Non-fungsional] |
| Ketepatan | Semua uang integer Rupiah; waktu UTC, tampil WIB | [Stack teknis > Non-fungsional] |
| Pemakaian | Kasir tidak menunggu internet; indikator online/offline dan jumlah transaksi belum terkirim | [Offline & sinkronisasi] |
| Target tak terukur lainnya (uptime, kecepatan tutup shift, tingkat kesalahan, kepuasan pengguna, penghematan biaya) | **Tidak disebut di blueprint** | — |
| Batas angka (batas persetujuan, jatah pemakaian, batas transaksi telat) | Belum ditetapkan | [Keputusan terbuka] |

---

## Addendum (ditambahkan setelah Tahap 2, ditemukan di Tahap 3)

Kendala klien yang terlewat di bagian 5 dan **tidak dilihat** perancang Tahap 2:

| Kendala | Isi | Sumber |
| --- | --- | --- |
| Struktur produk | Klien menyatakan POS (dengan stok outlet), Warehouse, dan Akuntansi "berdiri sendiri dan terintegrasi", dengan data induk di satu modul pusat. Alasan klien: **tidak disebut di blueprint** | [Keputusan klien > Struktur produk; Lingkup & asumsi] |
| Tim vs pembagian kerja | Blueprint mengasumsikan "satu orang satu modul" (empat modul), sedangkan tim dari pengguna adalah dua orang | [Keputusan dari review celah > Arsitektur] |
