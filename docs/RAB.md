# RAB: Rencana Anggaran Biaya

Status: **draf awal, menunggu validasi Richard.** Dasar kuantitas diambil dari dokumen di `docs/` (rujukan di kolom Sumber). **Semua harga satuan adalah asumsi saya**, karena dokumen tidak memuat satu pun angka biaya (`DASAR.md` bagian 5: "Anggaran: tidak disebut di blueprint"). Ganti harga di kolom "Harga satuan" dengan penawaran nyata; subtotal dan total ikut dihitung ulang dengan rumus yang sama.

## 1. Dasar kuantitas

| Hal | Nilai | Sumber |
| --- | --- | --- |
| Outlet | 9, tidak bertambah | DECISIONS K1 |
| Perangkat kasir | 1 tablet aktif (= 1 laci) + 1 tablet cadangan per outlet | RANCANGAN-V2 5.1, K27 |
| Tablet uji model sasaran (kriteria 15) | 2 | RANCANGAN-V2 bagian 11, Langkah 0 |
| Gudang | 2 perangkat untuk web GB | asumsi |
| Printer, laci, router | kemungkinan sudah ada dari Runchise (10 perangkat POS); merek belum diketahui | DASAR 5; V2 bagian 10 |
| UPS dan modem cadangan (SIM data) | 1 set per lokasi | BLUEPRINT B:546 |
| Server | 2 VPS Jakarta (VPS-1: klaster `pos`+`gb`; VPS-2: replika + klaster `akt`), bucket S3, 2 VM staging untuk uji kinerja | V2 bagian 2, kriteria 10k |
| Tim | 2 developer (Dev-A, Dev-B) dibantu agen AI | DASAR 5; V2 bagian 8 |
| Durasi | **belum ditetapkan** (tanpa tenggat, K3). Dipakai 10 bulan untuk perhitungan | asumsi, lihat bagian 4 |

## 2. Rincian biaya

Angka dalam Rupiah.

### A. Sumber daya manusia (selama pembangunan)

| No | Uraian | Vol | Sat | Harga satuan | Jumlah |
| --- | --- | --- | --- | --- | --- |
| A1 | Developer (Dev-A: POS, tablet, kanal; Dev-B: AKT, GB, basis data) | 20 | orang-bulan | 15.000.000 | 300.000.000 |
| A2 | Langganan agen AI (2 kursi) | 20 | kursi-bulan | 3.300.000 | 66.000.000 |
| | **Subtotal A** | | | | **366.000.000** |

Bila developer adalah pemilik/mitra tanpa gaji, A1 berubah menjadi biaya peluang, bukan kas keluar.

### B. Perangkat keras (sekali beli)

| No | Uraian | Vol | Sat | Harga satuan | Jumlah |
| --- | --- | --- | --- | --- | --- |
| B1 | Tablet Android 10" yang lolos mode kiosk (9 aktif + 9 cadangan + 2 uji + 2 gudang) | 22 | unit | 3.500.000 | 77.000.000 |
| B2 | Printer thermal LAN 80 mm (tiket dapur/pengganti; printer kasir diasumsikan pakai yang ada) | 9 | unit | 1.600.000 | 14.400.000 |
| B3 | UPS 650 VA untuk router, tablet, printer | 10 | unit | 800.000 | 8.000.000 |
| B4 | Modem 4G cadangan | 10 | unit | 600.000 | 6.000.000 |
| B5 | Casing, dudukan, pengisi daya | 22 | set | 400.000 | 8.800.000 |
| | **Subtotal B** | | | | **114.200.000** |

Layar dapur (Langkah 6c, urutannya menunggu keputusan K22) dipisah sebagai tahap lanjutan:

| No | Uraian | Vol | Sat | Harga satuan | Jumlah |
| --- | --- | --- | --- | --- | --- |
| B6 | Tablet/layar dapur | 9 | unit | 3.500.000 | **31.500.000** |

### C. Infrastruktur dan langganan (12 bulan pertama)

