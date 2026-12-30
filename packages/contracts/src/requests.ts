/**
 * Request schemas of the HTTP API: the single source of truth for input validation.
 * The server parses every request with these schemas; clients (web, mobile, desktop) may reuse them
 * for early form validation. Server-side validation and authorization remain authoritative.
 */
import { z } from 'zod';
import { CLAIM_FIELDS, CONFIDENCE, DATE_FIELDS, ROLES, validateHistoricalDate, DateValidationError, type ClaimField } from '@fh/core';

// ---- primitives -------------------------------------------------------------
// Trim and lower-case before validating: mobile keyboards often append a space.
export const Email = z.string().trim().toLowerCase().pipe(z.email());
export const Password = z.string().min(10).max(200);
export const Id = z.uuid();
export const Token = z.string().min(20).max(200);

export const SEX = ['MALE', 'FEMALE', 'OTHER', 'UNKNOWN'] as const;
export const RELATIONSHIP_TYPES = ['PARENT_CHILD', 'SPOUSE'] as const;
export const PARENT_SUBTYPES = ['BIOLOGICAL', 'ADOPTIVE', 'STEP', 'FOSTER', 'UNKNOWN'] as const;
export const SPOUSE_SUBTYPES = ['MARRIAGE', 'PARTNERSHIP', 'UNKNOWN'] as const;
export const RELATIONSHIP_SUBTYPES = ['BIOLOGICAL', 'ADOPTIVE', 'STEP', 'FOSTER', 'UNKNOWN', 'MARRIAGE', 'PARTNERSHIP'] as const;
export const CERTAINTY = ['OFFICIAL', 'REPORTED', 'UNCERTAIN', 'DISPUTED'] as const;
export const SOURCE_KINDS = ['GENEALOGY_BOOK', 'DOCUMENT', 'CIVIL_RECORD', 'GRAVESTONE', 'ORAL', 'PHOTO', 'OTHER'] as const;
export const LOCATION_VISIBILITY = ['HIDDEN', 'RESTRICTED', 'MEMBERS'] as const;
export const GRAVE_EVENT_KINDS = ['BURIAL', 'REBURIAL', 'RELOCATION', 'RESTORATION', 'OTHER'] as const;
export const LEAP_POLICIES = ['REGULAR_MONTH', 'LEAP_MONTH_IF_EXISTS_ELSE_REGULAR'] as const;
export const DAY30_POLICIES = ['LAST_DAY_OF_MONTH', 'FIRST_DAY_OF_NEXT_MONTH'] as const;
export const MAX_TREE_DEPTH = 30;

export const HistoricalDateInput = z.object({
  calendar: z.enum(['SOLAR', 'LUNAR']), year: z.number().int(), month: z.number().int().nullish(), day: z.number().int().nullish(),
  leap: z.boolean().optional(), qualifier: z.enum(['EXACT', 'ABOUT', 'BEFORE', 'AFTER']).default('EXACT'), original: z.string().max(500).nullish(),
});

// ---- accounts ---------------------------------------------------------------
/** 'cookie' (browsers: HttpOnly cookie, token never in the body) or 'bearer' (native apps: token in the body, no cookie). */
export const SessionMode = z.enum(['cookie', 'bearer']).default('cookie');
export const RegisterBody = z.object({ email: Email, password: Password, displayName: z.string().trim().min(1).max(200), session: SessionMode });
export const LoginBody = z.object({ email: Email, password: z.string().max(200), session: SessionMode });
export const MfaCode = z.string().trim().min(6).max(20);
export const MfaLoginBody = z.object({ challenge: Token, code: MfaCode });
export const MfaSetupBody = z.object({ password: z.string().max(200) });
export const MfaCodeBody = z.object({ code: MfaCode });
export const MfaDisableBody = z.object({ password: z.string().max(200), code: MfaCode });
export const ClanSettingsBody = z.object({
  name: z.string().trim().min(1).max(200).optional(), description: z.string().max(5000).optional(),
  /** Administrators must use two-factor authentication for governance actions in this clan. */
  requireAdminMfa: z.boolean().optional(),
});
export const ChangePasswordBody = z.object({ currentPassword: z.string().max(200), newPassword: Password });
export const ResetRequestBody = z.object({ email: Email });
export const ResetConfirmBody = z.object({ token: Token, newPassword: Password });
export const TokenBody = z.object({ token: Token });

