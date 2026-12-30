/**
 * Scoped, delegable authorization (RBAC roles + hierarchical scope + grant chain).
 * Pure functions: no I/O. The API layer loads grants and branch trees, then calls these.
 *
 * Model: Grant = (subject, role, scope, grantor grant, expiry, revocation).
 * Scope  = clan, or a branch inside a clan (covers its descendants).
 * See docs/governance/authorization.md for the specification and invariants.
 */

export const ACTIONS = [
  'clan.manage',          // edit clan profile, settings
  'branch.manage',        // create/rename/move branches inside scope
  'person.read',
  'person.edit',          // create/update persons inside scope
  'relationship.edit',
  'claim.submit',
  'claim.review',         // approve / reject proposed claims
  'grant.create',         // delegate (further limited by DELEGABLE_ROLES)
  'grant.revoke',
  'invite.create',
  'audit.read',
  'media.upload',
  'media.read',
  'grave.read_exact',     // exact GPS coordinates
] as const;
export type Action = (typeof ACTIONS)[number];

export const ROLES = ['CLAN_ADMIN', 'BRANCH_MANAGER', 'EDITOR', 'CONTRIBUTOR', 'VIEWER'] as const;
export type Role = (typeof ROLES)[number];

const VIEWER: Action[] = ['person.read', 'media.read'];
const CONTRIBUTOR: Action[] = [...VIEWER, 'claim.submit', 'media.upload'];
const EDITOR: Action[] = [...CONTRIBUTOR, 'person.edit', 'relationship.edit', 'grave.read_exact'];
const BRANCH_MANAGER: Action[] = [
  ...EDITOR, 'claim.review', 'branch.manage', 'grant.create', 'grant.revoke', 'invite.create', 'audit.read',
];
const CLAN_ADMIN: Action[] = [...BRANCH_MANAGER, 'clan.manage'];

export const ROLE_PERMISSIONS: Readonly<Record<Role, ReadonlySet<Action>>> = {
  VIEWER: new Set(VIEWER),
  CONTRIBUTOR: new Set(CONTRIBUTOR),
  EDITOR: new Set(EDITOR),
  BRANCH_MANAGER: new Set(BRANCH_MANAGER),
  CLAN_ADMIN: new Set(CLAN_ADMIN),
};

/** Roles a holder of a role may hand out. Never stronger than the holder's own role. */
export const DELEGABLE_ROLES: Readonly<Record<Role, readonly Role[]>> = {
  CLAN_ADMIN: ['CLAN_ADMIN', 'BRANCH_MANAGER', 'EDITOR', 'CONTRIBUTOR', 'VIEWER'],
  BRANCH_MANAGER: ['BRANCH_MANAGER', 'EDITOR', 'CONTRIBUTOR', 'VIEWER'],
  EDITOR: [],
  CONTRIBUTOR: [],
  VIEWER: [],
};

/** CLAN_ADMIN can only exist at clan scope (a branch-scoped "clan admin" is a contradiction). */
export function roleAllowedAtScope(role: Role, scope: Scope): boolean {
  return role !== 'CLAN_ADMIN' || scope.branchId === null;
}

export interface Scope { clanId: string; branchId: string | null }

