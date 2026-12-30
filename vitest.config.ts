import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const src = (p: string) => fileURLToPath(new URL(`./packages/${p}/src/index.ts`, import.meta.url));
export default defineConfig({
  resolve: { alias: { '@fh/core': src('core'), '@fh/contracts': src('contracts'), '@fh/client': src('client') } },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    // Generous for slow developer machines; CI runners finish far below these limits.
    testTimeout: 120000, hookTimeout: 180000,
    // Each API test file starts an in-memory PostgreSQL (PGlite/WASM); cap parallelism to bound memory.
    maxWorkers: 2,
    // On a shared real PostgreSQL database (TEST_DATABASE_URL) files run one at a time so suites that
    // inspect global tables (outbox) do not interfere. Within a file, requests still run concurrently.
    fileParallelism: !process.env.TEST_DATABASE_URL,
  },
});
