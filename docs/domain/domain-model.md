# Domain model

## Glossary (Vietnamese ↔ English)

| Term | Meaning |
|---|---|
| Dòng họ (Clan) | Independent tenant: its own governance, members, records. |
| Chi / nhánh (Branch) | Sub-group in a clan; branches form a tree. Authority is granted per branch subtree. |
| Gia phả | The genealogy record of a clan. |
| Person (Hồ sơ người) | A person in the genealogy, living or historical. Not an account. |
| UserAccount (Tài khoản) | Someone who logs in. May manage many persons; need not be any of them. |
| PersonIdentityLink | Verified statement "this account is this person". |
| Grant (Quyền) | Role + scope given to an account, with grantor chain, expiry and revocation. |
| Claim (Thông tin / đề xuất) | One asserted value for one field of one person, with confidence and status. |
| Source / Evidence (Nguồn) | Where a claim comes from: genealogy book, civil record, gravestone, oral account… |
| Official fact | The claim currently in OFFICIAL status for a (person, field). |
| Ngày giỗ (Memorial) | Annual death anniversary, observed on the lunar date. |
| Mộ phần (Grave) | Burial location, with relocation history and location privacy. |
| Sổ tay riêng (Personal workspace) | Notes and records visible only to their owner. |

## Aggregates and boundaries

```
Clan ──< Branch (tree)                      Account ──< Session
  │                                            │
  ├──< Grant (subject=Account, scope=Clan|Branch, parent=Grant)   ← governance aggregate
  ├──< Invitation (role, scope, token hash)
  ├──< Person ──< Claim ──< Evidence >── Source ──? Media
  │      │  └──< ClaimReview
  │      ├──< Relationship (PARENT_CHILD a→b | SPOUSE a<b)
  │      ├── Memorial (lunar month/day/leap + policy)
  │      ├──< PersonIdentityLink >── Account
  │      └──< Note (owner, PRIVATE|SHARED)
  ├──< Grave ──< GravePerson >── Person ; Grave ──< GraveEvent
  └──< Media (metadata; blob in object storage)
AuditLog (append-only, per clan)
```

- **Genealogy graph.** Persons are nodes, relationships are typed edges. Trees are projections computed by recursive queries (ancestors, descendants), not a stored structure. This supports multiple marriages, adoption, step-families, uncertain parentage, and cousin marriage (the same ancestor reachable by several paths).
- **Facts.** The `persons` row keeps only a display cache (name, sex, deceased flag). The truth is in claims: many claims may exist per field; at most one is OFFICIAL; superseded claims remain.
- **Visibility lifecycle of persons.** `PERSONAL` (owner only) → `SHARED` (branch scope). The schema reserves `DRAFT/PROPOSED/APPROVED/OFFICIAL/...` states for persons; the implemented flow uses PERSONAL and SHARED, with governance of the *content* handled by claims. This avoids two overlapping approval workflows.
- **Governance.** A Grant is effective only if its delegation chain is valid (see docs/governance/authorization.md).

## State machines

### Claim
```
PERSONAL --submit--> PROPOSED --approve--> OFFICIAL --(another claim approved)--> SUPERSEDED
   ^  ^                 |  \--reject--> REJECTED --reopen--> PERSONAL
   |  +----submit-------+   \--withdraw--> WITHDRAWN --submit--> PROPOSED
   +-------------------------------------------(REJECTED/WITHDRAWN can be resubmitted)
```
Owner: submit, withdraw, reopen. Reviewer (`claim.review` in the person's branch): approve, reject (reason required). System: supersede. Enforced in Core (`TRANSITIONS`) and mirrored by a DB trigger.

### Invitation
`PENDING → ACCEPTED | DECLINED | REVOKED`; `PENDING → EXPIRED` by time. Only PENDING can be accepted. Acceptance by the same account is idempotent.

### Person identity link
`PENDING → VERIFIED | REJECTED`; `VERIFIED → REVOKED`. A user cannot verify their own link. One VERIFIED link per person and per account per clan.

### Grave
`CURRENT → RELOCATED (relocated_to → new grave) | LOST`. Events (burial, reburial, relocation, restoration, location change) are append-only.

### Grant
Live while not revoked and not expired, and only while its chain is effective (delegated roles) or was effective at issue time (CLAN_ADMIN).

## Dates

`HistoricalDate = { calendar: SOLAR|LUNAR, year, month?, day?, leap?, qualifier: EXACT|ABOUT|BEFORE|AFTER, original? }`. Partial dates are normal in genealogy. Lunar dates are validated against the calendar (e.g. a leap month must exist that year). The solar counterpart is computed only when the date is complete. See docs/domain/lunar-calendar.md.
