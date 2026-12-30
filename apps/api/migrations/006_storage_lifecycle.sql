-- Media derivatives (metadata-stripped display copy, thumbnail), storage quota, purge tracking,
-- data deletion requests, legal hold.

ALTER TABLE media ADD COLUMN display_key text;
ALTER TABLE media ADD COLUMN thumb_key text;
ALTER TABLE media ADD COLUMN width integer;
ALTER TABLE media ADD COLUMN height integer;
-- Original contained embedded metadata that may reveal location (EXIF GPS etc.).
ALTER TABLE media ADD COLUMN had_metadata boolean NOT NULL DEFAULT false;
ALTER TABLE media ADD COLUMN purged_at timestamptz;
CREATE INDEX media_deleted_idx ON media (deleted_at) WHERE deleted_at IS NOT NULL AND purged_at IS NULL;

-- NULL = deployment default (MAX_CLAN_STORAGE_MB).
ALTER TABLE clans ADD COLUMN storage_quota_bytes bigint CHECK (storage_quota_bytes IS NULL OR storage_quota_bytes >= 0);

-- Personal (never submitted) claims are personal data, not history: their owner may delete them.
-- Everything else stays undeletable, exactly as before.
CREATE OR REPLACE FUNCTION claims_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'PERSONAL' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'claims cannot be deleted';
  END IF;
  IF OLD.status <> 'PERSONAL' AND (NEW.value IS DISTINCT FROM OLD.value OR NEW.field <> OLD.field OR NEW.person_id <> OLD.person_id
      OR NEW.author_id <> OLD.author_id OR NEW.clan_id <> OLD.clan_id) THEN
    RAISE EXCEPTION 'claim value is immutable after submission';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status IN ('PERSONAL','WITHDRAWN','REJECTED') AND NEW.status = 'PROPOSED')
    OR (OLD.status = 'PROPOSED' AND NEW.status IN ('WITHDRAWN','OFFICIAL','REJECTED'))
    OR (OLD.status = 'OFFICIAL' AND NEW.status = 'SUPERSEDED' AND NEW.superseded_by IS NOT NULL)
    OR (OLD.status = 'REJECTED' AND NEW.status = 'PERSONAL')) THEN
    RAISE EXCEPTION 'illegal claim transition % -> %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END $$;

-- Legal hold: blocks execution of deletion requests (set by an operator, audited).
ALTER TABLE accounts ADD COLUMN legal_hold_at timestamptz;
ALTER TABLE accounts ADD COLUMN legal_hold_reason text;

CREATE TABLE deletion_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id),
  status        text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','CANCELLED','COMPLETED','BLOCKED')),
  requested_at  timestamptz NOT NULL DEFAULT now(),
  execute_after timestamptz NOT NULL,
  executed_at   timestamptz,
  preview       jsonb NOT NULL,
  report        jsonb,
  blocked_reason text
);
CREATE UNIQUE INDEX deletion_requests_one_pending_uq ON deletion_requests (account_id) WHERE status = 'PENDING';
