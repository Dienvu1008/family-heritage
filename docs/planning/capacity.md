# Capacity planning and performance objectives

All inputs below are **assumptions** unless marked *measured*. Revise after real usage data.

## Workload assumptions
| | Small | Medium | Large |
|---|---|---|---|
| Clans | 1–20 (one family association) | 1 000 | 50 000 (national SaaS) |
| Persons per clan (typical / max) | 500 / 5 000 | 1 500 / 20 000 | 2 000 / 100 000 |
| Relationship edges | ≈ 1.6 × persons (2 parents + 1 spouse per person, shared) | same | same |
| Accounts | 50 | 50 000 | 2 000 000 |
| Peak concurrent users | 10 (memorial days, Tết) | 1 000 | 30 000 |
| Media per clan | 2 GB | 1 GB average | 1 GB average |
| Audit rows per person per year | ~5 | ~5 | ~5 |

Vietnamese genealogies (gia phả) often reach 15–30 recorded generations; a 20 000-person clan is a very large lineage.

## Storage estimates
- Person row ≈ 0.5 KB, claim ≈ 0.6 KB (jsonb value), relationship ≈ 0.3 KB, audit row ≈ 0.7 KB, plus indexes ≈ ×2.
- *Measured*: 20 000 persons + 20 000 edges + 200 branches = **25 MB** database.
- Medium: 1 000 clans × 1 500 persons × (0.5 + 5 claims × 0.6 + 1.6 × 0.3) KB × 2 ≈ **12 GB** relational, media ≈ **1 TB** object storage.
- Large: ≈ 0.6 TB relational, ≈ 50 TB media: needs managed PostgreSQL with read replicas and an object store with lifecycle tiers.
- Audit growth: ~5 rows/person/year → medium ≈ 7.5 M rows/year ≈ 5 GB/year.

## Request volume (assumption)
A session averages ~40 API calls. Medium: 5 000 daily active users × 40 = 200 k requests/day, peak ≈ 50 req/s. Large: ≈ 2 000 req/s at peak, which requires several API instances behind a load balancer (stateless except the in-memory rate limiter, see threat model).

## Performance objectives (p95, server-side, medium deployment)
| Operation | Objective | *Measured* (PGlite, 20 000-person clan, dev laptop) |
|---|---|---|
| Person search | < 150 ms | 16 ms |
| Person detail | < 100 ms | 3 ms |
| Ancestors (30 generations) | < 300 ms | 113 ms |
| Descendants (5 generations) | < 300 ms | 41 ms |
| Authorization check (300 grants, 200 branches) | < 5 ms | 0.5 ms |
| Full clan auth context per request | < 20 ms | 4 ms |
| Claim submission + approval | < 200 ms | 7 ms |
| Parent-child insert incl. cycle check, worst case 10 000 ancestors | < 500 ms | 90 ms |
| Media download start | < 300 ms | not benchmarked (local disk) |

PGlite is single-threaded WASM; PostgreSQL on server hardware is expected to be faster. Re-run `TEST_DATABASE_URL=... npm run bench` on staging hardware before production sizing.

## Query complexity and indexing
- Authorization context: O(grants + branches) per request; grants per clan are small (≤ hundreds). If clans reach thousands of grants, cache effective grants per clan with invalidation on grant change.
- Ancestors: O(ancestors within depth); descendants: O(descendants within depth); both bounded by depth ≤ 30 and the visibility join.
- Cycle check: O(all ancestors of the new parent), deduplicated by UNION; linear.
- Name search: substring scan within one clan's rows (clan_id index narrows); add `pg_trgm` GIN + `unaccent` for clans > 50 000 persons.

## Caching
None required at small/medium scale. HTTP caching of genealogy data is disabled on purpose (privacy, revocation). Possible later: per-clan effective-grant cache, CDN for the static web client only.

## Operational cost (rough, 2026 list prices vary)
- Small: one 2 vCPU / 4 GB VM with PostgreSQL and local disk: ≈ 10–25 USD/month plus backups.
- Medium: 2 API instances, managed PostgreSQL (4 vCPU, 16 GB, PITR), 1 TB object storage + egress: ≈ 300–600 USD/month.
- Large: dominated by media storage/egress and the database cluster; requires a separate cost study.

## Backup objectives
See docs/operations/backup-restore.md (RPO 24 h small / 5 min with PITR, RTO ≤ 2 h). *Measured* restore of the CI drill database: 0.7 s.
