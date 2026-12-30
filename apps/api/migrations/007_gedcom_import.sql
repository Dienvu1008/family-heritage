-- GEDCOM import batches: parsed preview is stored until committed or discarded.
CREATE TABLE import_batches (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clan_id      uuid NOT NULL REFERENCES clans(id),
  branch_id    uuid,
  created_by   uuid NOT NULL REFERENCES accounts(id),
  filename     text NOT NULL DEFAULT '',
  sha256       text NOT NULL,
  status       text NOT NULL DEFAULT 'PREVIEW' CHECK (status IN ('PREVIEW','COMMITTED','DISCARDED')),
  parsed       jsonb NOT NULL,
  report       jsonb NOT NULL,
  result       jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  committed_at timestamptz,
  FOREIGN KEY (clan_id, branch_id) REFERENCES branches (clan_id, id)
);
CREATE INDEX import_batches_clan_idx ON import_batches (clan_id, created_at);

-- Provenance: persons created by an import keep their batch and original GEDCOM identifier.
ALTER TABLE persons ADD COLUMN import_batch_id uuid REFERENCES import_batches(id);
ALTER TABLE persons ADD COLUMN import_ref text;
