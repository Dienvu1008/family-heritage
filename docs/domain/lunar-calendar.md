# Lunar calendar

Implementation: `packages/core/src/lunar.ts` (Hồ Ngọc Đức astronomical algorithm, time zone parameter, default UTC+7).

## Validation
- Tết (1/1) for 14 years 2000-2028 against published Vietnamese calendars.
- Leap months for 2012, 2014, 2017, 2020, 2023, 2025 and absence in 2021, 2022, 2024.
- Public holidays: Trung Thu (15/8), Giỗ Tổ Hùng Vương (10/3), Đoan Ngọ (5/5).
- 1968 UTC+7 vs UTC+8 difference (Vietnamese and Chinese calendars diverged).
- Round trip of every day 1900-2100.
- Supported range 1000-2199; accuracy outside roughly 1800-2199 is unvalidated.

## Defects found by testing
The reference algorithm checks only month index k and k+1; for 2054-05-07 and 2062-04-09 it returned day 0. Fixed by searching for the containing month; covered by the round-trip test.

## Policies (never silent)
Memorial occurrences carry an `adjustment`: leap-month origin observed in the regular month by default; day 30 in a 29-day month moves to day 29 (or day 1 of next month if configured). Nonexistent lunar dates throw.

## Known limits
Historical dates before 1968 may differ by region (north UTC+7, south UTC+8 before 1968). Store which convention a record uses once persons exist (planned: per-clan calendar region setting).
