// @ts-check
/**
 * Dasbor (G1): ringkasan dari data API yang ada, per izin peran: permintaan menunggu ACC,
 * siap dikirim, PO berjalan, stok di bawah par (par_gudang vs saldo GB-01), kedaluwarsa ≤ 7
 * hari, umur antrean keluar. Tidak ada angka karangan: kartu tanpa sumber tidak ditampilkan.
 */
import { diBawahPar } from '../logika/turunan.js';
import { ganti, h } from '../dom.js';
import { blokGalat, kepalaLayar, kosong, lencana, memuat, noDok, tabel } from '../komponen.js';
import { formatAngka } from '../logika/angka.js';
import { denganKueri, jalur } from '../logika/jalur.js';
import { aksesPusat, boleh, lokasiSesi } from '../logika/menu.js';
import { formatDurasi, formatTanggal, formatWaktu, tanggalWib, tingkatAntre } from '../logika/waktu.js';


/** @param {string} tgl @param {number} n */
const tambahHari = (tgl, n) => {
  const d = new Date(`${tgl}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** @param {import('../komponen.js').KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const isi = h('div', { class: 'dasbor' });
  wadah.append(kepalaLayar('Dasbor Gudang Besar', kx.sesi.lokasi_id ? `Lokasi ${kx.sesi.lokasi_id}` : undefined,
    boleh(kx.sesi, 'po.buat') ? h('a', { class: 'tombol tombol-utama', href: '#/po/baru' }, 'Buat PO') : null), isi);
  ganti(isi, memuat());
  await kx.induk.bahan().catch(() => []);
  const hari = tanggalWib(new Date());
  const lok = lokasiSesi(kx.sesi);
  /** @type {(boleh0: boolean, f: () => Promise<any>) => Promise<{ ok: boolean, d?: any, e?: unknown } | null>} */
  const coba = async (boleh0, f) => (boleh0 ? f().then((d) => ({ ok: true, d }), (e) => ({ ok: false, e })) : null);
  const [perm, po, stok, par, kdl, kotak, hariIni] = await Promise.all([
    coba(boleh(kx.sesi, 'permintaan.lihat'), () => kx.api.get(jalur`/permintaan?batas=500`)),
    coba(boleh(kx.sesi, 'po.lihat'), () => kx.api.get(jalur`/po?batas=500`)),
    coba(boleh(kx.sesi, 'stok.lihat'), () => kx.api.get(denganKueri(jalur`/stok/stok`, { lokasi_id: lok }))),
    coba(boleh(kx.sesi, 'induk.lihat'), () => kx.induk.muat('par')),
    coba(boleh(kx.sesi, 'stok.lihat'), () => kx.api.get(denganKueri(jalur`/stok/lot`, { lokasi_id: lok, kedaluwarsa_sampai: tambahHari(hari, 7) }))),
    coba(boleh(kx.sesi, 'kesehatan.lihat') && aksesPusat(kx.sesi), () => kx.api.get(jalur`/kesehatan/kotak-keluar`)),
    coba(boleh(kx.sesi, 'permintaan.lihat'), () => kx.api.get(denganKueri(jalur`/kiriman`, { tanggal: hari, batas: 1000 }))),
  ]);
  /** @type {any[]} */
  const permintaan = perm?.ok ? perm.d.baris ?? [] : [];
  const menunggu = permintaan.filter((p) => p.status === 'Diajukan');
  const bawah = stok?.ok && par?.ok ? diBawahPar(par.d, stok.d.baris ?? [], lok) : null;
  /** @type {any[]} */
  const lotKdl = kdl?.ok ? kdl.d.baris ?? [] : [];
  /** @type {Array<[string, string, string, string?]>} */
  const kpi = [];
  if (perm?.ok) kpi.push(['Menunggu ACC', String(menunggu.length), '#/permintaan'], ['Siap dikirim', String(permintaan.filter((p) => p.status === 'Diputuskan').length), '#/permintaan?status=Diputuskan']);
  if (hariIni?.ok) kpi.push(['Dikirim hari ini', String((hariIni.d.baris ?? []).filter((/** @type {any} */ k) => !k.dibalik).length), '#/kiriman?status=semua']);
  if (po?.ok) kpi.push(['PO berjalan', String((po.d.baris ?? []).filter((/** @type {any} */ p) => ['Disetujui', 'Dikirim ke supplier', 'Diterima sebagian'].includes(p.status)).length), '#/po']);
  if (bawah) kpi.push(['Di bawah par', String(bawah.length), `#/stok?tampil=stok&lokasi_id=${lok}`, bawah.length ? 'peringatan' : undefined]);
  if (kdl?.ok) kpi.push(['Kedaluwarsa ≤ 7 hari', String(lotKdl.length), `#/stok?tampil=lot&lokasi_id=${lok}`, lotKdl.length ? 'peringatan' : undefined]);
  if (kotak?.ok) {
    const umur = kotak.d.umur_antre_tertua_detik;
    kpi.push(['Antrean ke POS', umur === null || umur === undefined ? '0' : formatDurasi(umur), '#/kesehatan', tingkatAntre(umur) === 'merah' ? 'bahaya' : undefined]);
  }
  const galat = [perm, po, stok, par, kdl, kotak, hariIni].filter((x) => x && !x.ok);
  ganti(isi,
    galat.length ? blokGalat(/** @type {any} */ (galat[0]).e, { muatUlang: kx.muatUlang }) : null,
    kpi.length ? h('div', { class: 'kpi-baris' }, kpi.map(([label, angka, href, nada]) => h('a', { class: `kpi${nada ? ` kpi-${nada}` : ''}`, href },
      h('span', { class: 'kpi-label' }, label), h('strong', { class: 'kpi-angka' }, angka)))) : null,
    h('div', { class: 'dasbor-kisi' },
      perm?.ok ? h('section', { class: 'dasbor-utama' }, h('h2', null, 'Permintaan menunggu ACC'), tabel({
        sesi: kx.sesi, keterangan: 'Permintaan menunggu ACC', baris: menunggu.slice(0, 8), kosong: 'Tidak ada permintaan baru',
        kolom: [
          { kunci: 'nomor', judul: 'Nomor', format: (_v, b) => noDok(b) }, { kunci: 'outlet_id', judul: 'Outlet', kelas: 'nowrap' },
          { kunci: 'item', judul: 'Item', angka: true, format: (v) => String((v ?? []).length) },
          { kunci: 'dibuat_pada', judul: 'Diajukan', format: (v) => formatWaktu(v) },
          { kunci: 'tanda', judul: 'Tanda', format: (v) => ((v ?? []).length ? (v ?? []).map((/** @type {string} */ t) => lencana(t.replace(/_/g, ' '), 'peringatan')) : '–') },
        ],
        aksi: (b) => h('a', { class: 'tombol tombol-biasa kecil', href: `#/keputusan/${b.uuid}` }, 'Tinjau'),
      })) : null,
      h('aside', { class: 'dasbor-samping' },
        bawah ? h('section', { class: 'kartu' }, h('h2', null, 'Stok di bawah par'),
          bawah.length ? h('ul', { class: 'daftar-ringkas' }, bawah.slice(0, 8).map((b) => h('li', null, h('span', null, kx.induk.namaBahan(b.bahan_id)),
            h('span', { class: 'meta' }, `${formatAngka(b.saldo)} / ${formatAngka(b.par)} ${kx.induk.satuanDasar(b.bahan_id)}`),
            boleh(kx.sesi, 'po.buat') ? h('a', { class: 'lencana lencana-brand', href: '#/po/baru' }, 'Buat PO') : null))) : kosong('Semua bahan di atas par')) : null,
        kdl?.ok ? h('section', { class: 'kartu kartu-peringatan' }, h('h2', null, 'Kedaluwarsa ≤ 7 hari'),
          lotKdl.length ? h('ul', { class: 'daftar-ringkas' }, lotKdl.slice(0, 8).map((l) => h('li', null,
            `${l.nama ?? l.bahan_id} · ${l.kode_lot} · ${formatTanggal(l.kedaluwarsa)} · ${formatAngka(l.jumlah)} ${kx.induk.satuanDasar(l.bahan_id)}`))) : h('p', { class: 'meta' }, 'Tidak ada.')) : null)),
    !kpi.length && !galat.length ? kosong('Belum ada ringkasan untuk peran Anda') : null);
}
