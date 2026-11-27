# Sandbox GB (SB3): GB asli + POS tiruan

Rujukan: `docs/SANDBOX.md` (tahap SB3, skenario X5), `docs/modul/GB-RINCI.md` (5.a intake, 5.b pengantar, 7, 9.2), `docs/modul/KONTRAK.md`.
Isi: GB asli (intake + API web + layar statis + pengantar + pekerja) di atas PostgreSQL 18 tertanam, dan POS TIRUAN (proses HTTP terpisah) sebagai pengganti POS. POS asli + WarehouseStock disambung terakhir (daftar periksa di bawah). Semua angka dan nama = contoh; tidak ada data nyata.

## Perintah (dari `products/gb`)

| Perintah | Fungsi |
| --- | --- |
| `pnpm sandbox:up` | Satu perintah: klaster PostgreSQL (UTF8, locale C, datadir `.sandbox-data/pg`), migrasi, fixture kanonik + transaksi 6a, token mitra `pos` (dua arah), sandi pengguna uji, GB, POS tiruan, server kendali. Mencetak URL dan waktu nyala. Ctrl+C menghentikan semuanya. Bila data sudah ada, dipakai ulang (nyala hangat). |
| `pnpm sandbox:down` | Menghentikan sandbox yang berjalan (anggun lewat server kendali; paksa bila perlu) dan klaster yatim sisa proses yang mati keras. Data tetap. |
| `pnpm sandbox:reset` | Menghentikan lalu MENGOSONGKAN semua (klaster, bucket/berkas lokal `.sandbox-data/bucket`, keadaan POS tiruan, jam simulasi, hasil skenario, token dan sandi lama), lalu menyediakan ulang dari nol (sandi dan token baru, penghitung dan epoch awal). Tidak menyalakan; lanjutkan dengan `pnpm sandbox:up`. |
| `pnpm sandbox:skenario [id ...]` | Menjalankan skenario otomatis lewat HTTP terhadap sandbox yang sedang `up`; hasil di `.sandbox-data/hasil/<ID>.json`. Tanpa argumen = semua. Kode keluar 1 bila ada yang gagal. `SANDBOX_BENIH` (bawaan 1), `SANDBOX_G22_N` (bawaan 1000). |
| `pnpm sandbox:kontrak [intake\|penerima\|semua]` | Uji kontrak antar-produk 5.a dan 5.b (lihat "Menyambung POS asli"). |
| `pnpm test:pg` | Termasuk `test-pg/sandbox.test.ts`: menyediakan klaster sementara (port 54333), menyalakan GB + POS tiruan dalam proses uji, dan menjalankan semua skenario (G-S22 dengan 120 dokumen). |

Waktu terukur di mesin pengembangan (Windows, Node 22): nyala dingin 4,2 s (klaster 2,7 s + migrasi/fixture 1,2 s), nyala hangat 0,4 s, reset 3-5 s, henti 0,2-1,1 s, semua skenario ~33 s (G-S22 dengan 1000 dokumen × 3 ~18 s). Ambang resmi menunggu ADR (SANDBOX 7.1).

Port bawaan (ubah lewat lingkungan): PostgreSQL `SANDBOX_PORT_PG` 54340, GB `SANDBOX_PORT_GB` 8780, POS tiruan `SANDBOX_PORT_POS` 8781, kendali sandbox `SANDBOX_PORT_KENDALI` 8782. Direktori data: `SANDBOX_DIR_DATA` (bawaan `products/gb/.sandbox-data`, diabaikan git).

## Akses uji

Berkas: `products/gb/.sandbox-data/akses.txt` (dibuat acak per reset; jangan disalin ke log, chat, atau tiket). Isi: sandi pemilik dan `gb_app` PostgreSQL, token POS→GB (`TOKEN_POS_MASUK`), token GB→POS (`TOKEN_POS_KELUAR`), dan sandi web per pengguna.

| Pengguna web | Peran | Sandi |
| --- | --- | --- |
| `sg1` | Staf Gudang | baris `WEB_sg1` di berkas akses |
| `kg1` | Kepala Gudang | `WEB_kg1` |
| `ap1` | Admin/Purchasing | `WEB_ap1` |
| `ow1` | Owner | `WEB_ow1` |

Layar GB: `http://127.0.0.1:8780/`. Panel POS tiruan: `http://127.0.0.1:8781/`. Pengguna nonaktif dan `sys` dari fixture tidak bisa masuk (hash `contoh$` ditolak karena `GB_TERIMA_HASH_CONTOH` mati).

## POS tiruan

