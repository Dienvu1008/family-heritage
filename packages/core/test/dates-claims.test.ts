import { describe, expect, it } from 'vitest';
import { validateHistoricalDate, counterpart, memorialFromDeath, DateValidationError, nextStatus, TRANSITIONS, CLAIM_STATUS } from '../src/index.js';

describe('historical dates', () => {
  it('accepts partial dates and normalises', () => {
    expect(validateHistoricalDate({ calendar: 'SOLAR', year: 1912, qualifier: 'ABOUT' })).toMatchObject({ month: null, day: null, leap: false });
    expect(validateHistoricalDate({ calendar: 'LUNAR', year: 2020, month: 4, leap: true, qualifier: 'EXACT' }).leap).toBe(true);
  });
  it.each([
    [{ calendar: 'SOLAR', year: 1900, month: 2, day: 29, qualifier: 'EXACT' }, 'day does not exist'],
    [{ calendar: 'SOLAR', year: 999, qualifier: 'EXACT' }, 'year'],
    [{ calendar: 'SOLAR', year: 1950, day: 3, qualifier: 'EXACT' }, 'day requires month'],
    [{ calendar: 'SOLAR', year: 1950, month: 3, leap: true, qualifier: 'EXACT' }, 'leap'],
    [{ calendar: 'LUNAR', year: 2021, month: 4, leap: true, qualifier: 'EXACT' }, 'no leap month'],
    [{ calendar: 'SOLAR', year: 3000, qualifier: 'EXACT' }, 'year'],
  ])('rejects %j', (d, msg) => {
    expect(() => validateHistoricalDate(d as any)).toThrow(DateValidationError);
    expect(() => validateHistoricalDate(d as any)).toThrow(new RegExp(msg));
  });
  it('converts between calendars only for full dates', () => {
    expect(counterpart({ calendar: 'SOLAR', year: 2024, month: 2, day: 10, qualifier: 'EXACT' })).toMatchObject({ calendar: 'LUNAR', year: 2024, month: 1, day: 1 });
    expect(counterpart({ calendar: 'LUNAR', year: 2024, month: 1, day: 1, qualifier: 'EXACT' })).toMatchObject({ calendar: 'SOLAR', month: 2, day: 10 });
    expect(counterpart({ calendar: 'SOLAR', year: 2024, qualifier: 'EXACT' })).toBeNull();
  });
  it('derives a memorial date only from an exact death date', () => {
    expect(memorialFromDeath({ calendar: 'SOLAR', year: 2020, month: 5, day: 23, qualifier: 'EXACT' })).toEqual({ month: 4, day: 1, leap: true });
    expect(memorialFromDeath({ calendar: 'LUNAR', year: 1990, month: 12, day: 3, qualifier: 'EXACT' })).toEqual({ month: 12, day: 3, leap: false });
    expect(memorialFromDeath({ calendar: 'SOLAR', year: 2020, month: 5, day: 23, qualifier: 'ABOUT' })).toBeNull();
  });
});

describe('claim lifecycle', () => {
  it('allows only the defined transitions', () => {
    expect(nextStatus('PERSONAL', 'SUBMIT')).toBe('PROPOSED');
    expect(nextStatus('PROPOSED', 'APPROVE')).toBe('OFFICIAL');
    expect(nextStatus('OFFICIAL', 'SUPERSEDE')).toBe('SUPERSEDED');
    expect(nextStatus('PERSONAL', 'APPROVE')).toBeNull(); // must go through review
    expect(nextStatus('OFFICIAL', 'WITHDRAW')).toBeNull(); // official facts are never silently withdrawn
    expect(nextStatus('SUPERSEDED', 'APPROVE')).toBeNull();
  });
  it('no transition leaves OFFICIAL except SUPERSEDE, and nothing leaves SUPERSEDED', () => {
    for (const [name, t] of Object.entries(TRANSITIONS)) {
      if (t.from.includes('OFFICIAL')) expect(name).toBe('SUPERSEDE');
      expect(t.from).not.toContain('SUPERSEDED');
      expect(CLAIM_STATUS).toContain(t.to);
    }
  });
});
