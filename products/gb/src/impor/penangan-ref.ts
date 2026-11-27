/**
 * Penangan data induk berversi non-dokumen: satuan, lokasi_gudang, zona, batas_persetujuan
 * (GB-RINCI 2.1). Tabelnya hanya-tambah dan belum punya fungsi layanan, jadi versi baru
 * ditulis langsung (INSERT) di dalam `jalankan` (audit + idempotensi). Pola sama dengan
 * par/porsi: kunci alami = id, isi dibandingkan dengan versi terkini, `sama` dilewati.
 */
import { kanonik } from '@sti/kontrak-dokumen';
import type { Db } from '../db/db.ts';
import { barisPertama, jalankan, wajibIzin } from '../layanan/dasar.ts';
import type { Aksi } from '../layanan/izin.ts';
import { bacaBulat } from './nilai.ts';
import { DIMENSI, kolomBool, lokasiFisikAktif, pilihan, tolak, turunkan, wajib, type HasilTulis, type Penangan, type Unit } from './penangan.ts';
import type { BarisMentah } from './templat.ts';
import type { Masalah, NamaTemplat, StatusPeriksa } from './tipe.ts';

interface Bacaan {
  /** Nilai kolom kunci (urut `idKolom`). */
  id: string[];
  /** Nilai kolom isi (kanonik, semua string; boolean sebagai 'true'/'false'). */
  isi: Record<string, string>;
}

interface Konfig<C> {
  templat: NamaTemplat;
  tabel: string;
  idKolom: readonly string[];
  isiKolom: readonly string[];
  /** Kolom isi yang tidak bisa diubah setelah ada. */
  tetap?: readonly string[];
  izin: Aksi;
  muat(db: Db): Promise<C>;
  baca(b: BarisMentah, m: Masalah[], c: C): Bacaan | null;
}

function buatPenangan<C>(f: Konfig<C>): Penangan {
  return async (db: Db, baris: readonly BarisMentah[]): Promise<Unit[]> => {
    const ctx = await f.muat(db);
    const rows = (await db.query<Record<string, string | number>>(
      `SELECT DISTINCT ON (${f.idKolom.join(', ')}) ${f.idKolom.join(', ')}, versi, ${f.isiKolom.map((c) => `${c}::text AS ${c}`).join(', ')}
       FROM gb.${f.tabel} ORDER BY ${f.idKolom.join(', ')}, versi DESC`)).rows;
    const lama = new Map(rows.map((r) => [f.idKolom.map((c) => String(r[c])).join('|'), r]));
    const pernah = new Map<string, number>();

    return baris.map((b): Unit => {
      const m: Masalah[] = [];
      const r = f.baca(b, m, ctx);
      const kunci = r ? r.id.join('|') : null;
      if (kunci) {
        const awal = pernah.get(kunci);
        if (awal !== undefined) m.push({ baris: b.nomor, kolom: f.idKolom[0] ?? null, alasan: `${kunci} sudah ada di baris ${awal}` });
        else pernah.set(kunci, b.nomor);
      }
      const ada = kunci ? lama.get(kunci) : undefined;
      if (r && ada) {
        for (const c of f.tetap ?? []) {
          if (String(ada[c]) !== r.isi[c]) m.push({ baris: b.nomor, kolom: c, alasan: `${c} yang sudah ada (${String(ada[c])}) tidak bisa diubah` });
        }
      }
      if (m.length || !r || !kunci) return tolak(b, kunci, m);
      const lamaIsi = ada ? Object.fromEntries(f.isiKolom.map((c) => [c, String(ada[c])])) : null;
      const status: StatusPeriksa = !lamaIsi ? 'baru' : kanonik(lamaIsi) === kanonik(r.isi) ? 'sama' : 'berubah';
      const unit: Unit = { nomor: [b.nomor], kunci, status, masalah: [] };
      if (status !== 'sama') {
        const uuid = turunkan(f.templat, kunci, r.isi, Number(ada?.['versi'] ?? 0));
        unit.tulis = (k, oleh) =>
          jalankan(k, { aksi: 'induk.impor', oleh, objek: uuid, idempoten: { uuid, isi: { templat: f.templat, kunci, ...r.isi } } }, async (tx): Promise<HasilTulis> => {
            await wajibIzin(tx, oleh, f.izin);
            const cond = f.idKolom.map((c, i) => `${c} = $${i + 1}`).join(' AND ');
            const versi = (await barisPertama<{ v: number }>(tx, `SELECT coalesce(max(versi), 0)::int AS v FROM gb.${f.tabel} WHERE ${cond}`, r.id))!.v + 1;
            const nama = [...f.idKolom, 'versi', ...f.isiKolom, 'dibuat_pada', 'dibuat_oleh'];
            const nilai = [...r.id, versi, ...f.isiKolom.map((c) => r.isi[c]), k.jam(), oleh];
            await tx.query(`INSERT INTO gb.${f.tabel} (${nama.join(', ')}) VALUES (${nama.map((_, i) => `$${i + 1}`).join(', ')})`, nilai);
            return { uuid, versi };
          });
      }
      return unit;
    });
  };
}

