# CELAH: perbandingan DESAIN-DARI-DASAR dengan BLUEPRINT

Status: **draft menunggu persetujuan manusia** (hasil perencanaan, tanpa kode). Sudah direvisi sekali setelah tinjauan kritik terpisah (rujukan baris, label "tidak disebut", usulan yang membatalkan keputusan lama).

Bahan: `docs/DASAR.md` (Tahap 1), `docs/DESAIN-DARI-DASAR.md` (Tahap 2, ditulis agen terpisah yang hanya membaca DASAR.md), `docs/BLUEPRINT.md` (715 baris). Rujukan `B:NNN` = nomor baris di BLUEPRINT.md.

Metode: Tahap 2 dikerjakan tanpa membuka rancangan teknis blueprint, jadi kesamaan dan perbedaannya informatif. Rancangan independen itu bertemu blueprint di banyak titik: tablet menulis lokal dan mengirim lewat antrean idempoten, dokumen tidak diubah, satu buku mutasi stok, jurnal diturunkan otomatis dari dokumen, kanal luar lewat adaptor tipis. Perbedaan besarnya ada di empat tempat: batas produk dan modul (beserta bus peristiwa), akuntansi antar-unit, aturan stok di titik jual, dan beban penutupan shift.

Dua catatan kejujuran:

- DASAR.md melewatkan kendala klien "tiga produk berdiri sendiri dan terintegrasi" (B:599). Sudah ditambahkan sebagai addendum di akhir DASAR.md. Perancang Tahap 2 tidak melihatnya, jadi perbedaan soal struktur produk bukan kelalaian rancangan itu.
- Blueprint punya aturan prioritasnya sendiri: keputusan review menggantikan rancangan sebelumnya bila bertentangan (B:34). Aturan itu dipakai di bawah untuk menentukan sisi yang menang.

Beberapa usulan di sini **membatalkan keputusan yang sudah ada di blueprint** (B:41, B:47, B:51/63/79, B:60, B:77, B:582/653, dan antar-unit B:599). Semuanya terkumpul di tabel D3 dan dimasukkan ke daftar keputusan manusia di D2.

---

## A. Peta kontradiksi yang diminta

| Topik | Apa yang bertentangan | Bukti | Putusan usulan | Temuan |
| --- | --- | --- | --- | --- |
| Delivery manual atau API | API "sejak awal" dan "wajib" vs input manual dulu, API "tahap berikutnya" vs "API di Fase 7"; roadmap tidak punya baris untuk integrasi API | B:29, B:45, B:581, B:582, B:590, B:602, B:647, B:654 | Manual di pilot; integrasi API minimal jadi jalur terpisah bergerbang (sebelum outlet ke-2); pengajuan partner mulai Fase 1 | T8 |
| Pembatalan item setelah dikirim ke dapur | "Dibatalkan sebelum dimasak mengembalikan stok" vs "selalu waste, tidak dikembalikan otomatis" vs "supervisor bisa mengoreksi"; varian lain: "kecuali kemasan utuh", "opsi catat waste" | B:198, B:71, B:216, B:217, B:218, B:308, B:678 | Satu aturan sesuai B:71 (menang atas B:198 menurut B:34) | T5 |
| FEFO | FEFO urutan batch saat potong stok penjualan dan "FEFO per batch" (keputusan klien) vs tabel adaptasi "Ambil sebagai laporan, tanpa FEFO" | B:203, B:600, B:583, B:631 | FEFO (paling dekat kedaluwarsa dulu) di gudang dan saat kirim/terima; di outlet potong per bahan, lot dialokasikan server dengan urutan yang sama | T13 |
| KDS atau cetak tiket | Layar dapur di Fase 2 dan struktur aplikasi, tetapi alur memakai cetak tiket dari tablet; KDS "Nanti"; butir terbuka dua kali | B:109, B:124, B:203, B:558, B:582, B:644, B:698, B:715 | Cetak tiket; KDS ditunda | T7 |
| Service charge | Langkah 6, urutan hitung, dan kolom `orders.service` memuat service charge; klien: "tanpa service charge" | B:205, B:209, B:357, B:601 | Hapus dari alur; bila perlu cukup aturan bernilai 0 | T14 |
| Kas atau akrual | B:695 mencatat jawaban "Kas" sementara hutang, piutang, penyesuaian, neraca butuh akrual; rancangan sudah akrual (B:400, B:604) dan HPP sudah dijurnal saat kirim ke dapur (B:72), tetapi B:697 masih bertanya | B:604, B:695, B:697, B:72, B:400 | Akrual; laporan kas diturunkan; HPP dari pemakaian stok | T11 |
| Nomor fase | Tabel adaptasi memuat nomor fase yang tidak cocok dengan roadmap: produksi Fase 5 (roadmap: 4), kedaluwarsa Fase 6, kiosk/menu terjadwal/loyalti/royalti/API/QR Fase 7 (roadmap: 7 = migrasi, 8 = lanjutan), breakdown "maju ke Fase 4" padahal sudah di Fase 4. Dugaan [tersirat]: tabel ditulis sebelum roadmap diubah; blueprint tidak memuat versi lama | B:579-588 vs B:624, B:625, B:629, B:631, B:637, B:638, B:647, B:648, B:677 | Satu tabel fase; tabel adaptasi dipetakan ke nomornya | T12 |
| Database per produk atau skema per modul | "Tiap produk punya database sendiri" vs "skema terpisah per modul" vs "satu aplikasi modular" vs "API sinkron POS dideploy terpisah"; tabel "Bersama" (users, locations, audit_logs, outbox/inbox) melintasi skema padahal "tanpa query lintas skema" | B:9, B:41, B:77, B:124, B:322, B:342, B:408, B:538, B:599 | Satu database, satu skema per modul sebagai batas kode, satu deploy | T6 |
| Selisih kas | "Selisih kas hanya dicatat" (klien) vs "wajib alasan dan ACC supervisor PIN, diposting setelah ACC" vs "siapa yang menanggung" masih terbuka | B:601, B:244, B:462, B:690 | "Hanya dicatat" berarti tidak ada yang dibebani, bukan tanpa ACC; ACC tetap | T23, T4 |

