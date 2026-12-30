-- Offline viewing leases: each downloaded snapshot is bound to a session and expires.
CREATE TABLE offline_leases (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  session_id  uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  clan_id     uuid NOT NULL REFERENCES clans(id),
  branch_id   uuid,
  issued_at   timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  FOREIGN KEY (clan_id, branch_id) REFERENCES branches (clan_id, id)
);
CREATE INDEX offline_leases_account_idx ON offline_leases (account_id);
