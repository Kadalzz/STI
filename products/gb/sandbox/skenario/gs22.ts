/**
 * G-S22 versi HTTP (GB-RINCI 9.2): banyak dokumen intake × 3 salinan, urutan acak, penerima POS mati di tengah
 * (pengantar GB tertahan lalu pulih) → `kotak_masuk` = dokumen unik, hash emas dan saldo sama untuk dua urutan acak
 * berbeda. Dijalankan dua kali di dua basis data segar (fixture sama) lewat GB asli + POS tiruan di port acak.
 * Jumlah dokumen per jalan: `SANDBOX_G22_N` (bawaan 1000; uji vitest memakai lebih kecil).
 */
import { hashEmas, pelanggaranM1, saldoPerKodeLot, statusKiriman, uuidDet } from './bantu.ts';
import { Catatan, gb, majukanJam, masuk, pos, sql, tidur, tunggu, type Lingkungan, type Skenario } from './lingkungan.ts';

const BAHAN_KIRIMAN: Array<{ bahan: string; jumlah: string }> = [
  { bahan: 'BHN-015', jumlah: '5' }, { bahan: 'BHN-009', jumlah: '300' }, { bahan: 'BHN-013', jumlah: '1000' }, { bahan: 'BHN-026', jumlah: '200' },
];

interface HasilJalan {
  km: { baru: number; menunggu_asal: number };
  dokumenPos: number;
  emas: string;
  saldo: string[];
  status: Array<string | null>;
  posSalinan: number;
  keluarGb: number;
  m1: unknown[];
  mundurPengantar: boolean;
}

