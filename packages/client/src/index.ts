/**
 * @fh/client: framework-independent client SDK shared by the web app and future mobile/desktop apps.
 * Contains the typed API client, platform capability interfaces, Vietnamese text, and reusable
 * client-side logic. No React, no DOM, no Node APIs (enforced by tsconfig.shared.json).
 */
export * from './http.js';
export * from './platform.js';
export * from './app-logic.js';
export * from './i18n/vi.js';
export * from './offline.js';
