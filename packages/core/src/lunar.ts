/**
 * Vietnamese lunisolar calendar (Âm lịch) conversion.
 *
 * Algorithm: Hồ Ngọc Đức, "Tính âm lịch" (astronomical new moon + solar longitude,
 * Jean Meeus formulas). The time zone is a parameter because Vietnamese and Chinese
 * calendars differ in some years (Vietnam: UTC+7 since 1968; before that UTC+8 was
 * used in the south and UTC+7 in the north, see docs/domain/lunar-calendar.md).
 *
 * Safety: every lunar -> solar result is converted back and must equal the input,
 * otherwise an error is thrown. A memorial date is never silently shifted.
 */

export interface SolarDate { year: number; month: number; day: number }
export interface LunarDate { year: number; month: number; day: number; leap: boolean }

export const VIETNAM_UTC_OFFSET = 7;
const SYNODIC = 29.530588853;
const EPOCH = 2415021.076998695;

const INT = Math.floor;
const RAD = Math.PI / 180;

export class LunarCalendarError extends Error {
  constructor(message: string) { super(message); this.name = 'LunarCalendarError'; }
}

export function jdFromDate(dd: number, mm: number, yy: number): number {
  const a = INT((14 - mm) / 12);
  const y = yy + 4800 - a;
  const m = mm + 12 * a - 3;
  let jd = dd + INT((153 * m + 2) / 5) + 365 * y + INT(y / 4) - INT(y / 100) + INT(y / 400) - 32045;
  if (jd < 2299161) jd = dd + INT((153 * m + 2) / 5) + 365 * y + INT(y / 4) - 32083;
  return jd;
}

export function jdToDate(jd: number): SolarDate {
  let b: number, c: number;
  if (jd > 2299160) {
    const a = jd + 32044;
    b = INT((4 * a + 3) / 146097);
    c = a - INT((b * 146097) / 4);
  } else {
    b = 0;
    c = jd + 32082;
  }
  const d = INT((4 * c + 3) / 1461);
  const e = c - INT((1461 * d) / 4);
  const m = INT((5 * e + 2) / 153);
  return {
    day: e - INT((153 * m + 2) / 5) + 1,
    month: m + 3 - 12 * INT(m / 10),
    year: b * 100 + d - 4800 + INT(m / 10),
  };
}

function newMoon(k: number): number {
  const T = k / 1236.85, T2 = T * T, T3 = T2 * T;
  let jd1 = 2415020.75933 + SYNODIC * k + 0.0001178 * T2 - 0.000000155 * T3;
  jd1 += 0.00033 * Math.sin((166.56 + 132.87 * T - 0.009173 * T2) * RAD);
  const M = 359.2242 + 29.10535608 * k - 0.0000333 * T2 - 0.00000347 * T3;
  const Mpr = 306.0253 + 385.81691806 * k + 0.0107306 * T2 + 0.00001236 * T3;
  const F = 21.2964 + 390.67050646 * k - 0.0016528 * T2 - 0.00000239 * T3;
  let C1 = (0.1734 - 0.000393 * T) * Math.sin(M * RAD) + 0.0021 * Math.sin(2 * RAD * M);
  C1 = C1 - 0.4068 * Math.sin(Mpr * RAD) + 0.0161 * Math.sin(RAD * 2 * Mpr);
  C1 -= 0.0004 * Math.sin(RAD * 3 * Mpr);
  C1 += 0.0104 * Math.sin(RAD * 2 * F) - 0.0051 * Math.sin(RAD * (M + Mpr));
  C1 += -0.0074 * Math.sin(RAD * (M - Mpr)) + 0.0004 * Math.sin(RAD * (2 * F + M));
  C1 -= 0.0004 * Math.sin(RAD * (2 * F - M)) + 0.0006 * Math.sin(RAD * (2 * F + Mpr));
  C1 += 0.001 * Math.sin(RAD * (2 * F - Mpr)) + 0.0005 * Math.sin(RAD * (2 * Mpr + M));
  const deltat = T < -11
    ? 0.001 + 0.000839 * T + 0.0002261 * T2 - 0.00000845 * T3 - 0.000000081 * T * T3
    : -0.000278 + 0.000265 * T + 0.000262 * T2;
  return jd1 + C1 - deltat;
}

function sunLongitude(jdn: number): number {
  const T = (jdn - 2451545.0) / 36525, T2 = T * T;
  const M = 357.5291 + 35999.0503 * T - 0.0001559 * T2 - 0.00000048 * T * T2;
  const L0 = 280.46645 + 36000.76983 * T + 0.0003032 * T2;
  let DL = (1.9146 - 0.004817 * T - 0.000014 * T2) * Math.sin(RAD * M);
  DL += (0.019993 - 0.000101 * T) * Math.sin(RAD * 2 * M) + 0.00029 * Math.sin(RAD * 3 * M);
  let L = (L0 + DL) * RAD;
  L -= Math.PI * 2 * INT(L / (Math.PI * 2));
  return L;
}

