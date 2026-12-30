# Authorization specification

Actions, roles and delegation tables live in `packages/core/src/authz.ts` and are the source of truth.

| Role | Adds over previous | May delegate |
|---|---|---|
| VIEWER | person.read, media.read | none |
| CONTRIBUTOR | claim.submit, media.upload | none |
| EDITOR | person.edit, relationship.edit, grave.read_exact | none |
| BRANCH_MANAGER | claim.review, branch.manage, grant.create/revoke, invite.create, audit.read | BRANCH_MANAGER and below, inside own subtree |
| CLAN_ADMIN (clan scope only) | clan.manage | all roles |

## Invariants (all tested in packages/core/test/authz.test.ts)
- AZ-1 No privilege escalation: delegated role is in the grantor's delegable set and its permissions are a subset of the grantor's.
- AZ-2 Scope: a grant's scope lies inside the grantor's scope. Sibling branches never gain authority over each other.
- AZ-3 Revoked or expired grants never authorize; revocation or expiry of a grantor's grant disables all grants derived from it.
- AZ-4 Cross-clan access is denied. Unknown branches fail closed.
- AZ-5 CLAN_ADMIN exists only at clan scope. A grant without parent is valid only as the founder bootstrap (CLAN_ADMIN, clan scope).
- AZ-6 Forged or cyclic chains grant nothing.
- AZ-7 Revocation requires grant.revoke over the target scope and a role the revoker could delegate.

Pending (DB/API layer): AZ-8 grant changes are audited in the same transaction; AZ-9 a clan always keeps at least one live CLAN_ADMIN; AZ-10 all endpoints enforce `authorize()` server-side.
