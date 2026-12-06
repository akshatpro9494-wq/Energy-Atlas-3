import type {
  DateRangePreset,
  TariffConfig,
  UsageRecord,
} from '../types/energy.js';
import {
  arePeriodsComparable,
  calculateAverageDailyUsage,
  detectDatasetOverlaps,
  isValidIsoDate,
  sortRecordsChronologically,
} from './normalization.js';
import { resolveRecordBill } from './tariff.js';

export interface PeriodComparisonResult {
  currentDays: number;
  previousDays: number;
  currentDailyKwh: number;
  previousDailyKwh: number;
  dailyDeltaKwh: number;
  /** Daily-normalized percentage change; null when previousDailyKwh === 0 or periods are incomparable. */
  dailyDeltaPercent: number | null;
  totalDeltaKwh: number;
  /** Raw total percentage change is omitted when periods have unequal length to prevent distortion. */
  rawTotalPercentSafe: boolean;
  comparable: boolean;
  note: string;
}

/**
 * Compares two billing periods using normalized daily consumption (kWh/day).
 * Avoids presenting misleading percentage changes between incomparable period lengths or zero baselines.
 */
export function compareRecordsNormalized(
  current: Pick<UsageRecord, 'consumptionKwh' | 'periodStart' | 'periodEnd'>,
  previous: Pick<UsageRecord, 'consumptionKwh' | 'periodStart' | 'periodEnd'>
): PeriodComparisonResult {
  const curr = calculateAverageDailyUsage(
    current.consumptionKwh,
    current.periodStart,
    current.periodEnd
  );
  const prev = calculateAverageDailyUsage(
    previous.consumptionKwh,
    previous.periodStart,
    previous.periodEnd
  );

  const comp = arePeriodsComparable(curr.days, prev.days);
  const dailyDeltaKwh = curr.averageDailyKwh - prev.averageDailyKwh;
  const totalDeltaKwh = curr.consumptionKwh - prev.consumptionKwh;
  const equalLength = curr.days === prev.days;

  if (!comp.comparable) {
    return {
      currentDays: curr.days,
      previousDays: prev.days,
      currentDailyKwh: curr.averageDailyKwh,
      previousDailyKwh: prev.averageDailyKwh,
      dailyDeltaKwh,
      dailyDeltaPercent: null,
      totalDeltaKwh,
      rawTotalPercentSafe: false,
      comparable: false,
      note: `Percentage change withheld: billing lengths differ significantly (${curr.days} vs ${prev.days} days). Compare average daily usage (${curr.averageDailyKwh.toFixed(1)} vs ${prev.averageDailyKwh.toFixed(1)} kWh/day).`,
    };
  }

  if (prev.averageDailyKwh === 0) {
    return {
      currentDays: curr.days,
      previousDays: prev.days,
      currentDailyKwh: curr.averageDailyKwh,
      previousDailyKwh: 0,
      dailyDeltaKwh,
      dailyDeltaPercent: null,
      totalDeltaKwh,
      rawTotalPercentSafe: equalLength,
      comparable: true,
      note: 'Percentage change unavailable because the prior period recorded 0 kWh.',
    };
  }

  const dailyDeltaPercent = (dailyDeltaKwh / prev.averageDailyKwh) * 100;
  return {
    currentDays: curr.days,
    previousDays: prev.days,
    currentDailyKwh: curr.averageDailyKwh,
    previousDailyKwh: prev.averageDailyKwh,
    dailyDeltaKwh,
    dailyDeltaPercent,
    totalDeltaKwh,
    rawTotalPercentSafe: equalLength,
    comparable: true,
    note: equalLength
      ? `Both periods span ${curr.days} days.`
      : `Compared on daily-normalized rate (${curr.days} days vs ${prev.days} days).`,
  };
}

export function filterRecordsByRange(
  records: UsageRecord[],
  preset: DateRangePreset,
  customStart?: string,
  customEnd?: string
): UsageRecord[] {
  const ordered = sortRecordsChronologically(records, 'asc');
  if (ordered.length === 0) return [];

  if (preset === 'last_6') {
    return ordered.slice(-6);
  }
  if (preset === 'last_12') {
    return ordered.slice(-12);
  }
  if (preset === 'custom') {
    const startValid = customStart && isValidIsoDate(customStart) ? customStart : null;
    const endValid = customEnd && isValidIsoDate(customEnd) ? customEnd : null;
    return ordered.filter((r) => {
      if (startValid && r.periodEnd < startValid) return false;
      if (endValid && r.periodStart > endValid) return false;
      return true;
    });
  }
  return ordered;
}

export interface WindowSummary {
  recordCount: number;
  hasOverlapsOrDuplicates: boolean;
  totalKwh: number | null;
  totalDays: number | null;
  weightedDailyKwh: number | null;
  totalActualBillsInr: number | null;
  actualBillCount: number;
  totalEstimatedBillsInr: number | null;
  combinedDisplayCostInr: number | null;
  estimatedOnlyCount: number;
}

/**
 * Summarizes a window of billing records.
 * When overlapping or duplicate billing periods exist in the window, raw additive totals
 * are withheld (null) so the UI cannot silently present double-counted figures.
 */
export function summarizePeriodWindow(
  records: UsageRecord[],
  tariff: TariffConfig
): WindowSummary {
  if (records.length === 0) {
    return {
      recordCount: 0,
      hasOverlapsOrDuplicates: false,
      totalKwh: 0,
      totalDays: 0,
      weightedDailyKwh: 0,
      totalActualBillsInr: 0,
      actualBillCount: 0,
      totalEstimatedBillsInr: 0,
      combinedDisplayCostInr: 0,
      estimatedOnlyCount: 0,
    };
  }

  const audit = detectDatasetOverlaps(records);
  const actualBillCount = records.filter(
    (r) => r.actualCostInr !== null && Number.isFinite(r.actualCostInr)
  ).length;
  const estimatedOnlyCount = records.length - actualBillCount;

  if (audit.hasDuplicates || audit.hasOverlaps) {
    return {
      recordCount: records.length,
      hasOverlapsOrDuplicates: true,
      totalKwh: null,
      totalDays: null,
      weightedDailyKwh: null,
      totalActualBillsInr: null,
      actualBillCount,
      totalEstimatedBillsInr: null,
      combinedDisplayCostInr: null,
      estimatedOnlyCount,
    };
  }

  let totalKwh = 0;
  let totalDays = 0;
  let totalActualBillsInr = 0;
  let totalEstimatedBillsInr = 0;
  let combinedDisplayCostInr = 0;

  for (const record of records) {
    const norm = calculateAverageDailyUsage(
      record.consumptionKwh,
      record.periodStart,
      record.periodEnd
    );
    const resolved = resolveRecordBill(record, tariff);
    totalKwh += record.consumptionKwh;
    totalDays += norm.days;
    totalEstimatedBillsInr += resolved.estimatedCostInr;
    combinedDisplayCostInr += resolved.amountInr;
    if (resolved.actualCostInr !== null) {
      totalActualBillsInr += resolved.actualCostInr;
    }
  }

  return {
    recordCount: records.length,
    hasOverlapsOrDuplicates: false,
    totalKwh,
    totalDays,
    weightedDailyKwh: totalDays > 0 ? totalKwh / totalDays : 0,
    totalActualBillsInr,
    actualBillCount,
    totalEstimatedBillsInr,
    combinedDisplayCostInr,
    estimatedOnlyCount,
  };
}
