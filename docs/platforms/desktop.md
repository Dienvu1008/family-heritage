# Desktop app (Tauri v2)

`apps/desktop` is a native window around the web app served by the user's Family Heritage server.
Why it is built this way, and what it deliberately does not do, is in
[ADR 0010](../decisions/0010-desktop-shell.md).

| Item | Value |
|---|---|
| Framework | Tauri 2 (Rust), system webview: WebView2 on Windows, WebKitGTK 4.1 on Linux, WKWebView on macOS |
| Identifier | `vn.familyheritage.desktop`, binary `gia-pha` |
| Auth | Same as the web: HttpOnly session cookie inside the webview profile; MFA as on the web |
| Offline | Same as the PWA: encrypted snapshots in the webview's IndexedDB |
| Installers | Windows NSIS `.exe`; Linux `.deb` and `.AppImage`; macOS `.dmg` (configured, not built). No `.msi`: WiX 3 cannot encode the product name "Gia Phả" in its default code page. An MSI for enterprise deployment would need a WiX localisation file with a Unicode-capable code page, or an ASCII product name for the MSI only. |

## Behaviour

- **First start** shows a bundled page asking for the server address. `giapha.example.vn` becomes
  `https://giapha.example.vn/`. `http://` is refused except for `localhost` / `127.0.0.1` / `[::1]`.
  The app checks that the host resolves and accepts a TCP connection before saving it.
- **Later starts** open the saved server directly. Menu *Gia Phả → Đổi máy chủ…* returns to the setup page.
- **Links**: pages of the chosen server open in the window; everything else (map attribution,
  external sources, `mailto:`) opens in the default browser. `file:` URLs are blocked.
- **Single instance**: starting the app again focuses the existing window.
- Config file: `server.json` in the OS app-config directory
  (`%APPDATA%\vn.familyheritage.desktop` on Windows, `~/.config/vn.familyheritage.desktop` on Linux).

## Security notes

- The bundled page has a strict CSP (`default-src 'self'`) and may call only `get_server`,
  `set_server` and `app_version`. Remote pages (the server) have **no** IPC permissions.
- No filesystem, shell, HTTP or other Tauri plugin permissions are granted to any page. The opener
  plugin is used only from Rust, for links the navigation policy sends to the browser.
- Updates: there is no auto-updater yet. It needs a signing key for update manifests (owner decision).
- Code signing: Windows installers are unsigned, so SmartScreen will warn. Signing needs a certificate
  (owner decision). macOS needs an Apple Developer ID and notarisation.

## Build

Prerequisites: Node 22+, Rust stable (1.77+). Windows also needs WebView2 (preinstalled on Windows 10/11;
the installer downloads it if missing). Linux needs
`libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf`.

```powershell
npm ci
cd apps/desktop/src-tauri; cargo test          # URL validation + navigation policy tests
cd ..; npx tauri dev                           # run in development
npx tauri build                                # installers in src-tauri/target/release/bundle/
```

## Verification status

| Check | Where | Status |
|---|---|---|
| Rust unit tests | local (Windows) + CI Windows/Linux | see CI run |
| Windows NSIS build, launch smoke test | CI `desktop (windows-latest)` | see CI run; artifact `desktop-Windows` |
| Linux deb + AppImage build, launch smoke test (Xvfb) | CI `desktop (ubuntu-latest)` | see CI run; artifact `desktop-Linux` |
| macOS build | none | **not verified** (no macOS runner or signing identity used) |
| Sign-in and offline inside the desktop window | manual | not automated; same web code as the E2E-tested browser app |