const sunSector = (dayNumber: number, tz: number) => INT((sunLongitude(dayNumber - 0.5 - tz / 24) / Math.PI) * 6);
const newMoonDay = (k: number, tz: number) => INT(newMoon(k) + 0.5 + tz / 24);

function lunarMonth11(yy: number, tz: number): number {
  const off = jdFromDate(31, 12, yy) - 2415021;
  const k = INT(off / SYNODIC);
  let nm = newMoonDay(k, tz);
  if (sunSector(nm, tz) >= 9) nm = newMoonDay(k - 1, tz);
  return nm;
}

function leapMonthOffset(a11: number, tz: number): number {
  const k = INT((a11 - EPOCH) / SYNODIC + 0.5);
  let i = 1;
  let arc = sunSector(newMoonDay(k + i, tz), tz);
  let last: number;
  do {
    last = arc;
    i++;
    arc = sunSector(newMoonDay(k + i, tz), tz);
  } while (arc !== last && i < 14);
  return i - 1;
}

function isValidSolar(d: SolarDate): boolean {
  if (![d.year, d.month, d.day].every(Number.isInteger)) return false;
  if (d.year < 1000 || d.year > 2199 || d.month < 1 || d.month > 12 || d.day < 1) return false;
  const back = jdToDate(jdFromDate(d.day, d.month, d.year));
  return back.day === d.day && back.month === d.month && back.year === d.year;
}

export function solarToLunar(solar: SolarDate, tz = VIETNAM_UTC_OFFSET): LunarDate {
  if (!isValidSolar(solar)) throw new LunarCalendarError(`Invalid solar date ${JSON.stringify(solar)}`);
  const { day: dd, month: mm, year: yy } = solar;
  const dayNumber = jdFromDate(dd, mm, yy);
  // The original algorithm checks only k and k+1; the k estimate can be off by one near
  // month boundaries (e.g. 2054-05-07, 2062-04-09), so search for the month that contains the day.
  let k = INT((dayNumber - EPOCH) / SYNODIC);
  while (newMoonDay(k, tz) > dayNumber) k--;
  while (newMoonDay(k + 1, tz) <= dayNumber) k++;
  const monthStart = newMoonDay(k, tz);
  let a11 = lunarMonth11(yy, tz);
  let b11 = a11;
  let lunarYear: number;
  if (a11 >= monthStart) {
    lunarYear = yy;
    a11 = lunarMonth11(yy - 1, tz);
  } else {
    lunarYear = yy + 1;
    b11 = lunarMonth11(yy + 1, tz);
  }
  const day = dayNumber - monthStart + 1;
  const diff = INT((monthStart - a11) / 29);
  let leap = false;
  let month = diff + 11;
  if (b11 - a11 > 365) {
    const leapDiff = leapMonthOffset(a11, tz);
    if (diff >= leapDiff) {
      month = diff + 10;
      if (diff === leapDiff) leap = true;
    }
  }
  if (month > 12) month -= 12;
  if (month >= 11 && diff < 4) lunarYear -= 1;
  return { year: lunarYear, month, day, leap };
}

/** Strict conversion. Throws if the lunar date does not exist (e.g. day 30 of a 29-day month). */
export function lunarToSolar(lunar: LunarDate, tz = VIETNAM_UTC_OFFSET): SolarDate {
  const { day: ld, month: lm, year: ly, leap } = lunar;
  if (![ld, lm, ly].every(Number.isInteger) || lm < 1 || lm > 12 || ld < 1 || ld > 30 || ly < 1000 || ly > 2199) {
    throw new LunarCalendarError(`Invalid lunar date ${JSON.stringify(lunar)}`);
  }
  let a11: number, b11: number;
  if (lm < 11) {
    a11 = lunarMonth11(ly - 1, tz);
    b11 = lunarMonth11(ly, tz);
  } else {
    a11 = lunarMonth11(ly, tz);
    b11 = lunarMonth11(ly + 1, tz);
  }
  const k = INT(0.5 + (a11 - EPOCH) / SYNODIC);
  let off = lm - 11;
  if (off < 0) off += 12;
  if (b11 - a11 > 365) {
    const leapOff = leapMonthOffset(a11, tz);
    let leapMonth = leapOff - 2;
    if (leapMonth < 0) leapMonth += 12;
    if (leap && lm !== leapMonth) throw new LunarCalendarError(`Lunar year ${ly} has no leap month ${lm}`);
    if (leap || off >= leapOff) off += 1;
  } else if (leap) {
    throw new LunarCalendarError(`Lunar year ${ly} has no leap month`);
  }
  const solar = jdToDate(newMoonDay(k + off, tz) + ld - 1);
  const back = solarToLunar(solar, tz);
  if (back.year !== ly || back.month !== lm || back.day !== ld || back.leap !== !!leap) {
    throw new LunarCalendarError(`Lunar date ${ly}-${lm}${leap ? 'L' : ''}-${ld} does not exist`);
  }
  return solar;
}

