# Modul Gudang Besar (GB)

Status: **rancangan modul, draf**; isi dan rumus menyusul. Sumber kebenaran: `docs/RANCANGAN-V2.md` ("V2"); nama jenis dokumen dan fixture: `docs/modul/KONTRAK.md` ("KONTRAK"); `K#` = `docs/DECISIONS.md`; `T#` = `docs/CELAH.md`; `B:NNN` = nomor baris `docs/BLUEPRINT.md` di commit eb0c9e4 (715 baris; hanya rujukan; bila berbeda dari V2, V2 berlaku). Target pertama: **sandbox** (bagian 8-9, `docs/SANDBOX.md`). Rincian mesin status dan buku mutasi: `docs/modul/GB-RINCI.md`. Tanpa kode.

## 1. Tujuan dan batas
**Tujuan:** menjadi pusat stok bahan baku dan kemasan (gudang tunggal) yang melayani outlet: terima barang supplier, melayani permintaan outlet, mengirim, menerima retur, membongkar (breakdown), opname bulanan, mencatat waste, dan menerbitkan data induk bahan, vendor, harga standar.

| Termasuk | Tidak termasuk |
| --- | --- |
| Data induk bahan baku/kemasan, satuan, konversi, vendor, harga standar berversi, lokasi gudang, par gudang (V2 bagian 3) | Menu, resep, harga jual, bahan setengah jadi, stok outlet (milik POS) |
| PO, penerimaan, buku mutasi stok gudang, kiriman, `keluar_manual` (sebelum 6a), retur, **breakdown**, opname, waste gudang | Produksi terjadwal (K5, V2 bagian 6); resep batch dikerjakan di outlet (K6) |
| FEFO: lot paling dekat kedaluwarsa keluar lebih dulu | Reservasi stok (K9): keputusan permintaan hanya menetapkan jumlah kirim, tidak melebihi saldo; sisa: outlet mengajukan `permintaan` baru |
| Menerbitkan dokumen ke POS dan menerima dokumen dari POS lewat HTTP intake | Membaca data POS atau menunggu POS (aturan I2); GB tetap jalan saat POS mati |
| Menyediakan **kontrak terbitan** generik (view baca-saja, dokumen + buku mutasi + data induk berversi) | Mengetahui siapa pembaca kontrak terbitan (aturan I3a); tidak ada logika, istilah, atau data milik pembaca di kode GB |
| | PO outlet ke vendor yang kirim langsung ke outlet: GB tidak menerimanya (V2 5.8) |

**Aturan yang berlaku bagi GB (V2 bagian 1, 4):**
- I1: GB satu dari tiga produk; skema database `gb` sendiri di klaster-1, tanpa tabel bersama.
- I2: GB tidak punya hak apa pun ke skema `pos`; satu-satunya jalur ke POS adalah HTTP intake milik penerima (`kotak_keluar` dan `kotak_masuk`).
- Dokumen tidak diubah atau dihapus; koreksi = dokumen pembalik; intake tidak pernah menolak dokumen karena tanggal atau kunci (V2 4.1).
- Uang integer Rupiah; waktu UTC, tampil WIB (V2 4.6).
- Stok gudang tidak boleh minus di jalur mana pun (keputusan, kirim, `keluar_manual`, waste, breakdown): jumlah melebihi saldo ditolak di layar (V2 5.8).

## 2. Pengguna dan peran
Milik GB sendiri (tanpa SSO, K29). Dasar: B:488-506, T18, V2 5.5. Kolom: **SG** staf gudang, **KG** kepala gudang, **AP** admin/purchasing, **OW** owner. "-" = tidak boleh.

| Aksi | SG | KG | AP | OW |
| --- | --- | --- | --- | --- |
| Lihat stok, lot, kartu stok gudang | Ya | Ya | Ya | Ya |
| Terima barang supplier (penerimaan), foto surat jalan | Ya | Ya | - | - |
| Buat PO (draf, diajukan) | - | Ya | Ya | Ya |
| Setujui PO (ambang nominal [menyusul]) | - | - | - | Ya |
| Putuskan permintaan outlet (`keputusan_permintaan`: jumlah kirim, penuh/sebagian/tolak) | - | Ya | - | Ya |
| Siapkan dan kirim barang (termasuk `keluar_manual`); terima retur (hitung fisik); breakdown; hitung fisik opname | Ya | Ya | - | - |
| Verifikasi selisih kiriman (`verifikasi_selisih`), kejar kiriman terlambat diterima | - | Ya | - | Ya |
| Setujui opname bulanan, penyesuaian dan waste di atas batas [batas menyusul] | - | Ya | - | Ya |
| Override tanggal sebelum kunci stok atas dokumen staf (alasan wajib; dokumen berjenis sendiri bertanda `override_kunci`) | - | Ya | - | - |
| Override yang sama atas dokumen buatan kepala gudang sendiri | - | - | - | Ya |
| Catat waste gudang (alasan + foto wajib) | Ya | Ya | - | - |
| Data induk (bahan, satuan, konversi, vendor, par, lokasi), nonaktifkan, tinjau usulan_data | - | - | Ya | Ya |
| Ubah harga standar (versi baru, atas rekomendasi di luar sistem) | - | - | Ya | Ya |
| Tetapkan batas persetujuan gudang | - | - | - | Ya |
| Lihat nilai stok dan harga standar | - | Ya | Ya | Ya |
| Kelola pengguna dan peran, nonaktifkan pengguna, lihat audit | - | - | - | Ya |