---

## B. Temuan, urut dari yang paling berbahaya

Jenis: **[B]** bertentangan, **[L]** berlebihan (tidak dibutuhkan DASAR), **[K]** kurang, **[G]** titik gagal saat dipakai di outlet. Rujukan D = bagian DASAR.md. Urutan: T1 pertama karena satu-satunya kehilangan data dan kas yang permanen; T2-T3 bisa dipulihkan manual. **T6 adalah akar dari T10, T16, T17, dan sebagian T12; keputusan D2 no. 2 harus diputuskan pertama.**

### T1. Transaksi yang belum terkirim hanya ada di satu tablet [K][G]

- Bukti: transaksi ditulis ke SQLite lokal dulu dan dikirim di latar belakang (B:514, B:520); mitigasi yang tertulis hanya UPS, baterai penuh, modem cadangan (B:528). Tablet berjalan sendiri-sendiri saat offline (B:527). Rancangan independen menemukan risiko yang sama (DESAIN-DARI-DASAR bagian c).
- Bahaya: tablet rusak, hilang, atau direset sebelum antrean kosong = transaksi dan kas hilang tanpa jejak. Itu kegagalan "transaksi hilang" yang paling dijaga D4; nomor urut hanya mendeteksinya bila ada nomor berikutnya.
- Usulan: kirim tiap kejadian segera setelah online; layar kasir sudah menampilkan jumlah yang belum terkirim (B:530), tambahkan umur antrean tertua dan peringatan ke supervisor bila > 15 menit; yang dilarang saat antrean belum kosong hanya reset, hapus data aplikasi, dan ganti perangkat (ganti pengguna dan shift di tablet yang sama tetap boleh supaya jualan tidak berhenti saat internet mati lama); pemulihan tablet hilang (B:713 masih terbuka): PIN dan sesi dicabut dari server, kas dan stok dari tablet itu diselesaikan di hitung tutup shift berikut sebagai selisih tercatat.

### T2. Menu diblokir saat stok 0, padahal stok sistem sering tidak akurat [B][G]

- Bukti: menu otomatis "Habis" bila porsi tersedia 0 (B:28, B:476); di sisi lain keputusan review berkata "penjualan tetap boleh; stok minus ditandai" (B:44, menang atas B:28 menurut B:34). Offline, blokir tetap jalan dan minus hanya terjadi bila dua tablet berebut bahan terakhir (B:479). Rumus porsi tersedia juga **mengurangi item di bill terbuka yang sudah dikirim ke dapur** (B:476), padahal stok sudah dipotong saat kirim (B:175, B:203): terhitung dua kali. Pemblokiran berlaku untuk semua bahan resep, termasuk bahan jatah (minyak, es, tisu) yang saldonya perkiraan (B:78).
- Bahaya: menu yang masih ada fisiknya tampil "Habis" di jam ramai karena satu bahan sepele salah hitung atau resep belum akurat. Itu merusak D3.1 dan D4 (penjualan terhenti). Risiko terbesar muncul di langkah 3a (D1), saat stok dan resep pertama kali dipakai di pilot.
- Usulan: stok minus boleh dengan peringatan; blokir keras hanya untuk bahan/menu yang ditandai "kritis"; buang pengurangan ganda dari rumus; bahan jatah dikecualikan dari penghitung porsi; kasir punya tombol "Habis" manual (sumber data laporan "Produk tidak tersedia", B:679).

### T3. Pesanan QR yang sudah dibayar butuh internet dan tablet yang online [G][K]

- Bukti: stok bersumber dari server, QR membaca dari server (B:73, B:175); pesanan QR masuk ke daftar yang sama dengan penanda QR (B:202); tiket dapur dicetak dari tablet langsung ke printer, tanpa server (B:203, B:523). Pelanggan membayar dulu (B:50, B:101).
- Bahaya: pelanggan bayar, server menerima, tetapi tablet offline atau tidak aktif: pesanan tidak pernah dicetak, tanpa konfirmasi terima, batas waktu, atau pengembalian dana. Stok server tidak mencakup penjualan tablet yang masih offline, jadi QR bisa menjual bahan yang sudah habis. "Server outlet pusat" (B:73) ambigu; B:527 menunjukkan tidak ada server lokal.
- Usulan: tablet memberi "diterima" per pesanan QR; tanpa konfirmasi dalam N menit, pesanan muncul di dasbor supervisor dan halaman QR menampilkan "belum diterima outlet" dengan jalur refund; QR otomatis "tidak melayani" bila tidak ada tablet outlet yang online dalam 2 menit terakhir; stok untuk QR hanya penanda lunak (lihat T2); satu istilah: "server pusat".

