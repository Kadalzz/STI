/**
 * Pembaca nilai sel templat. Semua fungsi mengembalikan nilai kanonik atau
 * alasan penolakan berbahasa Indonesia; tidak ada pembulatan diam-diam.
 */

export type Hasil<T> = { ok: true; nilai: T } | { ok: false; alasan: string };

const ok = <T>(nilai: T): Hasil<T> => ({ ok: true, nilai });
const tidak = (alasan: string): Hasil<never> => ({ ok: false, alasan });

/** `ya`/`tidak` (juga `true`/`false`, `1`/`0`; huruf besar-kecil bebas). */
export function bacaBool(s: string): Hasil<boolean> {
  const t = s.trim().toLowerCase();
  if (t === 'ya' || t === 'true' || t === '1') return ok(true);
  if (t === 'tidak' || t === 'false' || t === '0') return ok(false);
  return tidak('harus ya atau tidak');
}

/** Bentuk kanonik angka desimal tak negatif: tanpa nol di depan dan nol di belakang titik. */
export function kanonDesimal(s: string): string {
  const [b = '0', p = ''] = s.trim().split('.');
  const bulat = b.replace(/^0+(?=\d)/, '') || '0';
  const pecah = p.replace(/0+$/, '');
  return pecah ? `${bulat}.${pecah}` : bulat;
}

/** Desimal tak negatif, titik sebagai pemisah, tanpa pemisah ribuan. */
export function bacaDesimal(s: string, o: { maksBulat: number; maksPecahan: number }): Hasil<string> {
  if (s.startsWith('-')) return tidak('tidak boleh negatif');
  if (!/^\d+(\.\d+)?$/.test(s)) return tidak('bukan angka; pakai titik untuk desimal dan tanpa pemisah ribuan');
  const kanon = kanonDesimal(s);
  const [b = '', p = ''] = kanon.split('.');
  if (b.length > o.maksBulat) return tidak(`terlalu besar (maksimal ${o.maksBulat} angka sebelum titik)`);
  if (p.length > o.maksPecahan) return tidak(`maksimal ${o.maksPecahan} angka di belakang titik`);
  return ok(kanon);
}

/** Bilangan bulat tak negatif (maksimal 18 angka, muat di bigint). */
export function bacaBulat(s: string, maksDigit = 18): Hasil<string> {
  if (s.startsWith('-')) return tidak('tidak boleh negatif');
  if (!/^\d+$/.test(s)) return tidak('harus bilangan bulat tanpa titik dan tanpa pemisah ribuan');
  const kanon = BigInt(s).toString();
  if (kanon.length > maksDigit) return tidak(`terlalu besar (maksimal ${maksDigit} angka)`);
  return ok(kanon);
}

function tanggalSah(t: string): boolean {
  const d = new Date(`${t}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t;
}

/**
 * Tanggal `YYYY-MM-DD` (dibaca 00:00 WIB) atau waktu `YYYY-MM-DDTHH:MM[:SS](Z|±HH:MM)`.
 * Hasil: ISO UTC (`toISOString`), bentuk kanonik untuk kunci dan perbandingan.
 */
export function bacaWaktu(s: string): Hasil<string> {
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    if (!tanggalSah(s)) return tidak('tanggal tidak ada di kalender');
    return ok(new Date(`${s}T00:00:00+07:00`).toISOString());
  }
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})$/.exec(s);
  if (!m) return tidak('format harus YYYY-MM-DD (dibaca 00:00 WIB) atau YYYY-MM-DDTHH:MM:SS+07:00');
  if (!tanggalSah(m[1]!) || Number(m[2]) > 23 || Number(m[3]) > 59 || Number(m[4] ?? '0') > 59) return tidak('waktu tidak sah');
  const d = new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4] ?? '00'}${m[5]}`);
  if (Number.isNaN(d.getTime())) return tidak('waktu tidak sah');
  return ok(d.toISOString());
}

/** `satuan=faktor;satuan=faktor` (faktor > 0, maksimal 6 angka di belakang titik). */
export function bacaKonversi(s: string): Hasil<Array<[string, string]>> {
  const hasil: Array<[string, string]> = [];
  const lihat = new Set<string>();
  for (const bagian of s.split(';').map((x) => x.trim()).filter(Boolean)) {
    const m = /^([^=\s]+)\s*=\s*(.+)$/.exec(bagian);
    if (!m) return tidak(`"${bagian}" bukan bentuk satuan=faktor`);
    const satuan = m[1]!;
    const f = bacaDesimal(m[2]!.trim(), { maksBulat: 12, maksPecahan: 6 });
    if (!f.ok) return tidak(`faktor ${satuan}: ${f.alasan}`);
    if (f.nilai === '0') return tidak(`faktor ${satuan} harus lebih dari 0`);
    if (lihat.has(satuan)) return tidak(`satuan ${satuan} muncul dua kali`);
    lihat.add(satuan);
    hasil.push([satuan, f.nilai]);
  }
  return ok(hasil);
}