Proses terpisah (`sandbox/pos-tiruan/bin.ts`), keadaannya disimpan di `.sandbox-data/pos-tiruan-state.json`.

- **Penerima GB→POS** (5.b): Bearer token arah GB→POS, header dan badan diperiksa seperti 5.a, idempoten per uuid (hash isi sama → `200 duplikat`, beda → `409`), jawaban `{status, uuid, tanda, nomor_terakhir, nomor_berurutan, epoch_penerima}`, `GET /intake/v1/nomor-terakhir`.
- **Pengirim POS→GB** (5.a): "perangkat" membuat `permintaan`, `terima_kiriman`, `retur`, `usulan_data`, `outlet` dan pembaliknya dengan nomor tanpa bolong per jenis, epoch, dan header lengkap (`Idempotency-Key`, `X-Pengirim`, `X-Jenis-Dokumen`, `X-Nomor-Dokumen`, `X-Versi-Kontrak`, `X-Waktu-Kirim`, `X-Epoch-Pengirim`, `X-Nomor-Awal-Epoch`). Saat nyala, penghitung diselaraskan dengan nomor yang GB sudah kenal (fixture memuat dokumen `pos`).
- **Mode kirim**: normal, 3 salinan, urutan acak berbenih, serentak, putus-sambung (tiap ke-N permintaan gagal di jaringan), jaringan POS diputus, POS "hilang lalu pulih" (epoch naik dan `nomor_awal_epoch` baru), POS kehilangan dokumen GB (epoch penerima naik).
- **Gangguan penerima** (agar pengantar GB bisa dicoba): status HTTP apa saja (500/502/503/401/422/...), lambat, tidak menjawab (timeout), soket diputus; untuk N permintaan atau tanpa batas.
- **Panel manusia** (`/`): buat permintaan dari outlet, lihat kiriman yang datang dari GB, terima penuh / 80% / retur, atur gangguan dan jam, lihat kotak keluar. HTML + JS + CSS terpisah, CSP `default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'`, tanpa inline, pemeriksaan `Host` (DNS rebinding).
- **API kendali JSON** (`/kendali/...`, harus `Content-Type: application/json` pada POST): `status`, `keluar`, `dokumen?jenis=`, `kiriman`, `gangguan`, `jaringan`, `jam`, `permintaan`, `terima`, `retur`, `usulan`, `outlet`, `balik`, `kirim`, `kirim-satu`, `pulih-pengirim`, `pulih-penerima`, `mentah` (kirim dokumen apa adanya untuk uji kontrak), `adopsi`, `reset`.
- **Jam simulasi**: GB dan POS tiruan memakai jam yang berjalan dari H+1 10:00 WIB fixture (2031-03-26) dan bisa dimajukan (`POST http://127.0.0.1:8782/sandbox/jam {"maju_ms": N}` dan `POST /kendali/jam` di POS). Jam tersimpan agar nyala ulang tidak mundur dari data yang ada.

## Peta skenario → perintah

Semua lewat `pnpm sandbox:skenario <ID>`; hasil terstruktur di `.sandbox-data/hasil/<ID>.json` (`langkah` per pemeriksaan, `ringkas` = angka dan digest yang SAMA di tiap pengulangan setelah reset).