### T4. Tutup shift terlalu berat dan bisa macet [G]

- Bukti: kas dihitung buta per pecahan, 5-10 bahan dihitung fisik, selisih berapa pun wajib alasan dan ACC PIN supervisor tanpa toleransi (B:244, B:252); status Shift "Buka → Hitung kas → Disetujui supervisor → Ditutup" (B:316); modal awal shift berikut = kas sisa shift lalu (B:241); POS terkunci tanpa shift aktif (B:200). Blueprint sudah memisahkan approval untuk tutup shift offline (B:526). Hasil hitung sampel menjadi stok baru (B:252), sedangkan penyesuaian di atas batas butuh persetujuan (B:257, B:74).
- Bahaya (tersirat, bukan tertulis): blueprint tidak melarang buka shift sebelum ACC, tetapi status "Ditutup" baru setelah ACC dan kas awal bergantung pada kas sisa. Shift malam selesai pukul 23:00 tanpa supervisor, maka rantai shift ragu-ragu atau ditebak. Kontrol yang terlalu berat dilewati orang, lalu angkanya tidak bisa dipercaya (D3.2).
- Usulan: tegaskan dua tahap: "kasir selesai" (hitungan terkunci, shift menunggu ACC) dan "ACC supervisor" (boleh menyusul, batas mis. 24 jam, naik ke owner bila terlewat); shift berikut boleh dibuka sebelum ACC; penyesuaian sampel di atas batas tidak menahan penutupan. Kontrol uang tidak berubah, hanya waktu persetujuannya.

### T5. Void, waste, dan koreksi stok memakai beberapa aturan berbeda [B]

- Bukti: B:198 (sebelum dimasak stok kembali, setelah dimasak waste) vs B:71 dan B:216 (selalu waste, stok tidak kembali otomatis, supervisor bisa mengoreksi bila pesanan jelas belum diproses) vs B:308; B:218 menambah "kecuali barang kemasan utuh"; B:678 menulis "void bill + opsi catat waste". Waste biasa berstatus "Diajukan → Disetujui" dan stok berubah saat disetujui (B:315), wajib foto (B:253), tetapi kasir boleh mencatat waste (B:496) dan void otomatis menghasilkan waste tanpa foto. Stok akhir shift (B:237) tidak akan memuat waste yang belum disetujui. Menurut B:34, B:71 menang atas B:198.
- Bahaya: waste menggembung (kasir kirim lebih dulu "biar cepat", lalu void), HPP dan beban waste naik, hitung sampel menandai selisih palsu.
- Usulan: satu tabel kebijakan. Void setelah kirim: waste otomatis, alasan + PIN, tanpa foto, tanpa persetujuan kedua. Koreksi "belum diproses": dokumen pembalik dengan PIN supervisor, alasan, dan tercatat per kasir. Waste manual (bukan dari void): stok berubah saat dicatat, persetujuan hanya di atas batas, foto wajib. Pengecualian kemasan utuh dipertahankan. Hapus kalimat B:198 yang lama.

### T6. Struktur multi-produk dan multi-database terlalu berat untuk dua orang [L][B]

- Bukti: tiga produk berdiri sendiri plus Backoffice sebagai modul keempat (B:9, B:108-111, B:144, B:599); "satu orang satu modul" (B:41); outbox/inbox di setiap produk, nomor urut per sumber, total kontrol harian, antrian "perlu diperbaiki", permintaan koreksi sebagai jalur balik, Redis/BullMQ (B:543); API sinkron POS dideploy terpisah (B:77, B:539). Empat modul = empat pemilik; tim dua orang.
- Dibandingkan DESAIN-DARI-DASAR (Prinsip 1 dan 5): dalam satu database dan satu deploy, jalur penjualan → stok → jurnal terjadi dalam satu transaksi, sehingga "peristiwa hilang di jalan" tidak ada dan bus peristiwa antar-modul hanya menambah risiko. Yang benar-benar menyeberang jaringan hanya tablet↔server dan kanal luar (QR, QRIS, delivery).
- Usulan: satu database, satu skema per modul, satu deploy; antar-modul memanggil antarmuka bertipe di `packages/events` (bentuk kontrak dipertahankan supaya bisa dipecah nanti); outbox/inbox hanya untuk tablet↔server dan adaptor luar; nomor urut dan total kontrol hanya untuk jalur tablet; "antrian perlu diperbaiki" menjadi status dokumen "belum terjurnal". API sinkron POS tidak perlu dideploy terpisah sampai beban terbukti. Ini membatalkan B:9, B:41 (satu orang satu modul), dan B:77: lihat D3 dan keputusan no. 2.

### T7. KDS atau cetak tiket belum diputuskan, tetapi menembus Fase 2 [B][G]

