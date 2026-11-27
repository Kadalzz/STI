# MODUL AKT (Akuntansi)

Status: **draf rancangan modul, tanpa kode.** Sumber kebenaran: `docs/RANCANGAN-V2.md` ("V2"; bila berbeda dari blueprint, V2 berlaku). Nama jenis dokumen dan fixture: `docs/modul/KONTRAK.md` (bila berbeda, KONTRAK berlaku). Rujukan: `K#` = `docs/DECISIONS.md`, `T#` dan "D2 no. N" = `docs/CELAH.md`, `B:NNN` = nomor baris `docs/BLUEPRINT.md` di commit `eb0c9e4` (715 baris), SANDBOX = `docs/SANDBOX.md`. **Isi dan logika rumus menyusul** (bagan akun, aturan posting rinci, rumus HPP); dokumen ini hanya rancangan bentuk, alur, dan cara mengujinya. Target pertama: **sandbox** (V2 bagian 8).

## 1. Tujuan dan batas

**Tujuan:** menyalin dokumen POS dan GB, memetakannya ke akun, menjurnal otomatis, lalu menyajikan buku besar, laporan, dan penutupan periode 26-25 (K15, K16, K19). Pembukuan Excel/Runchise digantikan bertahap (V2 5.3).

**Aturan tetap (V2 bagian 1):**

| Aturan | Arti untuk AKT |
| --- | --- |
| I2 | AKT satu-satunya pembaca data POS dan GB, lewat replika log-shipping di VPS-2 dan kontrak terbitan generik (`pembaca_terbitan`). |
| I3 | AKT **hanya membaca**. Tidak menulis, memanggil, atau mengirim apa pun ke POS/GB (koreksi, kunci periode, status "terjurnal", pemetaan akun, login, notifikasi balik); tidak menulis ke klaster-1 dan tidak membuat peran di sana. |
| Pengguna | Pengguna, peran, dan audit AKT sendiri (K29, tanpa SSO). |
| Temuan | Temuan akuntan sampai ke outlet/gudang lewat **proses manusia** (laporan cetak/ekspor), bukan aliran data (V2 bagian 7 no. 2). |

**Di dalam batas:** penarikan, pemetaan, jurnal akrual, HPP harian, antrean perlu diperbaiki, pencocokan `ringkasan_harian`, epoch pemulihan, koreksi akuntan, tutup periode, hutang/piutang, bank dan rekonsiliasi, biaya, aset tetap, impor jurnal ringkasan Runchise, laporan, dasbor owner.

**Di luar batas:** mengubah harga standar (admin GB untuk bahan baku, POS untuk setengah jadi, atas rekomendasi manual akuntan); kunci stok dan kalender opname (milik POS/GB); dasbor penjualan (web POS); alokasi biaya gudang/pusat (K20); PPh (K18); piutang/hutang antar-unit (K17, menunggu konfirmasi); migrasi riwayat penjualan (K30).

## 2. Pengguna dan peran

Peran AKT berdiri sendiri (kalimat "login lewat SSO bersama" di B:510 tidak berlaku, K29). Jumlah pengguna dan nama peran final **[menyusul]**.

| Peran | Aksi yang diizinkan | Tidak boleh |
| --- | --- | --- |
| Akuntan | Memetakan akun; memperbaiki antrean; menjurnal manual (penyesuaian, akrual, penyusutan, penilaian ulang); hutang/piutang, bank, biaya, aset tetap; rekonsiliasi; catatan akuntan; impor jurnal Runchise; ekspor Excel | Menutup periode; jurnal pembalik atas jurnal diposting; membuka kembali periode |
| Penutup periode / koreksi jurnal (**satu orang ditunjuk**, B:52-53) | Menutup dan membuka kembali periode (wajib alasan); jurnal pembalik atas jurnal diposting; semua aksi akuntan | Tanpa persetujuan kedua (B:53), semua aksi tercatat di log audit |
| Pembaca laporan | Melihat laporan, ekspor Excel | Memetakan, menjurnal, menutup |
| Owner | Dasbor keuangan; kelola dan nonaktifkan pengguna AKT (K29); baca log audit | Menjurnal atau menutup (kecuali bila ditunjuk) |

Log audit hanya-tambah: buat, ubah, posting, pembalikan, tutup, buka kembali, login. Matriks aksi per peran diuji di kriteria 14 V2 (diuji ulang di 2a, 4a, 5b).

## 3. Data

Entitas tingkat tinggi; kolom rinci menyusul. ERD akuntansi B:392-413 dipakai kecuali `event_outbox/inbox` (B:408, diganti kursor), `correction_requests` (B:410, aliran balik dilarang), `event_sequences/control_totals` (B:411, diganti pencocokan `ringkasan_harian`).

