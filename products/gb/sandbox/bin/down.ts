/** `pnpm sandbox:down`: hentikan sandbox yang berjalan (data tetap; `pnpm sandbox:reset` untuk mengosongkan). */
import { jalurData } from '../lib/konfig.ts';
import { hentikanSandbox } from '../lib/siklus.ts';

const t0 = Date.now();
const ada = await hentikanSandbox(jalurData(), (p) => console.log(`[sandbox] ${p}`));
console.log(ada ? `Sandbox dihentikan (${Math.round((Date.now() - t0) / 100) / 10} s).` : 'Tidak ada sandbox yang berjalan.');
