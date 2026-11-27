// Panel POS tiruan: DOM biasa, tanpa kerangka, tanpa inline (CSP script-src 'self').
const $ = (id) => document.getElementById(id);

function el(tag, atribut = {}, anak = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(atribut)) {
    if (k === 'teks') e.textContent = v;
    else if (k === 'kelas') e.className = v;
    else if (k.startsWith('pada')) e.addEventListener(k.slice(4), v);
    else e.setAttribute(k, v);
  }
  for (const a of [].concat(anak)) if (a !== null && a !== undefined) e.append(a.nodeType ? a : document.createTextNode(String(a)));
  return e;
}

async function api(metode, path, badan) {
  const r = await fetch(path, {
    method: metode,
    headers: badan === undefined ? {} : { 'Content-Type': 'application/json' },
    body: badan === undefined ? undefined : JSON.stringify(badan),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.galat?.pesan ?? `HTTP ${r.status}`);
  return j;
}

function pesan(teks, galat = false) {
  const p = $('pesan');
  p.textContent = teks;
  p.className = galat ? 'pesan galat' : 'pesan';
}

async function aksi(fn) {
  try {
    const hasil = await fn();
    pesan('Selesai.');
    await segarkan();
    return hasil;
  } catch (e) {
    pesan(e.message, true);
    return null;
  }
}

const singkat = (u) => String(u).slice(0, 8);

function tabel(kolom, baris) {
  return el('table', {}, [
    el('thead', {}, el('tr', {}, kolom.map((k) => el('th', { teks: k })))),
    el('tbody', {}, baris),
  ]);
}

function sel(isi, kelas) {
  return el('td', kelas ? { kelas } : {}, isi);
}

// ---- butir permintaan ----
function tambahButir(bahan = 'BHN-015', jumlah = '5') {
  const b = el('div', { kelas: 'baris' }, [
    el('label', {}, ['Bahan', el('input', { name: 'bahan_id', value: bahan, list: 'daftar-bahan' })]),
    el('label', {}, ['Jumlah (satuan dasar)', el('input', { name: 'jumlah', value: jumlah })]),
    el('button', { type: 'button', kelas: 'sekunder', teks: 'Hapus', padaclick: () => b.remove() }),
  ]);
  $('butir').append(b);
}

$('b-butir').addEventListener('click', () => tambahButir());
tambahButir();

$('f-permintaan').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const f = ev.target;
  const item = [...$('butir').children].map((d) => ({
    bahan_id: d.querySelector('[name=bahan_id]').value.trim(),
    jumlah: d.querySelector('[name=jumlah]').value.trim(),
  }));
  aksi(() => api('POST', '/kendali/permintaan', { outlet_id: f.outlet_id.value, item, kirim: f.kirim.checked }));
});

$('f-gangguan').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const f = ev.target;
  const b = { jenis: f.jenis.value };
  if (b.jenis === 'status') b.status = Number(f.status.value);
  if (b.jenis === 'lambat') b.ms = Number(f.ms.value);
  if (f.sisa.value) b.sisa = Number(f.sisa.value);
  aksi(() => api('POST', '/kendali/gangguan', b));
});

let jaringanPutus = false;
$('b-jaringan').addEventListener('click', () => aksi(() => api('POST', '/kendali/jaringan', { putus: !jaringanPutus })));
for (const b of document.querySelectorAll('[data-jam]')) b.addEventListener('click', () => aksi(() => api('POST', '/kendali/jam', { maju_ms: Number(b.dataset.jam) })));

function opsiKirim(ulangi) {
  const m = $('mode-kirim').value;
  const o = { ulangi };
  if (m === 'tiga') o.salinan = 3;
  if (m === 'acak') { o.salinan = 3; o.urutan = 'acak'; }
  if (m === 'putus') o.putus_setiap_ke = 3;
  return o;
}
$('b-kirim').addEventListener('click', () => aksi(() => api('POST', '/kendali/kirim', opsiKirim(false))));
$('b-ulang').addEventListener('click', () => aksi(() => api('POST', '/kendali/kirim', opsiKirim(true))));
$('b-pulih-pengirim').addEventListener('click', () => aksi(() => api('POST', '/kendali/pulih-pengirim', { hilang: Number($('n-hilang').value) })));
$('b-pulih-penerima').addEventListener('click', () => aksi(() => api('POST', '/kendali/pulih-penerima', { hilang: Number($('n-hilang').value) })));
$('b-reset').addEventListener('click', () => aksi(() => api('POST', '/kendali/reset', {})));

