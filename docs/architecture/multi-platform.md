# Multi-platform architecture and compatibility assessment

> **Current state (Dec 2026):** the Expo mobile app (`apps/mobile`, [docs](../platforms/mobile.md)) and the
> Tauri desktop shell (`apps/desktop`, [docs](../platforms/desktop.md), [ADR 0010](../decisions/0010-desktop-shell.md))
> exist. The desktop app loads the server-hosted web app (cookie mode) instead of bundling the UI.
> Feature coverage per OS: [parity matrix](../platforms/parity.md). The assessment below is the original plan.

Goal: web today; Android, iOS, Windows and macOS later, **without rewriting the backend or duplicating business rules**. TypeScript stays the primary language. UI code reuse across platforms is not a goal; reuse of domain rules, contracts, validation and security behaviour is.

## Layers

```
                ┌──────────────────────── clients (one per platform, own UI) ───────────────────────┐
                │ apps/web (React + Vite, PWA)   apps/mobile (Expo)          apps/desktop (Tauri)     │
                │   platform.ts (browser)          src/logic.ts (Expo)         shell around apps/web  │
                └───────────────┬───────────────────────────────┬───────────────────────────────────┘
                                │ uses                          │
                ┌───────────────▼───────────────────────────────▼───────────────────────────────────┐
                │ packages/client   typed API client, Platform interfaces, Vietnamese text,          │
                │                   permission hints, pending-invite flow, tree layout, version check │
                ├─────────────────────────────────────────────────────────────────────────────────────┤
                │ packages/contracts request schemas (zod), response types, error codes, API_VERSION │
                ├─────────────────────────────────────────────────────────────────────────────────────┤
                │ packages/core      authorization, lunar calendar, dates, claim state machine       │
                └───────────────▲─────────────────────────────────────────────────────────────────────┘
                                │ uses (same code)
                ┌───────────────┴──────── apps/api (Fastify + PostgreSQL) ─ authoritative ────────────┐
```

| Package | May depend on | Must not depend on | Enforced by |
|---|---|---|---|
| `@fh/core` | nothing | DOM, Node, any framework | `tsconfig.shared.json` (`lib: ES2023`, `types: []`) + test "platform independence" |
| `@fh/contracts` | core, zod | same | same |
| `@fh/client` | core, contracts | same (fetch and storage are injected) | same |
| `apps/api` | core, contracts, Node, Fastify, pg | client UI code | – |
| `apps/web` | core, contracts, client, React, browser APIs (device APIs only in `platform.ts`; routing/rendering in router and entry) | device APIs in pages | test "web pages reach device APIs only through platform.ts" |

How the requirements are met:
1. **Domain independent of UI/platform**: `@fh/core` compiles without DOM or Node typings, so a stray `window` or `fs` is a compile error, plus a test that rejects such identifiers and framework imports.
2. **Reusable rules**: authorization, genealogy rules, calendar, claim lifecycle live in core; the server and all clients import the same code. The server remains the only place that *enforces* them.
3. **Stable API contracts**: `@fh/contracts` holds every request schema (the server parses requests with exactly these), response types, and the full list of error codes (a test fails if the server emits an undeclared code). `GET /meta` returns `apiVersion` and `minClientApiVersion`.
4. **Presentation separated**: React components contain rendering and local UI state; data access goes through `@fh/client`; pure helpers (permission hints, tree layout, invitation continuation) are in `@fh/client/app-logic`.
5. **No browser-only APIs in shared packages**: see table; `fetch` is injected (`FetchLike`), storage is an interface.
6. **Platform capabilities behind interfaces** (`packages/client/src/platform.ts`): geolocation, contact picker (one contact, never the whole address book), clipboard, session store, secure token store, file/camera picker, local notifications, linking/share. Web implementation: `apps/web/src/platform.ts`. Missing capability = `null`, and the UI hides the feature.
7. **Backend authoritative**: clients receive permission summaries only as hints; every request is authorised server-side (test `client-sdk.test.ts` shows a native-style client still gets `relationship_cycle` and loses access after logout).
8. **Shared TypeScript packages** wherever practical: three packages above.
9. **Platform dependencies documented**: below.
10. **No speculative abstractions**: no state-management library, no cross-platform UI kit, no plugin system, no code generation. The `Platform` interface only lists capabilities the product already uses.

## Authentication per platform
| Client | Mode | Token storage | CSRF |
|---|---|---|---|
| Web / PWA | `cookie` (HttpOnly, SameSite=Strict) | browser cookie jar; not readable by JS | `X-FH-CSRF` header (sent by `@fh/client`) |
| Desktop (web view loading the hosted site) | `cookie` | web view cookie jar | same |
| Desktop / mobile with bundled UI | `bearer` | OS secure store (Keychain, Android Keystore, Windows Credential Manager) via `Platform.secureStore` | not needed (no ambient credentials) |

Both modes already exist in the API and are covered by tests. Invitation and reset links use URL fragments (`#/invite/<token>`); native apps register the same paths as universal/app links and pass the token to `client.invitations.*`.

