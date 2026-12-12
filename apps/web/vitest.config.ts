import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Match the `@/*` path alias in tsconfig.json so route handlers can be imported in tests.
    // @koora/analytics is reached through tsconfig paths only, so mirror that here too.
    alias: {
      '@koora/analytics': fileURLToPath(new URL('../../packages/analytics/src', import.meta.url)),
      '@': fileURLToPath(new URL('.', import.meta.url)),
    },
  },
});
