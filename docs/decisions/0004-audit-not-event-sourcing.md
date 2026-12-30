# ADR 0004: Append-only audit log instead of event sourcing

Status: accepted

Event sourcing would make every read model a projection and complicate constraints (cycle checks, unique official claims) that rely on current state in a transactional database. The history that matters is already preserved structurally: claims are immutable and superseded, grants are revoked not deleted, grave events are append-only, relationships are not deletable. An `audit_log` table (actor, time, action, target, before, after, reason) written in the same transaction covers accountability; triggers block UPDATE/DELETE/TRUNCATE. Revisit if cross-system replication or undo of arbitrary operations becomes a requirement.