Aturan tambahan: pembuat dokumen tidak menyetujui dokumennya sendiri; pembatasan per lokasi gudang bila ada lebih dari satu lokasi; audit hanya-tambah; layar nonaktifkan pengguna dan laporan bulanan "pengguna aktif" disusun GB untuk dirinya sendiri (V2 5.5). Matriks diuji per aksi di 5b (V2 11, kriteria 14).

## 3. Data
Kolom rinci mengikuti ERD (B:322-413, bagian Warehouse) dan V2 bagian 3, tanpa tabel "Bersama", reservasi, dan produksi terjadwal.

| Kelompok | Entitas | Catatan |
| --- | --- | --- |
| Data induk (milik GB) | bahan baku dan kemasan (SKU, jenis, satuan dasar), satuan, konversi satuan, vendor, harga standar (berversi, berlaku sejak), lokasi gudang, par gudang, batas persetujuan gudang | Berversi hanya-tambah; nonaktif = versi baru (V2 bagian 3) |
| Data salinan (diterima dari POS) | outlet (termasuk `badan_usaha`, K2), usulan_data | Hanya dibaca/ditinjau; tujuan kirim dan antrean usulan |
| Pengadaan | PO, butir PO, penerimaan (nomor faktur, tanggal, jatuh tempo/termin), butir penerimaan, foto surat jalan | Penerimaan sebagian diizinkan |
| Stok | buku mutasi stok gudang (append-only), lot (tanggal kedaluwarsa, sisa), saldo (turunan dari buku mutasi) | Saldo selalu bisa dihitung ulang (B:344) |
| Distribusi | permintaan (masuk), keputusan_permintaan, kiriman, butir kiriman (per lot), terima_kiriman (masuk), verifikasi_selisih, retur (masuk), terima_retur, `keluar_manual` (sebelum 6a) | Tanpa reservasi; selisih tercatat per kiriman |
| Pengolahan | breakdown (bahan asal, hasil, hasil aktual, pembagian biaya) | Satu-satunya pengolahan di gudang (K5) |
| Kontrol | opname, butir opname, waste gudang, penyesuaian, saldo_awal, kunci stok, kalender opname (tanggal 25, K19), periode stok | Kunci dan periode stok milik GB, hanya untuk penyesuaian manual dan dokumen web (V2 bagian 3, 5.8) |
| Jalur dokumen | `kotak_keluar`, `kotak_masuk`, `tanda_batas`, `ringkasan_harian`, penghitung nomor tanpa bolong per jenis, kolom `xid8`/`nomor_baris` pada tabel terbitan, epoch pemulihan, detak | Bukan tabel dokumen (V2 4.1, 4.4, 4.5); `tanda_batas` di bucket GB, bukan basis data |
| Pengguna | pengguna, peran, audit | Per produk (K29) |

Isi kontrak terbitan: KONTRAK 1.4 (dokumen kecuali `tanda_batas`, buku mutasi, data induk berversi, epoch pemulihan, detak); tanpa hash PIN dan data pribadi (diuji, V2 11 kriteria 3).

## 4. Dokumen
Nama dan arah jenis dokumen mengikuti KONTRAK bagian 1; di sini hanya kolom khas GB. Kunci idempotensi dasar: **UUID dokumen**; kirim ulang tanpa batas menghasilkan satu baris. Data induk berversi memakai kunci alami (id entitas + nomor versi). Koreksi = dokumen pembalik; pembalik yang tiba lebih dulu disimpan dan berlaku setelah asalnya tiba (V2 4.1).

