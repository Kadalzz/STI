# DECISIONS

Catatan keputusan. Sumber: jawaban pengguna atas pertanyaan pilihan (K1-K30, 2026-11-22), keputusan D2 di CELAH.md, dan keputusan baru V2. Rancangan lengkap di `docs/RANCANGAN-V2.md`; dokumen ini hanya mencatat keputusan, statusnya, dan bagian blueprint yang berubah. Rujukan `B:NNN` ke nomor baris BLUEPRINT.md di commit `eb0c9e4` (715 baris, sebelum catatan penyelarasan).

Status: **final** = diputuskan; **menunggu** = menunggu konfirmasi pihak yang disebut.

## 1. Jawaban pengguna (K#)

| K | Keputusan | Status | Dampak (V2) | Blueprint yang berubah |
| --- | --- | --- | --- | --- |
| K1 | 9 outlet, tidak bertambah | final | 3, 8 | B:685 (butir terbuka) |
| K2 | Milik sendiri; franchise nanti, royalti ditunda; kolom `badan_usaha`/pemilik disiapkan di data outlet sejak awal | final | 3 | B:691 |
| K3 | Tanpa tenggat; urutan bangun "mengikuti roadmap" (V2 bagian 8, perlu dipastikan, lihat 3) | menunggu Richard | 8 | B:579-590, B:703 |
| K4 | Alasan pindah: biaya langganan, pembukuan Excel, kontrol stok dan kas kurang ketat, fitur kurang | menunggu konfirmasi final Richard (D2 no. 1) | - | - |
| K5 | Gudang Besar hanya breakdown, tanpa produksi | final | 3, 5.6, 6 | B:13, B:686, B:296-300 (produksi di gudang) |
| K6 | Resep batch (sambal, kaldu, marinasi) dibuat di outlet | final | 3, 5.2 | B:709, B:296-300 |
| K7 | Bahan kunci: 20-30 per outlet dipilih kepala gudang dan owner; sistem acak 5-10 tiap shift (V2: owner memasukkannya lewat web POS, masukan kepala gudang di luar sistem karena kepala gudang tidak punya akun di POS) | final | 5.2 | B:689 |
| K8 | Menu hanya peringatan saat stok 0; blokir keras hanya bahan kritis | final | 5.2 | B:28, B:476 |
| K9 | Tanpa reservasi stok gudang; sisa jadi permintaan baru | menunggu kepala gudang | 5.6 | B:47, B:153, B:278, B:372 |
| K10 | Vendor dikelola admin pusat; outlet mengusulkan | final | 3, 5.6 | B:706 |
| K11 | Batas persetujuan mulai rendah, dilonggarkan setelah 1 bulan pilot; angka belum ada | final (angka menunggu owner) | - | B:710 |
| K12 | Selisih kas hanya dicatat per shift dan kasir | final | - | B:690, B:601 |
| K13 | ACC supervisor boleh menyusul (maksimal 24 jam); shift berikut tetap dibuka | final | CELAH T4 (diterima), V2 5.1 | B:244, B:316 |
| K14 | Refund: supervisor di bawah batas, owner di atasnya | final | - | B:218, B:493 |
| K15 | Akrual; laporan kas diturunkan | final | 5.3 | B:695 |
| K16 | HPP: jurnal harian dari pemakaian stok, plus food cost per menu | final | 5.3 | B:697 |
| K17 | Kiriman gudang→outlet: perpindahan stok pada harga standar, tanpa margin, tanpa hutang/piutang antar-unit | menunggu Bu Maya dan Richard | 5.3 | B:162, B:164, B:599, B:705, B:707 |
| K18 | PB1 saja dulu, PPh ditunda | final | 5.3 | B:696 |
| K19 | Opname bulanan tanggal 25 (periode 26-25); kalender opname dan periode stok dikelola POS/GB sendiri, terpisah dari periode AKT | final | 3, 5.8 | B:700 |
| K20 | Laba rugi per outlet tanpa alokasi biaya gudang dan pusat | final | 5.3 | B:707 |
| K21 | Akun "Beban selisih persediaan" dan "Beban waste" | final | 5.3 | B:702 |
| K22 | Cetak tiket dan layar dapur; urutan terhadap pilot belum ditentukan | menunggu Richard | 5.7, 8 (6c) | B:109, B:558, B:582, B:698, B:715 |
| K23 | Pilot: QR + QRIS, delivery input manual; GoFood dan GrabFood sebelum outlet ke-2; ShopeeFood belum disebut. QR meja + QRIS masuk Langkah 2a/4a; peralihan kanal outlet pilot dan akun merchant QRIS (Langkah 1b) | final | 5.2, 5.4, 5.7, 8 | B:29, B:45, B:582, B:602, B:647, B:654 |
| K24 | Affiliate: tipe pesanan terpisah; harga, komisi, pembayaran belum didefinisikan | menunggu Richard | 5.7 | B:701 |
| K25 | Loyalti ditunda tapi akan ada; outlet pilot dipilih yang anggotanya sedikit; poin dibekukan lalu dikreditkan (V2: pesanan pilot mencatat nomor anggota, penukaran tidak dilayani di outlet pilot, kredit dari pesanan pilot) | menunggu Richard | 5.7 | B:675, B:692, B:699 |
| K26 | Tablet Android terkelola, printer LAN; merek dan model menyusul | final (bukti di Langkah 0, kriteria 15) | 5.1 | B:693 |
| K27 | Satu tablet cadangan per outlet, menyala dan sinkron harian | final | 5.1 | B:528 |
| K28 | PIN supervisor dicek lokal, dicabut saat tablet lain sinkron | final | 5.1 | B:713 |
| K29 | Akun terpisah per produk, layar nonaktifkan pengguna untuk owner; tanpa login terpadu | final | 5.5 | B:122, B:342, B:714 |
| K30 | Impor jurnal ringkasan: akuntan internal menyiapkan Excel standar. Ekspor Runchise tidak tersedia: riwayat penjualan tidak dimigrasi, Runchise jadi arsip baca-saja, aturan harga diuji dengan sampel struk dan laporan harian | final untuk jurnal ringkasan; **menunggu Richard** untuk perubahan B:605 dan B:587 | 5.3, 5.4, 11 | B:605, B:587, B:571, B:581, B:646, B:711 |

