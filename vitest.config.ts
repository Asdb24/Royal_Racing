import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.pg.test.ts', 'node_modules/**'],
  },
});