| Jenis dokumen | Arah | Khas GB |
| --- | --- | --- |
| `bahan`, `vendor` | keluar ke POS | Kunci (id, versi); versi baru bila ubah atau nonaktif; POS menyimpan satu salinan per versi; outlet hanya mengusulkan (K10) |
| `harga_standar` | keluar ke POS | Kunci (id bahan, versi, berlaku sejak); berlaku sejak tanggal efektif; versi lama tidak dihapus |
| `outlet` | masuk dari POS | Kunci (id outlet, versi); disimpan sebagai tujuan kirim |
| `usulan_data` | masuk dari POS | UUID usulan; tiga kali = satu antrean tinjauan; hasilnya lewat `bahan`/`vendor` baru |
| `permintaan` | masuk dari POS | Dokumen baru, tidak diubah; GB tidak membuat `permintaan` (sisa: outlet mengajukan ulang) |
| `keputusan_permintaan` | keluar ke POS | Satu per permintaan per putusan; jumlah kirim (tidak melebihi saldo), alasan tolak |
| `kiriman` | keluar ke POS | Butir per lot (lot, kedaluwarsa, jumlah, harga standar saat kirim); batas waktu terima; stok turun saat dikirim |
| `terima_kiriman` | masuk dari POS | Jumlah diterima per bahan; aditif; paling banyak sisa kiriman, kelebihan tanpa mutasi (antrean KG); tiba telat tetap diterima |
| `verifikasi_selisih` | internal | Kepala gudang; mengacu `kiriman` dan `terima_kiriman`; paling lama 7 hari [usulan]; hasil: diterima (mutasi `dalam_perjalanan` −selisih) atau tulis lepas (`penyesuaian` −selisih di `dalam_perjalanan`); dibawa balik = `retur`; saldo `dalam_perjalanan` kiriman 0 (GB-RINCI 3.7) |
| `keluar_manual` | internal | Sebelum 6a: barang keluar ke outlet tanpa `permintaan`/`kiriman`; mutasi `kirim_keluar`; dibaca terbitan. Pencocokan dengan `terima_manual` di POS = proses manusia (GB tidak membaca data POS) |
| `retur` | masuk dari POS | Alasan, bahan, lot, jumlah; lot dikenal kembali ke lot sama, tak dikenal jadi lot baru (kedaluwarsa diisi SG dari label) |
| `terima_retur` | keluar ke POS | Hitung fisik; mengacu `retur`; stok GB naik saat disimpan (`retur_masuk`) |
| `po` | internal | Status berjalan = dokumen lanjutan/pembalik, bukan ubah |
| `penerimaan` | internal | Mengacu `po`; nomor faktur, tanggal, jatuh tempo/termin, foto surat jalan; stok naik pada harga standar efektif |
| `breakdown` | internal | Bahan asal keluar, hasil masuk (hasil aktual) |
| `waste`, `penyesuaian`, `opname`, `saldo_awal` | internal | Waste: alasan, foto, stok turun saat dicatat, di atas batas "menunggu persetujuan" (alur kerja), ditolak = pembalik otomatis; override: tanda `override_kunci`; opname tanggal 25, penyesuaian = mutasi bertanda opname |
| `ringkasan_harian` | keluar (terbitan) | Per tanggal kalender WIB gudang (tanpa cut-off) setelah hari ditutup + jeda 2 jam [usulan]; dokumen telat = **versi baru**; kunci (tanggal, versi) |
| `tanda_batas` | internal | Tiap beberapa menit: nomor dokumen terakhir per jenis dan ringkasan; ditimpa terbaru, dibandingkan saat pulih (V2 4.5); prefiks `tanda-batas/` bucket GB |

Dokumen web GB yang hilang dalam RPO ditemukan lewat `tanda_batas` dan diketik ulang manual (V2 5.5).
## 5. Alur utama
Stok berubah di satu titik status saja; status lain hanya alur kerja (B:304).

### 5.1 PO ke supplier dan penerimaan (B:284-292)
1. Sistem menyarankan PO untuk bahan di bawah par gudang: ideal − stok − PO belum datang [rumus menyusul].
2. Admin/purchasing membuat PO (vendor, butir, jumlah satuan beli, harga). Status **Draft → Diajukan**.
3. Owner setuju (ambang nominal [menyusul]): **Disetujui**. Kirim ke supplier (PDF/pesan): **Dikirim ke supplier**.
4. Staf gudang membuat `penerimaan`: jumlah nyata, kedaluwarsa, nomor faktur, tanggal, jatuh tempo/termin, foto surat jalan. Stok naik **saat penerimaan disimpan**, pada harga standar efektif; selisih terhadap harga faktur dicatat di penerimaan [rumus menyusul].
5. PO **Diterima sebagian** sampai sisa datang atau ditutup manual; lalu **Selesai**. **Batal** hanya sebelum ada penerimaan.
- Titik gagal: vendor nonaktif (layar menolak PO baru; dokumen sah tetap diterima); kedaluwarsa tidak diisi untuk bahan berkedaluwarsa (layar menolak); surat jalan tanpa foto (ditandai); penerimaan ganda (dua dokumen berbeda, bukan idempotensi; staf diperingatkan oleh PO yang sudah selesai); tanggal sebelum kunci stok (lihat 5.5).

### 5.2 Permintaan → keputusan → kirim → terima (V2 5.6, 5.8, B:261-282)
1. POS mengirim `permintaan` ke intake GB. Status **Diajukan** (antrean kepala gudang).
2. Kepala gudang membuat `keputusan_permintaan`: jumlah kirim per bahan (penuh, sebagian, tolak + alasan), **tidak melebihi saldo** (dicek saat keputusan); dikirim ke POS. **Tanpa reservasi** (K9); GB tidak membuat `permintaan`: outlet mengajukan ulang sisanya, kepala gudang hanya mengoreksi keputusan.
3. Staf gudang menyiapkan: lot dipilih FEFO (5.9). Status **Disiapkan → Dikirim**; jumlah kirim **dicek lagi terhadap saldo saat kirim** (lot habis di antara keputusan dan kirim: kirim sebisanya, kepala gudang mengoreksi keputusan, outlet mengajukan `permintaan` baru); stok gudang turun **saat dikirim**, pada harga standar saat kirim; `kiriman` memuat batas waktu terima **24 jam setelah kirim [usulan]**; satu permintaan boleh beberapa kiriman.
4. POS mengirim `terima_kiriman` (aditif, boleh beberapa kali): `dalam_perjalanan` dikurangi sebesar diterima, paling banyak sisa kiriman; kelebihan dicatat tanpa mutasi dan masuk antrean kepala gudang. Status **Diterima** bila sama; **Tidak lengkap** bila kurang.
5. Selisih (kirim − terima) **tetap di `dalam_perjalanan` sampai diverifikasi**: kepala gudang membuat `verifikasi_selisih` paling lama 7 hari setelah selisih tercatat [usulan]: **diterima** = mutasi `dalam_perjalanan` −selisih; **tulis lepas** = `penyesuaian` −selisih di `dalam_perjalanan`; barang dibawa balik = `retur` dari POS. Sesudahnya saldo `dalam_perjalanan` kiriman = 0; kiriman tidak lengkap yang belum diverifikasi tampil di antrean kepala gudang (B:46).
6. Lewat batas waktu terima tanpa `terima_kiriman`: status **Terlambat diterima**, masuk antrean kepala gudang; `terima_kiriman` yang tiba kemudian tetap diterima (aditif).
- Titik gagal: POS mati (pengantar GB mencoba ulang tanpa batas, GB tidak menunggu); `terima_kiriman` hilang (terdeteksi lewat batas waktu terima); dua outlet meminta bahan sama (keputusan kedua dibatasi sisa saldo; sisanya diajukan ulang outlet).
- Sebelum 6a (tahap 5b): barang keluar ke outlet tanpa `permintaan`/`kiriman` dicatat sebagai `keluar_manual`: FEFO, tidak melebihi saldo; stok turun saat disimpan (`kirim_keluar`); pencocokan dengan `terima_manual` di POS = proses manusia.

