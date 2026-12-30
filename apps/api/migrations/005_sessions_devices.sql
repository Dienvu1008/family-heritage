-- Device-aware sessions (list/revoke a lost phone, idle expiry), TOTP two-factor authentication,
-- clan policy requiring MFA for administrators, and account deletion marker.

ALTER TABLE sessions ADD COLUMN kind text NOT NULL DEFAULT 'COOKIE' CHECK (kind IN ('COOKIE','BEARER'));
ALTER TABLE sessions ADD COLUMN client_label text NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN last_used_at timestamptz NOT NULL DEFAULT now();
-- When this session last completed a second factor (step-up for sensitive operations).
ALTER TABLE sessions ADD COLUMN mfa_at timestamptz;
CREATE INDEX sessions_active_idx ON sessions (account_id) WHERE revoked_at IS NULL;

-- TOTP secrets are stored encrypted (AES-256-GCM, key from FH_SECRET_KEY), never in plaintext.
ALTER TABLE accounts ADD COLUMN mfa_secret_enc text;
ALTER TABLE accounts ADD COLUMN mfa_pending_secret_enc text;
ALTER TABLE accounts ADD COLUMN mfa_enabled_at timestamptz;
-- Last accepted TOTP time step: a code can be used only once (replay protection).
ALTER TABLE accounts ADD COLUMN mfa_last_step bigint;
ALTER TABLE accounts ADD COLUMN mfa_failures integer NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN mfa_locked_until timestamptz;
ALTER TABLE accounts ADD COLUMN deleted_at timestamptz;

CREATE TABLE mfa_recovery_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  code_hash   text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  used_at     timestamptz
);
CREATE INDEX mfa_recovery_account_idx ON mfa_recovery_codes (account_id) WHERE used_at IS NULL;

CREATE TABLE mfa_challenges (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  session_kind text NOT NULL CHECK (session_kind IN ('COOKIE','BEARER')),
  attempts     integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  used_at      timestamptz
);

ALTER TABLE clans ADD COLUMN require_admin_mfa boolean NOT NULL DEFAULT false;

-- Shared rate limiting across API instances (see apps/api/src/ratelimit.ts).
CREATE UNLOGGED TABLE rate_limits (
  key        text PRIMARY KEY,
  count      integer NOT NULL,
  reset_at   timestamptz NOT NULL
);
CREATE INDEX rate_limits_reset_idx ON rate_limits (reset_at);