- Bukti: B:109, B:558, B:582 (layar dapur di Fase 2), B:124 dan B:203 (cetak langsung dari tablet), B:644, B:698 dan B:715 (terbuka dua kali; B:715 mengaitkannya dengan void yang selalu jadi waste). Layar dapur butuh perangkat lain yang terhubung ke tablet kasir; sinkron antar-tablet saat offline "bisa ditambah kemudian" (B:527).
- Bahaya: KDS tanpa jalur offline = dapur tidak tahu pesanan saat internet mati (D3.1). Jika tiket gagal tercetak (kertas habis, printer mati) padahal stok sudah dipotong dan bill sudah Open, blueprint tidak menyebut cetak ulang.
- Usulan: cetak tiket saja (printer LAN klien, D5); KDS dicoret dari Fase 2 dan struktur `pos/app`; dokumen "kirim ke dapur" disimpan lebih dulu, cetak mengikuti; kegagalan cetak menampilkan banner dan tombol "cetak ulang" yang tercatat dan tidak memotong stok dua kali. Tanpa KDS tidak ada sinyal sistem bahwa item "belum diproses" (B:216): keputusan tetap di tangan supervisor yang bertanya ke dapur, selalu tercatat sebagai dokumen pembalik beralasan.

### T8. Delivery: lingkup dan janji bertabrakan [B]

- Bukti: lihat tabel A. Klien menyatakan integrasi wajib sejak awal (B:602) dan GoFood/GrabFood sudah terintegrasi di 8 lokasi (B:654). Persetujuan partner butuh waktu (B:590). Roadmap tidak punya baris untuk integrasi API; "API di Fase 7" (B:647) bertentangan dengan Fase 7 = migrasi (B:587).
- Bahaya: tidak ada yang tahu apa yang dikirim kapan; tenggat partner di luar kendali; kasir menginput ganda (platform + POS) dengan risiko salah harga (B:654).
- Usulan: tambah baris roadmap "Integrasi delivery minimal" (terima pesanan + sinkron menu) dengan gerbang "sebelum outlet ke-2 pindah" (sesuai B:654); pengajuan akses partner mulai Fase 1; pilot memakai input manual dengan kanal dipilih kasir dan satu pesanan = satu `external_ref` (B:669).

### T9. Batas data induk dan kepemilikan saling bertentangan [B]

- Bukti: "modul lain tidak membuat data induk sendiri" (B:43, B:174) vs "POS yang berdiri sendiri memakai salinan lokal" (B:24, B:174); "master bahan di Warehouse dihapus" (B:61) vs tabel Warehouse masih mencantumkan ingredients/units/suppliers (B:331); `locations` dimiliki "Bersama (SSO)" (B:342) padahal outlet adalah data induk Backoffice (B:43); vendors/suppliers/ingredients/products dipakai bergantian (B:326, B:331, B:664). Tambahan ERD di B:657-669 memperbesar daftar salinan.
- Bahaya: dua definisi bahan; konflik versi resep/harga saat offline; nama tabel bertabrakan saat migrasi dari Runchise.
- Usulan: satu glosarium (`product`, `supplier`, `location`) dan satu pemilik per entitas; hapus "POS berdiri sendiri"; dengan satu database salinan hanya di tablet (berversi).

### T10. Akuntansi antar-unit padahal satu badan usaha [L, membatalkan keputusan klien]

- Bukti: gudang dan outlet satu badan usaha tanpa PPN (B:39, B:429), tetapi tetap ada "penjualan gudang (piutang antar-unit)", "pembelian outlet dari gudang (hutang antar-unit)", "tagihan antar-unit", eliminasi di laporan gabungan, dan pertanyaan margin (B:162, B:164, B:705, B:707); klien sendiri menulis kiriman gudang dicatat "seperti pembelian antar-unit pada harga standar" (B:599). `transfer.received` dipakai dua kali untuk dua tujuan (B:155, B:162).
- Bahaya: dua jurnal yang saling menghapus untuk tiap kiriman (10 outlet x kiriman harian); sumber selisih rekonsiliasi baru yang tidak dibutuhkan DASAR.
- Usulan: kiriman gudang = perpindahan stok antar-lokasi pada harga standar, satu jurnal persediaan gudang → persediaan outlet, pusat biaya = lokasi. Laba per outlet dari biaya standar bahan yang dipakai. Tanpa piutang/hutang antar-unit, margin, eliminasi. Karena ini menyimpang dari B:599, butuh persetujuan (keputusan no. 7).

### T11. Kas atau akrual, dan HPP, sudah diputuskan oleh rancangan tetapi masih "terbuka" [B]

- Bukti: B:695 dan B:697 masih bertanya; B:72 sudah menetapkan HPP dijurnal dari pemakaian stok saat kirim ke dapur; B:400 punya jurnal penyesuaian akrual; B:604 meminta neraca, hutang, piutang. Satu-satunya sumber "Kas" adalah B:695.
- Bahaya: jurnal HPP dan penyesuaian akhir bulan dikerjakan dua kali bila putusan berbalik setelah Fase 5.
- Usulan: akrual; laporan kas diturunkan dari jurnal kas dan bank; peristiwa pemakaian stok dijurnal harian per outlet, disesuaikan oleh opname bulanan. Harga standar tetap (keputusan B:42, peran akuntan di B:26 dan B:60). Penilaian ulang otomatis (B:60) ditunda dan dijurnal manual oleh akuntan saat tutup periode: trade-off yang disadari, karena menambah satu jurnal manual (sedikit melawan D3.3), dengan imbalan satu mesin lebih sedikit sampai terbukti sakit.