| Kelompok | Entitas | Catatan | ERD |
| --- | --- | --- | --- |
| Salinan baca | Salinan dokumen POS/GB, buku mutasi stok, data induk berversi (bahan, harga standar, vendor, outlet, setengah jadi) | Hanya-tambah; dedup per UUID dokumen; sumber semua jurnal | V2 4.3 |
| Bagan akun | Induk-anak, dapat diposting atau tidak | **[menyusul]** | B:396 |
| Pemetaan akun | Jenis dokumen + kondisi (outlet, kanal, metode bayar) → akun debit/kredit; berversi, tanggal berlaku | **[menyusul]** | B:397 |
| Jurnal | Jurnal dan baris (draf/diposting/dibalik; pusat biaya = outlet/lokasi); **jurnal turunan dan jurnal manual dipisah**; tautan ke dokumen sumber | Satu dokumen sumber → paling banyak satu jurnal per jenis | B:398-400 |
| Hutang/piutang | Faktur hutang vendor (nomor, tanggal, jatuh tempo/termin dari `terima_vendor` dan `penerimaan`) dan pembayarannya; piutang platform/pelanggan dan penerimaannya | Sub-ledger | B:401-402 |
| Bank dan rekonsiliasi | 14 rekening bank + 1 kas; mutasi bank dari impor berkas; pencocokan dengan baris jurnal | Settlement QRIS/EDC, setoran tunai, payout delivery | B:403-404 |
| Biaya, aset tetap | Biaya (manual atau dari `kas_keluar`, kategori baku POS); master aset dan jadwal penyusutan (input akuntan) | Penyusutan **[menyusul]** | B:406-407 |
| Periode | Periode 26-25 (terbuka/tutup, penutup, log buka kembali) | Milik AKT; AKT memetakan tanggal bisnis ke periodenya sendiri, terpisah dari periode/kunci stok POS/GB | B:405 |
| Antrean perlu diperbaiki | Dokumen gagal jurnal + alasan + status (baru, diperbaiki, diproses) | Pengganti status "terjurnal" | B:409 |
| Catatan akuntan | Catatan bebas dan alasan baku per dokumen/jurnal | Bahan laporan manual ke outlet/gudang | V2 5.3 |
| Penanda transaksi telat | Dokumen yang diposting ke periode terbuka karena periode asal tertutup (periode asal, periode catat, jumlah, penanda melewati batas) | Angka batas **[menyusul]** | B:412 |
| Kursor dan epoch | Kursor `(xid8, nomor_baris)` per sumber; epoch terakhir; berkas `epoch/` terakhir; riwayat reset | Satu baris per sumber | V2 4.4 |
| Ringkasan pencocokan | Per hari bisnis per sumber: salinan vs `ringkasan_harian` terbaru (cocok, dijelaskan oleh dokumen telat X, selisih tak terjelaskan) | Mencatat versi ringkasan yang dipakai | V2 4.5, 5.8 |
| Pengguna, peran, audit; penilaian ulang dan PPV | Milik AKT; selisih harga beli vs standar dan laporan penilaian ulang (posting manual) | | V2 5.5; B:413 |

## 4. Dokumen yang dibaca

Semua dibaca dari replika lewat kontrak terbitan (KONTRAK bagian 1.4: dokumen "ya", buku mutasi, data induk berversi, epoch, `ringkasan_harian`, detak); tidak ada yang dikirim balik. Nama jenis = KONTRAK bagian 1. Kolom akun sengaja **[menyusul]**.

