/**
 * Gangguan pengantar GB→POS (GB-RINCI 5.b, 7): POS menjawab 5xx / tidak menjawab (timeout) / 401 / 422, lalu pulih.
 * Diperiksa: percobaan dan jeda ulang membesar (backoff), baris tetap antre dan terkirim persis sekali saat
 * POS pulih, alarm konfigurasi untuk 401 (dan selesai sendiri), umur antrean > 15 menit merah di Kesehatan,
 * 422 → ditahan (alarm) lalu "coba lagi" dari web. Jam GB dimajukan agar jeda ulang tidak harus ditunggu.
 */
import { jamGb, Catatan, gb, majukanJam, masuk, pos, sql, tunggu, type Lingkungan, type Skenario } from './lingkungan.ts';
import { uuidDet } from './bantu.ts';

interface BarisKeluar {
  id: number;
  status: string;
  percobaan: number;
  galat_terakhir: string | null;
  coba_lagi_pada: Date;
}

async function baris(e: Lingkungan, uuid: string): Promise<BarisKeluar> {
  const r = await sql<BarisKeluar>(e, 'SELECT id::int, status, percobaan, galat_terakhir, coba_lagi_pada FROM gb.kotak_keluar WHERE dokumen_uuid = $1', [uuid]);
  if (!r[0]) throw new Error(`kotak_keluar untuk ${uuid} belum ada`);
  return r[0];
}

