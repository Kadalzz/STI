import { describe, expect, it } from 'vitest';
import { GalatCsv, tulisCsv, uraiCsv } from '../../src/impor/csv.ts';
import { bacaBulat, bacaDesimal, bacaKonversi, bacaWaktu, kanonDesimal } from '../../src/impor/nilai.ts';

describe('uraiCsv', () => {
  it('sel biasa, CRLF, LF, dan CR sebagai akhir baris; nomor baris fisik', () => {
    const r = uraiCsv('a,b\r\n1,2\n3,4\r5,6');
    expect(r).toEqual([
      { nomor: 1, sel: ['a', 'b'] },
      { nomor: 2, sel: ['1', '2'] },
      { nomor: 3, sel: ['3', '4'] },
      { nomor: 4, sel: ['5', '6'] },
    ]);
  });

  it('kutip standar: koma, kutip ganda, dan baris baru di dalam sel; nomor baris tetap fisik', () => {
    const r = uraiCsv('a,b\n"x, y","bilang ""halo"""\n"dua\nbaris",z\nakhir,1\n');
    expect(r[1]!.sel).toEqual(['x, y', 'bilang "halo"']);
    expect(r[2]).toEqual({ nomor: 3, sel: ['dua\nbaris', 'z'] });
    expect(r[3]!.nomor).toBe(5);
  });

  it('BOM dibuang, baris kosong dan baris sel kosong dilewati, sel kosong di tengah dipertahankan', () => {
    const r = uraiCsv('﻿a,b,c\n\n,,\n1,,3\n');
    expect(r).toEqual([{ nomor: 1, sel: ['a', 'b', 'c'] }, { nomor: 4, sel: ['1', '', '3'] }]);
  });

  it('sel kosong di akhir baris dan berkas tanpa akhir baris', () => {
    expect(uraiCsv('a,b\n1,')).toEqual([{ nomor: 1, sel: ['a', 'b'] }, { nomor: 2, sel: ['1', ''] }]);
  });

  it('kutip rusak → GalatCsv dengan nomor baris', () => {
    expect(() => uraiCsv('a,b\n"belum ditutup,1')).toThrow(GalatCsv);
    expect(() => uraiCsv('a\nx"y')).toThrow(/tanda kutip di tengah sel/);
    expect(() => uraiCsv('a\n"x"y')).toThrow(/setelah tanda kutip penutup/);
    try {
      uraiCsv('a\nb\n"rusak');
    } catch (e) {
      expect((e as GalatCsv).baris).toBe(3);
    }
  });

  it('tulisCsv mengutip seperlunya dan bolak-balik sama', () => {
    const baris = [['a', 'b,c', 'd"e', 'f\ng', ' h', '']];
    const teks = tulisCsv(baris);
    expect(teks).toBe('a,"b,c","d""e","f\ng"," h",\r\n');
    expect(uraiCsv(teks)[0]!.sel).toEqual(baris[0]);
  });
});

describe('pembaca nilai', () => {
  it('desimal: kanonik, batas pecahan dan bulat, tanpa pembulatan diam-diam', () => {
    const o = { maksBulat: 12, maksPecahan: 6 };
    expect(bacaDesimal('025000.500', o)).toEqual({ ok: true, nilai: '25000.5' });
    expect(bacaDesimal('0.4000000', o)).toEqual({ ok: true, nilai: '0.4' });
    expect(bacaDesimal('0.1234567', o).ok).toBe(false);
    expect(bacaDesimal('1000000000000', o).ok).toBe(false);
    expect(bacaDesimal('1,5', o).ok).toBe(false);
    expect(bacaDesimal('-1', o)).toMatchObject({ ok: false, alasan: 'tidak boleh negatif' });
    expect(kanonDesimal('100.000')).toBe('100');
    expect(kanonDesimal('0.000')).toBe('0');
  });

  it('bulat tak negatif dan batas bigint', () => {
    expect(bacaBulat('0050')).toEqual({ ok: true, nilai: '50' });
    expect(bacaBulat('1.5').ok).toBe(false);
    expect(bacaBulat('1000000000000000000').ok).toBe(false);
  });

  it('waktu: tanggal = 00:00 WIB, waktu penuh dengan offset, tanggal tak ada ditolak', () => {
    expect(bacaWaktu('2031-04-01')).toEqual({ ok: true, nilai: '2031-03-31T17:00:00.000Z' });
    expect(bacaWaktu('2031-04-01T10:30:00+07:00')).toEqual({ ok: true, nilai: '2031-04-01T03:30:00.000Z' });
    expect(bacaWaktu('2031-04-01T03:30Z')).toEqual({ ok: true, nilai: '2031-04-01T03:30:00.000Z' });
    expect(bacaWaktu('2031-02-30').ok).toBe(false);
    expect(bacaWaktu('2031-04-01T10:30:00').ok).toBe(false);
    expect(bacaWaktu('01/04/2031').ok).toBe(false);
  });

  it('konversi: satuan=faktor, faktor > 0, tanpa duplikat', () => {
    expect(bacaKonversi('kg=1000; karung = 25000')).toEqual({ ok: true, nilai: [['kg', '1000'], ['karung', '25000']] });
    expect(bacaKonversi('')).toEqual({ ok: true, nilai: [] });
    expect(bacaKonversi('kg=0').ok).toBe(false);
    expect(bacaKonversi('kg=1;kg=2').ok).toBe(false);
    expect(bacaKonversi('kg').ok).toBe(false);
    expect(bacaKonversi('kg=-1').ok).toBe(false);
  });
});
