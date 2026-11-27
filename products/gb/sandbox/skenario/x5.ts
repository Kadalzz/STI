/**
 * X5: permintaan POS → keputusan KG → kiriman SG → terima POS penuh; lalu kiriman kedua diterima kurang →
 * "Ada selisih" → verifikasi KG (SANDBOX 4, X5; GB-RINCI 3.3-3.7). Semuanya lewat HTTP: POS tiruan, API web GB,
 * pengantar GB→POS, dan intake POS→GB berjalan nyata di PostgreSQL asli.
 */
import { pelanggaranM1, sisaDp, statusKiriman, uuidDet } from './bantu.ts';
import { Catatan, gb, masuk, pos, sql, tunggu, type Lingkungan, type Skenario } from './lingkungan.ts';

interface AlurKiriman {
  permintaan: string;
  keputusan: string;
  kiriman: string;
}

/** Permintaan dari POS → keputusan penuh (KG) → kiriman penuh (SG); kembalikan uuid-nya dan tunggu kiriman sampai di POS. */
async function alurSampaiKiriman(e: Lingkungan, c: Catatan, kg: string, sg: string, label: string, bahan: string, jumlah: string): Promise<AlurKiriman> {
  const p = await pos(e, 'POST', '/permintaan', { outlet_id: 'OUT-P', item: [{ bahan_id: bahan, jumlah }], kirim: true });
  const permintaan = p.json.uuid as string;
  c.periksa(`${label}: permintaan POS diterima GB (200)`, p.json.respons?.status === 200 && p.json.respons?.status_intake === 'diterima', p.json.respons);

  const keputusan = uuidDet('X5', e.benih, permintaan, 'keputusan');
  const kp = await gb(e, kg, 'POST', '/keputusan', { uuid: keputusan, permintaan_uuid: permintaan, item: [{ permintaan_baris: 1, jumlah_kirim: jumlah }] });
  c.periksa(`${label}: KG memutus permintaan (201)`, kp.status === 201, kp.json);

  await tunggu(`${label}: keputusan sampai di POS`, async () =>
    ((await pos(e, 'GET', '/dokumen?jenis=keputusan_permintaan')).json.baris as Array<{ isi: { permintaan_uuid: string } }>).some((d) => d.isi.permintaan_uuid === permintaan));
  c.periksa(`${label}: keputusan diantar ke POS`, true);

  const kiriman = uuidDet('X5', e.benih, permintaan, 'kiriman');
  const item = [{ keputusan_baris: 1, jumlah }];
  const draf = await gb(e, sg, 'POST', '/kiriman/draf', { uuid: kiriman, keputusan_uuid: keputusan, item });
  c.periksa(`${label}: SG menyiapkan kiriman (draf FEFO)`, draf.status === 200, draf.json);
  const kr = await gb(e, sg, 'POST', '/kiriman', { uuid: kiriman, keputusan_uuid: keputusan, item });
  c.periksa(`${label}: SG mengirim (201)`, kr.status === 201, kr.json);

  const sampai = await tunggu(`${label}: kiriman sampai di POS`, async () =>
    ((await pos(e, 'GET', '/kiriman')).json.baris as Array<{ uuid: string; item: Array<{ dikirim: string; diterima: string }> }>).find((k) => k.uuid === kiriman));
  c.sama(`${label}: kiriman di POS memuat jumlah dikirim`, Number(sampai.item.reduce((a, i) => a + Number(i.dikirim), 0)), Number(jumlah));
  c.periksa(`${label}: status GB Dikirim`, (await statusKiriman(e, kg, kiriman)) === 'Dikirim');
  return { permintaan, keputusan, kiriman };
}

export const x5: Skenario = {
  id: 'X5',
  judul: 'Permintaan POS → keputusan → kiriman → terima penuh; kiriman kedua diterima kurang → selisih → verifikasi',
  async jalankan(e: Lingkungan, c: Catatan) {
    const kg = await masuk(e, 'kg1');
    const sg = await masuk(e, 'sg1');

    // ---- 1. terima penuh ----
    const a = await alurSampaiKiriman(e, c, kg, sg, 'kiriman 1', 'BHN-001', '2000');
    const t1 = await pos(e, 'POST', '/terima', { kiriman_uuid: a.kiriman, penuh: true, kirim: true });
    c.periksa('kiriman 1: POS menerima penuh, GB menjawab diterima', t1.json.respons?.status === 200 && t1.json.respons?.status_intake === 'diterima', t1.json.respons);
    c.sama('kiriman 1: status GB Diterima', await statusKiriman(e, kg, a.kiriman), 'Diterima');
    c.sama('kiriman 1: sisa dalam_perjalanan 0 (M8)', await sisaDp(e, a.kiriman), 0);

    // ---- 2. terima kurang → Ada selisih → verifikasi ----
    const b = await alurSampaiKiriman(e, c, kg, sg, 'kiriman 2', 'BHN-001', '1000');
    const t2 = await pos(e, 'POST', '/terima', { kiriman_uuid: b.kiriman, persen: 80, kirim: true });
    c.periksa('kiriman 2: POS menerima 80%, GB menjawab diterima', t2.json.respons?.status === 200, t2.json.respons);
    c.sama('kiriman 2: status GB Ada selisih', await statusKiriman(e, kg, b.kiriman), 'Ada selisih');
    c.sama('kiriman 2: sisa dalam_perjalanan 200 g', await sisaDp(e, b.kiriman), 200);

    const sisa = await sql<{ lot_id: string; bahan_id: string; sisa: string }>(e, 'SELECT lot_id::text, bahan_id, sisa::text FROM gb.sisa_dp WHERE kiriman_uuid = $1 AND sisa > 0 ORDER BY lot_id', [b.kiriman]);
    const ver = await gb(e, kg, 'POST', '/verifikasi-selisih', {
      uuid: uuidDet('X5', e.benih, b.permintaan, 'verifikasi'), kiriman_uuid: b.kiriman,
      item: sisa.map((s) => ({ bahan_id: s.bahan_id, lot_id: s.lot_id, hasil: 'tulis_lepas', alasan: 'hilang di jalan (sandbox X5)' })),
    });
    c.periksa('kiriman 2: KG memverifikasi selisih (tulis lepas, 201)', ver.status === 201, ver.json);
    c.sama('kiriman 2: status GB Terverifikasi', await statusKiriman(e, kg, b.kiriman), 'Terverifikasi');
    c.sama('kiriman 2: sisa dalam_perjalanan 0 setelah verifikasi (M8)', await sisaDp(e, b.kiriman), 0);
    const pen = await sql<{ n: number; j: string }>(e, "SELECT count(*)::int n, coalesce(sum(jumlah), 0)::text j FROM gb.buku_mutasi WHERE jenis_mutasi = 'penyesuaian' AND lokasi_id = 'DP' AND kiriman_uuid = $1", [b.kiriman]);
    c.sama('kiriman 2: penyesuaian −200 g di lokasi DP', Number(pen[0]!.j), -200);

    c.sama('M1: saldo_lot = Σ buku_mutasi (tidak ada pelanggaran)', await pelanggaranM1(e), []);
    c.ringkas.status_akhir = [await statusKiriman(e, kg, a.kiriman), await statusKiriman(e, kg, b.kiriman)];
    c.ringkas.selisih_g = 200;
  },
};
