/**
 * Web binding of the shared API client (@fh/client): same-origin, HttpOnly session cookie, browser fetch.
 * Pages use `client.*` typed methods or the generic helpers below.
 */
import { ApiError, createApiClient, messageFor, type FetchLike } from '@fh/client';

export { ApiError };

export const client = createApiClient({
  baseUrl: '',
  fetch: ((url, init) => fetch(url, init as RequestInit)) as FetchLike,
  auth: { kind: 'cookie' },
  clientId: 'web/0.1.0',
});

/** Error raised by the UI itself (e.g. location permission denied) with a message for the user. */
export class UserFacingError extends Error {}

export function errorText(e: unknown): string {
  if (e instanceof ApiError || e instanceof UserFacingError) return e.message;
  return messageFor('network_error');
}

export async function api<T = any>(method: string, path: string, body?: unknown, raw?: { data: Blob; query?: string }): Promise<T> {
  if (raw) return client.request<T>(method, path + (raw.query ?? ''), undefined, { raw: raw.data });
  return client.request<T>(method, path, body);
}
export const get = <T = any>(p: string) => api<T>('GET', p);
export const post = <T = any>(p: string, b?: unknown) => api<T>('POST', p, b ?? {});
export const put = <T = any>(p: string, b?: unknown) => api<T>('PUT', p, b ?? {});
export const patch = <T = any>(p: string, b?: unknown) => api<T>('PATCH', p, b ?? {});
export const del = <T = any>(p: string) => api<T>('DELETE', p);
