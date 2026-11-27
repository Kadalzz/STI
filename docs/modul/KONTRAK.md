# KONTRAK DOKUMEN dan FIXTURE kanonik (draf ADR)

Status: **draf**, menunggu pengesahan di ADR `kontrak-dokumen` (Langkah 0). Satu-satunya sumber nama jenis dokumen dan data contoh untuk `POS.md`, `GB.md`, `AKT.md`, dan `../SANDBOX.md`. Bila ada perbedaan, dokumen ini yang berlaku. Tanpa kolom rinci, tanpa rumus. Rujukan: `../RANCANGAN-V2.md` (V2) bagian 3, 4, 5.8.

## 1. Jenis dokumen

Dokumen = satu kejadian bisnis, tidak diubah (V2 4.1). **Mutasi stok** (baris di buku mutasi) adalah akibat dokumen, bukan dokumen. Kolom "Dibaca terbitan" = muncul di kontrak terbitan (view baca-saja); bila tidak, hanya internal.

### 1.1 Dokumen antar-produk POS↔GB (HTTP intake)

| Jenis | Pembuat → penerima | Mutasi stok | Dibaca terbitan |
| --- | --- | --- | --- |
| `bahan` (versi) | GB → POS | - | ya |
| `vendor` (versi) | GB → POS | - | ya |
| `harga_standar` (versi, berlaku sejak) | GB → POS | - | ya |
| `outlet` (versi, `badan_usaha`) | POS → GB | - | ya |
| `usulan_data` (vendor/bahan baru) | POS → GB | - | ya |
| `permintaan` | POS → GB | - | ya (di pengirim dan penerima) |
| `keputusan_permintaan` (jumlah kirim, ditolak, alasan) | GB → POS | - | ya |
| `kiriman` | GB → POS | `kirim_keluar` (GB), `dalam_perjalanan` | ya |
| `terima_kiriman` (jumlah diterima per bahan; aditif, boleh beberapa kali per kiriman) | POS → GB | `terima_masuk` (POS); di GB `dalam_perjalanan` (−, paling banyak sisa kiriman); kelebihan hanya dicatat, tanpa mutasi | ya |
| `retur` | POS → GB | `retur_keluar` (POS) | ya |
| `terima_retur` | GB → POS | `retur_masuk` (GB) | ya |

Dokumen yang sama memakai nama yang sama di pengirim dan penerima; `permintaan_gb`, `retur_gb`, `keputusan_acc`, `terima`, dan `penerimaan_retur` tidak dipakai lagi.

**Pembalik** = dokumen berjenis sama dengan `membalik_uuid`; mutasinya berjenis sama dengan tanda berlawanan (tanpa jenis baru). **Penomoran**: tiap pengirim memakai penghitung tanpa bolong per jenis (bukan sekuens PostgreSQL, yang bolong saat rollback dan mundur saat pemulihan); intake menjawab `nomor_berurutan` (nomor tertinggi tanpa bolong); pengantar mengirim ulang semua nomor di atasnya; prosedur pulih memajukan penghitung melewati nomor di `tanda_batas` dan nomor terakhir yang dilaporkan penerima. Berlaku untuk POS dan GB [usulan, disahkan di ADR].

### 1.2 Dokumen internal POS

