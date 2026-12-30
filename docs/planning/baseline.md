# Phase 0 baseline (2025 session 1)

- Workspace was empty and not a Git repository. Created `Dienvu1008/family-heritage` (public) and `main`.
- Tooling: Node 24, npm 11, Python 3.14, .NET 10, Flutter 3.47, gh 2.106 (authenticated, scopes repo/workflow).
- Not available: Docker daemon (installed, not running), `psql`/PostgreSQL, Java, pnpm.
- Consequences: dev/test database is PGlite (PostgreSQL compiled to WASM); production uses PostgreSQL via `pg`. Same SQL, same migrations.
- Quirk: `npx` and `.cmd` shims hang in this shell; use `npm run` scripts or `node node_modules/<pkg>/...`.
- Shell policy denies `Remove-Item`; stray scratch files are git-ignored instead of deleted.