## Platform-specific dependencies and alternatives
| Capability | Web (implemented) | Android / iOS (Expo) | Windows / macOS (Tauri) | Electron alternative |
|---|---|---|---|---|
| HTTP | `fetch` | `fetch` (built in) | `fetch` in web view or `@tauri-apps/plugin-http` | `fetch` |
| Session token | HttpOnly cookie | `expo-secure-store` | `tauri-plugin-stronghold` / OS keychain plugin, or cookie if loading hosted site | `safeStorage` |
| GPS | Geolocation API (HTTPS) | `expo-location` | `@tauri-apps/plugin-geolocation` (mobile) / OS location; desktop GPS is often absent → manual entry | Geolocation API |
| Camera / files | `<input type=file>` | `expo-image-picker`, `expo-document-picker` | `@tauri-apps/plugin-dialog` + `plugin-fs` | `dialog.showOpenDialog` |
| Contacts (pick one) | Contact Picker API (Chrome Android only) | `expo-contacts` (`presentContactPickerAsync`) | not available → manual entry | not available |
| Notifications | email reminders (server) | email + `expo-notifications` local schedule | `@tauri-apps/plugin-notification` | `Notification` |
| Maps | Leaflet + OSM tiles | `react-native-maps` or a WebView with Leaflet | Leaflet in web view | Leaflet |
| Tree drawing | SVG from `layoutTree()` | native Views from the same `layoutTree()` (react-native-svg dropped: high-severity advisories in its CSS parser) | SVG | SVG |
| QR codes | `qrcode` (pure JS) | `react-native-qrcode-svg`, or `qrcode` → SVG | `qrcode` | `qrcode` |
| Offline shell | service worker | app bundle | app bundle | app bundle |
| Text / i18n | `@fh/client` (vi) | same | same | same |

## Platform strategy assessment

### Web (keep)
Current React + Vite app stays the reference client and the fastest path to every device (shareable links, elderly relatives on any browser).

### PWA (keep as lightweight distribution)
Already installable (manifest + shell-only service worker). Strengths: zero store review, instant updates, works on Android and desktop Chrome/Edge. Limits: iOS PWAs have weaker background and notification support and storage eviction; no address-book picker on iOS; store presence missing. Verdict: default "app" for most families until a native app is justified.

### Android / iOS: React Native with Expo (recommended when native is needed)
- Reuse: `@fh/core`, `@fh/contracts`, `@fh/client` unchanged (pure TypeScript, injected fetch/storage). Estimated reusable share of non-UI client code: all of API access, validation, text, permission hints, tree layout; UI screens are rewritten with React Native components (React knowledge transfers, DOM components do not).
- Why Expo: managed builds (EAS), OTA updates for JS, maintained modules for location, contacts picker, image picker, secure store, notifications; TypeScript first.
- Work needed: `apps/mobile` with a `Platform` implementation over Expo modules, bearer auth, deep links for `/invite/<token>` and `/reset/<token>`, map via `react-native-maps`.
- Risks: hermes/zod compatibility must be checked at implementation time; app-store review of genealogy data (privacy labels); version skew → handled by `/meta`.
- Alternative: Capacitor wrapping the existing web app (higher UI reuse, weaker native feel; reasonable if budget is minimal). Flutter rejected: would duplicate the TypeScript domain and contracts in Dart.

### Windows / macOS: Tauri (recommended) or Electron
- **Tauri**: small installers (system web view: WebView2 on Windows, WKWebView on macOS), Rust core with permission-scoped plugins, auto-update plugin. Can load the existing `apps/web` build almost unchanged; only a desktop `Platform` adapter is new. Risks: web-view differences between OSes (test both), Rust toolchain in CI, code signing/notarisation for both OSes.
- **Electron**: one Chromium everywhere (fewest rendering differences), mature ecosystem, larger download (~100 MB+) and memory use; more care needed to keep `nodeIntegration` off and `contextIsolation` on.
- Simplest first step for either: load the hosted site (cookie mode); then bundle the UI with bearer mode for offline-capable desktop use.
- Verdict: Tauri first (size, security model); Electron if web-view inconsistencies become costly.

## Adding a new client: checklist
1. Implement `Platform` (`packages/client/src/platform.ts`) with the platform's modules.
2. `createApiClient({ baseUrl, fetch, auth: { kind: 'bearer', getToken } })`; store the token from `auth.login/register` in `secureStore`; call `auth.logout()` and clear it on sign-out.
3. On start call `client.meta()` and `isCompatible()`; ask the user to update if incompatible.
4. Build screens from `client.*`, `permissionView()`, `layoutTree()`, labels/messages from `@fh/client`.
5. Register deep links for `/invite/<token>`, `/reset/<token>`, `/verify/<token>`.
6. Never cache personal or shared genealogy data persistently unless the offline design (offline.md) is implemented: revocation must take effect.
No backend change is required.

## API evolution rules
- Within API major version `1`: only additive changes (new endpoints, new optional fields, new error codes added to `ERROR_CODES`).
- Breaking change: new major version, server supports the previous one until `minClientApiVersion` is raised; store apps need months of overlap.
- `@fh/contracts` changes are reviewed as API changes (PR template).
