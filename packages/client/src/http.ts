/**
 * Typed API client for every client platform. No DOM, no Node: the host injects `fetch`
 * (browser fetch, React Native fetch, Tauri/Electron fetch) and chooses an authentication mode.
 *
 *  - cookie: browsers and desktop web views served from the API origin. The HttpOnly session cookie is
 *    sent automatically; the client adds the CSRF header required for writes.
 *  - bearer: native apps. The token from login/register is kept in platform secure storage
 *    (Keychain / Android Keystore) and sent as `Authorization: Bearer`.
 *
 * Authorization is always decided by the server; this client only transports requests.
 */
import { API_VERSION, CLIENT_API_VERSION_HEADER, type ErrorCode, type ApiErrorBody, type Input } from '@fh/contracts';
import type * as C from '@fh/contracts';
import type * as R from '@fh/contracts';
import { messageFor } from './i18n/vi.js';

export interface HttpResponse {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}
export interface HttpRequestInit {
  method: string;
  headers: Record<string, string>;
  /** string (JSON) or a platform binary (Blob, ArrayBuffer, React Native file object). */
  body?: unknown;
  credentials?: 'same-origin' | 'include' | 'omit';
}
export type FetchLike = (url: string, init: HttpRequestInit) => Promise<HttpResponse>;

export type AuthMode =
  | { kind: 'cookie'; credentials?: 'same-origin' | 'include' }
  | {
      kind: 'bearer';
      getToken(): Promise<string | null> | string | null;
      /**
       * Optional persistence hook (platform secure storage). When given, the client stores the token
       * returned by login/registration and clears it on logout or when the server answers 401.
       */
      setToken?(token: string | null): Promise<void> | void;
      /** Called after the stored token was cleared because the server rejected it (show sign-in). */
      onSignedOut?(): void;
    };

export interface ClientOptions {
  /** '' for same-origin web; e.g. 'https://giapha.example.vn' for native/desktop apps. */
  baseUrl: string;
  fetch: FetchLike;
  auth: AuthMode;
  /** Identifies the client in requests (e.g. 'web/0.1.0', 'android/1.2.0'); informational only. */
  clientId?: string;
  /** Map error codes to user-facing text; defaults to Vietnamese. */
  messages?: (code: string, fallback?: string) => string;
}

export class ApiError extends Error {
  constructor(public status: number, public code: ErrorCode | 'network_error', message: string, public issues?: ApiErrorBody['issues']) {
    super(message);
    this.name = 'ApiError';
  }
}

type Query = Record<string, string | number | boolean | null | undefined>;
const qs = (q?: Query) => {
  if (!q) return '';
  const parts = Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
};
const enc = encodeURIComponent;

