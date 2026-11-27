/** Titik sambung R1-R17 (GB-RINCI 8): uji mengunci INVARIAN, bukan nilai bisnis [contoh]. */
import { bandingkan, tambah } from '@sti/inti';
import { describe, expect, it } from 'vitest';
import * as R from '../src/rumus/index.ts';

function prng(benih: number) {
  let a = benih >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const acak = prng(8);
const bulat = (min: number, maks: number) => min + Math.floor(acak() * (maks - min + 1));
const des = () => `${bulat(0, 5000)}.${String(bulat(0, 999)).padStart(3, '0')}`;
const tgl = (h: number) => new Date(Date.UTC(2031, 2, 25 + h)).toISOString().slice(0, 10);

describe('R1, R2, R3, R4', () => {
  it('R1: integer; nilai_stok + selisih = faktur; R2 deterministik', () => {
    for (let i = 0; i < 200; i++) {
      const j = des();
      const h = BigInt(bulat(0, 500));
      const f = BigInt(bulat(0, 9_000_000));
      const r = R.nilaiPenerimaan(j, h, f);
      expect(r.nilai_stok_rp + r.selisih_harga_rp).toBe(f);
      expect(R.nilaiMutasi(j, h)).toBe(r.nilai_stok_rp);
    }
  });
  it('R3: tepat satu versi atau HARGA_TIDAK_ADA; tidak memilih versi masa depan', () => {
    const d = [1, 2, 3].map((v) => ({ versi: v, berlaku_sejak: new Date(Date.UTC(2031, 2, 23 + v)), harga_rp: BigInt(v) }));
    expect(() => R.hargaStandarEfektif(new Date(Date.UTC(2031, 2, 1)), d)).toThrow(R.HargaTidakAda);
    for (let i = 0; i < 100; i++) {
      const w = new Date(Date.UTC(2031, 2, 24, bulat(0, 120)));
      const p = R.hargaStandarEfektif(w, [...d].sort(() => acak() - 0.5));
      expect(p.berlaku_sejak.getTime()).toBeLessThanOrEqual(w.getTime());
      expect(d.filter((x) => x.berlaku_sejak <= w && x.berlaku_sejak > p.berlaku_sejak)).toEqual([]);
    }
  });
  it('R4: Σ per bahan = Σ R2 saldo', () => {
    const h = new Map([['A', [{ versi: 1, berlaku_sejak: new Date(0), harga_rp: 7n }]]]);
    expect(R.nilaiInformatif([{ bahan_id: 'A', jumlah: '2' }, { bahan_id: 'A', jumlah: '3' }], h, new Date()).get('A')).toBe(35n);
  });
});

describe('R5 pilih_lot, R5b bagi_terima_ke_lot', () => {
  it('R5: Σ = jumlah atau kurang; mode kirim tanpa lot lewat; urut FEFO; mode waste lewat dulu; pemecah seri lot_id', () => {
    for (let i = 0; i < 300; i++) {
      const lot = Array.from({ length: bulat(1, 6) }, (_, n) => ({
        lot_id: `L${bulat(0, 9)}${n}`, kedaluwarsa: acak() < 0.25 ? null : tgl(bulat(-3, 6)), masuk_pada: `2031-03-2${bulat(0, 4)}`, saldo: des(),
      }));
      const minta = des();
      for (const mode of ['kirim', 'waste'] as const) {
        const { pilihan, kurang } = R.pilihLot(lot, minta, '2031-03-25', mode);
        const total = pilihan.reduce((a, p) => tambah(a, p.jumlah), '0');
        expect(tambah(total, kurang)).toBe(tambah(minta, '0'));
        for (const p of pilihan) {
          const l = lot.find((x) => x.lot_id === p.lot_id)!;
          expect(bandingkan(p.jumlah, l.saldo)).toBeLessThanOrEqual(0);
          if (mode === 'kirim') expect(l.kedaluwarsa === null || l.kedaluwarsa > '2031-03-25').toBe(true);
        }
        // kurang > 0 hanya bila semua lot yang boleh habis
        if (bandingkan(kurang, '0') > 0) expect(pilihan.every((p) => bandingkan(p.jumlah, lot.find((x) => x.lot_id === p.lot_id)!.saldo) === 0)).toBe(true);
      }
    }
    const seri = [{ lot_id: 'b', kedaluwarsa: '2031-04-01', masuk_pada: 'x', saldo: '1' }, { lot_id: 'a', kedaluwarsa: '2031-04-01', masuk_pada: 'x', saldo: '1' }];
    expect(R.pilihLot(seri, '1', '2031-03-25', 'kirim').pilihan[0]!.lot_id).toBe('a');
    const w = R.pilihLot([{ lot_id: 'baik', kedaluwarsa: '2031-04-01', masuk_pada: 'x', saldo: '5' }, { lot_id: 'lewat', kedaluwarsa: '2031-03-20', masuk_pada: 'x', saldo: '5' }], '6', '2031-03-25', 'waste');
    expect(w.pilihan.map((p) => p.lot_id)).toEqual(['lewat', 'baik']);
    // G-S9 di memori: 15/20/30 minta 40 → 15, 20, 5
    const g = R.pilihLot([['A', 5, '15'], ['B', 10, '20'], ['C', 20, '30']].map(([l, h, s]) => ({ lot_id: l as string, kedaluwarsa: tgl(h as number), masuk_pada: 'x', saldo: s as string })), '40', '2031-03-25', 'kirim');
    expect(g.pilihan.map((p) => p.jumlah)).toEqual(['15.000', '20.000', '5.000']);
  });
  it('R5b: Σ = diterapkan, per lot ≤ sisa', () => {
    for (let i = 0; i < 200; i++) {
      const baris = Array.from({ length: bulat(1, 5) }, (_, n) => ({ lot_id: `L${n}`, sisa: des() }));
      const total = baris.reduce((a, b) => tambah(a, b.sisa), '0');
      const dit = bandingkan(des(), total) <= 0 ? des() : total;
      const d = bandingkan(dit, total) <= 0 ? dit : total;
      const hasil = R.bagiTerimaKeLot(baris, d);
      expect(hasil.reduce((a, b) => tambah(a, b.jumlah), '0')).toBe(tambah(d, '0'));
      hasil.forEach((h, n) => expect(bandingkan(h.jumlah, baris[n]!.sisa)).toBeLessThanOrEqual(0));
    }
  });
});

describe('R6-R17', () => {
  it('R6: Σ = asal tepat rupiah; R7: ≤ kedaluwarsa asal; R8: susut ≥ 0', () => {
    for (let i = 0; i < 100; i++) {
      const asal = BigInt(bulat(0, 10_000_000));
      const hasil = Array.from({ length: bulat(1, 4) }, (_, n) => ({ bahan_hasil_id: `H${n}`, porsi: acak() < 0.3 ? null : (acak() * 0.9 + 0.05).toFixed(6) }));
      expect(R.bagiBiayaBreakdown(asal, hasil).reduce((a, b) => a + b, 0n)).toBe(asal);
    }
    expect(R.kedaluwarsaHasil(['2031-03-30', null, '2031-03-28'], '2031-03-25') <= '2031-03-28').toBe(true);
    expect(() => R.susutWajar('10', '11')).toThrow();
    expect(bandingkan(R.susutWajar('10000', '9200').susut, '0')).toBeGreaterThanOrEqual(0);
  });
  it('R9, R10, R15: monoton; R13 ≥ 0; R14 > dikirim_pada; R16 deterministik; R17 lewat bila ≤ tanggal', () => {
    const lv = { tidak: 0, KG: 1, OW: 2 };
    let sebelum = 0;
    for (let n = 0n; n < 3_000_000n; n += 50_000n) {
      const l = lv[R.perluPersetujuan('waste', n, 500_000n)];
      expect(l).toBeGreaterThanOrEqual(sebelum);
      sebelum = l;
      if (R.poPerluOwner(n, 1_000_000n)) expect(R.poPerluOwner(n + 1n, 1_000_000n)).toBe(true);
    }
    for (let i = 0; i < 100; i++) expect(bandingkan(R.saranPo(des(), des(), des(), des()), '0')).toBeGreaterThanOrEqual(0);
    const t = new Date(Date.UTC(2031, 2, 25, 3));
    expect(R.batasWaktuTerima(t).getTime()).toBeGreaterThan(t.getTime());
    expect(R.umurVerifikasi(t, new Date(t.getTime() + 9e7))).toBeGreaterThanOrEqual(R.umurVerifikasi(t, new Date(t.getTime() + 1e7)));
    const dok = [{ jenis: 'b' }, { jenis: 'a' }];
    const mut = [{ jenis_mutasi: 'x', jumlah: '1' }, { jenis_mutasi: 'x', jumlah: '2' }];
    expect(JSON.stringify(R.isiRingkasanHarian('2031-03-25', dok, mut))).toBe(JSON.stringify(R.isiRingkasanHarian('2031-03-25', [...dok].reverse(), [...mut].reverse())));
    expect(R.statusKedaluwarsa('2031-03-25', '2031-03-25')).toBe('lewat');
    expect(R.statusKedaluwarsa(null, '2031-03-25')).toBe('aman');
  });
});
