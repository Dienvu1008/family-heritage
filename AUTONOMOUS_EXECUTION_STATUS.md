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
| 2 Security hardening | done | `ac9b323`: device sessions, cookie/bearer separation, idle expiry, TOTP MFA + recovery + step-up, clan MFA policy, shared PG rate limit, 426 for obsolete clients; security.test.ts |
| 3 Storage + lifecycle | done | `27327f4`..`29960a2`: S3 adapter (CI S3Mock), metadata-stripped display copies, thumbnails, quotas, purge, verify-media, account/workspace deletion, legal hold; drill covers media |
| 4 GEDCOM import | done | PR #3 (`8881667`): preview → per-record decisions → commit as PROPOSED claims; 3000 persons in 1.1 s (PostgreSQL) |
| 5 Offline | done | PR #3 + PR #4 (`bcf03cc`): 72 h read-only leases, encrypted IndexedDB snapshots, offline E2E |
| 6 Mobile (Expo) / desktop (Tauri) | done, PR #10 | Android: Metro bundle, release APK, API 34 emulator launch test in CI (screenshot reviewed). Desktop: Tauri shell (ADR 0010), Rust tests, NSIS (Windows) and deb/AppImage (Linux) builds + launch tests. iOS/macOS not built. docs/platforms/{mobile,desktop,parity}.md |
| 7–11 Web quality, perf, UX, CI, docs | pending | |
| 12 Release candidate | pending | |

## Bugs found and fixed this run
- Session token returned in JSON for cookie logins (XSS-readable) → explicit session modes.
- Mixed uuid/text parameter in deletion audit insert (PostgreSQL rejects) → separate params.
- CI: MinIO image no longer published → S3Mock; drill verified media of other suites on shared DB → clan filter; restored rate-limit counters → drill harness limit.
- PGlite deadlock (query on pool inside a transaction) in GEDCOM commit; CodeQL remote-property-injection and polynomial ReDoS in the GEDCOM parser.
- Duplicate React Native copies in the workspace (optional `*` peers) → root overrides + pin.
- react-native-svg pulled css-select/domutils with high-severity advisories → tree drawn with native Views.
- Mobile MFA field used a number pad, so recovery codes could not be typed.
- WiX (MSI) cannot encode "Gia Phả" in code page 1252 → Windows ships NSIS only.

## Owner decisions pending
Licence; production hosting, SMTP and S3 credentials; map tile provider; app-store accounts and code-signing certificates (Apple, Google, Windows); Expo push credentials; domain for universal/app links; desktop auto-update signing key.

## Next actions
Merge PR #10; Phases 7–11 (web a11y/PWA review, benchmark extension, CI path filters, docs/env reference); Phase 12 tag `v0.2.0-rc.1`; final report.
