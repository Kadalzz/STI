# MODUL POS

Status: **rancangan modul, draf.** Tanpa kode. Sumber kebenaran: `docs/RANCANGAN-V2.md` ("V2"); bila V2 dan blueprint berbeda, V2 berlaku. Nama jenis dokumen dan fixture: `docs/modul/KONTRAK.md` (sumber kebenaran, disahkan di ADR `kontrak-dokumen`). Rujukan: `B:NNN` = nomor baris BLUEPRINT.md di commit eb0c9e4 (715 baris), `T#`/`D2 no. N` = CELAH.md, `K#` = DECISIONS.md, `Lx` = langkah bangun V2 bagian 8. Isi dan rumus **menyusul**; dokumen ini hanya bentuk. Target pertama: **sandbox** SB1 (`docs/SANDBOX.md` bagian 5; bagian 8), lingkup Langkah 0 + versi minimal 2a. Nama layar adalah usulan rancangan.

---

## 1. Tujuan dan batas

POS = kasir, shift, kas, stok outlet WR, QR meja. Tujuan: **jualan tidak pernah berhenti**, kas dan stok outlet bisa dipercaya per shift, tanpa input ulang (DASAR nilai 1, 2).

| POS memiliki | POS bukan |
| --- | --- |
| Penjualan, bayar, shift, kas, void/refund, stok WR (buku mutasi), produksi outlet, waste, hitung sampel, permintaan ke GB, PO outlet | Data bahan baku, vendor, harga standar bahan baku (milik GB; POS hanya menyimpan salinan dari dokumen) |
| Data induk penjualan: menu, varian, resep, bahan setengah jadi, harga jual, pajak, metode bayar, meja, outlet | Stok gudang, PO gudang, breakdown, opname gudang |
| Aplikasi tablet, halaman QR, adaptor QRIS, webhook | Laporan di luar operasi outlet dan stok, nilai uang pemakaian stok; POS hanya menerbitkan kuantitas dan tidak mengetahui apa pun di luar dua produknya selain kontrak terbitan generik |

Aturan V2 yang berlaku untuk modul ini:

| Aturan | Arti untuk POS |
| --- | --- |
| I1 (V2 bag. 1) | Skema `pos` milik POS saja; tidak ada tabel bersama, tidak ada SSO (K29) |
| I2 | POS **tidak membaca data GB** dan tidak punya hak ke skema `gb`; POS hanya **menerima dokumen dari GB** lewat HTTP intake POS, dan mengirim dokumen ke HTTP intake GB |
| I3 | Kode, konfigurasi, dan migrasi POS tidak menyebut, memanggil, atau menunggu pihak lain selain GB; satu-satunya jembatan keluar adalah **kontrak terbitan** generik (view baca-saja, peran `pembaca_terbitan`, dibaca di replika). Perilaku POS tidak berubah bila pembaca kontrak mati, lambat, atau dimigrasi (uji: P-S24) |
| V2 4.1 | Dokumen tulis-sekali, bernomor, tidak diubah/dihapus; koreksi = dokumen pembalik; intake tidak pernah menolak karena tanggal atau kunci |
| V2 4.2 | Pengirim menulis dokumen + `kotak_keluar` dalam satu transaksi; pengantar mengulang tanpa batas; tanpa hak lintas skema, tanpa broker |
| V2 6 | Tidak dibangun: reservasi stok, sinkron antar-tablet, server lokal outlet, tablet tambahan, migrasi riwayat penjualan, alokasi lot FEFO sebelum pilot |

---

## 2. Pengguna dan peran

Pengguna per produk (K29). Cakupan dibatasi per outlet. "PIN" = PIN supervisor, dicek lokal di tablet, berlaku offline (V2 5.1); hash PIN owner juga ada di tablet (V2 5.8). Pelengkap T18 ditandai **[T18]**.

| Aksi harian | Kasir | Supervisor | Staf outlet | Admin/Purchasing | Owner |
| --- | --- | --- | --- | --- | --- |
| Buka shift, transaksi, kirim ke dapur, bayar | Ya | Ya | - | - | - |
| Cetak ulang tiket (tercatat, `cetak_ulang`) **[T18]** | Ya | Ya | - | - | - |
| Cetak ulang struk (tercatat) | - | Ya | - | - | - |
| Diskon manual di atas batas [angka menyusul] | - | PIN | - | - | Ya |
| Void item/bill | - | PIN | - | - | Ya |
| Refund (K14), termasuk `refund_manual` | - | Di bawah batas | - | - | Di atas batas (PIN owner, lokal) |
| Kas keluar; di atas batas | Ya | PIN | - | - | Ya |
| Hitung kas buta, tutup shift (tahap 1) | Ya | Ya | - | - | - |
| ACC tutup shift dan selisih kas (tahap 2, K13) | - | Ya | - | - | Ya |
| Tutup paksa shift (di tablet pengganti) | - | Ya (PIN + alasan) | - | - | - |
| Buka paksa bahan kritis yang diblokir | - | PIN | - | - | - |
| Lanjut setelah > 4 jam tanpa kontak (PIN supervisor) | - | PIN | - | - | - |
| Hitung sampel **[T18]** | Ya | Ya | Ya | - | - |
| Catat waste (alasan + foto) | Ya | Ya | Ya | - | - |
| Produksi di outlet **[T18]** | - | Ya | Ya | - | - |
| Terima barang vendor, terima kiriman tanpa dokumen gudang **[T18]** | - | Ya | Ya | - | - |
| Buat PO outlet (web, internal POS) **[T18]** [pembatasan menyusul] | - | Ya | - | Ya | Ya |
| Ajukan permintaan ke GB, terima kiriman GB | - | Ya | Ya | - | - |
| Setoran sementara (cash drop) | - | Ya | - | - | - |
| Kelola menu, resep, harga jual, bahan setengah jadi, batas | - | - | - | Ya | Ya |
| Pilih bahan kunci per outlet (web POS) | - | - | - | - | Ya |
| Override dokumen web bertanggal sebelum kunci stok (alasan) | - | Ya | - | - | - |
| Usulan data baru (bahan/vendor) ke GB | - | Ya | - | Ya | Ya |
| Cabut tablet/PIN, nonaktifkan pengguna, lihat audit | - | - | - | - | Ya |
| Dasbor penjualan, status "cadangan siap", antrean tablet | - | Ya | - | - | Ya |

