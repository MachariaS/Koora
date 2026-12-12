import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: ['./vitest.setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/connectors/**/*.ts', 'src/lib/**/*.ts'],
      exclude: ['src/**/__tests__/**'],
      reporter: ['text-summary', 'text'],
      // Without a test database the DB suites skip, so only enforce the bar when they run.
      thresholds: process.env.TEST_DATABASE_URL ? { lines: 70 } : undefined,
    },
  },
});
