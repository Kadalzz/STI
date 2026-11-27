# Blueprint POS F&B + Warehouse

Nov 8, 2026 · @Richard

Dokumen acuan sebelum coding: alur, ERD, aturan bisnis, role, dan roadmap untuk POS F&B terintegrasi stok outlet (WR) dan gudang utama, pengganti Runchise.

> **Catatan penyelarasan (2026-11-22).** Rancangan yang berlaku adalah `docs/RANCANGAN-V2.md`; keputusan tercatat di `docs/DECISIONS.md`. Bagian blueprint yang berubah diberi penanda "Diselaraskan dengan V2" di bawah judulnya: Lingkup & asumsi, Arsitektur sistem, Segitiga integrasi, Integrasi antar-produk, Flow gudang, Aturan bisnis & rumus, Role & hak akses, Offline & sinkronisasi, Stack teknis, Roadmap fase, Keputusan klien, Keputusan terbuka. Bagian lain tidak berubah. Perubahan utama: tiga produk (POS+WR, Gudang Besar, Akuntansi) tanpa Backoffice pusat; Akuntansi hanya membaca; Gudang Utama diganti nama Gudang Besar dan hanya breakdown; resep batch dibuat di outlet.

## Lingkup & asumsi

> **Diselaraskan dengan V2:** tiga produk; "database sendiri per produk" diganti klaster-1 (`pos`, `gb`) dan klaster-2 (`akt`) dengan replika baca (V2 bagian 1-2); POS tanpa Warehouse memakai salinan lokal tidak berlaku (V2 bagian 3).

Sistem terdiri dari tiga produk yang berdiri sendiri dan saling terintegrasi: POS (kasir, shift, QR meja, dan WR/stok outlet di dalamnya, bisa offline), Warehouse (Gudang Utama), dan Akuntansi. Tiap produk punya database sendiri dan bertukar peristiwa lewat jalur integrasi.

| Istilah | Arti | Contoh |
| --- | --- | --- |
| Gudang Utama | Gudang pusat, menerima barang dari supplier, meng-ACC permintaan outlet. Bisa juga dapur produksi (central kitchen) | GU-01 |
| WR (Warehouse Outlet) | Gudang kecil di outlet. Semua penjualan POS memotong stok di sini. Bagian dari produk POS | WR-SDR (outlet Sudirman) |
| Outlet | Tempat jualan: POS, meja, dapur, printer. Satu outlet punya satu WR | OUT-SDR |
| Shift | Sesi kerja kasir, dibuka dan ditutup dengan hitung kas laci; stok berjalan otomatis | Pagi 07–15, Sore 15–23 |
| Bahan | Barang yang distok (beras, ayam, cup) | — |
| Menu | Barang yang dijual di POS, punya resep | Nasi Ayam Geprek |
| Bahan setengah jadi | Hasil produksi yang juga distok | Sambal, kaldu |

Asumsi yang dipakai di dokumen ini (dikonfirmasi di bagian Keputusan terbuka):

- Multi-outlet, satu Gudang Utama melayani semua outlet.
- POS, Warehouse, dan Akuntansi dapat dipakai terpisah. POS tanpa Warehouse: WR membuat PO ke vendor dan mencatat penerimaannya, dan master bahan serta vendor memakai salinan lokal.
- Satu outlet = satu WR. Pemisahan per station (dapur, bar) ditunda.
- Metode HPP: harga standar per bahan, ditinjau tiap periode oleh akuntan (menggantikan rata-rata bergerak).
- Stok per shift berjalan otomatis: stok akhir shift 1 menjadi stok awal shift 2 tanpa input kasir. Tutup shift mencatat snapshot stok akhir dan buka shift menampilkannya sebagai stok awal; kasir menghitung kas laci per shift, dan sistem memilih acak 5–10 bahan kunci untuk dihitung fisik; hasilnya menjadi stok baru.
- Menu diblokir otomatis saat stok bahan di WR tidak cukup, dan terbuka lagi otomatis saat bahan tersedia. Sebelum habis ada peringatan stok menipis.
- Delivery GoFood/GrabFood/ShopeeFood diintegrasikan lewat API sejak awal (keputusan klien); input manual hanya cadangan saat integrasi terganggu.
- Mata uang Rupiah, pajak PB1 10% bisa diatur per produk dan per tipe pesanan.

## Keputusan dari review celah

Hasil review celah sistem, dijawab oleh Richard. Keputusan ini menggantikan rancangan sebelumnya bila bertentangan.

| Area | Keputusan | Dampak pada rancangan |
| --- | --- | --- |
| Cek stok | Sampel 5-10 bahan kunci dihitung fisik setiap tutup shift; sisanya otomatis | Langkah "hitung sampel stok" ditambahkan di tutup shift; selisih tercatat per shift |
| Status gudang | Gudang Utama satu badan usaha dengan outlet | Kiriman gudang adalah perpindahan antar-unit, tanpa PPN; ada eliminasi di laporan gabungan |
| Biaya non-stok | Modul input biaya, jurnal manual, dan aset tetap di Akuntansi | Layar baru: input biaya, jurnal penyesuaian, aset tetap dan penyusutan |
| Arsitektur | Satu aplikasi modular dulu; skema database terpisah per modul; komunikasi hanya lewat peristiwa; satu orang satu modul | Setiap modul punya folder, kontrak peristiwa, dan tes sendiri; bisa dipecah jadi layanan nanti |
| Hitung biaya | Harga standar per bahan | Harga standar menjadi dasar HPP dan harga transfer gudang ke outlet; selisih terhadap harga beli dicatat terpisah |
| Data induk | Satu modul Backoffice pusat memegang bahan, satuan, vendor, outlet, menu, dan resep | Modul lain menerima salinan lewat peristiwa dan tidak membuat data induk sendiri |
| Stok minus | Penjualan tetap boleh; stok minus ditandai untuk dicek supervisor | Peringatan stok minus muncul di tutup shift |
| Platform delivery | Awal: pesanan diinput manual oleh kasir; integrasi API tahap berikutnya | Kanal GoFood, GrabFood, ShopeeFood dipilih kasir; piutang H+1 tetap tercatat |
| Barang dalam perjalanan | Ada batas waktu terima; selisih ditanggung gudang sampai diverifikasi | Status "terlambat diterima" dan antrian tindak lanjut untuk kepala gudang |
| ACC sebagian | Stok gudang dipesan saat ACC; sisa permintaan jadi pesanan menunggu | Ada stok dipesan di gudang dan status pesanan menunggu |
| Dashboard owner | Di Akuntansi | Dashboard ringkasan penjualan, pembelian, dan laba; stok real-time tetap di POS dan Warehouse |
| Bill terbuka saat tutup shift | Dipindah otomatis ke shift berikutnya; penjualan dihitung di shift saat dibayar | Penanda "dari shift sebelumnya" di bill |
| QR meja | QR tetap per meja; mengandalkan bayar dulu | Tidak ada kode sesi |
| Jurnal gagal | Antrian "perlu diperbaiki" di Akuntansi, lalu diproses ulang setelah dipetakan | Sinyal teknis kirim ulang boleh; tidak ada data bisnis yang dikirim balik |
| Transaksi telat | Dicatat di periode berjalan sebagai penyesuaian bertanda, dengan batas jumlah yang dilaporkan ke akuntan | Layar daftar transaksi telat untuk akuntan |
| Tutup periode | Satu orang; semua penutupan dan pembukaan kembali tercatat di log audit | Tanpa persetujuan kedua |

Yang masih terbuka: bahan non-resep (minyak, es batu, kemasan), persiapan bahan di outlet, kebutuhan batas pembelian, nomor urut peristiwa untuk mendeteksi kehilangan, login terpadu antar-modul, dan kelayakan go-live 2 sampai 4 bulan untuk seluruh lingkup.

**Keputusan lanjutan (review kedua)**

- Potong stok saat pesanan dikirim ke dapur, bukan saat bayar. Bill terbuka yang pindah shift tidak membuat selisih palsu.
- Selisih harga beli terhadap harga standar masuk akun selisih harga beli (PPV) terpisah. Harga standar ditinjau tiap periode oleh akuntan, dan stok yang ada dinilai ulang dengan jurnal otomatis saat harga standar berubah. Peristiwa membawa harga yang berlaku saat kejadian.
- Satu Backoffice pusat menggantikan Backoffice POS: menu, resep, bahan, vendor, outlet, harga, dan kategori biaya ada di sana. Master bahan di Warehouse dihapus. Resep dan harga punya versi dengan tanggal berlaku; peristiwa penjualan membawa nomor versi resep.
- Peluncuran bertahap: satu outlet percontohan berjalan paralel dengan Runchise, lalu gelombang berikutnya. Tanggal potong di awal periode 26. Saldo awal stok, hutang, dan piutang dimasukkan per outlet.
- Permintaan koreksi dari Akuntansi hanya membawa nomor dokumen dan catatan singkat, tanpa angka atau data akuntansi. Ini satu-satunya aliran balik dari Akuntansi dan bukan data bisnis; aturan satu arah tetap berlaku untuk data.
- Kas keluar dari laci dicatat kasir di POS dengan kategori baku, dikirim ke Akuntansi sebagai peristiwa; akuntan tidak menginput ulang.
- Dashboard owner di Akuntansi hanya berisi angka keuangan: penjualan, pembelian, biaya, dan laba per outlet dan periode.
- Hitung fisik sampel tiap shift: bahan dipilih acak oleh sistem dari daftar bahan kunci. Hasil fisik menjadi stok baru lewat penyesuaian bertanda shift, dan selisih nilainya tercatat sebagai biaya selisih stok.
- Dimensi outlet dan unit wajib ada di semua peristiwa sejak awal, plus nomor urut per sumber dan total kontrol harian untuk mendeteksi peristiwa hilang.

**Keputusan lanjutan (review ketiga)**