| Jenis | Dibuat di | Mutasi stok | Dibaca terbitan |
| --- | --- | --- | --- |
| `buka_shift`, `tutup_shift` (kasir selesai, hitungan buta), `acc_shift`, `tutup_paksa_shift` | tablet / web | - | ya |
| `pesanan_dikirim` (item terkirim ke dapur) | tablet | `pemakaian` (menurut resep berversi) | ya |
| `pembayaran` (metode, jumlah, referensi) | tablet | - | ya |
| `void` (setelah kirim = waste otomatis), `refund`, `refund_manual` (bukti transfer) | tablet / web | `waste` / pembalik | ya |
| `kas_keluar`, `setoran` | tablet | - | ya |
| `waste`, `hitung_sampel`, `penyesuaian` | tablet / web | `waste`, `opname_adj`, `penyesuaian` | ya |
| `produksi_outlet` | tablet / web | `produksi_keluar` (baku), `produksi_masuk` (setengah jadi) | ya |
| `terima_vendor` (nomor faktur, tanggal, jatuh tempo/termin) | tablet / web | `penerimaan` | ya |
| `po_outlet` | web | - | tidak (internal POS) |
| `terima_manual` (form pilot "terima kiriman tanpa dokumen gudang"; internal POS, tidak dikirim ke GB; hanya outlet pilot sampai 6a) | tablet / web | `penerimaan` | ya |
| `tanda_terima_qr` (tablet ke server; dokumen terpisah dari `pesanan_qr`; kunci idempotensi UUID + nomor pesanan QR) | tablet | - | ya |
| `saldo_awal`, `opname` | web | `saldo_awal`, `opname_adj` | ya |
| `pesanan_qr` (masuk dari halaman QR, dengan tanda terima) | server | - | ya |
| `cetak_ulang` (log) | tablet | - | tidak |
| `ringkasan_harian` (berversi) | server | - | ya |
| `tanda_batas` | server | - | **tidak** (bucket produk, prefiks `tanda-batas/`) |

### 1.3 Dokumen internal GB

| Jenis | Mutasi stok | Dibaca terbitan |
| --- | --- | --- |
| `po` (supplier) | - | ya |
| `penerimaan` (nomor faktur, tanggal, jatuh tempo/termin, foto surat jalan) | `penerimaan` | ya |
| `breakdown` (satu bahan jadi beberapa hasil) | `breakdown_keluar`, `breakdown_masuk` | ya |
| `waste`, `penyesuaian`, `opname`, `saldo_awal` | `waste`, `penyesuaian`, `opname_adj`, `saldo_awal` | ya |
| `verifikasi_selisih` (hasil verifikasi kiriman tidak lengkap oleh kepala gudang) | `dalam_perjalanan` (−selisih) bila hasilnya "diterima"; `penyesuaian` (−selisih di DP) bila ditulis lepas | ya |
| `keluar_manual` (sebelum 6a: barang keluar ke outlet tanpa `permintaan`/`kiriman`; internal GB) | `kirim_keluar` | ya |
| `ringkasan_harian` (berversi) | - | ya |
| `tanda_batas` | - | **tidak** (bucket produk, prefiks `tanda-batas/`) |

### 1.4 Isi kontrak terbitan (V2 4.3)

Dokumen di atas (kolom "ya"), buku mutasi stok (append-only), data induk berversi, **epoch pemulihan**, dan **detak** (baris sintetis tiap 10 detik untuk mengukur lag replika). Tidak memuat hash PIN dan data pribadi pelanggan.

## 2. Fixture kanonik (satu benih, satu perintah)

Dibuat dari satu benih tetap. **Bahan dan vendor dibuat di sisi GB** dan mengalir ke POS lewat dokumen `bahan`/`vendor`; fixture tiap modul adalah **subset bernama** dari fixture ini, bukan data tersendiri.

