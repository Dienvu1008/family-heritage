# Multi-platform readiness review (implementation audit)

Date: 2026-12-30. Method: read the code of `packages/*`, `apps/api` authentication and the web client; ran the fitness tests. Each finding lists the fix that was implemented.

## Findings and fixes
| # | Finding | Severity | Fix (implemented) | Test |
|---|---|---|---|---|
| R1 | Login and registration returned the session token in the JSON body **and** set it as an HttpOnly cookie, so web JavaScript could read the token anyway. | High | Explicit session mode: `session: 'cookie'` (default, token only in the cookie) or `'bearer'` (token only in the body, no cookie). A cookie-session token is refused as a bearer header and vice versa. | security.test "cookie logins never expose the token…" |
| R2 | No device list or per-device revocation; a lost phone could only be handled by "log out everywhere" or a password reset. | Medium | `GET /auth/sessions`, `POST /auth/sessions/:id/revoke`, client label per session (`X-FH-Client`), last use. Tokens are never listed. | security.test "lists devices and revokes one" |
| R3 | Sessions had only an absolute 30-day expiry. | Medium | Additional 14-day idle expiry (sliding, written at most hourly). | security.test "sessions expire after 14 days without use" |
| R4 | `/meta` returned only versions; obsolete clients were not rejected. | Low | `/meta` adds `capabilities`, `authModes`, `serverTime`; clients send `X-FH-API-Version`; below minimum → 426 `client_upgrade_required`. | security.test "client compatibility" |
| R5 | `@fastify/cors` was an unused dependency. | Low | Removed. No CORS is needed: web is same-origin, native apps are not browsers, Tauri uses its HTTP plugin. | – |
| R6 | Fitness tests checked source files but not declared dependencies. | Low | Test: `core` has no dependencies, `contracts` only `core` + `zod`, `client` only `core` + `contracts`. | client.test "declared dependencies" |
| R7 | Rate limits were in-memory per process. | Medium | PostgreSQL-backed shared store (ADR 0009). | security.test "shared rate limiting" |

Verified correct (no change): shared packages compile without DOM/Node typings; contracts are used by the server to parse requests; every server error code is declared (test); authorization is evaluated from database state on every request, so permission changes take effect on the next request for every client type.

## Native credential policy
- Store the bearer token only in platform secure storage: `expo-secure-store` (Android Keystore / iOS Keychain), Tauri: OS keyring via the `keyring` crate (Windows Credential Manager, macOS Keychain). Never AsyncStorage, localStorage or plain files.
- On logout: call `POST /auth/logout` (server revokes), then delete the stored token even if the call fails.
- On 401 from any request: delete the stored token and show the sign-in screen.
- Lost or compromised device: from any other signed-in device, *Account → Devices → Sign out device*; or reset the password (revokes all sessions). With MFA enabled a stolen password alone does not create new sessions.
- No refresh tokens: sessions are opaque and server-side, so revocation is immediate without a refresh/rotation scheme (ADR 0006).

## Backlog (not blocking)
- Push notifications for memorial reminders on mobile (needs Expo push credentials → owner).
- Per-device names editable by the user.
