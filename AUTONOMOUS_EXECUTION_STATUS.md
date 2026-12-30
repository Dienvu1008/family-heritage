# Autonomous execution status

Resume rule: read this file, then `git status` and `git log`, before doing anything.

## Phase 0 baseline (verified 2026-12-30)
- Branch `main`, clean working tree, HEAD `094b758` = tag `v0.1.0-rc.5` (pre-release with tarball, SHA256SUMS, GHCR image).
- Tests: 140 unit/integration (PGlite), same API suites on PostgreSQL 17 in CI, 2 browser E2E flows, backup drill, container smoke test. CI + CodeQL green, 0 open CodeQL alerts.
- Toolchain on this machine: Node 24, Rust 1.98 (Tauri possible), Android SDK + Android Studio JBR (Android build possible with JAVA_HOME set), no Xcode (iOS build cannot be verified), Docker daemon not running (container checks only in CI).
- Shell constraints: `Remove-Item` denied by owner policy; PowerShell 5 re-encodes UTF-8 → write files with UTF-8-safe tools only.

## Phases
| Phase | Status |
|---|---|
| 0 Baseline | done |
| 1 Multi-platform readiness | in progress |
| 2 Security hardening (MFA, shared rate limit, regression suite) | pending |
| 3 Storage + data lifecycle | pending |
| 4 GEDCOM import | pending |
| 5 Offline | pending |
| 6 Mobile (Expo) / desktop (Tauri) | pending |
| 7–11 Web quality, perf, UX, CI, docs | pending |
| 12 Release candidate | pending |

## Owner decisions pending
Licence; production hosting, SMTP and S3 credentials; map tile provider; app-store accounts and code-signing certificates (Apple, Google, Windows).

## Next actions
Phase 1: session/device management for bearer clients, /meta capabilities, dependency fitness tests.
