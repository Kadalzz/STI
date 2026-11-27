/**
 * Pengimpor data induk dua tahap (GB-RINCI tugas 7): `periksa` tidak menulis apa
 * pun; `terapkan` memeriksa ulang lalu menulis lewat fungsi layanan.
 *
 * Mode tulis (bawaan semua-atau-tidak): satu transaksi luar, tiap baris dijalankan
 * di dalam SAVEPOINT (`jalankan` membuka "transaksi" = SAVEPOINT di atas transaksi
 * luar), sehingga satu baris gagal membatalkan seluruh impor. Mode per baris:
 * satu transaksi per baris, hasil dicatat per baris.
 */
import { createHash } from 'node:crypto';
import type { Db } from '../db/db.ts';
import { wajibIzin, type Konteks } from '../layanan/dasar.ts';
import { GalatLayanan } from '../layanan/galat.ts';
import { penangBahan, penangHarga, penangPar, penangPorsi, penangVendor, type Penangan, type Unit } from './penangan.ts';
import { penangBatas, penangLokasi, penangSatuan, penangZona } from './penangan-ref.ts';
import { bacaTabel, spekTemplat } from './templat.ts';
import type { NamaTemplat, BarisLaporan, HasilBaris, HasilTerapkan, LaporanPeriksa, Masalah, OpsiTerapkan, StatusHasil } from './tipe.ts';

const PENANGAN: Readonly<Record<NamaTemplat, Penangan>> = {
  bahan: penangBahan, vendor: penangVendor, harga_standar: penangHarga, par_gudang: penangPar, porsi_breakdown: penangPorsi,
  satuan: penangSatuan, lokasi_gudang: penangLokasi, zona: penangZona, batas_persetujuan: penangBatas,
};

interface Susunan {
  laporan: LaporanPeriksa;
  units: Unit[];
}

async function susun(db: Db, templat: string, csv: string): Promise<Susunan> {
  const spek = spekTemplat(templat);
  const hash = createHash('sha256').update(csv, 'utf8').digest('hex');
  const t = bacaTabel(spek, csv);
  if (t.masalahBerkas.length) {
    return {
      units: [],
      laporan: {
        templat: spek.nama, hash_berkas: hash, jumlah: { total: 0, baru: 0, berubah: 0, sama: 0, ditolak: 0 },
        baris: [], masalah: t.masalahBerkas, berkas_sah: false, dapat_diterapkan: false,
      },
    };
  }
  const units: Unit[] = t.rusak.map((r) => ({
    nomor: [r.nomor], kunci: `baris ${r.nomor}`, status: 'ditolak', masalah: [{ baris: r.nomor, kolom: null, alasan: r.alasan }],
  }));
  units.push(...(await PENANGAN[spek.nama](db, t.baris)));

  const mentah = new Map(t.baris.map((b) => [b.nomor, b]));
  const baris: BarisLaporan[] = [];
  for (const u of units) {
    for (const n of u.nomor) {
      let masalah = u.masalah.filter((x) => x.baris === n);
      if (u.status === 'ditolak' && masalah.length === 0) {
        const x: Masalah = { baris: n, kolom: null, alasan: `ditolak bersama baris lain untuk ${u.kunci} (satu set tidak bisa diterapkan sebagian)` };
        u.masalah.push(x);
        masalah = [x];
      }
      const raw = mentah.get(n);
      const kunci = u.nomor.length > 1 && raw ? spek.kunci.map((c) => raw.nilai[c] ?? '').join('|') : u.kunci;
      baris.push({ baris: n, kunci, status: u.status, masalah });
    }
  }
  baris.sort((a, b) => a.baris - b.baris);
  const jumlah = { total: baris.length, baru: 0, berubah: 0, sama: 0, ditolak: 0 };
  for (const b of baris) jumlah[b.status]++;
  return {
    units,
    laporan: {
      templat: spek.nama, hash_berkas: hash, jumlah, baris, masalah: baris.flatMap((b) => b.masalah),
      berkas_sah: true, dapat_diterapkan: jumlah.ditolak === 0,
    },
  };
}

export async function periksa(k: Konteks, templat: string, csv: string): Promise<LaporanPeriksa> {
  return (await susun(k.db, templat, csv)).laporan;
}

/** Db di atas transaksi yang sudah terbuka: `transaksi` menjadi SAVEPOINT (PGlite tidak mengizinkan transaksi bersarang). */
function bersarang(tx: Db): Db {
  let n = 0;
  const db: Db = {
    query: (sql, params) => tx.query(sql, params),
    exec: (sql) => tx.exec(sql),
    async transaksi(fn) {
      const sp = `impor_sp_${++n}`;
      await tx.exec(`SAVEPOINT ${sp}`);
      try {
        const hasil = await fn(db);
        await tx.exec(`RELEASE SAVEPOINT ${sp}`);
        return hasil;
      } catch (e) {
        await tx.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
        await tx.exec(`RELEASE SAVEPOINT ${sp}`);
        throw e;
      }
    },
  };
  return db;
}

const kodeGalat = (e: unknown): string => (e instanceof GalatLayanan ? e.kode : ((e as { code?: string }).code ?? 'GALAT'));