| Jenis dokumen (sumber) | Apa yang dibaca | Jenis jurnal secara umum | Akun | Catatan |
| --- | --- | --- | --- | --- |
| `pesanan_dikirim`, `pembayaran`, `pesanan_qr` (POS) | Pesanan, tipe/kanal, baris, diskon, PB1, pembulatan, metode bayar | Pendapatan + PB1 (akrual); kas/bank/piutang platform sesuai metode; diskon | [menyusul] | K15, K18; `pembayaran` (total, diskon, PB1, pembulatan, metode) = dasar pengakuan pendapatan (KONTRAK); delivery piutang H+1; affiliate belum didefinisikan (K24) |
| `void`, `refund`, `refund_manual` (POS) | Pembalik penjualan; `refund_manual` dengan bukti transfer | Pembalik pendapatan/kas; void setelah kirim = waste (T5) | [menyusul] | Pembalik yang tiba lebih dulu menunggu asalnya |
| `buka_shift`, `tutup_shift`, `acc_shift`, `tutup_paksa_shift` (POS) | Modal, hitung kas buta, selisih kas | Selisih kas per shift dan kasir (dicatat, tidak ada yang dibebani, K12) | [menyusul] | ACC bisa menyusul 24 jam (K13): jurnal sesuai dokumen yang ada |
| `setoran`, `kas_keluar` (POS) | Setoran ke bank; kategori baku, jumlah, shift | Setoran kas ke bank; biaya dari kas | [menyusul] | Akuntan tidak menginput ulang (B:64) |
| `terima_vendor` (POS), `penerimaan` (GB) | Barang diterima, harga beli, vendor, **nomor faktur, tanggal, jatuh tempo/termin** | Persediaan + hutang vendor; selisih harga beli vs standar ke PPV | [menyusul] | Sumber hutang berjalan (V2 5.8); hutang awal input akuntan |
| `kiriman`, `terima_kiriman`, `verifikasi_selisih`, `retur`, `terima_retur` | Jumlah kirim vs terima, selisih tanggungan gudang | Perpindahan persediaan antar-lokasi pada harga standar, satu jurnal, tanpa margin/piutang antar-unit (K17) | [menyusul] | Selisih sebelum `verifikasi_selisih`: **[menyusul]** |
| `terima_manual` (POS), `keluar_manual` (GB, sebelum 6a) | Penerimaan/pengeluaran barang antar-lokasi tanpa dokumen gudang (mutasi `penerimaan` / `kirim_keluar`) | Perpindahan persediaan antar-lokasi, **bukan pembelian**; pencocokan keduanya proses manusia (V2 5.8) | [menyusul] | Tanpa hutang vendor, margin, atau piutang antar-unit (K17) |
| `tanda_terima_qr` (POS) | Tanda terima tablet atas `pesanan_qr` (dokumen terpisah) | Informasi operasional, **tanpa jurnal** | n/a | Dasar penelusuran "belum diterima outlet" |
| `waste`, `hitung_sampel`, `penyesuaian`, `opname` (POS/GB) | Bahan, jumlah, alasan/asal; hasil hitung fisik | Beban waste dan selisih persediaan (K21) terhadap persediaan | [menyusul] | Opname bulanan tanggal 25 (K19) |
| `produksi_outlet` (POS) | Baku keluar, setengah jadi masuk, hasil aktual | Persediaan baku → setengah jadi; selisih ke "Selisih produksi" | [menyusul] | Setengah jadi pada harga standar POS (K6, V2 5.2) |
| `breakdown` (GB) | Bahan induk keluar, hasil masuk | Perpindahan persediaan; selisih ke "Selisih breakdown" | [menyusul] | Satu-satunya pengolahan di GB (K5) |
| Mutasi `pemakaian` (buku mutasi, dari `pesanan_dikirim`) | Stok keluar menurut resep berversi | HPP harian per outlet (K16) | [menyusul] | Harga standar efektif saat kejadian; menu tanpa resep ber-HPP nol ditampilkan sebagai daftar |
| `harga_standar`, `bahan`, `vendor`, `outlet` (data induk berversi) | Versi dan tanggal berlaku | Tidak menjurnal; dasar valuasi dan penilaian ulang | [menyusul] | Cap harga di dokumen POS hanya informatif |
| `saldo_awal` (POS/GB); hutang/piutang awal (input akuntan) | Stok awal per lokasi | Jurnal saldo awal per cut-off 26 | [menyusul] | Hanya Langkah 7 (V2 5.3) |
| `ringkasan_harian` (POS/GB) | Per hari bisnis: jumlah dokumen dan total per jenis; versi baru bila ada dokumen telat | **Tidak pernah dijurnal**; hanya pencocokan | n/a | Versi terbaru dipakai |

Epoch dan detak dibaca tanpa jurnal (5.6, 5.1), juga `permintaan`, `keputusan_permintaan`, `po`, `usulan_data` (dasar penelusuran). Tidak dibaca: `po_outlet`, `cetak_ulang` (tidak di kontrak terbitan) dan `tanda_batas` (prefiks `tanda-batas/` tidak bisa dibaca AKT, uji 403; milik prosedur pulih POS/GB). AKT membaca prefiks `epoch/`.

## 5. Alur utama

### 5.1 Penarikan (replika → salinan)
- Peran login pembaca dibuat oleh `infra/` di klaster-1 dan ikut direplikasi; AKT hanya memegang koneksi `pembaca_terbitan` ke replika dan akses baca bucket (V2 4.3).
- Kursor `(xid8, nomor_baris)`; hanya baris dengan xid di bawah `pg_snapshot_xmin(pg_current_snapshot())` di replika (V2 4.4, kriteria 8); boleh berhenti di tengah satu xid.
- **Dedup** per UUID dokumen; salinan hanya-tambah. **Batch** kecil; bila kueri **dibatalkan konflik pemutaran ulang**: ulang dari kursor tersimpan, tanpa hilang dan tanpa ganda. Kursor maju hanya setelah batch tersalin di klaster-2 (satu transaksi).
- **Lag diukur dari detak**, bukan waktu pemutaran terakhir. Replika tertinggal: AKT bekerja dengan data yang ada, lag tampil di layar kesehatan; jurnal tidak ditahan lag, hanya penutupan periode (5.9).
- Replika adalah salinan baca, **bukan cadangan**, dan tidak dipromosikan menjadi server POS (V2 4.3).

### 5.2 Pembuatan jurnal
- Dari salinan, **akrual** (K15); laporan kas diturunkan dari jurnal kas/bank. Satu dokumen → satu jurnal menurut pemetaan efektif pada tanggal dokumen; pembalik → jurnal pembalik; pembalik yang tiba lebih dulu menunggu asalnya (V2 bagian 4 no. 1).
- **HPP harian** per outlet dari mutasi `pemakaian`, **harga standar efektif saat kejadian** (bahan baku: harga GB; setengah jadi: harga standar POS), plus food cost per menu (K16). Rumus **[menyusul]**.
- Akun selisih (nama saja): persediaan, waste (K21), produksi, breakdown, PPV.
- Jurnal berjalan di AKT, tidak pernah di dalam transaksi penerimaan POS/GB (V2 bagian 7 no. 4).

