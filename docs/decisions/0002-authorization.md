# ADR 0002: Authorization model

Status: accepted

Roles (RBAC) are bound to a scope in a clan/branch hierarchy (scoped, relationship-style) and form a delegation chain. A grant is effective only if every grant in its authorising chain is live, was allowed to delegate that role, and covers the scope. Revocation of any link cascades. Authorization is a pure function (`packages/core/src/authz.ts`) over grants loaded server-side, fail-closed on unknown scopes. Full policy engines (OPA, Zanzibar-style stores) were rejected as unnecessary for five roles and a tree of scopes; the pure function is testable and exhaustive.

Specification: docs/governance/authorization.md.
