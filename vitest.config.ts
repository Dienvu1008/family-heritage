import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  resolve: { alias: { '@fh/core': fileURLToPath(new URL('./packages/core/src/index.ts', import.meta.url)) } },
  test: { include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'], testTimeout: 30000, hookTimeout: 60000,
    // Each API test file starts an in-memory PostgreSQL (PGlite/WASM); cap parallelism to bound memory.
    maxWorkers: 2 }
});
