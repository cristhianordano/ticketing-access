import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Cada archivo levanta su propio PostgreSQL; uno por vez para no saturar la máquina.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
