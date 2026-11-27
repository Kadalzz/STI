import { defineConfig } from 'vitest/config';

// Workspace vitest: setiap paket adalah satu proyek.
export default defineConfig({
  test: {
    projects: ['packages/*', 'products/*'],
  },
});