// ---- tampilan ----
function tampilStatus(s) {
  jaringanPutus = s.jaringan_putus;
  $('b-jaringan').textContent = jaringanPutus ? 'Sambungkan jaringan POS' : 'Putus jaringan POS';
  const k = s.kotak_keluar;
  const g = s.gangguan_penerima;
  $('status').replaceChildren(
    el('span', { kelas: 'lencana', teks: `jam ${s.jam}` }),
    el('span', { kelas: 'lencana', teks: `epoch pengirim ${s.epoch_pengirim}` }),
    el('span', { kelas: 'lencana', teks: `epoch penerima ${s.epoch_penerima}` }),
    el('span', { kelas: 'lencana', teks: `keluar: ${k.antre} antre, ${k.terkirim} terkirim, ${k.ditolak} ditolak` }),
    el('span', { kelas: 'lencana', teks: `dari GB: ${s.diterima_dari_gb}` }),
    el('span', { kelas: `lencana ${jaringanPutus ? 'gagal' : 'ok'}`, teks: jaringanPutus ? 'jaringan putus' : 'jaringan tersambung' }),
    el('span', { kelas: `lencana ${g.jenis === 'normal' ? 'ok' : 'gagal'}`, teks: `penerima: ${g.jenis}${g.status ? ' ' + g.status : ''}${g.sisa ? ' x' + g.sisa : ''}` }),
  );
  const d = s.nomor_diterima.nomor_berurutan;
  $('diterima').replaceChildren(
    tabel(['Jenis', 'Nomor tertinggi', 'Berurutan'], Object.keys(s.nomor_diterima.nomor_terakhir).sort().map((j) =>
      el('tr', {}, [sel(j), sel(s.nomor_diterima.nomor_terakhir[j]), sel(d[j])]))),
  );
}

function tampilKiriman(daftar) {
  if (daftar.length === 0) { $('kiriman').replaceChildren(el('p', { kelas: 'catatan', teks: 'Belum ada kiriman dari GB.' })); return; }
  const baris = daftar.slice(-30).reverse().map((k) => el('tr', {}, [
    sel(el('code', { teks: singkat(k.uuid) })), sel(k.outlet_id),
    sel(k.item.map((i) => el('div', { teks: `${i.bahan_id}: dikirim ${i.dikirim}, diterima ${i.diterima} ${i.satuan_id}` }))),
    sel(k.dibalik ? 'dibalik' : ''),
    sel([
      el('button', { type: 'button', teks: 'Terima penuh', padaclick: () => aksi(() => api('POST', '/kendali/terima', { kiriman_uuid: k.uuid, penuh: true, kirim: true })) }),
      ' ',
      el('button', { type: 'button', kelas: 'sekunder', teks: 'Terima 80%', padaclick: () => aksi(() => api('POST', '/kendali/terima', { kiriman_uuid: k.uuid, persen: 80, kirim: true })) }),
      ' ',
      el('button', { type: 'button', kelas: 'sekunder', teks: 'Retur butir pertama', padaclick: () => aksi(() => api('POST', '/kendali/retur', {
        outlet_id: k.outlet_id, alasan: 'berlebih', kiriman_uuid: k.uuid, kirim: true, item: [{ bahan_id: k.item[0].bahan_id, jumlah: '1' }],
      })) }),
    ]),
  ]));
  $('kiriman').replaceChildren(tabel(['Kiriman', 'Outlet', 'Butir', '', 'Aksi'], baris));
}

function tampilKeluar(daftar) {
  const baris = daftar.slice(-40).reverse().map((b) => el('tr', {}, [
    sel(b.jenis), sel(`${b.nomor} (e${b.epoch})`), sel(el('code', { teks: singkat(b.uuid) })),
    sel(b.status, b.status === 'terkirim' ? 'ok' : b.status === 'ditolak' ? 'gagal' : ''),
    sel(`${b.terkirim_kali}x`), sel(b.respons ? `${b.respons.status || 'tanpa jawaban'} ${b.respons.status_intake ?? b.respons.galat?.kode ?? b.respons.galat ?? ''}` : '-'),
    sel(b.status === 'antre' ? el('button', { type: 'button', kelas: 'sekunder', teks: 'Kirim', padaclick: () => aksi(() => api('POST', '/kendali/kirim-satu', { uuid: b.uuid })) }) : ''),
  ]));
  $('keluar').replaceChildren(tabel(['Jenis', 'Nomor', 'uuid', 'Status', 'Dikirim', 'Jawaban GB', ''], baris));
}

async function segarkan() {
  try {
    const [s, k, o] = await Promise.all([api('GET', '/kendali/status'), api('GET', '/kendali/kiriman'), api('GET', '/kendali/keluar')]);
    tampilStatus(s);
    tampilKiriman(k.baris);
    tampilKeluar(o.baris);
  } catch (e) {
    pesan(`Tidak bisa membaca status: ${e.message}`, true);
  }
}

await segarkan();
setInterval(segarkan, 2500);
