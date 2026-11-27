/**
 * G-S25: POS pulih mundur (kehilangan dokumen GB dari 6 jenis, epoch penerima naik): rekonsiliasi pengantar
 * mengirim ulang semua nomor di atas `nomor_berurutan`, satu salinan per dokumen.
 * G-S30: POS pulih sebagai PENGIRIM: nomor hilang, epoch naik, `nomor_awal_epoch` baru; intake tidak macet,
 * `nomor_berurutan` maju; nomor dipakai ulang tanpa naik epoch → `nomor_ganda` (GB-RINCI 5.a, 7, 9.2).
 */
import { VERSI_KONTRAK } from '@sti/kontrak-dokumen';
import { nomorTertinggiGb, uuidDet } from './bantu.ts';
import { Catatan, gb, masuk, pos, sql, tunggu, type Lingkungan, type Skenario } from './lingkungan.ts';

const JENIS_KELUAR = ['bahan', 'vendor', 'harga_standar', 'keputusan_permintaan', 'kiriman', 'terima_retur'] as const;

async function semuaDiPos(e: Lingkungan): Promise<{ hilang: number; total: number }> {
  const gbUuid = (await sql<{ u: string }>(e, 'SELECT dokumen_uuid::text u FROM gb.kotak_keluar')).map((r) => r.u);
  const pos_ = new Set(((await pos(e, 'GET', '/dokumen')).json.baris as Array<{ uuid: string }>).map((d) => d.uuid));
  return { hilang: gbUuid.filter((u) => !pos_.has(u)).length, total: gbUuid.length };
}

export const gs25: Skenario = {
  id: 'G-S25',
  judul: 'POS pulih mundur 6 jenis: nomor di atas nomor_berurutan dikirim ulang, satu salinan',
  async jalankan(e: Lingkungan, c: Catatan) {
    // keadaan awal: semua dokumen GB sudah di POS
    await tunggu('semua dokumen GB sudah di POS', async () => (await semuaDiPos(e)).hilang === 0, { batasMs: 30_000 });
    const awal = (await sql<{ n: number }>(e, "SELECT count(*)::int n FROM gb.kotak_keluar WHERE status = 'antre'"))[0]!.n;
    c.sama('awal: kotak_keluar GB tidak ada yang antre', awal, 0);

    const status = (await pos(e, 'GET', '/status')).json;
    const berurutan = status.nomor_diterima.nomor_berurutan as Record<string, number>;
    const jenisAda = JENIS_KELUAR.filter((j) => (berurutan[j] ?? 0) > 0);
    c.sama('POS memegang dokumen keenam jenis GB→POS', jenisAda.length, JENIS_KELUAR.length);
    const simpan = Object.fromEntries(jenisAda.map((j) => [j, Math.max(0, berurutan[j]! - Math.min(3, berurutan[j]!))]));
    const epochSebelum = status.epoch_penerima as number;

    const duplikatSebelum = (status.statistik_terima['200'] as number) ?? 0;
    const pulih = (await pos(e, 'POST', '/pulih-penerima', { simpan })).json as { dibuang: number; epoch_penerima: number };
    c.periksa('POS kehilangan dokumen dan epoch penerima naik', pulih.dibuang >= jenisAda.length && pulih.epoch_penerima === epochSebelum + 1, pulih);
    const hilangGb = (await semuaDiPos(e)).hilang;
    c.periksa('tepat setelah pulih, dokumen GB hilang di POS', hilangGb >= jenisAda.length, { hilangGb });

    // rekonsiliasi pengantar (jeda 3 s [sandbox]) mengembalikan baris ke antre, lalu mengirim ulang
    await tunggu('pengantar mengirim ulang semua nomor yang hilang', async () => (await semuaDiPos(e)).hilang === 0, { batasMs: 40_000, jedaMs: 200 });
    const per = await sql<{ jenis: string; n: number; p: number }>(e, "SELECT jenis, count(*)::int n, count(*) FILTER (WHERE percobaan >= 2)::int p FROM gb.kotak_keluar GROUP BY 1 ORDER BY 1");
    const kirimUlang = per.reduce((a, r) => a + r.p, 0);
    c.periksa('baris yang dikirim ulang sebanyak yang hilang (percobaan ≥ 2)', kirimUlang >= hilangGb, { kirimUlang, hilangGb });
    c.periksa('tidak ada baris tertahan atau antre sesudahnya', (await sql<{ n: number }>(e, "SELECT count(*)::int n FROM gb.kotak_keluar WHERE status <> 'terkirim'"))[0]!.n === 0);
    const ep = await sql<{ epoch: number }>(e, "SELECT epoch::int FROM gb.epoch_penerima WHERE mitra = 'pos'");
    c.sama('GB mencatat epoch penerima baru', ep[0]?.epoch, pulih.epoch_penerima);

    // satu salinan per dokumen di POS (penyimpanan per uuid): jumlah = jumlah baris keluar GB (+ dokumen uji kontrak bila ada)
    const salinan = ((await pos(e, 'GET', '/dokumen')).json.baris as Array<{ uuid: string }>);
    const unik = new Set(salinan.map((d) => d.uuid)).size;
    c.sama('POS menyimpan satu salinan per uuid', unik, salinan.length);
    const statistikSesudah = ((await pos(e, 'GET', '/status')).json.statistik_terima['200'] as number) ?? 0;
    c.periksa('jawaban 200 bertambah sebanyak pengiriman ulang', statistikSesudah - duplikatSebelum >= hilangGb, { tambahan: statistikSesudah - duplikatSebelum });
    c.ringkas.jenis_dipulihkan = jenisAda;
    c.ringkas.simpan = simpan;
  },
};