Pelanggan QR meja bukan pengguna; ia memakai halaman QR publik dengan pembatas laju. Tiap produk menolak aksi di luar peran (V2 kriteria 14). Kepala gudang tidak punya pengguna di POS; masukannya untuk bahan kunci di luar sistem (V2 5.8).

---

## 3. Data

Rincian kolom menyusul; rujuk ERD B:322-413 dan V2 bagian 3.

| Kelompok | Entitas tingkat tinggi |
| --- | --- |
| Outlet dan lokasi | outlet dan WR dengan kolom **`badan_usaha`/pemilik sejak awal** (K2), meja, tablet/perangkat (token, nomor urut), laci, printer |
| Data induk penjualan | menu, varian, pilihan tambahan, resep porsi, resep batch, **bahan setengah jadi dengan harga standar per periode**, **harga jual dengan "berlaku sejak"**, pajak, metode bayar, kanal delivery, promosi, pelanggan (nomor anggota), kategori kas keluar |
| Salinan dari GB (hanya-tambah, berversi) | `bahan`, `vendor`, `harga_standar`; nonaktif = versi baru |
| Kontrol stok | bahan kunci per outlet (dipilih owner), bahan kritis, jatah pemakaian bahan non-resep, batas persetujuan outlet, par outlet |
| Penjualan | pesanan, item, pilihan tambahan, bayar, void, refund, `refund_manual`, `pesanan_qr`, `tanda_terima_qr`, `external_ref` delivery |
| Shift dan kas | shift, hitung kas buta, ACC, kas keluar, setoran, tutup paksa |
| Stok WR | buku mutasi stok WR (append-only), saldo turunan, waste, hitung sampel, produksi outlet, `terima_vendor`, `terima_manual`, `po_outlet` |
| Hubungan GB | `permintaan`, `keputusan_permintaan`, `kiriman`, `terima_kiriman`, `retur`, `terima_retur` |
| Sistem | pengguna/peran/audit POS (hash PIN supervisor dan owner), dokumen (tulis-sekali), `kotak_keluar`/`kotak_masuk`, tabel pekerjaan, `ringkasan_harian`, `tanda_batas`, epoch pemulihan, kontrak terbitan (view) |

Catatan: semua data induk yang diterbitkan berbentuk versi hanya-tambah. Kontrak terbitan **tidak memuat hash PIN dan data pribadi pelanggan** (diuji, P-S25). Bahan/vendor nonaktif ditolak di layar dokumen baru dan ditandai di server; dokumen tablet yang sah tidak pernah ditolak. Menu yang bahan usulannya belum disetujui boleh dijual "tanpa resep" (stok tidak dipotong).

---

## 4. Dokumen

Nama jenis, arah, mutasi stok, dan status terbitan ada di `KONTRAK.md` bagian 1.1-1.2 dan tidak diulang. Di sini hanya kolom khas POS. T = tablet, S = server/web POS. Semua idempoten lewat UUID dokumen; jalur tablet juga lewat nomor urut per perangkat (POS melaporkan nomor bolong). Koreksi apa pun = dokumen pembalik.

