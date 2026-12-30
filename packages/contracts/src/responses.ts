/**
 * Response shapes of the HTTP API (what every client can rely on).
 * Dates are ISO-8601 strings on the wire. Fields are only ever added in a compatible way within one
 * API version (see API_VERSION); removals or meaning changes require a new version.
 */
import type { ClaimField, ClaimStatus, Confidence, HistoricalDate, LunarDate, Role, Action } from '@fh/core';

export interface Account { id: string; email: string; displayName: string; emailVerified: boolean; mfaEnabled: boolean }
/** `token` is present only for bearer sessions; cookie sessions keep the token in an HttpOnly cookie. */
export interface Session { session: 'cookie' | 'bearer'; token?: string; expiresAt: string }
export interface MfaChallenge { mfaRequired: true; challenge: string }
export type LoginResult = Session | MfaChallenge;
export interface Registered extends Session { accountId: string }
export interface DeviceSession {
  id: string; kind: 'COOKIE' | 'BEARER'; clientLabel: string; createdAt: string; lastUsedAt: string; expiresAt: string; mfa: boolean; current: boolean;
}
export interface MfaEnrollment { otpauthUri: string; secret: string }

export interface ClanSummary { id: string; name: string; roles: Array<{ role: Role; branchId: string | null }> }
export interface ClanMe {
  clan: { id: string; name: string; description: string; created_at: string };
  roles: Array<{ id: string; role: Role; branchId: string | null; expiresAt: string | null }>;
  /** UI hints only; the server re-checks every request. */
  permissions: { clan: Action[]; branches: Record<string, Action[]> };
}
export interface Branch { id: string; parentId: string | null; name: string }

export type Sex = 'MALE' | 'FEMALE' | 'OTHER' | 'UNKNOWN';
export interface Person {
  id: string; fullName: string; givenName: string | null; familyName: string | null; sex: Sex;
  branchId: string | null; state: string; isDeceased: boolean | null; ownerId: string;
  /** True for owner-only (personal) records. */
  private: boolean;
}
export interface TreeNode extends Person { generation: number }
export interface TreeEdge { id: string; parentId: string; childId: string; subtype: string; certainty: string }
export interface TreeResponse { root: string; nodes: TreeNode[]; edges: TreeEdge[] }
export interface Relationship {
  id: string; type: 'PARENT_CHILD' | 'SPOUSE'; personA: string; personB: string; subtype: string; certainty: string;
  startDate?: string | null; endDate?: string | null;
}

export interface Grant {
  id: string; subjectId: string; subjectName: string | null; subjectEmail: string | null; role: Role; branchId: string | null;
  grantedBy: string | null; grantedByName: string | null; createdAt: string; expiresAt: string | null; revokedAt: string | null; effective: boolean;
}
export interface AuditEntry { id: number; actorId: string | null; action: string; targetType: string; targetId: string | null; before: unknown; after: unknown; reason: string | null; at: string }

export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'REVOKED' | 'EXPIRED';
export interface Invitation {
  id: string; role: Role; branchId: string | null; email: string | null; personId: string | null; message: string;
  createdBy: string; createdAt: string; expiresAt: string; status: InvitationStatus; acceptedBy: string | null;
}
/** Returned once on creation: the bearer token and the shareable link (also suitable for QR codes). */
export interface CreatedInvitation extends Invitation { token: string; url: string }
export interface InvitationPreview {
  clanName: string; inviterName: string; role: Role; branchName: string | null; message: string; expiresAt: string;
  status: InvitationStatus; restrictedToEmail: boolean; suggestsPersonLink: boolean;
}
export interface AcceptedInvitation { clanId: string; grantId: string; alreadyAccepted: boolean; personLinkId?: string | null }
export interface PersonLink { id: string; personId: string; personName: string; accountId: string; accountName: string; status: string }

export type ClaimValue = { date: HistoricalDate } | { sex: Sex } | { number: number } | { text: string };
export interface Evidence { sourceId: string; kind: string; title: string; citation: string; mediaId: string | null; note: string }
export interface Claim {
  id: string; personId: string; field: ClaimField; value: ClaimValue; confidence: Confidence; status: ClaimStatus; origin: 'HUMAN' | 'IMPORT' | 'AI';
  note: string; authorId: string; supersededBy: string | null; createdAt: string; updatedAt: string;
}
export interface ClaimWithHistory extends Claim {
  evidence: Evidence[];
  reviews: Array<{ reviewerId: string; decision: 'APPROVE' | 'REJECT'; reason: string; at: string }>;
}
export interface FactSummary {
  official: { claimId: string; value: ClaimValue; confidence: Confidence } | null;
  pendingCount: number;
  state: 'OFFICIAL' | 'OFFICIAL_VERIFIED' | 'DISPUTED' | 'PENDING';
}
export type Facts = Partial<Record<ClaimField, FactSummary>>;
export interface ReviewItem extends Claim { personName: string }
export interface Source { id: string; kind: string; title: string; citation: string; mediaId: string | null; createdBy?: string; createdAt?: string }

export type MemorialAdjustment = 'NONE' | 'LEAP_TO_REGULAR_MONTH' | 'DAY30_TO_DAY29' | 'DAY30_TO_NEXT_MONTH_DAY1';
export interface Memorial {
  id: string; personId: string; lunarMonth: number; lunarDay: number; lunarLeap: boolean; leapPolicy: string; day30Policy: string;
  derivedFromClaim: string | null; note: string;
  next: Array<{ solarDate: string; lunar: LunarDate; adjustment: MemorialAdjustment }>;
}
export interface UpcomingMemorial { memorialId: string; personId: string; personName: string; solarDate: string; lunar: LunarDate; adjustment: MemorialAdjustment; daysUntil: number }

export interface GraveLocation { latitude: number; longitude: number; accuracyM: number | null; precision: 'EXACT' | 'APPROXIMATE'; directionsUrl: string | null }
export interface Grave {
  id: string; branchId: string | null; cemetery: string; address: string; description: string; status: 'CURRENT' | 'RELOCATED' | 'LOST';
  relocatedTo: string | null; locationVisibility: 'HIDDEN' | 'RESTRICTED' | 'MEMBERS'; persons: Array<{ id: string; fullName: string }>;
  canEdit: boolean; location: GraveLocation | null; accessInstructions: string | null;
  events?: Array<{ kind: string; eventDate: HistoricalDate | null; note: string; createdAt: string }>;
}

export interface Media {
  id: string; kind: 'IMAGE' | 'DOCUMENT' | 'AUDIO' | 'VIDEO'; mime: string; sizeBytes: number; title: string; description: string;
  originalName: string; personId: string | null; branchId: string | null; visibility: 'PERSONAL' | 'SHARED'; ownerId: string; createdAt: string;
  /** Relative to the API base URL; requires authentication (cookie or bearer). */
  contentUrl: string;
}
export interface Note { id: string; personId: string | null; visibility: 'PRIVATE' | 'SHARED'; body: string; ownerId: string; createdAt: string; updatedAt: string; ownerName?: string }

export interface Meta {
  apiVersion: string;
  minClientApiVersion: string;
  /** Optional server features a client can rely on when listed. */
  capabilities: string[];
  authModes: Array<'cookie' | 'bearer'>;
  serverTime: string;
}