### T12. Penomoran fase, urutan bangun, dan gerbang saling bertentangan [B]

- Bukti: lihat tabel A. Roadmap menaruh Warehouse di Fase 4 setelah pilot POS Fase 2-3, sedangkan "Gudang Utama pindah lebih dulu atau bersamaan dengan outlet percontohan" (B:76, B:590). "Modul lain paralel dengan data tiruan" (B:75, B:590) berlawanan dengan fase berurutan. Gerbang Fase 1 "kontrak peristiwa dibekukan" (B:581) sebelum satu modul pun jalan.
- Bahaya: kontrak yang dibekukan lebih dulu pasti berubah saat POS pertama kali dipakai; pilot Fase 2-3 tidak punya gudang untuk dilayani.
- Usulan: kontrak dibekukan per jalur setelah jalurnya terbukti di pilot (penjualan/shift lebih dulu, gudang kemudian); pilot memakai form "terima kiriman tanpa dokumen gudang" sampai Gudang Utama online (D1); satu tabel fase dan tabel adaptasi dipetakan ke nomornya.

### T13. FEFO per batch di titik penjualan [L][B]

- Bukti: urutan FEFO saat potong stok (B:203), tabel adaptasi "tanpa FEFO" (B:631), `stock_balances` berkunci (location, product) tanpa batch (B:369) sementara batch di tabel lain (B:346).
- Bahaya: tablet offline harus menyimpan saldo per batch dan memilih batch tiap penjualan; dua tablet bisa mengambil batch yang sama; resep dalam gram tidak mengenal kemasan batch. Manfaat FEFO di meja kasir kecil dibanding di rak.
- Usulan: FEFO sebenarnya (**paling dekat kedaluwarsa dulu**, sesuai B:600) di gudang (kirim/terima) dan penerimaan di outlet; penjualan memotong per bahan, server mengalokasikan lot dengan urutan yang sama setelah sinkron; kedaluwarsa jadi laporan dan peringatan. Perlu konfirmasi klien (keputusan no. 3).

### T14. Service charge masih ada di alur [B]

- Bukti: B:205, B:209, B:357 vs B:601 ("tanpa service charge").
- Usulan: hapus langkah dan kolom; bila nanti perlu, tambah sebagai aturan harga bernilai 0.

### T15. Satuan shift tidak jelas: per pengguna, per laci, atau per tablet [K][G]

- Bukti: `shifts` punya `user_id` dan `location_id` (B:360); satu laci bergantian (B:601); banyak tablet per outlet (B:527); open bill hanya bisa diubah di tablet pembuatnya (B:527) padahal bill terbuka pindah ke shift berikutnya (B:222). Contoh shift di glosarium hanya dua (B:16) vs "3 shift" (B:601).
- Bahaya: dua tablet = dua shift atau satu? Kas laci dihitung per laci; bill terbuka milik tablet yang sudah ditutup tidak bisa diubah.
- Usulan: shift melekat pada laci (satu laci, satu tablet, satu shift aktif); tablet lain mengambil pesanan atas nama shift laci itu atau tidak menjual; bill terbuka yang pindah shift pindah juga ke tablet pemilik shift baru. (Keputusan no. 8.)

### T16. Aturan satu arah dan permintaan koreksi: biaya tinggi, manfaat kecil [L, membatalkan keputusan]

- Bukti: B:51, B:63, B:79, B:118, B:144, B:169, B:176, B:410; B:704 (Akuntansi tidak mengirim kunci periode ke operasional) vs B:481 (periode terkunci tidak menerima transaksi mundur) vs B:639 (tutup periode per lokasi). Tidak jelas siapa mengunci: Akuntansi atau POS/Warehouse.
- Bahaya: aturan "tidak ada data balik" memaksa jalur ketiga yang terbatas ("alasan baku tanpa angka") dan melahirkan butir terbuka baru (B:704). Di satu database, tanda "perlu dicek" pada dokumen cukup.
- Usulan: tandai dokumen "perlu dicek" dengan alasan baku, tanpa kanal khusus; satu kunci periode milik Akuntansi yang terbaca modul operasional; transaksi telat diposting ke periode terbuka dengan penanda (sama dengan B:52).

### T17. Reservasi stok gudang dan "pesanan menunggu" [L, membatalkan keputusan]

- Bukti: B:47, B:153, B:278, B:311, B:372 (`stock_reservations`, status RESERVED/SENT/RELEASED, `backorder_qty`).
- Bahaya: untuk 10 outlet dan satu gudang, mesin reservasi dan pesanan menunggu menambah status dan jalur batal yang harus dirawat; kepala gudang akan menutup manual.
- Usulan: ACC = tetapkan jumlah kirim; kirim boleh beberapa pengiriman (B:280); sisa jadi permintaan baru. Tanpa reservasi sampai terbukti ada rebutan stok antar-outlet.

### T18. Peran dan izin tidak lengkap [K]

