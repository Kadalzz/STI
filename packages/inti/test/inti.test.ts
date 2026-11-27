import { describe, expect, it } from 'vitest';
import {
  awalHariWib, bagiSebanding, bandingkan, bulatkanMasukan, dariDasar, formatRupiah, jumlah3, jumlahkan,
  kali, konversiSatuan, KonversiTidakAda, periodeStok, rupiah, tambah, tambahHari, tanggal, tanggalBisnisWib,
} from '../src/index.ts';

describe('uang', () => {
  it('hanya integer', () => {
    expect(rupiah(500_000)).toBe(500_000n);
    expect(rupiah('-20')).toBe(-20n);
    expect(() => rupiah(1.5)).toThrow();
    expect(() => rupiah('1.5')).toThrow();
  });
  it('jumlah dan format', () => {
    expect(jumlahkan([rupiah(1), rupiah(2)])).toBe(3n);
    expect(formatRupiah(rupiah(1234567))).toBe('Rp 1.234.567');
    expect(formatRupiah(rupiah(-500))).toBe('-Rp 500');
  });
  it('bagi sebanding tepat rupiah (R6 [contoh])', () => {
    expect(bagiSebanding(rupiah(400_000), [400_000n, 350_000n, 250_000n])).toEqual([160_000n, 140_000n, 100_000n]);
    const ganjil = bagiSebanding(rupiah(100), [1n, 1n, 1n]);
    expect(ganjil.reduce((a, b) => a + b, 0n)).toBe(100n);
    expect(ganjil).toEqual([34n, 33n, 33n]);
  });
});

describe('tanggal bisnis WIB', () => {
  it('UTC → WIB melewati tengah malam', () => {
    expect(tanggalBisnisWib(new Date('2031-03-24T16:59:59Z'))).toBe('2031-03-24');
    expect(tanggalBisnisWib(new Date('2031-03-24T17:00:00Z'))).toBe('2031-03-25');
  });
  it('awal hari WIB dan tambah hari', () => {
    expect(awalHariWib(tanggal('2031-03-25')).toISOString()).toBe('2031-03-24T17:00:00.000Z');
    expect(tambahHari(tanggal('2031-12-31'), 1)).toBe('2032-01-01');
    expect(() => tanggal('2031-02-30')).toThrow();
  });
  it('periode 26-25', () => {
    expect(periodeStok(tanggal('2031-03-25'))).toEqual({ periode: '2031-03', mulai: '2031-02-26', akhir: '2031-03-25' });
    expect(periodeStok(tanggal('2031-03-26')).periode).toBe('2031-04');
    expect(periodeStok(tanggal('2031-12-26'))).toEqual({ periode: '2032-01', mulai: '2031-12-26', akhir: '2032-01-25' });
  });
});

describe('desimal tetap', () => {
  it('numeric(18,3) kanonik, setengah menjauhi nol', () => {
    expect(jumlah3('1')).toBe('1.000');
    expect(jumlah3('0.0005')).toBe('0.001');
    expect(jumlah3('-0.0005')).toBe('-0.001');
    expect(jumlah3('0.0004')).toBe('0.000');
    expect(() => jumlah3('1000000000000000')).toThrow();
    expect(() => jumlah3('1e3')).toThrow();
  });
  it('kali dan tambah tanpa float', () => {
    expect(kali('0.1', '0.2', 3)).toBe('0.020');
    expect(tambah('0.1', '0.2')).toBe('0.300');
    expect(bandingkan('1.50', '1.5')).toBe(0);
    expect(bandingkan('-1', '0.001')).toBe(-1);
  });
});

describe('konversi satuan (R11/R12 [contoh])', () => {
  const konversi = [
    { satuan_id: 'g', faktor: '1' },
    { satuan_id: 'kg', faktor: '1000.000000' },
    { satuan_id: 'karung', faktor: '25000' },
  ];
  it('contoh GB-RINCI 8', () => {
    expect(konversiSatuan('2', 'karung', konversi)).toBe('50000.000');
    expect(bulatkanMasukan('1.23456', 'kg', konversi)).toBe('1234.560');
  });
  it('idempoten; bolak-balik dalam batas R11', () => {
    for (const x of ['0.001', '1.23456', '7.0005', '12345.6789']) {
      const dasar = bulatkanMasukan(x, 'kg', konversi);
      expect(bulatkanMasukan(dasar, 'g', konversi)).toBe(dasar);
      const layar = dariDasar(dasar, 'kg', konversi);
      const kembali = bulatkanMasukan(layar, 'kg', konversi);
      // selisih bolak-balik ≤ setengah satuan layar terkecil (0,0005 kg = 0,5 g)
      const selisih = tambah(kembali, `-${dasar}`);
      expect(bandingkan(selisih.replace('-', ''), '0.500')).toBeLessThanOrEqual(0);
    }
  });
  it('konversi tidak ada', () => {
    expect(() => konversiSatuan('1', 'dus', konversi)).toThrow(KonversiTidakAda);
  });
});