| Kelompok | Isi | Subset per modul |
| --- | --- | --- |
| Outlet | 3 (1 pilot `OUT-P`, 2 lain), satu `badan_usaha` | POS: `OUT-P` + 1 lain; GB: ketiganya (dokumen `outlet`); AKT: ketiganya |
| Bahan | 40 bahan baku/kemasan (8 kemasan), 3 hasil breakdown | POS: 25 bahan terpakai resep + bahan jatah dan bahan kunci non-resep; GB: semua |
| Bahan setengah jadi (milik POS) | 3 bahan setengah jadi dengan harga standar per periode di POS | POS |
| Vendor | 7 (4 kirim ke gudang, 3 kirim langsung ke outlet); satu tanpa NPWP | GB: semua; POS: yang diterbitkan |
| Harga standar | 2 versi per bahan, berlaku sejak berbeda | - |
| Menu | 15 menu, 12 punya resep porsi, 3 "tanpa resep"; 3 resep batch; 2 varian; 2 pilihan tambahan; 10 meja | POS |
| Pengguna | satu per peran per produk (peran menurut V2 5.5), ditambah satu pengguna nonaktif di tiap produk | tiap produk |
| Transaksi sintetis | 2 hari per outlet: penjualan, void, refund, diskon, modifier, kas keluar, produksi outlet, waste, hitung sampel, permintaan dan kiriman (termasuk tidak lengkap), penerimaan vendor | semua |
| Sampel replay | 14 hari laporan harian + struk, **ditulis tangan** (bukan dibangkitkan oleh mesin yang diuji), mencakup kasus PB1, pembulatan, diskon, modifier, void; hanya menguji jalur (skenario P-S31) | POS |
| Bagan akun contoh | 20-30 akun fiktif, pemetaan contoh, 2 periode, 3 rekening bank fiktif | AKT |
| Satuan dan lokasi | satuan dasar dan kemasan dengan konversi untuk tiap bahan; lokasi GB-01 (zona kering, dingin, beku) dan WR per outlet; par per bahan [contoh]; lot awal dengan tanggal kedaluwarsa (20 lot, termasuk yang mendekati kedaluwarsa, yang sudah kedaluwarsa, dan lot tanpa kedaluwarsa) | GB, POS |
| Bahan kasus uji | satu bahan utuh untuk breakdown (ayam utuh → 3 hasil), satu bahan nonaktif yang dipakai resep, satu bahan kritis, satu bahan jatah (non-resep), satu bahan setengah jadi dari setengah jadi lain | semua |
| Bahan kunci dan kritis | 20 bahan kunci per outlet dan 5 bahan kritis [contoh], dipilih dari 25 bahan terpakai resep dan bahan kunci non-resep | POS |
| Tanggal bisnis | 2 hari fixture: tanggal 25 dan 26 pada bulan fiktif, sehingga jatuh di dua periode 26-25 | semua |
| Pembayaran | `pembayaran` memuat total, diskon, PB1, pembulatan, metode (dasar pengakuan pendapatan); `pesanan_dikirim` memuat item dan versi mesin harga | POS |
| Hasil emas | keluaran yang dicatat sekali dari proses tanpa duplikat | semua |

Setiap angka batas, harga, dan akun bertanda `[contoh]` dan bukan keputusan bisnis.

## 3. Peta tahap sandbox ke skenario

| Tahap | Skenario modul | Skenario lintas | Tiruan yang dipakai |
| --- | --- | --- | --- |
| SB0 | - | X2, X6 baseline, X7 (pembaca Langkah 0), X8 (13a), X8b, X10, X11 (sisi intake) | tablet tiruan, POS/GB tiruan |
| SB1 (POS) | P-S1..P-S30 kecuali yang membutuhkan GB asli atau jurnal (P-S30 = peralihan kanal outlet pilot) | X2, X3, X4, X6, X12 | konsumen terbitan tiruan, GB tiruan |
| SB2 (AKT) | A-S* kecuali impor Runchise (A-S19), bank (A-S20), dan penutupan periode (SB5) | X1, X7, X8 (13b), X8b | POS tiruan dan GB tiruan sampai SB1/SB3 siap |
| SB3 (GB) | G-S* | X5 | POS tiruan sampai SB1 siap |
| SB4 (replay) | P-S31 (replay jalur di POS) | X9 | tidak membutuhkan AKT |
| SB5 (AKT penutupan dan impor) | A-S9, A-S17, A-S18, A-S19, A-S20 | X11 (penanda AKT) | POS/GB tiruan atau asli; bukan prasyarat SB0-SB4 |

## 4. Pertanyaan terbuka kontrak

Nama dokumen dan set jenis mutasi di atas disahkan di ADR Langkah 0. Pemetaan jenis dokumen ke jurnal (akun) menyusul di AKT [menyusul].
