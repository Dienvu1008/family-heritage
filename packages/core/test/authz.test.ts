import { describe, expect, it } from 'vitest';
import {
  authorize, authorizeDelegation, authorizeRevocation, effectiveGrants, mapBranchTree, scopeContains,
  ROLES, ROLE_PERMISSIONS, DELEGABLE_ROLES, type Grant, type Role, type Scope,
} from '../src/index.js';

const C1 = 'clan1', C2 = 'clan2';
const tree = mapBranchTree([
  { clanId: C1, branchId: 'A', parentId: null }, { clanId: C1, branchId: 'A1', parentId: 'A' },
  { clanId: C1, branchId: 'A2', parentId: 'A' }, { clanId: C1, branchId: 'B', parentId: null },
  { clanId: C2, branchId: 'X', parentId: null },
]);
const now = new Date('2025-01-01T00:00:00Z');
let n = 0;
const g = (subjectId: string, role: Role, scope: Scope, extra: Partial<Grant> = {}): Grant => ({
  id: `g${++n}`, subjectId, role, scope, grantedByGrantId: null, grantedBy: null, createdAt: new Date('2020-01-01T00:00:00Z'), expiresAt: null, revokedAt: null, ...extra,
});
const clan = (clanId = C1): Scope => ({ clanId, branchId: null });
const br = (branchId: string, clanId = C1): Scope => ({ clanId, branchId });

function world() {
  const admin = g('admin', 'CLAN_ADMIN', clan());
  const mgrA = g('mgrA', 'BRANCH_MANAGER', br('A'), { grantedByGrantId: admin.id, grantedBy: 'admin' });
  const mgrB = g('mgrB', 'BRANCH_MANAGER', br('B'), { grantedByGrantId: admin.id, grantedBy: 'admin' });
  const edA2 = g('edA2', 'EDITOR', br('A2'), { grantedByGrantId: mgrA.id, grantedBy: 'mgrA' });
  return { admin, mgrA, mgrB, edA2, all: [admin, mgrA, mgrB, edA2] };
}

describe('scope containment', () => {
  it('covers self and descendants only', () => {
    expect(scopeContains(tree, br('A'), br('A'))).toBe(true);
    expect(scopeContains(tree, br('A'), br('A1'))).toBe(true);
    expect(scopeContains(tree, br('A1'), br('A'))).toBe(false);
    expect(scopeContains(tree, br('A'), br('B'))).toBe(false);
    expect(scopeContains(tree, br('A'), clan())).toBe(false);
    expect(scopeContains(tree, clan(), br('B'))).toBe(true);
  });
  it('never crosses clans and fails closed on unknown branches', () => {
    expect(scopeContains(tree, clan(C1), br('X', C2))).toBe(false);
    expect(scopeContains(tree, clan(C1), br('X', C1))).toBe(false);
    expect(scopeContains(tree, br('A'), br('ghost'))).toBe(false);
  });
});

describe('authorize', () => {
  const w = world();
  it('branch manager acts inside own branch tree but not in sibling branch (no automatic authority over B)', () => {
    expect(authorize(w.all, tree, 'mgrA', 'person.edit', br('A1'), now).allowed).toBe(true);
    expect(authorize(w.all, tree, 'mgrA', 'person.edit', br('B'), now).allowed).toBe(false);
    expect(authorize(w.all, tree, 'mgrA', 'person.edit', clan(), now).allowed).toBe(false);
    expect(authorize(w.all, tree, 'mgrA', 'clan.manage', br('A'), now).allowed).toBe(false);
  });
  it('editor cannot review claims or delegate', () => {
    expect(authorize(w.all, tree, 'edA2', 'claim.review', br('A2'), now).allowed).toBe(false);
    expect(authorize(w.all, tree, 'edA2', 'grant.create', br('A2'), now).allowed).toBe(false);
  });
  it('cross-clan access is denied even for a clan admin', () => {
    expect(authorize(w.all, tree, 'admin', 'person.read', clan(C2), now).allowed).toBe(false);
    expect(authorize(w.all, tree, 'admin', 'person.read', br('X', C2), now).allowed).toBe(false);
  });
  it('unknown subject is denied', () => {
    expect(authorize(w.all, tree, 'nobody', 'person.read', clan(), now).allowed).toBe(false);
  });
  it('expired and revoked grants do not authorize', () => {
    const exp = g('e', 'VIEWER', clan(), { grantedByGrantId: w.admin.id, expiresAt: new Date('2024-12-31') });
    const rev = g('r', 'VIEWER', clan(), { grantedByGrantId: w.admin.id, revokedAt: new Date('2024-06-01') });
    expect(authorize([...w.all, exp, rev], tree, 'e', 'person.read', clan(), now).allowed).toBe(false);
    expect(authorize([...w.all, exp, rev], tree, 'r', 'person.read', clan(), now).allowed).toBe(false);
  });
});

