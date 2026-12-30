# ADR 0010: Desktop app is a Tauri shell around the server-hosted web app

Status: accepted (Phase 6, autonomous run). Refines ADR 0008.

## Context

ADR 0008 planned a Tauri desktop client that bundles the `apps/web` build and talks to the API with a
bearer token kept in the OS keyring. While implementing it, these costs became concrete:

- The web app loads media, GEDCOM exports and audio/video through same-origin URLs protected by the
  HttpOnly session cookie (`<img src>`, `<a href>`, `<video src>`). With a bearer token, every one of
  these would have to be fetched in JavaScript and turned into blob URLs, and downloads re-implemented.
- A bundled UI can be older than the server. The API is versioned (`X-FH-API-Version`, HTTP 426), but
  every desktop release would still need to track server releases.
- A token readable by JavaScript in the desktop webview is a weaker position than the HttpOnly cookie
  the web app uses today (see ADR 0009, cookie/bearer separation).

## Decision

The desktop app (`apps/desktop`, Tauri v2) opens the web app **served by the user's chosen server** in a
native window. The shell adds:

1. A bundled server-selection page. The address must be `https://` (plain `http://` only for loopback
   development) and is reduced to its origin, checked for reachability, and saved in the app config dir.
2. A navigation policy: only the bundled page and the chosen server origin load in the window. Other
   links and all `window.open` calls go to the system browser. `file:` and unknown schemes are blocked.
3. No IPC for remote content. The app's three commands (`get_server`, `set_server`, `app_version`) are
   restricted by an app manifest and granted only to the bundled page (`capabilities/setup.json` has no
   `remote` entry). No Tauri plugin permissions are granted to any page.
4. Native menu (change server, reload, edit), single-instance behaviour, installers (NSIS/MSI, deb/AppImage).

Authentication, MFA, offline snapshots (IndexedDB + non-extractable AES key) and the UI therefore behave
exactly as in the browser, and the session stays in an HttpOnly cookie inside the webview profile.

## Consequences

- The desktop app needs the server to be reachable on first start. Afterwards, offline snapshots work
  as in the PWA, using the service worker and IndexedDB of the webview (WebView2 / WebKitGTK).
- Desktop releases are rarely needed: UI fixes ship with the server.
- Desktop-only integrations (OS notifications, deep links `giapha://` on desktop, file associations for
  `.ged`) are not implemented. They would need IPC exposed to the remote origin, which needs a separate
  security review. Recorded as future work.
- The bearer-token path in `@fh/client` remains in use by the mobile app.
- Electron stays the fallback if a WebView limitation blocks a feature; no such case is known.