| No | Uraian | Vol | Sat | Harga satuan | Jumlah |
| --- | --- | --- | --- | --- | --- |
| C1 | VPS-1 Jakarta (4 vCPU / 8 GB) | 12 | bulan | 700.000 | 8.400.000 |
| C2 | VPS-2 Jakarta (4 vCPU / 16 GB) | 12 | bulan | 1.200.000 | 14.400.000 |
| C3 | 2 VM staging (uji kinerja, syarat pilot) | 10 | bulan | 1.000.000 | 10.000.000 |
| C4 | Object storage: arsip WAL, base backup, berkas | 12 | bulan | 400.000 | 4.800.000 |
| C5 | Pemantau luar dan alarm (≤ 10 menit, kriteria 14) | 12 | bulan | 200.000 | 2.400.000 |
| C6 | MDM (31 perangkat termasuk layar dapur) | 12 | bulan | 800.000 | 9.600.000 |
| C7 | Paket data SIM modem cadangan | 12 | bulan | 500.000 | 6.000.000 |
| C8 | Domain, DNS, sertifikat | 1 | tahun | 600.000 | 600.000 |
| | **Subtotal C** | | | | **56.200.000** |

### D. Implementasi dan peralihan

| No | Uraian | Vol | Sat | Harga satuan | Jumlah |
| --- | --- | --- | --- | --- | --- |
| D1 | Pelatihan outlet dan gudang (9 outlet + gudang) | 10 | lokasi | 1.000.000 | 10.000.000 |
| D2 | Pengisian template data induk oleh Admin/Purchasing (lembur) | 1 | paket | 5.000.000 | 5.000.000 |
| D3 | Transport dan pendampingan pilot | 1 | paket | 5.000.000 | 5.000.000 |
| | **Subtotal D** | | | | **20.000.000** |

### E. Rekapitulasi

| Kelompok | Jumlah |
| --- | --- |
| A. SDM | 366.000.000 |
| B. Perangkat keras (B1-B5) | 114.200.000 |
| B6. Layar dapur (tahap lanjutan) | 31.500.000 |
| C. Infrastruktur 12 bulan | 56.200.000 |
| D. Implementasi | 20.000.000 |
| **Subtotal** | **587.900.000** |
| Kontingensi 15% (risiko 2, 6, 10 di V2 bagian 9; durasi belum ditetapkan) | 88.185.000 |
| **Total RAB** | **676.085.000** |

Tanpa layar dapur dan tanpa kontingensi: Rp 556.400.000.

## 3. Di luar total (variabel atau belum diketahui)

| Hal | Alasan tidak dihitung | Yang perlu diisi |
| --- | --- | --- |
| Biaya MDR QRIS (Midtrans/Xendit) | Persentase dari penjualan, bukan biaya proyek; AKT mencatatnya sebagai biaya MDR (B:168) | Tarif dari gateway |
| Biaya partner GoFood/GrabFood/ShopeeFood | Persetujuan dan biaya API belum diketahui (V2 risiko 8) | Richard |
| Langganan Runchise selama paralel | Pilot dan go-live bertahap membuatnya tetap hidup sampai semua outlet pindah; nilainya tidak ada di dokumen | Richard (Runchise mencakup 10 lokasi) |
| Penggantian printer, laci, router yang tidak lolos audit | Merek belum diketahui; hasil kriteria 15 menentukan | Daftar model dari Richard |
| Audit keamanan pihak ketiga | Tidak diminta dokumen; HPP, kas, dan PIN menyangkut uang | Opsional, perkiraan 15-30 juta |
| Pajak, legal, akuntan eksternal | Tidak disebut; PPh ditunda (K18) | - |

## 4. Sensitivitas durasi

Biaya terbesar adalah waktu. Urutan bangun (V2 bagian 8) tidak menyebut durasi, sehingga 10 bulan adalah tebakan saya, bukan angka dari dokumen. Pengaruhnya pada A1+A2 (Rp 36,6 juta per bulan) dan C3, C6, C7:

| Durasi | Total A | Selisih terhadap dasar |
| --- | --- | --- |
| 8 bulan | 292.800.000 | -73.200.000 |
| 10 bulan (dasar) | 366.000.000 | 0 |
| 12 bulan | 439.200.000 | +73.200.000 |
| 15 bulan | 549.000.000 | +183.000.000 |

Target klien 2-4 bulan sudah dinilai tidak cocok dengan lingkup (`DASAR.md` bagian 4, blueprint "Roadmap fase"); pada 4 bulan, A turun ke Rp 146,4 juta tetapi lingkup harus dipotong.

## 5. Yang perlu dikonfirmasi

1. Gaji atau honor dua developer, dan apakah masuk anggaran proyek.
2. Printer, laci, dan router yang sudah ada (jumlah, merek) agar B2 bisa dikurangi atau ditambah.
3. Apakah layar dapur (B6) masuk anggaran awal (K22).
4. Penawaran nyata: tablet kelas kiosk, VPS Jakarta, MDM.
5. Biaya langganan Runchise bulanan dan lama paralel.