### 5.3 Antrean "perlu diperbaiki"
- Dokumen gagal jurnal (akun belum dipetakan, data tidak lengkap, jenis belum dikenal) masuk antrean dengan alasan; tidak memblokir dokumen lain.
- Akuntan memperbaiki pemetaan/data di AKT lalu memproses ulang; jurnal terbentuk tepat sekali (idempoten per dokumen).
- Data sumber salah: catatan akuntan + laporan manual ke outlet/gudang; AKT tidak memberi tanda ke POS/GB.

### 5.4 Transaksi telat dan periode
- POS/GB bekerja dengan tanggal bisnis; **AKT memetakan tanggal bisnis ke periode 26-25** (kalender opname/kunci stok POS/GB terpisah, V2 5.8).
- Intake tidak menolak dokumen telat. Bila periode asal sudah **tutup**, AKT memposting ke **periode terbuka** berikutnya dengan penanda (B:52): periode asal, periode catat, jumlah; melewati batas jumlah ditandai lain. Jurnal lama tidak pernah berubah. Daftar telat tersedia untuk akuntan.

### 5.5 Pencocokan `ringkasan_harian` dan dokumen hilang
- Per hari bisnis per sumber: bandingkan salinan (jumlah dokumen, total per jenis) dengan `ringkasan_harian` versi terbaru. **`ringkasan_harian` tidak pernah dijurnal**; hanya dipakai mencocokkan.
- Selisih → "dokumen hilang" per hari/jenis di layar kesehatan; ditelusuri manual bersama outlet/gudang; AKT tidak meminta kirim ulang ke POS/GB.
- Dokumen telat → ringkasan versi baru → pencocokan diulang otomatis. Hari di periode tertutup yang selisihnya berasal dari dokumen telat berstatus **"dijelaskan oleh dokumen telat X"** (dokumen telat itu sendiri diposting ke periode terbuka); **hanya selisih tak terjelaskan** masuk daftar akuntan.

### 5.6 Epoch pemulihan
- Epoch dinaikkan prosedur pulih **klaster-1** (V2 4.4) dan berasal dari berkas prefiks `epoch/` di bucket (di luar basis data yang dipulihkan, jadi terbaca walau replika tertinggal di timeline lama) serta dari kontrak terbitan. AKT membaca keduanya tiap siklus; epoch hanya naik, tak pernah turun. Bila berubah: hentikan jurnal baru dari sumber itu, tunggu replika dibangun ulang, **reset kursor** dengan dedup UUID, **cocokkan ulang** per hari bisnis (5.5), lalu **balik jurnal dokumen hantu** (ada di salinan/jurnal AKT, hilang di klaster hasil pulih; kriteria 13b V2).
- Pembalikan hantu = jurnal pembalik bertanda "epoch"; tidak menghapus apa pun. Dokumen baru setelah pulih diproses normal.
- **Membangun ulang replika saja tidak menaikkan epoch** dan tidak mengubah apa pun di POS/GB (kriteria 13c V2): kursor melanjutkan. Pemulihan klaster-2 tidak menyentuh POS/GB; AKT dapat dibangun ulang dari dokumen sumber kecuali jurnal manual (5.7).

### 5.7 Koreksi akuntan dan jurnal manual
- Koreksi = **jurnal pembalik + jurnal baru** + catatan akuntan; jurnal lama tidak diubah/dihapus. Pembalik atas jurnal diposting hanya oleh penutup/koreksi. Memberi tahu outlet/gudang: proses manusia, tanpa tanda di POS/GB.
- **Jurnal manual** (koreksi, penilaian ulang, akrual) disimpan terpisah dari jurnal turunan dan **tidak ikut pembangunan ulang**. Bila dokumen rujukannya menjadi hantu, jurnal manual **ditandai untuk ditinjau akuntan**, tidak dibalik otomatis (V2 5.8).

### 5.8 Penilaian ulang dan harga standar
- Laporan sederhana: saldo × selisih harga standar efektif; posting **manual** (V2 5.3). Rekomendasi harga standar disampaikan manual ke admin GB atau POS; AKT hanya melihat hasilnya lewat data induk berversi.

### 5.9 Penutupan periode 26-25 dan buka kembali
- Satu orang penutup (B:53). **Siap tutup periode [usulan, ditetapkan Bu Maya; V2 5.8]:** replika menyusul sampai akhir periode (diukur dari detak), semua hari cocok atau dijelaskan, antrean perbaikan kosong. **Rekonsiliasi bank selesai** = tambahan AKT [usulan, Bu Maya], belum ada di V2 5.8. Rincian **[menyusul]**.
- Setelah tutup: tidak bisa diposting ke periode itu (telat ke periode terbuka, 5.4). Buka kembali wajib alasan; keduanya di log audit. Penutupan **tidak** dikirim ke POS/GB.