- Item dibatalkan setelah dikirim ke dapur selalu dicatat waste dan butuh PIN supervisor; stok tidak dikembalikan otomatis.
- HPP dijurnal dari peristiwa pemakaian stok (saat kirim ke dapur); pendapatan dari peristiwa bayar. Bill terbuka di akhir periode menimbulkan selisih waktu kecil yang diterima.
- Sumber kebenaran stok WR adalah server outlet pusat. Tablet menyimpan salinan untuk offline lalu disinkronkan; QR membaca dari server. Stok minus saat offline ditandai.
- Pengawasan: selisih kumulatif per bahan, outlet, dan shift dilaporkan; penyesuaian di atas batas butuh persetujuan; kas keluar di atas batas butuh PIN supervisor dan foto nota. Batas diatur di Backoffice pusat.
- Urutan pembangunan: kontrak peristiwa dan Backoffice pusat dulu (satu pemilik untuk paket peristiwa), lalu modul lain paralel dengan data tiruan.
- Masa peralihan: Gudang Utama pindah lebih dulu atau bersamaan dengan outlet percontohan. Akuntansi mengimpor jurnal ringkasan Runchise untuk outlet yang belum pindah.
- API sinkron POS dideploy terpisah dari modul lain sejak awal, kode tetap satu repositori.
- Bahan non-resep (minyak, es batu, kemasan, tisu) memakai jatah pemakaian per hari atau per porsi di data bahan; sisanya dikoreksi lewat hitung fisik sampel.
- Permintaan koreksi dari Akuntansi memakai alasan baku dan catatan pendek tanpa angka.

## Kemudahan untuk karyawan

Pengguna harian (kasir, staf outlet, staf gudang, supervisor) adalah SDM dengan kemampuan standar. Prinsipnya:

- Bahasa di layar sederhana, kalimat pendek, kata sehari-hari. Tombol berupa kata kerja.
- Istilah akuntansi dan teknis hanya muncul di produk Akuntansi (dipakai akuntan). Di POS, WR, Warehouse, Backoffice, dan QR meja tidak ada.
- Satu layar satu tujuan, langkah berurutan, angka sistem yang bisa dihitung otomatis tidak diminta diisi manual.
- Istilah di dokumen teknis tetap dipakai oleh tim pengembang; yang berubah hanya teks di layar.

| Istilah teknis (internal) | Tulisan di layar karyawan |
| --- | --- |
| PAR min / PAR ideal | Batas minimum / Stok ideal |
| Snapshot stok akhir | Stok akhir shift |
| FEFO | Pakai yang paling dekat kedaluwarsa |
| Modifier | Pilihan tambahan |
| Breakdown | Pecah bahan |
| Posting penerimaan (GRN) | Simpan penerimaan |
| Harga transfer | Harga satuan |
| Tagihan antar-unit | Nomor dokumen |
| PB1 10% | Pajak 10% (struk tetap tertulis PB1) |
| Closed Bill | Bayar dulu, pesanan langsung masuk dapur |
| TRANSFER\_LOSS | Selisih dicatat |

## Arsitektur sistem

> **Diselaraskan dengan V2:** Backoffice pusat dibubarkan, data induk dibagi POS dan Gudang Besar (V2 bagian 3); Akuntansi hanya membaca, permintaan koreksi dan kunci periode ke POS/Gudang dihapus (V2 bagian 1, 4, 5.3); jalur peristiwa antar-modul diganti dokumen + HTTP intake antara POS dan Gudang Besar (V2 bagian 4).

```mermaid
flowchart TB
  BO["Backoffice pusat<br/>data induk: bahan, satuan, vendor, outlet, menu, resep, harga standar, kategori biaya"]
  POS["POS (termasuk WR)<br/>kasir, shift, kas laci, WR, QR meja, layar dapur"]
  WH["Warehouse (Gudang Utama)<br/>PO, penerimaan, ACC, kirim, retur, produksi, opname"]
  AK["Akuntansi (hanya menerima)<br/>jurnal, buku besar, hutang, piutang, bank, laporan"]
  BO --> POS
  BO --> WH
  BO --> AK
  POS <-->|peristiwa| WH
  POS -->|peristiwa| AK
  WH -->|peristiwa| AK
  AK -. "permintaan koreksi: nomor dokumen, alasan baku" .-> POS
  AK -. "permintaan koreksi" .-> WH
```

Jalur integrasi: peristiwa lewat antrian, ID unik, diulang sampai berhasil. Login bersama (SSO) dan backup/file dipakai semua modul.

Aplikasi dibangun modular: modul POS (dengan WR), Warehouse, Akuntansi, dan Backoffice pusat (data induk), masing-masing satu skema database dan satu pemilik. Backoffice pusat mengirim data induk ke semua modul. POS (dengan WR) dan Warehouse bertukar peristiwa dua arah; keduanya mengirim data transaksi ke Akuntansi satu arah. Akuntansi tidak mengirim data apa pun balik; satu-satunya pengecualian adalah permintaan koreksi (nomor dokumen, alasan baku, catatan pendek tanpa angka). API sinkron POS dideploy terpisah dari modul lain. POS mencetak struk dan tiket dapur langsung ke printer dan tetap berjalan saat internet, Warehouse, atau Akuntansi mati; peristiwa menunggu di antrian dan dikirim ulang begitu koneksi kembali.

## Segitiga integrasi

> **Diselaraskan dengan V2:** titik keempat (Backoffice) dan panah permintaan koreksi tidak berlaku; Akuntansi membaca replika baca-saja dari klaster POS+Gudang (V2 bagian 2, 4.3).

```mermaid
flowchart TB
  BO["BACKOFFICE PUSAT<br/>data induk"]
  AK["AKUNTANSI<br/>hanya menerima (satu arah)"]
  POS["POS + WR (Stok Outlet)"]
  WH["WAREHOUSE (Gudang Utama)"]
  BO --> AK
  BO --> POS
  BO --> WH
  POS -->|"penjualan, stok terpakai, kas shift, kas keluar, waste, terima vendor"| AK
  WH -->|"terima barang (hutang), transfer, produksi, selisih opname"| AK
  POS <-->|"permintaan, terima, retur / ACC, kiriman (harga standar)"| WH
```

POS dan Warehouse tidak membaca atau menerima data keuangan dari Akuntansi. Pengecualian: permintaan koreksi berisi nomor dokumen dan alasan baku, tanpa angka.

POS + WR dan Warehouse bertukar data dua arah (alur permintaan, ACC, kirim, terima, retur). Keduanya mengirim data transaksi ke Akuntansi satu arah, dan dari data itu Akuntansi membuat laporan keuangannya sendiri. Backoffice pusat adalah titik keempat: ia hanya mengirim data induk (bahan, satuan, vendor, outlet, menu, resep, harga standar, kategori biaya) ke tiga modul lain, dan menerima usulan data baru dari POS dan Warehouse. Dari Akuntansi hanya ada permintaan koreksi tanpa data keuangan.

## Integrasi antar-produk

> **Diselaraskan dengan V2:** hanya POS↔Gudang Besar yang bertukar dokumen (V2 bagian 4.2). Peristiwa ke Akuntansi, `master.published` dari Backoffice, `correction.requested`, dan `control.daily_total` diganti kontrak terbitan baca-saja, data induk berversi, `ringkasan_harian`, dan tanda batas (V2 bagian 3, 4.3-4.5).

Satu peristiwa (event) adalah satu fakta yang sudah terjadi, dengan ID unik, waktu, lokasi, dan isi. Pengirim menyimpannya di `event_outbox` dalam transaksi yang sama dengan datanya; penerima mencatatnya di `event_inbox` dan menolak duplikat. Penerima yang sedang mati tidak menghentikan pengirim.

| Peristiwa | Dari → ke | Isi utama | Efek di penerima |
| --- | --- | --- | --- |
| stock\_request.submitted | POS (WR) → Warehouse | outlet, bahan, qty, mendesak atau tidak | Masuk antrian ACC Gudang Utama |
| stock\_request.decided | Warehouse → POS | disetujui, sebagian, atau ditolak, plus alasan; stok gudang yang disetujui dipesan, sisa jadi pesanan menunggu | Status permintaan di WR |
| transfer.sent | Warehouse → POS | bahan, batch, kedaluwarsa, qty, harga standar per unit | WR: stok dalam perjalanan |
| transfer.received | POS (WR) → Warehouse | qty diterima per batch | Stok WR naik; selisih dicatat dan ditanggung gudang sampai diverifikasi |
| return.sent, return.received | POS ↔ Warehouse | bahan, batch, alasan, qty | Stok WR turun, lalu stok Gudang Utama naik |
| master.published | Backoffice → POS, Warehouse, Akuntansi | bahan, satuan, konversi, vendor, outlet, menu, resep dan harga (dengan versi dan tanggal berlaku), harga standar, kategori biaya | Salinan data induk lokal diperbarui; Akuntansi memakainya untuk pemetaan akun |
| sales.daily\_summary | POS → Akuntansi | per outlet, merchant, dan bank: penjualan, diskon, PB1, biaya MDR, kas, piutang online | Jurnal penjualan harian |
| cash.shift\_closed | POS → Akuntansi | kas dihitung, selisih, setoran | Jurnal selisih kas dan mutasi kas |
| stock.adjusted | POS → Akuntansi | waste, hasil hitung sampel, nilai | Jurnal beban waste dan selisih persediaan |
| supplier.received\_at\_wr | POS → Akuntansi | vendor, PO outlet, bahan, qty, nilai, nomor invoice, termin | Persediaan outlet dan hutang atau kas |
| transfer.received | POS → Akuntansi | kiriman dari Gudang Utama: bahan, qty diterima, harga transfer, nomor tagihan antar-unit | Pembelian outlet dari gudang (hutang antar-unit); dasar laba rugi per outlet |
| goods.received | Warehouse → Akuntansi | PO, supplier, nilai | Persediaan gudang dan hutang supplier |
| stock.transferred, produced, counted | Warehouse → Akuntansi | harga transfer dan nilai antar-lokasi, produksi, opname | Jurnal penjualan gudang (piutang antar-unit), produksi, selisih |
| stock.consumed | POS → Akuntansi | outlet, bahan, qty, harga standar saat kejadian, versi resep, waktu kirim ke dapur | Jurnal HPP dari pemakaian stok |
| cash.paid\_out | POS → Akuntansi | outlet, kategori biaya, nominal, foto nota, approver bila di atas batas | Jurnal biaya dari kas keluar laci |
| master.requested | POS, Warehouse → Backoffice | usulan vendor atau bahan baru, alasan | Masuk antrian persetujuan data induk |
| control.daily\_total | POS, Warehouse → Akuntansi | nomor urut terakhir per sumber, total penjualan harian per outlet, nilai stok akhir bulan | Mendeteksi peristiwa yang hilang |
| correction.requested | Akuntansi → POS, Warehouse | nomor dokumen, alasan baku, catatan pendek tanpa angka | Dokumen ditandai perlu dicek di pembuatnya |

