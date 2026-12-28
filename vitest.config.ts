import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    // Each PGlite instance starts a WebAssembly PostgreSQL, which is slow on a busy machine.
    hookTimeout: 60_000,
    maxWorkers: 2,
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.pg.test.ts', 'node_modules/**'],
  },
});
