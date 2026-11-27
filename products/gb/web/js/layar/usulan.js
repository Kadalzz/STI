// @ts-check
/**
 * Usulan data dari outlet (AP, OW): Baru → setujui (membuka formulir data induk terisi,
 * versi baru membawa `usulan_uuid`) / tolak (alasan wajib).
 */
import { ganti, h, isi as tambahIsi } from '../dom.js';
import { catatan, kepalaLayar, kosong, lencana, muatKe, nadaStatus, noDok, pilih, tombol, tombolTransisi } from '../komponen.js';
import { denganKueri, jalur } from '../logika/jalur.js';
import { boleh } from '../logika/menu.js';
import { formatWaktu } from '../logika/waktu.js';
import { formBahan } from './induk.js';
import { formVendor } from './vendor.js';

/** @param {import('../komponen.js').KonteksLayar} kx @param {HTMLElement} wadah */
export async function tampil(kx, wadah) {
  const status = kx.kueri.get('status') ?? 'Baru';
  const saring = pilih({ opsi: ['Baru', 'Disetujui', 'Ditolak'].map((s) => ({ nilai: s, teks: s })), nilai: status, kosong: 'Semua', onChange: (v) => kx.pergi(`#/usulan${v ? `?status=${v}` : ''}`) });
  saring.setAttribute('aria-label', 'Saring status usulan');
  const isi = h('div', { class: 'daftar-kartu' });
  wadah.append(kepalaLayar('Usulan data', 'Usulan bahan atau vendor baru dari outlet.', saring), isi);
  await kx.induk.bahan().catch(() => []);
  await muatKe(isi, () => kx.api.get(denganKueri(jalur`/usulan`, { status: status || null })), (r) => {
    /** @type {any[]} */
    const baris = r.baris ?? [];
    if (!baris.length) return kosong(status === 'Baru' ? 'Tidak ada usulan baru' : 'Tidak ada usulan');
    return baris.map((u) => {
      const kartu = h('article', { class: 'kartu kartu-dok' });
      const usul = u.isi?.usulan ?? u.isi ?? {};
      const setujui = boleh(kx.sesi, 'usulan.setujui') && u.status === 'Baru'
        ? tombol('Setujui dan isi data induk', {
          jenis: 'utama', kecil: true,
          onClick: () => {
            const lanjut = async () => {
              await kx.api.post(jalur`/usulan/${u.uuid}/setujui`, {});
              kx.umumkan('Usulan disetujui.', 'sukses');
              kx.muatUlang();
            };
            const form = u.tipe === 'vendor'
              ? formVendor(kx, { ...usul, versi: undefined }, { usulan_uuid: u.uuid, setelah: () => void lanjut().catch(() => kx.muatUlang()) })
              : formBahan(kx, { ...usul, versi: undefined }, { usulan_uuid: u.uuid, setelah: () => void lanjut().catch(() => kx.muatUlang()) });
            ganti(kartu, catatan('Simpan data induk; usulan ditandai disetujui setelahnya. Batal = usulan tetap Baru.'), form);
          },
        }) : null;
      tambahIsi(kartu,
        h('header', { class: 'kartu-kepala' }, h('div', null, h('h2', null, `${u.tipe === 'vendor' ? 'Vendor' : 'Bahan'}: ${usul.nama ?? '(tanpa nama)'}`), noDok(u)),
          h('div', { class: 'kanan' }, lencana(u.status ?? 'Baru', nadaStatus(u.status === 'Baru' ? 'Diajukan' : u.status)), h('span', { class: 'umur' }, `${u.outlet_id} · ${formatWaktu(u.dibuat_pada)}`))),
        u.alasan ? h('p', null, h('strong', null, 'Alasan outlet: '), u.alasan) : null,
        h('dl', { class: 'daftar-isi' }, Object.entries(usul).filter(([, v]) => typeof v !== 'object' || v === null).map(([k, v]) => [h('dt', null, k.replace(/_/g, ' ')), h('dd', null, String(v ?? '–'))]).flat()),
        h('footer', { class: 'baris-tombol' }, setujui,
          boleh(kx.sesi, 'usulan.tolak') && u.status === 'Baru' ? tombolTransisi(kx, { teks: 'Tolak', bahaya: true, alasan: 'wajib', jalur: jalur`/usulan/${u.uuid}/tolak`, setelah: kx.muatUlang }) : null));
      return kartu;
    });
  });
}
