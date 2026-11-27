/**
 * Alamat klien di belakang proxy balik (`GB_PROXY_TEPERCAYA`): `X-Forwarded-For` hanya
 * dipercaya bila koneksi datang dari proxy yang terdaftar (IP atau CIDR IPv4; IPv6 IP tepat).
 * Daftar kosong (bawaan) = header diabaikan, alamat = alamat soket. Dari kanan ke kiri,
 * alamat pertama yang BUKAN proxy tepercaya = klien (proxy berantai). Gagal-tertutup: entri
 * yang tidak bisa diurai menghentikan penelusuran dan alamat soket yang dipakai; CIDR rusak di
 * daftar tidak pernah mempercayai apa pun.
 */
import { isIP } from 'node:net';

/** `::ffff:1.2.3.4` → `1.2.3.4`; `1.2.3.4:5678` → `1.2.3.4`; `[::1]:443` → `::1`. Tidak sah → ''. */
export function normalIp(ip: string | undefined): string {
  let t = (ip ?? '').trim();
  const kurung = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(t);
  if (kurung) t = kurung[1]!;
  else if (/^\d{1,3}(\.\d{1,3}){3}:\d{1,5}$/.test(t)) t = t.slice(0, t.lastIndexOf(':'));
  if (t.startsWith('::ffff:') && isIP(t.slice(7)) === 4) t = t.slice(7);
  return isIP(t) ? t : '';
}

function angkaV4(ip: string): number {
  return ip.split('.').reduce((a, b) => (a * 256) + Number(b), 0);
}

/** Entri daftar sah: IP (v4/v6) atau `IPv4/0..32`. */
function entriSah(d: string): { basis: string; panjang: number | null } | null {
  const bagian = d.split('/');
  if (bagian.length > 2) return null;
  const [ip, pjg] = bagian as [string, string | undefined];
  const v = isIP(ip);
  if (!v) return null;
  if (pjg === undefined) return { basis: ip, panjang: null };
  if (v !== 4 || !/^\d{1,2}$/.test(pjg) || Number(pjg) > 32) return null;
  return { basis: ip, panjang: Number(pjg) };
}

/** Validasi daftar; galat → entri yang salah untuk pesan konfigurasi. */
export function periksaDaftarProksi(daftar: readonly string[]): string[] {
  return daftar.filter((d) => !entriSah(d));
}

export function tepercaya(ip: string, daftar: readonly string[]): boolean {
  const a = normalIp(ip);
  if (!a) return false;
  for (const d of daftar) {
    const e = entriSah(d);
    if (!e) continue; // gagal-tertutup
    if (e.panjang === null) {
      if (normalIp(e.basis) === a) return true;
      continue;
    }
    if (isIP(a) !== 4) continue;
    const topeng = e.panjang === 0 ? 0 : (0xffffffff << (32 - e.panjang)) >>> 0;
    if (((angkaV4(a) & topeng) >>> 0) === ((angkaV4(e.basis) & topeng) >>> 0)) return true;
  }
  return false;
}

export function ipKlien(soket: string | undefined, xff: string | undefined, daftar: readonly string[]): string {
  const asal = normalIp(soket) || (soket ?? '').trim();
  if (!daftar.length || !xff || !tepercaya(asal, daftar)) return asal || '-';
  const rantai = xff.split(',').map((x) => x.trim());
  for (let i = rantai.length - 1; i >= 0; i--) {
    const ip = normalIp(rantai[i]);
    if (!ip) return asal || '-'; // entri rusak: jangan lanjut ke kiri (bisa dipalsukan klien)
    if (!tepercaya(ip, daftar)) return ip;
  }
  return asal || '-';
}