async function catatRingkasan(tx: Db, pada: Date, oleh: string, laporan: LaporanPeriksa, mode: string, hasil: 'diizinkan' | 'galat', jumlah: HasilTerapkan['jumlah']): Promise<void> {
  await tx.query('INSERT INTO gb.audit_log (pada, pengguna_id, aksi, objek, hasil, kode, detail) VALUES ($1, $2, $3, $4, $5, $6, $7)', [
    pada, oleh, 'induk.impor', `${laporan.templat}:${laporan.hash_berkas}`, hasil, hasil === 'galat' ? 'IMPOR_GAGAL' : null,
    JSON.stringify({ templat: laporan.templat, hash_berkas: laporan.hash_berkas, mode, jumlah }),
  ]);
}

export async function terapkan(k: Konteks, templat: string, csv: string, opsi: OpsiTerapkan): Promise<HasilTerapkan> {
  const spek = spekTemplat(templat);
  await wajibIzin(k.db, opsi.oleh, 'induk.impor');
  // batas persetujuan = kewenangan OW (matriks 5.d `batas.ubah`), bukan sekadar impor
  if (spek.nama === 'batas_persetujuan') await wajibIzin(k.db, opsi.oleh, 'batas.ubah');
  const mode = opsi.semua_atau_tidak === false ? 'per_baris' : 'semua_atau_tidak';
  const { laporan, units } = await susun(k.db, spek.nama, csv);

  const hasil = new Map<number, HasilBaris>();
  for (const b of laporan.baris) {
    // baru/berubah tetap "dibatalkan" sampai benar-benar tertulis
    const awal: StatusHasil = b.status === 'baru' || b.status === 'berubah' ? 'dibatalkan' : b.status;
    hasil.set(b.baris, { baris: b.baris, kunci: b.kunci, hasil: awal });
  }
  const rangkum = (): HasilTerapkan['jumlah'] => {
    const j = { baru: 0, berubah: 0, sama: 0, ditolak: 0, gagal: 0, dibatalkan: 0 };
    for (const h of hasil.values()) j[h.hasil]++;
    return j;
  };
  const keluaran = (diterapkan: boolean, ditahan: HasilTerapkan['ditahan']): HasilTerapkan => ({
    templat: spek.nama, mode, diterapkan, ditahan, jumlah: rangkum(), baris: [...hasil.values()].sort((a, b) => a.baris - b.baris), laporan,
  });

  if (!laporan.berkas_sah) return keluaran(false, 'berkas_rusak');
  if (laporan.jumlah.ditolak > 0 && !opsi.lewati_salah) return keluaran(false, 'ada_baris_ditolak');

  const kerja = units.filter((u) => u.tulis).sort((a, b) => (a.nomor[0] ?? 0) - (b.nomor[0] ?? 0));
  const tandai = (u: Unit, h: HasilBaris | { hasil: StatusHasil; uuid?: string; versi?: number; kode?: string; pesan?: string }) => {
    for (const n of u.nomor) hasil.set(n, { ...hasil.get(n)!, ...h, baris: n, kunci: hasil.get(n)!.kunci });
  };

  if (mode === 'semua_atau_tidak') {
    const gagal: { unit: Unit | null; e: unknown } = { unit: null, e: null };
    const tertulis: Array<{ unit: Unit; uuid: string; versi: number }> = [];
    try {
      await k.db.transaksi(async (tx) => {
        const ka: Konteks = { ...k, db: bersarang(tx) };
        for (const u of kerja) {
          try {
            const h = await u.tulis!(ka, opsi.oleh);
            tertulis.push({ unit: u, ...h });
          } catch (e) {
            gagal.unit = u;
            gagal.e = e;
            throw e;
          }
        }
        for (const t of tertulis) tandai(t.unit, { hasil: t.unit.status, uuid: t.uuid, versi: t.versi });
        await catatRingkasan(tx, k.jam(), opsi.oleh, laporan, mode, 'diizinkan', rangkum());
      });
    } catch (e) {
      if (!gagal.unit) throw e;
      // seluruh transaksi dibatalkan: yang sempat tertulis ikut batal
      for (const u of kerja) tandai(u, { hasil: 'dibatalkan' });
      tandai(gagal.unit, { hasil: 'gagal', kode: kodeGalat(gagal.e), pesan: (gagal.e as Error).message });
      const jumlah = rangkum();
      await k.db.transaksi((tx) => catatRingkasan(tx, k.jam(), opsi.oleh, laporan, mode, 'galat', jumlah));
      return keluaran(false, null);
    }
    return keluaran(true, null);
  }

  for (const u of kerja) {
    try {
      const h = await u.tulis!(k, opsi.oleh);
      tandai(u, { hasil: u.status, uuid: h.uuid, versi: h.versi });
    } catch (e) {
      tandai(u, { hasil: 'gagal', kode: kodeGalat(e), pesan: (e as Error).message });
    }
  }
  const jumlah = rangkum();
  await k.db.transaksi((tx) => catatRingkasan(tx, k.jam(), opsi.oleh, laporan, mode, jumlah.gagal > 0 ? 'galat' : 'diizinkan', jumlah));
  return keluaran(jumlah.gagal === 0, null);
}
