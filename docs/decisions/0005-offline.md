# ADR 0005: Online-first, shell-only offline

Status: accepted. Details and the planned offline-download design: docs/architecture/offline.md.

Full offline sync would let devices keep private data and act on stale permissions, and needs conflict resolution across graph constraints. The release caches only the app shell. A later "download branch for offline viewing" with expiring encrypted storage and offline edits queued as personal claims is designed but not built.
