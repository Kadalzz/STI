import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  bandingkanVersi, FIELD_BISNIS, GALAT_INTAKE, GALAT_WEB, hashIsi, JENIS_ANTAR_PRODUK, JENIS_DOKUMEN_GB,
  JENIS_GB_BUKAN_TABEL_DOKUMEN, JENIS_INTAKE_GB, JENIS_INTERNAL_GB, JENIS_KELUAR_GB, JENIS_MUTASI_GB, kanonik, M5,
  pasanganM5, tabelKepala, VERSI_KONTRAK,
} from '../src/index.ts';

const KONTRAK = readFileSync(fileURLToPath(new URL('../../../docs/modul/KONTRAK.md', import.meta.url)), 'utf8');

interface BarisKontrak {
  jenis: string[];
  mutasi: string[];
}

/** Baris tabel di bawah judul `### <nomor>` sampai judul berikutnya. */
function barisBagian(nomor: string, kolomMutasi: number): BarisKontrak[] {
  const awal = KONTRAK.indexOf(`### ${nomor} `);
  if (awal < 0) throw new Error(`bagian ${nomor} tidak ada di KONTRAK.md`);
  const akhir = KONTRAK.indexOf('\n### ', awal + 1);
  const teks = KONTRAK.slice(awal, akhir < 0 ? undefined : akhir);
  return teks
    .split('\n')
    .filter((l) => l.startsWith('| `'))
    .map((l) => {
      const sel = l.split('|').slice(1, -1).map((s) => s.trim());
      const kepala = (sel[0] ?? '').split('(')[0] ?? '';
      const jenis = [...kepala.matchAll(/`([a-z_]+)`/g)].map((m) => m[1] as string);
      const mutasi = [...(sel[kolomMutasi] ?? '').matchAll(/`([a-z_]+)`( \(POS\))?/g)]
        .filter((m) => !m[2])
        .map((m) => m[1] as string);
      return { jenis, mutasi };
    });
}

const bagian11 = barisBagian('1.1', 2);
const bagian13 = barisBagian('1.3', 1);

describe('kontrak-dokumen ↔ docs/modul/KONTRAK.md', () => {
  it('jenis 1.1 sama persis dengan paket', () => {
    expect(new Set(bagian11.flatMap((b) => b.jenis))).toEqual(new Set(JENIS_ANTAR_PRODUK));
  });

  it('jenis 1.3 sama persis dengan paket', () => {
    expect(new Set(bagian13.flatMap((b) => b.jenis))).toEqual(
      new Set([...JENIS_INTERNAL_GB, ...JENIS_GB_BUKAN_TABEL_DOKUMEN]),
    );
  });

  it('jenis mutasi GB di KONTRAK sama persis dengan paket', () => {
    const diKontrak = new Set([...bagian11, ...bagian13].flatMap((b) => b.mutasi));
    expect(diKontrak).toEqual(new Set(JENIS_MUTASI_GB));
  });

  it('M5 per jenis dokumen = kolom mutasi KONTRAK (urut posisi pada baris gabungan)', () => {
    for (const baris of [...bagian11, ...bagian13]) {
      const jenisTabel = baris.jenis.filter((j) => (JENIS_DOKUMEN_GB as readonly string[]).includes(j));
      if (jenisTabel.length === 1) {
        expect(new Set(M5[jenisTabel[0] as keyof typeof M5]), jenisTabel[0]).toEqual(new Set(baris.mutasi));
      } else if (jenisTabel.length > 1) {
        expect(baris.mutasi.length).toBe(jenisTabel.length);
        jenisTabel.forEach((j, i) => expect(M5[j as keyof typeof M5]).toEqual([baris.mutasi[i]]));
      }
    }
  });

  it('setiap nama di paket tertulis di KONTRAK.md', () => {
    for (const n of [...JENIS_DOKUMEN_GB, ...JENIS_GB_BUKAN_TABEL_DOKUMEN, ...JENIS_MUTASI_GB]) {
      expect(KONTRAK, n).toContain(`\`${n}\``);
    }
  });

  it('intake dan keluar adalah subset 1.1; pasangan M5 hanya memakai mutasi GB', () => {
    for (const j of [...JENIS_INTAKE_GB, ...JENIS_KELUAR_GB]) expect(JENIS_ANTAR_PRODUK).toContain(j);
    for (const [, m] of pasanganM5()) expect(JENIS_MUTASI_GB).toContain(m);
    expect(Object.keys(FIELD_BISNIS).sort()).toEqual([...JENIS_INTAKE_GB, ...JENIS_KELUAR_GB].sort());
    expect(tabelKepala('retur')).toBe('retur_dok');
    expect(tabelKepala('po')).toBe('po');
  });
});