### 5.10 Hutang/piutang, bank, settlement
- Hutang vendor dari `terima_vendor` dan `penerimaan` (nomor faktur, tanggal, jatuh tempo/termin); pembayaran lewat bank atau kas. Piutang delivery H+1 dari `pembayaran` kanal delivery; lunas saat payout masuk bank.
- Mutasi bank, settlement QRIS/EDC, payout delivery masuk lewat **impor berkas rekening koran/laporan** (format **[menyusul]**, V2 5.8); setoran tunai dicocokkan dengan `setoran`/shift; yang tak berpasangan ke daftar rekonsiliasi.
- QRIS langsung ke bank: tanpa akun perantara kecuali aturan posting menetapkan lain **[menyusul]**.

### 5.11 Impor jurnal ringkasan Runchise (K30)
- Akuntan internal menyiapkan **Excel standar** (format **[menyusul]**); AKT memvalidasi (akun ada, debit = kredit, periode terbuka), memberi laporan pemeriksaan, lalu memposting bertanda "impor Runchise". Impor ulang berkas sama tidak menggandakan.
- Untuk outlet yang belum pindah dari dokumen pada periode awal resmi (V2 5.3, Langkah 7).

### 5.12 Buku bayangan outlet pilot vs buku resmi (V2 5.3)
- Sebelum Langkah 7: outlet pilot dijurnal sebagai **bayangan** (bukan resmi); Excel/Runchise tetap buku resmi; pembandingan di Langkah 7. Langkah 7: AKT buku resmi awal periode 26; stok awal dari opname ulang di POS (`saldo_awal`), hutang/piutang awal dimasukkan akuntan. Gerbang pilot tidak menunggu AKT (V2 5.4); AKT mati tidak mempengaruhi POS/GB (I3c).

## 6. Layar dan API

Hanya nama dan tujuan. Web AKT satu aplikasi terpisah dari POS/GB (V2 bagian 2).

| Layar web | Peran | Tujuan |
| --- | --- | --- |
| Kesehatan penarikan | Akuntan, owner | Lag (detak), kursor, epoch, umur batch, pencocokan, dokumen hilang |
| Antrean perlu diperbaiki | Akuntan | Perbaiki dan proses ulang |
| Pemetaan dan bagan akun | Akuntan | Kelola pemetaan berversi dan bagan akun |
| Jurnal dan buku besar | Akuntan, pembaca | Cari, lihat, jurnal manual, pembalik, daftar transaksi telat |
| Hutang, piutang, bank, biaya, aset tetap | Akuntan | Sub-ledger, impor rekening koran, rekonsiliasi, penyusutan |
| Periode | Penutup | Tutup/buka kembali, daftar syarat tutup |
| Impor jurnal Runchise | Akuntan | Unggah Excel, laporan pemeriksaan, posting |
| Laporan dan ekspor | Pembaca, akuntan | 15 laporan inti (**[menyusul]**), ekspor Excel |
| Dasbor keuangan | Owner | Penjualan, pembelian, biaya, laba per outlet dan periode |
| Pengguna dan audit | Owner | Kelola/nonaktifkan pengguna, log audit |

**Kelompok API** (milik AKT, dipanggil web AKT saja): admin/pemetaan (bagan akun, pemetaan, periode, pengguna); laporan (buku besar, neraca saldo, laba rugi, hutang/piutang, dasbor); ekspor/impor Excel; kesehatan penarikan. **AKT tidak punya API yang dipanggil POS/GB**; satu-satunya lalu lintas ke arah sumber adalah pembacaan replika dan berkas baca-saja dari bucket (V2 bagian 2).

## 7. Yang ditunda (isi dan rumus menyusul)

| Butir | Status | Rujukan |
| --- | --- | --- |
| Bagan akun (kode, nama, struktur); aturan posting rinci per jenis dokumen/kanal/metode bayar | [menyusul] | V2 5.3, risiko 9; B:396-397 |
| Rumus HPP harian dan food cost per menu; penyusutan aset tetap (metode, umur) | [menyusul] | K16; B:407, B:400 |
| 15 laporan inti (dipangkas dari 50) | [menyusul] | B:642 (via T22); V2 Langkah 7 |
| Perlakuan selisih terima kiriman sebelum diverifikasi | [menyusul] | V2 5.6; B:46 |
| Angka batas (transaksi telat dilaporkan, persetujuan, toleransi pencocokan); syarat tutup periode rinci | [menyusul] | K11; V2 bagian 10, 5.8; 5.9 |
| Format Excel impor Runchise dan format rekening koran | [menyusul] | K30; V2 5.8 |
| PPh; alokasi biaya gudang/pusat; antar-unit (margin, piutang/hutang) | Ditunda / tidak dibangun | K18, K20, K17 |

## 8. Sandbox

Sandbox AKT = bagian dari SANDBOX: satu perintah menyalakan semuanya; tanpa perangkat atau data nyata. Angka dan rumus belum final dan **tidak boleh disalin ke produksi**. Peta tahap: KONTRAK bagian 3 dan SANDBOX bagian 5.