- Bukti: tabel peran B:488-506 tidak memuat "Staf outlet" (padahal disebut di B:83), tidak memberi izin menerima barang vendor di WR, hitung sampel, atau membuat PO outlet; "Ajukan permintaan WR, terima kiriman" hanya Supervisor (B:495); refund wajib PIN owner (B:218, B:493) dan PIN supervisor offline masih terbuka (B:713); tidak ada aturan cakupan supervisor tiap shift.
- Bahaya: di hari pertama pilot kasir atau staf tidak bisa melakukan pekerjaan harian, atau semua dikerjakan dengan PIN supervisor yang dibagi-bagi.
- Usulan: lengkapi tabel peran dari alur harian (D2); refund: PIN supervisor di bawah batas, owner di atas batas; PIN diverifikasi terhadap hash di tablet dan dicabut saat tablet terhubung.

### T19. Refund QRIS dan kanal non-tunai tidak punya jalur [K]

- Bukti: refund hanya menyebut "uang keluar tercatat di shift berjalan" (B:218); kolom `allow_refund` ada (B:663) tanpa aturan per metode.
- Usulan: refund per metode: tunai dari laci; QRIS lewat gateway atau transfer manual dengan dokumen; EDC lewat mesin EDC dengan bukti; selalu dokumen dan PIN.

### T20. Daftar "Keputusan terbuka" basi dan tidak konsisten [B]

- Bukti: 31 butir belum dicentang (B:685-715), termasuk yang sudah diputuskan di bagian lain: dapur produksi dan vendor langsung (B:686-687), loyalti "kemungkinan belum aktif" (B:692) vs "program aktif" (B:675) vs "perlu sekarang di satu tempat" (B:699), QR ke Fase 2 yang sudah ada di roadmap (B:708 vs B:582), transaksi telat "diputuskan" (B:704), KDS dua kali (B:698, B:715). B:55 masih menyebut nomor urut peristiwa dan bahan non-resep terbuka padahal diputuskan di B:67 dan B:78. SSO dianggap tetap (B:122, B:342, B:510, B:581) tetapi dibuka lagi (B:55, B:714).
- Usulan: pangkas ke yang benar-benar terbuka; sisanya jadi keputusan bertanggal.

### T21. Hal yang belum diatur atau tidak ada di blueprint [K]

**Tidak disebut di blueprint:** pembaruan aplikasi tablet dan migrasi data lokal (juga versi aplikasi tidak cocok dengan server); aturan data pribadi pelanggan (telepon, ulang tahun, B:665); anggaran; volume transaksi; kegagalan cetak dan cetak ulang (lihat T7).

**Disebut tetapi belum diatur:** jam server vs perangkat, hanya "disimpan sebagai pembanding" tanpa batas selisih (B:522); jumlah tim terbuka (B:694); ekspor Runchise: disebut sebagai sumber impor (B:571, B:581, B:646), tetapi format dan penyedia datanya terbuka (B:711), dan belum terbukti ada untuk semua riwayat dan resep (rancangan independen: asumsi A10); beban awal data (resep semua menu terisi, B:583; bahan kunci dan jatah pemakaian terbuka, B:689, B:710); pemantauan: antrian jurnal gagal ada (B:51, B:409) dan jumlah belum terkirim di layar kasir (B:530), tetapi tidak ada siapa-yang-memantau umur sinkronisasi untuk tim dua orang.

### T22. Berlebihan terhadap DASAR, tidak dibangun di awal [L]

`shift_stock_snapshots` per bahan per batch per shift (turunan dari buku mutasi), `revaluations` otomatis, `bank_accounts` dan rekonsiliasi dibangun belakangan (Langkah 6), 50 laporan Runchise (blueprint sudah memangkas ke 15, B:642, tetapi daftarnya belum ada). `product_locations`, `late_transactions`, dan `reconciliations` tetap dibutuhkan, tetapi cukup sebagai kolom atau tampilan, bukan tabel dan modul sendiri, di awal. Layar dapur, loyalti penuh, royalti, kiosk, course, dan multi-brand sudah ditunda dan memang tidak dibutuhkan DASAR.

### T23. Kontradiksi kecil lain [B]

- **Selisih kas** (lihat tabel A): B:601, B:244, B:462, B:690. Tegaskan "hanya dicatat" = tidak ada yang dibebani; ACC tetap berlaku.
- **Pajak**: B:30 (PB1 diatur per produk dan tipe pesanan) vs B:601 (PB1 10% belum termasuk harga) vs B:696 (PPh dan laporan pajak masih terbuka). Memengaruhi aturan posting dan laporan, belum ada putusan.
- **Pengadaan outlet**: PO outlet ke vendor "tanpa persetujuan di sistem" (B:194, B:310) vs "persetujuan back office untuk pengadaan: Ambil" (B:640) vs batas pembelian masih terbuka (B:55).

---

## C. Titik yang paling mungkin gagal saat dipakai di outlet (urut kemungkinan, dengan langkah D1 tempat terjadinya)

1. Menu "Habis" saat bahan masih ada (T2): langkah 3a, harian sejak pilot.
2. Shift sulit ditutup atau dibuka karena persetujuan (T4): langkah 2, tiap malam.
3. Tiket dapur tidak tercetak setelah stok terpotong (T7): langkah 2.
4. Waste membengkak karena void setelah kirim (T5): langkah 2-3a.
5. Peran dan izin belum cukup untuk pekerjaan harian (T18): langkah 2, hari pertama.
6. Dua tablet dan satu laci saling menimpa (T15): langkah 2.
7. Tablet hilang atau reset dengan antrean belum terkirim (T1): langkah 2, jarang tetapi permanen.
8. Pesanan QR terbayar tidak sampai ke dapur (T3): langkah 5, sebelum outlet ke-2 pindah.
9. Input ganda pesanan delivery (T8): langkah 2 sampai 5.

