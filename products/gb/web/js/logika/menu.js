// @ts-check
/**
 * Daftar layar GB-RINCI 6 dan penyaringan menu menurut aksi sesi. Sesi dari
 * `GET /api/v1/sesi` membawa `aksi` = baris matriks izin yang diizinkan peran
 * pengguna (tanpa memperhitungkan sel ≠). Server tetap kebenaran (401/403).
 */

/**
 * @typedef {{ pengguna_id: string, peran: string[], lokasi_id: string | null, aksi: string[] }} Sesi
 * @typedef {{ id: string, judul: string, grup: string, ringkas: string, aksi: string[], selalu?: boolean, tersembunyi?: boolean, pusat?: boolean }} Layar
 */

/** @type {readonly Layar[]} */
export const LAYAR = [
  { id: 'dasbor', judul: 'Dasbor', grup: 'Gudang', ringkas: 'Ringkasan hari ini', aksi: ['permintaan.lihat', 'stok.lihat', 'kesehatan.lihat'] },
  { id: 'permintaan', judul: 'Permintaan outlet', grup: 'Gudang', ringkas: 'Permintaan outlet urut umur', aksi: ['permintaan.lihat'] },
  { id: 'keputusan', judul: 'Keputusan dan kiriman', grup: 'Gudang', ringkas: 'Putuskan, siapkan, kirim', aksi: ['permintaan.putus', 'keputusan.koreksi', 'kiriman.siapkan', 'kiriman.kirim'], tersembunyi: true },
  { id: 'kiriman', judul: 'Pengiriman', grup: 'Gudang', ringkas: 'Barang dalam perjalanan', aksi: ['kiriman.balik', 'kiriman.kirim'] },
  { id: 'retur', judul: 'Retur', grup: 'Gudang', ringkas: 'Hitung dan terima retur', aksi: ['terima_retur.simpan', 'terima_retur.balik'] },
  { id: 'po', judul: 'Pengadaan (PO)', grup: 'Gudang', ringkas: 'Pesanan ke vendor', aksi: ['po.lihat'] },
  { id: 'penerimaan', judul: 'Penerimaan barang', grup: 'Gudang', ringkas: 'Barang datang dari vendor', aksi: ['penerimaan.simpan', 'penerimaan.balik', 'penerimaan.koreksi'] },
  { id: 'breakdown', judul: 'Breakdown', grup: 'Gudang', ringkas: 'Pecah bahan asal ke hasil', aksi: ['breakdown.simpan', 'breakdown.balik'] },
  { id: 'stok', judul: 'Stok dan lot', grup: 'Gudang', ringkas: 'Saldo, kedaluwarsa, kartu stok', aksi: ['stok.lihat'] },
  { id: 'opname', judul: 'Opname', grup: 'Gudang', ringkas: 'Buka, hitung, setujui', aksi: ['opname.buka', 'opname.hitung', 'opname.setujui', 'opname.tolak'] },
  { id: 'verifikasi', judul: 'Verifikasi selisih', grup: 'Gudang', ringkas: 'Selesaikan sisa dalam perjalanan', aksi: ['verifikasi.simpan', 'verifikasi.balik'] },
  { id: 'usulan', judul: 'Usulan data', grup: 'Gudang', ringkas: 'Usulan bahan/vendor dari outlet', aksi: ['usulan.lihat'] },
  { id: 'induk', judul: 'Bahan dan harga', grup: 'Gudang', ringkas: 'Bahan, harga, impor', aksi: ['induk.lihat'] },
  { id: 'vendor', judul: 'Vendor', grup: 'Gudang', ringkas: 'Pemasok', aksi: ['induk.lihat'] },
  { id: 'laporan', judul: 'Laporan', grup: 'Gudang', ringkas: 'Stok, nilai, waste, pengguna aktif', aksi: ['laporan.stok', 'laporan.nilai', 'laporan.waste_pengguna', 'laporan.pengguna_aktif'] },
  { id: 'waste', judul: 'Waste dan penyesuaian', grup: 'Kontrol', ringkas: 'Catat, setujui, balik', aksi: ['waste.catat', 'waste.setujui', 'waste.tolak', 'waste.balik', 'penyesuaian.catat', 'penyesuaian.setujui', 'penyesuaian.tolak', 'penyesuaian.balik'] },
  { id: 'saldo-awal', judul: 'Saldo awal', grup: 'Kontrol', ringkas: 'Ajukan dan setujui saldo awal', aksi: ['saldo_awal.buat', 'saldo_awal.setujui', 'saldo_awal.balik'] },
  { id: 'keluar-manual', judul: 'Keluar manual', grup: 'Kontrol', ringkas: 'Keluar tanpa POS', aksi: ['keluar_manual.simpan', 'keluar_manual.balik'] },
  { id: 'override', judul: 'Override kunci', grup: 'Kontrol', ringkas: 'Dokumen tertolak tanggal terkunci', aksi: ['override.kunci'] },
  { id: 'ketik-ulang', judul: 'Ketik ulang dokumen', grup: 'Kontrol', ringkas: 'Pemulihan nomor hilang', aksi: ['dokumen_hilang.ketik'], pusat: true },
  { id: 'kesehatan', judul: 'Kesehatan', grup: 'Sistem', ringkas: 'Antrean, nomor, detak', aksi: ['kesehatan.lihat'], pusat: true },
  { id: 'pengguna', judul: 'Pengguna dan peran', grup: 'Sistem', ringkas: 'Pengguna, peran, audit', aksi: ['pengguna.kelola', 'peran.ubah', 'audit.lihat'] },
  { id: 'sandi', judul: 'Ganti sandi', grup: 'Sistem', ringkas: 'Sandi masuk Anda', aksi: [], selalu: true },
];

