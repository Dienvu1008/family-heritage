import type { FastifyRequest } from 'fastify';
import type { Action, BranchTree, Grant, Scope } from '@fh/core';
import type { Db, Queryable } from './db.js';
import type { Storage } from './storage.js';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string) { super(message ?? code); }
}

export interface Account {
  id: string; email: string; displayName: string; emailVerified: boolean;
  /** Current session (for device management and step-up). */
  sessionId: string;
  /** When this session last completed a second factor. */
  mfaAt: Date | null;
}

export interface AuthzCtx { grants: Grant[]; tree: BranchTree; branchIds: string[]; effective: Grant[] }

/** Authenticated request inside a clan the caller is a member of. */
export interface ClanReq {
  acct: Account;
  clanId: string;
  ctx: AuthzCtx;
  scope(branchId?: string | null): Scope;
  can(action: Action, branchId?: string | null): boolean;
  require(action: Action, branchId?: string | null): void;
  checkBranch(branchId: string | null | undefined): void;
  readAll: boolean;
  readBranches: string[];
}

export interface Mailer { send(to: string, subject: string, body: string, q?: Queryable): Promise<void> }

/** Shared services passed to route modules. */
export interface Kit {
  db: Db;
  now(): Date;
  storage: Storage;
  mailer: Mailer;
  publicUrl: string;
  maxUploadBytes: number;
  /** Per-clan storage quota when the clan has none set. */
  defaultClanQuotaBytes: number;
  authenticate(req: FastifyRequest): Promise<Account>;
  loadCtx(q: Queryable, clanId: string): Promise<AuthzCtx>;
  clanRequest(req: FastifyRequest, q?: Queryable): Promise<ClanReq>;
  /** Person row if visible to the caller, else 404. */
  visiblePerson(c: ClanReq, id: string, q?: Queryable): Promise<any>;
  audit(q: Queryable, clanId: string | null, actor: string, action: string, targetType: string, targetId: string | null,
    before: unknown, after: unknown, reason?: string): Promise<void>;
  /** SQL predicate on persons alias; params $1..$4 from visParams. */
  VISIBLE(alias?: string): string;
  visParams(c: ClanReq): unknown[];
  personDto(r: any): any;
  /**
   * Before governance actions (grants, revocations, invitations, clan settings): enforces the clan's
   * "administrators must use MFA" policy and a recent second factor for accounts with MFA.
   */
  governanceGuard(c: ClanReq): Promise<void>;
  /** Accounts with MFA need a recent second factor on this session. */
  requireStepUp(a: Account): Promise<void>;
  checkPassword(accountId: string, password: string): Promise<void>;
  deletionCoolingDays: number;
  mediaRetentionDays: number;
}

/** States of a person record visible beyond its owner. */
export const SHARED_STATES = ['SHARED', 'PROPOSED', 'APPROVED', 'OFFICIAL'];
