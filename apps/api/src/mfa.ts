/**
 * TOTP two-factor authentication (RFC 6238 via the maintained `otpauth` library; no custom cryptography).
 * - Secrets are stored encrypted with AES-256-GCM (Node crypto) under FH_SECRET_KEY.
 * - A code is accepted once (last used time step is stored) within ±1 step (30 s) of clock drift.
 * - Recovery codes: 10 random single-use codes, stored as SHA-256 hashes (high-entropy, so a fast hash is adequate).
 * - Failed verifications are counted per account; 10 failures lock MFA verification for 15 minutes.
 */
import { createCipheriv, createDecipheriv, randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import * as OTPAuth from 'otpauth';
import type { Queryable } from './db.js';

export const MFA_MAX_ATTEMPTS = 5;
const LOCK_AFTER = 10;
const LOCK_MINUTES = 15;
const ISSUER = 'Gia Phả';

export interface Mfa {
  /** New pending secret for enrollment; returns the provisioning URI (for a QR code) and the base32 secret. */
  beginEnrollment(q: Queryable, accountId: string, label: string): Promise<{ uri: string; secret: string }>;
  /** Activates the pending secret if `code` is valid; returns fresh recovery codes (shown once). */
  activate(q: Queryable, accountId: string, code: string): Promise<string[] | null>;
  /** Verifies a TOTP or recovery code and consumes it. Counts failures and honours the lockout. */
  verifyAndConsume(q: Queryable, accountId: string, code: string): Promise<boolean>;
  regenerateRecoveryCodes(q: Queryable, accountId: string): Promise<string[]>;
  disable(q: Queryable, accountId: string): Promise<void>;
}

export function secretBox(keyB64: string) {
  const key = Buffer.from(keyB64, 'base64');
  if (key.length !== 32) throw new Error('FH_SECRET_KEY must be 32 bytes, base64-encoded');
  return {
    seal(plain: string) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join('.');
    },
    open(sealed: string) {
      const [v, iv, tag, ct] = sealed.split('.');
      if (v !== 'v1' || !iv || !tag || !ct) throw new Error('bad sealed value');
      const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
      d.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
    },
  };
}

const sha = (s: string) => createHash('sha256').update(s).digest();
const normaliseRecovery = (s: string) => s.replace(/[\s-]/g, '').toUpperCase();
const totp = (secret: string, label = '') => new OTPAuth.TOTP({ issuer: ISSUER, label, algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secret) });

function newRecoveryCodes(): string[] {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L
  return Array.from({ length: 10 }, () => {
    const b = randomBytes(10);
    const s = [...b].map(x => alphabet[x % alphabet.length]).join('');
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}

export function createMfa(secretKeyB64: string, now: () => Date): Mfa {
  const box = secretBox(secretKeyB64);

  async function storeRecovery(q: Queryable, accountId: string) {
    const codes = newRecoveryCodes();
    await q.query('DELETE FROM mfa_recovery_codes WHERE account_id=$1', [accountId]);
    for (const c of codes) await q.query('INSERT INTO mfa_recovery_codes (account_id, code_hash) VALUES ($1,$2)', [accountId, sha(normaliseRecovery(c)).toString('hex')]);
    return codes;
  }

  /** Returns the matched time step, or null. */
  function checkTotp(secret: string, code: string, lastStep: number | null): number | null {
    if (!/^\d{6}$/.test(code)) return null;
    const t = totp(secret);
    const delta = t.validate({ token: code, timestamp: now().getTime(), window: 1 });
    if (delta === null) return null;
    const step = Math.floor(now().getTime() / 30_000) + delta;
    return lastStep !== null && step <= lastStep ? null : step;
  }

  return {
    async beginEnrollment(q, accountId, label) {
      const secret = new OTPAuth.Secret({ size: 20 }).base32;
      await q.query('UPDATE accounts SET mfa_pending_secret_enc=$2 WHERE id=$1', [accountId, box.seal(secret)]);
      return { uri: totp(secret, label).toString(), secret };
    },
    async activate(q, accountId, code) {
      const r = await q.query<any>('SELECT mfa_pending_secret_enc FROM accounts WHERE id=$1 FOR UPDATE', [accountId]);
      const sealed = r.rows[0]?.mfa_pending_secret_enc;
      if (!sealed) return null;
      const secret = box.open(sealed);
      const step = checkTotp(secret, code, null);
      if (step === null) return null;
      await q.query(`UPDATE accounts SET mfa_secret_enc=$2, mfa_pending_secret_enc=NULL, mfa_enabled_at=$3, mfa_last_step=$4, mfa_failures=0, mfa_locked_until=NULL WHERE id=$1`,
        [accountId, sealed, now(), step]);
      return storeRecovery(q, accountId);
    },
    async verifyAndConsume(q, accountId, code) {
      const r = await q.query<any>('SELECT mfa_secret_enc, mfa_last_step, mfa_failures, mfa_locked_until FROM accounts WHERE id=$1 FOR UPDATE', [accountId]);
      const a = r.rows[0];
      if (!a?.mfa_secret_enc) return false;
      if (a.mfa_locked_until && new Date(a.mfa_locked_until) > now()) return false;
      const trimmed = code.trim();
      const step = checkTotp(box.open(a.mfa_secret_enc), trimmed, a.mfa_last_step == null ? null : Number(a.mfa_last_step));
      if (step !== null) {
        await q.query('UPDATE accounts SET mfa_last_step=$2, mfa_failures=0 WHERE id=$1', [accountId, step]);
        return true;
      }
      // Recovery code (constant-time comparison over all unused codes).
      const h = sha(normaliseRecovery(trimmed));
      const codes = await q.query<any>('SELECT id, code_hash FROM mfa_recovery_codes WHERE account_id=$1 AND used_at IS NULL', [accountId]);
      let hit: string | null = null;
      for (const c of codes.rows) if (timingSafeEqual(Buffer.from(c.code_hash, 'hex'), h)) hit = c.id;
      if (hit) {
        await q.query('UPDATE mfa_recovery_codes SET used_at=$2 WHERE id=$1', [hit, now()]);
        await q.query('UPDATE accounts SET mfa_failures=0 WHERE id=$1', [accountId]);
        return true;
      }
      const failures = Number(a.mfa_failures) + 1;
      await q.query('UPDATE accounts SET mfa_failures=$2, mfa_locked_until=$3 WHERE id=$1', [accountId, failures >= LOCK_AFTER ? 0 : failures,
        failures >= LOCK_AFTER ? new Date(now().getTime() + LOCK_MINUTES * 60_000) : a.mfa_locked_until]);
      return false;
    },
    regenerateRecoveryCodes: (q, accountId) => storeRecovery(q, accountId),
    async disable(q, accountId) {
      await q.query('UPDATE accounts SET mfa_secret_enc=NULL, mfa_pending_secret_enc=NULL, mfa_enabled_at=NULL, mfa_last_step=NULL, mfa_failures=0, mfa_locked_until=NULL WHERE id=$1', [accountId]);
      await q.query('DELETE FROM mfa_recovery_codes WHERE account_id=$1', [accountId]);
    },
  };
}

/** For tests and clients: current TOTP code for a base32 secret. */
export function totpCode(secret: string, at = new Date()) {
  return totp(secret).generate({ timestamp: at.getTime() });
}