Aturan integrasi:

- POS dan Warehouse tidak membaca database satu sama lain; semuanya lewat peristiwa.
- Data induk (bahan, satuan, vendor, outlet, menu, resep, harga standar, kategori biaya) dipegang Backoffice pusat dan dikirim ke modul lain lewat peristiwa; modul lain tidak membuat data induk sendiri. Resep dan harga punya versi dengan tanggal berlaku, dan peristiwa penjualan membawa nomor versi resep. POS yang berdiri sendiri memakai salinan lokal.
- Potong stok terjadi di POS (WR) saat pesanan dikirim ke dapur, bukan di Warehouse, jadi POS tidak menunggu Warehouse saat menjual. Stok WR bersumber dari server outlet; tablet menyimpan salinan untuk offline dan disinkronkan, dan QR meja membaca dari server.
- Aliran ke Akuntansi satu arah: Akuntansi hanya menerima peristiwa dari POS dan Warehouse. POS dan Warehouse tidak membaca atau menerima data apa pun dari Akuntansi. Akuntansi tidak mengubah data operasional; koreksi lewat peristiwa pembalik. Pengecualian satu-satunya: permintaan koreksi dari Akuntansi, hanya berisi nomor dokumen, alasan baku, dan catatan pendek tanpa angka. Setiap peristiwa membawa outlet atau unit, nomor urut per sumber, serta harga dan versi resep yang berlaku saat kejadian. Akuntansi mencocokkan nomor urut dan total kontrol harian untuk mendeteksi peristiwa hilang; jurnal yang gagal dibuat (misalnya akun belum dipetakan) masuk antrian perlu diperbaiki, bukan ditolak.

## Peta alur stok

```mermaid
flowchart LR
  SUP["Supplier"] -->|"PO, penerimaan"| GU["Gudang Utama<br/>stok pusat"]
  GU -->|kirim| WR["WR Outlet<br/>stok outlet"]
  WR -->|retur| GU
  WR -. "permintaan, lalu ACC" .-> GU
  VEN["7 Vendor<br/>kirim langsung ke outlet"] -->|"PO outlet, terima"| WR
  WR -->|resep| POS["POS<br/>penjualan, potong resep"]
  GU --- PRD["Produksi<br/>baku ke setengah jadi"]
  WR --- WST["Waste, selisih<br/>shift dan opname"]
  GU ==>|peristiwa| AK["Akuntansi (hanya menerima)"]
  WR ==>|peristiwa| AK
```

Setiap panah adalah satu baris di tabel `stock_movements` dengan tipenya sendiri (GRN, TRANSFER\_OUT, TRANSFER\_IN, RETURN, SALE, PRODUCTION\_IN/OUT, WASTE, SHIFT\_ADJ, OPNAME\_ADJ). Garis putus-putus adalah permintaan: dokumen saja, belum memindahkan stok. Waste dan selisih juga bisa terjadi di Gudang Utama. Ada dua jalur barang masuk ke WR. Jalur 1: Gudang Utama mengirim setelah permintaan di-ACC; di Akuntansi dicatat seperti pembelian outlet dan penjualan gudang (harga transfer dan tagihan antar-unit). Jalur 2: tujuh vendor mengirim langsung ke WR tanpa lewat Gudang Utama; tim outlet mencatat PO sampai barang diterima (tanpa persetujuan di sistem), lalu mengisi nomor invoice dan termin. Garis oranye ke Akuntansi searah: Akuntansi hanya menerima penjualan harian, pembelian vendor, penerimaan kiriman, dan pembelian, kirim, serta selisih gudang, dan tidak mengirim data balik.

## Flow transaksi POS

Stok bahan dipotong dari WR saat pesanan dikirim ke dapur (keputusan terbaru, menggantikan potong saat bayar), karena bahan sudah terpakai dan hitung fisik per shift harus cocok. Item yang dibatalkan sebelum dimasak mengembalikan stok; setelah dimasak dicatat waste.

1. Kasir membuka shift (wajib, POS terkunci tanpa shift aktif).
2. Pilih tipe pesanan: Dine-in (pilih meja), Takeaway, Delivery (pilih kanal: GoFood, GrabFood, ShopeeFood, kurir sendiri). Harga dan pajak mengikuti tipe pesanan.
3. Tambah item: menu, variasi, modifier, catatan. Pesanan dari QR meja masuk ke daftar yang sama dengan penanda "QR".
4. Kirim ke dapur: item baru dicetak ke printer station (dapur, bar) dan stok bahan WR langsung dipotong sesuai resep (termasuk modifier, urutan FEFO); peristiwa pemakaian stok dikirim ke Akuntansi untuk jurnal HPP. Status bill = **Open**.
5. Selama bill open: tambah item, pindah meja, gabung bill (merge), pisah bill (split per item atau per nominal).
6. Diskon dan promo diterapkan (diskon manual di atas batas tertentu butuh PIN supervisor), lalu service charge dan pajak dihitung.
7. Bayar: tunai, QRIS, EDC, metode lain yang diatur (mis. TikTok), atau kombinasi (split payment). Struk dicetak, laci kas terbuka untuk tunai.
8. Bill **Paid** → pendapatan dicatat. Pemotongan stok sudah terjadi saat kirim ke dapur: sistem membaca resep tiap menu (termasuk modifier) dan membuat `stock_movement` tipe SALE ke WR outlet, dengan harga standar bahan (HPP).

Urutan hitung harga: subtotal → diskon item → diskon bill → service charge → pajak → pembulatan.

**Void dan refund**

| Kasus | Kapan | Approval | Efek stok |
| --- | --- | --- | --- |
| Hapus item | Belum dikirim ke dapur | Tidak perlu | Tidak ada |
| Void item | Sudah dikirim ke dapur, belum bayar | PIN supervisor + alasan | Selalu dicatat waste dan stok tidak dikembalikan otomatis; bila pesanan jelas belum diproses, supervisor bisa mengoreksi |
| Void bill | Sudah bayar, shift masih sama | PIN supervisor + alasan | Pendapatan dibalik; bahan yang sudah terpotong dicatat waste kecuali supervisor mengoreksi |
| Refund | Sudah bayar, shift sudah ditutup | PIN owner + alasan | Uang keluar tercatat di shift berjalan; makanan tidak kembali ke stok (SALE dibalik lalu dicatat WASTE), kecuali barang kemasan utuh |

Semua void dan refund tersimpan di audit log beserta kasir, approver, alasan, dan jam.

Bill yang masih terbuka saat shift ditutup dipindah otomatis ke shift berikutnya dengan penanda "dari shift sebelumnya". Penjualannya dihitung di shift saat dibayar, sedangkan pemakaian stoknya sudah tercatat di shift saat dikirim ke dapur, sehingga hitung fisik akhir shift tidak menghasilkan selisih palsu.

## Flow tutup shift

```mermaid
flowchart TD
  A["Buka shift<br/>modal awal = kas sisa shift lalu"] --> B["Selama shift<br/>stok turun saat kirim ke dapur, kas keluar dicatat"]
  B --> C["Tutup shift<br/>stok akhir otomatis, hitung 5-10 bahan acak"]
  C --> D["Hitung uang laci<br/>per pecahan, angka sistem disembunyikan"]
  D --> E{"Ada selisih?"}
  E -->|ya| F["Isi alasan (tanpa toleransi)"] --> G["Supervisor ACC dengan PIN"] --> H["Kas sisa, setoran"]
  E -->|tidak| H
  H --> I["Shift berikutnya<br/>kas awal = kas sisa, stok awal = stok akhir"]
```

Tutup shift mencakup uang dan stok. Stok: saat shift ditutup sistem mencatat snapshot stok akhir WR per bahan dan batch (awal + masuk − terpakai − waste), tanpa input kasir. Snapshot itu menjadi stok awal shift berikutnya dan tampil saat shift dibuka; kasir berikutnya boleh menandai bahan yang tidak sesuai. Sistem juga memilih acak 5–10 bahan dari daftar bahan kunci untuk dihitung fisik saat tutup shift; hasil fisik menjadi stok baru lewat penyesuaian bertanda shift. Uang: dihitung fisik oleh kasir setiap shift, karena uang tunai tidak bisa dilacak dari resep.

**Kas laci**

1. Buka shift: modal awal otomatis = kas sisa shift sebelumnya, tidak diketik ulang. Kasir hanya mengonfirmasi; bila uang di laci berbeda, sistem meminta alasan dan supervisor menindaklanjuti.
2. Selama shift: kas keluar atau masuk di luar penjualan (beli es, bayar kurir, tambah modal) dicatat di POS dengan kategori baku, alasan, dan foto nota (di atas batas yang diatur di Backoffice pusat butuh PIN supervisor), lalu dikirim ke Akuntansi sebagai peristiwa. Bila uang di laci menumpuk, supervisor mencatat setoran sementara (cash drop).
3. Tutup shift: kasir menghitung uang laci per pecahan sebelum melihat angka sistem. Setelah dikunci, sistem menampilkan kas seharusnya dan selisihnya.
4. Selisih berapa pun, kurang atau lebih, wajib diberi alasan dan di-ACC supervisor dengan PIN. Tidak ada toleransi. Tercatat di shift dan kasir tersebut.
5. Kasir menentukan kas yang disisakan sebagai modal awal shift berikutnya; sisanya disetor dengan nomor setoran. Kasir shift berikutnya mengonfirmasi uang yang diterima.
6. QRIS dan EDC tidak masuk laci; dicocokkan dengan settlement.

