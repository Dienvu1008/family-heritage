-- Claims & evidence, invitations, identity links, memorials, graves, media, personal notes.

-- Media first (sources and graves reference it). Binary content lives in object storage, never here.
CREATE TABLE media (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clan_id       uuid NOT NULL REFERENCES clans(id),
  branch_id     uuid,
  owner_id      uuid NOT NULL REFERENCES accounts(id),
  visibility    text NOT NULL DEFAULT 'SHARED' CHECK (visibility IN ('PERSONAL','SHARED')),
  kind          text NOT NULL CHECK (kind IN ('IMAGE','DOCUMENT','AUDIO','VIDEO')),
  mime          text NOT NULL,
  size_bytes    bigint NOT NULL CHECK (size_bytes > 0),
  sha256        text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  storage_key   text NOT NULL UNIQUE,
  original_name text NOT NULL DEFAULT '',
  title         text NOT NULL DEFAULT '',
  description   text NOT NULL DEFAULT '',
  person_id     uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  UNIQUE (clan_id, id),
  FOREIGN KEY (clan_id, branch_id) REFERENCES branches (clan_id, id),
  FOREIGN KEY (clan_id, person_id) REFERENCES persons (clan_id, id)
);
CREATE INDEX media_clan_idx ON media (clan_id, person_id);

