# SANDBOX

Status: **draf**, mengikuti `docs/RANCANGAN-V2.md` (V2, bagian 8 dan 11) dan `docs/modul/KONTRAK.md` (nama dokumen dan fixture kanonik). Tanpa kode. Isi dan rumus menyusul; sandbox dikejar lebih dulu supaya aturan I1-I3, alur dokumen, dan replay bisa dicoba sebelum perangkat dan data nyata ada. Rancangan per modul: `docs/modul/POS.md`, `GB.md`, `AKT.md`.

## 1. Tujuan

Satu lingkungan yang bisa dinyalakan, direset, dan diisi ulang dengan satu perintah, tanpa tablet, printer, gateway, atau data Runchise nyata. Dipakai untuk:
1. menjalankan kriteria Langkah 0 yang otomatis (I1-I3, intake, kursor, "AKT mati", 10f);
2. mencoba alur tiap modul dengan data contoh;
3. menjalankan replay dengan struk fiktif tulisan tangan (hanya menguji jalur);
4. menjadi lingkungan uji CI permanen (gerbang 9b).

Bukan tujuan: uji kiosk/enkripsi/cetak di perangkat nyata (kriteria 15, manual di tablet sasaran), uji kinerja (kriteria 10k, di dua VM staging sebelum pilot), atau data produksi.

## 2. Komposisi

Bentuk yang diasumsikan: kontainer lokal (Docker Compose) dengan dua jaringan terpisah, "vps1" dan "vps2", agar I3b bisa diuji. Bentuk final di ADR Langkah 0. Satu host berbagi CPU, disk, dan memori, jadi kontainer diberi **batas CPU dan memori** supaya uji memori sisi AKT tidak mematikan `vps1-db`.

| Bagian | Isi | Mewakili |
| --- | --- | --- |
| `vps1-db` | PostgreSQL klaster-1, skema `pos` dan `gb`; mendorong base backup dan arsip WAL ke bucket; `wal_segment_size` kecil (mis. 1 MB), arsip dikompresi dan diberi retensi; segmen diganti dengan `pg_switch_wal()` per skenario, bukan `archive_timeout` detik (menghindari disk penuh) | klaster-1 |
| `vps1-pos`, `vps1-gb` | proses server POS dan GB (+ pekerjanya) | VPS-1 |
| `vps2-replika` | replika log-shipping baca-saja, dibangun dari base backup di bucket lalu memutar arsip WAL; tanpa koneksi ke `vps1-db`; `restore_command` milik `infra/` | replika |
| `vps2-akt-db`, `vps2-akt` | klaster-2 (`akt`) dan proses server AKT | VPS-2 |
| `web-pos`, `web-gb`, `web-akt` | tiga web UI terpisah (kerangka, layar menyusul) | web UI |
| `tablet-tiruan` | pembangkit dokumen berurutan dari "perangkat" bernomor, bisa putus-sambung, bisa kehilangan antrean | tablet |
| `gateway-qris-palsu` | membuat QR/transaksi, mengirim webhook lunas, bisa terlambat atau ganda | gateway QRIS |
| `printer-palsu` | menerima tiket dan struk, menyimpan untuk diperiksa, bisa dibuat gagal | printer LAN |
| `bucket-produk`, `bucket-arsip`, `bucket-akt` | tiga kontainer S3-kompatibel terpisah (agar X6 bisa mematikan arsip saja): berkas per produk dengan prefiks `tanda-batas/` dan `epoch/`; base backup dan arsip WAL; berkas milik AKT | penyimpanan berkas |
| `pemantau` | menerima metrik kesehatan, mengirim peringatan palsu | pemantau luar |
| `pengganggu` (di `infra/`) | matikan proses/replika/bucket, bebani replika, tahan transaksi, putus jaringan, pulihkan, bangun ulang replika | uji I3c, pulihkan |

Aturan komposisi: jaringan `vps1` tidak menerima koneksi masuk dari `vps2` sama sekali; satu-satunya jalur dari sisi `vps1` ke `vps2` adalah bucket (base backup, arsip WAL). Harness yang mematikan atau membebani `vps2-*` berada di `infra/`, bukan di `products/pos|gb` (agar pemindai I3a tidak gagal).