### 8a. Fixture AKT
Subset bernama dari fixture kanonik (KONTRAK bagian 2), bukan data tersendiri:
- **Outlet**: 3, satu `badan_usaha`; **transaksi sintetis**: 2 hari fixture per outlet (tanggal bisnis 25 dan 26, dua periode, KONTRAK bagian 2); **14 hari sampel replay** hanya menguji jalur POS dan tidak wajib untuk kriteria sandbox AKT. Jenis dokumen sintetis mencakup semua baris tabel bagian 4 (penjualan tunai/QRIS/EDC/delivery, void, refund, shift selisih kas, `kas_keluar`, `terima_vendor`/`penerimaan`, kiriman lengkap dan tidak lengkap, `waste`, `hitung_sampel`, `produksi_outlet`, `breakdown`, `harga_standar` versi baru, `ringkasan_harian`).
- **Bagan akun contoh**, 20-30 akun fiktif (kas, 3 bank, piutang platform, persediaan baku/setengah jadi, hutang vendor/PB1, pendapatan, diskon, HPP, beban dan akun selisih, aset tetap, ekuitas); **pemetaan contoh**: satu aturan per jenis dokumen, satu aturan berkondisi (delivery → piutang platform), dan sengaja **satu jenis dokumen tanpa aturan**.
- **Periode**: 2 periode 26-25 fiktif. **Bank**: 3 rekening bank fiktif dengan satu berkas mutasi contoh. **Pengguna** per peran (kata sandi fiktif).
- **Hasil emas** (saldo jurnal dan neraca saldo) dihitung dari aturan pemetaan fixture, bukan dari kode AKT.

### 8b. Stub
| Stub | Bentuk | Catatan |
| --- | --- | --- |
| Replika | **Replika PostgreSQL sungguhan** di sandbox (kontainer; log-shipping dari bucket) | Kursor, `pg_snapshot_xmin`, konflik pemutaran ulang (A-S2, A-S3, A-S6, dan terkait) hanya diuji di sini. Replika tiruan (basis data biasa) hanya untuk pengembangan lokal dan **tidak boleh mengklaim kriteria 8** |
| Bucket | S3-kompatibel lokal: arsip WAL, base backup, prefiks `epoch/` dan `tanda-batas/` produk, bucket AKT | Kredensial AKT baca-saja; `tanda-batas/` 403 |
| POS/GB tiruan | Penulis dokumen sintetis ke skema `pos`/`gb`; dapat dimatikan; meniru prosedur pulih klaster-1 (menaikkan epoch, menulis `epoch/`) | Tanpa kode AKT; dipakai sampai SB1/SB3 siap |

### 8c. Skenario uji (A-S1 ... A-S23)
Hasil diharapkan bergantung pada aturan fixture, bukan aturan produksi. Tahap: SB2, kecuali A-S9, A-S17, A-S18, A-S19, A-S20 = **SB5** (SANDBOX bagian 5, KONTRAK bagian 3).

