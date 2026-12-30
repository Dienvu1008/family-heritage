/**
 * Platform capabilities, as small interfaces implemented once per client:
 *   web      -> apps/web/src/platform.ts (browser APIs)
 *   mobile   -> Expo modules (expo-location, expo-contacts, expo-image-picker, expo-secure-store, ...)
 *   desktop  -> Tauri plugins / Electron APIs
 * A capability is `null` when the platform does not offer it; UI hides the feature in that case.
 * Shared code never touches window, navigator, document or Node APIs directly.
 */
export interface GeoPosition { latitude: number; longitude: number; accuracyM: number }
export interface Geolocation {
  /** Rejects if the user denies permission or no fix is available. */
  current(opts?: { highAccuracy?: boolean; timeoutMs?: number }): Promise<GeoPosition>;
}

/**
 * Lets the user pick ONE contact to fill an invitation form. Implementations must never read or
 * upload the whole address book.
 */
export interface ContactPicker { pickEmail(): Promise<{ name?: string; email: string } | null> }

export interface Clipboard { writeText(text: string): Promise<void> }

/** Small string storage. `sessionStore` is cleared when the app/session ends. */
export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface PickedFile {
  name: string;
  mime: string;
  size: number;
  /** Binary accepted by this platform's fetch (Blob, ArrayBuffer, React Native { uri, type, name }). */
  data: unknown;
}
export type FileKind = 'image' | 'audio' | 'video' | 'document' | 'genealogy';
export interface MediaPicker {
  pickFile(kinds: FileKind[]): Promise<PickedFile | null>;
  /** Camera capture where available (mobile). */
  capturePhoto?(): Promise<PickedFile | null>;
}

/** Local (on-device) notifications, e.g. memorial reminders on mobile. Email reminders work everywhere. */
export interface LocalNotifications {
  requestPermission(): Promise<boolean>;
  schedule(n: { id: string; at: Date; title: string; body: string }): Promise<void>;
  cancel(id: string): Promise<void>;
}

export interface Linking {
  openExternal(url: string): Promise<void>;
  share?(data: { title?: string; text?: string; url?: string }): Promise<boolean>;
}

export interface Platform {
  kind: 'web' | 'ios' | 'android' | 'windows' | 'macos' | 'linux';
  geolocation: Geolocation | null;
  contacts: ContactPicker | null;
  clipboard: Clipboard | null;
  sessionStore: KeyValueStore;
  /** Keychain / Keystore for bearer tokens on native apps; null on the web (HttpOnly cookie instead). */
  secureStore: KeyValueStore | null;
  media: MediaPicker | null;
  notifications: LocalNotifications | null;
  linking: Linking;
}

/** In-memory store (tests, or platforms without persistent storage). */
export function memoryStore(): KeyValueStore {
  const m = new Map<string, string>();
  return {
    get: async k => m.get(k) ?? null,
    set: async (k, v) => { m.set(k, v); },
    remove: async k => { m.delete(k); },
  };
}
