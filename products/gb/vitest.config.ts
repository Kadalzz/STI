import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // PGlite (WASM) butuh waktu nyala; migrasi diterapkan per berkas uji.
    testTimeout: 60_000,
    hookTimeout: 120_000,
    // Uji PostgreSQL asli dijalankan terpisah: `pnpm test:pg`.
    exclude: ['test-pg/**', 'node_modules/**'],
    // fixture memakai hash `contoh$`; produksi tidak menerimanya (src/web/sandi.ts)
    env: { GB_TERIMA_HASH_CONTOH: 'ya' },
  },
});