| No | Masukan | Hasil yang diharapkan |
| --- | --- | --- |
| A-S1 | Jalur normal: dokumen fixture dikirim ke replika, AKT menarik semuanya | Salinan = jumlah dokumen sumber; jurnal = hasil emas; neraca saldo seimbang |
| A-S2 | **Replika tertinggal** (diperlambat 10 menit; penulis jalan) | AKT tidak error; lag (detak) tampil; menyusul tanpa hilang/ganda |
| A-S3 | **Kueri dibatalkan konflik pemutaran ulang** di tengah batch | Diulang dari kursor; tanpa ganda/hilang; satu jurnal per dokumen |
| A-S4 | **Dokumen ganda**: tiap dokumen tiba 3 kali, urutan acak (benih tetap) | Satu salinan per UUID; satu jurnal per dokumen |
| A-S5 | Pembalik tiba sebelum asal | Menunggu; setelah asal tiba, jurnal dan pembalik terbentuk; saldo bersih nol |
| A-S6 | Transaksi A terbuka lama, B commit lebih dulu | B tidak dibaca sebelum A commit; tidak ada terlewat |
| A-S7 | **Akun belum dipetakan** | Masuk antrean dengan alasan; dokumen lain terjurnal; setelah aturan ditambah dan diproses ulang, jurnal terbentuk sekali |
| A-S8 | Data tidak lengkap (pembayaran tanpa metode) | Antrean "data tidak lengkap"; tanpa jurnal setengah jadi |
| A-S9 | **Dokumen telat periode tertutup** (SB5): periode 1 ditutup, dokumen bertanggal periode 1 tiba | Terjurnal ke periode 2 dengan penanda; periode 1 tidak berubah; muncul di daftar telat |
| A-S10 | Dokumen telat membuat `ringkasan_harian` versi baru untuk hari yang sudah cocok | Pencocokan diulang dengan versi terbaru; status "dijelaskan oleh dokumen telat" bila periode asal tertutup (kasus tertutup: bersama A-S9, SB5); tidak ada jurnal dari ringkasan |
| A-S11 | **Dokumen hilang**: replika baca-saja, jadi POS/GB tiruan menerbitkan `ringkasan_harian` dengan hitungan lebih besar daripada dokumen yang ditulis | Selisih per hari/jenis tertanda; tidak ada permintaan ke POS/GB; hanya selisih tak terjelaskan masuk daftar akuntan; daftar syarat tutup menandainya (tutup sendiri: SB5) |
| A-S12 | **Epoch berubah** (simulasi PITR klaster-1: digulung ke T-10 menit, epoch naik); varian tanpa dokumen hantu; varian **dua pemulihan berturut-turut**; varian **replika tertinggal di timeline lama** | Jurnal baru dihentikan; replika dibangun ulang; kursor reset dengan dedup; hantu dibalik (varian: tanpa pembalikan dan tanpa jurnal ganda); salinan = sumber; dokumen baru terjurnal. Epoch dibaca dari `epoch/` dan kontrak terbitan, naik dua kali, tak pernah turun; replika lama tak menyembunyikan kenaikan |
| A-S13 | **Replika dibangun ulang saja** (X8b), klaster-1 tidak dipulihkan | Epoch tidak naik; kursor melanjutkan; tanpa pembalik; POS/GB tiruan tidak berubah (tanpa tulis, tanpa sinkron penuh) |
| A-S14 | **AKT dimatikan lalu dinyalakan** (proses AKT dan klaster-2 mati, penulis jalan 10 menit) | POS/GB tiruan identik dengan baseline; setelah menyala AKT menyusul dari kursor tanpa hilang/ganda |
| A-S15 | Klaster-2 dipulihkan dari cadangan lama | Kursor kembali ke posisi cadangan; penarikan ulang menghasilkan salinan dan jurnal turunan yang sama; jurnal manual setelah cadangan: dipulihkan dari cadangan jurnal manual di bucket AKT [usulan]; bila tak ada cadangan, dilaporkan hilang (peringatan) |
| A-S16 | Penutup memposting pembalik + jurnal baru + catatan atas jurnal salah | Jurnal lama utuh, berstatus dibalik; saldo benar; catatan tersimpan; tidak ada keluaran ke POS/GB |
| A-S17 | (SB5) Akuntan (bukan penutup) mencoba menutup periode atau membalik jurnal | Ditolak; tercatat di audit |
| A-S18 | (SB5) Tutup periode lalu buka kembali dengan alasan | Keduanya tercatat (siapa, kapan, alasan); periode dapat diposting lagi; saldo tidak berubah tanpa jurnal baru |
| A-S19 | (SB5) Impor Excel Runchise: benar, tidak seimbang, diimpor dua kali | Benar: terposting bertanda impor; tidak seimbang: ditolak dengan laporan; kedua kali: tidak menggandakan |
| A-S20 | (SB5) Bank: berkas mutasi fiktif (settlement QRIS, setoran tunai, payout delivery; satu mutasi tanpa pasangan) | Tercocok otomatis sesuai aturan fixture; tak berpasangan ke daftar rekonsiliasi |
| A-S21 | Harga standar berversi baru untuk satu bahan (gerbang 2b V2) | HPP setelah tanggal berlaku memakai harga baru, sebelumnya tidak berubah; laporan penilaian ulang menampilkan selisih; tanpa jurnal otomatis |
| A-S22 | I3 uji perilaku, di semua skenario | Nol tulis ke klaster-1, nol koneksi ke VPS-1, nol panggilan HTTP ke POS/GB; peran AKT tanpa hak tulis di klaster-1; POS/GB tanpa hak ke klaster-2 (SQLSTATE 42501) |
| A-S23 | Dibangun ulang dari dokumen sumber (klaster-2 dikosongkan; gerbang 2b dan 13b V2) | Saldo dan jurnal turunan = hasil emas (jurnal manual diuji di A-S15) |

## 9. Kriteria "AKT siap di sandbox"

Daftar centang terukur (semua otomatis kecuali butir 12). Butir 1-12 hanya memuat skenario SB2; skenario SB5 punya checklist terpisah di bawah.

1. [ ] Satu perintah menyalakan sandbox lengkap (replika, klaster-2, AKT, POS/GB tiruan, fixture) dan satu perintah mematikan dan mereset, dalam waktu terukur [ambang di ADR, seperti SANDBOX bagian 7].
2. [ ] A-S1, A-S4, A-S5, A-S6 lulus: salinan dan jurnal = hasil emas, nol ganda, nol hilang, pada dokumen sintetis volume V2 kriteria 6 [usulan 1000] x 3 pengiriman acak.
3. [ ] A-S2, A-S3 lulus pada replika sungguhan (konflik pemutaran ulang benar-benar terjadi).
4. [ ] A-S7 dan A-S8 lulus: tidak ada dokumen gagal yang hilang dari antrean; nol jurnal ganda setelah diproses ulang.
5. [ ] A-S10 dan A-S11 lulus: ringkasan versi baru dan dokumen hilang terdeteksi tanpa campur tangan manual.
6. [ ] A-S12, A-S13, A-S23 lulus (kriteria 13b dan 13c V2, gerbang 2b V2): salinan = sumber setelah epoch berubah (termasuk dua pemulihan berturut-turut dan replika di timeline lama; epoch tak pernah turun); replika dibangun ulang saja tidak menaikkan epoch; pembangunan ulang dari sumber = hasil emas.
7. [ ] A-S14 lulus: POS/GB tiruan identik dengan baseline saat AKT mati (kriteria 9a/9b V2).
8. [ ] A-S16 dan A-S21 lulus: koreksi pembalik + jurnal baru dengan audit hanya-tambah; harga standar berversi tanpa jurnal otomatis.
9. [ ] A-S15 lulus: pemulihan klaster-2 dari cadangan menyusul tanpa hilang/ganda; jurnal manual dipulihkan dari cadangan di luar klaster-2 (bucket AKT) [usulan] atau dilaporkan hilang.
10. [ ] A-S22 lulus: matriks hak (peran AKT dan POS/GB) 100% sesuai; pemindai token V2 kriteria 2 tidak menemukan referensi AKT di `products/pos`, `products/gb`, `packages/`. Kriteria V2 10f lulus di sandbox (10k di staging, bukan sandbox).
11. [ ] Neraca saldo seimbang setelah tiap skenario; selisih hasil emas vs hasil AKT = 0; layar kesehatan menampilkan lag, kursor, epoch, dan pencocokan dengan benar pada A-S2, A-S11, A-S12.
12. [ ] (Manual) akuntan menelusuri satu skenario penuh (dokumen → jurnal → buku besar → laporan sederhana) dan menyatakan alurnya sesuai maksud, tanpa menilai aturan akun.

