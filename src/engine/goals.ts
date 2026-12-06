import type {
  AuditorScenario,
  GoalProgressEvaluation,
  GoalProgressStatus,
  ReductionGoal,
  TariffConfig,
  UsageRecord,
} from '../types/energy';
import {
  arePeriodsComparable,
  calculateAverageDailyUsage,
  calculateInclusiveDays,
  formatPeriodLabel,
  sortRecordsChronologically,
} from './normalization';
import { calculateTariffCost, resolveRecordBill } from './tariff';

const CAUSALITY_DISCLAIMER =
  'Observed changes reflect recorded electricity bills only and may also be influenced by weather, occupancy, holidays, or billing-cycle length. A recorded drop does not by itself prove which intervention caused the change.';

/**
 * Selects the most recent recorded billing period strictly after the goal's baseline
 * (or excluding the baseline record itself when dates aren't supplied).
 */
function pickComparisonRecord(
  goal: ReductionGoal,
  orderedAsc: UsageRecord[]
): UsageRecord | null {
  if (orderedAsc.length === 0) return null;

  const candidates = orderedAsc.filter((record) => {
    if (goal.baselineRecordId && record.id === goal.baselineRecordId) return false;
    if (goal.baselinePeriodEnd) {
      return record.periodStart > goal.baselinePeriodEnd;
    }
    return true;
  });

  if (candidates.length === 0) return null;
  return candidates[candidates.length - 1];
}

function safeRateForCost(
  baselineKwh: number,
  baselineCostInr: number | null,
  tariff: TariffConfig
): number {
  if (baselineCostInr !== null && Number.isFinite(baselineCostInr) && baselineKwh > 0) {
    return baselineCostInr / baselineKwh;
  }
  const est = calculateTariffCost(baselineKwh, tariff);
  return baselineKwh > 0 ? est.totalCostInr / baselineKwh : tariff.flatRatePerKwh;
}

/**
 * Deterministically evaluates a reduction goal strictly against actual recorded usage.
 * Keeps simulated scenario savings separate from observed consumption changes.
 */
