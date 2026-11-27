/** Bentuk hasil laporan GB (GB-RINCI 6 "Laporan"; tugas 27). Semua kuantitas = teks numeric(18,3), Rupiah = teks bilangan bulat. */
export type Sel = string | number | bigint | boolean | null;

export interface TabelLaporan<B extends Record<string, Sel>> {
  judul: string;
  /** Urutan kolom untuk tampilan dan CSV. */
  kolom: ReadonlyArray<keyof B & string>;
  baris: B[];
  /** Baris kosong → layar menampilkan "Periode tanpa data". */
  catatan: string[];
}

export type BarisStok = {
  bahan_id: string; nama: string; satuan: string; lokasi_id: string;
  awal: string; masuk: string; keluar: string; akhir: string;
};

export type BarisMutasi = {
  jenis_mutasi: string; bahan_id: string; nama: string; satuan: string; baris: number; jumlah: string;
};

export type BarisNilai = {
  bahan_id: string; nama: string; satuan: string; saldo: string;
  harga_versi: number | null; harga_rp: string | null; nilai_rp: string | null;
};

/** R4: dihitung saat diminta, tidak disimpan; label wajib "informatif". */
export interface LaporanNilai extends TabelLaporan<BarisNilai> {
  label: 'informatif';
  saat: string;
  lokasi_id: string;
  total_rp: string;
}

export type BarisWaste = {
  pengguna_id: string; nama: string; bahan_id: string; satuan: string; dokumen: number; jumlah: string; nilai_rp: string | null;
};

export type BarisPenggunaAktif = {
  pengguna_id: string; nama: string; peran: string; aksi: number; pertama: string; terakhir: string;
};

export type BarisSaranPo = {
  bahan_id: string; nama: string; satuan: string; par: string; ideal: string; saldo_tersedia: string; po_terbuka: string; saran: string;
};