export function createApiClient(opts: ClientOptions) {
  const msg = opts.messages ?? messageFor;
  const mode: 'cookie' | 'bearer' = opts.auth.kind;

  async function request<T>(method: string, path: string, body?: unknown, extra: { query?: Query; raw?: unknown } = {}): Promise<T> {
    const headers: Record<string, string> = { 'x-fh-csrf': '1' };
    if (opts.clientId) headers['x-fh-client'] = opts.clientId;
    headers[CLIENT_API_VERSION_HEADER] = API_VERSION;
    let credentials: HttpRequestInit['credentials'] = 'omit';
    let sentToken = false;
    if (opts.auth.kind === 'cookie') credentials = opts.auth.credentials ?? 'same-origin';
    else {
      const t = await opts.auth.getToken();
      if (t) { headers.authorization = `Bearer ${t}`; sentToken = true; }
    }
    let payload: unknown;
    if (extra.raw !== undefined) { headers['content-type'] = 'application/octet-stream'; payload = extra.raw; }
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    let res: HttpResponse;
    try {
      res = await opts.fetch(opts.baseUrl + path + qs(extra.query), { method, headers, body: payload, credentials });
    } catch {
      throw new ApiError(0, 'network_error', msg('network_error'));
    }
    if (opts.auth.kind === 'bearer' && opts.auth.setToken) {
      // Revoked/expired session: forget the credential on the device.
      if (res.status === 401 && sentToken) { await opts.auth.setToken(null); opts.auth.onSignedOut?.(); }
      if (path === '/auth/logout' || path === '/auth/logout-all') await opts.auth.setToken(null);
    }
    if (res.status === 204) return undefined as T;
    const isJson = (res.headers.get('content-type') ?? '').includes('json');
    const data: any = isJson ? await res.json() : await res.text();
    if (!res.ok) {
      const code = (isJson && data?.error) || 'internal_error';
      throw new ApiError(res.status, code, msg(code, data?.message), data?.issues);
    }
    if (opts.auth.kind === 'bearer' && opts.auth.setToken && typeof data?.token === 'string' && data?.session === 'bearer') {
      await opts.auth.setToken(data.token);
    }
    return data as T;
  }

  const get = <T>(p: string, query?: Query) => request<T>('GET', p, undefined, { query });
  const post = <T>(p: string, b: unknown = {}) => request<T>('POST', p, b);
  const clan = (id: string) => `/clans/${enc(id)}`;

  return {
    request,
    /** Absolute URL of a resource, e.g. a media contentUrl for <img>/<Image> sources. */
    url: (path: string) => opts.baseUrl + path,
    meta: () => get<R.Meta>('/meta'),
    auth: {
      register: (b: Input<typeof C.RegisterBody>) => post<R.Registered>('/auth/register', { session: mode, ...b }),
      /** May return an MFA challenge; complete it with `loginMfa`. */
      login: (b: Input<typeof C.LoginBody>) => post<R.LoginResult>('/auth/login', { session: mode, ...b }),
      loginMfa: (b: Input<typeof C.MfaLoginBody>) => post<R.Session>('/auth/login/mfa', b),
      sessions: () => get<R.DeviceSession[]>('/auth/sessions'),
      revokeSession: (id: string) => post<void>(`/auth/sessions/${enc(id)}/revoke`),
      mfaSetup: (password: string) => post<R.MfaEnrollment>('/auth/mfa/setup', { password }),
      mfaActivate: (code: string) => post<{ recoveryCodes: string[] }>('/auth/mfa/activate', { code }),
      mfaVerify: (code: string) => post<void>('/auth/mfa/verify', { code }),
      mfaRecoveryCodes: () => post<{ recoveryCodes: string[] }>('/auth/mfa/recovery-codes'),
      mfaDisable: (b: Input<typeof C.MfaDisableBody>) => post<void>('/auth/mfa/disable', b),
      logout: () => post<void>('/auth/logout'),
      logoutAll: () => post<void>('/auth/logout-all'),
      me: () => get<R.Account>('/me'),
      changePassword: (b: Input<typeof C.ChangePasswordBody>) => post<void>('/auth/change-password', b),
      requestReset: (email: string) => post<{ ok: true }>('/auth/password-reset/request', { email }),
      confirmReset: (b: Input<typeof C.ResetConfirmBody>) => post<void>('/auth/password-reset/confirm', b),
      verifyEmail: (token: string) => post<void>('/auth/verify-email', { token }),
      resendVerification: () => post<void>('/auth/verify-email/resend'),
    },
    clans: {
      list: () => get<R.ClanSummary[]>('/clans'),
      create: (b: Input<typeof C.CreateClanBody>) => post<{ id: string; name: string }>('/clans', b),
      me: (id: string) => get<R.ClanMe>(`${clan(id)}/me`),
      branches: (id: string) => get<R.Branch[]>(`${clan(id)}/branches`),
      createBranch: (id: string, b: Input<typeof C.CreateBranchBody>) => post<R.Branch>(`${clan(id)}/branches`, b),
      audit: (id: string, q?: Input<typeof C.AuditQuery>) => get<R.AuditEntry[]>(`${clan(id)}/audit`, q as Query),
      exportGedcomUrl: (id: string) => opts.baseUrl + `${clan(id)}/export.ged`,
      settings: (id: string) => get<{ name: string; description: string; requireAdminMfa: boolean }>(`${clan(id)}/settings`),
      updateSettings: (id: string, b: Input<typeof C.ClanSettingsBody>) => request<{ name: string; description: string; requireAdminMfa: boolean }>('PATCH', `${clan(id)}/settings`, b),
    },
    persons: {
      search: (c: string, q?: Input<typeof C.PersonSearchQuery>) => get<R.Person[]>(`${clan(c)}/persons`, q as Query),
      get: (c: string, p: string) => get<R.Person>(`${clan(c)}/persons/${enc(p)}`),
      create: (c: string, b: Input<typeof C.CreatePersonBody>) => post<R.Person>(`${clan(c)}/persons`, b),
      update: (c: string, p: string, b: Input<typeof C.UpdatePersonBody>) => request<R.Person>('PATCH', `${clan(c)}/persons/${enc(p)}`, b),
      ancestors: (c: string, p: string, depth?: number) => get<R.TreeResponse>(`${clan(c)}/persons/${enc(p)}/ancestors`, { depth }),
      descendants: (c: string, p: string, depth?: number) => get<R.TreeResponse>(`${clan(c)}/persons/${enc(p)}/descendants`, { depth }),
      relationships: (c: string, p: string) => get<R.Relationship[]>(`${clan(c)}/persons/${enc(p)}/relationships`),
      facts: (c: string, p: string) => get<R.Facts>(`${clan(c)}/persons/${enc(p)}/facts`),
      claims: (c: string, p: string) => get<R.ClaimWithHistory[]>(`${clan(c)}/persons/${enc(p)}/claims`),
      addClaim: (c: string, p: string, b: Input<typeof C.CreateClaimBody>) => post<R.Claim>(`${clan(c)}/persons/${enc(p)}/claims`, b),
      requestLink: (c: string, p: string) => post<{ id: string; status: string }>(`${clan(c)}/persons/${enc(p)}/link-requests`),
      memorial: (c: string, p: string) => get<R.Memorial | null>(`${clan(c)}/persons/${enc(p)}/memorial`),
      setMemorial: (c: string, p: string, b: Input<typeof C.SetMemorialBody>) => request<R.Memorial>('PUT', `${clan(c)}/persons/${enc(p)}/memorial`, b),
      graves: (c: string, p: string) => get<R.Grave[]>(`${clan(c)}/persons/${enc(p)}/graves`),
      notes: (c: string, p: string) => get<R.Note[]>(`${clan(c)}/persons/${enc(p)}/notes`),
    },
    relationships: {
      create: (c: string, b: Input<typeof C.CreateRelationshipBody>) => post<R.Relationship>(`${clan(c)}/relationships`, b),
      setCertainty: (c: string, id: string, b: Input<typeof C.RelationshipCertaintyBody>) => post<{ id: string; certainty: string }>(`${clan(c)}/relationships/${enc(id)}/certainty`, b),
    },
    claims: {
      submit: (c: string, id: string) => post<R.Claim>(`${clan(c)}/claims/${enc(id)}/submit`),
      withdraw: (c: string, id: string) => post<R.Claim>(`${clan(c)}/claims/${enc(id)}/withdraw`),
      reopen: (c: string, id: string) => post<R.Claim>(`${clan(c)}/claims/${enc(id)}/reopen`),
      review: (c: string, id: string, b: Input<typeof C.ReviewClaimBody>) => post<R.Claim>(`${clan(c)}/claims/${enc(id)}/review`, b),
      addEvidence: (c: string, id: string, b: Input<typeof C.AddEvidenceBody>) => post<void>(`${clan(c)}/claims/${enc(id)}/evidence`, b),
      reviewQueue: (c: string) => get<R.ReviewItem[]>(`${clan(c)}/review-queue`),
      sources: (c: string) => get<R.Source[]>(`${clan(c)}/sources`),
      createSource: (c: string, b: Input<typeof C.CreateSourceBody>) => post<R.Source>(`${clan(c)}/sources`, b),
    },
    governance: {
      grants: (c: string) => get<R.Grant[]>(`${clan(c)}/grants`),
      grant: (c: string, b: Input<typeof C.CreateGrantBody>) => post<{ id: string }>(`${clan(c)}/grants`, b),
      revoke: (c: string, id: string, b: Input<typeof C.RevokeGrantBody> = {}) => post<void>(`${clan(c)}/grants/${enc(id)}/revoke`, b),
      invitations: (c: string) => get<R.Invitation[]>(`${clan(c)}/invitations`),
      invite: (c: string, b: Input<typeof C.CreateInvitationBody>) => post<R.CreatedInvitation>(`${clan(c)}/invitations`, b),
      revokeInvitation: (c: string, id: string) => post<void>(`${clan(c)}/invitations/${enc(id)}/revoke`),
      personLinks: (c: string) => get<R.PersonLink[]>(`${clan(c)}/person-links`),
      decideLink: (c: string, id: string, b: Input<typeof C.PersonLinkDecisionBody>) => post<{ id: string; status: string }>(`${clan(c)}/person-links/${enc(id)}/decide`, b),
    },
    invitations: {
      preview: (token: string) => post<R.InvitationPreview>('/invitations/preview', { token }),
      accept: (b: Input<typeof C.AcceptInvitationBody>) => post<R.AcceptedInvitation>('/invitations/accept', b),
      decline: (token: string) => post<void>('/invitations/decline', { token }),
    },
    memorials: {
      upcoming: (c: string, q?: Input<typeof C.UpcomingMemorialsQuery>) => get<R.UpcomingMemorial[]>(`${clan(c)}/memorials/upcoming`, q as Query),
      reminders: (c: string) => get<{ enabled: boolean; daysBefore: number }>(`${clan(c)}/reminders`),
      setReminders: (c: string, b: Input<typeof C.RemindersBody>) => request<{ enabled: boolean; daysBefore: number }>('PUT', `${clan(c)}/reminders`, b),
    },
    graves: {
      list: (c: string) => get<R.Grave[]>(`${clan(c)}/graves`),
      get: (c: string, id: string) => get<R.Grave>(`${clan(c)}/graves/${enc(id)}`),
      create: (c: string, b: Input<typeof C.CreateGraveBody>) => post<R.Grave>(`${clan(c)}/graves`, b),
      update: (c: string, id: string, b: Input<typeof C.UpdateGraveBody>) => request<R.Grave>('PATCH', `${clan(c)}/graves/${enc(id)}`, b),
      addEvent: (c: string, id: string, b: Input<typeof C.GraveEventBody>) => post<void>(`${clan(c)}/graves/${enc(id)}/events`, b),
    },
    media: {
      list: (c: string, personId?: string) => get<R.Media[]>(`${clan(c)}/media`, { personId }),
      /** `data` is the platform's binary (Blob on web, file object on React Native, bytes on desktop). */
      upload: (c: string, data: unknown, meta: Input<typeof C.UploadMediaQuery>) =>
        request<R.Media>('POST', `${clan(c)}/media`, undefined, { raw: data, query: meta as Query }),
      remove: (c: string, id: string) => request<void>('DELETE', `${clan(c)}/media/${enc(id)}`),
    },
    notes: {
      mine: (c: string) => get<R.Note[]>(`${clan(c)}/notes`),
      create: (c: string, b: Input<typeof C.CreateNoteBody>) => post<R.Note>(`${clan(c)}/notes`, b),
      update: (c: string, id: string, b: Input<typeof C.UpdateNoteBody>) => request<R.Note>('PATCH', `${clan(c)}/notes/${enc(id)}`, b),
      remove: (c: string, id: string) => request<void>('DELETE', `${clan(c)}/notes/${enc(id)}`),
    },
  };
}
export type ApiClient = ReturnType<typeof createApiClient>;