| Jenis | Dibuat di | Offline | Idempotensi dan catatan |
| --- | --- | --- | --- |
| `buka_shift`, `tutup_shift`, `acc_shift` | T | ya | UUID + nomor urut; `acc_shift` boleh tiba setelah shift berikut |
| `tutup_paksa_shift` | T (tablet pengganti) | ya | Hasil hitung kas buta = penutup shift lama + modal shift baru; tablet lama yang menyusul diberi status "ditinggalkan" |
| `pesanan_dikirim`, `cetak_ulang` | T | ya | `pesanan_dikirim` memuat item dan versi mesin harga; cetak ulang tidak pernah memotong stok dua kali |
| `pembayaran` | T; S untuk QRIS via webhook | tunai/EDC/lainnya ya; QRIS tidak | Memuat total, diskon, PB1, pembulatan, metode (dasar pengakuan pendapatan). Kunci: pesanan + referensi gateway; webhook ganda dibuang |
| `void`, `refund` | T | ya | Void setelah kirim = waste otomatis; refund memuat metode dan jalur |
| `refund_manual` | T atau web | ya | Memuat bukti transfer; dipakai bila gateway tanpa API refund |
| `kas_keluar`, `setoran` | T | ya | Foto nota di atas batas |
| `waste`, `hitung_sampel`, `penyesuaian` | T atau web | tablet ya | Penyesuaian bertanda shift; persetujuan hanya di atas batas; `hitung_sampel` ditolak = dibalik pembalik |
| `produksi_outlet` | T atau web | tablet ya | Tercatat di shift aktif |
| `terima_vendor`, `saldo_awal`, `opname` | T atau web (`saldo_awal`, `opname`: web) | tablet ya | `terima_vendor`: penerimaan **permanen** dari 3 vendor yang kirim langsung ke outlet; internal POS, tidak dikirim ke GB |
| `terima_manual` | T atau web | tablet ya | Form pilot "terima kiriman tanpa dokumen gudang" (**sementara**, sebelum 6a); internal POS, tidak ke GB; pencocokan dengan `keluar_manual` (GB) = proses manusia |
| `po_outlet` | web | tidak | Internal POS; tidak dikirim ke GB |
| `pesanan_qr` | S (halaman QR) | tidak | Kunci: token sesi meja + nomor pesanan |
| `tanda_terima_qr` | T (tablet ke server) | tidak | Dokumen terpisah dari `pesanan_qr`; kunci: UUID + nomor pesanan QR |
| Notifikasi gateway | S (webhook) | tidak | Ditandatangani, idempoten, status diambil ulang setelah pemulihan |
| `permintaan`, `terima_kiriman`, `retur`, `outlet`, `usulan_data` | S | tidak | Lewat `kotak_keluar`, HTTP intake GB, diulang tanpa batas |
| `bahan`, `vendor`, `harga_standar`, `keputusan_permintaan`, `kiriman`, `terima_retur` | dari GB | tidak | HTTP intake POS, `kotak_masuk` idempoten; urutan acak, ganda aman; POS menyebut nomor terakhir diterima per pengirim per jenis (V2 4.2) |
| `ringkasan_harian` | S | tidak | Per hari bisnis setelah hari ditutup + jeda; dokumen telat = versi baru |
| `tanda_batas` | S | tidak | Per jenis + ringkasan, tiap beberapa menit ke bucket POS, tanpa bergantung pihak lain |
| Pembalik | T/S | sesuai asal | Tiba lebih dulu = disimpan, berlaku setelah asal tiba |

---

## 5. Alur utama

Format: langkah; **Status**; **Offline**; **Gagal**. Angka batas, rumus, dan N menunggu bagian 7. Dokumen web bertanggal sebelum kunci stok ditolak di layar kecuali override supervisor dengan alasan (menjadi `penyesuaian` bertanda); dokumen tablet telat tetap diterima server (V2 5.8).

**5.1 Shift (dua tahap + tutup paksa)** (K13, V2 5.1)
1. Kasir membuka shift, konfirmasi modal awal (= kas sisa) 2. layanan; kas keluar dan setoran dicatat 3. tutup: stok akhir otomatis, hitung sampel, hitung kas buta per pecahan, angka sistem baru tampil setelah terkunci 4. alasan selisih, kas sisa, setoran 5. ACC supervisor (boleh menyusul ≤ 24 jam [usulan], lalu naik ke owner); shift berikut boleh dibuka sebelum ACC. Tutup paksa: 6. supervisor menyita/mematikan tablet lama, 7. tablet pengganti: PIN + alasan + hitung kas buta wajib, 8. hasil jadi penutup shift lama dan modal shift baru.
Status: Buka → Selesai kasir (hitungan terkunci) → ACC → Ditutup; "ditinggalkan" untuk tablet lama.
Offline: seluruhnya jalan lokal, PIN dicek lokal. Gagal: tablet lama menyusul setelah tutup paksa → dokumennya masuk sebagai penyesuaian bertanda, ACC tidak dibuka ulang; bill terbuka hanya di tablet mati dicetak ulang dari server bila sempat sinkron, kalau tidak dicatat ulang manual; jam miring hanya tanda, tidak menahan. **Tablet kembali setelah > 4 jam [usulan] tanpa kontak:** minta PIN supervisor. Bila tak ada supervisor, penjualan boleh lanjut "tanpa verifikasi" hanya sampai tutup hari bisnis yang sama atau 4 jam [usulan]; struk bertanda; saat sinkron peringatan ke owner (trade-off V2 5.8, menunggu Richard).

**5.2 Pesanan (dine-in, takeaway, delivery, affiliate)**
1. Pilih tipe (+ meja atau kanal delivery) 2. tambah item, varian, pilihan, catatan 3. bill Open: tambah, pindah meja, gabung, pisah 4. diskon/promo 5. bayar. Delivery: input manual, kanal dipilih kasir, satu pesanan = satu `external_ref`. Affiliate: tabel harga tipenya, bayar "lainnya", komisi tidak dihitung (K24). Pesanan mencatat nomor anggota bila disebut (K25).
Status: Open → Paid; Void. Offline: penuh lokal. Gagal: aturan/menu dengan versi mesin harga minimum lebih tinggi dari tablet dinonaktifkan dengan pesan terlihat; `external_ref` ganda → peringatan.