---

## D. Tahap 4: ringkasan

### D1. Urutan bangun paling kecil yang tetap menjaga nilai inti

Prinsip: tiap langkah bisa dipakai di outlet pilot sendiri dan menjaga satu nilai inti (D3 di DASAR). Dua orang bisa bekerja paralel mulai langkah 3: orang A di sisi tablet, orang B di sisi server dan pembukuan.

| Langkah | Isi | Nilai inti yang dijaga | Gerbang |
| --- | --- | --- | --- |
| 0. Fondasi | Satu repositori, satu server dan satu database, skema per modul, pengguna/peran/audit, dokumen tidak berubah, kode bersama (uang integer, tanggal bisnis), jalur tablet↔server (ID unik, antrean, idempoten) | Semua | Dokumen tulis-sekali dan kirim ulang terbukti dengan uji |
| 1. Data induk dan impor Runchise | Bahan, satuan, menu, harga, vendor, outlet, resep berversi | Dasar semua | Data induk terimpor dan diperiksa; **ekspor Runchise dipastikan ada** |
| 2. Kasir offline dan kas | Tipe pesanan (delivery manual, kanal dipilih), diskon/PIN, bayar tunai/EDC/QRIS manual, cetak struk dan tiket, shift dua tahap, kas buta, kas keluar, void/refund, indikator antrean, dasbor penjualan ringkas, peran lengkap | Jualan tak berhenti; kas terpercaya | Pilot 1 outlet; ekspor harian cocok dengan Runchise |
| 3a. Stok outlet | Potong stok saat kirim, resep, waste, tombol "Habis" manual, hitung sampel, stok minus ditandai, terima vendor, terima kiriman tanpa dokumen gudang, stok awal | Stok terpercaya | Resep terisi; selisih shift bisa dijelaskan |
| 3b. Pembukuan inti (paralel 3a) | Bagan akun, periode 26-25, aturan posting, jurnal otomatis, hutang vendor outlet, status "belum terjurnal", buku besar, neraca saldo, laporan pembanding harian | Pembukuan otomatis | Jurnal harian cocok dengan penjualan dan nilai stok |
| 4. Gudang Utama | PO/penerimaan, permintaan, kirim, terima, retur, produksi dan breakdown, opname gudang, harga standar dan selisih harga beli, hutang supplier | Stok outlet-gudang terhubung | Opname pertama selesai; transfer menggantikan "terima tanpa dokumen gudang" |
| 5. Kanal yang sudah dipakai pelanggan | QR meja + QRIS dinamis; integrasi delivery minimal | Kanal tidak hilang | Syarat sebelum outlet ke-2 pindah |
| 6. Penutupan dan laporan | Penyesuaian, biaya dan aset tetap, laba rugi, arus kas, neraca, dasbor owner, 15 laporan inti, rekonsiliasi bank, ekspor Excel | Pembukuan otomatis | Tutup buku pertama disetujui akuntan |
| 7. Migrasi dan go-live bertahap | Riwayat penjualan, saldo awal per cut-off 26, rollout per outlet, Runchise dimatikan | Peralihan aman | Semua outlet pindah |

Mode pilot (default usulan, butuh persetujuan: keputusan no. 10): outlet pilot dipilih yang porsi QR dan delivery-nya paling kecil; selama 2 sampai 4 minggu kasir mengisi sistem baru dan Runchise hanya dijaga lewat ringkasan harian, bukan input ganda per transaksi; pilot berhenti memakai Runchise setelah ekspor harian cocok beberapa hari berturut-turut. Pesanan QR/delivery pilot yang belum terintegrasi dicatat manual (kanal dipilih kasir).

**Ditunda atau tidak dibangun** (tidak dibutuhkan DASAR): KDS, reservasi stok gudang, hutang/piutang antar-unit dan eliminasi, kanal permintaan koreksi terpisah, FEFO per batch di titik jual, penilaian ulang stok otomatis, bus peristiwa antar-modul, Redis/BullMQ untuk jalur dalam proses, deploy terpisah API sinkron, loyalti penuh/royalti/kiosk/course/multi-brand.

### D2. Keputusan yang butuh manusia (10), dengan usulan default

Keputusan no. 2 diputuskan pertama; no. 6, 7, dan 10 bergantung padanya.