export function daysInLunarMonth(year: number, month: number, leap: boolean, tz = VIETNAM_UTC_OFFSET): 29 | 30 {
  try { lunarToSolar({ year, month, day: 30, leap }, tz); return 30; }
  catch { lunarToSolar({ year, month, day: 29, leap }, tz); return 29; }
}

/** Leap month number (1-12) of a lunar year, or null. */
export function leapMonthOfYear(lunarYear: number, tz = VIETNAM_UTC_OFFSET): number | null {
  const a11 = lunarMonth11(lunarYear - 1, tz);
  const b11 = lunarMonth11(lunarYear, tz);
  if (b11 - a11 <= 365) return null;
  let m = leapMonthOffset(a11, tz) - 2;
  if (m < 0) m += 12;
  return m === 0 ? 12 : m;
}

// ---- Recurring memorial dates (giỗ) ----------------------------------------

/**
 * Rules for years where the memorial lunar date has no exact equivalent.
 * Always explicit; the result carries `adjustment` so the UI can show it.
 */
export interface MemorialPolicy {
  /** Origin was in a leap month: observe in the regular month of the same number (default) or the leap month when it exists. */
  leapMonth: 'REGULAR_MONTH' | 'LEAP_MONTH_IF_EXISTS_ELSE_REGULAR';
  /** Origin day is 30 but the target month has 29 days. */
  day30In29DayMonth: 'LAST_DAY_OF_MONTH' | 'FIRST_DAY_OF_NEXT_MONTH';
}
export const DEFAULT_MEMORIAL_POLICY: MemorialPolicy = {
  leapMonth: 'REGULAR_MONTH',
  day30In29DayMonth: 'LAST_DAY_OF_MONTH',
};

export type MemorialAdjustment = 'NONE' | 'LEAP_TO_REGULAR_MONTH' | 'DAY30_TO_DAY29' | 'DAY30_TO_NEXT_MONTH_DAY1';

export interface MemorialOccurrence {
  lunarYear: number;
  lunar: LunarDate;
  solar: SolarDate;
  adjustment: MemorialAdjustment;
}

export function memorialOccurrence(
  origin: { month: number; day: number; leap: boolean },
  lunarYear: number,
  policy: MemorialPolicy = DEFAULT_MEMORIAL_POLICY,
  tz = VIETNAM_UTC_OFFSET,
): MemorialOccurrence {
  let leap = false;
  let adjustment: MemorialAdjustment = 'NONE';
  if (origin.leap) {
    if (policy.leapMonth === 'LEAP_MONTH_IF_EXISTS_ELSE_REGULAR' && leapMonthOfYear(lunarYear, tz) === origin.month) leap = true;
    else adjustment = 'LEAP_TO_REGULAR_MONTH';
  }
  let day = origin.day;
  const len = daysInLunarMonth(lunarYear, origin.month, leap, tz);
  let month = origin.month;
  let year = lunarYear;
  if (day > len) {
    if (policy.day30In29DayMonth === 'LAST_DAY_OF_MONTH') {
      day = len;
      adjustment = adjustment === 'NONE' ? 'DAY30_TO_DAY29' : adjustment;
    } else {
      const last = lunarToSolar({ year, month, day: len, leap }, tz);
      const solar = jdToDate(jdFromDate(last.day, last.month, last.year) + 1);
      const next = solarToLunar(solar, tz);
      return { lunarYear, lunar: next, solar, adjustment: 'DAY30_TO_NEXT_MONTH_DAY1' };
    }
  }
  const lunar: LunarDate = { year, month, day, leap };
  return { lunarYear, lunar, solar: lunarToSolar(lunar, tz), adjustment };
}

/** Next memorial occurrences on/after `from` (solar date). */
export function upcomingMemorials(
  origin: { month: number; day: number; leap: boolean },
  from: SolarDate,
  count = 1,
  policy: MemorialPolicy = DEFAULT_MEMORIAL_POLICY,
  tz = VIETNAM_UTC_OFFSET,
): MemorialOccurrence[] {
  const fromJd = jdFromDate(from.day, from.month, from.year);
  const startYear = solarToLunar(from, tz).year - 1;
  const out: MemorialOccurrence[] = [];
  for (let y = startYear; out.length < count && y < startYear + count + 3; y++) {
    const occ = memorialOccurrence(origin, y, policy, tz);
    if (jdFromDate(occ.solar.day, occ.solar.month, occ.solar.year) >= fromJd) out.push(occ);
  }
  return out;
}