export const gangguan: Skenario = {
  id: 'GANGGUAN-PENGANTAR',
  judul: 'Gangguan pengantar: POS 5xx, timeout, 401, 422 → retry berjeda naik, alarm Kesehatan, pulih tepat sekali',
  async jalankan(e: Lingkungan, c: Catatan) {
    const ap = await masuk(e, 'ap1');
    const kg = await masuk(e, 'kg1');
    await pos(e, 'POST', '/gangguan', { reset: true });
    await tunggu('antrean keluar kosong sebelum mulai', async () => (await sql<{ n: number }>(e, "SELECT count(*)::int n FROM gb.kotak_keluar WHERE status <> 'terkirim'"))[0]!.n === 0, { batasMs: 30_000 });

    const nomor = (await sql<{ n: number }>(e, "SELECT count(*)::int n FROM gb.dokumen WHERE jenis = 'harga_standar'"))[0]!.n;
    const buatHarga = async (label: string) => {
      const uuid = uuidDet('GANGGUAN', e.benih, label, nomor);
      const r = await gb(e, ap, 'POST', '/harga-standar', { uuid, bahan_id: 'BHN-001', berlaku_sejak: `2031-05-${String(1 + (nomor % 27)).padStart(2, '0')}T00:00:00Z`, harga_rp: String(50 + nomor) });
      if (r.status !== 201) throw new Error(`harga standar gagal: ${JSON.stringify(r.json)}`);
      return uuid;
    };
    const diPos = async (uuid: string) => ((await pos(e, 'GET', '/dokumen?jenis=harga_standar')).json.baris as Array<{ uuid: string }>).filter((d) => d.uuid === uuid).length;

    // ---- 1. POS menjawab 503: backoff ----
    await pos(e, 'POST', '/gangguan', { jenis: 'status', status: 503 });
    const a = await buatHarga('a');
    let b = await tunggu('percobaan pertama gagal 503', async () => { const r = await baris(e, a); return r.percobaan >= 1 && r.galat_terakhir === 'HTTP 503' ? r : null; });
    c.sama('503: baris tetap antre dan galat tercatat', [b.status, b.galat_terakhir], ['antre', 'HTTP 503']);
    const jeda: number[] = [];
    for (let i = 0; i < 6; i++) {
      const delta = b.coba_lagi_pada.getTime() - (await jamGb(e)).getTime();
      jeda.push(Math.round(delta));
      const sebelum = b.percobaan;
      await majukanJam(e, Math.max(0, delta) + 500);
      b = await tunggu(`percobaan ke-${sebelum + 1}`, async () => { const r = await baris(e, a); return r.percobaan > sebelum ? r : null; }, { batasMs: 15_000 });
    }
    c.periksa('jeda ulang membesar (kira-kira berlipat) dan dibatasi', jeda[5]! > jeda[0]! * 8 && jeda.every((j) => j <= 360_000 + 2000), { jeda_ms: jeda });
    c.periksa('di POS dokumen belum ada selama 503', (await diPos(a)) === 0);

    // ---- 2. umur antrean > 15 menit: merah di Kesehatan ----
    await majukanJam(e, 20 * 60_000);
    const alarm1 = (await gb(e, kg, 'GET', '/kesehatan/alarm')).json.alarm as Array<{ sumber: string; merah: boolean }>;
    c.periksa('antrean keluar > 15 menit → alarm merah kotak_keluar_antre_lama', alarm1.some((x) => x.sumber === 'kotak_keluar_antre_lama' && x.merah), alarm1);
    const kot = (await gb(e, kg, 'GET', '/kesehatan/kotak-keluar')).json;
    c.periksa('Kesehatan > kotak keluar: umur antre tertua > 15 menit', kot.umur_antre_tertua_detik > 15 * 60, kot.umur_antre_tertua_detik);

    // ---- 3. POS tidak menjawab: timeout ----
    await pos(e, 'POST', '/gangguan', { jenis: 'timeout' });
    await majukanJam(e, 10 * 60_000);
    b = await tunggu('galat timeout tercatat', async () => { const r = await baris(e, a); return r.galat_terakhir === 'HTTP 599' ? r : null; }, { batasMs: 20_000 });
    c.sama('timeout: tetap antre, galat HTTP 599 (tidak ada jawaban)', [b.status, b.galat_terakhir], ['antre', 'HTTP 599']);

    // ---- 4. 401: alarm konfigurasi ----
    await pos(e, 'POST', '/gangguan', { jenis: 'status', status: 401 });
    await majukanJam(e, 10 * 60_000);
    b = await tunggu('galat konfigurasi 401', async () => { const r = await baris(e, a); return r.galat_terakhir === 'konfigurasi HTTP 401' ? r : null; }, { batasMs: 20_000 });
    c.sama('401: tetap antre dan bertanda konfigurasi', [b.status, b.galat_terakhir], ['antre', 'konfigurasi HTTP 401']);
    const alarm2 = (await gb(e, kg, 'GET', '/kesehatan/alarm')).json.alarm as Array<{ sumber: string }>;
    c.periksa('401: alarm pengantar_konfigurasi muncul', alarm2.some((x) => x.sumber === 'pengantar_konfigurasi'), alarm2);

    // ---- 5. pulih: terkirim persis sekali, alarm selesai ----
    await pos(e, 'POST', '/gangguan', { reset: true });
    await tunggu('terkirim setelah POS pulih', async () => {
      await majukanJam(e, 10 * 60_000);
      return (await baris(e, a)).status === 'terkirim';
    }, { batasMs: 60_000, jedaMs: 500 });
    c.sama('di POS tepat satu salinan', await diPos(a), 1);
    const alarm3 = (await gb(e, kg, 'GET', '/kesehatan/alarm')).json.alarm as Array<{ sumber: string }>;
    c.periksa('alarm konfigurasi dan antrean lama selesai sendiri', !alarm3.some((x) => ['pengantar_konfigurasi', 'kotak_keluar_antre_lama'].includes(x.sumber)), alarm3);

    // ---- 6. 422: ditahan, alarm, coba lagi dari web ----
    await pos(e, 'POST', '/gangguan', { jenis: 'status', status: 422, sisa: 1, jalur: 'dokumen' });
    const d = await buatHarga('d');
    const ditahan = await tunggu('baris ditahan karena 422', async () => { const r = await baris(e, d); return r.status === 'ditahan' ? r : null; });
    c.sama('422: ditahan dengan galat HTTP 422', ditahan.galat_terakhir, 'HTTP 422');
    const alarm4 = (await gb(e, kg, 'GET', '/kesehatan/alarm')).json.alarm as Array<{ sumber: string }>;
    c.periksa('422: alarm kotak_keluar_ditahan', alarm4.some((x) => x.sumber === 'kotak_keluar_ditahan'), alarm4);
    const ulang = await gb(e, ap, 'POST', `/kotak-keluar/${ditahan.id}/coba-lagi`, {});
    c.periksa('AP menekan "coba lagi" (200)', ulang.status === 200, ulang.json);
    await tunggu('terkirim setelah coba lagi', async () => (await baris(e, d)).status === 'terkirim', { batasMs: 20_000 });
    c.sama('di POS tepat satu salinan setelah coba lagi', await diPos(d), 1);
    const alarm5 = (await gb(e, kg, 'GET', '/kesehatan/alarm')).json.alarm as Array<{ sumber: string }>;
    c.periksa('alarm ditahan selesai', !alarm5.some((x) => x.sumber === 'kotak_keluar_ditahan'), alarm5);
    c.ringkas.jeda_ulang_naik = true;
    c.ringkas.jumlah_fase = 6;
  },
};