**5.3 Kirim ke dapur, cetak tiket, cetak ulang** (T7)
1. `pesanan_dikirim` disimpan lebih dulu 2. stok WR terpotong sesuai resep per bahan 3. tiket dicetak ke printer station 4. gagal cetak: banner + "cetak ulang" tercatat (`cetak_ulang`), tanpa potong stok lagi. Kasir hanya boleh cetak ulang tiket.
Status: item NEW → SENT. Offline: jalan lokal (printer LAN). Gagal: printer mati/kertas habis; layar dapur baca-saja baru di L6c (K22). Stok minus boleh, ditandai; bahan kritis diblokir, bisa dibuka paksa PIN supervisor; menu hanya peringatan saat stok 0 (K8).

**5.4 Bayar (tunai, EDC, QRIS dinamis, lainnya)**
1. Pilih metode (boleh gabungan) 2. tunai: laci terbuka; EDC: nomor referensi; QRIS: kode dibuat lewat gateway 3. `pembayaran` tercatat, struk bernomor per perangkat dicetak. Struk ulang hanya supervisor.
Status pembayaran: Menunggu → Lunas/Gagal/Kedaluwarsa. Offline: tunai/EDC/lainnya lokal; QRIS dinamis butuh internet, selain itu kasir memakai metode lain. Gagal: webhook terlambat/ganda → idempoten; tablet mengambil ulang status gateway setelah pulih; pembayaran terlambat pada bill yang sudah diubah → masuk daftar tindak lanjut supervisor.

**5.5 Void dan refund** (T5, T19, K14)
1. Hapus item belum dikirim: tanpa efek 2. void item setelah kirim: PIN + alasan, waste otomatis, stok tidak kembali 3. void bill (shift sama): PIN + alasan 4. refund (shift ditutup): supervisor di bawah batas, owner di atas; tunai dari laci, QRIS lewat gateway, EDC lewat mesin EDC; selalu dokumen + PIN. Refund QRIS manual (tanpa API refund): `refund_manual` dengan bukti transfer. Koreksi "belum diproses" = dokumen pembalik beralasan; kecuali kemasan utuh.
Offline: PIN supervisor dan PIN owner dicek lokal (hash di tablet).

**5.6 QR meja** (K23, T3)
1. Pelanggan membuka halaman QR 2. memesan 3. bayar QRIS dinamis 4. webhook → `pesanan_qr` masuk 5. tablet penerima = tablet laci dengan shift aktif (berpindah ke tablet pengganti saat tutup paksa) menjawab "diterima" (`tanda_terima_qr`) 6. tiket tercetak, tercatat di shift aktif.
Status: Dibuat → Dibayar → Diterima outlet → Selesai/Refund. Offline: butuh server; tablet penerima offline = pesanan tidak diterima. Gagal: tanpa tanda terima dalam 3 menit [usulan] → dasbor supervisor + halaman "belum diterima outlet" dengan jalur refund; QR "tidak melayani" bila tak ada tablet outlet online 2 menit terakhir; laju dibatasi.

**5.7 Produksi di outlet** (K6)
1. Pilih resep batch 2. isi bahan baku terpakai, hasil aktual 3. `produksi_outlet`: bahan baku keluar, setengah jadi masuk (juga dari setengah jadi lain), kuantitas saja.
Offline: lokal. Gagal: resep batch tanpa harga standar setengah jadi → ditandai, produksi tetap tercatat.

**5.8 Waste**
1. Pilih bahan, jumlah, alasan, foto 2. stok berubah saat dicatat 3. di atas batas → menunggu persetujuan. Void setelah kirim menghasilkan waste otomatis tanpa foto. Offline: lokal. Gagal: tanpa foto ditolak layar (kecuali waste otomatis).

**5.9 Hitung sampel** (K7)
1. Saat tutup shift sistem mengambil acak dari bahan kunci outlet 2. petugas menghitung dalam satuan kemasan 3. konversi ke satuan dasar; selisih langsung mengubah stok (hasil hitung segera), bertanda shift 4. di atas batas menunggu persetujuan, tidak menahan penutupan shift; bila ditolak, dibalik dengan dokumen pembalik.
Offline: daftar bahan kunci ikut data turun; pemilihan acak di tablet. Gagal: bahan kunci tidak ada di data turun → pakai daftar terakhir + tanda.

**5.10 Terima vendor dan terima kiriman tanpa dokumen gudang**
1. Pilih `po_outlet` (dibuat di web) atau buat baru 2. hitung diterima, foto nota 3. `terima_vendor`: stok WR masuk; isi nomor faktur, tanggal, jatuh tempo/termin. Penerimaan **permanen** dari 3 vendor yang kirim langsung ke outlet; PO outlet dan `terima_vendor` internal POS, tanpa dokumen ke GB. "Tanpa dokumen gudang" (`terima_manual`, **sementara** sebelum 6a): 1. pilih bahan dan jumlah 2. foto 3. stok masuk, ditandai; internal POS. Pencocokan dengan `keluar_manual` di sisi GB adalah proses manusia.
Offline: lokal (PO outlet tanpa persetujuan di sistem, B:194). Gagal: vendor/bahan nonaktif → layar menolak dokumen baru.