## 2. Keputusan D2 (CELAH.md)

Diterima, kecuali: no. 1 (konfirmasi jawaban K4), no. 7 (K9, K17), dan no. 9 (K25) menunggu konfirmasi. Penyimpangan yang dicatat V2 bagian 7: no. 2 dibalik sebagian (perubahan 5), no. 3 dilonggarkan (buka paksa bahan kritis; persiapan bahan sekarang di outlet, K6), no. 4 diganti (K22), no. 5 diganti K23 (QR meja + QRIS masuk pilot), no. 6 (HPP harga efektif GB), no. 10 (gerbang pilot independen; GB siap dan kanal siap syarat outlet ke-2).

## 3. Keputusan baru V2 (menunggu persetujuan Richard)

| Keputusan | Bagian V2 |
| --- | --- |
| Tiga produk; Backoffice pusat dibubarkan; data induk dibagi: bahan/vendor/harga standar di GB, menu/resep/harga jual/outlet/bahan setengah jadi di POS | 1, 3 |
| AKT di VPS dan klaster PostgreSQL sendiri; POS dan GB satu klaster | 2 |
| Replay dari sampel struk sebelum pilot; pilot tidak menunggu AKT | 5.4 |
| Tanpa SSO dan tabel bersama (K29) | 5.5 |
| Arti "urutan mengikuti roadmap": roadmap blueprint (B:579-588) atau urutan bangun V2 (bagian 8)? | 8 |
| Batas kepercayaan: replika dan arsip WAL di VPS-2 memuat seluruh data klaster-1 (hash PIN, data pelanggan); akses superuser VPS-2 dan kredensial arsip hanya operator `infra/` | 4.3 |
| Cut-off hari bisnis outlet (B:482), default 04:00 | 5.8 |

## 4. Arahan kerja

- 2026-11-22: rancangan tiap modul dulu (`docs/modul/POS.md`, `GB.md`, `AKT.md`); **isi dan logika rumus menyusul**; **sandbox dikejar lebih dulu** (`docs/SANDBOX.md`).

## 5. Bagian blueprint yang sudah tidak berlaku

Daftar bagian yang diselaraskan ada di catatan penyelarasan di awal BLUEPRINT.md. Sampai sebuah bagian diselaraskan, V2 yang berlaku.