### 5.3 Retur
1. POS mengirim `retur` (alasan: berlebih, mendekati kedaluwarsa, salah kirim). Status **Diajukan → Dikirim** (di sisi POS).
2. Staf gudang membuat `terima_retur`: hitung fisik; stok gudang naik **saat disimpan**; lot dikenal = lot sama, tak dikenal = lot baru dengan kedaluwarsa diisi staf dari label; dikirim ke POS sebagai konfirmasi; **Diterima** atau **Tidak lengkap**.
- Titik gagal: jumlah fisik berbeda dari yang dikirim (selisih tercatat, tanpa menolak); lot tidak dikenal (lot baru, kedaluwarsa dari label).

### 5.4 Breakdown (K5)
1. Staf memilih bahan asal dan jumlah (mis. ayam utuh), hasil yang dibuat, dan hasil aktual.
2. Disimpan: bahan asal keluar (FEFO), hasil masuk sebagai lot baru (kedaluwarsa [menyusul]). Status **Diproses → Selesai**; stok berubah saat **Selesai**.
3. Susut = bahan asal − jumlah hasil (dalam satuan dasar), dicatat di breakdown; pembagian biaya menurut porsi yang diatur [rumus menyusul].
- Titik gagal: hasil aktual melebihi bahan asal, atau bahan asal melebihi saldo (ditolak layar); porsi belum diatur (ditandai, memakai pembagian rata [usulan]); bahan hasil nonaktif.

### 5.5 Opname bulanan dan kunci stok (K19, B:255, B:481)
1. Tanggal 25 (tanggal kalender WIB, K19): kepala gudang membuka opname; staf menghitung fisik per bahan dan lot dalam satuan kemasan. Status **Dihitung**.
2. Selisih (fisik − sistem) ditampilkan; di atas batas persetujuan gudang butuh kepala gudang/owner. Status **Disetujui**; penyesuaian = mutasi bertanda opname.
3. Setelah disetujui, **kunci stok** (milik GB) aktif. Dokumen dari POS (`terima_kiriman`, `retur`, `permintaan`) tetap diterima; yang bertanggal sebelum kunci **ditandai telat** dan efeknya masuk periode stok berikut (V2 4.1, bagian 3). Dokumen web GB (penerimaan, waste, breakdown) bertanggal sebelum kunci **ditolak di layar**, kecuali override kepala gudang dengan alasan (atas dokumen buatannya sendiri: owner); dokumennya tetap berjenis sendiri dengan tanda `override_kunci`, bukan `penyesuaian` (V2 5.8).
- Titik gagal: kiriman dalam perjalanan saat hitung (dicatat terpisah, bukan selisih); lot salah hitung (opname ulang butir itu lewat dokumen baru); owner/kepala gudang tidak menyetujui (kunci tidak aktif; peringatan umur).

### 5.6 Waste gudang
1. Staf mencatat waste: bahan, lot, jumlah, alasan, foto wajib (T5, B:253).
2. Stok turun **saat dicatat**; di atas batas [batas menyusul] statusnya "menunggu persetujuan" (alur kerja saja, tanpa mutasi); ditolak = pembalik otomatis; kedaluwarsa otomatis tidak menjadi waste, harus dicatat (peringatan kedaluwarsa tersedia).
- Titik gagal: foto tidak ada, atau jumlah melebihi saldo lot (ditolak layar); waste menggembung (laporan per pengguna).

### 5.7 Penerbitan master
1. Admin/purchasing membuat atau mengubah **bahan** (SKU, satuan dasar, konversi), **vendor**, atau **harga standar** (berlaku sejak); simpan = **versi baru**.
2. GB menulis dokumen `bahan`/`vendor`/`harga_standar` dan `kotak_keluar` dalam satu transaksi; pengantar memanggil intake POS, idempoten, diulang tanpa batas.
3. Nonaktif = versi baru; layar GB menolak dokumen baru dengan bahan/vendor nonaktif; dokumen sah dari POS tidak pernah ditolak, hanya ditandai (V2 bagian 3).
4. Harga standar diubah **atas rekomendasi di luar sistem** (proses manusia); GB tidak tahu asal rekomendasi. Harga berlaku sejak tanggal efektif; kiriman memakai harga saat kirim; nilai stok lama tidak berubah (V2 5.8).
- Titik gagal: POS mati (diulang); konversi satuan salah (ditangkap di fixture dan impor, V2 11 Langkah 1 kriteria 2); versi harga bertumpuk di tanggal efektif sama [aturan menyusul].

