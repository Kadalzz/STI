import { gangguan } from './gangguan.ts';
import { gs22 } from './gs22.ts';
import { kontrakIntake, kontrakPenerima } from './kontrak.ts';
import type { Skenario } from './lingkungan.ts';
import { gs25, gs30 } from './pulih.ts';
import { x2 } from './x2.ts';
import { x5 } from './x5.ts';

/** Urutan eksekusi: yang memakai keadaan segar dulu; yang mengubah epoch POS dan memutus pengantar belakangan. */
export const SEMUA_SKENARIO: readonly Skenario[] = [x2, x5, kontrakIntake, kontrakPenerima, gangguan, gs25, gs30, gs22];