// ---- clans, branches, persons, relationships ----------------------------------
export const CreateClanBody = z.object({ name: z.string().trim().min(1).max(200), description: z.string().max(5000).default('') });
export const CreateBranchBody = z.object({ name: z.string().trim().min(1).max(200), parentId: Id.nullable().default(null) });
export const CreatePersonBody = z.object({
  fullName: z.string().trim().min(1).max(300), givenName: z.string().max(200).nullish(), familyName: z.string().max(200).nullish(),
  sex: z.enum(SEX).default('UNKNOWN'), branchId: Id.nullable().default(null),
  isDeceased: z.boolean().nullish(), state: z.enum(['PERSONAL', 'SHARED']).default('SHARED'),
});
export const UpdatePersonBody = z.object({ state: z.literal('SHARED').optional(), branchId: Id.nullable().optional(), reason: z.string().max(1000).optional() });
export const PersonSearchQuery = z.object({ q: z.string().trim().max(100).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });
export const TreeQuery = z.object({ depth: z.coerce.number().int().min(1).max(MAX_TREE_DEPTH).default(10) });
export const CreateRelationshipBody = z.object({
  type: z.enum(RELATIONSHIP_TYPES), personA: Id, personB: Id,
  subtype: z.enum(RELATIONSHIP_SUBTYPES).default('UNKNOWN'),
  certainty: z.enum(CERTAINTY).default('REPORTED'),
  startDate: z.string().max(40).nullish(), endDate: z.string().max(40).nullish(), note: z.string().max(2000).default(''),
});
export const RelationshipCertaintyBody = z.object({ certainty: z.enum(CERTAINTY), reason: z.string().trim().min(1).max(2000) });

// ---- governance ---------------------------------------------------------------
export const CreateGrantBody = z.object({
  subjectEmail: Email, role: z.enum(ROLES), branchId: Id.nullable().default(null),
  expiresAt: z.coerce.date().nullish(), reason: z.string().max(500).optional(),
});
export const RevokeGrantBody = z.object({
  reason: z.string().max(500).optional(),
  /** Also revoke administrator grants this admin issued (and theirs, recursively), e.g. after misuse. */
  cascadeAdmins: z.boolean().default(false),
});
export const AuditQuery = z.object({ before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(500).default(200) });
export const CreateInvitationBody = z.object({
  role: z.enum(ROLES).default('VIEWER'), branchId: Id.nullable().default(null),
  email: Email.nullish(), personId: Id.nullish(),
  message: z.string().max(1000).default(''), expiresInDays: z.number().int().min(1).max(30).default(14),
});
export const AcceptInvitationBody = TokenBody.extend({ linkPerson: z.boolean().default(true) });
export const PersonLinkDecisionBody = z.object({ decision: z.enum(['VERIFIED', 'REJECTED', 'REVOKED']) });

// ---- claims ---------------------------------------------------------------------
export const CreateSourceBody = z.object({
  kind: z.enum(SOURCE_KINDS), title: z.string().trim().min(1).max(300), citation: z.string().max(5000).default(''), mediaId: Id.nullish(),
});
export const CreateClaimBody = z.object({
  field: z.enum(CLAIM_FIELDS), value: z.unknown(), confidence: z.enum(CONFIDENCE).default('REPORTED'),
  note: z.string().max(5000).default(''), status: z.enum(['PERSONAL', 'PROPOSED']).default('PROPOSED'),
  sources: z.array(z.object({ sourceId: Id, note: z.string().max(2000).default('') })).max(20).default([]),
  /** Reviewers may record and approve in one step; still a claim + review, never a silent overwrite. */
  approveReason: z.string().trim().min(1).max(2000).optional(),
});
export const ReviewClaimBody = z.object({ decision: z.enum(['APPROVE', 'REJECT']), reason: z.string().trim().min(1).max(2000) });
export const AddEvidenceBody = z.object({ sourceId: Id, note: z.string().max(2000).default('') });

export class ClaimValueError extends Error {
  constructor(message: string) { super(message); this.name = 'ClaimValueError'; }
}

/**
 * Field-specific claim value. Dates are validated against the (lunar) calendar by the domain core.
 * Throws ZodError for shape errors and ClaimValueError for impossible dates.
 */
export function parseClaimValue(field: ClaimField, raw: unknown): Record<string, unknown> {
  const v = z.record(z.string(), z.unknown()).parse(raw);
  if (DATE_FIELDS.has(field)) return { date: parseHistoricalDate(v.date) };
  if (field === 'SEX') return { sex: z.enum(SEX).parse(v.sex) };
  if (field === 'GENERATION_NUMBER' || field === 'ORDER_AMONG_SIBLINGS') return { number: z.number().int().min(0).max(500).parse(v.number) };
  const max = field === 'BIOGRAPHY' ? 20000 : 500;
  return { text: z.string().trim().min(1).max(max).parse(v.text) };
}