### 5.8 Usulan data dari outlet (K10)
1. POS mengirim `usulan_data` (vendor atau bahan baru, alasan). Masuk antrean admin pusat; status **Baru**.
2. Admin/purchasing: **Disetujui** (membuat bahan/vendor lewat 5.7) atau **Ditolak** (alasan). Pemberitahuan keputusan [menyusul].
- Titik gagal: usulan ganda dari beberapa outlet (admin menggabungkan manual); sampai disetujui, menu yang memakai bahan itu dijual "tanpa resep" di POS (V2 bagian 3).

### 5.9 FEFO di gudang
- Aturan: lot dengan **kedaluwarsa paling dekat keluar lebih dulu** (kiriman, breakdown, waste); lot tanpa kedaluwarsa setelahnya, urut tanggal masuk [usulan]. Satu butir kiriman boleh memakai beberapa lot.
- Lot kedaluwarsa lewat tidak keluar otomatis; peringatan dan wajib dicatat sebagai waste. Mengganti urutan FEFO: kepala gudang dengan alasan [menyusul, bagian 7 no. 6].

### 5.10 Rekonsiliasi pengiriman (V2 4.2)
1. Penghitung tanpa bolong per jenis; intake menjawab `nomor_berurutan` per pengirim per jenis (intake POS sama untuk dokumen GB).
2. Setelah POS memulihkan skemanya, pengantar GB mengirim ulang semua nomor di atasnya: `keputusan_permintaan`, `kiriman`, `terima_retur`, `bahan`, `vendor`, `harga_standar` yang lebih baru; kunci idempotensi tetap, saldo GB tidak berubah.
3. Bila GB yang dipulihkan, pengantar POS mengirim ulang dari nomor terakhir yang disebut intake GB.
- Titik gagal: POS mati (diulang tanpa batas); dokumen hilang di tengah deret tidak terdeteksi (bagian 10).

## 6. Layar dan API
**Layar web GB per peran** (satu web, menu menurut peran; bahasa sederhana):

| Peran | Layar |
| --- | --- |
| Staf gudang | Antrean siapkan kirim; keluar manual (sebelum 6a); terima barang (penerimaan); terima retur; breakdown; hitung opname; catat waste; stok dan lot |
| Kepala gudang | Antrean keputusan permintaan; kiriman terlambat dan selisih belum diverifikasi (`verifikasi_selisih`); persetujuan opname dan waste; override tanggal sebelum kunci; PO; stok, par, peringatan kedaluwarsa |
| Admin/purchasing | PO dan saran PO; bahan, satuan, konversi, vendor, harga standar; antrean usulan_data; par dan lokasi |
| Owner | Setujui PO; batas persetujuan; pengguna, peran, nonaktifkan; audit; ringkasan stok dan nilai |
| Semua | Kartu stok; status antrean `kotak_keluar` (umur tertua, peringatan > 15 menit, V2 5.1); aksi di luar peran ditolak |

**Kelompok API** (hanya nama dan tujuan):

| Kelompok | Tujuan |
| --- | --- |
| Intake dari POS | Menerima `outlet`, `usulan_data`, `permintaan`, `terima_kiriman`, `retur`; idempoten; tidak pernah menolak karena tanggal atau kunci; menyebut nomor terakhir diterima per jenis (5.10) |
| Penerbitan ke POS | Pengantar `kotak_keluar` memanggil intake POS untuk `bahan`, `vendor`, `harga_standar`, `keputusan_permintaan`, `kiriman`, `terima_retur`; mencoba ulang; merekonsiliasi dan mengirim ulang yang lebih baru (5.10) |
| Kontrak terbitan | View baca-saja generik: dokumen, buku mutasi append-only, data induk berversi, `ringkasan_harian`, epoch pemulihan, detak; peran `pembaca_terbitan`; dengan `xid8` + `nomor_baris` (V2 4.3-4.4) |
| Admin | Pengguna dan peran, nonaktifkan, batas persetujuan, daftar kiriman terlambat, status pengantar, versi paket, kesehatan proses |

## 7. Yang ditunda (isi dan rumus menyusul)
Sudah diputuskan V2 5.8 dan tidak ditunda: batas terima 24 jam [usulan], alur `verifikasi_selisih` (paling lama 7 hari [usulan]), harga saat kirim, hari bisnis gudang, nomor dokumen per jenis, stok gudang tidak minus, jeda `ringkasan_harian` 2 jam [usulan].

