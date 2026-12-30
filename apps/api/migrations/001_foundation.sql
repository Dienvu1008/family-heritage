-- Foundation: accounts, sessions, clans, branches, grants, persons, relationships, audit.
-- Conventions: uuid keys, timestamptz, composite FKs (clan_id, id) enforce tenant isolation in the database.

CREATE TABLE accounts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  password_hash text NOT NULL,
  display_name  text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT accounts_email_lower CHECK (email = lower(email) AND position('@' in email) > 1)
);
CREATE UNIQUE INDEX accounts_email_uq ON accounts (email);

CREATE TABLE sessions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz
);
CREATE INDEX sessions_account_idx ON sessions (account_id);

CREATE TABLE clans (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '',
  created_by  uuid NOT NULL REFERENCES accounts(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE branches (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clan_id   uuid NOT NULL REFERENCES clans(id),
  parent_id uuid,
  name      text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (clan_id, id),
  -- a branch's parent must be in the same clan
  FOREIGN KEY (clan_id, parent_id) REFERENCES branches (clan_id, id),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX branches_clan_idx ON branches (clan_id);

CREATE TABLE grants (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clan_id             uuid NOT NULL REFERENCES clans(id),
  subject_id          uuid NOT NULL REFERENCES accounts(id),
  role                text NOT NULL CHECK (role IN ('CLAN_ADMIN','BRANCH_MANAGER','EDITOR','CONTRIBUTOR','VIEWER')),
  branch_id           uuid,
  granted_by          uuid REFERENCES accounts(id),
  granted_by_grant_id uuid REFERENCES grants(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz,
  revoked_at          timestamptz,
  revoked_by          uuid REFERENCES accounts(id),
  FOREIGN KEY (clan_id, branch_id) REFERENCES branches (clan_id, id),
  CHECK (role <> 'CLAN_ADMIN' OR branch_id IS NULL),
  -- only the founder bootstrap grant may lack an authorising grant
  CHECK (granted_by_grant_id IS NOT NULL OR (role = 'CLAN_ADMIN' AND branch_id IS NULL))
);
CREATE INDEX grants_clan_idx ON grants (clan_id);
CREATE INDEX grants_subject_idx ON grants (subject_id);

-- Record lifecycle shared by persons (claims/evidence reuse it in later migrations).
-- DRAFT/PERSONAL/WITHDRAWN/REJECTED are visible to the owner only.
CREATE TABLE persons (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clan_id     uuid NOT NULL REFERENCES clans(id),
  branch_id   uuid,
  owner_id    uuid NOT NULL REFERENCES accounts(id),
  state       text NOT NULL DEFAULT 'SHARED'
              CHECK (state IN ('DRAFT','PERSONAL','SHARED','PROPOSED','APPROVED','OFFICIAL','REJECTED','WITHDRAWN','SUPERSEDED')),
  full_name   text NOT NULL CHECK (length(full_name) BETWEEN 1 AND 300),
  given_name  text,
  family_name text,
  sex         text NOT NULL DEFAULT 'UNKNOWN' CHECK (sex IN ('MALE','FEMALE','OTHER','UNKNOWN')),
  is_deceased boolean,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (clan_id, id),
  FOREIGN KEY (clan_id, branch_id) REFERENCES branches (clan_id, id)
);
CREATE INDEX persons_clan_idx ON persons (clan_id, branch_id);
CREATE INDEX persons_name_idx ON persons (clan_id, lower(full_name) text_pattern_ops);

CREATE TABLE relationships (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clan_id    uuid NOT NULL REFERENCES clans(id),
  type       text NOT NULL CHECK (type IN ('PARENT_CHILD','SPOUSE')),
  -- PARENT_CHILD: person_a is the parent, person_b the child. SPOUSE: unordered, stored with person_a < person_b.
  person_a   uuid NOT NULL,
  person_b   uuid NOT NULL,
  subtype    text NOT NULL DEFAULT 'UNKNOWN'
             CHECK (subtype IN ('BIOLOGICAL','ADOPTIVE','STEP','FOSTER','UNKNOWN','MARRIAGE','PARTNERSHIP')),
  certainty  text NOT NULL DEFAULT 'REPORTED' CHECK (certainty IN ('OFFICIAL','REPORTED','UNCERTAIN','DISPUTED')),
  start_date text,
  end_date   text,
  note       text NOT NULL DEFAULT '',
  created_by uuid NOT NULL REFERENCES accounts(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (clan_id, person_a) REFERENCES persons (clan_id, id),
  FOREIGN KEY (clan_id, person_b) REFERENCES persons (clan_id, id),
  CHECK (person_a <> person_b),
  CHECK (type <> 'SPOUSE' OR person_a < person_b),
  CHECK ((type = 'PARENT_CHILD' AND subtype IN ('BIOLOGICAL','ADOPTIVE','STEP','FOSTER','UNKNOWN'))
      OR (type = 'SPOUSE' AND subtype IN ('MARRIAGE','PARTNERSHIP','UNKNOWN')))
);
-- Multiple marriages between the same two people are allowed (remarriage) when dates differ; a duplicate is same type+subtype+dates.
CREATE UNIQUE INDEX relationships_dedupe_uq
  ON relationships (clan_id, type, person_a, person_b, subtype, coalesce(start_date, ''));
CREATE INDEX relationships_a_idx ON relationships (clan_id, person_a);
CREATE INDEX relationships_b_idx ON relationships (clan_id, person_b);

-- Append-only audit trail.
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  clan_id     uuid,
  actor_id    uuid,
  action      text NOT NULL,
  target_type text NOT NULL,
  target_id   text,
  before      jsonb,
  after       jsonb,
  reason      text,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_clan_idx ON audit_log (clan_id, at);

CREATE FUNCTION audit_log_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_log is append-only'; END $$;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_immutable();

-- Grants are never deleted, only revoked (history preserved).
CREATE FUNCTION grants_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'grants cannot be deleted; revoke instead'; END $$;
CREATE TRIGGER grants_no_delete BEFORE DELETE ON grants FOR EACH ROW EXECUTE FUNCTION grants_no_delete();
