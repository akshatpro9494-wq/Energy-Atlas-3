import type {
  AnomalyClassification,
  AnomalyEvaluation,
  AnomalyReviewRecord,
  PrecedingBaselinePoint,
  UsageRecord,
} from '../types/energy';
import {
  arePeriodsComparable,
  calculateAverageDailyUsage,
  DEFAULT_MAX_PERIOD_LENGTH_RATIO,
  sortRecordsChronologically,
} from './normalization';

export interface AnomalyDetectionOptions {
  /** Minimum number of preceding comparable billing periods required (default: 3). */
  minHistory?: number;
  /** Modified z-score cutoff using MAD (0.6745 * (x - median) / MAD). Default: 2.5. */
  modifiedZThreshold?: number;
  /** Minimum percentage change from median to flag when MAD > 0 (avoids tiny-noise alerts). Default: 15. */
  minDeviationPercent?: number;
  /**
   * Documented zero-variance fallback when MAD === 0 and median > 0:
   * percentage deviation cutoff above/below identical prior periods. Default: 15.
   */
  zeroVarianceTolerancePercent?: number;
  /**
   * Documented zero-baseline fallback when MAD === 0 and median === 0:
   * daily kWh threshold above zero before flagging higher-than-expected usage. Default: 0.5 kWh/day.
   */
  zeroMedianFloorDailyKwh?: number;
  /** Maximum ratio between compared billing period lengths (default: 1.35). */
  maxPeriodLengthRatio?: number;
}

export const DEFAULT_ANOMALY_OPTIONS: Required<AnomalyDetectionOptions> = {
  minHistory: 3,
  modifiedZThreshold: 2.5,
  minDeviationPercent: 15,
  zeroVarianceTolerancePercent: 15,
  zeroMedianFloorDailyKwh: 0.5,
  maxPeriodLengthRatio: DEFAULT_MAX_PERIOD_LENGTH_RATIO,
};

/**
 * Neutral, non-accusatory candidate explanations for statistical variation.
 * An anomaly is NEVER proof of electricity waste on its own.
 */
export const ANOMALY_POSSIBLE_EXPLANATIONS: readonly string[] = [
  'Weather-related cooling or heating demand (heatwaves, humidity, or cold snaps).',
  'Occupancy changes (additional students, guests, events, or holiday closures).',
  'Additional or fewer active operating days within the billing window.',
  'Newly introduced, repaired, or temporarily unused appliances or equipment.',
  'Changed working, classroom, or household schedules.',
  'Incorrect meter readings, estimated utility bills, or data entry typos.',
];

const MAD_CONSISTENCY_CONSTANT = 0.6745;