**Checklist SB5 (terpisah; bukan prasyarat SB0-SB4):** [ ] A-S9 dan X11 (penanda AKT butuh periode tertutup) lulus; [ ] A-S17, A-S18 lulus: tutup, buka kembali, pembalik jurnal diposting hanya oleh penutup; [ ] A-S19, A-S20 lulus: impor Runchise dan bank.

### Urutan pembangunan versi minimal (Langkah 2b V2)
Dimulai setelah Langkah 0 (pembaca, kursor, epoch, replika ada di Langkah 0).
1. Kerangka: pengguna, peran, audit; skema `akt` di klaster-2; koneksi `pembaca_terbitan` ke replika (peran dibuat `infra/`).
2. Penarikan: salinan + dedup + kursor + batch + ulang konflik (A-S1 s.d. A-S6).
3. Bagan akun contoh, pemetaan berversi, mesin jurnal untuk 3 jenis dulu (`pesanan_dikirim`/`pembayaran`, `terima_vendor`, `kas_keluar`) + antrean (A-S7, A-S8).
4. Pencocokan `ringkasan_harian` dan layar kesehatan (A-S10, A-S11); koreksi (A-S16).
5. Epoch, pembalikan hantu, replika dibangun ulang (A-S12, A-S13), pembangunan ulang dari sumber (A-S23), cadangan jurnal manual (A-S15).
6. Jenis dokumen sisanya (stok, kiriman, HPP harian), buku besar, neraca saldo; gerbang 2b V2: dibangun ulang dari sumber, saldo dan jurnal sama, pembalikan hantu lulus.
Setelah SB2: **SB5** (periode, telat, tutup/buka kembali: A-S9, A-S17, A-S18; impor A-S19; bank A-S20); terkait Langkah 4b (hutang vendor outlet, pembanding) dan Langkah 7 (penutupan, laporan, impor Runchise, bank, dasbor owner).

## 10. Pertanyaan terbuka khusus modul

**Untuk Bu Maya (V2 bagian 10 dan risiko 9)**
1. Sumber nilai awal harga standar (Runchise mungkin tidak punya) dan harga standar setengah jadi: default V2 "harga beli terakhir yang disetujui akuntan".
2. Ambang gerbang pilot (default 14 hari) dan batas selisih kas yang dianggap terjelaskan.
3. K17: kiriman gudang→outlet tanpa hutang/piutang antar-unit dan margin; satu jurnal (bersama Richard).
4. Bagan akun, aturan posting rinci, rumus HPP, 15 laporan inti, format Excel Runchise: kapan bahannya tersedia.
5. Angka batas transaksi telat dilaporkan dan batas persetujuan penyesuaian stok/kas keluar (K11, owner).
6. Sampel replay: laporan Runchise mana yang bisa jadi pembanding (bersama Richard).
7. Ketentuan V2 5.8 yang sudah berdefault tetapi menunggu penetapan: syarat "siap tutup periode" (5.9), format impor rekening koran, perlakuan jurnal manual (5.7).

**Celah baru (belum diputuskan; masuk laporan ke V2/KONTRAK)**
1. **Cadangan jurnal manual di luar klaster-2:** V2 5.5 mengecualikan jurnal manual dari pembangunan ulang tetapi tidak menyebut tempat cadangannya (usulan: bucket AKT).
2. **Barang dalam perjalanan antar-lokasi:** `keluar_manual` dan `terima_manual` dicocokkan manusia; perlakuan nilai yang sudah keluar tetapi belum (atau tak pernah) diterima belum diputuskan.
3. **Format berkas `epoch/`:** KONTRAK belum menetapkan isi berkas dan sikap AKT bila epoch terbaca turun atau berkasnya tidak terbaca.
4. **Blueprint basi:** B:510 (SSO) dan B:408, B:410, B:411 (`event_outbox/inbox`, `correction_requests`, `event_sequences`) bertentangan dengan V2/I3; V2 berlaku sampai diselaraskan.
