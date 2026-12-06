import type { DatasetOverlapAudit, PeriodOverlapPair, UsageRecord } from '../types/energy.js';

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export const DEFAULT_MAX_PERIOD_LENGTH_RATIO = 1.35;

/**
 * Parses a strict ISO calendar date (YYYY-MM-DD) into a UTC midnight timestamp (ms).
 * Returns null if the format is invalid or the calendar date does not exist (e.g. 2026-02-30).
 */
export function parseIsoDateUtcMs(dateStr: string): number | null {
  if (typeof dateStr !== 'string') return null;
  const trimmed = dateStr.trim();
  const match = ISO_DATE_PATTERN.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return utcMs;
}

export function isValidIsoDate(dateStr: string): boolean {
  return parseIsoDateUtcMs(dateStr) !== null;
}

export interface PeriodValidationResult {
  valid: boolean;
  days: number;
  error?: string;
}

/**
 * Validates an inclusive billing period [periodStart, periodEnd].
 * Inclusive semantics: 2026-06-01 to 2026-06-01 = 1 day; 2026-06-01 to 2026-06-30 = 30 days.
 */
export function validateBillingPeriod(
  periodStart: string,
  periodEnd: string
): PeriodValidationResult {
  const startMs = parseIsoDateUtcMs(periodStart);
  if (startMs === null) {
    return { valid: false, days: 0, error: 'Start date must be a valid YYYY-MM-DD date.' };
  }

  const endMs = parseIsoDateUtcMs(periodEnd);
  if (endMs === null) {
    return { valid: false, days: 0, error: 'End date must be a valid YYYY-MM-DD date.' };
  }

  if (endMs < startMs) {
    return {
      valid: false,
      days: 0,
      error: 'End date must be on or after the start date.',
    };
  }

  const days = Math.round((endMs - startMs) / MS_PER_DAY) + 1;
  if (days > 3660) {
    return {
      valid: false,
      days: 0,
      error: 'Billing period cannot exceed 10 years (3,660 days).',
    };
  }

  return { valid: true, days };
}

export function calculateInclusiveDays(periodStart: string, periodEnd: string): number {
  const result = validateBillingPeriod(periodStart, periodEnd);
  if (!result.valid) {
    throw new RangeError(result.error ?? 'Invalid billing period.');
  }
  return result.days;
}

export interface NormalizedUsage {
  days: number;
  consumptionKwh: number;
  averageDailyKwh: number;
}

export function calculateAverageDailyUsage(
  consumptionKwh: number,
  periodStart: string,
  periodEnd: string
): NormalizedUsage {
  if (typeof consumptionKwh !== 'number' || !Number.isFinite(consumptionKwh) || consumptionKwh < 0) {
    throw new RangeError('Electricity consumption must be a finite number of 0 kWh or greater.');
  }
  const days = calculateInclusiveDays(periodStart, periodEnd);
  return {
    days,
    consumptionKwh,
    averageDailyKwh: consumptionKwh / days,
  };
}

export interface ComparabilityResult {
  comparable: boolean;
  ratio: number;
  dayDifference: number;
  reason?: string;
}

/**
 * Checks whether two billing periods have comparable lengths.
 * Default max ratio 1.35 allows comparing standard months (e.g. 28-day Feb vs 31-day Jan = 1.11)
 * while guarding against misleading comparisons between e.g. a 7-day stub and a 30-day bill.
 */
export function arePeriodsComparable(
  daysA: number,
  daysB: number,
  maxLengthRatio = DEFAULT_MAX_PERIOD_LENGTH_RATIO
): ComparabilityResult {
  if (
    !Number.isFinite(daysA) ||
    !Number.isFinite(daysB) ||
    daysA < 1 ||
    daysB < 1 ||
    !Number.isFinite(maxLengthRatio) ||
    maxLengthRatio < 1
  ) {
    return {
      comparable: false,
      ratio: Number.POSITIVE_INFINITY,
      dayDifference: 0,
      reason: 'Period lengths must be positive numbers.',
    };
  }

  const longer = Math.max(daysA, daysB);
  const shorter = Math.min(daysA, daysB);
  const ratio = longer / shorter;
  const dayDifference = Math.abs(daysA - daysB);

  if (ratio > maxLengthRatio) {
    return {
      comparable: false,
      ratio,
      dayDifference,
      reason: `Period lengths (${daysA} vs ${daysB} days) differ by more than ${Math.round((maxLengthRatio - 1) * 100)}%.`,
    };
  }

  return { comparable: true, ratio, dayDifference };
}

export function periodsOverlapInclusive(
  startA: string,
  endA: string,
  startB: string,
  endB: string
): boolean {
  const aStart = parseIsoDateUtcMs(startA);
  const aEnd = parseIsoDateUtcMs(endA);
  const bStart = parseIsoDateUtcMs(startB);
  const bEnd = parseIsoDateUtcMs(endB);
  if (aStart === null || aEnd === null || bStart === null || bEnd === null) {
    return false;
  }
  return aStart <= bEnd && aEnd >= bStart;
}

export function isExactDuplicatePeriod(
  startA: string,
  endA: string,
  startB: string,
  endB: string
): boolean {
  return startA.trim() === startB.trim() && endA.trim() === endB.trim();
}

