/**
 * Putaran pengantar tanpa batas (5.b): menjalankan `jalankanPengantar` tiap
 * `jedaPutaranMs` dan `rekonsiliasi` tiap `jedaRekonsiliasiMs` (5 menit [contoh]).
 * Galat satu putaran dicatat lewat `saatGalat` dan tidak menghentikan putaran.
 */
import type { Konteks } from '../layanan/dasar.ts';
import { jalankanPengantar, rekonsiliasi, type KlienPenerima } from '../layanan/jalur.ts';

export interface OpsiPutaran {
  penerima?: string;
  jedaPutaranMs?: number;
  jedaRekonsiliasiMs?: number;
  saatGalat?: (e: unknown) => void;
  /**
   * Kunci pemimpin antarproses (mis. `pg_try_advisory_lock` sesi per penerima): putaran hanya
   * berjalan bila `coba()` true, sehingga beberapa proses GB tidak mengirim baris yang sama serentak.
   */
  pemimpin?: { coba(): Promise<boolean> };
  /** Diganti dalam uji. */
  tidur?: (ms: number, sinyal: AbortSignal) => Promise<void>;
}

const tidurBiasa = (ms: number, sinyal: AbortSignal): Promise<void> =>
  new Promise((selesai) => {
    const t = setTimeout(selesai, ms);
    sinyal.addEventListener('abort', () => { clearTimeout(t); selesai(); }, { once: true });
  });

export interface PutaranBerjalan {
  /** Hentikan dan tunggu putaran yang sedang berjalan selesai. */
  henti(): Promise<void>;
}

export function mulaiPutaranPengantar(k: Konteks, klien: KlienPenerima, o: OpsiPutaran = {}): PutaranBerjalan {
  const ctl = new AbortController();
  const tidur = o.tidur ?? tidurBiasa;
  const jeda = o.jedaPutaranMs ?? 1000;
  const jedaRek = o.jedaRekonsiliasiMs ?? 300_000;
  let rekBerikut = 0;
  const selesai = (async () => {
    while (!ctl.signal.aborted) {
      try {
        if (o.pemimpin && !(await o.pemimpin.coba())) {
          if (!ctl.signal.aborted) await tidur(jeda, ctl.signal);
          continue;
        }
        if (k.jam().getTime() >= rekBerikut) {
          // Rekonsiliasi yang gagal (POS tidak menjawab `nomor-terakhir`) tidak boleh menghentikan pengantaran
          // dokumen: coba lagi pada jadwal berikut; respons tiap kiriman membawa `nomor_berurutan` juga.
          rekBerikut = k.jam().getTime() + jedaRek;
          try {
            await rekonsiliasi(k, klien, o.penerima);
          } catch (e) {
            o.saatGalat?.(e);
          }
        }
        await jalankanPengantar(k, klien, { penerima: o.penerima });
      } catch (e) {
        o.saatGalat?.(e);
      }
      if (!ctl.signal.aborted) await tidur(jeda, ctl.signal);
    }
  })();
  return {
    async henti() {
      ctl.abort();
      await selesai;
    },
  };
}