describe('revocation cascades through the delegation chain', () => {
  it('revoking a branch manager disables everything they granted', () => {
    const w = world();
    const revoked = w.all.map(x => (x.id === w.mgrA.id ? { ...x, revokedAt: now } : x));
    expect(authorize(revoked, tree, 'mgrA', 'person.read', br('A'), now).allowed).toBe(false);
    expect(authorize(revoked, tree, 'edA2', 'person.edit', br('A2'), now).allowed).toBe(false);
    expect(authorize(revoked, tree, 'mgrB', 'person.edit', br('B'), now).allowed).toBe(true);
  });
  it('expiry of the authorising grant disables children', () => {
    const w = world();
    const all = w.all.map(x => (x.id === w.mgrA.id ? { ...x, expiresAt: new Date('2024-01-01') } : x));
    expect(authorize(all, tree, 'edA2', 'person.read', br('A2'), now).allowed).toBe(false);
  });
});

describe('delegation (no privilege escalation)', () => {
  const w = world();
  const d = (who: string, role: Role, scope: Scope) => authorizeDelegation(w.all, tree, who, role, scope, now).allowed;
  it('admin can delegate anything in clan', () => {
    for (const r of ROLES) expect(d('admin', r, r === 'CLAN_ADMIN' ? clan() : br('B'))).toBe(true);
  });
  it('branch manager can delegate within own subtree only', () => {
    expect(d('mgrA', 'EDITOR', br('A1'))).toBe(true);
    expect(d('mgrA', 'BRANCH_MANAGER', br('A2'))).toBe(true);
    expect(d('mgrA', 'EDITOR', br('B'))).toBe(false);
    expect(d('mgrA', 'EDITOR', clan())).toBe(false);
  });
  it('cannot grant stronger than own role', () => {
    expect(d('mgrA', 'CLAN_ADMIN', clan())).toBe(false);
    expect(d('mgrA', 'CLAN_ADMIN', br('A'))).toBe(false);
  });
  it('CLAN_ADMIN at branch scope is never valid', () => {
    expect(d('admin', 'CLAN_ADMIN', br('A'))).toBe(false);
  });
  it('editors and viewers cannot delegate at all', () => {
    for (const r of ROLES) expect(d('edA2', r, br('A2'))).toBe(false);
  });
  it('cross-clan delegation is denied', () => {
    expect(d('admin', 'VIEWER', clan(C2))).toBe(false);
    expect(d('admin', 'VIEWER', br('X', C2))).toBe(false);
  });
  it('a forged grant whose chain is invalid grants nothing (escalation via data tampering)', () => {
    // mgrA row claims to have been issued by editor edA2 (who cannot delegate) -> chain invalid
    const forged = g('evil', 'BRANCH_MANAGER', br('A'), { grantedByGrantId: w.edA2.id });
    expect(authorize([...w.all, forged], tree, 'evil', 'person.read', br('A'), now).allowed).toBe(false);
    // clan admin without parent is a founder bootstrap only at clan scope
    const rootBranchAdmin = g('evil2', 'BRANCH_MANAGER', br('A'));
    expect(authorize([...w.all, rootBranchAdmin], tree, 'evil2', 'person.read', br('A'), now).allowed).toBe(false);
    // grant escaping the parent's scope
    const escape = g('evil3', 'EDITOR', br('B'), { grantedByGrantId: w.mgrA.id });
    expect(authorize([...w.all, escape], tree, 'evil3', 'person.read', br('B'), now).allowed).toBe(false);
    // cyclic chain
    const c1 = g('c', 'CLAN_ADMIN', clan(), { grantedByGrantId: 'cyc2' }); c1.id = 'cyc1';
    const c2 = g('c', 'CLAN_ADMIN', clan(), { grantedByGrantId: 'cyc1' }); c2.id = 'cyc2';
    expect(effectiveGrants([c1, c2], tree, now)).toHaveLength(0);
  });
});

