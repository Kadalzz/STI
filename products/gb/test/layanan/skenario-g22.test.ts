/**
 * G-S22 (GB.md 8(c)): dokumen intake campuran jenis, masing-masing berulang, urutan acak,
 * pengantar dimatikan di tengah. Pembanding = jalan bersih (tiap dokumen sekali, urutan
 * alami: asal sebelum pembalik, tanpa pengantar mati), bukan jalan acak lain, sehingga
 * dokumen hilang atau ganda yang konsisten di kedua jalan acak tetap terdeteksi.
 */
import { describe, expect, it } from 'vitest';
import { intake } from '../../src/layanan/intake.ts';
import { jalankanPengantar } from '../../src/layanan/jalur.ts';
import { alur, fotoSaldo, hitungBaris } from './alur.ts';
import { PosTiruan, badanPos, hashEmas, penghitung, periksaM1, siapkan, status } from './bantu.ts';

/** Tiap dokumen POS: nomor dan label tetap agar uuid sama di kedua jalan. */
async function jalan(mode: 'bersih' | 'kacau') {
  const e = await siapkan();
  try {
    const a = alur(e, 5000);
    const k1 = await a.kirimPenuh('BHN-015', '5', 'pcs');
    const k2 = await a.kirimPenuh('BHN-009', '300', 'g');
    const k3 = await a.kirimPenuh('BHN-013', '1', 'dus');
    const pos = new PosTiruan(await penghitung(e.db));
    const docs: Array<ReturnType<typeof badanPos>> = [];
    for (let i = 0; i < 6; i++) {
      docs.push(badanPos('permintaan', 7000 + i, { outlet_id: 'OUT-2', item: [{ bahan_id: 'BHN-004', bahan_versi: 1, jumlah: String(i + 1), satuan_id: 'g' }] },
        { label: `g22-p${i}`, tanggal: i % 3 === 0 ? '2031-03-24' : '2031-03-25' }));
    }
    for (let i = 0; i < 2; i++) {
      docs.push(badanPos('retur', 7100 + i, { outlet_id: 'OUT-3', alasan: 'berlebih', kiriman_uuid: null, item: [{ bahan_id: 'BHN-004', lot_id: null, kedaluwarsa: null, jumlah: String(i + 1), satuan_id: 'g' }] }, { label: `g22-r${i}` }));
      docs.push(badanPos('usulan_data', 7200 + i, { outlet_id: 'OUT-P', tipe: 'bahan', usulan: { nama: `u${i}` }, alasan: 'x' }, { label: `g22-u${i}` }));
    }
    docs.push(badanPos('outlet', 7300, { outlet_id: 'OUT-5', versi: 1, nama: 'Lima', badan_usaha: 'BU-1', alamat_kirim: 'z', aktif: true }, { label: 'g22-o' }));
    const t1 = a.terima(k1.kiriman, [['BHN-015', '5', 'pcs']], { label: 'g22-t1' });
    const t2 = a.terima(k2.kiriman, [['BHN-009', '300', 'g']], { label: 'g22-t2' });
    const t3 = a.terima(k3.kiriman, [['BHN-013', '1', 'dus']], { label: 'g22-t3' });
    const balik = badanPos('terima_kiriman', 7400, { kiriman_uuid: k1.kiriman, outlet_id: 'OUT-P' }, { label: 'g22-balik', membalik: t1.uuid });
    docs.push(t1, t2, t3, balik);

    let antre = docs;
    if (mode === 'kacau') {
      antre = docs.flatMap((d) => [d, d, d]);
      let seed = 20240607;
      const acak = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
      for (let i = antre.length - 1; i > 0; i--) {
        const j = Math.floor(acak() * (i + 1));
        [antre[i], antre[j]] = [antre[j]!, antre[i]!];
      }
    }
    for (const [i, d] of antre.entries()) {
      pos.mati = mode === 'kacau' && i > antre.length / 3 && i < (2 * antre.length) / 3; // pengantar mati di tengah
      if (i % 7 === 0) await jalankanPengantar(e.k, pos);
      await intake(e.k, { pengirim: 'pos', badan: d });
    }
    pos.mati = false;
    e.setJam('2031-03-25T20:00:00.000Z');
    await jalankanPengantar(e.k, pos);
    await jalankanPengantar(e.k, pos);
    await periksaM1(e.db);
    return {
      unik: docs.length + 3, // + 3 permintaan awal dari kirimPenuh
      masuk: await hitungBaris(e, 'SELECT count(*) n FROM gb.kotak_masuk'),
      menunggu: await hitungBaris(e, "SELECT count(*) n FROM gb.kotak_masuk WHERE status = 'menunggu_asal'"),
      emas: await hashEmas(e.db),
      saldo: await fotoSaldo(e),
      status: await Promise.all([k1, k2, k3].map((k) => status(e.db, k.kiriman))),
      keluar: await hitungBaris(e, 'SELECT count(*) n FROM gb.kotak_keluar'),
      terkirim: await hitungBaris(e, "SELECT count(*) n FROM gb.kotak_keluar WHERE status = 'terkirim'"),
      salinan: pos.salinan.size,
    };
  } finally {
    await e.tutup();
  }
}

describe('G-S22: dokumen berulang, urutan acak, pengantar mati di tengah', () => {
  it('G-S22: kotak_masuk = jumlah dokumen unik; saldo, hash emas, status sama dengan jalan bersih; POS satu salinan per dokumen', async () => {
    const bersih = await jalan('bersih');
    const kacau = await jalan('kacau');
    expect(bersih.masuk).toBe(bersih.unik);
    expect(kacau.masuk).toBe(kacau.unik);
    expect(kacau.menunggu).toBe(0);
    expect(kacau.saldo).toEqual(bersih.saldo);
    expect(kacau.emas).toBe(bersih.emas);
    expect(kacau.status).toEqual(bersih.status);
    expect(bersih.status).toEqual(['Dikirim', 'Diterima', 'Diterima']); // pembalik membatalkan terima k1
    expect(kacau.keluar).toBe(bersih.keluar);
    expect(kacau.terkirim).toBe(kacau.keluar);
    expect(kacau.salinan).toBe(kacau.keluar);
  }, 120_000);
});