| No | Butir | Rujukan |
| --- | --- | --- |
| 1 | [menyusul] Rumus saran PO (par, stok ideal, PO belum datang); pembagian biaya breakdown menurut porsi, susut wajar, kedaluwarsa hasil | B:286, B:300; V2 bagian 3; K5 |
| 2 | [menyusul] Hitungan terlambat dan umur verifikasi selisih (jam kalender atau jam kerja) | B:46, B:278; V2 5.8 |
| 3 | [menyusul] Angka batas persetujuan gudang (penyesuaian opname, waste), ambang PO | K11; V2 bagian 10 |
| 4 | [menyusul] Perlakuan selisih harga faktur terhadap harga standar penerimaan; harga standar pada breakdown | K17; V2 5.3 (sisi GB) |
| 5 | [menyusul] Aturan versi harga standar bertumpuk pada tanggal efektif sama | V2 bagian 3 |
| 6 | [menyusul] Pengecualian FEFO dan urutan lot tanpa kedaluwarsa | V2 5; T13 |
| 7 | [menyusul] Format surat jalan, PO PDF/pesan, templat impor bahan | V2 11 Langkah 1 |
| 8 | [menyusul] Alokasi lot di outlet (6b) | V2 5.2, 8 (6b) |

## 8. Sandbox
Satu perintah menyalakan GB + basis data uji + POS tiruan + fixture; perintahnya di `docs/SANDBOX.md` (V2 bagian 8). Tanpa perangkat atau data nyata; benih tetap; waktu bisa dimajukan; tiap skenario menghasilkan hasil emas yang dibandingkan. GB dibangun di tahap **SB3** dengan POS tiruan, ditukar ke POS asli setelah SB1 (KONTRAK 3, SANDBOX 5).

### (a) Fixture GB: subset bernama dari fixture kanonik
Sumbernya KONTRAK bagian 2 (satu benih), tanpa data tersendiri; angka batas, harga, nilai uji bertanda `[contoh]`.

| Data | Subset GB (dari KONTRAK 2) | Catatan khas skenario |
| --- | --- | --- |
| Outlet | Ketiganya (dokumen `outlet`), satu `badan_usaha` | Pilot `OUT-P` |
| Bahan dan kemasan | 40 bahan baku/kemasan (8 kemasan) dan 3 hasil breakdown | Diberi nama: ayam utuh (breakdown → 3 hasil), satu nonaktif yang dipakai resep |
| Vendor | 7 (4 kirim ke gudang, 3 kirim langsung ke outlet); satu tanpa NPWP | Hanya yang kirim ke gudang dipakai PO |
| Harga standar | 2 versi per bahan, berlaku sejak berbeda | Diberi nama: bahan yang kiriman dan versi 2-nya diuji (G-S15) |
| Satuan, konversi, lokasi, par, lot awal | Satuan dasar dan kemasan dengan konversi tiap bahan; lokasi GB-01 (zona kering, dingin, beku); par per bahan `[contoh]`; 20 lot awal (termasuk mendekati dan sudah kedaluwarsa) | - |
| Pengguna | Satu per peran (V2 5.5) | Ditambah satu pengguna nonaktif |
| Transaksi sintetis | 2 hari fixture (tanggal 25 dan 26 bulan fiktif): permintaan dan kiriman (termasuk tidak lengkap) dan penerimaan vendor dari KONTRAK 2 | Hasil emas dicatat sekali tanpa duplikat |
| Batas persetujuan, batas waktu terima | Satu set nilai uji `[contoh]` | Waktu dimajukan lewat simulasi, bukan menunggu |

### (b) Stub: POS tiruan

POS tiruan hanya berbicara lewat HTTP intake; tanpa akses database ke GB.
- **Mengirim:** `outlet`, `usulan_data`, `permintaan`, `terima_kiriman`, `retur`, dengan UUID dan urutan terkendali.
- **Menerima:** `bahan`, `vendor`, `harga_standar`, `keputusan_permintaan`, `kiriman`, `terima_retur`; menyimpan satu salinan per versi; melaporkan jumlah masuk dan nomor terakhir diterima per jenis.
- **Mode (dikendalikan skenario):** normal; mati (tidak merespons); lambat; kirim dokumen N kali; urutan diacak (benih tetap); dokumen telat (bertanggal lampau/sebelum kunci); `terima_kiriman` kurang dari `kiriman`; pembalik tiba lebih dulu; pulih mundur (nomor terakhir turun).

### (c) Skenario uji (G-S#) dan tahap
**5b** = hanya bahan, vendor, PO, penerimaan, stok, breakdown, waste, `keluar_manual`, hak. **6a** = memakai permintaan, keputusan, kiriman, terima, retur, opname, usulan data (POS tiruan wajib). Keduanya SB3.

