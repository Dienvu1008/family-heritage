# Research notes

## Genealogy standards and products
- **GEDCOM 5.5.1** is the de-facto interchange format; supported by nearly all genealogy software. Implemented as export (INDI/FAM, PEDI for adoption, NOTE for lunar originals). GEDCOM 7.0 and GEDCOM X (FamilySearch) model sources/evidence better; our claim/evidence model maps to GEDCOM X "facts with sources" for a future exporter.
- **Gramps** (GPL, desktop) separates events, citations and sources; it inspired keeping the *source* separate from the *claim*. We do not copy code (license incompatibility with a permissive project is avoided by design-only influence).
- Commercial trees (FamilySearch, MyHeritage, Ancestry) are single-tree or collaborative-world-tree models; none provide Vietnamese clan governance (chi/nhánh delegation), lunar memorial handling, or personal vs official separation. Vietnamese apps exist (gia phả websites) but typically store lunar dates as text and use simple tree structures; this motivated structured lunar dates and graph relationships.

## Lunar calendar
- Algorithm: Hồ Ngọc Đức's widely used Vietnamese lunar calendar computation (astronomical new moons and solar terms after Jean Meeus), with time zone as parameter (UTC+7 for Vietnam). Validated against published Tết dates, leap months and holidays; one boundary defect in the reference formulation was found and fixed (lunar-calendar.md).
- Libraries evaluated: several npm packages wrap the same algorithm with little testing or are unmaintained; implementing ~200 lines with exhaustive tests was lower risk than a dependency.

## Authorization
RBAC alone cannot express "manager of branch A, not B". Relationship-based models (Zanzibar, OpenFGA, SpiceDB) can, but require a separate service. A scoped RBAC with explicit delegation chains, evaluated as a pure function, fits the domain (ADR 0002).

## Maps (ADR 0007)
- **OpenStreetMap tiles** (tile.openstreetmap.org): free, ODbL data, attribution required, usage policy forbids heavy use; fine for small deployments, not for large SaaS.
- Commercial: Mapbox, Google Maps, MapTiler: per-request pricing and terms (Google requires Google basemap use); good Vietnam coverage.
- Self-hosted vector tiles (Protomaps/PMTiles from OSM): no per-request cost, also enables offline map packs later.
- Choice: Leaflet (BSD-2) + OSM by default; tile URL is a single constant to switch provider. Exact coordinates never leave the server for unauthorised users, so the tile provider never learns them from those users.

## Authentication
Self-hosted email/password with scrypt and server-side sessions now (no external credentials available). OIDC (Google, Zalo) can be added as alternative login without changing sessions.

## Vietnamese data protection
Law 91/2025/QH15 on Personal Data Protection and Decree 356/2025/ND-CP (both effective 1 January 2026; Decree 13/2023 replaced). See privacy-model.md for sources and the explicit non-compliance-claim statement.
