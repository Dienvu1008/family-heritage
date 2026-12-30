# HTTP API

JSON over HTTPS. Authentication: `fh_session` HttpOnly cookie (browsers; writes need header `X-FH-CSRF: 1`) or `Authorization: Bearer <token>` (scripts). Errors: `{ "error": "<code>", "message": "..." }` with codes listed in apps/web/src/api.ts. Non-members of a clan always get **404** for clan resources. Validation errors return 400 with `issues`.

Permission column: action required (docs/governance/authorization.md) in the scope of the target record's branch; "member" = any effective grant in the clan; "owner" = creator of a personal record.

## Accounts
| Method | Path | Notes |
|---|---|---|
| POST | /auth/register | `{email, password(≥10), displayName}` → sets cookie, returns token |
| POST | /auth/login | `{email, password}`; rate limited |
| POST | /auth/logout · /auth/logout-all | revoke current / all sessions |
| POST | /auth/change-password | `{currentPassword, newPassword}`; revokes other sessions |
| POST | /auth/password-reset/request | `{email}` → always 202 |
| POST | /auth/password-reset/confirm | `{token, newPassword}`; revokes all sessions; marks email verified |
| POST | /auth/verify-email | `{token}` from the verification mail (sent at registration, 7 days) |
| POST | /auth/verify-email/resend | authenticated; at most 3 per hour |
| GET | /me | current account incl. `emailVerified` |

## Clans, branches, governance
| Method | Path | Permission |
|---|---|---|
| POST | /clans | authenticated; caller becomes CLAN_ADMIN |
| GET | /clans | clans where caller has an effective grant |
| GET | /clans/:clanId/me | member; roles + permission summary (UI hint) |
| GET/POST | /clans/:clanId/branches | member / branch.manage on parent (clan for root) |
| GET | /clans/:clanId/grants | own grants, plus grants in scopes where caller has audit.read |
| POST | /clans/:clanId/grants | `{subjectEmail (verified account), role, branchId, expiresAt?, reason?}`; delegation rules; expiry capped at the grantor's |
| POST | /clans/:clanId/grants/:id/revoke | `{reason?, cascadeAdmins?}`; grant.revoke over scope or self-resignation; keeps ≥1 admin |
| GET | /clans/:clanId/audit?limit=&before= | audit.read at clan scope; newest first, cursor pagination by id |

## Persons and relationships
| Method | Path | Permission |
|---|---|---|
| GET | /clans/:clanId/persons?q=&limit= | visible persons, name substring search |
| POST | /clans/:clanId/persons | SHARED: person.edit in branch; PERSONAL: member |
| GET | /clans/:clanId/persons/:id | visible |
| PATCH | /clans/:clanId/persons/:id | `{state:'SHARED'}` publish (owner + person.edit) or `{branchId}` move (person.edit on both) |
| GET | /clans/:clanId/persons/:id/ancestors?depth= · /descendants?depth= | visible; depth ≤ 30; returns `{root, nodes[generation], edges}` |
| GET | /clans/:clanId/persons/:id/relationships | edges whose both endpoints are visible |
| POST | /clans/:clanId/relationships | `{type: PARENT_CHILD|SPOUSE, personA(parent), personB(child), subtype, certainty, startDate?}`; relationship.edit on one endpoint, other visible |
| POST | /clans/:clanId/relationships/:id/certainty | `{certainty, reason}`; OFFICIAL needs claim.review |

## Claims and sources
| Method | Path | Permission |
|---|---|---|
| GET/POST | /clans/:clanId/sources | member / claim.submit somewhere |
| POST | /clans/:clanId/persons/:id/claims | `{field, value, confidence, status: PERSONAL|PROPOSED, sources[], note, approveReason?}`; PROPOSED: claim.submit; approveReason: claim.review |
| GET | /clans/:clanId/persons/:id/claims | own + shared claims with evidence and reviews |
| GET | /clans/:clanId/persons/:id/facts | official value per field + DISPUTED/PENDING state |
| POST | /clans/:clanId/claims/:id/submit · withdraw · reopen | author |
| POST | /clans/:clanId/claims/:id/review | `{decision: APPROVE|REJECT, reason}`; claim.review |
| POST | /clans/:clanId/claims/:id/evidence | author or reviewer |
| GET | /clans/:clanId/review-queue | proposals in scopes where caller has claim.review |

Claim values: dates `{date: HistoricalDate}`, sex `{sex}`, numbers `{number}`, text `{text}`.

## Invitations and identity links
| Method | Path | Permission |
|---|---|---|
| POST | /clans/:clanId/invitations | `{role, branchId, email?, personId?, message, expiresInDays}`; invite.create + delegation rules; returns `token` and `url` once |
| GET | /clans/:clanId/invitations | creator or invite.create in scope |
| POST | /clans/:clanId/invitations/:id/revoke | creator or invite.create |
| POST | /invitations/preview | `{token}`; public, rate limited, minimal data |
| POST | /invitations/accept | `{token, linkPerson}`; authenticated; idempotent |
| POST | /invitations/decline | `{token}` |
| POST | /clans/:clanId/persons/:id/link-requests | member (person shared) |
| GET | /clans/:clanId/person-links | own + reviewable |
| POST | /clans/:clanId/person-links/:id/decide | `{decision}`; person.edit, not self (self may only revoke) |

## Memorials
| Method | Path | Permission |
|---|---|---|
| PUT | /clans/:clanId/persons/:id/memorial | `{source: MANUAL, lunarMonth, lunarDay, lunarLeap} | {source: DEATH_CLAIM}` + policies; person.edit |
| GET | /clans/:clanId/persons/:id/memorial | visible; includes next 3 occurrences |
| GET | /clans/:clanId/memorials/upcoming?from=YYYY-MM-DD&days= | visible persons |
| GET/PUT | /clans/:clanId/reminders | own subscription `{enabled, daysBefore}` |

## Graves
| Method | Path | Permission |
|---|---|---|
| GET/POST | /clans/:clanId/graves | branch readable / person.edit |
| GET/PATCH | /clans/:clanId/graves/:id | readable / person.edit |
| POST | /clans/:clanId/graves/:id/events | person.edit; RELOCATION/REBURIAL may set relocatedTo |
| GET | /clans/:clanId/persons/:id/graves | visible |
Location in responses: `{latitude, longitude, accuracyM, precision: EXACT|APPROXIMATE, directionsUrl}` or `null`.

## Media and notes
| Method | Path | Permission |
|---|---|---|
| POST | /clans/:clanId/media?title=&filename=&personId=&branchId=&visibility= | body `application/octet-stream`; SHARED: media.upload |
| GET | /clans/:clanId/media?personId= | readable media |
| GET | /clans/:clanId/media/:id/content | readable; safe headers |
| DELETE | /clans/:clanId/media/:id | owner, or person.edit for shared |
| GET/POST | /clans/:clanId/notes | own notes / create (SHARED needs claim.submit and a person) |
| GET | /clans/:clanId/persons/:id/notes | own + shared notes on the person |
| PATCH/DELETE | /clans/:clanId/notes/:id | owner |

## Export
`GET /clans/:clanId/export.ged` — GEDCOM 5.5.1 (UTF-8) of shared records visible to the caller.

## Health and compatibility
`GET /healthz` — checks database connectivity.
`GET /meta` — `{ apiVersion, minClientApiVersion }` (public). Clients check compatibility at start.

## Contract source of truth
Request schemas, response types and error codes are defined in `packages/contracts` and used by the server to parse every request. TypeScript clients should use `@fh/client` (typed methods, both cookie and bearer auth). A test fails if the server emits an error code that is not declared in the contract.