| No | Tahap | Masukan | Hasil yang diharapkan |
| --- | --- | --- | --- |
| G-S1 | 5b | PO 3 butir disetujui owner, `penerimaan` penuh dengan kedaluwarsa, faktur, jatuh tempo | Stok naik sebesar penerimaan, 1 lot per butir pada harga standar efektif; PO Selesai |
| G-S2 | 5b | `penerimaan` sebagian 60%, sisa belum datang, lalu ditutup manual | PO Diterima sebagian lalu Selesai (tutup manual); stok = jumlah diterima |
| G-S3 | 6a | `permintaan` yang sama dikirim 3 kali dengan urutan diacak | 1 permintaan di antrean, 1 baris `kotak_masuk`; tidak ada duplikat stok atau antrean |
| G-S4 | 6a | Permintaan 3 butir → keputusan penuh → kirim → `terima_kiriman` lengkap | Kiriman Diterima; stok gudang turun sebesar kiriman; selisih nol |
| G-S5 | 6a | Saldo hanya cukup 50% dari jumlah diminta; keputusan meminta 100% | Keputusan dan kirim dibatasi saldo (tidak melebihi); saldo tidak berkurang saat keputusan (tanpa reservasi); GB tidak membuat `permintaan`, outlet mengajukan ulang sisa; lot habis di antara keputusan dan kirim: kirim sebisanya dan keputusan dikoreksi |
| G-S6 | 6a | Kiriman tidak lengkap: `terima_kiriman` 80% dari kirim | Status Tidak lengkap; selisih 20% tetap di `dalam_perjalanan`; antrean kepala gudang; `verifikasi_selisih`: diterima = mutasi `dalam_perjalanan` −20%, tulis lepas = `penyesuaian` −20% di `dalam_perjalanan`; saldo `dalam_perjalanan` 0 |
| G-S7 | 6a | Tidak ada `terima_kiriman` sampai batas waktu terima lewat (waktu dimajukan), lalu datang telat | Terlambat diterima di antrean kepala gudang; `terima_kiriman` telat tetap diterima (aditif; kelebihan tanpa mutasi), tanda telat tersimpan |
| G-S8 | 6a | POS tiruan mati; GB menerbitkan `kiriman` dan `bahan`; POS dinyalakan kemudian | GB tetap berfungsi penuh; `kotak_keluar` menumpuk lalu terkirim sekali per dokumen; saldo tidak berubah akibat percobaan ulang |
| G-S9 | 6a | Kiriman 40 unit dari 3 lot (kedaluwarsa dekat 15, tengah 20, jauh 30) | Lot dekat habis 15, tengah 20, jauh 5; butir kiriman memuat tiga lot berurutan |
| G-S10 | 6a | `retur` 5 unit dikirim 3 kali, `terima_retur` fisik 4 | 1 retur; stok GB naik 4 pada lot asal; selisih 1 tercatat; Tidak lengkap; `terima_retur` terbit ke POS tiruan |
| G-S11 | 5b | Breakdown 10 kg ayam utuh → 3 hasil, hasil aktual total 9,2 kg | Ayam utuh −10 kg (FEFO); hasil +9,2 kg sebagai lot baru; susut 0,8 kg; saldo sesuai fixture |
| G-S12 | 6a | Opname tanggal 25: fisik berbeda pada 2 bahan; selisih di bawah batas | Selisih tampil; penyesuaian bertanda opname setelah disetujui kepala gudang; kunci stok aktif |
| G-S13 | 6a | Setelah kunci: `terima_kiriman` bertanggal sebelum kunci dari POS tiruan; lalu `penerimaan` web bertanggal sebelum kunci | Dokumen POS diterima dan ditandai telat (efek ke periode stok berikut); dokumen web ditolak di layar, lolos hanya dengan override kepala gudang + alasan (dokumen berjenis sendiri bertanda `override_kunci`, bukan `penyesuaian`) |
| G-S14 | 5b | Waste tanpa foto; lalu waste dengan foto di atas batas; lalu waste melebihi saldo lot | Tanpa foto dan melebihi saldo ditolak layar; dengan foto di atas batas: stok turun saat dicatat, menunggu persetujuan (alur kerja saja); ditolak = pembalik otomatis; saldo tidak pernah minus |
| G-S15 | 6a | Admin mengubah harga standar bahan (versi 2, berlaku esok); kiriman hari ini | Kiriman memakai harga saat kirim (versi 1); `harga_standar` v2 diterbitkan; nilai stok lama tidak berubah |
| G-S16 | 6a | Admin menonaktifkan bahan; POS tiruan mengirim `permintaan` memuat bahan itu | Layar GB menolak PO baru dengan bahan itu; `permintaan` dari POS diterima dan ditandai, tidak ditolak |
| G-S17 | 6a | `usulan_data` vendor baru dikirim 3 kali; admin setuju | 1 usulan; setelah setuju versi `vendor` baru diterbitkan; tolak menghasilkan alasan, tanpa versi baru |
| G-S18 | 6a | Pembalik `terima_kiriman` tiba sebelum asal | Pembalik disimpan; berlaku setelah asal tiba; saldo akhir sama dengan urutan normal |
| G-S19 | 5b + 6a | Aksi di luar peran: staf gudang ubah harga; kepala gudang setujui PO (5b); staf gudang atau admin memutuskan permintaan (6a) | Semua ditolak; audit mencatat; tidak ada perubahan data |
| G-S20 | 5b | UPDATE/DELETE/TRUNCATE pada tabel dokumen dan buku mutasi lewat peran aplikasi | Ditolak (SQLSTATE 42501) |
| G-S21 | 5b | Peran GB mencoba SELECT ke skema `pos`; `pembaca_terbitan` mencoba SELECT tabel dasar dan kolom hash PIN | Semua 42501; kontrak terbitan tanpa kolom PIN/data pribadi |
| G-S22 | 6a | Dokumen intake sintetis campuran jenis, masing-masing berulang, urutan acak, pengantar dimatikan di tengah (jumlah menurut V2 11 kriteria 6); dokumen telat memicu `ringkasan_harian` | `kotak_masuk` = jumlah dokumen unik; saldo dan hash kolom bisnis sama dengan hasil emas; `ringkasan_harian` versi baru terbit, versi lama tidak dihapus |
| G-S23 | 5b | Pulihkan: `tanda_batas` dibandingkan dengan klaster hasil pulih (dokumen web terakhir dibuang) | Dokumen web yang hilang terdeteksi tanpa bantuan produk lain |
| G-S24 | 5b | `keluar_manual` 10 unit dari 2 lot; lalu `keluar_manual` melebihi saldo | Lot dekat kedaluwarsa habis lebih dulu (FEFO), mutasi `kirim_keluar`; yang melebihi saldo ditolak layar |
| G-S25 | 6a | POS tiruan pulih mundur: dokumen terbaru GB hilang di POS tiruan (`keputusan_permintaan`, `kiriman`, `terima_retur`, `bahan`, `vendor`, `harga_standar`); intake-nya menyebut nomor terakhir per jenis lebih kecil | Pengantar GB mengirim ulang hanya yang lebih baru; satu salinan per dokumen/versi; saldo GB tidak berubah |