## 3. Data contoh

Satu fixture kanonik dari satu benih: `docs/modul/KONTRAK.md` bagian 2. Bahan dan vendor dibuat di sisi GB dan mengalir ke POS; fixture tiap modul adalah subset bernama. Sampel replay fiktif ditulis tangan (bukan dibangkitkan mesin yang diuji) dan hanya menguji jalur. Data nyata tidak masuk sandbox sebelum disetujui.

## 4. Skenario lintas modul

| No | Skenario | Memeriksa | Tahap |
| --- | --- | --- | --- |
| X1 | Penjualan → kirim ke dapur → bayar → stok WR turun → AKT membaca dari replika dan menjurnal | alur utama, kursor, replika | SB2 |
| X2 | Tablet offline 2 jam lalu sinkron; dokumen dikirim 3x dengan urutan acak | antrean, idempoten, nomor urut | SB0, SB1 |
| X3 | Tablet mati di tengah shift, tutup paksa dengan hitung kas | V2 5.1 | SB1 |
| X4 | QR meja bayar QRIS, tanpa tanda terima tablet | tanda terima, refund, "belum diterima outlet" | SB1 |
| X5 | Permintaan POS → keputusan GB → kiriman → terima, kiriman tidak lengkap | alur POS↔GB, selisih | SB3 |
| X6 | AKT, replika, dan bucket arsip dimatikan; penjualan dan kiriman berjalan | I3c, kriteria 9a/9b | SB0 (baseline), SB1 |
| X7 | AKT "nakal" membebani replika sementara migrasi POS berjalan | kriteria 10f | SB0 (dengan pembaca Langkah 0), diulang di SB2 |
| X8 | Pulihkan klaster-1 ke T-10 menit dan pulihkan satu skema dari dump; replika dibangun ulang dari bucket; epoch naik; dokumen POS↔GB dikirim ulang lewat rekonsiliasi | epoch, dokumen hantu, tanda batas, nomor terakhir diterima | SB0 (13a), SB2 (pembalikan jurnal 13b) |
| X8b | Replika dibangun ulang saja | kriteria 13c: tanpa tulis ke klaster-1, tanpa sinkron penuh tablet | SB0 |
| X9 | Replay sampel fiktif lewat jalur dokumen yang sama dengan tablet. Lulus (jalur) = semua struk diterima, jumlah dokumen dan nomor urut cocok, total sama dengan nilai harapan tulis tangan sesuai `stub-0`; sampel ber-PB1/pembulatan ditandai "dilewati sampai mesin harga nyata" | jalur replay (bukan gerbang replay sebenarnya) | SB4 |
| X10 | Uji hak: POS↛GB, GB↛POS, POS/GB↛klaster-2, pembaca hanya SELECT, xid diisi aplikasi, AKT tak bisa baca `tanda-batas/` | kriteria 1-5 | SB0 |
| X11 | Dokumen bertanggal periode tertutup datang telat | intake tidak menolak (SB0); penanda di AKT membutuhkan periode tertutup (SB5) | SB0, SB5 |
| X12 | Harga atau menu baru turun ke tablet dengan versi mesin harga lebih lama | versi mesin minimum | SB1 |

Skenario per modul ada di `docs/modul/*.md` bagian 8; peta tahap ke skenario di `docs/modul/KONTRAK.md` bagian 3.

## 5. Tahap sandbox