export function computeMedian(values: number[]): number {
  if (!Array.isArray(values) || values.length === 0) {
    throw new RangeError('Cannot compute median of an empty dataset.');
  }
  for (const v of values) {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new RangeError('Median values must all be finite numbers.');
    }
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function computeMad(values: number[], precomputedMedian?: number): number {
  const median = precomputedMedian ?? computeMedian(values);
  const absoluteDeviations = values.map((v) => Math.abs(v - median));
  return computeMedian(absoluteDeviations);
}

/**
 * Evaluates a single billing record strictly against PRECEDING comparable billing periods
 * using daily-normalized consumption (kWh/day), historical median, and median absolute deviation (MAD).
 */
export function evaluateRecordAnomaly(
  target: UsageRecord,
  allRecords: UsageRecord[],
  options?: AnomalyDetectionOptions,
  review?: AnomalyReviewRecord
): AnomalyEvaluation {
  const cfg: Required<AnomalyDetectionOptions> = {
    ...DEFAULT_ANOMALY_OPTIONS,
    ...options,
  };

  const targetNorm = calculateAverageDailyUsage(
    target.consumptionKwh,
    target.periodStart,
    target.periodEnd
  );

  // Strictly preceding records only (periodEnd strictly before target.periodEnd,
  // and periodStart strictly before target.periodEnd so future/simultaneous bills never leak).
  const preceding = sortRecordsChronologically(
    allRecords.filter(
      (candidate) =>
        candidate.id !== target.id &&
        candidate.periodEnd < target.periodEnd &&
        candidate.periodStart < target.periodStart
    ),
    'asc'
  );

  const comparableBaseline: PrecedingBaselinePoint[] = [];
  let excludedIncomparableCount = 0;

  for (const candidate of preceding) {
    const norm = calculateAverageDailyUsage(
      candidate.consumptionKwh,
      candidate.periodStart,
      candidate.periodEnd
    );
    const comp = arePeriodsComparable(targetNorm.days, norm.days, cfg.maxPeriodLengthRatio);
    if (comp.comparable) {
      comparableBaseline.push({
        recordId: candidate.id,
        periodStart: candidate.periodStart,
        periodEnd: candidate.periodEnd,
        days: norm.days,
        consumptionKwh: candidate.consumptionKwh,
        averageDailyKwh: norm.averageDailyKwh,
      });
    } else {
      excludedIncomparableCount += 1;
    }
  }

  const baseResult = {
    usageRecordId: target.id,
    periodStart: target.periodStart,
    periodEnd: target.periodEnd,
    days: targetNorm.days,
    consumptionKwh: target.consumptionKwh,
    averageDailyKwh: targetNorm.averageDailyKwh,
    comparableCount: comparableBaseline.length,
    excludedIncomparableCount,
    minHistoryRequired: cfg.minHistory,
    precedingBaseline: comparableBaseline,
    reviewStatus: review?.status ?? ('open' as const),
    userNote: review?.userNote ?? null,
  };

  if (comparableBaseline.length < cfg.minHistory) {
    const remaining = cfg.minHistory - comparableBaseline.length;
    return {
      ...baseResult,
      classification: 'insufficient_data',
      method: 'insufficient_history',
      baselineMedianDailyKwh: null,
      baselineMadDailyKwh: null,
      deviationPercent: null,
      modifiedZScore: null,
      summary: `Insufficient preceding history (${comparableBaseline.length} of ${cfg.minHistory} comparable prior periods available). Add ${remaining} earlier comparable period${remaining === 1 ? '' : 's'} to evaluate statistical variation.`,
      methodNote:
        excludedIncomparableCount > 0
          ? `${excludedIncomparableCount} earlier period${excludedIncomparableCount === 1 ? ' was' : 's were'} excluded due to unequal billing length.`
          : 'Only billing periods strictly preceding this record are used as baseline.',
    };
  }

  const dailyValues = comparableBaseline.map((pt) => pt.averageDailyKwh);
  const median = computeMedian(dailyValues);
  const mad = computeMad(dailyValues, median);

  // Case 1: Positive variance (standard robust modified z-score with MAD)
  if (mad > 0) {
    const modifiedZScore =
      (MAD_CONSISTENCY_CONSTANT * (targetNorm.averageDailyKwh - median)) / mad;
    const deviationPercent =
      median > 0 ? ((targetNorm.averageDailyKwh - median) / median) * 100 : null;

    let classification: AnomalyClassification = 'ordinary_variation';
    if (
      modifiedZScore >= cfg.modifiedZThreshold &&
      (deviationPercent === null || deviationPercent >= cfg.minDeviationPercent)
    ) {
      classification = 'higher_than_expected';
    } else if (
      modifiedZScore <= -cfg.modifiedZThreshold &&
      (deviationPercent === null || deviationPercent <= -cfg.minDeviationPercent)
    ) {
      classification = 'lower_than_expected';
    }

    return {
      ...baseResult,
      classification,
      method: 'modified_z_mad',
      baselineMedianDailyKwh: median,
      baselineMadDailyKwh: mad,
      deviationPercent,
      modifiedZScore,
      summary: buildSummaryText(classification, deviationPercent, comparableBaseline.length),
      methodNote: `Robust modified z-score (0.6745 × (daily − median) / MAD) vs ${comparableBaseline.length} preceding comparable periods. Cutoff: |z| ≥ ${cfg.modifiedZThreshold} and |Δ| ≥ ${cfg.minDeviationPercent}%.`,
    };
  }

  // Case 2: Zero-variance positive history (MAD === 0, median > 0)
  if (median > 0) {
    const deviationPercent = ((targetNorm.averageDailyKwh - median) / median) * 100;
    let classification: AnomalyClassification = 'ordinary_variation';
    if (deviationPercent >= cfg.zeroVarianceTolerancePercent) {
      classification = 'higher_than_expected';
    } else if (deviationPercent <= -cfg.zeroVarianceTolerancePercent) {
      classification = 'lower_than_expected';
    }

    return {
      ...baseResult,
      classification,
      method: 'zero_variance_fallback',
      baselineMedianDailyKwh: median,
      baselineMadDailyKwh: 0,
      deviationPercent,
      modifiedZScore: null,
      summary: buildSummaryText(classification, deviationPercent, comparableBaseline.length),
      methodNote: `Prior comparable periods had zero dispersion (MAD = 0 kWh/day). Used documented ±${cfg.zeroVarianceTolerancePercent}% relative tolerance band around median to avoid division by zero.`,
    };
  }

  // Case 3: All-zero history (MAD === 0, median === 0)
  const classification: AnomalyClassification =
    targetNorm.averageDailyKwh >= cfg.zeroMedianFloorDailyKwh
      ? 'higher_than_expected'
      : 'ordinary_variation';

  return {
    ...baseResult,
    classification,
    method: 'zero_baseline_fallback',
    baselineMedianDailyKwh: 0,
    baselineMadDailyKwh: 0,
    deviationPercent: null,
    modifiedZScore: null,
    summary:
      classification === 'higher_than_expected'
        ? `Average daily usage (${targetNorm.averageDailyKwh.toFixed(2)} kWh/day) rose above a zero historical baseline (${comparableBaseline.length} prior zero-usage periods). Not proof of waste—verify occupancy, meter activity, or entry accuracy.`
        : `Matches prior zero-usage baseline within the ${cfg.zeroMedianFloorDailyKwh} kWh/day floor.`,
    methodNote: `Prior comparable baseline median and MAD are both 0 kWh/day. Percentage deviation is undefined; used documented ${cfg.zeroMedianFloorDailyKwh} kWh/day floor to avoid division by zero.`,
  };
}

function buildSummaryText(
  classification: AnomalyClassification,
  deviationPercent: number | null,
  comparableCount: number
): string {
  const pctLabel =
    deviationPercent === null
      ? ''
      : ` (${deviationPercent >= 0 ? '+' : ''}${deviationPercent.toFixed(1)}% vs prior daily median)`;

  switch (classification) {
    case 'higher_than_expected':
      return `Higher daily usage than ${comparableCount} preceding comparable periods${pctLabel}. Worth reviewing context—statistical variation is not evidence of electricity waste.`;
    case 'lower_than_expected':
      return `Lower daily usage than ${comparableCount} preceding comparable periods${pctLabel}. Worth reviewing holidays, closures, meter estimates, or conservation changes.`;
    case 'ordinary_variation':
      return `Within ordinary daily variation compared to ${comparableCount} preceding comparable periods${pctLabel}.`;
    case 'insufficient_data':
      return 'Insufficient preceding history for statistical evaluation.';
  }
}

export function analyzeUsageAnomalies(
  records: UsageRecord[],
  options?: AnomalyDetectionOptions,
  reviewsByRecordId?: Record<string, AnomalyReviewRecord>
): AnomalyEvaluation[] {
  const ordered = sortRecordsChronologically(records, 'asc');
  return ordered.map((record) =>
    evaluateRecordAnomaly(record, ordered, options, reviewsByRecordId?.[record.id])
  );
}

export function getAnomalyClassificationLabel(classification: AnomalyClassification): string {
  switch (classification) {
    case 'higher_than_expected':
      return 'Higher than expected';
    case 'lower_than_expected':
      return 'Lower than expected';
    case 'ordinary_variation':
      return 'Ordinary variation';
    case 'insufficient_data':
      return 'Insufficient history';
  }
}