export const gs30: Skenario = {
  id: 'G-S30',
  judul: 'POS pulih sebagai pengirim: nomor hilang, epoch naik, nomor_awal_epoch; pemakaian ulang nomor → nomor_ganda',
  async jalankan(e: Lingkungan, c: Catatan) {
    const kg = await masuk(e, 'kg1');
    await pos(e, 'POST', '/jaringan', { putus: false });
    const kirimSatu = async (nama: string) => {
      const r = await pos(e, 'POST', '/usulan', { outlet_id: 'OUT-P', tipe: 'bahan', usulan: { nama }, alasan: 'G-S30', kirim: true });
      return { nomor: r.json.nomor as number, uuid: r.json.uuid as string, status: r.json.respons?.status as number, epoch: r.json.epoch as number };
    };

    // 1. empat dokumen biasa (epoch lama)
    const a = [];
    for (let i = 0; i < 4; i++) a.push(await kirimSatu(`G-S30 biasa ${i}`));
    c.periksa('4 dokumen biasa diterima (200)', a.every((x) => x.status === 200), a);
    const akhirLama = a[a.length - 1]!.nomor;
    const epochLama = a[0]!.epoch;

    // 2. lima dokumen dibuat tetapi jaringan putus; POS rusak sebelum sempat mengirim
    await pos(e, 'POST', '/jaringan', { putus: true });
    const hilang: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await pos(e, 'POST', '/usulan', { outlet_id: 'OUT-P', tipe: 'bahan', usulan: { nama: `G-S30 hilang ${i}` }, alasan: 'G-S30' });
      hilang.push(r.json.nomor);
    }
    c.sama('lima nomor hilang berurutan sesudah dokumen terakhir', hilang, [1, 2, 3, 4, 5].map((i) => akhirLama + i));
    const terakhirHilang = hilang[hilang.length - 1]!;
    const tertinggiSebelum = (await nomorTertinggiGb(e))['usulan_data'];
    c.sama('GB tidak pernah melihat nomor yang hilang', tertinggiSebelum, akhirLama);

    // 3. pulih: epoch naik, penghitung dimajukan melewati nomor yang hilang, nomor_awal_epoch = nomor berikutnya
    await pos(e, 'POST', '/jaringan', { putus: false });
    const pulih = (await pos(e, 'POST', '/pulih-pengirim', { hilang: 5, jenis: ['usulan_data'], tanda_batas: { usulan_data: terakhirHilang } })).json as { epoch: number; nomor_awal_epoch: Record<string, number> };
    c.sama('epoch POS naik satu', pulih.epoch, epochLama + 1);
    c.sama('nomor_awal_epoch usulan_data = nomor sesudah yang hilang', pulih.nomor_awal_epoch.usulan_data, terakhirHilang + 1);

    // 4. dokumen epoch baru diterima; intake tidak macet; nomor_berurutan maju melewati lubang
    const b1 = await kirimSatu('G-S30 epoch baru 1');
    const b2 = await kirimSatu('G-S30 epoch baru 2');
    c.sama('dokumen epoch baru bernomor awal baru', [b1.nomor, b2.nomor], [terakhirHilang + 1, terakhirHilang + 2]);
    c.periksa('intake menerima dokumen epoch baru (200)', b1.status === 200 && b2.status === 200, [b1, b2]);
    const nd = await sql<{ t: number; b: number }>(e, "SELECT nomor_tertinggi::int t, nomor_berurutan::int b FROM gb.nomor_diterima WHERE pengirim = 'pos' AND jenis = 'usulan_data'");
    c.sama('nomor_berurutan maju melewati lubang (tertinggi = berurutan)', nd[0], { t: terakhirHilang + 2, b: terakhirHilang + 2 });
    const em = await sql<{ epoch: number; awal: number }>(e, "SELECT epoch::int, (nomor_awal_epoch ->> 'usulan_data')::int AS awal FROM gb.epoch_mitra WHERE mitra = 'pos'");
    c.sama('GB mengamati epoch baru dan nomor awalnya', em[0], { epoch: pulih.epoch, awal: terakhirHilang + 1 });

    // 5. perangkat lama memakai ulang nomor yang sudah ada tanpa naik epoch
    const antreanSebelum = (await sql<{ n: number }>(e, "SELECT count(*)::int n FROM gb.pekerjaan WHERE jenis = 'antrean_kg' AND isi::text LIKE '%nomor_ganda%'"))[0]!.n;
    const ganda = {
      uuid: uuidDet('G-S30', e.benih, a[2]!.uuid, 'ganda'), jenis: 'usulan_data', nomor: a[2]!.nomor, pengirim: 'pos', epoch_pengirim: epochLama, versi_kontrak: VERSI_KONTRAK,
      dibuat_pada: new Date().toISOString(), tanggal_bisnis: new Date().toISOString().slice(0, 10), membalik_uuid: null,
      isi: { outlet_id: 'OUT-P', tipe: 'bahan', usulan: { nama: 'G-S30 pakai ulang nomor' }, alasan: 'G-S30' },
    };
    const rg = (await pos(e, 'POST', '/mentah', { dokumen: ganda })).json as { status: number; json: { status: string; tanda: string[] } };
    c.periksa('nomor dipakai ulang uuid lain → 200 bertanda nomor_ganda (bukan 500)', rg.status === 200 && rg.json.tanda.includes('nomor_ganda'), rg);
    const antreanSesudah = (await sql<{ n: number }>(e, "SELECT count(*)::int n FROM gb.pekerjaan WHERE jenis = 'antrean_kg' AND isi::text LIKE '%nomor_ganda%'"))[0]!.n;
    c.periksa('masuk antrean KG (nomor_ganda)', antreanSesudah === antreanSebelum + 1, { antreanSebelum, antreanSesudah });
    const kes = await gb(e, kg, 'GET', '/kesehatan/antrean');
    c.periksa('Kesehatan > antrean memuat butir nomor_ganda', kes.status === 200 && JSON.stringify(kes.json).includes('nomor_ganda'));
    const sesudah = (await nomorTertinggiGb(e))['usulan_data'];
    c.sama('nomor tertinggi tidak mundur oleh dokumen ganda', sesudah, terakhirHilang + 2);
    c.ringkas.pola = { hilang: 5, epoch_naik: 1, nomor_awal_relatif: 'terakhir_hilang+1' };
  },
};
