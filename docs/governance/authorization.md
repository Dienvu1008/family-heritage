# Authorization specification

Source of truth: `packages/core/src/authz.ts` (pure functions, exhaustively tested). The API loads a clan's grants and branch tree on each request and evaluates them; nothing is cached across requests, so revocation is immediate.

## Model
- **Subject**: an account.
- **Role**: VIEWER ⊂ CONTRIBUTOR ⊂ EDITOR ⊂ BRANCH_MANAGER ⊂ CLAN_ADMIN (strictly nested permission sets).
- **Scope**: the clan, or a branch (covers its whole subtree). Unknown branches fail closed. Scopes never cross clans.
- **Action**: see table.
- **Delegation**: each grant references the grant that authorised it (`granted_by_grant_id`) and the grantor.
- **Expiry / revocation**: timestamps; grants are never deleted.

| Role | Adds | May delegate |
|---|---|---|
| VIEWER | person.read, media.read | – |
| CONTRIBUTOR | claim.submit, media.upload | – |
| EDITOR | person.edit, relationship.edit, grave.read_exact | – |
| BRANCH_MANAGER | claim.review, branch.manage, grant.create, grant.revoke, invite.create, audit.read | BRANCH_MANAGER and below, inside own subtree |
| CLAN_ADMIN (clan scope only) | clan.manage | all roles |

Personal workspace actions (own notes, own personal persons/claims/media) require only clan membership (any effective grant).

## Effective grant
A grant G is effective at time t iff:
1. G is live at t (created ≤ t, not revoked by t, not expired by t);
2. G's role is allowed at its scope (CLAN_ADMIN only at clan scope);
3. if G has no parent: G is a clan-scope CLAN_ADMIN (founder bootstrap);
4. otherwise the parent P is in the same clan, holds `grant.create`, may delegate G's role, its scope contains G's scope, and P is effective
   - at t, for delegated roles: revoking or expiring P cascades to G;
   - at G's creation time, for CLAN_ADMIN: administrators are peers, so a founder can hand over and leave;
5. G does not outlive P: if P has an expiry, G has one no later than P's (the API caps it on creation). Without this, a temporary admin could mint permanent admins because peer admin grants do not cascade. Revoking an admin with `cascadeAdmins: true` also revokes the admin grants they issued, recursively.

Grants by email go only to accounts with a verified email address.

Cycles in the chain, unknown parents, and chains deeper than 50 fail closed.

## Decisions
- `authorize(subject, action, target)`: some effective grant of the subject has the action and its scope contains the target.
- `authorizeDelegation(grantor, role, scope)`: the role is allowed at the scope, and some effective grant of the grantor has `grant.create`, lists the role as delegable, has a superset of its permissions, and contains the scope. The returned grant id becomes the new grant's parent.
- `authorizeRevocation(actor, target)`: the actor resigns their own grant, or holds `grant.revoke` over the target's scope with a role that could delegate the target's role. A clan must keep at least one effective CLAN_ADMIN after the revocation (checked in the API under a lock).
- Invitations re-run `authorizeDelegation` for the inviter at acceptance time.

## Invariants
GV-1…GV-8 in docs/domain/invariants.md.

## Why not a policy engine
Five roles and a scope tree are fully expressed by ~200 lines of pure code with exhaustive tests. OPA/Cedar/Zanzibar-style stores would add a service, a policy language and a consistency boundary without a requirement that needs them (ADR 0002). The model can later be translated into a relationship-based store (subject–role–scope tuples map directly) if cross-clan sharing or very large tenants require it.
