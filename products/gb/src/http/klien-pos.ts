/**
 * Klien HTTP GB→POS (GB-RINCI 5.b): memenuhi `KlienPenerima`. Token arah GB→POS
 * diberikan dari konfigurasi (di basis data hanya hash). Galat jaringan dan
 * timeout dilempar; `jalankanPengantar` menafsirkannya sebagai ulang dengan jeda.
 */
import type { KirimanKeluar, KlienPenerima, ResponsPenerima } from '../layanan/jalur.ts';

export interface OpsiKlienPos {
  /** Alamat dasar intake POS, mis. `https://pos.internal`. */
  alamat: string;
  /** Token arah GB→POS. */
  token: string;
  /** Batas waktu satu permintaan [contoh]: 10 s. */
  timeoutMs?: number;
  /** Diganti dalam uji. */
  ambil?: typeof fetch;
}

function bacaRekonsiliasi(j: unknown): { nomor_berurutan?: Record<string, number>; epoch_penerima?: number } {
  if (!j || typeof j !== 'object') return {};
  const { nomor_berurutan, epoch_penerima } = j as { nomor_berurutan?: unknown; epoch_penerima?: unknown };
  const hasil: { nomor_berurutan?: Record<string, number>; epoch_penerima?: number } = {};
  if (nomor_berurutan && typeof nomor_berurutan === 'object' && Object.values(nomor_berurutan).every((n) => Number.isSafeInteger(n))) {
    hasil.nomor_berurutan = nomor_berurutan as Record<string, number>;
  }
  if (Number.isSafeInteger(epoch_penerima)) hasil.epoch_penerima = epoch_penerima as number;
  return hasil;
}

export class KlienHttpPos implements KlienPenerima {
  constructor(private readonly o: OpsiKlienPos) {}

  private url(path: string): string {
    return `${this.o.alamat.replace(/\/+$/, '')}${path}`;
  }

  private permintaan(metode: string, path: string, header: Record<string, string>, badan?: string): Promise<Response> {
    return (this.o.ambil ?? fetch)(this.url(path), {
      method: metode,
      headers: { ...header, Authorization: `Bearer ${this.o.token}` },
      body: badan,
      signal: AbortSignal.timeout(this.o.timeoutMs ?? 10_000),
    });
  }

  async kirim(k: KirimanKeluar): Promise<ResponsPenerima> {
    const r = await this.permintaan('POST', '/intake/v1/dokumen', { ...k.header, 'Content-Type': 'application/json' }, JSON.stringify(k.payload));
    if (r.status < 200 || r.status >= 300) {
      await r.arrayBuffer().catch(() => undefined);
      return { status: r.status };
    }
    const rek = bacaRekonsiliasi(await r.json().catch(() => null));
    return { status: r.status, ...rek };
  }

  async nomorTerakhir(): Promise<{ nomor_berurutan: Record<string, number>; epoch_penerima: number }> {
    const r = await this.permintaan('GET', '/intake/v1/nomor-terakhir', {});
    if (r.status !== 200) {
      await r.arrayBuffer().catch(() => undefined);
      throw new Error(`nomor-terakhir POS: HTTP ${r.status}`);
    }
    const rek = bacaRekonsiliasi(await r.json().catch(() => null));
    if (!rek.nomor_berurutan || rek.epoch_penerima === undefined) throw new Error('nomor-terakhir POS: respons tidak berbentuk');
    return { nomor_berurutan: rek.nomor_berurutan, epoch_penerima: rek.epoch_penerima };
  }
}
