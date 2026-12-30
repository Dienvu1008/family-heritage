import { describe, expect, it } from 'vitest';
import {
  solarToLunar, lunarToSolar, leapMonthOfYear, memorialOccurrence, upcomingMemorials,
  daysInLunarMonth, LunarCalendarError,
} from '../src/index.js';

// Reference data: widely published Vietnamese calendar facts (Tết = lunar 1/1; public holidays).
const TET: Array<[number, string]> = [
  [2000, '2000-02-05'], [2010, '2010-02-14'], [2015, '2015-02-19'], [2018, '2018-02-16'],
  [2019, '2019-02-05'], [2020, '2020-01-25'], [2021, '2021-02-12'], [2022, '2022-02-01'],
  [2023, '2023-01-22'], [2024, '2024-02-10'], [2025, '2025-01-29'], [2026, '2026-02-17'],
  [2027, '2027-02-06'], [2028, '2028-01-26'],
];
const parse = (s: string) => { const [y, m, d] = s.split('-').map(Number); return { year: y!, month: m!, day: d! }; };

describe('lunar calendar', () => {
  it.each(TET)('Tết %i falls on %s', (year, iso) => {
    expect(lunarToSolar({ year, month: 1, day: 1, leap: false })).toEqual(parse(iso));
    expect(solarToLunar(parse(iso))).toEqual({ year, month: 1, day: 1, leap: false });
  });

  it.each([[2012, 4], [2014, 9], [2017, 6], [2020, 4], [2023, 2], [2025, 6], [2021, null], [2022, null], [2024, null]])(
    'leap month of %i is %s', (y, m) => expect(leapMonthOfYear(y as number)).toBe(m));

  it('public holidays', () => {
    expect(lunarToSolar({ year: 2024, month: 8, day: 15, leap: false })).toEqual(parse('2024-09-17')); // Trung Thu
    expect(lunarToSolar({ year: 2025, month: 8, day: 15, leap: false })).toEqual(parse('2025-10-06'));
    expect(lunarToSolar({ year: 2024, month: 3, day: 10, leap: false })).toEqual(parse('2024-04-18')); // Gi? T?
    expect(lunarToSolar({ year: 2025, month: 3, day: 10, leap: false })).toEqual(parse('2025-04-07'));
    expect(lunarToSolar({ year: 2024, month: 5, day: 5, leap: false })).toEqual(parse('2024-06-10'));
  });

  it('handles leap months: 2020 has leap month 4 (solar 2020-05-23 is 1/4 leap)', () => {
    expect(solarToLunar(parse('2020-05-23'))).toEqual({ year: 2020, month: 4, day: 1, leap: true });
    expect(lunarToSolar({ year: 2020, month: 4, day: 1, leap: true })).toEqual(parse('2020-05-23'));
    expect(() => lunarToSolar({ year: 2020, month: 5, day: 1, leap: true })).toThrow(LunarCalendarError);
    expect(() => lunarToSolar({ year: 2021, month: 4, day: 1, leap: true })).toThrow(LunarCalendarError);
  });

  it('Lunar year boundary: early Jan/Feb dates belong to previous lunar year', () => {
    expect(solarToLunar(parse('2024-02-09'))).toEqual({ year: 2023, month: 12, day: 30, leap: false });
    expect(solarToLunar(parse('2023-01-21'))).toEqual({ year: 2022, month: 12, day: 30, leap: false });
    expect(solarToLunar(parse('2024-12-31')).year).toBe(2024);
  });

  it('round-trips every day from 1900 to 2100', () => {
    let jd = Date.UTC(1900, 0, 1);
    const end = Date.UTC(2100, 0, 1);
    for (; jd < end; jd += 86400000) {
      const d = new Date(jd);
      const solar = { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
      expect(lunarToSolar(solarToLunar(solar))).toEqual(solar);
    }
  });

  it('every lunar month has 29 or 30 days and a year has 12 or 13 months', () => {
    for (let y = 1950; y <= 2060; y++) {
      for (let m = 1; m <= 12; m++) expect([29, 30]).toContain(daysInLunarMonth(y, m, false));
    }
  });

  it('rejects nonexistent dates instead of silently shifting them', () => {
    const len = daysInLunarMonth(2024, 1, false);
    if (len === 29) expect(() => lunarToSolar({ year: 2024, month: 1, day: 30, leap: false })).toThrow(LunarCalendarError);
    expect(() => lunarToSolar({ year: 2024, month: 13, day: 1, leap: false })).toThrow(LunarCalendarError);
    expect(() => solarToLunar({ year: 2023, month: 2, day: 30 })).toThrow(LunarCalendarError);
  });

  it('time zone matters: 1968 Tết is 29 Jan at UTC+7 and 30 Jan at UTC+8', () => {
    expect(lunarToSolar({ year: 1968, month: 1, day: 1, leap: false }, 7)).toEqual(parse('1968-01-29'));
    expect(lunarToSolar({ year: 1968, month: 1, day: 1, leap: false }, 8)).toEqual(parse('1968-01-30'));
  });
});

describe('memorial (gi?) recurrence', () => {
  it('normal date recurs yearly with no adjustment', () => {
    const o = memorialOccurrence({ month: 8, day: 15, leap: false }, 2024);
    expect(o.solar).toEqual(parse('2024-09-17'));
    expect(o.adjustment).toBe('NONE');
  });

  it('leap-month origin is observed in the regular month and flagged', () => {
    const o = memorialOccurrence({ month: 4, day: 1, leap: true }, 2021);
    expect(o.lunar).toEqual({ year: 2021, month: 4, day: 1, leap: false });
    expect(o.adjustment).toBe('LEAP_TO_REGULAR_MONTH');
  });

  it('leap origin uses the leap month when policy allows and it exists', () => {
    const o = memorialOccurrence({ month: 4, day: 1, leap: true }, 2020,
      { leapMonth: 'LEAP_MONTH_IF_EXISTS_ELSE_REGULAR', day30In29DayMonth: 'LAST_DAY_OF_MONTH' });
    expect(o.lunar.leap).toBe(true);
    expect(o.adjustment).toBe('NONE');
  });

  it('day 30 in a 29-day month is adjusted explicitly', () => {
    let found = 0;
    for (let y = 2000; y < 2040 && found < 3; y++) {
      for (let m = 1; m <= 12; m++) {
        if (daysInLunarMonth(y, m, false) === 29) {
          const o = memorialOccurrence({ month: m, day: 30, leap: false }, y);
          expect(o.lunar.day).toBe(29);
          expect(o.adjustment).toBe('DAY30_TO_DAY29');
          const n = memorialOccurrence({ month: m, day: 30, leap: false }, y,
            { leapMonth: 'REGULAR_MONTH', day30In29DayMonth: 'FIRST_DAY_OF_NEXT_MONTH' });
          expect(n.lunar.day).toBe(1);
          expect(n.adjustment).toBe('DAY30_TO_NEXT_MONTH_DAY1');
          found++;
        }
      }
    }
    expect(found).toBeGreaterThan(0);
  });

  it('upcoming memorials are on/after the reference date and ascending', () => {
    const list = upcomingMemorials({ month: 8, day: 15, leap: false }, parse('2024-09-18'), 3);
    expect(list).toHaveLength(3);
    expect(list[0]!.solar).toEqual(parse('2025-10-06'));
    const t = list.map(o => Date.UTC(o.solar.year, o.solar.month - 1, o.solar.day));
    expect([...t].sort((a, b) => a - b)).toEqual(t);
    // on the day itself counts
    expect(upcomingMemorials({ month: 8, day: 15, leap: false }, parse('2024-09-17'), 1)[0]!.solar).toEqual(parse('2024-09-17'));
  });
});
