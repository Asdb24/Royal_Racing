import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    env: { DEMO_MODE: 'true' },
    // PGlite starts a WebAssembly PostgreSQL and the race tests simulate hundreds of races.
    // Both are slow on a busy machine, and a limit is only there to catch a test that hangs.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    maxWorkers: 2,
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.pg.test.ts', 'node_modules/**'],
    // Its middleware imports `next/server` without an extension, which plain Node cannot resolve.
    server: { deps: { inline: ['next-intl'] } },
  },
});
