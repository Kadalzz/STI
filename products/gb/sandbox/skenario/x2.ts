/**
 * X2: tablet putus-sambung 2 jam (jam disimulasikan), dokumen dikirim 3x dalam urutan acak (SANDBOX 4, X2).
 * Diperiksa: kotak_masuk unik per (pengirim, uuid), nomor tanpa bolong per jenis, tidak ada 5xx, digest dokumen
 * sisi POS = sisi GB, hash emas buku mutasi tidak berubah (jenis intake ini tanpa mutasi di GB).
 */
import { digestGb, digestPos, hashEmas } from './bantu.ts';
import { Catatan, majukanJam, pos, sql, type Lingkungan, type Skenario } from './lingkungan.ts';

const JUMLAH = 30;
const MENIT_ANTAR_DOKUMEN = 4; // 30 x 4 menit = 2 jam

export const x2: Skenario = {
  id: 'X2',
  judul: 'Tablet putus-sambung 2 jam; dokumen dikirim 3x urutan acak',
  async jalankan(e: Lingkungan, c: Catatan) {
    const emasSebelum = await hashEmas(e);
    const kmSebelum = (await sql<{ n: number }>(e, "SELECT count(*)::int n FROM gb.kotak_masuk WHERE pengirim = 'pos'"))[0]!.n;
    const auditSebelum = (await sql<{ n: number }>(e, "SELECT count(*)::int n FROM gb.audit_log WHERE aksi LIKE 'intake.%' AND hasil = 'diizinkan'"))[0]!.n;

    await pos(e, 'POST', '/jaringan', { putus: true });
    // id outlet baru dari nomor outlet berikutnya di POS: unik antar pengulangan, sama setelah reset
    let nomorOutlet = (((await pos(e, 'GET', '/status')).json.penghitung as Record<string, number>).outlet ?? 0) + 1;
    const uuids: string[] = [];
    const jenisDibuat = new Set<string>();
    for (let i = 0; i < JUMLAH; i++) {
      await majukanJam(e, MENIT_ANTAR_DOKUMEN * 60_000);
      const bahan = `BHN-0${String(1 + (i % 9)).padStart(2, '0')}`;
      let r;
      switch (i % 4) {
        case 0: r = await pos(e, 'POST', '/permintaan', { outlet_id: 'OUT-P', item: [{ bahan_id: bahan, jumlah: String(10 + i) }], perangkat: 'TAB-1' }); break;
        case 1: r = await pos(e, 'POST', '/retur', { outlet_id: 'OUT-2', alasan: 'berlebih', item: [{ bahan_id: bahan, jumlah: String(1 + i) }], perangkat: 'TAB-2' }); break;
        case 2: r = await pos(e, 'POST', '/usulan', { outlet_id: 'OUT-3', tipe: 'bahan', usulan: { nama: `Bahan usulan X2 ${i}` }, alasan: 'uji X2', perangkat: 'TAB-1' }); break;
        default: r = await pos(e, 'POST', '/outlet', { outlet_id: `OUT-X2-${nomorOutlet++}`, nama: `Outlet X2 ${i}`, perangkat: 'TAB-2' });
      }
      if (r.status !== 200) throw new Error(`pembuatan dokumen ${i} gagal: ${JSON.stringify(r.json)}`);
      uuids.push(r.json.uuid);
      jenisDibuat.add(r.json.jenis);
    }
    const keluar = (await pos(e, 'GET', '/keluar')).json.baris as Array<{ uuid: string; dibuat_pada: string; status: string; jenis: string; nomor: number }>;
    const kita = keluar.filter((b) => uuids.includes(b.uuid));
    const rentang = (Date.parse(kita[kita.length - 1]!.dibuat_pada) - Date.parse(kita[0]!.dibuat_pada)) / 60_000;
    c.periksa('dokumen dibuat sepanjang ~2 jam jam simulasi', rentang >= 110 && rentang <= 130, { menit: rentang });
    c.periksa('semua dokumen masih antre di POS selama putus', kita.length === JUMLAH && kita.every((b) => b.status === 'antre'));

    const tahan = (await pos(e, 'POST', '/kirim', { salinan: 3 })).json;
    c.periksa('kirim saat jaringan putus: tidak ada yang sampai ke GB', tahan.permintaan === 0 && tahan.tertahan >= JUMLAH, tahan);
    const kmTahan = (await sql<{ n: number }>(e, "SELECT count(*)::int n FROM gb.kotak_masuk WHERE pengirim = 'pos'"))[0]!.n;
    c.sama('kotak_masuk GB tidak bertambah selama putus', kmTahan, kmSebelum);

    // tersambung lagi: 3 salinan, urutan acak berbenih, 3 permintaan serentak, tiap ke-7 putus di jaringan
    await pos(e, 'POST', '/jaringan', { putus: false });
    const kirim = (await pos(e, 'POST', '/kirim', { salinan: 3, urutan: 'acak', benih: e.benih, paralel: 3, putus_setiap_ke: 7 })).json;
    c.periksa('semua dokumen akhirnya terkirim (putus-sambung diulang)', kirim.antre === 0, kirim);

    const sesudah = (await pos(e, 'GET', '/keluar')).json.baris as Array<{ uuid: string; status: string; terkirim_kali: number; respons: { status: number } | null }>;
    const milik = sesudah.filter((b) => uuids.includes(b.uuid));
    c.periksa('semua jawaban terakhir 200, tidak ada 5xx', milik.every((b) => b.status === 'terkirim' && b.respons?.status === 200), milik.filter((b) => b.respons?.status !== 200).map((b) => b.respons));
    const totalPermintaan = milik.reduce((a, b) => a + b.terkirim_kali, 0);
    c.periksa('tiap dokumen dikirim lebih dari sekali (salinan)', milik.every((b) => b.terkirim_kali >= 1) && totalPermintaan > JUMLAH, { totalPermintaan });

    const km = await sql<{ n: number; u: number }>(e,
      "SELECT count(*)::int n, count(DISTINCT dokumen_uuid)::int u FROM gb.kotak_masuk WHERE pengirim = 'pos' AND dokumen_uuid = ANY($1)", [uuids]);
    c.sama('kotak_masuk: satu baris per dokumen (unik per pengirim, uuid)', km[0], { n: JUMLAH, u: JUMLAH });
    const dok = await sql<{ n: number }>(e, 'SELECT count(*)::int n FROM gb.dokumen WHERE uuid = ANY($1)', [uuids]);
    c.sama('dokumen GB: tepat satu per uuid', dok[0]!.n, JUMLAH);

    const nomor = await sql<{ jenis: string; t: number; b: number }>(e,
      "SELECT jenis, nomor_tertinggi::int t, nomor_berurutan::int b FROM gb.nomor_diterima WHERE pengirim = 'pos' AND jenis = ANY($1)", [[...jenisDibuat]]);
    c.periksa('nomor tanpa bolong per jenis (berurutan = tertinggi)', nomor.length === jenisDibuat.size && nomor.every((n) => n.t === n.b), nomor);
    const tertinggiPos = Object.fromEntries([...jenisDibuat].map((j) => [j, Math.max(...kita.filter((b) => b.jenis === j).map((b) => b.nomor))]));
    const urut = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
    c.sama('nomor tertinggi di GB = nomor tertinggi di POS', urut(Object.fromEntries(nomor.map((n) => [n.jenis, n.t]))), urut(tertinggiPos));

    const auditSesudah = (await sql<{ n: number }>(e, "SELECT count(*)::int n FROM gb.audit_log WHERE aksi LIKE 'intake.%' AND hasil = 'diizinkan'"))[0]!.n;
    c.sama('permintaan yang sampai ke GB = salinan yang dikirim POS (selebihnya duplikat)', auditSesudah - auditSebelum, totalPermintaan);

    const d1 = await digestGb(e, uuids);
    const d2 = await digestPos(e, uuids);
    c.sama('digest dokumen (jenis, nomor, uuid, hash isi, isi kanonik): GB = POS', d1, d2);
    const emasSesudah = await hashEmas(e);
    c.sama('hash emas buku mutasi tidak berubah (dokumen intake ini tanpa mutasi)', emasSesudah, emasSebelum);

    c.ringkas.dokumen = JUMLAH;
    c.ringkas.digest_dokumen = d1.stabil; // tanpa dibuat_pada (jam nyata ikut hash_isi)
    c.ringkas.hash_emas = emasSesudah;
    c.ringkas.jenis = [...jenisDibuat].sort();
  },
};