**5.11 Permintaan ke GB** (V2 5.6, K9)
1. Supervisor/staf membuat `permintaan` (dari peringatan menipis atau manual) 2. antre di `kotak_keluar` 3. GB menjawab `keputusan_permintaan` (jumlah kirim) 4. `kiriman` datang 5. `terima_kiriman` (batas waktu terima, B:46): selisih tercatat 6. `retur` bila perlu; GB mengonfirmasi `terima_retur`. Sisa menjadi permintaan baru; tanpa reservasi.
Offline/GB mati: dokumen tetap tersimpan dan diulang tanpa batas; POS tidak menunggu. Gagal: dokumen GB datang ganda atau tidak berurutan → idempoten; kiriman tak tiba sebelum batas → ditandai terlambat.

---

## 6. Layar dan API

**Layar tablet** (satu aplikasi, per peran): masuk PIN/pilih outlet (identitas, token perangkat); buka/tutup shift, hitung kas, hitung sampel (5.1, 5.9); pesanan, bill, bayar, struk (5.2-5.4); kas keluar, setoran, waste; terima vendor, terima kiriman, permintaan ke GB (5.10-5.11); produksi outlet (5.7); persetujuan PIN supervisor/owner (void, diskon, refund, ACC); tutup paksa shift (tablet pengganti); pesanan QR masuk dengan tanda terima; antrean/umur tertua, jam, status sinkron (peringatan > 15 menit).

**Layar web POS:** dasbor penjualan (harian, metode bayar, outlet) dan status "cadangan siap"; antrean dokumen/nomor bolong; ACC dan persetujuan, override tanggal kunci stok; stok dan waste; produksi; data induk (menu, resep, harga, bahan setengah jadi, batas); bahan kunci (owner); permintaan ke GB, PO outlet, `refund_manual`; pengguna, nonaktifkan, cabut tablet; audit; pesanan QR belum diterima.

| Kelompok API | Nama dan tujuan |
| --- | --- |
| Intake tablet | `POST /intake/tablet` (dokumen + nomor urut), `GET /sync/status` (nomor terakhir, nomor bolong, status "ditinggalkan", selisih jam) |
| Intake dari GB | `POST /intake/gb` (`bahan`, `vendor`, `harga_standar`, `keputusan_permintaan`, `kiriman`, `terima_retur`); idempoten, `kotak_masuk`; balasan menyebut nomor terakhir diterima per pengirim per jenis |
| Data turun ke tablet | `GET /sync/turun` (data induk berversi, versi mesin harga, epoch, hash PIN supervisor dan owner terenkripsi, bahan kunci); sinkron penuh bila epoch berubah |
| Halaman QR | halaman menu per meja, buat pesanan, status pesanan; pembatas laju |
| Webhook gateway | `POST /webhook/pembayaran` (QRIS), diverifikasi tanda tangan |
| Kontrak terbitan | view baca-saja generik + peran `pembaca_terbitan`; bukan endpoint |
| Admin | pengguna/peran, cabut tablet, data induk, batas, kesehatan proses |

---

## 7. Yang ditunda (isi dan rumus menyusul)

| Item | Status | Rujukan |
| --- | --- | --- |
| Aturan harga (urutan hitung, diskon item/bill, promo, harga per tipe), pajak PB1, pembulatan | [menyusul] | V2 4.6, 5.4, K18, T23; B:209, B:601 |
| Hitung porsi tersedia, konversi satuan, potong kuantitas stok menurut resep termasuk pilihan tambahan dan bahan non-resep (jatah) | [menyusul] | V2 5.2, T2; B:258, B:476 |
| Pemilihan sampel acak (jumlah 5-10, benih, bahan kunci 20-30) | [menyusul] | K7 |
| Angka batas (diskon, void, refund, kas keluar, penyesuaian stok/waste); perhitungan kas seharusnya | [menyusul] | K11, K12, K14; B:244 |
| Batas ACC (24 jam), kehilangan kontak dan "tanpa verifikasi" (4 jam, cut-off hari bisnis B:482), umur antrean (15 menit), selisih jam (5/15 menit), tanda terima QR (3 menit) | [usulan, ditetapkan di ADR] | V2 5.1, 5.8 |
| N detik tiket, tunggu QRIS, pembatas laju QR, percobaan PIN | [menyusul] | V2 5.1, 5.2, 5.7 |
| Affiliate (harga, komisi, pembayaran); loyalti (poin, penukaran) | [menyusul] | K24, K25 |
| Harga standar awal bahan setengah jadi; format struk, nomor struk, isi ringkasan tutup shift | [menyusul] | V2 5.1, 5.2, 10 |
| Alokasi lot FEFO outlet (L6b); layar dapur (L6c) | ditunda | V2 5.2, K22 |

Sandbox memakai **mesin harga stub** (jumlah harga baris, pajak 0, tanpa pembulatan, dicap versi `stub-0`); semua angka batas bernilai `[contoh]` tertulis di fixture, bukan di kode.

---

## 8. Sandbox

**(a) Fixture POS** = subset bernama dari fixture kanonik `KONTRAK.md` bagian 2 (satu benih, satu perintah); tidak ada angka sendiri:

| Data | Subset POS |
| --- | --- |
| Outlet | `OUT-P` + 1 lain, satu `badan_usaha` (satu WR tiap outlet) |
| Bahan | 25 bahan terpakai resep **plus** bahan jatah dan bahan kunci non-resep (agar jatah bisa diuji di SB1), diterima dari GB tiruan lewat dokumen `bahan`/`vendor`/`harga_standar` (2 versi per bahan); bahan kritis dan bahan kunci ditandai dari kumpulan itu [contoh] |
| Menu | 15 menu (12 resep porsi, 3 "tanpa resep"), 3 resep batch, 3 bahan setengah jadi milik POS (satu dari setengah jadi lain, harga standar per periode), 2 varian, 2 pilihan tambahan, 10 meja |
| Pengguna | satu per peran per produk; kasir kedua dan tablet tiruan utama + cadangan di `OUT-P` seperlunya skenario |
| Lain-lain | metode bayar (tunai, EDC, QRIS dinamis, lainnya), tipe pesanan, kanal delivery, kategori kas keluar, promosi, vendor yang diterbitkan GB tiruan, `po_outlet`: seperlunya, bertanda `[contoh]` |
| Transaksi sintetis | 2 hari per outlet menurut KONTRAK, tanggal bisnis 25 dan 26 (bulan fiktif, dua periode 26-25); hasil emas dari proses tanpa duplikat |
| Sampel replay | Milik POS (SB4, X9): 14 hari laporan + struk tulisan tangan, hanya menguji jalur; sampel ber-PB1/pembulatan "dilewati sampai mesin harga nyata" selama `stub-0` |

**(b) Stub dan tiruan:**

| Stub | Perilaku |
| --- | --- |
| Gateway QRIS palsu | Mode: sukses, gagal, kedaluwarsa, timeout, webhook ganda, webhook terlambat; dukung/tidak dukung refund |
| Printer palsu | Menerima tiket/struk; mode mati, kertas habis, lambat; mencatat cetakan |
| Tablet tiruan | Pembangun dokumen, SQLite lokal, nomor urut, antrean, retensi 7 hari, jam yang bisa dimiringkan, sakelar online/offline/mati |
| GB tiruan | Penerima HTTP intake (menyimpan dokumen) dan pengirim `bahan`/`vendor`/`harga_standar`/`keputusan_permintaan`/`kiriman`/`terima_retur` yang mengirim ulang sesudah nomor terakhir diterima yang disebut POS; sakelar hidup/mati, ganda, acak urutan |
| Konsumen terbitan tiruan | Pembaca baca-saja dari view terbitan **di replika** (`vps2-replika`), bukan `vps1-db`; mode mati/nakal untuk P-S24 |
| Jam | Jam sandbox terkontrol (shift, 24 jam, 4 jam, 3 menit, hari ditutup) |

