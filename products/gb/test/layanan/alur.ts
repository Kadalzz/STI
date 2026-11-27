/**
 * Pembantu alur POS tiruan → keputusan → kiriman → terima untuk uji skenario G-S*
 * (pola sama dengan distribusi.test.ts, tetapi dapat dipakai ulang per lingkungan).
 */
import { kirim, putusPermintaan } from '../../src/layanan/distribusi.ts';
import { intake } from '../../src/layanan/intake.ts';
import { badanPos, uuidBaru, type Lingkungan } from './bantu.ts';

export type ButirMinta = [bahan: string, jumlah: string, satuan: string];

export function alur(e: Lingkungan, nomorAwal = 1000) {
  let nomor = nomorAwal;
  const berikut = () => ++nomor;

  async function permintaan(item: ButirMinta[], o: { outlet?: string; tanggal?: string } = {}): Promise<string> {
    const b = badanPos('permintaan', berikut(), {
      outlet_id: o.outlet ?? 'OUT-P', item: item.map(([bahan_id, jumlah, satuan_id]) => ({ bahan_id, bahan_versi: 1, jumlah, satuan_id })),
    }, { tanggal: o.tanggal });
    await intake(e.k, { pengirim: 'pos', badan: b });
    return b.uuid;
  }

  async function putus(p: string, jumlah: string[], alasan?: string, oleh = 'kg1'): Promise<string> {
    const u = uuidBaru('kp');
    await putusPermintaan(e.k, { uuid: u, oleh, permintaan_uuid: p, item: jumlah.map((j, i) => ({ permintaan_baris: i + 1, jumlah_kirim: j, alasan: alasan ?? null })) });
    return u;
  }

  async function kirimSemua(kp: string, jumlah: string[]) {
    const u = uuidBaru('ki');
    return kirim(e.k, { uuid: u, oleh: 'sg1', keputusan_uuid: kp, item: jumlah.map((j, i) => ({ keputusan_baris: i + 1, jumlah: j })) });
  }

  /** Permintaan → keputusan penuh → kiriman penuh; jumlah dalam satuan dasar. */
  async function kirimPenuh(bahan: string, jumlah: string, satuan: string) {
    const p = await permintaan([[bahan, jumlah, satuan]]);
    const dasar = (await e.db.query<{ j: string }>('SELECT jumlah_dasar::text j FROM gb.permintaan_item WHERE dokumen_uuid = $1', [p])).rows[0]!.j;
    const kp = await putus(p, [dasar]);
    const k = await kirimSemua(kp, [dasar]);
    return { permintaan: p, keputusan: kp, kiriman: k.uuid, dasar };
  }

  function terima(kiriman: string, item: Array<[bahan: string, jumlah: string, satuan: string]>, o: { diterima_pada?: string; tanggal?: string; label?: string } = {}) {
    return badanPos('terima_kiriman', berikut(), {
      kiriman_uuid: kiriman, outlet_id: 'OUT-P', diterima_pada: o.diterima_pada ?? '2031-03-25T05:00:00.000Z',
      item: item.map(([bahan_id, j, satuan_id]) => ({ bahan_id, bahan_versi: 1, jumlah_diterima: j, satuan_id })),
    }, { tanggal: o.tanggal, label: o.label });
  }

  async function sisaDp(kiriman: string): Promise<string> {
    return (await e.db.query<{ s: string }>('SELECT coalesce(sum(sisa), 0)::numeric(18,3)::text s FROM gb.sisa_dp WHERE kiriman_uuid = $1', [kiriman])).rows[0]!.s;
  }

  return { permintaan, putus, kirimSemua, kirimPenuh, terima, sisaDp, berikut };
}

/** Salinan seluruh saldo lot (lokasi, lot, jumlah) untuk membandingkan "tidak ada perubahan". */
export async function fotoSaldo(e: Lingkungan): Promise<unknown[]> {
  return (await e.db.query('SELECT lokasi_id, lot_id::text, jumlah::text FROM gb.saldo_lot ORDER BY 1, 2')).rows;
}

export async function hitungBaris(e: Lingkungan, sql: string, param: unknown[] = []): Promise<number> {
  return Number((await e.db.query<{ n: string }>(sql, param)).rows[0]!.n);
}