const SUHU = ['kering', 'dingin', 'beku'] as const;
const KODE_BATAS = ['waste', 'penyesuaian', 'opname', 'po_nominal', 'verifikasi_hari'] as const;

export const penangSatuan: Penangan = buatPenangan<null>({
  templat: 'satuan', tabel: 'satuan', idKolom: ['satuan_id'], isiKolom: ['nama', 'dimensi', 'aktif'], tetap: ['dimensi'], izin: 'induk.ubah',
  muat: async () => null,
  baca(b, m) {
    const id = wajib(b, m, 'satuan_id');
    const nama = wajib(b, m, 'nama');
    const dimensi = pilihan(b, m, 'dimensi', DIMENSI);
    const aktif = kolomBool(b, m, 'aktif', true);
    if (!id || !nama || !dimensi || aktif === null) return null;
    return { id: [id], isi: { nama, dimensi, aktif: String(aktif) } };
  },
});

export const penangLokasi: Penangan = buatPenangan<null>({
  templat: 'lokasi_gudang', tabel: 'lokasi_gudang', idKolom: ['lokasi_id'], isiKolom: ['nama', 'virtual', 'aktif'], tetap: ['virtual'], izin: 'induk.ubah',
  muat: async () => null,
  baca(b, m) {
    const id = wajib(b, m, 'lokasi_id');
    const nama = wajib(b, m, 'nama');
    const virtual = kolomBool(b, m, 'virtual', false);
    const aktif = kolomBool(b, m, 'aktif', true);
    if (!id || !nama || virtual === null || aktif === null) return null;
    return { id: [id], isi: { nama, virtual: String(virtual), aktif: String(aktif) } };
  },
});

export const penangZona: Penangan = buatPenangan<Set<string>>({
  templat: 'zona', tabel: 'zona', idKolom: ['zona_id'], isiKolom: ['lokasi_id', 'nama', 'suhu', 'aktif'], tetap: ['lokasi_id'], izin: 'induk.ubah',
  muat: lokasiFisikAktif,
  baca(b, m, lokasi) {
    const id = wajib(b, m, 'zona_id');
    const lokasiId = wajib(b, m, 'lokasi_id');
    if (lokasiId && !lokasi.has(lokasiId)) m.push({ baris: b.nomor, kolom: 'lokasi_id', alasan: `lokasi "${lokasiId}" tidak dikenal, nonaktif, atau virtual` });
    const nama = wajib(b, m, 'nama');
    const suhu = pilihan(b, m, 'suhu', SUHU);
    const aktif = kolomBool(b, m, 'aktif', true);
    if (!id || !lokasiId || !nama || !suhu || aktif === null) return null;
    return { id: [id], isi: { lokasi_id: lokasiId, nama, suhu, aktif: String(aktif) } };
  },
});

export const penangBatas: Penangan = buatPenangan<null>({
  templat: 'batas_persetujuan', tabel: 'batas_persetujuan', idKolom: ['kode'], isiKolom: ['nilai', 'aktif'], izin: 'batas.ubah',
  muat: async () => null,
  baca(b, m) {
    const kode = pilihan(b, m, 'kode', KODE_BATAS);
    let nilai: string | null = null;
    const w = wajib(b, m, 'nilai');
    if (w) {
      const x = bacaBulat(w);
      if (x.ok) nilai = x.nilai;
      else m.push({ baris: b.nomor, kolom: 'nilai', alasan: `"${w}": ${x.alasan}` });
    }
    const aktif = kolomBool(b, m, 'aktif', true);
    if (!kode || nilai === null || aktif === null) return null;
    return { id: [kode], isi: { nilai, aktif: String(aktif) } };
  },
});
