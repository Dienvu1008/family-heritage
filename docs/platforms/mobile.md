# Mobile app (Expo / React Native)

`apps/mobile` is the Android and iOS client. It uses the shared SDK (`@fh/client`) for every API call,
validation message, permission hint and tree layout, so it contains no business rules. The server
authorises every request exactly as it does for the web app.

| Item | Value |
|---|---|
| Framework | Expo SDK 58.1, React Native 0.88.2, React 19.3.0 |
| App id | `vn.familyheritage.app` (Android package and iOS bundle id) |
| Deep-link scheme | `giapha://invite/<token>` |
| Auth | Bearer session (`session: 'bearer'`); token kept in `expo-secure-store` (Android Keystore / iOS Keychain) |
| Navigation | Plain stack state in `App.tsx` (no router dependency) |

## Features

| Screen | What it does |
|---|---|
| Server setup | Enter or confirm the server URL; `checkServer` calls `/meta` and refuses servers whose API version the app cannot use (HTTP 426 / `client_upgrade_required`). |
| Sign in | Email + password, then TOTP or recovery code when MFA is on. |
| Clans / clan | Clan list, role, branch list, person search. |
| Person | Official facts, status badges, photo upload from camera or library, grave GPS capture (only when the user presses the button; foreground only). |
| Tree | Ancestors and descendants (4 generations each) drawn with native views; each person is an accessible button. |
| Invite | Opens from `giapha://invite/<token>`, previews the invitation, accepts it. |
| Settings | Local memorial-day reminders (solar dates of upcoming lunar anniversaries come from the server), signed-in devices with revoke, sign out. |

## Not implemented on mobile (documented gaps)

- **Offline snapshots.** The web/PWA has encrypted offline snapshots; mobile does not yet, because
  SecureStore is limited to small values. A future version can store a snapshot in the app sandbox,
  encrypted with a key kept in SecureStore.
- **Editing claims, governance, GEDCOM import, account deletion.** Use the web app. The server shows
  the same permission errors if a mobile request is not allowed.
- **Push notifications.** Reminders are local notifications scheduled on the device. Server push needs
  Expo push / FCM / APNs credentials (owner decision).
- **Universal / App Links** (`https://<domain>/invite/...`). These need a domain owned by the project
  and the `assetlinks.json` / `apple-app-site-association` files (owner decision). The custom scheme works today.

## Default server

`app.json` → `expo.extra.apiUrl` is empty, so the app starts on the server-setup screen. A family that
builds its own copy can set it to their server (for example `https://giapha.<their-domain>`) to skip that step.

## Permissions

Requested only when the user starts the related action: camera, photo library, foreground location,
notifications. `READ_CONTACTS`, `RECORD_AUDIO` and background location are explicitly blocked in `app.json`.
Permission texts are in Vietnamese.

## Build and run

Metro consumes the shared packages from their compiled `dist/`, so build them first.

```powershell
npm ci
npx tsc -b                                  # shared packages -> dist
npx tsc -p apps/mobile/tsconfig.json --noEmit
cd apps/mobile
npx expo start                              # development (Expo dev client or emulator)
npx expo export --platform android          # JS bundle only
npx expo prebuild --platform android --no-install
cd android; ./gradlew assembleRelease       # JDK 17 + Android SDK required
```

The release APK built this way is signed with the debug keystore and is for testing only. Store
distribution needs a release keystore (Android) and an Apple Developer account (iOS); both are owner
decisions and are not in the repository.

### Why the root `package.json` pins React Native

Several Expo packages declare optional `react-native: "*"` peers. In an npm workspace this made npm
install a second, newer React Native next to the one the app uses, and Metro then bundled two copies.
The root `overrides` (`react`, `react-dom`, `react-native`) plus a root dev dependency on
`react-native@0.88.2` force a single copy. When upgrading Expo, change all three versions together
with `apps/mobile/package.json` and `apps/web/package.json`, then check `npm ls react react-native`.

## Verification status

| Check | Where | Status |
|---|---|---|
| Typecheck | local + CI `verify`, `mobile` | passes |
| Unit tests for `src/logic.ts` (URL normalisation, invite links, SecureStore adapter, bearer client, reminder schedule) | local + CI | pass |
| Metro Android bundle | local + CI `mobile` | passes (790 modules, 2.5 MB Hermes bytecode) |
| Android release APK build | CI `mobile` | see CI run; APK uploaded as artifact `android-apk` |
| Android launch smoke test (API 34 emulator) | CI `mobile` | see CI run; screenshot in artifact `android-smoke` |
| iOS build | none | **not verified** (needs macOS + Xcode) |