| Tahap | Isi | Padanan V2 | Tiruan | Siap bila |
| --- | --- | --- | --- | --- |
| SB0 | Kerangka: dua klaster, replika dari bucket, peran, dokumen append-only, kotak keluar/masuk, HTTP intake, pembaca AKT, tablet tiruan, pengganggu, bucket, pemantau; fixture kanonik | Langkah 0 | POS/GB tiruan (jenis dokumen sintetis) | kriteria Langkah 0 nomor 1-8, 9a, 10f, 11, 13c, 14 lulus otomatis; 12 dan 13a manual; 15 bukan gerbang SB0 (prasyarat Langkah 4a) |
| SB1 | POS minimal: pesanan, bayar, shift, stok WR, produksi outlet, QR + gateway palsu, printer palsu | Langkah 2a (minimal) | konsumen terbitan tiruan, GB tiruan | skenario POS dan X2, X3, X4, X6, X12 lulus, **tanpa jurnal AKT** |
| SB2 | AKT minimal: replika dan pembaca, salinan, jurnal contoh dengan bagan akun fiktif, antrean perbaikan, pencocokan ringkasan | Langkah 2b (minimal) | POS tiruan dan GB tiruan sampai SB1/SB3 siap | skenario AKT (kecuali impor Runchise A-S19, bank A-S20, penutupan periode) dan X1, X7, X8, X8b, X11 lulus |
| SB3 | GB: bahan, vendor, PO, penerimaan, permintaan, keputusan, kiriman, terima, retur, breakdown, opname, waste, usulan data | Langkah 5b + 6a minimal | POS tiruan sampai SB1 siap | skenario G-S* dan X5 lulus |
| SB4 | Replay fiktif dan hasil emas | Langkah 3 (uji coba) | tidak membutuhkan AKT | X9 lulus |
| SB5 | AKT penutupan dan impor: penutupan periode, impor jurnal ringkasan Runchise, impor rekening koran (A-S9, A-S17, A-S18, A-S19, A-S20) | Langkah 4b dan 7 | POS/GB tiruan atau asli | skenario itu lulus; bukan prasyarat SB0-SB4 |

Urutan: SB0 dulu; SB1 (Dev-A) dan SB2 (Dev-B) paralel karena masing-masing memakai tiruan; SB3 dengan POS tiruan, lalu ditukar ke POS asli setelah SB1; SB4 setelah SB1 saja. Pengujian dua sisi asli (X1 penuh, X5 penuh) dijalankan setelah SB1 dan SB2/SB3 siap.

## 5b. Bootstrap dan reset

Urutan bootstrap: (1) init `vps1-db` dan jalankan migrasi; (2) base backup ke `bucket-arsip` dan aktifkan arsip WAL; (3) `vps2-replika` memulihkan base backup lalu memutar arsip; (4) `vps2-akt-db` dan proses AKT; (5) isi fixture dan jalankan `pg_switch_wal()`. Reset **selalu** mengosongkan klaster-1, semua bucket, replika, dan klaster-2 bersamaan (peran aplikasi tidak punya TRUNCATE; membuat ulang klaster-1 menyetel ulang `xid8` dan epoch, jadi kursor AKT harus ikut dibuang). Pemeriksaan awal setelah bootstrap: kursor AKT tidak melebihi `xid8` maksimum di replika, dan satu dokumen uji sampai ke salinan AKT.

## 6. Menyusul (tidak menghalangi sandbox)

Rumus harga, diskon, pajak, pembulatan; HPP dan food cost; bagan akun nyata dan aturan posting rinci; angka batas persetujuan; daftar bahan kunci; 15 laporan inti; layar rinci. Sandbox memakai nilai contoh bertanda `[contoh]`.

## 7. Kriteria sandbox siap

1. Satu perintah menyalakan semua bagian dan satu perintah mereset dan mengisi fixture, keduanya dalam waktu terukur [ambang di ADR].
2. Skenario X1-X12 (termasuk X8b) berjalan otomatis; hasilnya tersimpan.
3. Kriteria Langkah 0 yang otomatis (kriteria 11 termasuk) berjalan di CI memakai sandbox ini.
4. Tidak ada data nyata di dalamnya.
5. Keterbatasan dinyatakan: MinIO bukan S3 penyedia nyata; gateway dan printer tiruan mengikuti asumsi sendiri; jam aplikasi tidak menggeser waktu PostgreSQL; tidak ada perangkat Android; isolasi sumber daya satu host bukan VPS terpisah (kriteria 10k di staging).
6. Dokumen ini diselaraskan dengan ADR Langkah 0 (bentuk kontainer, versi PostgreSQL, ORM).