## 9. Kriteria "GB siap di sandbox" dan urutan bangun
**Daftar centang (terukur; angka dan ambang waktu mengikuti `docs/SANDBOX.md` dan ADR, tidak ditetapkan di sini):**
- [ ] Satu perintah menyalakan GB + POS tiruan + fixture kanonik dan satu perintah mereset, dalam waktu terukur menurut ADR (SANDBOX 7 no. 1).
- [ ] Katalog: skema aplikasi GB persis `gb`, tanpa tabel bersama (V2 11, kriteria 1); pemindai I3a atas kode GB lulus dan uji mutasi (token ditanam) gagal sebagaimana mestinya (kriteria 2).
- [ ] Matriks hak database: peran GB ↛ `pos`; UPDATE/DELETE/TRUNCATE ditolak pada tabel dokumen; `pembaca_terbitan` hanya SELECT (kriteria 3, 7; G-S20, G-S21).
- [ ] Intake: dokumen sintetis berulang, urutan acak, pengantar dimatikan di tengah: nol hilang, nol ganda (kriteria 6; G-S22).
- [ ] Seluruh uji GB lulus tanpa proses pembaca kontrak terbitan berjalan (kriteria 9a/9b); GB tidak menunggu apa pun selain basis data sendiri dan intake.
- [ ] G-S1 sampai G-S25 dan X5 (SANDBOX 4) lulus, hasil sama dengan hasil emas pada jalan ulang.
- [ ] Matriks peran (bagian 2) teruji per aksi; aksi di luar peran ditolak (G-S19).
- [ ] Gerbang 5b: penerimaan, breakdown, waste, `keluar_manual` sesuai fixture (G-S1, S2, S11, S14, S23, S24). Gerbang 6a: FEFO 3 lot (G-S9), keputusan/kirim tidak melebihi saldo (G-S5), selisih dan verifikasi (G-S6), opname dan kunci (G-S12, S13), rekonsiliasi (G-S25) sesuai fixture.
- [ ] POS tiruan mati lalu hidup: terkirim tepat sekali per dokumen (G-S8); umur antrean tertua tampil.
- Catatan (bukan gerbang): rumus dan angka bagian 7 [menyusul] tidak terukur sampai daftarnya ada; sampai itu, angka batas dan nilai uji hanya bertanda `[contoh]` di fixture dan tidak tertanam di kode.

**Urutan pembangunan (V2 bagian 8; SANDBOX 5, SB3 memuat 5b lalu 6a; keduanya milik Dev-B):**
1. Fondasi Langkah 0 dipakai: dokumen append-only, `kotak_keluar`/`kotak_masuk`, intake, pengguna/peran/audit, kontrak terbitan.
2. 1b: data induk GB (bahan lebih dulu) + `bahan`, `vendor`, `harga_standar`; impor dari templat.
3. **5b**: bahan, vendor, PO, penerimaan, stok (lot, FEFO), breakdown, waste, `keluar_manual`; G-S1, S2, S11, S14, S19 (bagian 5b), S20, S21, S23, S24.
4. **6a**: permintaan, keputusan, kiriman, terima, retur, opname, `usulan_data`; G-S3 sampai S10, S12, S13, S15 sampai S19 (bagian 6a), S22, S25; X5.
5. SB3 berjalan dengan POS tiruan; ditukar ke POS asli setelah SB1 (SANDBOX 5).

## 10. Pertanyaan terbuka khusus modul
Hanya yang belum diputuskan (tidak diperbaiki di V2/KONTRAK dari sini):

| No | Temuan / pertanyaan | Dampak pada GB | Usulan sementara |
| --- | --- | --- | --- |
| 1 | K9 (tanpa reservasi), batas terima 24 jam, dan `verifikasi_selisih` 7 hari menunggu konfirmasi kepala gudang (V2 bagian 10) | Aturan keputusan permintaan, nilai batas | Seperti V2 5.8; tinjau setelah pilot |
| 2 | V2 5.8 tidak menyebut akibat bila `verifikasi_selisih` belum dibuat setelah 7 hari | Antrean kepala gudang, saldo selisih | Hanya peringatan umur, tanpa mutasi otomatis [usulan] |
| 3 | Rekonsiliasi memakai nomor terakhir (V2 4.2) tidak mendeteksi dokumen hilang di tengah deret | Aman bila pemulihan memotong ekor | Dicocokkan manual dengan `tanda_batas` |

Pertanyaan lain untuk manusia:
- Bila `usulan_data` ditolak dan outlet tetap butuh bahan, siapa memutuskan (proses manusia atau dokumen)? Retensi foto surat jalan dan waste di bucket GB [menyusul]?
