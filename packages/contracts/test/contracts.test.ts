import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { ZodError } from 'zod';
import {
  ERROR_CODES, CreateClaimBody, CreatePersonBody, CreateRelationshipBody, SetMemorialBody, UploadMediaQuery,
  parseClaimValue, ClaimValueError, RegisterBody, API_VERSION, MIN_CLIENT_API_VERSION,
} from '../src/index.js';

describe('API contract', () => {
  it('declares every error code the server can emit', () => {
    const dir = 'apps/api/src';
    const files = [`${dir}/app.ts`, ...readdirSync(`${dir}/routes`).map(f => `${dir}/routes/${f}`)];
    const used = new Set<string>();
    for (const f of files) {
      const s = readFileSync(f, 'utf8');
      for (const m of s.matchAll(/HttpError\(\d+, '([a-z_]+)'/g)) used.add(m[1]!);
      for (const m of s.matchAll(/error: '([a-z_]+)'/g)) used.add(m[1]!);
      for (const m of s.matchAll(/conflict\('([a-z_]+)'/g)) used.add(m[1]!);
    }
    for (const s of ['expired', 'revoked', 'declined']) used.add(`invitation_${s}`); // built from the invitation status
    const missing = [...used].filter(c => !(ERROR_CODES as readonly string[]).includes(c));
    expect(missing).toEqual([]);
  });

  it('applies the same defaults and normalisation on every client', () => {
    expect(RegisterBody.parse({ email: ' A@B.VN ', password: 'correct horse battery', displayName: 'An' }).email).toBe('a@b.vn');
    expect(CreatePersonBody.parse({ fullName: 'Nguyễn Văn A' })).toMatchObject({ sex: 'UNKNOWN', state: 'SHARED', branchId: null });
    expect(CreateClaimBody.parse({ field: 'OCCUPATION', value: { text: 'x' } })).toMatchObject({ status: 'PROPOSED', confidence: 'REPORTED', sources: [] });
    expect(SetMemorialBody.parse({ source: 'DEATH_CLAIM' })).toMatchObject({ leapPolicy: 'REGULAR_MONTH', day30Policy: 'LAST_DAY_OF_MONTH' });
    expect(UploadMediaQuery.parse({}).visibility).toBe('SHARED');
    expect(() => CreateRelationshipBody.parse({ type: 'COUSIN', personA: 'x', personB: 'y' })).toThrow(ZodError);
  });

  it('validates claim values with the domain calendar', () => {
    expect(parseClaimValue('DEATH_DATE', { date: { calendar: 'LUNAR', year: 2020, month: 4, day: 1, leap: true } })).toMatchObject({ date: { leap: true } });
    expect(() => parseClaimValue('DEATH_DATE', { date: { calendar: 'LUNAR', year: 2021, month: 4, day: 1, leap: true } })).toThrow(ClaimValueError);
    expect(() => parseClaimValue('SEX', { sex: 'ROBOT' })).toThrow(ZodError);
  });

  it('has a coherent version window', () => {
    expect(Number(MIN_CLIENT_API_VERSION)).toBeLessThanOrEqual(Number(API_VERSION));
  });
});
