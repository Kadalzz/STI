import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test-pg/**/*.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 180_000,
    // satu server PostgreSQL tertanam; jangan paralel antar-berkas
    fileParallelism: false,
  },
});
