# Domain invariants

Each invariant lists where it is enforced and which automated test proves it. "DB" means a PostgreSQL constraint or trigger (holds even if application code is wrong); "Core" means the pure domain package; "API" means server-side request handling.

Test files: `core/authz` = packages/core/test/authz.test.ts, `core/lunar` = packages/core/test/lunar.test.ts, `core/dc` = packages/core/test/dates-claims.test.ts, `api` = apps/api/test/api.test.ts, `her` = apps/api/test/heritage.test.ts, `e2e` = e2e/app.spec.ts.

## Genealogy

| ID | Invariant | Rationale | Enforcement | Failure scenario | Test |
|---|---|---|---|---|---|
| GN-1 | A relationship never links a person to themselves. | Meaningless edge; breaks traversal. | DB `CHECK (person_a <> person_b)`; API 422 | Self-parent row inserted by a bug | api "rejects self references…" |
| GN-2 | No person is their own ancestor (parent-child graph is acyclic). | Cycles make ancestor/descendant views infinite and false. | API: recursive ancestor search with no depth cut-off, under a per-clan advisory lock | Two concurrent requests A→B and B→A; a cycle longer than any fixed depth | api "rejects … cycles", "detects cycles through more than 500 generations", "concurrent opposite relationship requests" |
| GN-3 | At most two biological parents per person. Adoptive/step/foster parents are unlimited. | Biology; adoption and remarriage are legitimate and common. | API 422 | Third biological parent | api "supports multiple marriages…" |
| GN-4 | Repeat marriages between the same two people are allowed when dates differ; an identical duplicate is rejected. Spouse edges are unordered. | Historical remarriage exists; exact duplicates are data-entry errors. | DB unique index on (type, a, b, subtype, start_date) + `CHECK (person_a < person_b)` for SPOUSE | Same marriage entered twice, or as (B,A) | api "supports multiple marriages…" |
| GN-5 | Both endpoints of a relationship belong to the relationship's clan. | Tenant isolation. | DB composite FK (clan_id, person_id) | Cross-clan edge via forged ids | api "database rejects cross-clan relationships" |
| GN-6 | Relationships are never deleted; certainty changes are audited with a reason. | Historical preservation. | API (no delete endpoint), audit row with reason | Silent removal of a disputed parentage | api "relationship certainty…" |
| GN-7 | A private (PERSONAL) person cannot be connected to shared persons. | A shared edge would reveal the private person. | API 422 | Private research leaking through relationship lists | api "personal persons are visible to the owner only…" |
| GN-8 | Parentage is part of the child's record: PARENT_CHILD needs `relationship.edit` on the child's branch; SPOUSE needs it on either side. Recording or changing an OFFICIAL edge needs `claim.review`. | Branch boundaries; review gate for official data. | API | Editor of branch X fills the parent slots of a branch Y person, or marks edges official | review-fixes F1, F5/F9 |
| GN-9 | Users who cannot read the whole clan receive one generic `relationship_conflict` for cycle, parent-count and duplicate rejections. | Rejections must not reveal hidden relationships. | API | Probing for a hidden path between two visible persons | review-fixes F5 |

## Governance and authorization

