# GB (Gudang Besar): menjalankan proses

`pnpm start` (`src/main/bin.ts`) menyalakan satu proses: intake POS (`/intake/v1/*`), API web (`/api/v1/*`), layar statis, putaran pengantar ke POS, dan pekerja latar. Rancangan: `docs/modul/GB-RINCI.md` (5.a intake, 5.b pengantar, 5.d API web).

## Variabel lingkungan utama

| Variabel | Bawaan | Arti |
| --- | --- | --- |
| `GB_DATABASE_URL` | wajib | Login peran `gb_app` (bukan superuser/pemilik) |
| `GB_DATABASE_URL_PEMILIK` | - | Pemilik skema: migrasi otomatis dan DDL partisi `detak` |
| `GB_KOLAM_MAKS` | 10 (min 2) | Ukuran kolam koneksi |
| `GB_SESI` | `db` | `db` (tabel `sesi_web`) atau `memori` (dev; pencabutan sesi tidak ikut transaksi) |
| `GB_PROXY_TEPERCAYA` | kosong | IP/CIDR IPv4 proxy balik yang boleh memberi `X-Forwarded-For` |
| `GB_LAJU_LOGIN_MAKS`, `GB_LAJU_IP_MAKS`, `GB_LAJU_JENDELA_MS` | 5, 20, 900000 | Batas kegagalan login per (IP, pengguna) dan per IP; **per proses** |
| `GB_PENGANTAR`, `GB_PEKERJA` | `ya` | Nyalakan putaran pengantar / pekerja di proses ini |
| `GB_POS_ALAMAT`, `GB_POS_TOKEN_KELUAR` | - | Penerima dokumen GB (POS) |
| `GB_DIREKTORI_BERKAS`, `GB_DIREKTORI_WEB` | -, `products/gb/web` | Bucket disk lokal; layar statis |
| `GB_TERIMA_HASH_CONTOH` | `tidak` | Hanya uji/dev: terima hash fixture `contoh$` |

## Catatan penerapan

- **Tanpa PgBouncer mode transaksi untuk GB.** Pemimpin pengantar antarproses memakai kunci advisory SESI (`pg_try_advisory_lock`) pada koneksi `pg.Client` tersendiri (`application_name = gb-pemimpin`). Di balik pooler mode transaksi kunci sesi tidak terikat ke klien sehingga dua proses bisa sama-sama mengantar. Pakai koneksi langsung atau PgBouncer mode sesi.
- **Penerima wajib idempoten per uuid** (KONTRAK; intake POS `200 duplikat`). Kunci pemimpin dan `UPDATE ... WHERE status = 'antre'` mengurangi kiriman ganda, tetapi pada pergantian pemimpin (koneksi putus di tengah putaran) satu dokumen bisa terkirim dua kali.
- Pembatas laju login disimpan di memori tiap proses: N proses = batas efektif × N.