| ID | Padanan | Yang diperiksa |
| --- | --- | --- |
| `X2` | SANDBOX X2 | Tablet putus 2 jam (jam simulasi), 30 dokumen 4 jenis menumpuk di kotak keluar; tersambung lagi: 3 salinan, urutan acak berbenih, serentak, putus-sambung. `kotak_masuk` unik per (pengirim, uuid), nomor tanpa bolong, tanpa 5xx, digest dokumen POS = GB, hash emas buku mutasi tidak berubah. |
| `X5` | SANDBOX X5, GB 3.3-3.7 | Permintaan POS → keputusan KG → kiriman SG (FEFO) → POS terima penuh (`Diterima`, sisa DP 0). Kiriman kedua diterima 80% → `Ada selisih` (sisa 200 g) → KG verifikasi tulis lepas → `Terverifikasi`, sisa DP 0, M1. |
| `G-S22` | GB-RINCI 9.2 G-S22 (HTTP) | N dokumen (bawaan 1000) × 3 salinan, urutan acak, penerima POS mati di tengah (pengantar tertahan lalu pulih). Dijalankan dua kali di dua basis data segar dengan benih urutan berbeda: `kotak_masuk` = dokumen unik, hash emas, saldo, status kiriman sama; POS satu salinan per dokumen. |
| `G-S25` | G-S25 | POS kehilangan dokumen dari 6 jenis GB→POS dan epoch penerima naik; rekonsiliasi pengantar mengirim ulang semua nomor di atas `nomor_berurutan`; satu salinan. |
| `G-S30` | G-S30 | POS pulih sebagai pengirim: 5 nomor hilang, epoch naik, `nomor_awal_epoch` = nomor sesudahnya; intake tidak macet, `nomor_berurutan` maju melewati lubang; perangkat lama memakai ulang nomor tanpa naik epoch → `200` bertanda `nomor_ganda` + antrean KG. |
| `GANGGUAN-PENGANTAR` | 5.b, 7 | POS 503 (jeda ulang membesar, dibatasi), antrean > 15 menit merah di Kesehatan, timeout (HTTP 599), 401 (alarm `pengantar_konfigurasi`), pulih: terkirim tepat sekali dan alarm selesai; 422 → `ditahan` + alarm, "coba lagi" dari web. |
| `KONTRAK-INTAKE` | 5.a | 29 kasus: `200 diterima/duplikat`, `400`, `401`, `403`, `409`, `413`, `422`, tidak pernah ditolak karena aturan bisnis, `nomor_ganda`, `versi_baru`. |
| `KONTRAK-PENERIMA` | 5.b | 11 kasus terhadap penerima POS: idempoten, 10 paralel uuid sama → satu diterima, 409, 401/403/400, `nomor-terakhir`. |

Belum dalam SB3 otomatis: `503 PEMULIHAN` lewat HTTP (diuji di `test-pg/http.test.ts`), X1/X3/X4/X6-X12 (butuh POS asli, produk ketiga, replika).

## Keterbatasan

- Bukan Docker dan bukan klaster nyata: satu PostgreSQL tertanam di localhost (otentikasi sandi, bukan `pg_hba` produksi), tanpa replika, tanpa arsip WAL/PITR, tanpa produk ketiga, tanpa bucket S3 (bucket = direktori `.sandbox-data/bucket`), tanpa TLS atau proxy balik.
- Jam aplikasi (simulasi, 2031) tidak menggeser jam PostgreSQL: kolom `DEFAULT now()` memakai waktu nyata mesin, sedangkan aplikasi memakai jam simulasi. Perbandingan lintas dua jam itu tidak bermakna.
- Di Windows, penghentian paksa (`taskkill`, Ctrl+C keras) tidak menjalankan penangan sinyal anak; `pnpm sandbox:down` dan Ctrl+C di konsol berhenti anggun, sisa klaster yatim dihentikan otomatis pada `up`/`down`/`reset` berikutnya.
- POS tiruan bukan POS: tanpa resep, stok WR, QRIS, printer, shift, versi mesin harga. Ia hanya mewakili kontrak dokumen POS↔GB.
- `hash_isi` memuat `dibuat_pada`; digest yang dibandingkan antar pengulangan (`ringkas`) dihitung tanpa `dibuat_pada`.
- Satu pengguna web uji per peran; batas laju login per proses (5 gagal) berlaku: sandi salah berulang mengunci sementara.

## Daftar periksa: menyambung POS asli (+ WarehouseStock)

Lakukan di sandbox GB (atau GB staging), bukan di data nyata.