/**
 * @param {Pick<Sesi, 'aksi'> | null | undefined} sesi
 * @param {string} aksi
 */
export function boleh(sesi, aksi) {
  return !!sesi && sesi.aksi.includes(aksi);
}

/**
 * @param {Pick<Sesi, 'aksi'> | null | undefined} sesi
 * @param {readonly string[]} aksi
 */
export function bolehSalah(sesi, aksi) {
  return aksi.some((a) => boleh(sesi, a));
}

/**
 * Layar yang tampil di menu.
 * @param {Pick<Sesi, 'aksi'> & { lokasi_id?: string | null } | null | undefined} sesi
 * @returns {Layar[]}
 */
export function menuUntuk(sesi) {
  if (!sesi) return [];
  return LAYAR.filter((l) => (l.selalu || bolehSalah(sesi, l.aksi)) && (!l.pusat || aksesPusat(sesi)));
}

/**
 * Menu dikelompokkan per grup, urutan grup mengikuti LAYAR.
 * @param {Pick<Sesi, 'aksi'> & { lokasi_id?: string | null } | null | undefined} sesi
 * @returns {Array<{ grup: string, layar: Layar[] }>}
 */
export function grupMenu(sesi) {
  /** @type {Array<{ grup: string, layar: Layar[] }>} */
  const hasil = [];
  for (const l of menuUntuk(sesi).filter((x) => !x.tersembunyi)) {
    let g = hasil.find((x) => x.grup === l.grup);
    if (!g) hasil.push((g = { grup: l.grup, layar: [] }));
    g.layar.push(l);
  }
  return hasil;
}

/**
 * Cerminan `perluSaring` server: hanya KG, AP, OW yang melihat kolom nilai.
 * SG tidak pernah diberi kolom Rupiah (server membuangnya; layar tidak menampilkan kolom kosong).
 * @param {Pick<Sesi, 'peran'> | null | undefined} sesi
 */
export function lihatNilai(sesi) {
  return !!sesi && sesi.peran.some((r) => r === 'KG' || r === 'AP' || r === 'OW');
}

/**
 * Kunci kolom nilai (cerminan `kunciTerlarang` server).
 * @param {string} kunci
 */
export function kolomNilai(kunci) {
  return kunci === 'nilai_rp' || kunci === 'total_rp' || kunci.startsWith('harga_');
}

/**
 * Layar awal setelah masuk: layar pertama di menu yang paling relevan per peran.
 * @param {Pick<Sesi, 'aksi' | 'peran'> & { lokasi_id?: string | null } | null | undefined} sesi
 */
export function layarAwal(sesi) {
  const m = menuUntuk(sesi);
  return (m.find((l) => l.id !== 'sandi' && !l.tersembunyi) ?? m[0])?.id ?? 'sandi';
}

/** Lokasi gudang fisik bawaan bila pengguna tidak dibatasi lokasi. */
export const LOKASI_BAWAAN = 'GB-01';

/**
 * Lokasi tampilan/saringan untuk pengguna: `lokasi_id` sesi bila terisi, selain itu bawaan.
 * Hanya untuk saringan GET dan label; izin dan lokasi efektif dokumen ditentukan server.
 * @param {{ lokasi_id?: string | null } | null | undefined} sesi
 */
export function lokasiSesi(sesi) {
  return sesi?.lokasi_id || LOKASI_BAWAAN;
}

/**
 * Akses pusat: pengguna tanpa lokasi atau berlokasi GB-01. Rute lintas gudang (kesehatan, saran PO,
 * ketik ulang, laporan waste per pengguna, mutasi per jenis, coba lagi antrean) menolak pengguna
 * berlokasi lain dengan 403; layar menyembunyikannya.
 * @param {{ lokasi_id?: string | null } | null | undefined} sesi
 */
export function aksesPusat(sesi) {
  return !sesi?.lokasi_id || sesi.lokasi_id === LOKASI_BAWAAN;
}