export function evaluateGoalProgress(
  goal: ReductionGoal,
  records: UsageRecord[],
  tariff: TariffConfig,
  scenarios: AuditorScenario[] = []
): GoalProgressEvaluation {
  const linkedScenario = goal.linkedScenarioId
    ? scenarios.find((s) => s.id === goal.linkedScenarioId) ?? null
    : null;
  const linkedScenarioSimulatedKwh = linkedScenario
    ? linkedScenario.summarySnapshot.savedKwh
    : null;

  if (!Number.isFinite(goal.baselineKwh) || goal.baselineKwh <= 0 || !Number.isFinite(goal.targetValue) || goal.targetValue <= 0) {
    return {
      goal,
      status: 'baseline_missing',
      comparisonRecord: null,
      comparisonPeriodLabel: null,
      normalizedComparisonKwh: null,
      observedReductionKwh: null,
      observedReductionPercent: null,
      observedReductionCostInr: null,
      targetReductionKwh: null,
      targetReductionPercent: null,
      targetReductionCostInr: null,
      progressPercent: 0,
      rawProgressPercent: null,
      usedDailyNormalization: false,
      linkedScenarioSimulatedKwh,
      evidenceNote: 'A positive baseline consumption (kWh) and target are required to track goal progress.',
      causalityDisclaimer: CAUSALITY_DISCLAIMER,
    };
  }

  const resolvedBaselineCost =
    goal.baselineCostInr !== null && Number.isFinite(goal.baselineCostInr)
      ? goal.baselineCostInr
      : calculateTariffCost(goal.baselineKwh, tariff).totalCostInr;

  const effectiveRate = safeRateForCost(goal.baselineKwh, resolvedBaselineCost, tariff);

  let targetReductionKwh: number;
  let targetReductionPercent: number;
  let targetReductionCostInr: number;

  if (goal.metricType === 'kwh') {
    targetReductionKwh = goal.targetValue;
    targetReductionPercent = (goal.targetValue / goal.baselineKwh) * 100;
    const targetBill = calculateTariffCost(Math.max(0, goal.baselineKwh - targetReductionKwh), tariff);
    targetReductionCostInr = Math.max(0, resolvedBaselineCost - targetBill.totalCostInr);
  } else if (goal.metricType === 'percent') {
    targetReductionPercent = goal.targetValue;
    targetReductionKwh = (goal.baselineKwh * goal.targetValue) / 100;
    const targetBill = calculateTariffCost(Math.max(0, goal.baselineKwh - targetReductionKwh), tariff);
    targetReductionCostInr = Math.max(0, resolvedBaselineCost - targetBill.totalCostInr);
  } else {
    targetReductionCostInr = goal.targetValue;
    targetReductionKwh = effectiveRate > 0 ? goal.targetValue / effectiveRate : 0;
    targetReductionPercent =
      resolvedBaselineCost > 0 ? (goal.targetValue / resolvedBaselineCost) * 100 : 0;
  }

  const orderedAsc = sortRecordsChronologically(records, 'asc');
  const comparisonRecord = pickComparisonRecord(goal, orderedAsc);

  if (!comparisonRecord) {
    return {
      goal,
      status: 'awaiting_data',
      comparisonRecord: null,
      comparisonPeriodLabel: null,
      normalizedComparisonKwh: null,
      observedReductionKwh: null,
      observedReductionPercent: null,
      observedReductionCostInr: null,
      targetReductionKwh,
      targetReductionPercent,
      targetReductionCostInr,
      progressPercent: 0,
      rawProgressPercent: null,
      usedDailyNormalization: false,
      linkedScenarioSimulatedKwh,
      evidenceNote:
        'Awaiting a newer recorded electricity bill after the baseline period. Goal progress is only measured from actual recorded usage.',
      causalityDisclaimer: CAUSALITY_DISCLAIMER,
    };
  }

  const baselineDays =
    goal.baselinePeriodStart && goal.baselinePeriodEnd
      ? calculateInclusiveDays(goal.baselinePeriodStart, goal.baselinePeriodEnd)
      : 30;
  const validBaselineDays = baselineDays > 0 ? baselineDays : 30;

  const compDaily = calculateAverageDailyUsage(
    comparisonRecord.consumptionKwh,
    comparisonRecord.periodStart,
    comparisonRecord.periodEnd
  );
  const compCheck = arePeriodsComparable(compDaily.days, validBaselineDays);
  const comparisonPeriodLabel = formatPeriodLabel(
    comparisonRecord.periodStart,
    comparisonRecord.periodEnd
  );

  let usedDailyNormalization = false;
  let normalizedComparisonKwh = comparisonRecord.consumptionKwh;

  if (goal.baselinePeriodStart && goal.baselinePeriodEnd && compDaily.days !== validBaselineDays) {
    normalizedComparisonKwh = compDaily.averageDailyKwh * validBaselineDays;
    usedDailyNormalization = true;
  }

  const observedReductionKwh = goal.baselineKwh - normalizedComparisonKwh;
  const observedReductionPercent = (observedReductionKwh / goal.baselineKwh) * 100;

  const compBillResolved = resolveRecordBill(comparisonRecord, tariff);
  const comparisonCostNormalized = usedDailyNormalization
    ? (compBillResolved.amountInr / Math.max(1, compDaily.days)) * validBaselineDays
    : compBillResolved.amountInr;
  const observedReductionCostInr = resolvedBaselineCost - comparisonCostNormalized;

  let rawProgressPercent: number | null = null;
  if (goal.metricType === 'kwh' && targetReductionKwh > 0) {
    rawProgressPercent = (observedReductionKwh / targetReductionKwh) * 100;
  } else if (goal.metricType === 'percent' && targetReductionPercent > 0) {
    rawProgressPercent = (observedReductionPercent / targetReductionPercent) * 100;
  } else if (goal.metricType === 'cost_inr' && targetReductionCostInr > 0) {
    rawProgressPercent = (observedReductionCostInr / targetReductionCostInr) * 100;
  }

  const progressPercent =
    rawProgressPercent === null || !Number.isFinite(rawProgressPercent)
      ? 0
      : Math.max(0, Math.min(100, rawProgressPercent));

  let status: GoalProgressStatus = 'behind';
  if (rawProgressPercent !== null && rawProgressPercent >= 100) {
    status = 'achieved';
  } else if (rawProgressPercent !== null && rawProgressPercent >= 50) {
    status = 'on_track';
  } else {
    status = 'behind';
  }

  const directionText =
    observedReductionKwh >= 0
      ? `${observedReductionKwh.toFixed(1)} kWh lower (${observedReductionPercent.toFixed(1)}%)`
      : `${Math.abs(observedReductionKwh).toFixed(1)} kWh higher (+${Math.abs(observedReductionPercent).toFixed(1)}%)`;

  const normText = usedDailyNormalization
    ? ` Daily-normalized from ${compDaily.days} days to match the ${validBaselineDays}-day baseline.`
    : '';
  const comparabilityText = !compCheck.comparable
    ? ' Note: billing lengths differ substantially, so treat this normalized comparison cautiously.'
    : '';

  return {
    goal,
    status,
    comparisonRecord,
    comparisonPeriodLabel,
    normalizedComparisonKwh,
    observedReductionKwh,
    observedReductionPercent,
    observedReductionCostInr,
    targetReductionKwh,
    targetReductionPercent,
    targetReductionCostInr,
    progressPercent,
    rawProgressPercent,
    usedDailyNormalization,
    linkedScenarioSimulatedKwh,
    evidenceNote: `Compared latest recorded period (${comparisonPeriodLabel}) against ${goal.baselineLabel}: ${directionText}.${normText}${comparabilityText}`,
    causalityDisclaimer: CAUSALITY_DISCLAIMER,
  };
}

export function evaluateAllGoals(
  goals: ReductionGoal[],
  records: UsageRecord[],
  tariff: TariffConfig,
  scenarios: AuditorScenario[] = []
): GoalProgressEvaluation[] {
  return [...goals]
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate) || a.createdAt.localeCompare(b.createdAt))
    .map((goal) => evaluateGoalProgress(goal, records, tariff, scenarios));
}