export function findDuplicateAndOverlappingRecords(
  candidate: { periodStart: string; periodEnd: string },
  existing: Pick<UsageRecord, 'id' | 'periodStart' | 'periodEnd'>[],
  ignoreRecordId?: string
): {
  exactDuplicates: Pick<UsageRecord, 'id' | 'periodStart' | 'periodEnd'>[];
  overlapping: Pick<UsageRecord, 'id' | 'periodStart' | 'periodEnd'>[];
} {
  const exactDuplicates: Pick<UsageRecord, 'id' | 'periodStart' | 'periodEnd'>[] = [];
  const overlapping: Pick<UsageRecord, 'id' | 'periodStart' | 'periodEnd'>[] = [];

  for (const record of existing) {
    if (ignoreRecordId && record.id === ignoreRecordId) continue;

    if (
      isExactDuplicatePeriod(
        candidate.periodStart,
        candidate.periodEnd,
        record.periodStart,
        record.periodEnd
      )
    ) {
      exactDuplicates.push(record);
    } else if (
      periodsOverlapInclusive(
        candidate.periodStart,
        candidate.periodEnd,
        record.periodStart,
        record.periodEnd
      )
    ) {
      overlapping.push(record);
    }
  }

  return { exactDuplicates, overlapping };
}

export function detectDatasetOverlaps(
  records: Pick<UsageRecord, 'id' | 'periodStart' | 'periodEnd'>[]
): DatasetOverlapAudit {
  const duplicatePairs: PeriodOverlapPair[] = [];
  const overlapPairs: PeriodOverlapPair[] = [];
  const affected = new Set<string>();

  const sorted = [...records].sort((a, b) => {
    const startCmp = a.periodStart.localeCompare(b.periodStart);
    return startCmp !== 0 ? startCmp : a.periodEnd.localeCompare(b.periodEnd);
  });

  for (let i = 0; i < sorted.length; i += 1) {
    const current = sorted[i];
    for (let j = i + 1; j < sorted.length; j += 1) {
      const next = sorted[j];
      if (next.periodStart > current.periodEnd) {
        break;
      }
      const isExact = isExactDuplicatePeriod(
        current.periodStart,
        current.periodEnd,
        next.periodStart,
        next.periodEnd
      );
      const pair: PeriodOverlapPair = {
        firstId: current.id,
        secondId: next.id,
        firstStart: current.periodStart,
        firstEnd: current.periodEnd,
        secondStart: next.periodStart,
        secondEnd: next.periodEnd,
        isExactDuplicate: isExact,
      };
      if (isExact) {
        duplicatePairs.push(pair);
      } else {
        overlapPairs.push(pair);
      }
      affected.add(current.id);
      affected.add(next.id);
    }
  }

  return {
    hasDuplicates: duplicatePairs.length > 0,
    hasOverlaps: overlapPairs.length > 0,
    duplicatePairs,
    overlapPairs,
    affectedRecordIds: Array.from(affected),
  };
}

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const LONG_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function formatIsoDateReadable(isoDate: string): string {
  const ms = parseIsoDateUtcMs(isoDate);
  if (ms === null) return isoDate;
  const d = new Date(ms);
  return `${d.getUTCDate()} ${SHORT_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * Formats a concise human label for a billing period.
 * Full calendar months display as e.g. "Aug 2026" (short: "Aug").
 * Custom ranges display as e.g. "15 Jul – 14 Aug 2026".
 */
export function formatPeriodLabel(
  periodStart: string,
  periodEnd: string,
  variant: 'short' | 'medium' | 'long' = 'medium'
): string {
  const startMs = parseIsoDateUtcMs(periodStart);
  const endMs = parseIsoDateUtcMs(periodEnd);
  if (startMs === null || endMs === null) {
    return `${periodStart} – ${periodEnd}`;
  }

  const s = new Date(startMs);
  const e = new Date(endMs);
  const isSameMonthYear =
    s.getUTCFullYear() === e.getUTCFullYear() && s.getUTCMonth() === e.getUTCMonth();
  const lastDayOfMonth = new Date(
    Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const isFullCalendarMonth =
    isSameMonthYear && s.getUTCDate() === 1 && e.getUTCDate() === lastDayOfMonth;

  if (isFullCalendarMonth) {
    if (variant === 'short') return SHORT_MONTHS[s.getUTCMonth()];
    if (variant === 'long') return `${LONG_MONTHS[s.getUTCMonth()]} ${s.getUTCFullYear()}`;
    return `${SHORT_MONTHS[s.getUTCMonth()]} ${s.getUTCFullYear()}`;
  }

  if (variant === 'short') {
    return `${SHORT_MONTHS[e.getUTCMonth()]} '${String(e.getUTCFullYear()).slice(-2)}`;
  }

  if (s.getUTCFullYear() === e.getUTCFullYear()) {
    return `${s.getUTCDate()} ${SHORT_MONTHS[s.getUTCMonth()]} – ${e.getUTCDate()} ${SHORT_MONTHS[e.getUTCMonth()]} ${e.getUTCFullYear()}`;
  }

  return `${formatIsoDateReadable(periodStart)} – ${formatIsoDateReadable(periodEnd)}`;
}

export function sortRecordsChronologically<
  T extends Pick<UsageRecord, 'periodStart' | 'periodEnd'>,
>(records: T[], direction: 'asc' | 'desc' = 'asc'): T[] {
  const factor = direction === 'asc' ? 1 : -1;
  return [...records].sort((a, b) => {
    const startCmp = a.periodStart.localeCompare(b.periodStart);
    if (startCmp !== 0) return startCmp * factor;
    return a.periodEnd.localeCompare(b.periodEnd) * factor;
  });
}
