/**
 * Web implementation of the platform capabilities (@fh/client Platform). This is the only module of
 * the web app that touches device-related browser APIs; native/desktop clients provide their own.
 */
import type { FileKind, KeyValueStore, Platform } from '@fh/client';
import { UserFacingError } from './api';

const sessionStore: KeyValueStore = {
  get: async k => sessionStorage.getItem(k),
  set: async (k, v) => sessionStorage.setItem(k, v),
  remove: async k => sessionStorage.removeItem(k),
};

const ACCEPT: Record<FileKind, string> = { image: 'image/*', audio: 'audio/*', video: 'video/*', document: 'application/pdf', genealogy: '.ged,.gedcom,text/plain' };

export const platform: Platform = {
  kind: 'web',
  geolocation: 'geolocation' in navigator ? {
    current: (o = {}) => new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(
      p => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracyM: p.coords.accuracy }),
      () => reject(new UserFacingError('Không lấy được vị trí. Hãy cho phép truy cập vị trí hoặc nhập toạ độ bằng tay.')),
      { enableHighAccuracy: o.highAccuracy ?? true, timeout: o.timeoutMs ?? 15000 })),
  } : null,
  // Contact Picker API (Chrome on Android): the user picks one contact; only its email is read.
  contacts: 'contacts' in navigator ? {
    pickEmail: async () => {
      const res = await (navigator as any).contacts.select(['email', 'name'], { multiple: false });
      const email = res?.[0]?.email?.[0];
      return email ? { email, name: res[0].name?.[0] } : null;
    },
  } : null,
  clipboard: navigator.clipboard ? { writeText: t => navigator.clipboard.writeText(t) } : null,
  sessionStore,
  secureStore: null, // the web uses the HttpOnly session cookie; no token is stored in JavaScript
  media: {
    pickFile: kinds => new Promise(resolve => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = kinds.map(k => ACCEPT[k]).join(',');
      input.onchange = () => {
        const f = input.files?.[0];
        resolve(f ? { name: f.name, mime: f.type, size: f.size, data: f } : null);
      };
      input.click();
    }),
  },
  notifications: null, // memorial reminders are sent by email on the web
  linking: {
    openExternal: async url => { window.open(url, '_blank', 'noopener,noreferrer'); },
    share: navigator.share ? async d => { try { await navigator.share(d); return true; } catch { return false; } } : undefined,
  },
};
