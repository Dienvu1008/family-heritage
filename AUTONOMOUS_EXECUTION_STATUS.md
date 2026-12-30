# Autonomous execution status

Resume rule: read this file, then `git status` and `git log`, before doing anything.

## Phase 0 baseline (verified 2026-12-30)
- Start: HEAD `094b758` = `v0.1.0-rc.5`. 140 tests, 2 E2E, CI + CodeQL green.
- Toolchain: Node 24, Rust 1.98, Android SDK + Android Studio JBR (needs JAVA_HOME), no Xcode, Docker daemon off (container checks only in CI).
- Shell constraints: `Remove-Item` denied by owner policy; PowerShell 5 re-encodes UTF-8 (write files with UTF-8-safe tools); long foreground runs hang the shell → run test suites in background and poll; this machine is slow (full suite ≈ 3 min, E2E ≈ 3 min).

## Phases
| Phase | Status | Evidence |
|---|---|---|
| 0 Baseline | done | above |
| 1 Multi-platform readiness | done | `ac9b323`; docs/architecture/multi-platform-readiness-review.md, client-compatibility.md |
| 2 Security hardening | done | `ac9b323`: device sessions, cookie/bearer separation, idle expiry, TOTP MFA + recovery + step-up, clan MFA policy, shared PG rate limit, 426 for obsolete clients; security.test.ts (9) |
| 3 Storage + lifecycle | done | `27327f4`..`29960a2`: S3 adapter (CI S3Mock), metadata-stripped display copies, thumbnails, quotas, purge, verify-media, account/workspace deletion, legal hold; drill covers media |
| 4 GEDCOM import | in progress | parser written (apps/api/src/gedcom/parse.ts, uncommitted) |
| 5 Offline | pending | |
| 6 Mobile (Expo) / desktop (Tauri) | pending | |
| 7–11 Web quality, perf, UX, CI, docs | pending | |
| 12 Release candidate | pending | |

## Bugs found and fixed this run
- Session token returned in JSON for cookie logins (XSS-readable) → explicit session modes.
- Mixed uuid/text parameter in deletion audit insert (PostgreSQL rejects) → separate params.
- CI: MinIO image no longer published → S3Mock; drill verified media of other suites on shared DB → clan filter; restored rate-limit counters → drill harness limit.

## Owner decisions pending
Licence; production hosting, SMTP and S3 credentials; map tile provider; app-store accounts and code-signing certificates (Apple, Google, Windows); Expo push credentials.

## Next actions
GEDCOM import routes + fixtures + tests; then offline lease; then Expo and Tauri clients.