async function jalan(e: Lingkungan, c: Catatan, label: string, benihUrutan: number, total: number): Promise<HasilJalan> {
  const kg = await masuk(e, 'kg1');
  const sg = await masuk(e, 'sg1');
  const ap = await masuk(e, 'ap1');
  const kmAwal = (await sql<{ n: number }>(e, "SELECT count(*)::int n FROM gb.kotak_masuk WHERE pengirim = 'pos'"))[0]!.n;

  // ---- 4 kiriman GB (permintaan POS → keputusan → kiriman), semuanya diantar ke POS ----
  const kiriman: Array<{ uuid: string; terima: string | null }> = [];
  for (const [i, b] of BAHAN_KIRIMAN.entries()) {
    const p = await pos(e, 'POST', '/permintaan', { outlet_id: 'OUT-P', item: [{ bahan_id: b.bahan, jumlah: b.jumlah }], kirim: true });
    const kp = uuidDet('GS22', e.benih, i, 'keputusan');
    const ki = uuidDet('GS22', e.benih, i, 'kiriman');
    const r1 = await gb(e, kg, 'POST', '/keputusan', { uuid: kp, permintaan_uuid: p.json.uuid, item: [{ permintaan_baris: 1, jumlah_kirim: b.jumlah }] });
    const r2 = await gb(e, sg, 'POST', '/kiriman', { uuid: ki, keputusan_uuid: kp, item: [{ keputusan_baris: 1, jumlah: b.jumlah }] });
    c.periksa(`${label}: kiriman ${i + 1} dibuat (201, 201)`, r1.status === 201 && r2.status === 201, [r1.json, r2.json]);
    kiriman.push({ uuid: ki, terima: null });
  }
  await tunggu(`${label}: 4 kiriman sampai di POS`, async () =>
    ((await pos(e, 'GET', '/kiriman')).json.baris as Array<{ uuid: string }>).filter((k) => kiriman.some((x) => x.uuid === k.uuid)).length === 4, { batasMs: 30_000 });

  // ---- dokumen POS: dibuat di kotak keluar (belum dikirim) ----
  const sisa = total - 4 - 6;
  const jumlah = { permintaan: Math.floor(sisa * 0.6), retur: Math.floor(sisa * 0.2), usulan: Math.floor(sisa * 0.15) };
  const outlet = sisa - jumlah.permintaan - jumlah.retur - jumlah.usulan;
  for (let i = 0; i < jumlah.permintaan; i++) {
    await pos(e, 'POST', '/permintaan', { outlet_id: i % 2 ? 'OUT-2' : 'OUT-3', item: [{ bahan_id: `BHN-0${10 + (i % 12)}`, jumlah: String((i % 9) + 1), satuan_id: 'g' }] });
  }
  for (let i = 0; i < jumlah.retur; i++) {
    await pos(e, 'POST', '/retur', { outlet_id: 'OUT-3', alasan: 'berlebih', item: [{ bahan_id: 'BHN-004', jumlah: String((i % 5) + 1) }] });
  }
  for (let i = 0; i < jumlah.usulan; i++) {
    await pos(e, 'POST', '/usulan', { outlet_id: 'OUT-P', tipe: 'bahan', usulan: { nama: `usulan ${i}` }, alasan: 'G-S22' });
  }
  for (let i = 0; i < outlet; i++) {
    await pos(e, 'POST', '/outlet', { outlet_id: `OUT-G22-${i}`, nama: `Outlet G22 ${i}` });
  }
  const terima: string[] = [];
  for (const k of kiriman) {
    const t = await pos(e, 'POST', '/terima', { kiriman_uuid: k.uuid, penuh: true });
    terima.push(t.json.uuid);
  }
  for (const [i, t] of terima.entries()) if (i % 2 === 0) await pos(e, 'POST', '/balik', { uuid: t });

  const keluar = (await pos(e, 'GET', '/keluar')).json.baris as Array<{ uuid: string }>;
  const dokumenPos = keluar.length;
  c.periksa(`${label}: kotak keluar POS memuat ${total} dokumen`, dokumenPos === total, { dokumenPos, total });

  // ---- kirim: 3 salinan, urutan acak berbenih, serentak; penerima POS (arah GB→POS) mati di tengah ----
  const kirimJanji = pos(e, 'POST', '/kirim', { salinan: 3, urutan: 'acak', benih: benihUrutan, paralel: 4 }, 600_000);
  const hitungMasuk = async () => (await sql<{ n: number }>(e, "SELECT count(*)::int n FROM gb.audit_log WHERE aksi LIKE 'intake.%' AND hasil = 'diizinkan'"))[0]!.n;
  const dasar = await hitungMasuk();
  await tunggu(`${label}: sepertiga permintaan sudah masuk`, async () => (await hitungMasuk()) - dasar >= Math.floor(dokumenPos), { batasMs: 300_000, jedaMs: 50 });
  await pos(e, 'POST', '/gangguan', { jenis: 'status', status: 503 });
  for (const [j, bahan] of ['BHN-001', 'BHN-002'].entries()) {
    const r = await gb(e, ap, 'POST', '/harga-standar', { uuid: uuidDet('GS22', e.benih, j, 'harga'), bahan_id: bahan, berlaku_sejak: '2031-03-28T00:00:00Z', harga_rp: String(20 + j) });
    c.periksa(`${label}: harga standar ${j + 1} dibuat selama POS mati (201)`, r.status === 201, r.json);
  }
  await tidur(1500);
  const antreSaatMati = (await sql<{ n: number }>(e, "SELECT count(*)::int n FROM gb.kotak_keluar WHERE status = 'antre'"))[0]!.n;
  c.periksa(`${label}: pengantar tertahan selagi POS mati (kotak_keluar antre > 0)`, antreSaatMati > 0, { antreSaatMati });
  await pos(e, 'POST', '/gangguan', { reset: true });
  const kirim = (await kirimJanji).json;
  c.periksa(`${label}: seluruh kotak keluar POS terkirim`, kirim.antre === 0, kirim);

  // jeda ulang pengantar lewat: majukan jam sampai antrean GB kosong
  await tunggu(`${label}: kotak_keluar GB kosong`, async () => {
    await majukanJam(e, 10 * 60_000);
    return (await sql<{ n: number }>(e, "SELECT count(*)::int n FROM gb.kotak_keluar WHERE status = 'antre'"))[0]!.n === 0;
  }, { batasMs: 60_000, jedaMs: 400 });

  const sesudah = (await sql<{ n: number; m: number }>(e,
    "SELECT count(*)::int n, count(*) FILTER (WHERE status = 'menunggu_asal')::int m FROM gb.kotak_masuk WHERE pengirim = 'pos'"))[0]!;
  const hasil: HasilJalan = {
    km: { baru: sesudah.n - kmAwal, menunggu_asal: sesudah.m },
    dokumenPos,
    emas: await hashEmas(e),
    saldo: await saldoPerKodeLot(e),
    status: await Promise.all(kiriman.map((k) => statusKiriman(e, kg, k.uuid))),
    posSalinan: ((await pos(e, 'GET', '/status')).json.diterima_dari_gb as number),
    keluarGb: (await sql<{ n: number }>(e, 'SELECT count(*)::int n FROM gb.kotak_keluar'))[0]!.n,
    m1: await pelanggaranM1(e),
    mundurPengantar: antreSaatMati > 0,
  };
  c.sama(`${label}: kotak_masuk baru = dokumen unik POS (tanpa ganda)`, hasil.km, { baru: dokumenPos, menunggu_asal: 0 });
  c.sama(`${label}: salinan POS (dokumen GB) = baris kotak_keluar GB (satu salinan per dokumen)`, hasil.posSalinan, hasil.keluarGb);
  c.sama(`${label}: M1 tanpa pelanggaran`, hasil.m1, []);
  c.sama(`${label}: status kiriman setelah terima dan pembalik`, hasil.status, ['Dikirim', 'Diterima', 'Dikirim', 'Diterima']);
  return hasil;
}

export function buatGs22(total = Number(process.env.SANDBOX_G22_N ?? 1000)): Skenario {
  return {
    id: 'G-S22',
    judul: `G-S22 versi HTTP: ${total} dokumen × 3 salinan, urutan acak, penerima POS mati di tengah; dua urutan menghasilkan hasil sama`,
    async jalankan(e: Lingkungan, c: Catatan) {
      if (!e.buatLingkungan) throw new Error('G-S22 butuh e.buatLingkungan (dua basis data segar)');
      const hasil: HasilJalan[] = [];
      for (const [label, nama, urutan] of [['jalan A', 'gs22_a', 7], ['jalan B', 'gs22_b', 424242]] as const) {
        const l = await e.buatLingkungan(nama);
        try {
          hasil.push(await jalan(l.lingkungan, c, label, urutan, total));
        } finally {
          await l.tutup();
        }
      }
      const [x, y] = hasil as [HasilJalan, HasilJalan];
      c.sama('hash emas buku mutasi sama untuk dua urutan acak', y.emas, x.emas);
      c.sama('saldo per kode lot sama', y.saldo, x.saldo);
      c.sama('kotak_masuk (baru, menunggu_asal) sama', y.km, x.km);
      c.sama('status kiriman sama', y.status, x.status);
      c.ringkas.dokumen_unik = x.dokumenPos;
      c.ringkas.salinan_per_dokumen = 3;
      c.ringkas.hash_emas = x.emas;
      c.ringkas.kotak_masuk_baru = x.km.baru;
    },
  };
}

export const gs22 = buatGs22();
