import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Match the `@/*` path alias in tsconfig.json so route handlers can be imported in tests.
    alias: { '@': fileURLToPath(new URL('.', import.meta.url)) },
  },
});