**Pengaman stok**

Stok akhir shift tercatat otomatis, lalu diperiksa dengan hitung fisik sampel dan pengawasan selisih:

- Hitung sampel tiap tutup shift: sistem memilih acak 5–10 bahan dari daftar bahan kunci; kasir atau supervisor menghitung fisiknya dalam satuan kemasan (karung, botol, bungkus) yang dikonversi sistem. Hasil fisik menjadi stok baru lewat penyesuaian bertanda shift dan alasan. Supervisor tetap bisa membuka hitung kapan saja.
- Waste wajib dicatat dengan alasan dan foto; menu yang gagal atau tumpah tidak boleh "hilang" dari stok.
- Peringatan: stok sistem negatif, pemakaian bahan menyimpang dari penjualan, atau bahan kunci turun lebih cepat dari biasanya.
- Opname penuh akhir bulan menjadi acuan resmi; selisih dilaporkan per bahan dan per periode.
- Template cetak/ekspor tetap tersedia untuk catatan manual (daftar stok dan kas), basis datanya tetap sistem.
- Selisih kumulatif per bahan, outlet, dan shift dilaporkan ke supervisor dan owner. Penyesuaian di atas batas yang diatur di Backoffice pusat butuh persetujuan, supaya selisih berulang tidak tersamar sebagai penyesuaian rutin.
- Bahan non-resep (minyak, es batu, kemasan, tisu) berkurang lewat jatah pemakaian per hari atau per porsi di data bahan, dan dikoreksi lewat hitung sampel.
- Stok minus saat offline ditandai untuk dicek supervisor di tutup shift.

## Flow gudang: permintaan WR, PO, produksi

> **Diselaraskan dengan V2:** Gudang Besar hanya melakukan breakdown; produksi bahan setengah jadi dikerjakan di outlet (K5, K6; V2 bagian 5.2, 5.6). Tanpa reservasi stok; sisa permintaan jadi permintaan baru (K9, menunggu kepala gudang).

```mermaid
flowchart LR
  subgraph WR["WR Outlet"]
    S1["Stok di bawah batas<br/>alert, qty terisi otomatis"] --> S2["Ajukan permintaan<br/>status Diajukan"]
    S5["Terima<br/>hitung fisik, stok WR naik"]
    S6["Tidak lengkap<br/>selisih dicatat, ditanggung gudang"]
  end
  subgraph GU["Gudang Utama"]
    S3["Kepala gudang<br/>ACC, stok dipesan, sisa jadi menunggu / tolak"] --> S4["Siapkan, kirim<br/>stok GU turun, ada batas terima"]
  end
  S2 --> S3
  S4 --> S5
  S4 -->|kurang| S6
```

Saat ACC, stok gudang yang disetujui dipesan (reservasi) sehingga outlet lain tidak bisa mengambilnya. Sisa permintaan yang di-ACC sebagian menjadi pesanan menunggu sampai stok ada atau ditutup kepala gudang. Setiap kiriman punya batas waktu terima; bila lewat, ditandai "terlambat diterima" dan dikejar kepala gudang, dan selisih ditanggung gudang sampai diverifikasi.

Permintaan yang ditolak kembali ke outlet dengan alasan. Satu permintaan bisa dikirim dalam beberapa pengiriman bila stok gudang belum cukup.

**Retur WR → Gudang Utama**: outlet mengajukan retur (alasan: berlebih, mendekati kedaluwarsa, salah kirim), mengirim, Gudang Utama menerima dan menghitung. Stok WR turun saat dikirim, stok Gudang Utama naik saat diterima.

**PO ke supplier**

1. Sistem menyarankan PO untuk bahan di bawah PAR Gudang Utama (qty = stok ideal − stok sekarang − PO yang belum datang).
2. Admin/Purchasing membuat PO: supplier, item, qty dalam unit beli, harga.
3. Owner meng-approve PO (bisa diatur: wajib approve di atas nominal tertentu).
4. PO dikirim ke supplier (cetak PDF / WhatsApp).
5. Barang datang: staf gudang membuat penerimaan (GRN) dari PO, mengisi qty yang benar-benar diterima, tanggal kedaluwarsa bila perlu, dan foto surat jalan.
6. Penerimaan disimpan: stok Gudang Utama naik pada harga standar, selisih terhadap harga invoice masuk akun selisih harga beli (PPV), riwayat harga vendor tercatat.
7. PO selesai bila semua item diterima; bila sebagian, status "Diterima sebagian" sampai sisa datang atau ditutup manual.

**Produksi bahan setengah jadi**

1. Buat jadwal produksi dari resep batch (misal 1 batch sambal = 5 kg cabai + … menghasilkan 4 kg).
2. Sistem menghitung kebutuhan bahan baku dan memberi peringatan bila stok kurang.
3. Saat selesai, staf mengisi hasil aktual. Bahan baku dipotong sesuai resep, hasil ditambahkan sesuai qty aktual.
4. Biaya per unit hasil = total biaya bahan (harga standar) / qty hasil aktual (susut produksi otomatis masuk ke biaya); harga standar hasil produksi ditinjau tiap periode.
5. **Breakdown** adalah produksi terbalik: 1 bahan menjadi beberapa hasil (1 ayam utuh → paha, dada, sayap), biaya dibagi menurut porsi yang diatur.

## Status dokumen

Stok hanya berubah di satu titik status per dokumen; status lain hanya alur kerja. Dokumen yang sudah memengaruhi stok tidak bisa diedit, hanya dibatalkan dengan dokumen pembalik.

| Dokumen | Alur status | Stok berubah saat | Efek |
| --- | --- | --- | --- |
| Penjualan (bill) | Open → Paid → (Void / Refund) | Kirim ke dapur | WR − bahan sesuai resep; HPP dijurnal dari pemakaian ini. Pembatalan setelah dikirim dicatat waste |
| PO ke supplier | Draft → Diajukan → Disetujui → Dikirim ke supplier → Diterima sebagian / Selesai → (Batal) | Penerimaan disimpan | Gudang Utama + qty diterima pada harga standar; selisih terhadap harga invoice ke akun PPV |
| PO outlet ke vendor (WR) | Draf → Dikirim ke vendor → Diterima sebagian / Selesai → (Batal) | Penerimaan di WR | WR + qty diterima; nomor invoice dan termin menjadi hutang vendor di Akuntansi. Tanpa persetujuan di sistem |
| Permintaan WR | Draft → Diajukan → Disetujui / Disetujui sebagian / Ditolak | Stok gudang yang disetujui dipesan (reservasi) | Sisa permintaan jadi pesanan menunggu |
| Pengiriman (transfer) | Disiapkan → Dikirim → Diterima / Tidak lengkap | Dikirim: Gudang Utama −, Dalam perjalanan +. Diterima: Dalam perjalanan −, WR + | Selisih kirim vs terima ditanggung gudang sampai diverifikasi; kiriman punya batas waktu terima |
| Retur WR → Gudang | Diajukan → Dikirim → Diterima | Sama seperti pengiriman, arah terbalik | — |
| Produksi | Dijadwalkan → Diproses → Selesai | Selesai | Bahan baku −, bahan setengah jadi + |
| Waste | Diajukan → Disetujui | Disetujui | Lokasi −, wajib alasan dan foto |
| Shift | Buka → Hitung kas (blind) → Disetujui supervisor → Ditutup | Penyesuaian dari hitung sampel (stok lain otomatis) | Kas: CASH\_SHORT / CASH\_OVER sebesar selisih kas laci. Stok: snapshot stok akhir dicatat saat ditutup dan menjadi stok awal shift berikutnya; 5–10 bahan kunci dipilih acak sistem, dihitung fisik, dan hasilnya menjadi stok baru lewat penyesuaian bertanda shift |
| Opname bulanan | Draft → Hitung → Disetujui | Disetujui | Penyesuaian (OPNAME\_ADJ), periode dikunci |
| Penyesuaian stok manual | Draft → Diajukan → Disetujui | Disetujui | Lokasi + atau −, wajib alasan (stock\_adjustments) |

## ERD

Tabel utama per modul (tiap modul satu skema database; hanya peristiwa yang menyeberang):

| Modul | Kelompok | Tabel |
| --- | --- | --- |
| Backoffice pusat (pemilik data induk) | Data induk | products, product_units, recipe_versions, standard_prices, vendors, expense_categories, key_ingredients, usage_allowances, approval_thresholds |
| POS (termasuk WR) | Salinan data induk | menu, variants, option_sets, recipes, recipe_items, prices, taxes, promotions, payment_methods, tables, customers, vendors |
| | Penjualan | orders, order_items, modifiers, payments, void_logs |
| | Shift dan kas | shifts, shift_snapshots, shift_stock_samples, cash_counts, cash_paid_outs |
| | WR (stok outlet) | wr_movements (ledger), wr_balances, wr_batches, stock_requests, outlet_po, wastes, spot_counts, stock_counts |
| Warehouse (Gudang Utama) | Salinan data induk | ingredients, units, suppliers, supplier_prices |
| | Pengadaan | purchase_orders, po_items, goods_receipts, gr_items |
| | Stok pusat | stock_movements (ledger), stock_balances, batches |
| | Distribusi | request_inbox, stock_reservations, transfers, transfer_items, returns |
| | Produksi | production_orders, production_items, breakdown |
| | Opname dan waste | stock_counts, wastes |
| Akuntansi | Akun | chart_of_accounts, account_mappings, cost_centers, ppv_entries |
| | Jurnal | journals, journal_lines, adjusting_entries |
| | Sub-ledger | ap_invoices, ap_payments, ar_invoices, ar_receipts |
| | Kas dan bank | bank_accounts (14) dan kas, bank_transactions, reconciliations |
| | Periode dan biaya | fiscal_periods (26-25), expenses, fixed_assets, unmapped_events, correction_requests |
| Bersama | Jalur integrasi | users, roles, locations (SSO), audit_logs, event_sequences, event_outbox, event_inbox |