CREATE TABLE sources (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clan_id     uuid NOT NULL REFERENCES clans(id),
  kind        text NOT NULL CHECK (kind IN ('GENEALOGY_BOOK','DOCUMENT','CIVIL_RECORD','GRAVESTONE','ORAL','PHOTO','OTHER')),
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  citation    text NOT NULL DEFAULT '',
  media_id    uuid,
  created_by  uuid NOT NULL REFERENCES accounts(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (clan_id, id),
  FOREIGN KEY (clan_id, media_id) REFERENCES media (clan_id, id)
);

CREATE TABLE claims (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clan_id       uuid NOT NULL REFERENCES clans(id),
  person_id     uuid NOT NULL,
  field         text NOT NULL CHECK (field IN ('FULL_NAME','OTHER_NAME','SEX','BIRTH_DATE','BIRTH_PLACE','DEATH_DATE','DEATH_PLACE','OCCUPATION','BIOGRAPHY','GENERATION_NUMBER','ORDER_AMONG_SIBLINGS')),
  value         jsonb NOT NULL,
  confidence    text NOT NULL CHECK (confidence IN ('VERIFIED','REPORTED','PENDING_VERIFICATION','UNCERTAIN','DISPUTED','UNKNOWN')),
  status        text NOT NULL CHECK (status IN ('PERSONAL','PROPOSED','OFFICIAL','REJECTED','WITHDRAWN','SUPERSEDED')),
  origin        text NOT NULL DEFAULT 'HUMAN' CHECK (origin IN ('HUMAN','IMPORT','AI')),
  note          text NOT NULL DEFAULT '',
  author_id     uuid NOT NULL REFERENCES accounts(id),
  superseded_by uuid REFERENCES claims(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (clan_id, id),
  FOREIGN KEY (clan_id, person_id) REFERENCES persons (clan_id, id)
);
-- At most one official value per person and field (INV-CL-1).
CREATE UNIQUE INDEX claims_one_official_uq ON claims (person_id, field) WHERE status = 'OFFICIAL';
CREATE INDEX claims_person_idx ON claims (clan_id, person_id);
CREATE INDEX claims_review_idx ON claims (clan_id, status) WHERE status = 'PROPOSED';

-- INV-CL-2: once a claim has left PERSONAL its value is immutable; status changes follow the state machine.
CREATE FUNCTION claims_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'claims cannot be deleted'; END IF;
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
CREATE TRIGGER claims_guard BEFORE UPDATE OR DELETE ON claims FOR EACH ROW EXECUTE FUNCTION claims_guard();

CREATE TABLE claim_evidence (
  claim_id   uuid NOT NULL REFERENCES claims(id),
  source_id  uuid NOT NULL REFERENCES sources(id),
  note       text NOT NULL DEFAULT '',
  added_by   uuid NOT NULL REFERENCES accounts(id),
  added_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (claim_id, source_id)
);

CREATE TABLE claim_reviews (
  id          bigserial PRIMARY KEY,
  claim_id    uuid NOT NULL REFERENCES claims(id),
  reviewer_id uuid NOT NULL REFERENCES accounts(id),
  decision    text NOT NULL CHECK (decision IN ('APPROVE','REJECT')),
  reason      text NOT NULL CHECK (length(reason) BETWEEN 1 AND 2000),
  at          timestamptz NOT NULL DEFAULT now()
);

-- Invitations: the token is a bearer secret, stored hashed. Acceptance re-checks the inviter's authority.
CREATE TABLE invitations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clan_id             uuid NOT NULL REFERENCES clans(id),
  token_hash          text NOT NULL UNIQUE,
  role                text NOT NULL CHECK (role IN ('CLAN_ADMIN','BRANCH_MANAGER','EDITOR','CONTRIBUTOR','VIEWER')),
  branch_id           uuid,
  email               text CHECK (email IS NULL OR email = lower(email)),
  person_id           uuid,
  message             text NOT NULL DEFAULT '',
  created_by          uuid NOT NULL REFERENCES accounts(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz NOT NULL,
  revoked_at          timestamptz,
  declined_at         timestamptz,
  accepted_at         timestamptz,
  accepted_by         uuid REFERENCES accounts(id),
  grant_id            uuid REFERENCES grants(id),
  FOREIGN KEY (clan_id, branch_id) REFERENCES branches (clan_id, id),
  FOREIGN KEY (clan_id, person_id) REFERENCES persons (clan_id, id),
  CHECK (role <> 'CLAN_ADMIN' OR branch_id IS NULL),
  CHECK ((accepted_at IS NULL) = (accepted_by IS NULL)),
  CHECK (num_nonnulls(revoked_at, declined_at, accepted_at) <= 1)
);
CREATE INDEX invitations_clan_idx ON invitations (clan_id, created_at);

-- PersonIdentityLink: an account claims to be a genealogy person; verified by an editor.
CREATE TABLE person_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clan_id     uuid NOT NULL REFERENCES clans(id),
  person_id   uuid NOT NULL,
  account_id  uuid NOT NULL REFERENCES accounts(id),
  status      text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','VERIFIED','REJECTED','REVOKED')),
  decided_by  uuid REFERENCES accounts(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  decided_at  timestamptz,
  FOREIGN KEY (clan_id, person_id) REFERENCES persons (clan_id, id)
);
CREATE UNIQUE INDEX person_links_person_uq ON person_links (person_id) WHERE status = 'VERIFIED';
CREATE UNIQUE INDEX person_links_account_uq ON person_links (clan_id, account_id) WHERE status = 'VERIFIED';
CREATE UNIQUE INDEX person_links_pending_uq ON person_links (person_id, account_id) WHERE status = 'PENDING';

-- Memorial (giỗ) dates are stored explicitly as lunar month/day/leap. They are never recomputed silently.
CREATE TABLE memorials (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clan_id      uuid NOT NULL REFERENCES clans(id),
  person_id    uuid NOT NULL,
  lunar_month  smallint NOT NULL CHECK (lunar_month BETWEEN 1 AND 12),
  lunar_day    smallint NOT NULL CHECK (lunar_day BETWEEN 1 AND 30),
  lunar_leap   boolean NOT NULL DEFAULT false,
  leap_policy  text NOT NULL DEFAULT 'REGULAR_MONTH' CHECK (leap_policy IN ('REGULAR_MONTH','LEAP_MONTH_IF_EXISTS_ELSE_REGULAR')),
  day30_policy text NOT NULL DEFAULT 'LAST_DAY_OF_MONTH' CHECK (day30_policy IN ('LAST_DAY_OF_MONTH','FIRST_DAY_OF_NEXT_MONTH')),
  derived_from_claim uuid REFERENCES claims(id),
  note         text NOT NULL DEFAULT '',
  created_by   uuid NOT NULL REFERENCES accounts(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (person_id),
  FOREIGN KEY (clan_id, person_id) REFERENCES persons (clan_id, id)
);

CREATE TABLE graves (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clan_id             uuid NOT NULL REFERENCES clans(id),
  branch_id           uuid,
  cemetery            text NOT NULL DEFAULT '',
  address             text NOT NULL DEFAULT '',
  latitude            double precision CHECK (latitude BETWEEN -90 AND 90),
  longitude           double precision CHECK (longitude BETWEEN -180 AND 180),
  accuracy_m          integer CHECK (accuracy_m IS NULL OR accuracy_m >= 0),
  location_visibility text NOT NULL DEFAULT 'RESTRICTED' CHECK (location_visibility IN ('HIDDEN','RESTRICTED','MEMBERS')),
  access_instructions text NOT NULL DEFAULT '',
  description         text NOT NULL DEFAULT '',
  status              text NOT NULL DEFAULT 'CURRENT' CHECK (status IN ('CURRENT','RELOCATED','LOST')),
  relocated_to        uuid,
  created_by          uuid NOT NULL REFERENCES accounts(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (clan_id, id),
  FOREIGN KEY (clan_id, branch_id) REFERENCES branches (clan_id, id),
  FOREIGN KEY (clan_id, relocated_to) REFERENCES graves (clan_id, id),
  CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CHECK (relocated_to IS NULL OR relocated_to <> id)
);

CREATE TABLE grave_persons (
  grave_id  uuid NOT NULL,
  person_id uuid NOT NULL,
  clan_id   uuid NOT NULL,
  PRIMARY KEY (grave_id, person_id),
  FOREIGN KEY (clan_id, grave_id) REFERENCES graves (clan_id, id),
  FOREIGN KEY (clan_id, person_id) REFERENCES persons (clan_id, id)
);

CREATE TABLE grave_events (
  id        bigserial PRIMARY KEY,
  clan_id   uuid NOT NULL,
  grave_id  uuid NOT NULL,
  kind      text NOT NULL CHECK (kind IN ('BURIAL','REBURIAL','RELOCATION','RESTORATION','OTHER','LOCATION_CHANGE')),
  event_date jsonb,
  note      text NOT NULL DEFAULT '',
  created_by uuid NOT NULL REFERENCES accounts(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (clan_id, grave_id) REFERENCES graves (clan_id, id)
);

-- Personal workspace notes. PRIVATE notes are owner-only by construction of every query.
CREATE TABLE notes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   uuid NOT NULL REFERENCES accounts(id),
  clan_id    uuid NOT NULL REFERENCES clans(id),
  person_id  uuid,
  visibility text NOT NULL DEFAULT 'PRIVATE' CHECK (visibility IN ('PRIVATE','SHARED')),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (clan_id, person_id) REFERENCES persons (clan_id, id)
);
CREATE INDEX notes_owner_idx ON notes (owner_id, clan_id);

-- Delivery outbox (email). A worker delivers; dev mode only records.
CREATE TABLE outbox (
  id         bigserial PRIMARY KEY,
  channel    text NOT NULL CHECK (channel IN ('EMAIL')),
  recipient  text NOT NULL,
  subject    text NOT NULL,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at    timestamptz,
  attempts   integer NOT NULL DEFAULT 0
);

-- Opt-in memorial reminders (email via outbox).
CREATE TABLE reminder_subscriptions (
  account_id  uuid NOT NULL REFERENCES accounts(id),
  clan_id     uuid NOT NULL REFERENCES clans(id),
  days_before smallint NOT NULL DEFAULT 3 CHECK (days_before BETWEEN 0 AND 60),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, clan_id)
);
CREATE TABLE reminder_deliveries (
  account_id  uuid NOT NULL,
  memorial_id uuid NOT NULL REFERENCES memorials(id),
  occurs_on   date NOT NULL,
  PRIMARY KEY (account_id, memorial_id, occurs_on)
);