| No | Keputusan | Default yang diusulkan | Dampak jika berbeda |
| --- | --- | --- | --- |
| 1 | Alasan sebenarnya meninggalkan Runchise dan hal yang harus lebih baik (tidak disebut di blueprint) | Pembukuan otomatis menggantikan Excel + kontrol stok dan kas lebih ketat | Prioritas urutan bangun bisa berubah |
| 2 | Arsitektur: satu sistem bermodul (satu database, satu deploy) atau tiga produk berdiri sendiri (B:599); termasuk membatalkan "satu orang satu modul" (B:41), deploy terpisah API sinkron (B:77), dan kanal permintaan koreksi (B:51, B:63, B:79) | Satu database, satu skema per modul, satu deploy; batas produk hanya di kode; koreksi = tanda "perlu dicek" pada dokumen | Tiga database dan bus peristiwa menambah pekerjaan dan risiko; empat pemilik modul tidak muat untuk tim dua orang |
| 3 | Aturan stok outlet: blokir menu, FEFO, persiapan bahan di outlet (B:709) | Stok minus boleh; blokir keras hanya bahan kritis yang ditandai; tombol "Habis" manual; FEFO paling dekat kedaluwarsa di gudang, lot dialokasikan server untuk outlet; persiapan bahan (sambal, kaldu) hanya di Gudang Utama | Blokir penuh menaikkan risiko "Habis" palsu; FEFO per batch di kasir menambah beban offline; produksi di outlet mengubah model stok WR |
| 4 | Cetak tiket atau KDS, dan perangkat/printer yang ada (B:693) | Cetak tiket dengan printer LAN yang ada; KDS ditunda | KDS menuntut perangkat dan jalur offline antar-tablet |
| 5 | Kanal: delivery (manual di pilot, integrasi minimal sebelum outlet ke-2, pendaftaran partner sekarang) dan QR meja (dimundurkan dari Fase 2 ke langkah 5, B:582/653) | Seperti T8 dan langkah 5 D1 | QR/delivery di pilot menambah lingkup Fase 2; partner menentukan jadwal |
| 6 | Pembukuan: akrual, HPP harian dari pemakaian stok, harga standar dengan penilaian ulang manual (membatalkan B:60), PPh dan laporan pajak (B:696), arti pesanan "affiliate" (B:701) | Akrual; HPP harian; penilaian ulang manual oleh akuntan; PB1 saja di awal, PPh ditunda; affiliate dicatat sebagai kanal biasa sampai arti dikonfirmasi | Basis kas murni tidak bisa menghasilkan neraca dan hutang/piutang yang diminta; PPh menambah aturan posting |
| 7 | Alur gudang: transfer tanpa piutang/hutang antar-unit (menyimpang dari B:599) dan tanpa margin; tanpa reservasi stok (menyimpang dari B:47) | Perpindahan stok pada harga standar; ACC = jumlah kirim; sisa jadi permintaan baru | Margin atau entitas terpisah mengembalikan akuntansi antar-unit; reservasi menambah status dan jalur batal |
| 8 | Shift dan kas: satu laci = satu tablet = satu shift; ACC supervisor boleh menyusul (24 jam) tanpa menahan shift berikut; selisih kas "hanya dicatat" berarti tidak ada yang dibebani, bukan tanpa ACC; PIN supervisor dicek lokal | Seperti T4, T15, T23 | ACC wajib sebelum shift berikut membuat shift macet saat supervisor tidak ada |
| 9 | Fitur Runchise yang dipertahankan: loyalti poin (program aktif; bergantung pada ekspor saldo poin dari Runchise, belum terbukti) | Saldo poin dimigrasikan sebagai saldo awal; penukaran ditunda; program tetap di Runchise sampai outlet itu pindah; royalti dan fitur tak terpakai tidak dibangun | Menutup program menuntut pengumuman ke pelanggan; membangun penuh menambah lingkup |
| 10 | Pilot dan peralihan: mode paralel dan durasinya, pilot tanpa Gudang Utama baru, pembatalan "kontrak dibekukan di Fase 1" (B:581) | Outlet pilot dengan porsi QR/delivery terkecil; 2-4 minggu ringkasan harian ke Runchise; form "terima kiriman tanpa dokumen gudang"; Gudang Utama pindah sebelum outlet ke-2; kontrak dibekukan per jalur | Input ganda penuh merusak kepercayaan kas dan stok; menunggu Gudang Utama menunda pilot sampai Warehouse selesai |

Nilai angka (batas persetujuan stok dan kas keluar, jatah pemakaian non-resep, batas transaksi telat, daftar bahan kunci, batas pembelian) bukan keputusan arsitektur. Diisi saat konfigurasi oleh owner dan akuntan, dengan nilai awal konservatif yang bisa diubah dari layar admin.

### D3. Usulan yang membatalkan keputusan yang sudah ada di blueprint

| Keputusan lama | Baris | Usulan | Keputusan D2 |
| --- | --- | --- | --- |
| Tiap produk punya database sendiri; satu orang satu modul | B:9, B:41 | Satu database dan satu deploy | 2 |
| API sinkron POS dideploy terpisah | B:77, B:539 | Satu deploy sampai beban terbukti | 2 |
| Permintaan koreksi sebagai satu-satunya jalur balik | B:51, B:63, B:79, B:169 | Tanda "perlu dicek" pada dokumen | 2 |
| Penilaian ulang stok otomatis saat harga standar berubah | B:60 | Manual oleh akuntan saat tutup periode | 6 |
| Reservasi stok dan pesanan menunggu | B:47 | ACC = jumlah kirim; sisa jadi permintaan baru | 7 |
| Antar-unit dicatat seperti pembelian antar-unit | B:599 | Perpindahan stok satu jurnal | 7 |
| QR meja di Fase 2 | B:582, B:653 | Langkah 5, sebelum outlet ke-2 | 5 |
| Kontrak peristiwa dibekukan di Fase 1 | B:581 | Dibekukan per jalur | 10 |
| Layar dapur di Fase 2 | B:582 | Ditunda; cetak tiket | 4 |