Saldo stok (`stock_balances`) hanya diperbarui oleh insert ke `stock_movements` dalam satu transaksi database, sehingga kartu stok selalu bisa dihitung ulang dari ledger. Tabel inti dan kolom pentingnya:

Ada dua ledger stok yang terpisah: `wr_movements` di POS untuk tiap WR, dan `stock_movements` di Warehouse untuk Gudang Utama. Keduanya memakai struktur yang sama dan menyimpan batch dan tanggal kedaluwarsa (FEFO). Tabel stok pada daftar di bawah berlaku untuk keduanya; `stock_requests` dan `transfers` ada di sisi pengirim dan penerima, disinkronkan lewat peristiwa.

| Tabel | Kolom penting | Relasi |
| --- | --- | --- |
| locations | id, code, name, type (MAIN\_WH, WR, OUTLET), parent\_id | WR → outlet (1:1) |
| products | id, sku, name, kind (RAW, SEMI, MENU, PACKAGING), base\_unit, is\_stocked, is\_sold | — |
| product\_units | product\_id, unit\_name, factor\_to\_base, is\_purchase, is\_sales | n:1 products |
| product\_locations | product\_id, location\_id, is\_active, par\_min, par\_max | per lokasi |
| recipes | id, product\_id, type (PORTION, BATCH), yield\_qty, order\_type (opsional), version, effective\_from | 1:1 menu / bahan setengah jadi |
| recipe\_items | recipe\_id, ingredient\_id, qty\_base, substitute\_id, ratio | n:1 recipes |
| prices | product\_id, order\_type, location\_id, price, tax\_id, tax\_inclusive | — |
| orders | id (UUID), location\_id, shift\_id, device\_id, order\_no, order\_type, table\_id, status, subtotal, discount, service, tax, total, opened\_at, paid\_at | n:1 shifts |
| order\_items | order\_id, product\_id, variant\_id, qty, price, discount, note, status (NEW, SENT, VOID), hpp (harga standar), sent\_at, recipe\_version | n:1 orders |
| payments | order\_id, method\_id, amount, reference, status | n:1 orders |
| shifts | id, location\_id, user\_id, opened\_at, closed\_at, opening\_cash, status | — |
| shift\_cash\_counts | shift\_id, counted\_by, denominations (JSON), counted\_total, expected\_total, diff, reason, approved\_by, carry\_over\_cash, deposit\_amount | n:1 shifts |
| shift\_stock\_snapshots | shift\_id, type (OPEN, CLOSE), product\_id, batch\_id, qty\_base, source\_shift\_id, flagged, flag\_note | n:1 shifts |
| stock\_requests | id, from\_location (WR), to\_location (GU), status, requested\_by, approved\_by | 1:n transfers |
| transfers | id, request\_id, type (TRANSFER, RETURN), from\_location, to\_location, status (termasuk LATE), sent\_at, receive\_deadline, received\_at | — |
| transfer\_items | transfer\_id, product\_id, qty\_sent, qty\_received, standard\_cost | n:1 transfers |
| purchase\_orders | id, supplier\_id, location\_id, status, approved\_by | 1:n goods\_receipts |
| goods\_receipts | id, po\_id, received\_by, received\_at, photo\_url | — |
| stock\_movements | id, location\_id, product\_id, type, qty\_base (+/−), standard\_cost, ref\_type, recipe\_version, sequence\_no, ref\_id, occurred\_at, created\_by | ref ke dokumen sumber |
| stock\_balances | location\_id, product\_id, qty\_base, standard\_cost, updated\_at | PK (location, product) |
| audit\_logs | id, user\_id, action, entity, entity\_id, before (JSON), after (JSON), device\_id, at | — |
| shift\_stock\_samples | shift\_id, product\_id, qty\_system, qty\_counted, count\_unit, adjustment\_movement\_id, picked\_by (SYSTEM), counted\_by, reason | n:1 shifts |
| stock\_reservations | request\_id, product\_id, qty\_reserved, status (RESERVED, SENT, RELEASED), backorder\_qty | n:1 stock\_requests |
| cash\_paid\_outs | shift\_id, category\_id, amount, reason, photo\_url, approved\_by (wajib di atas batas) | n:1 shifts |
| master\_copies | entity, entity\_id, version, effective\_from, payload, received\_at (salinan data induk dari Backoffice, hanya dibaca) | dari Backoffice |

Kolom standar di semua tabel: `created_at`, `updated_at`, `created_by`, `deleted_at` (soft delete, kecuali ledger dan audit log).

**Tabel Backoffice pusat**

Tabel data induk berikut dimiliki Backoffice pusat; tabel products, product\_units, recipes, recipe\_items, prices, locations, dan vendors di atas adalah salinan yang diterima POS dan Warehouse lewat peristiwa master.published.

| Tabel | Kolom penting | Relasi |
| --- | --- | --- |
| standard\_prices | product\_id, price, effective\_from, set\_by | n:1 products |
| recipe\_versions | recipe\_id, version, effective\_from, status | n:1 recipes |
| vendors | id, name, contact, bank\_account, npwp (boleh kosong), term (TUNAI, TEMPO), status | usulan dari outlet lewat master.requested |
| expense\_categories | id, name, requires\_approval\_over | dipetakan ke akun di Akuntansi |
| key\_ingredients | product\_id, location\_id, is\_key | dipilih acak untuk hitung sampel tiap shift |
| usage\_allowances | product\_id, per (HARI, PORSI), qty\_base | bahan non-resep |
| approval\_thresholds | type (PENYESUAIAN\_STOK, KAS\_KELUAR), amount | batas persetujuan |

**Tabel Akuntansi**

| Tabel | Kolom penting |
| --- | --- |
| chart\_of\_accounts | id, code, name, type, parent\_id, is\_postable |
| account\_mappings | event\_type, kondisi (outlet, kanal, metode bayar), debit\_account, credit\_account |
| journals | id, date, period\_id, source\_event\_id, description, status (DRAFT, POSTED, REVERSED), posted\_by |
| journal\_lines | journal\_id, account\_id, debit, credit, cost\_center\_id, partner\_id |
| adjusting\_entries | journal\_id, type (akrual, penyusutan, persediaan akhir), period\_id |
| ap\_invoices, ap\_payments | supplier, nomor, jatuh\_tempo, jumlah, status; pembayaran dan bank\_account\_id |
| ar\_invoices, ar\_receipts | pihak (platform delivery, pelanggan), jumlah, jatuh\_tempo; penerimaan |
| bank\_accounts | id, bank, nomor, account\_id (14 rekening bank dan 1 kas) |
| bank\_transactions, reconciliations | tanggal, jumlah, referensi, matched\_journal\_line\_id |
| fiscal\_periods | id, start (tanggal 26), end (tanggal 25), status (OPEN, CLOSED), closed\_by |
| expenses | tanggal, outlet, kategori, jumlah, bank\_account\_id, lampiran, source (MANUAL atau cash.paid\_out) |
| fixed\_assets | master aset, tanggal perolehan, umur, penyusutan (diinput akuntan di Akuntansi) |
| event\_outbox, event\_inbox | event\_id, type, payload, status, attempts (ada di ketiga produk) |
| unmapped\_events | event\_id, reason (akun belum dipetakan, data tidak lengkap), status (BARU, DIPERBAIKI, DIPROSES), fixed\_by |
| correction\_requests | document\_ref, target (POS atau Warehouse), reason\_code, note (tanpa angka), status |
| event\_sequences, control\_totals | source, outlet\_id, last\_sequence\_no, gap\_detected; tanggal, total penjualan harian, nilai stok akhir bulan, selisih terhadap jurnal |
| late\_transactions | event\_id, original\_period\_id, booked\_period\_id, amount, flagged\_over\_threshold |
| ppv\_entries, revaluations | selisih harga beli terhadap harga standar per penerimaan; penilaian ulang stok saat harga standar berubah per lokasi |

## Aturan bisnis & rumus

> **Diselaraskan dengan V2:** blokir menu hanya peringatan saat stok 0, blokir keras untuk bahan kritis, tanpa pengurangan ganda item yang sudah dikirim (K8; V2 5.2); bahan setengah jadi memakai harga standar per periode (V2 5.2); HPP dinilai dengan harga standar efektif saat kejadian (V2 5.3). Isi dan rumus rinci menyusul.

Semua qty disimpan dalam unit terkecil (gram, ml, pcs) dan semua biaya per unit terkecil; unit lain hanya tampilan.

**Konversi unit**

Contoh: 1 karung beras = 25 kg = 25.000 g. PO diisi "2 karung", disimpan 50.000 g. Resep diisi "150 g".

**Harga standar per bahan** (ditetapkan di Backoffice pusat, ditinjau tiap periode oleh akuntan)

```latex
\text{selisih harga beli (PPV)} = (\text{harga invoice} - \text{harga standar}) \times \text{qty diterima}
```

Transfer Gudang Utama → WR memakai harga standar (satu badan usaha: tanpa PPN, dieliminasi di laporan gabungan). Saat harga standar berubah, stok yang ada dinilai ulang dengan jurnal otomatis; peristiwa membawa harga yang berlaku saat kejadian.

**HPP menu**

```latex
\text{HPP menu} = \sum (\text{qty bahan di resep} \times \text{harga standar bahan})
```

Food cost % = HPP / harga jual sebelum pajak.

**Stok akhir shift (otomatis)** (per bahan, dihitung sistem)

```latex
\text{stok akhir shift} = \text{stok awal} + \text{terima transfer} - \text{retur} - \text{pemakaian resep} - \text{waste} \pm \text{penyesuaian}
```

```latex
\text{selisih} = \text{stok fisik} - \text{stok sistem}
```

