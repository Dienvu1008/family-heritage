import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  resolve: { alias: { '@fh/core': fileURLToPath(new URL('./packages/core/src/index.ts', import.meta.url)) } },
  test: { include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'], testTimeout: 30000, hookTimeout: 60000,
    // Each API test file starts an in-memory PostgreSQL (PGlite/WASM); cap parallelism to bound memory.
    maxWorkers: 2,
    // On a shared real PostgreSQL database (TEST_DATABASE_URL) files run one at a time so suites that
    // inspect global tables (outbox) do not interfere. Within a file, requests still run concurrently.
    fileParallelism: !process.env.TEST_DATABASE_URL }
});