describe('role definitions', () => {
  it('permissions are strictly nested and delegation never exceeds own permissions', () => {
    for (let i = 1; i < ROLES.length; i++) {
      const stronger = ROLE_PERMISSIONS[ROLES[i - 1]!], weaker = ROLE_PERMISSIONS[ROLES[i]!];
      expect([...weaker].every(a => stronger.has(a))).toBe(true);
      expect(stronger.size).toBeGreaterThan(weaker.size);
    }
    for (const r of ROLES) for (const d of DELEGABLE_ROLES[r]) {
      expect([...ROLE_PERMISSIONS[d]].every(a => ROLE_PERMISSIONS[r].has(a))).toBe(true);
    }
  });
});

describe('clan admin handover (peer admins)', () => {
  it('revoking the founder does not cascade to admins they appointed, but does cascade to their branch delegations', () => {
    const w = world();
    const admin2 = g('admin2', 'CLAN_ADMIN', clan(), { grantedByGrantId: w.admin.id, createdAt: new Date('2021-01-01') });
    const all = [...w.all, admin2].map(x => (x.id === w.admin.id ? { ...x, revokedAt: new Date('2022-01-01') } : x));
    expect(authorize(all, tree, 'admin2', 'clan.manage', clan(), now).allowed).toBe(true);
    expect(authorize(all, tree, 'admin', 'person.read', clan(), now).allowed).toBe(false);
    expect(authorize(all, tree, 'mgrA', 'person.read', br('A'), now).allowed).toBe(false);
  });
  it('an admin grant issued after the issuer was revoked is invalid', () => {
    const w = world();
    const late = g('late', 'CLAN_ADMIN', clan(), { grantedByGrantId: w.admin.id, createdAt: new Date('2023-01-01') });
    const all = [...w.all, late].map(x => (x.id === w.admin.id ? { ...x, revokedAt: new Date('2022-01-01') } : x));
    expect(authorize(all, tree, 'late', 'person.read', clan(), now).allowed).toBe(false);
  });
  it('a grant is not effective before it was created', () => {
    const w = world();
    expect(authorize(w.all, tree, 'mgrA', 'person.read', br('A'), new Date('2019-01-01')).allowed).toBe(false);
  });
});

describe('expiry bound (regression: temporary admin minting permanent admins)', () => {
  it('a grant without expiry issued by an expiring grant is invalid; one capped at the parent expiry is valid until then', () => {
    const w = world();
    const tempAdmin = g('temp', 'CLAN_ADMIN', clan(), { grantedByGrantId: w.admin.id, expiresAt: new Date('2025-06-01') });
    const permanent = g('sock', 'CLAN_ADMIN', clan(), { grantedByGrantId: tempAdmin.id, createdAt: new Date('2024-01-01') });
    const capped = g('ok', 'CLAN_ADMIN', clan(), { grantedByGrantId: tempAdmin.id, createdAt: new Date('2024-01-01'), expiresAt: new Date('2025-06-01') });
    const all = [...w.all, tempAdmin, permanent, capped];
    expect(authorize(all, tree, 'sock', 'person.read', clan(), now).allowed).toBe(false);
    expect(authorize(all, tree, 'ok', 'person.read', clan(), now).allowed).toBe(true);
    expect(authorize(all, tree, 'ok', 'person.read', clan(), new Date('2025-07-01')).allowed).toBe(false);
  });
});

describe('revocation authority', () => {
  it('anyone may resign their own grant', () => {
    const w = world();
    expect(authorizeRevocation(w.all, tree, 'edA2', w.edA2, now).allowed).toBe(true);
    expect(authorizeRevocation(w.all, tree, 'admin', w.admin, now).allowed).toBe(true);
  });
  const w = world();
  it('manager can revoke grants in own subtree, not siblings, not stronger-than-delegable', () => {
    expect(authorizeRevocation(w.all, tree, 'mgrA', w.edA2, now).allowed).toBe(true);
    expect(authorizeRevocation(w.all, tree, 'mgrA', w.mgrB, now).allowed).toBe(false);
    expect(authorizeRevocation(w.all, tree, 'mgrA', w.admin, now).allowed).toBe(false);
    expect(authorizeRevocation(w.all, tree, 'edA2', w.mgrA, now).allowed).toBe(false);
  });
});