- Stok awal shift = stok akhir sistem shift sebelumnya, tanpa input kasir.
- Tidak ada toleransi: selisih yang ditemukan lewat hitung sampel atau opname diposting sebagai penyesuaian (SHIFT\_ADJ / OPNAME\_ADJ), sehingga stok sistem = stok fisik setelah dihitung. Rumus selisih di bawah dipakai untuk hitung sampel dan opname.
- Nilai selisih (selisih × harga standar) tampil di laporan per periode, dan per shift bila ditemukan lewat hitung sampel.
- Bahan di luar sampel berjalan otomatis mengikuti sistem sampai ada hitung sampel berikutnya atau opname bulanan.

**Selisih kas**

```latex
\text{kas seharusnya} = \text{modal awal} + \text{penjualan tunai} - \text{refund tunai} - \text{kas keluar} - \text{cash drop}
```

QRIS dan EDC dicocokkan dengan settlement, tidak masuk kas laci.

Selisih kas = kas yang dihitung kasir − kas seharusnya. Selisih berapa pun diposting sebagai CASH\_SHORT (kurang) atau CASH\_OVER (lebih) di shift dan kasir tersebut, setelah di-ACC supervisor.

**Usage variance (pemakaian aktual vs seharusnya)**

```latex
\text{pemakaian aktual} = \text{stok awal} + \text{masuk} - \text{stok akhir}
```

```latex
\text{varians} = \text{pemakaian aktual} - (\text{pemakaian resep} + \text{waste tercatat})
```

**Aturan lain**

- Blokir menu saat stok habis: porsi tersedia = nilai terkecil dari (stok bahan di WR ÷ qty bahan di resep) untuk semua bahan menu itu, termasuk modifier, dikurangi item di bill open yang sudah dikirim ke dapur tetapi belum dibayar. Bila 0, menu tampil "Habis" dan tidak bisa dipilih di POS maupun QR meja.
- Buka otomatis: setiap ada stok masuk ke WR (terima kiriman, retur batal, penyesuaian, hasil produksi), porsi tersedia dihitung ulang; menu yang kembali ≥ 1 porsi langsung bisa dijual lagi, tanpa tindakan manual.
- Peringatan stok menipis: bila stok bahan di WR turun di bawah par\_min (product\_locations), muncul notifikasi in-app ke Supervisor Outlet dan Kepala Gudang, daftar "Mendekati habis" di dasbor, dan sisa porsi tampil di tombol menu POS. Peringatan ini bisa langsung dibuat jadi permintaan WR.
- Saat offline, POS memakai saldo stok terakhir yang disinkron dan menguranginya sendiri tiap transaksi, jadi blokir tetap jalan. Bila dua tablet sama-sama menjual bahan terakhir saat offline, stok bisa minus sedikit; server mencatatnya dan menandainya di laporan selisih. Stok WR bersumber dari server outlet; tablet menyimpan salinan untuk offline, disinkronkan, dan QR meja membaca dari server.
- Dokumen yang sudah diposting tidak bisa diedit; koreksi lewat dokumen pembalik.
- Periode yang sudah opname dan dikunci tidak bisa menerima transaksi bertanggal mundur.
- Hari penjualan memakai jam cut-off (misal 04.00), untuk outlet yang buka lewat tengah malam.

## Role & hak akses

> **Diselaraskan dengan V2:** tanpa SSO dan tabel bersama; pengguna, peran, dan audit per produk (K29; V2 5.5). Peran dilengkapi di V2 menurut T18 (staf outlet, terima barang vendor, hitung sampel, PO outlet); tabel peran di bagian ini belum diubah.

Hak akses berbasis permission per aksi, dikelompokkan menjadi role, dan dibatasi per lokasi (kasir Sudirman tidak bisa melihat outlet lain). Tabel ini role bawaan; owner bisa membuat role baru.

| Aksi | Kasir | Supervisor Outlet | Staf Gudang | Kepala Gudang | Admin / Purchasing | Owner |
| --- | --- | --- | --- | --- | --- | --- |
| Buka/tutup shift, transaksi POS | Ya | Ya | — | — | — | — |
| Diskon manual di atas batas | — | Ya (PIN) | — | — | — | Ya |
| Void item / bill | — | Ya (PIN) | — | — | — | Ya |
| Refund | — | — | — | — | — | Ya |
| Approve tutup shift dan selisih kas | — | Ya | — | — | — | Ya |
| Ajukan permintaan WR, terima kiriman | — | Ya | — | — | — | — |
| Catat waste outlet | Ya | Ya | — | — | — | — |
| ACC permintaan WR | — | — | — | Ya | — | Ya |
| Siapkan dan kirim barang | — | — | Ya | Ya | — | — |
| Buat PO | — | — | — | Ya | Ya | Ya |
| Approve PO | — | — | — | — | — | Ya |
| Terima barang supplier (GRN) | — | — | Ya | Ya | — | — |
| Produksi | — | — | Ya | Ya | — | — |
| Approve opname bulanan | — | — | — | Ya | — | Ya |
| Data induk di Backoffice pusat (bahan, vendor, menu, harga, resep, batas persetujuan) | — | — | — | — | Ya | Ya |
| Lihat HPP, nilai aset, laba | — | — | — | — | Ya | Ya |
| Kelola pengguna dan role, lihat audit log | — | — | — | — | — | Ya |

Audit log mencatat setiap create, update, delete, approve, void, dan login: siapa, kapan, perangkat, lokasi, nilai sebelum dan sesudah. Audit log tidak bisa diedit atau dihapus oleh siapa pun.

Tabel role di atas berlaku untuk POS dan Warehouse. Produk Akuntansi punya role sendiri (akuntan, penutup periode, pembaca laporan); koreksi jurnal dan pembukaan kembali periode hanya untuk satu orang yang ditunjuk. Login tetap lewat SSO bersama.

## Offline & sinkronisasi

> **Diselaraskan dengan V2:** satu tablet = satu laci, tablet cadangan, tutup paksa shift, retensi dokumen terkirim 7 hari, jam dan versi tidak menahan jualan (V2 5.1). Pesanan QR butuh tanda terima dari tablet (V2 5.2).

POS menulis semua transaksi ke database lokal di perangkat lebih dulu, lalu mengirimnya ke server di latar belakang; kasir tidak pernah menunggu internet.

| Hal | Cara |
| --- | --- |
| Database lokal | SQLite di tablet kasir, berisi master menu, harga, resep, meja, pengguna outlet itu |
| ID transaksi | UUID dibuat di perangkat, nomor struk berprefix perangkat (K1-20261108-0001) agar tidak bentrok |
| Antrian kirim (outbox) | Setiap transaksi masuk antrian, dikirim ulang otomatis sampai server membalas OK. Server menolak duplikat berdasarkan UUID (idempotent) |
| Master data | Dikirim dari Backoffice pusat lewat server tiap ada perubahan, dengan versi dan tanggal berlaku. Saat offline, POS memakai versi terakhir dan penjualan membawa nomor versi resep yang dipakai |
| Potong stok | Dihitung saat pesanan dikirim ke dapur, memakai waktu transaksi asli, bukan waktu sinkron. Jam server dipakai saat sinkron; jam perangkat disimpan sebagai pembanding bila berbeda jauh |
| Printer | Struk dan dapur via LAN/Bluetooth langsung dari tablet, tanpa lewat server |
| QRIS | QRIS dinamis butuh internet. Cadangan: QRIS statis + verifikasi manual oleh kasir, ditandai "perlu cek" |
| EDC | Berdiri sendiri, tetap jalan selama EDC punya sinyal |
| Tutup shift offline | Boleh. Shift berstatus "belum sinkron" dan approval dilakukan setelah data masuk |
| Banyak tablet di satu outlet | Saat online sinkron via server; stok WR bersumber dari server outlet dan tablet menyimpan salinan. Saat offline, tiap tablet berdiri sendiri, stok minus ditandai untuk dicek supervisor; open bill hanya bisa diubah di tablet pembuatnya. (Mode LAN antar-tablet bisa ditambah kemudian) |
| Perangkat keras | UPS untuk router, tablet, printer; baterai tablet penuh; modem cadangan (SIM data) |

Indikator di layar kasir: Online, Offline, dan jumlah transaksi yang belum terkirim.

## Stack teknis & struktur proyek

> **Diselaraskan dengan V2:** Redis/BullMQ diganti tabel pekerjaan di PostgreSQL; `products/backoffice` dihapus; paket `events` menjadi `kontrak-dokumen`; satu repositori dengan tiga alur rilis, dua VPS, replika log-shipping (V2 bagian 2). ORM dipilih di Langkah 0.

Ditetapkan: satu bahasa (TypeScript) di semua aplikasi supaya tim kecil bisa berpindah antar-bagian.

| Bagian | Pilihan | Alasan |
| --- | --- | --- |
| Database | PostgreSQL | Satu skema per modul dengan pengguna database terpisah, tanpa query lintas skema; transaksi kuat untuk ledger stok dan jurnal |
| Backend API | NestJS (TypeScript) + Prisma/Drizzle, satu aplikasi modular (POS, Warehouse, Akuntansi, Backoffice pusat); API sinkron POS dideploy terpisah | Satu orang satu modul; batas modul dijaga aturan lint dan pengguna database; kontrak peristiwa dipakai bersama dan bisa dipecah jadi layanan nanti |
| POS kasir | React Native / Expo, Android, SQLite lokal | Printer Bluetooth/LAN dan offline lebih mudah di native |
| Backoffice + Gudang | Next.js (web), bisa dibuka di tablet | Satu aplikasi web dengan menu sesuai role |
| QR meja | Halaman web ringan, mobile-first | Dibuka dari HP apa pun tanpa install |
| Antrian & job | Redis + BullMQ | Pengiriman peristiwa antar-produk, posting jurnal, laporan berat, notifikasi |
| File | Object storage (S3-kompatibel) | Foto waste dan opname |
| Hosting | VPS / cloud di region Jakarta | Latensi rendah |
| Pembayaran | Payment gateway QRIS (Midtrans/Xendit) | QRIS dinamis + notifikasi lunas |

Struktur repositori (monorepo):