1. **Token.** `pnpm run token buat --mitra pos --arah masuk` (POS→GB; token dicetak SEKALI; GB hanya menyimpan sha256; maksimal dua aktif per arah untuk rotasi: buat yang baru, ganti di POS, `pnpm run token cabut --id N`). `pnpm token` bukan skrip ini (bentrok dengan perintah bawaan pnpm); pakai `pnpm run token`. Token arah GB→POS adalah apa yang POS periksa; isi `GB_POS_TOKEN_KELUAR` dengan nilainya (baris `keluar` di `token_mitra` hanya catatan).
2. **Variabel lingkungan GB** (lengkap di `products/gb/README.md`): `GB_DATABASE_URL` (login `gb_app`), `GB_POS_ALAMAT` (alamat dasar intake POS, mis. `https://pos.internal`), `GB_POS_TOKEN_KELUAR`, `GB_POS_PENERIMA` (nama penerima di `kotak_keluar`, bawaan `pos`), `GB_POS_TIMEOUT_MS` (10000), `GB_PUTARAN_JEDA_MS` (1000), `GB_REKONSILIASI_JEDA_MS` (300000), `GB_PENGANTAR=ya`. Tanpa `GB_POS_ALAMAT` pengantar tidak menyala.
3. **POS mengirim ke GB** `POST {GB}/intake/v1/dokumen` dengan `Authorization: Bearer <token masuk>`, `Content-Type: application/json`, dan header WAJIB `Idempotency-Key` (= `uuid`), `X-Pengirim` (= mitra token, mis. `pos`), `X-Jenis-Dokumen`, `X-Nomor-Dokumen`, `X-Versi-Kontrak` (`1.0.0`), `X-Epoch-Pengirim`; opsional `X-Waktu-Kirim` (RFC 3339) dan `X-Nomor-Awal-Epoch` (JSON jenis → nomor pertama epoch berjalan, setelah pemulihan). Header harus sama dengan badan (uuid, jenis, nomor, versi, epoch) atau `400`. Badan: `uuid, jenis, nomor, pengirim, epoch_pengirim, versi_kontrak, dibuat_pada, tanggal_bisnis, membalik_uuid, isi`. Jenis: `permintaan`, `terima_kiriman`, `retur`, `usulan_data`, `outlet`.
4. **Nomor dan epoch.** Nomor per jenis tanpa bolong (penghitung, bukan sekuens PostgreSQL), mulai 1 di epoch 1. GB menjawab `nomor_terakhir` dan `nomor_berurutan`; POS harus mengirim ulang semua nomor di atas `nomor_berurutan` yang GB laporkan (lewat `GET /intake/v1/nomor-terakhir`). Setelah POS pulih: epoch naik, kirim `X-Nomor-Awal-Epoch`, majukan penghitung melewati nomor yang hilang (G-S30).
5. **Retry.** `5xx`, timeout, dan putus: ulang dengan `Idempotency-Key` yang sama (aman; `200 duplikat`). `400/409/413/422`: jangan diulang tanpa perbaikan. `503 PEMULIHAN`: GB sedang pulih, ulang nanti.
6. **POS menerima dari GB** `POST {POS}/intake/v1/dokumen` dan `GET {POS}/intake/v1/nomor-terakhir` dengan `Authorization: Bearer <GB_POS_TOKEN_KELUAR>`; jenis `bahan`, `vendor`, `harga_standar`, `keputusan_permintaan`, `kiriman`, `terima_retur` (dan pembaliknya, bernomor per jenis dari pengirim `gb`). Jawab `2xx` dengan `nomor_berurutan` (objek jenis → bilangan bulat) dan `epoch_penerima` (bilangan bulat); idempoten per uuid (`200 duplikat`; isi beda `409`); `401` untuk token salah; `403` bila `X-Pengirim` bukan `gb`; `400` bila header ≠ badan. Urutan pengantaran per `kotak_keluar.id`; POS tidak boleh bergantung pada urutan antar jenis. Ubah `epoch_penerima` bila POS memulihkan datanya ke belakang (G-S25).
7. **Jalankan uji kontrak yang SAMA terhadap POS asli**: `pnpm sandbox:kontrak` membaca target dari lingkungan (bawaan: sandbox lokal).
   - Sisi POS→GB (memeriksa intake GB; ganti token dengan token POS sungguhan, tanpa POS tiruan): `KONTRAK_GB_URL=https://gb.staging KONTRAK_TOKEN_MASUK=<token> KONTRAK_PENGIRIM=pos pnpm sandbox:kontrak intake`. Skrip mengirim dokumen contoh sebagai pengirim itu dan menambah nomor berikutnya per jenis; jalankan hanya di GB staging.
   - Sisi GB→POS (memeriksa penerima POS asli): `KONTRAK_POS_URL=https://pos.staging KONTRAK_TOKEN_KELUAR=<token> pnpm sandbox:kontrak penerima`. Skrip mengirim dokumen `harga_standar` bernomor ≥ 900000 (jelas uji) dan memeriksa jawaban yang dipakai pengantar GB. Dokumen uji tertinggal di POS yang diuji.
   - `KONTRAK_EPOCH` mengatur `epoch_pengirim` dokumen uji (bawaan 1).
8. **Setelah kontrak lulus**: arahkan `GB_POS_ALAMAT` ke POS asli di sandbox, jalankan alur X5 secara manual dengan POS asli (permintaan dari tablet → keputusan KG → kiriman SG → terima di tablet), lalu ulangi gangguan: matikan POS, buat dokumen di GB, nyalakan lagi, dan cocokkan `kotak_keluar` terkirim dengan dokumen di POS.
9. **Belum dirancang** (catatan SANDBOX/GB): TLS dan proxy di depan GB, alarm 401/403 konfigurasi ke Kesehatan sudah ada tetapi belum diuji terhadap POS asli, `X-Waktu-Kirim` hanya divalidasi.