**(c) Skenario uji** (masukan → hasil; otomatis). Tahap SB1 mengikuti `KONTRAK.md` bagian 3 dan `SANDBOX.md` bagian 5: semua P-S memakai GB tiruan dan konsumen terbitan tiruan, tanpa pembaca terbitan asli; skenario lintas yang disentuh: X2 (P-S4, P-S5), X3 (P-S11), X4 (P-S16), X6 (P-S24), X12 (P-S14). X5 penuh (GB asli) di SB3.
| No | Masukan | Hasil yang diharapkan |
| --- | --- | --- |
| P-S1 | Kasir buka shift, konfirmasi modal | Shift Buka; modal = kas sisa; transaksi sebelum shift ditolak |
| P-S2 | Dine-in 3 item, kirim, bayar tunai; lalu bayar gabungan tunai + EDC | Stok terpotong sesuai resep; tiket dan struk bernomor tercetak; jumlah bagian = total (stub); laci hanya tunai |
| P-S3 | Tutup shift: hitung kas buta dengan selisih; buka shift berikut sebelum ACC | "Selesai kasir"; shift berikut terbuka; ACC menyusul ≤ 24 jam, terlewat → naik ke owner |
| P-S4 | Tablet offline, 20 pesanan, online; hapus dokumen nomor 7 dari antrean | 20 dokumen masuk, nol ganda; POS melaporkan nomor bolong, tablet kirim ulang dari nomor terakhir |
| P-S5 | 1000 dokumen sintetis, tiap dokumen 3 kali, urutan acak, pengantar dimatikan di tengah | `kotak_masuk` = 1000; saldo dan hash kolom bisnis = hasil emas |
| P-S6 | QRIS sukses, webhook 2 kali, satu terlambat saat tablet offline; QRIS gagal/kedaluwarsa/timeout | Satu pembayaran, status diambil ulang setelah online; gagal → bill tetap Open, metode lain bisa dipakai |
| P-S7 | Void item setelah kirim; hapus item sebelum kirim; void bill; refund setelah shift tutup (tunai, QRIS dengan dan tanpa dukungan refund; di atas batas) | Waste otomatis, stok tidak kembali, PIN + alasan; hapus tanpa efek stok; pembalik, batas supervisor/owner (PIN owner dicek lokal); tanpa dukungan → `refund_manual` dengan bukti transfer |
| P-S8 | Kas keluar di atas batas `[contoh]` | Butuh PIN; terhitung di kas shift |
| P-S9 | Bahan kritis 0; menu non-kritis 0 | Kritis diblokir, buka paksa PIN; non-kritis peringatan, stok minus ditandai |
| P-S10 | Printer palsu mati lalu cetak ulang tiket oleh kasir; kasir cetak ulang struk | Banner, `cetak_ulang` tercatat, stok tidak terpotong dua kali; struk ulang oleh kasir ditolak, oleh supervisor diterima dan tercatat |
| P-S11 | **Tutup paksa:** tablet utama dimatikan di tengah shift; cadangan hitung kas buta; tablet lama menyala lagi | Hasil jadi penutup shift lama + modal shift baru; tablet lama "ditinggalkan", dokumen menyusul jadi penyesuaian bertanda, ACC tidak dibuka ulang |
| P-S12 | Tablet kembali setelah > 4 jam tanpa kontak: (a) supervisor ada; (b) tak ada supervisor; lewat batas "tanpa verifikasi"; PIN salah berulang; tablet dicabut dari web | (a) minta PIN supervisor; (b) jual lanjut "tanpa verifikasi" sampai tutup hari bisnis yang sama atau 4 jam, struk bertanda, peringatan ke owner saat sinkron; sesudah batas minta PIN; terkunci sesuai batas; setelah sinkron tablet menolak |
| P-S13 | Antrean tertua > 15 menit; jam miring 6 dan 16 menit | Peringatan keras; tanda pada shift, peringatan supervisor; jual tetap jalan |
| P-S14 | Aturan dengan versi mesin harga minimum lebih tinggi dari tablet | Dinonaktifkan dengan pesan terlihat; tidak dihitung diam-diam |
| P-S15 | **QR normal:** pesan, bayar (gateway palsu), tablet laci shift aktif "diterima" | Pesanan di shift aktif, tiket tercetak |
| P-S16 | **QR tanpa tanda terima:** tablet penerima offline 3 menit; tutup paksa memindah penerima; lalu tak ada tablet online 2 menit; banjir permintaan | Dasbor supervisor, halaman "belum diterima outlet" + jalur refund; penerima = tablet pengganti; lalu QR "tidak melayani"; dibatasi laju, tanpa pesanan ganda |
| P-S17 | Produksi batch (juga dari setengah jadi lain) | Bahan baku keluar, setengah jadi masuk, hasil aktual; hanya kuantitas |
| P-S18 | Waste manual (di atas batas); hitung sampel di atas batas lalu disetujui atau ditolak | Stok berubah saat dicatat, foto wajib; penyesuaian sampel langsung memakai hasil hitung, menunggu persetujuan tanpa menahan tutup shift; ditolak → pembalik |
| P-S19 | Terima vendor sesuai dan berselisih (PO outlet dari web); terima tanpa dokumen gudang | Stok masuk; selisih dan tanda tercatat; tak ada dokumen `po_outlet`/`terima_vendor` di GB tiruan |
| P-S20 | Permintaan ke GB: GB tiruan mati lalu hidup; `keputusan_permintaan`, `kiriman` 3 kali; `terima_kiriman`, `retur`, `terima_retur` | Dokumen antre, diulang tanpa batas; satu salinan kiriman; POS tidak menunggu |
| P-S21 | GB tiruan menerbitkan bahan nonaktif; tablet punya dokumen sah untuk bahan itu | Layar menolak dokumen baru; dokumen tablet diterima dan ditandai |
| P-S22 | Dokumen web bertanggal sebelum kunci stok (tanpa dan dengan override supervisor); dokumen tablet telat; pembalik tiba sebelum asal | Web: ditolak di layar, dengan override + alasan jadi penyesuaian bertanda; tablet: diterima, ditandai, efek ke periode stok berikut; pembalik berlaku setelah asal |
| P-S23 | Ringkasan tutup shift tablet vs POS; hari ditutup + jeda dengan dokumen telat | Jumlah dokumen dan total cocok; `ringkasan_harian` v1 lalu v2; `tanda_batas` di bucket POS |
| P-S24 | **Sisi VPS-2 (replika dan konsumen terbitan tiruan) dimatikan, lalu dibuat nakal (beban, koneksi banjir, transaksi tertahan)**; harness di `infra/`, bukan di `products/pos`; sasaran replika, bukan `vps1-db` | Hasil P-S2..P-S23 sama dengan hasil emas; tak ada koneksi dari VPS-2 ke VPS-1; migrasi POS selesai (10f); ambang latensi intake diukur di staging (10k), bukan di sandbox |
| P-S25 | Pindai kontrak terbitan, kode, migrasi POS (token terlarang, V2 kriteria 2) | Tanpa hash PIN dan data pelanggan; pemindai lulus, gagal bila token ditanam |
| P-S26 | Tiap aksi di luar peran, semua peran (termasuk bahan kunci selain owner, struk ulang oleh kasir) | Ditolak; audit tercatat |
| P-S27 | Delivery: `external_ref` sama dua kali; affiliate; nomor anggota | Peringatan duplikat; harga tipe affiliate, bayar "lainnya", tanpa komisi; nomor anggota tersimpan, penukaran tidak dilayani |
| P-S28 | **Pemulihan klaster-1** (oleh `infra/`) menaikkan epoch | Tablet sinkron penuh data turun; dokumen tablet lengkap lewat retensi 7 hari; POS menyebut nomor terakhir diterima per pengirim per jenis, pengirim GB tiruan mengirim ulang yang lebih baru, tak ada dokumen GB hilang |
| P-S29 | **Hanya** replika dibangun ulang dari bucket (X8b, sisi POS) | Epoch tidak naik; POS tanpa tulis ke klaster-1, tanpa sinkron penuh tablet, dan pengirim GB tidak perlu kirim ulang; latensi intake tidak berubah |
| P-S30 | **Peralihan kanal outlet pilot** (V2 5.4): QR meja lama dicabut, kode baru; merchant QRIS baru di gateway palsu; integrasi delivery Runchise diputus, delivery diinput manual | QR lama ditolak, QR baru + merchant baru lulus (seperti P-S15); delivery tidak masuk otomatis, input manual dengan kanal + `external_ref` (seperti P-S27) |
| P-S31 | **Replay jalur** (SB4, X9): sampel replay dikirim pembangun dokumen tablet tiruan lewat jalur intake yang sama | Semua struk diterima, jumlah dokumen dan nomor urut cocok, total = nilai harapan tulis tangan menurut `stub-0`; sampel ber-PB1/pembulatan ditandai "dilewati sampai mesin harga nyata", bukan lulus; hanya uji jalur |

