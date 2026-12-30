# Threat model

Method: STRIDE over the data flows browser ⇄ API ⇄ PostgreSQL / object storage / mail outbox. Assets in order of sensitivity: private research and notes; living persons' data; exact grave locations; account credentials and sessions; governance (who can change official records); official historical records (integrity).

## Actors
- Anonymous Internet user; holder of a leaked invitation link; ordinary member; branch manager acting outside their branch; malicious or compromised administrator; member whose access was revoked; operator with database access (trusted, out of scope except for backups).

## Threats and controls

| # | Threat | Control | Status / test |
|---|---|---|---|
| S1 | Credential stuffing / brute force | scrypt (N=2^15) password hashes; 10/min rate limit on auth routes per IP; identical response for unknown accounts; constant work for unknown emails | api auth tests |
| S2 | Session theft via XSS | HttpOnly SameSite=Strict cookie (token not readable by JS); strict CSP (`script-src 'self'`, no inline scripts); React escaping; no `dangerouslySetInnerHTML` | api cookie test |
| S3 | CSRF | SameSite=Strict + mandatory `X-FH-CSRF` header on cookie-authenticated writes; no CORS | api csrf test |
| S4 | Session reuse after logout / password change | server-side sessions, revoked on logout, logout-all, password change (others) and reset (all) | api tests |
| S5 | Account takeover via recovery | single-use 1 h reset tokens, hashed, fragment URL; no enumeration | api reset test |
| T1 | Silent change of official facts | claims immutable after submission (DB trigger), supersede-only, mandatory review reason, append-only audit | her claims tests |
| T2 | Audit tampering | `audit_log` UPDATE/DELETE/TRUNCATE blocked by triggers; grants undeletable | api audit test |
| R1 | Repudiation of governance changes | actor, time, before/after, reason recorded in the same transaction | api/her audit assertions |
| I1 | Cross-tenant access / IDOR | membership check returns 404; every query filters by URL clan; composite FKs | api isolation tests |
| I2 | Private data leak through search, graph, exports, notifications, audit | single visibility predicate; owner-only queries; export excludes PERSONAL; audit payloads exclude private content; reminders re-check access | api/her privacy tests, e2e |
| I3 | Exact grave location disclosure | approximation (0.01°) or hiding by default; exact only with `grave.read_exact`; coordinates kept out of audit | her grave tests |
| I4 | Malicious upload (stored XSS, polyglots) | content sniffing allow-list; SVG/HTML rejected; served with `nosniff`, `CSP: sandbox`, attachment for documents; server-generated storage keys (no path traversal) | her media tests |
| I5 | Lingering access after scope change | owner clause applies only to personal records; no client-side data cache | api/her regression tests |
| E1 | Privilege escalation via delegation | subset + scope + delegable-role checks; chain re-validated per request | core/authz, api governance |
| E2 | Escalation via invitation | inviter authority checked at creation and acceptance; token alone never authenticates | her invitation tests |
| E3 | Escalation by forging grant rows | DB CHECKs (root only for founder admin); chain validation rejects forged/cyclic chains | core/authz forged-chain test |
| D1 | Request floods / large payloads | JSON body limit 1 MB, upload limit 25 MB (configurable), page limits, rate limits on auth and public invitation endpoints | her oversize test |
| D2 | Expensive graph queries | depth limits on tree views (≤30); cycle check is linear in ancestors (benchmarked) | bench |

## Residual risks (accepted or planned)
- Rate limiting is in-memory per process; multi-instance deployments need a shared store (Redis) or edge limiting. **Planned.**
- No MFA yet. **Planned** (TOTP/WebAuthn) for administrators.
- No malware scanning of uploads; files are never executed or rendered in the app origin. Add ClamAV in the storage pipeline for large deployments.
- A compromised administrator can approve false facts; mitigated by audit trail and history, not prevented.
- Database operators can read everything; encryption at rest is delegated to the platform (see privacy-model.md).