export interface Grant {
  id: string;
  subjectId: string;
  role: Role;
  scope: Scope;
  /** Grant that authorised this one; null only for the clan founder bootstrap grant. */
  grantedByGrantId: string | null;
  grantedBy: string | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

/** Parent lookup of branches for one clan. Unknown branch -> undefined. */
export interface BranchTree {
  parentOf(clanId: string, branchId: string): string | null | undefined;
}

export function mapBranchTree(entries: Array<{ clanId: string; branchId: string; parentId: string | null }>): BranchTree {
  const m = new Map(entries.map(e => [`${e.clanId}/${e.branchId}`, e.parentId] as const));
  return { parentOf: (c, b) => m.get(`${c}/${b}`) };
}

/** True if `outer` covers `inner`. Cross-clan is always false; unknown branches fail closed. */
export function scopeContains(tree: BranchTree, outer: Scope, inner: Scope): boolean {
  if (outer.clanId !== inner.clanId) return false;
  if (outer.branchId === null) {
    // Clan-wide grant covers any branch known to the clan (or the clan itself).
    return inner.branchId === null || tree.parentOf(inner.clanId, inner.branchId) !== undefined;
  }
  if (inner.branchId === null) return false;
  let cur: string | null | undefined = inner.branchId;
  for (let hops = 0; cur !== null && cur !== undefined && hops < 1000; hops++) {
    if (cur === outer.branchId) return true;
    cur = tree.parentOf(inner.clanId, cur);
  }
  return false;
}

function grantIsLive(g: Grant, now: Date): boolean {
  return g.revokedAt === null && (g.expiresAt === null || g.expiresAt > now);
}

/**
 * Grants that are valid now. A grant is effective only if its whole authorising chain is live
 * and each link was itself allowed to issue it at that scope (revocation cascades).
 */
export function effectiveGrants(all: readonly Grant[], tree: BranchTree, now: Date): Grant[] {
  const byId = new Map(all.map(g => [g.id, g] as const));
  const memo = new Map<string, boolean>();
  const check = (g: Grant, depth: number): boolean => {
    const cached = memo.get(g.id);
    if (cached !== undefined) return cached;
    memo.set(g.id, false); // cycle guard: fail closed
    let ok = grantIsLive(g, now) && roleAllowedAtScope(g.role, g.scope) && depth < 50;
    if (ok && g.grantedByGrantId !== null) {
      const parent = byId.get(g.grantedByGrantId);
      ok = !!parent
        && parent.scope.clanId === g.scope.clanId
        && check(parent, depth + 1)
        && ROLE_PERMISSIONS[parent.role].has('grant.create')
        && DELEGABLE_ROLES[parent.role].includes(g.role)
        && scopeContains(tree, parent.scope, g.scope);
    } else if (ok) {
      // Root grants: only a clan-scope CLAN_ADMIN may have no parent (founder bootstrap).
      ok = g.role === 'CLAN_ADMIN' && g.scope.branchId === null;
    }
    memo.set(g.id, ok);
    return ok;
  };
  return all.filter(g => check(g, 0));
}

export interface Decision { allowed: boolean; reason: string; grantId?: string }

/** Can the subject perform `action` on `target`? Fail-closed. */
export function authorize(
  grants: readonly Grant[], tree: BranchTree, subjectId: string, action: Action, target: Scope, now = new Date(),
): Decision {
  for (const g of effectiveGrants(grants, tree, now)) {
    if (g.subjectId !== subjectId) continue;
    if (!ROLE_PERMISSIONS[g.role].has(action)) continue;
    if (scopeContains(tree, g.scope, target)) return { allowed: true, reason: 'granted', grantId: g.id };
  }
  return { allowed: false, reason: 'no_effective_grant' };
}

/**
 * May `grantorId` give `role` at `scope`? Returns the authorising grant to be stored as the chain link.
 * Enforces: grantor holds grant.create in a covering scope, role is delegable by the grantor's role,
 * granted permissions are a subset of the grantor's, scope is inside the grantor's scope, same clan.
 */
export function authorizeDelegation(
  grants: readonly Grant[], tree: BranchTree, grantorId: string, role: Role, scope: Scope, now = new Date(),
): Decision {
  if (!roleAllowedAtScope(role, scope)) return { allowed: false, reason: 'role_not_allowed_at_scope' };
  for (const g of effectiveGrants(grants, tree, now)) {
    if (g.subjectId !== grantorId) continue;
    if (!ROLE_PERMISSIONS[g.role].has('grant.create')) continue;
    if (!DELEGABLE_ROLES[g.role].includes(role)) continue;
    const mine = ROLE_PERMISSIONS[g.role];
    if (![...ROLE_PERMISSIONS[role]].every(a => mine.has(a))) continue;
    if (!scopeContains(tree, g.scope, scope)) continue;
    return { allowed: true, reason: 'delegation_allowed', grantId: g.id };
  }
  return { allowed: false, reason: 'delegation_denied' };
}

/** May `actorId` revoke `target`? Needs grant.revoke over the target's scope and strictly not self-protecting. */
export function authorizeRevocation(
  grants: readonly Grant[], tree: BranchTree, actorId: string, target: Grant, now = new Date(),
): Decision {
  for (const g of effectiveGrants(grants, tree, now)) {
    if (g.subjectId !== actorId || g.id === target.id) continue;
    if (!ROLE_PERMISSIONS[g.role].has('grant.revoke')) continue;
    if (!scopeContains(tree, g.scope, target.scope)) continue;
    // Cannot revoke a grant that is stronger than any of your own at that scope.
    if (!DELEGABLE_ROLES[g.role].includes(target.role)) continue;
    return { allowed: true, reason: 'revocation_allowed', grantId: g.id };
  }
  return { allowed: false, reason: 'revocation_denied' };
}