```
pos-fnb/
  products/
    backoffice/
      api/    NestJS: data induk (bahan, satuan, vendor, outlet, menu, resep, harga standar, kategori biaya), versi dan tanggal berlaku
      web/    Next.js: pengelolaan data induk dan antrian persetujuan
    pos/
      api/    NestJS: penjualan, shift, kas, WR (stok outlet, FEFO), permintaan ke gudang; API sinkron dideploy terpisah
      app/    React Native: kasir, SQLite lokal, cetak, QR meja, layar dapur
    warehouse/
      api/    NestJS: PO, penerimaan, ACC, kirim, retur, produksi, opname
      web/    Next.js: Gudang Utama
    accounting/
      api/    NestJS: jurnal, buku besar, hutang, piutang, bank, periode, antrian perlu diperbaiki, permintaan koreksi
      web/    Next.js: akuntansi dan laporan keuangan
  packages/
    events/   kontrak peristiwa (skema, versi, satu pemilik) + outbox/inbox
    shared/   tipe data, rumus harga & pajak, konversi unit
    ui/       komponen UI bersama
  db/
    migrations/  per modul (skema terpisah)
    seed/        data contoh + impor dari Runchise
  docs/       blueprint ini, API spec
```

Non-fungsional yang ditetapkan dari awal: backup database harian + point-in-time recovery, waktu respons POS < 300 ms untuk tambah item (lokal), semua uang disimpan sebagai integer Rupiah, semua waktu disimpan UTC dan ditampilkan WIB.

## Roadmap fase

> **Diselaraskan dengan V2:** urutan bangun yang berlaku ada di V2 bagian 8 (replay sebelum pilot; akuntansi paralel dengan stok; QR meja + QRIS di pilot, integrasi delivery sebelum outlet ke-2; layar dapur setelah pilot, menunggu keputusan). Sandbox lebih dulu (`docs/SANDBOX.md`).

| Fase | Isi | Modul | Gate |
| --- | --- | --- | --- |
| 1. Kontrak peristiwa dan Backoffice pusat | login SSO, kontrak peristiwa, Backoffice pusat (data induk, harga standar), impor data Runchise | Semua | Data induk Runchise diimpor dan dicek; kontrak peristiwa dibekukan; izin API delivery diajukan |
| 2. POS inti | kasir, shift, kas laci, pajak, cetak, offline, QR meja, layar dapur, pesanan delivery input manual | POS | Uji coba 1 outlet, paralel dengan Runchise |
| 3. WR di dalam POS | stok outlet otomatis, resep, FEFO, hitung sampel tiap shift, waste, terima barang vendor | POS | Resep semua menu terisi, selisih kas shift bisa dijelaskan |
| 4. Warehouse | PO dan penerimaan, permintaan, ACC, kirim, terima, retur, produksi dan breakdown, opname gudang | Warehouse | Gudang Utama siap melayani outlet percontohan; opname pertama selesai, transfer terhubung ke WR |
| 5. Akuntansi inti | bagan akun, jurnal otomatis, antrian perlu diperbaiki, buku besar, neraca saldo, hutang, piutang, bank | Akuntansi | Jurnal harian cocok dengan penjualan dan nilai stok |
| 6. Laporan keuangan dan penutupan | jurnal penyesuaian, biaya dan aset tetap, periode 26-25, laba rugi, arus kas, neraca, dashboard owner | Akuntansi | Tutup buku pertama disetujui akuntan |
| 7. Migrasi dan go-live | riwayat penjualan, opname ulang stok awal, impor jurnal ringkasan Runchise, pindah bertahap per outlet | Semua | Go-live penuh: semua outlet pindah, Runchise dimatikan |
| 8. Lanjutan | reservasi meja, aplikasi pelayan, multi-brand dalam satu gudang, migrasi loyalti | Semua | - |

Durasi belum ditetapkan. Target klien 2–4 bulan belum cocok dengan lingkup (akuntansi lengkap, FEFO, integrasi delivery sejak awal); lihat Keputusan terbuka. Pendaftaran API GoFood/GrabFood/ShopeeFood sebaiknya dimulai sejak Fase 1 karena persetujuan partner butuh waktu; tahap awal memakai input manual oleh kasir. Urutan bangun: kontrak peristiwa dan Backoffice pusat lebih dulu, lalu modul lain paralel dengan data tiruan. Peluncuran bertahap per outlet: satu outlet percontohan paralel dengan Runchise, Gudang Utama pindah lebih dulu atau bersamaan, dan Akuntansi mengimpor jurnal ringkasan Runchise untuk outlet yang belum pindah.

## Keputusan klien

> **Diselaraskan dengan V2:** "Migrasi: semua riwayat penjualan" tidak berlaku: ekspor Runchise tidak tersedia, riwayat tidak dimigrasi, Runchise menjadi arsip baca-saja (K30, menunggu konfirmasi Richard). Skala: 9 outlet tanpa tambahan (K1).

Ringkasan jawaban dari daftar pertanyaan klien. Jawaban yang masih bertentangan ada di Keputusan terbuka.

| Topik | Keputusan |
| --- | --- |
| Skala | 9–10 outlet, milik sendiri, satu badan usaha, target go-live 2–4 bulan |
| Struktur produk | POS (dengan WR), Warehouse, dan Akuntansi berdiri sendiri dan terintegrasi, dengan Backoffice pusat sebagai pemilik data induk; dibangun sebagai satu aplikasi modular. Tim outlet membuat PO ke 7 vendor di WR sampai barang diterima, tanpa persetujuan di sistem. Barang dari gudang ke outlet dicatat seperti pembelian antar-unit pada harga standar (satu badan usaha, tanpa PPN). Data induk disalin lokal di POS |
| Stok | FEFO per batch; sebagian supplier kirim langsung ke outlet; pengiriman ke outlet kapan saja; hitung sampel 5–10 bahan kunci tiap tutup shift (dipilih acak sistem); stok awal lewat opname ulang |
| POS | Semua jenis pesanan tambahan kecuali tempo, ditambah affiliate; PB1 10% belum termasuk harga; tanpa service charge; pembulatan Rp 500; QR meja Closed Bill; 3 shift; satu laci bergantian; selisih kas hanya dicatat |
| Pembayaran | QRIS dinamis lewat payment gateway; EDC input manual; integrasi GoFood/GrabFood/ShopeeFood wajib sejak awal |
| Perangkat | Tablet Android, printer LAN, listrik kadang padam |
| Keuangan | Akuntan internal (saat ini Excel). Jurnal otomatis menjadi buku besar, buku pembantu hutang dan piutang, neraca saldo, jurnal penyesuaian akhir bulan, laba rugi, arus kas, dan neraca. Tutup buku bulanan periode 26–25 oleh Bu Maya; koreksi jurnal hanya oleh satu orang. 14 rekening bank dan 1 kas; setoran outlet tunai; QRIS langsung ke bank. Ringkasan harian per outlet, merchant, dan bank. Hutang supplier tunai dan tempo; piutang online food H+1; biaya operasional tercatat di sistem; ekspor Excel |
| Migrasi | Semua riwayat penjualan; pindah bertahap per outlet; outlet percontohan paralel dengan Runchise |

## Adaptasi dari Runchise