| ID | Invariant | Rationale | Enforcement | Failure scenario | Test |
|---|---|---|---|---|---|
| GV-1 | No privilege escalation: a delegated role's permissions are a subset of the grantor's and the role is in the grantor's delegable set. | Core security requirement. | Core `authorizeDelegation`, re-validated on every request by `effectiveGrants` | Branch manager grants CLAN_ADMIN | core/authz "cannot grant stronger…", api "branch managers have no authority…" |
| GV-2 | A grant's scope lies within the grantor's scope; sibling branches never gain authority over each other. | Delegation boundaries. | Core `scopeContains` (fail-closed for unknown branches) | Manager of A edits branch B | core/authz "scope containment", api governance tests |
| GV-3 | Revoked or expired grants never authorize, and delegated grants derived from them stop working at once (cascade). | Revocation must be effective. | Core `effectiveGrants` evaluates the whole chain on each request | Revoked manager's editor keeps editing | core/authz "revocation cascades", api governance, her "inviter loses authority", e2e revocation |
| GV-4 | Clan administrators are peers: an admin grant is valid if its issuer was valid **when it was issued**, so a founder can hand over. | Handover without destroying the clan. | Core temporal check for CLAN_ADMIN | Founder leaves; all admins lose access | core/authz "clan admin handover" |
| GV-5 | A clan always keeps at least one effective administrator. | Unrecoverable clan otherwise. | API checks the post-revocation state in a locked transaction | Last admin resigns | api "keeps at least one clan admin" |
| GV-6 | CLAN_ADMIN exists only at clan scope; only the founder grant may lack a parent grant. | Prevents forged roots. | DB CHECKs + Core | Inserted root grant for a branch manager | core/authz "forged grant…" |
| GV-7 | Grants are never deleted; every grant/revoke is audited in the same transaction. | Accountability. | DB trigger `grants_no_delete`; API | Covering tracks after misuse | api "audit log is append-only", "audits permission changes" |
| GV-8 | All authorization is server-side; the UI permission summary is a hint only. | Frontend is untrusted. | API on every route | Hidden button bypassed with curl | all api tests call the API directly |
| GV-9 | A grant never outlives the grant that authorised it (expiry capped on creation and checked in chain validation). | Peer admin grants do not cascade, so a temporary admin must not mint permanent admins. | API `capExpiry`; Core `effectiveGrants` | Temporary admin appoints a sock puppet | core/authz "expiry bound", review-fixes F2 |
| GV-10 | Revoking an administrator can cascade to the administrators they appointed (`cascadeAdmins`). | Recovery after misuse of the peer model. | API revoke route | Rogue admin's appointees stay | review-fixes F2 |
| GV-11 | Grants and their delegation checks are evaluated under the clan lock with fresh state. | No TOCTOU with concurrent revocation. | API | Grant issued from a just-revoked grant | design (lock), covered indirectly |
| GV-12 | Only accounts with a verified email can receive grants by email. | Prevents pre-registering someone else's address to capture their grants. | API | Squatter receives an editor grant | review-fixes F3 |

## Privacy

