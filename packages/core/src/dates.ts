import { lunarToSolar, solarToLunar, LunarCalendarError, type LunarDate } from './lunar.js';

/**
 * Genealogical date with explicit calendar, precision and qualifier.
 * Lunar dates are structured (never plain text). Partial dates (year only, year+month) are allowed.
 */
export interface HistoricalDate {
  calendar: 'SOLAR' | 'LUNAR';
  year: number;
  month?: number | null;
  day?: number | null;
  /** Lunar leap month flag (only for LUNAR with a month). */
  leap?: boolean;
  qualifier: 'EXACT' | 'ABOUT' | 'BEFORE' | 'AFTER';
  /** Free text exactly as it appeared in the source, e.g. "giờ Dần ngày 12 tháng Chạp năm Nhâm Thân". */
  original?: string | null;
}

export class DateValidationError extends Error {
  constructor(message: string) { super(message); this.name = 'DateValidationError'; }
}

export function validateHistoricalDate(d: HistoricalDate, maxYear = new Date().getUTCFullYear() + 1): HistoricalDate {
  const fail = (m: string) => { throw new DateValidationError(m); };
  if (!Number.isInteger(d.year) || d.year < 1000 || d.year > maxYear) fail('year out of range (1000..current)');
  const month = d.month ?? null, day = d.day ?? null;
  if (day !== null && month === null) fail('day requires month');
  if (month !== null && (!Number.isInteger(month) || month < 1 || month > 12)) fail('invalid month');
  if (d.leap && (d.calendar !== 'LUNAR' || month === null)) fail('leap only applies to a lunar month');
  if (day !== null) {
    if (!Number.isInteger(day) || day < 1 || day > (d.calendar === 'LUNAR' ? 30 : 31)) fail('invalid day');
    if (d.calendar === 'SOLAR') {
      const t = new Date(Date.UTC(d.year, month! - 1, day));
      if (t.getUTCMonth() !== month! - 1) fail('day does not exist in month');
    } else {
      try { lunarToSolar({ year: d.year, month: month!, day, leap: !!d.leap }); }
      catch (e) { if (e instanceof LunarCalendarError) fail(e.message); throw e; }
    }
  } else if (d.calendar === 'LUNAR' && month !== null && d.leap) {
    try { lunarToSolar({ year: d.year, month: month!, day: 1, leap: true }); }
    catch (e) { if (e instanceof LunarCalendarError) fail(e.message); throw e; }
  }
  if (d.original != null && d.original.length > 500) fail('original text too long');
  return { calendar: d.calendar, year: d.year, month, day, leap: !!d.leap, qualifier: d.qualifier, original: d.original ?? null };
}

/** Exact full date in the other calendar, or null if the date is partial. */
export function counterpart(d: HistoricalDate): HistoricalDate | null {
  if (d.month == null || d.day == null) return null;
  if (d.calendar === 'SOLAR') {
    const l = solarToLunar({ year: d.year, month: d.month, day: d.day });
    return { calendar: 'LUNAR', year: l.year, month: l.month, day: l.day, leap: l.leap, qualifier: d.qualifier, original: null };
  }
  const s = lunarToSolar({ year: d.year, month: d.month, day: d.day, leap: !!d.leap });
  return { calendar: 'SOLAR', year: s.year, month: s.month, day: s.day, leap: false, qualifier: d.qualifier, original: null };
}

/** Lunar month/day for a memorial (gi?), derived from a death date. Null if not precise enough. */
export function memorialFromDeath(d: HistoricalDate): Pick<LunarDate, 'month' | 'day' | 'leap'> | null {
  if (d.qualifier !== 'EXACT' || d.month == null || d.day == null) return null;
  const lunar = d.calendar === 'LUNAR' ? d : counterpart(d)!;
  return { month: lunar.month!, day: lunar.day!, leap: !!lunar.leap };
}