Dari 35 kelompok fitur Runchise yang terdata di [Inventaris Fitur Runchise](https://claude.ai/artifact/91fai7Xg4yBZ6wJntPFftM), blueprint ini sudah menutup sebagian besar alur inti. Ada 3 hal yang perlu dinaikkan prioritasnya dan 9 tambahan tabel/kolom di ERD. Stok opname tidak mengikuti Runchise: memakai stok shift otomatis, blind count kas laci, dan opname bulanan versi blueprint.

**Keputusan per fitur**

| Fitur Runchise | Di blueprint | Keputusan | Fase |
| --- | --- | --- | --- |
| Master produk multi-unit, kategori, grup | products, product\_units | Ambil | 1 |
| Tipe produk (distribusi internal, vendor, produksi, jual) | products.kind | Ambil, petakan ke RAW / SEMI / MENU / PACKAGING | 1 |
| Tabel harga per jenis pesanan + pajak | prices | Ambil | 1 |
| Pilihan set / modifier | Disebut di flow POS, belum ada tabel | Tambah tabel | 1 |
| Variasi produk | order\_items.variant\_id, belum ada tabel | Tambah tabel | 1 |
| Metode bayar dengan biaya tetap/variabel %, izin refund, buka laci | Belum rinci | Tambah kolom | 1 |
| Resep per porsi/batch, bahan pengganti, kustom per jenis pesanan | recipes, recipe\_items | Ambil | 1 |
| Jenis pesanan (dine-in, takeaway, online, external, compliment, tempo) | order\_type | Ambil; compliment dan tempo jadi tipe khusus | 2 |
| Pesanan terbuka, meja, split/merge, course | Ada di flow POS | Ambil; course ditunda | 2 / 7 |
| Kiosk self-order | Tidak ada | Tunda | 7 |
| Menu terjadwal, menu berdasarkan waktu, all you can eat | Tidak ada | Tunda | 7 |
| Pesanan antar-lokasi, pengiriman, retur | stock\_requests, transfers | Ambil (status Terkirim, Sampai, Tidak Lengkap sudah sejalan) | 4 |
| Promosi pengadaan | Tidak ada | Tidak dipakai | — |
| Vendor + riwayat harga | purchase\_orders, GRN | Ambil; tambah tabel suppliers | 4 |
| Produksi terjadwal, PAR, pemecahan | Fase 5 | Ambil | 5 |
| Substitusi bahan manual/otomatis saat produksi | recipe\_items.substitute\_id | Ambil, mode manual dulu | 5 |
| Kedaluwarsa produk | Tanggal kedaluwarsa di GRN | Ambil sebagai laporan, tanpa FEFO | 6 |
| Waste dengan alasan + foto | Ada | Ambil | 3 |
| Stok opname / hitung stok, stok pembukaan | Stok shift otomatis, blind count kas laci, opname bulanan | Pakai versi blueprint | 3 / 4 |
| Stok masuk/keluar manual, perpindahan | stock\_movements | Ambil sebagai dokumen penyesuaian dengan approval | 4 |
| Promosi POS (diskon %, nominal, template) | Diskon manual + promo | Ambil versi sederhana | 2 |
| Pelanggan, kategori pelanggan | Tidak ada | Tambah tabel customers, minimal untuk struk dan laporan | 2 |
| Loyalti poin + OTP WhatsApp, deposit | Fase 7 | Tunda, tetapi rencanakan migrasi saldo poin karena program sedang aktif | 7 |
| Royalti per outlet | Fase 7 (jika franchise) | Tunda | 7 |
| Tutup periode per lokasi | Periode dikunci setelah opname | Ambil | 6 |
| Persetujuan back office (pengadaan, hitung stok) | Approval per dokumen | Ambil | 4 |
| Dasbor penjualan, pelanggan, waste | Fase 6 | Ambil; dasbor penjualan dimajukan ke Fase 2 | 2 / 6 |
| Sekitar 50 laporan + ekspor + format ekspor | Fase 6 | Ambil 15 laporan inti dulu | 6 |
| Cut-off hari penjualan | Ada di aturan lain | Ambil | 2 |
| Printer: header struk, dokumen dapur & checker, tagihan pra-bayar | Cetak langsung dari tablet | Ambil | 2 |
| Notifikasi in-app + email | Tidak ada | Tambah versi in-app | 4 |
| Impor preset (impor penjualan/produk/stok via template) | seed/ impor dari Runchise | Ambil untuk migrasi | 1 |
| Integrasi GoFood, GrabFood, ShopeeFood | Input manual, API di Fase 7 | Tinjau ulang (lihat di bawah) | 2 / 7 |
| Online ordering QR (open/closed bill, QRIS) | QR meja di Fase 7 | Naikkan ke Fase 2 (lihat di bawah) | 2 |
| Integrasi Jurnal (akuntansi), Cloudbeds | Tidak ada | Tidak dipakai saat ini | — |

**3 hal yang perlu dinaikkan prioritasnya**

1. QR order sudah dipakai pelanggan di Runchise: riwayat penjualan berisi banyak transaksi "Runchise Online Ordering - QRIS" dengan nomor meja. Kalau QR meja menunggu Fase 7, outlet akan kehilangan kanal ini saat pindah. Usul: QR meja + QRIS dinamis masuk Fase 2.
2. GoFood dan GrabFood sudah terintegrasi di 8 lokasi. Input manual akan menambah kerja kasir dan risiko salah harga. Usul: Fase 2 tetap input manual untuk outlet uji coba, integrasi minimal (terima pesanan + sinkron menu) jadi syarat sebelum outlet ke-2 pindah.
3. Dasbor penjualan harian dipakai owner untuk memantau. Usul: dasbor ringkas (penjualan bersih, transaksi, void, refund, per metode bayar) ikut Fase 2, laporan lengkap tetap Fase 6.

**Tambahan ERD**

| Tabel baru / kolom | Isi |
| --- | --- |
| `product_variants` | product\_id, name, sku, price\_delta |
| `option_sets`, `option_set_items`, `product_option_sets` | Modifier (mis. pilihan sambal), min/max pilihan, harga tambahan, resep tambahan |
| `payment_methods` | name, fixed\_fee, variable\_fee\_pct, allow\_refund, allow\_change\_method, is\_card, opens\_drawer, order\_types, locations |
| `suppliers` | name, pic, phone, bank\_account, npwp (boleh kosong), payment\_terms (tunai atau tempo), type (OUTLET, INTERNAL), active; daftar bisa ditambah, diubah, dikurangi |
| `customers`, `customer_categories` | name, phone, email, member\_id, birthday, home\_location |
| `promotions`, `promotion_rules` | channel, type (persen, nominal), periode, lokasi, status |
| `notifications` | user\_id, type, ref, read\_at |
| `stock_adjustments` | Stok masuk, keluar, perpindahan manual; status dan approval |
| `orders.channel`, `orders.external_ref` | Penanda POS / QR / GoFood / GrabFood + nomor referensi partner |

**Temuan Runchise untuk Keputusan terbuka**

- Jumlah lokasi: 11 (9 outlet/brand, 1 GUDANG, 1 lokasi pusat "Utama Pangan Semesta"); langganan Runchise mencakup 10 lokasi dan 10 perangkat POS. Gudang sudah tutup periode Oktober di Runchise.
- Franchise: modul royalti ada, tetapi tidak ada satu pun skema royalti yang terpasang.
- Loyalti: ada 1 program poin aktif (1 poin per Rp 50.000, berlaku 1 tahun, tukar ke produk hadiah) dari kanal POS, QR, online ordering, pre-order. Saldo OTP Rp 0, jadi penukaran berjalan tanpa OTP. Saat pindah, saldo poin pelanggan perlu dimigrasikan atau program ditutup dengan pemberitahuan.
- Metode bayar yang dipakai: Cash, QR, EDC, TikTok; pajak PB1 10%.
- Gudang memakai pemecahan (breakdown) hampir setiap hari: bahan mentah per kg dipecah jadi stok porsi dengan rasio biaya. Breakdown di Fase 5 sebaiknya maju ke Fase 4 bersama modul gudang.
- Retur penjualan otomatis membuat dokumen waste di outlet. Pola ini cocok dengan void bill + opsi catat waste di blueprint.
- Runchise punya laporan Produk Tidak Tersedia (kapan habis, kapan tersedia lagi, durasi, alasan). Laporan serupa perlu ada untuk aturan blokir menu saat stok habis.

## Keputusan terbuka

> **Diselaraskan dengan V2:** butir di bawah dijawab di `docs/DECISIONS.md` (K1-K30). Yang masih menunggu konfirmasi ada di V2 bagian 10.

Butir di bawah ini perlu dijawab sebelum Fase 1 dimulai; jawabannya mengubah skema database atau alur.

- [ ] Jumlah outlet saat go-live dan rencana 12 bulan ke depan (data Runchise: 9 outlet + 1 lokasi pusat)
- [ ] Apakah Gudang Utama juga dapur produksi (central kitchen)?
- [ ] Ada supplier yang mengirim langsung ke WR (es, sayur, roti)? Dijawab: 7 vendor, lihat Keputusan klien.
- [ ] Jadwal kirim Gudang Utama → WR: tetap (misal tiap pagi) atau kapan saja?
- [ ] Daftar bahan kunci untuk hitung sampel tiap shift (sistem memilih acak 5–10 bahan dari daftar ini)
- [ ] Siapa yang menanggung selisih kas laci (kasir, shift, atau dicatat saja)?
- [ ] Franchise atau milik sendiri (perlu modul royalti)? (data Runchise: modul royalti ada, belum ada skema terpasang)
- [ ] Loyalti/member dari Runchise tetap dipakai? (data Runchise: kemungkinan belum aktif)
- [ ] Perangkat kasir dan merek printer yang sudah ada
- [ ] Tim developer dan target go-live
- [ ] Basis pencatatan dijawab Kas, tetapi hutang, piutang, jurnal penyesuaian, dan neraca butuh akrual: mana yang dipakai?
- [ ] Pajak dijawab PB1 + PPh, tetapi di pertanyaan 10.8 tertulis tidak perlu laporan pajak: apakah laporan pajak dibutuhkan?
- [ ] HPP dihitung di akhir periode (permintaan klien) atau HPP per menu otomatis (usulan)? Usulan kami: keduanya, HPP per menu untuk food cost dan jurnal HPP akhir periode dari mutasi stok
- [ ] Dapur dijawab layar dapur (KDS), tetapi fitur KDS ditandai Nanti: mana yang berlaku?
- [ ] Loyalti dijawab Perlu sekarang di satu tempat dan Tidak perlu di tempat lain (program Runchise aktif, saldo poin perlu dimigrasikan)
- [ ] Opname bulanan jatuh di tanggal 25 mengikuti periode 26–25?
- [ ] Arti jenis pesanan affiliate dan cara pencatatannya
- [ ] Akun untuk selisih stok dan waste (usulan: Beban selisih persediaan dan Beban waste)
- [ ] Target 2–4 bulan terhadap lingkup (akuntansi lengkap, FEFO, integrasi delivery sejak awal): fase mana yang masuk lebih dulu?
- [ ] Karena Akuntansi tidak mengirim kunci periode ke POS dan Warehouse: transaksi operasional yang datang setelah periode ditutup (mis. shift ditutup terlambat) dicatat sebagai penyesuaian di periode berjalan dan ditandai, dengan batas jumlah yang dilaporkan ke akuntan. Diputuskan; besaran batas masih perlu ditetapkan.
- [ ] Harga transfer gudang ke outlet memakai harga standar (diputuskan). Apakah ditambah margin? Menentukan laba rugi per outlet
- [ ] Siapa yang boleh menambah, mengubah, dan menonaktifkan vendor (admin pusat atau tiap outlet), dan apakah daftar vendor sama untuk semua outlet
- [ ] Laba rugi per outlet: bagaimana alokasi biaya gudang dan pusat ke outlet, dan apakah PB1 dilaporkan per lokasi outlet? Transaksi antar-unit dieliminasi di laporan gabungan (satu badan usaha).
- [ ] Setuju QR meja, integrasi GoFood/GrabFood minimal, dan dasbor ringkas dinaikkan ke Fase 2 (lihat Adaptasi dari Runchise)?
- [ ] Persiapan bahan di outlet (sambal, kaldu, marinasi): diproduksi di outlet atau hanya di Gudang Utama?
- [ ] Besaran batas persetujuan penyesuaian stok dan kas keluar, serta jatah pemakaian bahan non-resep
- [ ] Format dan sumber data impor jurnal ringkasan Runchise untuk outlet yang belum pindah, dan siapa yang menyiapkannya
- [ ] Pemulihan backup antar-modul dan prosedur rekonsiliasi dengan Akuntansi
- [ ] PIN supervisor di perangkat offline dan prosedur tablet hilang
- [ ] Login terpadu antar-modul dan penonaktifan pengguna di semua modul sekaligus
- [ ] Layar dapur (KDS) atau cetak tiket, karena pembatalan setelah dikirim kini selalu dicatat waste dengan PIN supervisor