| ID | Invariant | Rationale | Enforcement | Failure scenario | Test |
|---|---|---|---|---|---|
| PR-1 | PERSONAL persons, PERSONAL claims, PRIVATE notes and PERSONAL media are visible only to their owner, never to administrators. | Personal workspace promise. | API: one SQL visibility predicate (`VISIBLE`) used by every person query; owner-only queries for notes/media | Admin search reveals a private cousin | api "personal persons are visible to the owner only…", her "personal claims stay private", her notes, e2e notes |
| PR-2 | Once shared, a record's visibility follows clan scope, also for its creator. | Moving a record or narrowing someone's scope must take effect. | API `VISIBLE` (owner clause only for non-shared states); media read check | Former branch editor keeps seeing records they created | api "moving a person…", her "uploader of shared media loses access…" |
| PR-3 | Exports contain only shared records visible to the caller, never PERSONAL ones (not even the caller's own), and only names for persons not known to be deceased. | Safe export. | API export query | GEDCOM file shared outside the family | her "GEDCOM export…" |
| PR-4 | Exact grave coordinates and access instructions are shown only to holders of `grave.read_exact` or when the grave is marked MEMBERS; others get ~1 km approximation or nothing. Coordinates never enter the audit log. | Grave robbery / location privacy. | API presentation layer, audit payload design | Viewer finds an exact location | her "exact coordinates only for authorised users", "relocation keeps history…" |
| PR-5 | Private content never appears in the shared audit log. | Audit readers are not owners. | API audit payloads | Admin reads a private note via audit | api/her assertions on audit contents |
| PR-6 | Media is only served after authorization, with `nosniff`, sandbox CSP and no-store caching; type is detected from content; active formats (HTML, SVG) are rejected. Uploads are authenticated before the body is read. | Stored XSS, IDOR, memory exhaustion. | API media routes | Uploaded HTML executes in app origin | her "validates content…", review-fixes F7 |
| PR-7 | Sources are listed only if created by the caller or cited by a shared claim on a person visible to the caller. | Source titles describe people. | API | Viewer of branch A reads "birth certificate of <branch B person>" | review-fixes F6 |

## Claims and historical facts

| ID | Invariant | Rationale | Enforcement | Failure scenario | Test |
|---|---|---|---|---|---|
| CL-1 | At most one OFFICIAL claim per person and field. | One official value. | DB partial unique index | Two concurrent approvals | her "multiple claims coexist…" |
| CL-2 | A claim's value is immutable after it leaves PERSONAL; status changes follow the state machine (DB trigger mirrors core `TRANSITIONS`). | No silent overwrite of facts. | DB trigger `claims_guard`; Core `nextStatus` | Script updates an official date in place | her (UPDATE rejected), core/dc "claim lifecycle" |
| CL-3 | Approving a claim supersedes the previous official claim, links it (`superseded_by`) and keeps it. Claims are never deleted. | Historical preservation and traceability. | API transaction + DB trigger | Old value lost | her "approval supersedes…" |
| CL-4 | Every review decision records reviewer and a mandatory reason. | Accountability. | API + DB `CHECK (length(reason) ≥ 1)` | Unexplained change | her (400 without reason) |
| CL-5 | Value and reliability are separate: `confidence` (evidence quality) vs `status` (governance). | Requirement §6. | Schema | "Uncertain" official fact indistinguishable from verified | her facts state DISPUTED/OFFICIAL_VERIFIED |
| CL-6 | Dates are structured (calendar, precision, qualifier, leap flag, original text) and validated; nonexistent lunar dates (e.g. leap month that year lacks) are rejected. | No plain-text lunar dates. | Core `validateHistoricalDate` | 30th of a 29-day lunar month stored | core/dc, her "validates values" |
| CL-7 | AI or import origin is recorded (`origin`); such claims enter as PROPOSED and need human review. | AI proposes, humans decide. | Schema + same review path | AI edits official data | design; no AI producer is implemented yet |

## Multi-tenancy

| ID | Invariant | Enforcement | Test |
|---|---|---|---|
| MT-1 | Every clan-owned row carries `clan_id`; references between clan-owned rows use composite FKs (clan_id, id). | DB | api "database rejects cross-clan…" |
| MT-2 | Non-members receive 404 for every clan resource (existence is not revealed). | API `clanRequest` | api "non-members get 404…" |
| MT-3 | Ids from one clan cannot be used through another clan's URL. | API: all lookups filter by the URL's clan_id | api IDOR test, her media IDOR |

## Invitations

| ID | Invariant | Enforcement | Test |
|---|---|---|---|
| IN-1 | Tokens are random 256-bit secrets stored only as SHA-256 hashes, delivered in the URL fragment. The queued email body (which contains the link) is blanked once delivered or abandoned. | API, mail worker | her "full lifecycle", review-fixes F4 |
| IN-7 | An email-restricted invitation can only be accepted by an account whose email is verified. Open-link invitations need no verification. | API | review-fixes F3 |
| IN-2 | Single use; acceptance by the same account is idempotent; others get 410. | API with row lock | her "full lifecycle", "open links are single-use" |
| IN-3 | Expired, revoked or declined invitations cannot be accepted. | API | her |
| IN-4 | The inviter's delegation authority is checked when creating **and** when accepting. | Core `authorizeDelegation` | her "cannot exceed the inviter authority" |
| IN-5 | A link or QR code never authenticates; the recipient must log in, and an email-restricted invitation requires that email. | API | her (401 / 403), e2e |
| IN-6 | Accepting while already holding an equal or stronger covering grant creates no duplicate grant. | API | her "does not create a duplicate grant" |

## Memorials

| ID | Invariant | Enforcement | Test |
|---|---|---|---|
| ME-1 | Memorial dates are stored as explicit lunar month/day/leap with an explicit policy; they are never recomputed silently. Adjustments (leap month absent, day 30 in a 29-day month) are reported with each occurrence. | Schema, Core `memorialOccurrence` | core/lunar memorial tests, her memorials |
| ME-2 | Lunar conversion round-trips for every day 1900-2100 and matches published reference dates. | Core | core/lunar |
| ME-3 | Reminders are sent only to subscribers whose current grants still let them see the person; each occurrence at most once. | API job | her "reminders go only to subscribers…" |
