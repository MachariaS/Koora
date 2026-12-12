import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: ['./vitest.setup.ts'],
    coverage: {
      provider: 'v8',
      // The import and sync paths F1.6 covers; the rest of the worker is queue wiring.
      include: [
        'src/jobs/processImport.ts',
        'src/jobs/parseImport.ts',
        'src/jobs/connectorSync.ts',
        'src/lib/columnSuggestion.ts',
        'src/lib/resolveConnector.ts',
        'src/lib/ai/columnMapper.ts',
        'src/lib/clerkMigration.ts',
      ],
      reporter: ['text-summary', 'text'],
      // Without a test database the DB suites skip, so only enforce the bar when they run.
      thresholds: process.env.TEST_DATABASE_URL ? { lines: 70 } : undefined,
    },
  },
});