describe('hash kanonik', () => {
  const badan = {
    uuid: '00000000-0000-4000-8000-000000000001',
    jenis: 'permintaan',
    nomor: 7,
    pengirim: 'pos',
    epoch_pengirim: 1,
    versi_kontrak: VERSI_KONTRAK,
    dibuat_pada: '2031-03-25T01:00:00Z',
    tanggal_bisnis: '2031-03-25',
    membalik_uuid: null,
    isi: { outlet_id: 'OUT-P', item: [{ bahan_id: 'BHN-005', bahan_versi: 1, jumlah: '100.000', satuan_id: 'g' }] },
  };

  it('urutan kunci dan field tak dikenal tidak mengubah hash', () => {
    const acak = {
      isi: { item: [{ satuan_id: 'g', jumlah: '100.000', bahan_versi: 1, bahan_id: 'BHN-005', catatan_baru: 'x' }], outlet_id: 'OUT-P', tambahan: 1 },
      membalik_uuid: null,
      tanggal_bisnis: '2031-03-25',
      dibuat_pada: '2031-03-25T01:00:00Z',
      versi_kontrak: '1.1.0',
      epoch_pengirim: 1,
      pengirim: 'pos',
      nomor: 7,
      jenis: 'permintaan',
      uuid: '00000000-0000-4000-8000-000000000001',
    };
    expect(hashIsi(acak)).toBe(hashIsi(badan));
    expect(hashIsi(badan)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('isi bisnis berbeda → hash berbeda', () => {
    const lain = { ...badan, isi: { ...badan.isi, item: [{ ...badan.isi.item[0], jumlah: '101.000' }] } };
    expect(hashIsi(lain)).not.toBe(hashIsi(badan));
  });

  it('kanonik gaya JCS', () => {
    expect(kanonik({ b: 1, a: [true, null, 'é'], c: undefined })).toBe('{"a":[true,null,"é"],"b":1}');
    expect(kanonik({ 'é': 1, z: 2, A: 3 })).toBe('{"A":3,"z":2,"é":1}');
    expect(() => kanonik(Number.NaN)).toThrow();
    expect(() => hashIsi({ jenis: 'po' })).toThrow();
  });
});

describe('versi dan galat', () => {
  it('versi', () => {
    expect(bandingkanVersi('1.0.0')).toBe('sama');
    expect(bandingkanVersi('1.2.0')).toBe('minor_lebih_baru');
    expect(bandingkanVersi('2.0.0')).toBe('mayor_beda');
    expect(() => bandingkanVersi('1.0')).toThrow();
  });
  it('kode galat sesuai GB-RINCI 5.a dan 5.d', () => {
    expect(GALAT_INTAKE.KONFLIK_ISI).toBe(409);
    expect(GALAT_INTAKE.VERSI_MAYOR).toBe(422);
    expect(Object.keys(GALAT_INTAKE)).toHaveLength(8);
    expect(GALAT_WEB.STOK_KURANG).toBe(422);
    expect(GALAT_WEB.FOTO_TERTUNDA).toBe(201);
    expect(Object.keys(GALAT_WEB)).toHaveLength(21);
    expect(GALAT_WEB.TERLALU_SERING).toBe(429);
  });
});
