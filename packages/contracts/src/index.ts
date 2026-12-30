/**
 * @fh/contracts: the platform-independent contract between the API server and all clients
 * (web, mobile, desktop). Depends only on @fh/core and zod; no DOM, no Node APIs.
 */
export * from './requests.js';
export type * from './responses.js';
export * from './errors.js';

/**
 * API version. Bump the major number for incompatible changes (removed fields, changed meaning).
 * Store-distributed clients cannot be force-updated, so the server reports the oldest client API
 * version it still supports via GET /meta.
 */
export const API_VERSION = '1';
export const MIN_CLIENT_API_VERSION = '1';
/** Header in which clients send the API major version they were built against. */
export const CLIENT_API_VERSION_HEADER = 'x-fh-api-version';
/** Server capabilities (additive within one API version). */
export const CAPABILITIES = ['sessions.devices', 'mfa.totp', 'ratelimit.shared', 'media.thumbnails', 'account.deletion', 'gedcom.import', 'offline.lease'] as const;
