# Platform parity matrix

Status on 30 Dec 2026 (v0.2.0 release-candidate work). The server enforces every rule on every
platform; this table only says which **client** offers a feature.

Legend: **yes** = implemented and covered by automated tests or a CI build; **yes\*** = implemented,
built in CI, not exercised by an automated end-to-end test on that platform; **web** = use the web app;
**no** = not available; **n/v** = not verified (no build or test environment).

| Feature | Web / PWA | Android (Expo) | iOS (Expo) | Windows (Tauri) | Linux (Tauri) | macOS (Tauri) |
|---|---|---|---|---|---|---|
| Choose server | n/a (same origin) | yes | n/v | yes\* | yes\* | n/v |
| Register, verify email, reset password | yes | web | web | yes\* (web UI) | yes\* (web UI) | n/v |
| Sign in, TOTP / recovery code | yes | yes\* | n/v | yes\* (web UI) | yes\* (web UI) | n/v |
| Set up / disable MFA, recovery codes | yes | web | web | yes\* (web UI) | yes\* (web UI) | n/v |
| Signed-in devices, revoke | yes | yes\* | n/v | yes\* (web UI) | yes\* (web UI) | n/v |
| Clan list, members, branches, person search | yes | yes\* | n/v | yes\* (web UI) | yes\* (web UI) | n/v |
| Person: official facts, status, relationships | yes | yes\* (read) | n/v | yes\* (web UI) | yes\* (web UI) | n/v |
| Propose / review claims, evidence, governance | yes | web | web | yes\* (web UI) | yes\* (web UI) | n/v |
| Family tree view | yes (SVG) | yes\* (native views) | n/v | yes\* (web UI) | yes\* (web UI) | n/v |
| Memorial days (lunar) | yes | yes\* | n/v | yes\* (web UI) | yes\* (web UI) | n/v |
| Memorial reminders | email | email + local notifications\* | n/v | email | email | email |
| Graves: map, GPS capture | yes | GPS capture\* (no map) | n/v | map\*; GPS n/v | map\*; GPS n/v | n/v |
| Media upload / view | yes | upload from camera or library\* | n/v | yes\* (web UI) | yes\* (web UI) | n/v |
| Personal notes | yes | web | web | yes\* (web UI) | yes\* (web UI) | n/v |
| Invitations: create, QR | yes | web | web | yes\* (web UI) | yes\* (web UI) | n/v |
| Invitations: accept via link | yes (`#/invite/…`) | yes\* (`giapha://invite/…`) | n/v | paste link in web UI | paste link in web UI | n/v |
| GEDCOM export / import | yes | web | web | yes\* (web UI) | yes\* (web UI) | n/v |
| Encrypted offline snapshots (read-only) | yes (E2E) | no | no | n/v (webview IndexedDB) | n/v | n/v |
| Account / workspace deletion | yes | web | web | yes\* (web UI) | yes\* (web UI) | n/v |
| Contact picker (one email) | Chrome Android only | no | no | no | no | no |
| Installable package | PWA manifest | APK (debug-signed) in CI | none | NSIS in CI and local build | deb + AppImage in CI | none |
| Launch smoke test | Playwright E2E | API 34 emulator in CI | none | CI + local | CI (Xvfb) | none |

Notes:

- "(web UI)" on desktop means the Tauri window shows the server's web app (ADR 0010), so the feature
  is the same code as the browser column. It has not been driven by an automated test inside the
  desktop webview.
- iOS and macOS are configured (`app.json` `ios` section, Tauri `dmg` target) but **have not been
  built or run**: that needs macOS with Xcode, and an Apple Developer account for devices and distribution.
- Mobile write features (claims, governance, import, deletion) are intentionally left to the web app
  in this version. The API already supports them with the same permission checks.