export function parseHistoricalDate(v: unknown) {
  try { return validateHistoricalDate(HistoricalDateInput.parse(v)); }
  catch (e) { if (e instanceof DateValidationError) throw new ClaimValueError(e.message); throw e; }
}

// ---- memorials ----------------------------------------------------------------------
export const SetMemorialBody = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('MANUAL'), lunarMonth: z.number().int().min(1).max(12), lunarDay: z.number().int().min(1).max(30), lunarLeap: z.boolean().default(false),
  }),
  z.object({ source: z.literal('DEATH_CLAIM') }),
]).and(z.object({
  leapPolicy: z.enum(LEAP_POLICIES).default('REGULAR_MONTH'),
  day30Policy: z.enum(DAY30_POLICIES).default('LAST_DAY_OF_MONTH'),
  note: z.string().max(2000).default(''),
}));
export const UpcomingMemorialsQuery = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), days: z.coerce.number().int().min(1).max(400).default(60) });
export const RemindersBody = z.object({ enabled: z.boolean(), daysBefore: z.number().int().min(0).max(60).default(3) });

// ---- graves ---------------------------------------------------------------------------
const graveFields = {
  cemetery: z.string().max(300), address: z.string().max(500),
  latitude: z.number().min(-90).max(90).nullable(), longitude: z.number().min(-180).max(180).nullable(),
  accuracyM: z.number().int().min(0).max(100000).nullable(),
  locationVisibility: z.enum(LOCATION_VISIBILITY),
  accessInstructions: z.string().max(5000), description: z.string().max(10000),
};
export const CreateGraveBody = z.object({
  branchId: Id.nullable().default(null), cemetery: graveFields.cemetery.default(''), address: graveFields.address.default(''),
  latitude: graveFields.latitude.default(null), longitude: graveFields.longitude.default(null), accuracyM: graveFields.accuracyM.default(null),
  locationVisibility: graveFields.locationVisibility.default('RESTRICTED'), accessInstructions: graveFields.accessInstructions.default(''),
  description: graveFields.description.default(''), personIds: z.array(Id).max(50).default([]),
});
export const UpdateGraveBody = z.object({
  ...graveFields, addPersonIds: z.array(Id).max(50), reason: z.string().max(1000),
}).partial();
export const GraveEventBody = z.object({
  kind: z.enum(GRAVE_EVENT_KINDS), eventDate: HistoricalDateInput.nullish(), note: z.string().max(5000).default(''), relocatedTo: Id.nullish(),
});

// ---- media and notes ----------------------------------------------------------------------
/** Upload metadata travels in the query string; the body is the raw file (application/octet-stream). */
export const UploadMediaQuery = z.object({
  title: z.string().max(300).default(''), description: z.string().max(5000).default(''), filename: z.string().max(255).default(''),
  personId: Id.optional(), branchId: Id.optional(), visibility: z.enum(['PERSONAL', 'SHARED']).default('SHARED'),
});
export const MediaListQuery = z.object({ personId: Id.optional() });
export const CreateNoteBody = z.object({ body: z.string().trim().min(1).max(20000), personId: Id.nullish(), visibility: z.enum(['PRIVATE', 'SHARED']).default('PRIVATE') });
export const AccountDeletionBody = z.object({
  password: z.string().max(200),
  /** The user must type this word, so deletion cannot happen by a stray click. */
  confirm: z.literal('DELETE'),
});
export const WorkspaceDeleteBody = z.object({ dryRun: z.boolean().default(true), password: z.string().max(200).optional() });
export const ImportUploadQuery = z.object({ filename: z.string().max(255).default(''), branchId: Id.optional() });
/** Per GEDCOM record: create a new person (default), skip it, or add its facts as proposals to an existing person. */
export const ImportCommitBody = z.object({
  decisions: z.record(z.string().max(40), z.union([z.enum(['NEW', 'SKIP']), z.object({ mergeInto: Id })])).default({}),
});
export const OfflineSnapshotQuery = z.object({ branchId: Id.optional() });
export const OfflineCheckBody = z.object({ leaseIds: z.array(Id).max(100) });
export const UpdateNoteBody = z.object({ body: z.string().trim().min(1).max(20000) });

/** Input type of a schema (what a client sends). */
export type Input<S extends z.ZodType> = z.input<S>;