---

## 9. Kriteria "POS siap di sandbox" dan urutan bangun

Selaras SB1 (`SANDBOX.md` bagian 5). Semua butir bisa diperiksa mesin kecuali ditandai (M). Di luar sandbox: kiosk, enkripsi, cetak nyata (V2 kriteria 15) dan kinerja (10k).

- [ ] Satu perintah menyalakan sandbox dari kosong sampai fixture 8(a) terisi dalam batas waktu yang ditetapkan di ADR; perintah kedua mematikan dan mengosongkan.
- [ ] Katalog: skema aplikasi POS persis `pos`; tidak ada tabel bersama (V2 kriteria 1).
- [ ] Hak database: POS tidak punya hak ke skema `gb`; GB tidak ke `pos`; peran POS tidak bisa menyambung ke klaster lain; UPDATE/DELETE/TRUNCATE ditolak pada tabel dokumen (kriteria 3, 4, 7).
- [ ] Pemindai token terlarang lulus pada kode, migrasi, dan katalog POS; uji mutasi gagal bila token ditanam (kriteria 2).
- [ ] Kontrak terbitan tanpa hash PIN dan data pelanggan (P-S25).
- [ ] P-S1 sampai P-S30 (SB1; P-S31 dan X9 di SB4) dan skenario lintas X2, X3, X4, X6, X12 lulus dalam satu proses CI, tanpa dilewati, memakai GB tiruan dan konsumen terbitan tiruan (tanpa pembaca terbitan asli); P-S5 dengan hasil emas stabil pada 3 benih berbeda.
- [ ] Seluruh uji penerimaan POS lulus dengan sisi VPS-2 mati (P-S24; gerbang permanen kriteria 9b).
- [ ] Tablet tiruan: antrean, nomor bolong, retensi 7 hari, jam miring, kirim-ulang terukur lulus.
- [ ] Mesin harga `stub-0` dipakai di semua skenario; angka batas dan aturan berasal dari fixture bertanda `[contoh]`: pemindai konstanta pada daftar berkas dan angka [menyusul] gagal bila ada angka batas hardcode di kode produk. Sampai daftar itu ada, butir ini hanya catatan, bukan gerbang.
- [ ] Tiap aksi di tabel peran bagian 2 punya satu uji "ya" dan satu "ditolak" (kriteria 14; diuji ulang di 2a, 4a, 5b).
- [ ] (M) Demo berurutan P-S2, P-S11, P-S15, P-S16 diperagakan ke pemilik produk.

**Urutan bangun minimal (L0 + 2a versi minimal):** (1) skema `pos`, peran, migrasi, pemindai token, hak; (2) dokumen tulis-sekali, `kotak_keluar`/`kotak_masuk`, HTTP intake, sinkron turun, epoch; (3) tablet tiruan, GB tiruan, jam sandbox; (4) pesanan, kirim ke dapur, bayar tunai/EDC, printer palsu, mesin harga stub; (5) shift dua tahap, kas, ACC, tutup paksa; (6) stok WR, resep, waste, hitung sampel, produksi outlet; (7) void/refund, PIN, kas keluar; (8) halaman QR, gateway palsu, webhook, tanda terima; (9) terima vendor, terima tanpa dokumen, permintaan ke GB; (10) `ringkasan_harian`, `tanda_batas`, kontrak terbitan, P-S24, P-S28, P-S29, perintah sandbox.

---

## 10. Pertanyaan terbuka khusus modul

Hanya yang belum diputuskan; yang sudah dijawab ada di KONTRAK dan V2 5.8.

| No | Pertanyaan atau celah | Rujukan |
| --- | --- | --- |
| 1 | Trade-off "tanpa verifikasi" saat tak ada supervisor: menunggu Richard | V2 5.8, 5.1 |
| 2 | Dukungan API refund gateway QRIS belum diketahui; `refund_manual` dipakai bila tidak ada | V2 10 |
| 3 | Cut-off hari bisnis outlet (B:482) menunggu Richard | V2 5.8, 10 |
