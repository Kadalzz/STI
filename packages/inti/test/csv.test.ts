import { describe, expect, it } from 'vitest';
import { keCsv, selCsv, tabelCsv } from '../src/index.ts';

describe('selCsv', () => {
  it('guard injeksi rumus: awalan berbahaya diberi apostrof, termasuk -1+cmd|x', () => {
    expect(selCsv('=SUM(A1:A9)')).toBe("'=SUM(A1:A9)");
    expect(selCsv('+1+1')).toBe("'+1+1");
    expect(selCsv('-2+3+cmd|x')).toBe("'-2+3+cmd|x");
    expect(selCsv("-1+cmd|' /C calc'!A0")).toBe("'-1+cmd|' /C calc'!A0");
    expect(selCsv('@SUM(1)')).toBe("'@SUM(1)");
    expect(selCsv('\t=1')).toBe("'\t=1");
    expect(selCsv('\r=1')).toBe(`"'\r=1"`);
    expect(selCsv('-')).toBe("'-");
  });

  it('angka murni dibiarkan, termasuk negatif dan desimal', () => {
    expect(selCsv('-10.000')).toBe('-10.000');
    expect(selCsv('-2')).toBe('-2');
    expect(selCsv('+5')).toBe('+5');
    expect(selCsv(-3)).toBe('-3');
    expect(selCsv(12n)).toBe('12');
    expect(selCsv(-0.5)).toBe('-0.5');
    expect(selCsv('-2.')).toBe("'-2.");
    expect(selCsv('-1e5')).toBe("'-1e5");
  });

  it('kutip RFC 4180, kosong, tanggal, objek (bigint sebagai string)', () => {
    expect(selCsv('kata "kutip"')).toBe('"kata ""kutip"""');
    expect(selCsv('dua\nbaris')).toBe('"dua\nbaris"');
    expect(selCsv('=1,2')).toBe(`"'=1,2"`);
    expect(selCsv(null)).toBe('');
    expect(selCsv(undefined)).toBe('');
    expect(selCsv('biasa')).toBe('biasa');
    expect(selCsv(true)).toBe('true');
    expect(selCsv(new Date('2031-03-25T03:00:00Z'))).toBe('2031-03-25T03:00:00.000Z');
    expect(selCsv({ x: 1, b: 5n })).toBe('"{""x"":1,""b"":""5""}"');
  });
});

describe('tabelCsv dan keCsv', () => {
  it('tabelCsv: tepat pada kolom, CRLF, akhir CRLF', () => {
    expect(tabelCsv(['a', 'b'], [{ a: '=x', b: 1, c: 'abaikan' }, { a: null, b: 'p,q' }])).toBe("a,b\r\n'=x,1\r\n,\"p,q\"\r\n");
    expect(tabelCsv(['a'], [])).toBe('a\r\n');
  });

  it('keCsv: kolom = urutan lalu kunci lain menurut kemunculan; kosong = CRLF saja', () => {
    expect(keCsv([{ z: 1, a: 2 }, { m: 3 }], ['a'])).toBe('a,z,m\r\n2,1,\r\n,,3\r\n');
    expect(keCsv([])).toBe('\r\n');
  });
});
