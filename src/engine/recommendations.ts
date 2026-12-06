import { ALL_APPLIANCE_PRESETS } from '../data/presets';
import type {
  AnomalyEvaluation,
  ApplianceItem,
  DatasetOverlapAudit,
  DeterministicRecommendation,
  RecommendationConfidence,
  RecommendationDifficulty,
  TariffConfig,
  WorkspaceBundle,
} from '../types/energy';
import { calculateCarbonEmissions } from './carbon';
import { compareRecordsNormalized } from './comparison';
import {
  calculateAverageDailyUsage,
  sortRecordsChronologically,
} from './normalization';
import { calculateTariffCost } from './tariff';

const CONFIDENCE_WEIGHT: Record<RecommendationConfidence, number> = {
  high: 1.0,
  medium: 0.78,
  low: 0.56,
};

const DIFFICULTY_BONUS: Record<RecommendationDifficulty, number> = {
  low: 12,
  medium: 6,
  high: 0,
};

function sanitizeKeyPart(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

function estimateMarginalSavingInr(
  savedKwh: number,
  tariff: TariffConfig,
  referenceBaselineKwh: number | null
): { amountInr: number; note: string } {
  if (!Number.isFinite(savedKwh) || savedKwh <= 0) {
    return { amountInr: 0, note: 'No kWh saving to value.' };
  }
  if (tariff.tariffType === 'flat') {
    const amountInr = savedKwh * tariff.flatRatePerKwh;
    return {
      amountInr,
      note: `Estimated at ₹${tariff.flatRatePerKwh.toFixed(2)}/kWh flat rate${tariff.isIllustrative ? ' (illustrative tariff)' : ''}.`,
    };
  }

  if (referenceBaselineKwh !== null && referenceBaselineKwh >= savedKwh) {
    const baseBill = calculateTariffCost(referenceBaselineKwh, tariff).totalCostInr;
    const optBill = calculateTariffCost(referenceBaselineKwh - savedKwh, tariff).totalCostInr;
    const amountInr = Math.max(0, baseBill - optBill);
    return {
      amountInr,
      note: `Marginal progressive slab estimate against recent ${referenceBaselineKwh.toFixed(0)} kWh billing baseline${tariff.isIllustrative ? ' (illustrative tariff)' : ''}.`,
    };
  }

  const standalone = calculateTariffCost(savedKwh, tariff).energyChargeInr;
  return {
    amountInr: standalone,
    note: `Simplified progressive slab estimate (no suitable full-bill monthly baseline available).`,
  };
}

function computePriorityScore(
  baseUtility: number,
  confidence: RecommendationConfidence,
  difficulty: RecommendationDifficulty,
  savedKwh: number | null
): number {
  const impactBoost =
    savedKwh !== null && savedKwh > 0 ? Math.min(26, Math.log10(savedKwh + 1) * 11) : 0;
  const raw = baseUtility * CONFIDENCE_WEIGHT[confidence] + impactBoost + DIFFICULTY_BONUS[difficulty];
  return Math.round(Math.max(1, Math.min(99, raw)) * 10) / 10;
}

function formatMonthRange(start: string, end: string): string {
  if (start.slice(0, 7) === end.slice(0, 7)) return start.slice(0, 7);
  return `${start} to ${end}`;
}

function computeApplianceActiveMonthlyKwh(item: ApplianceItem): number {
  return (
    (item.quantity * item.powerWatts * item.hoursPerDay * item.daysPerMonth * item.dutyCycle) / 1000
  );
}

function computeApplianceStandbyMonthlyKwh(item: ApplianceItem): number {
  return (item.quantity * item.standbyWatts * item.standbyHoursPerDay * item.daysPerMonth) / 1000;
}

/**
 * Generates deterministic, evidence-backed conservation recommendations strictly from
 * recorded usage, anomaly checks, trends, appliance inventory, operating schedules,
 * and saved virtual auditor scenarios.
 *
 * Never invents readings, savings, or definitive causes for anomalies.
 */
export function generateDeterministicRecommendations(
  bundle: WorkspaceBundle,
  anomalies: AnomalyEvaluation[],
  overlapAudit: DatasetOverlapAudit
): DeterministicRecommendation[] {
  const recs: DeterministicRecommendation[] = [];
  const orderedAsc = sortRecordsChronologically(bundle.records, 'asc');
  const latestRecord = orderedAsc.length > 0 ? orderedAsc[orderedAsc.length - 1] : null;
  const referenceBaselineKwh =
    latestRecord && latestRecord.consumptionKwh > 0 ? latestRecord.consumptionKwh : null;

  const existingLinkedScenarioIds = new Set(
    bundle.actions
      .filter((a) => a.linkedScenarioId)
      .map((a) => a.linkedScenarioId as string)
  );

  // 1. Open or flagged higher-than-expected anomalies (never invent root causes)
  const openHighAnomalies = anomalies
    .filter((a) => a.classification === 'higher_than_expected' && a.reviewStatus === 'open')
    .sort((a, b) => (b.deviationPercent ?? 0) - (a.deviationPercent ?? 0));

  for (const anom of openHighAnomalies.slice(0, 2)) {
    const label = formatMonthRange(anom.periodStart, anom.periodEnd);
    const devText =
      anom.deviationPercent !== null
        ? `${anom.deviationPercent.toFixed(1)}% above`
        : 'above';
    const medianText =
      anom.baselineMedianDailyKwh !== null
        ? `${anom.baselineMedianDailyKwh.toFixed(1)} kWh/day`
        : 'prior baseline';

    const evidence: string[] = [
      `Recorded ${anom.consumptionKwh.toFixed(1)} kWh across ${anom.days} days (${anom.averageDailyKwh.toFixed(1)} kWh/day).`,
      `Statistical check (${anom.comparableCount} comparable prior periods): ${devText} preceding median of ${medianText}.`,
    ];
    if (anom.modifiedZScore !== null) {
      evidence.push(`Modified z-score: ${anom.modifiedZScore.toFixed(2)}.`);
    }

    const confidence: RecommendationConfidence =
      anom.comparableCount >= 5 ? 'high' : 'medium';

    recs.push({
      key: `anomaly_${sanitizeKeyPart(anom.usageRecordId)}`,
      category: 'anomaly_review',
      title: `Investigate elevated usage in ${label}`,
      summary: `Daily electricity use averaged ${anom.averageDailyKwh.toFixed(1)} kWh/day (${devText} the ${medianText} baseline). No root cause is assumed automatically.`,
      practicalAction:
        'Check the original utility bill dates, note any unusually warm weather, extra occupancy, events, or equipment left running longer, and record an investigation note under Energy analysis.',
      evidence,
      limitations:
        'Statistical comparison flags variation from prior recorded periods only; it cannot determine cause without operational context or physical verification.',
      difficulty: 'low',
      confidence,
      priorityScore: computePriorityScore(64, confidence, 'low', null),
      estimatedMonthlySavingKwh: null,
      estimatedMonthlySavingInr: null,
      estimatedMonthlySavingKgCo2e: null,
      impactBasis: 'not_calculable',
      impactNote: 'Savings are not estimated until the reason for the higher billing period is confirmed.',
      linkedScenarioId: null,
      linkedApplianceId: null,
      linkedRecordId: anom.usageRecordId,
    });
  }

  // 2. Recent upward consumption trend across latest comparable periods
  if (orderedAsc.length >= 2) {
    const prev = orderedAsc[orderedAsc.length - 2];
    const curr = orderedAsc[orderedAsc.length - 1];
    const cmp = compareRecordsNormalized(curr, prev);
    if (
      cmp.comparable &&
      cmp.dailyDeltaPercent !== null &&
      cmp.dailyDeltaPercent >= 8
    ) {
      const currLabel = formatMonthRange(curr.periodStart, curr.periodEnd);
      const prevLabel = formatMonthRange(prev.periodStart, prev.periodEnd);
      const isAlreadyFlagged = openHighAnomalies.some((a) => a.usageRecordId === curr.id);
      if (!isAlreadyFlagged) {
        const confidence: RecommendationConfidence =
          cmp.dailyDeltaPercent >= 15 ? 'medium' : 'low';
        recs.push({
          key: `trend_up_${sanitizeKeyPart(curr.id)}`,
          category: 'trend_watch',
          title: `Review ${cmp.dailyDeltaPercent.toFixed(1)}% daily increase in ${currLabel}`,
          summary: `Average daily usage rose from ${cmp.previousDailyKwh.toFixed(1)} kWh/day (${prevLabel}) to ${cmp.currentDailyKwh.toFixed(1)} kWh/day (${currLabel}).`,
          practicalAction:
            'Compare operating hours, cooling settings, and occupancy between these two billing periods, and test targeted reductions in the Virtual auditor.',
          evidence: [
            `${prevLabel}: ${prev.consumptionKwh.toFixed(1)} kWh (${cmp.previousDailyKwh.toFixed(1)} kWh/day over ${cmp.previousDays} days).`,
            `${currLabel}: ${curr.consumptionKwh.toFixed(1)} kWh (${cmp.currentDailyKwh.toFixed(1)} kWh/day over ${cmp.currentDays} days).`,
            cmp.note,
          ],
          limitations:
            'Two consecutive periods reflect short-term movement and commonly include normal seasonal changes.',
          difficulty: 'low',
          confidence,
          priorityScore: computePriorityScore(50, confidence, 'low', null),
          estimatedMonthlySavingKwh: null,
          estimatedMonthlySavingInr: null,
          estimatedMonthlySavingKgCo2e: null,
          impactBasis: 'not_calculable',
          impactNote: 'Short-term trend changes do not imply guaranteed savings without an intervention test.',
          linkedScenarioId: null,
          linkedApplianceId: null,
          linkedRecordId: curr.id,
        });
      }
    }
  }

  // 3. Saved Virtual Auditor scenarios with meaningful simulated savings not yet added as actions
  const actionableScenarios = [...bundle.scenarios]
    .filter((s) => s.summarySnapshot.savedKwh > 0 && !existingLinkedScenarioIds.has(s.id))
    .sort((a, b) => b.summarySnapshot.savedKwh - a.summarySnapshot.savedKwh);

  for (const scenario of actionableScenarios.slice(0, 2)) {
    const snap = scenario.summarySnapshot;
    const activeCount = scenario.applianceSnapshots.filter((a) => a.enabled).length;
    const confidence: RecommendationConfidence = snap.isSimplifiedEstimate ? 'medium' : 'high';
    const hasReplacement = scenario.applianceSnapshots.some(
      (a) => a.enabled && a.replacementWatts !== null && a.replacementWatts < a.powerWatts
    );
    const difficulty: RecommendationDifficulty = hasReplacement ? 'medium' : 'low';

    recs.push({
      key: `scenario_${sanitizeKeyPart(scenario.id)}`,
      category: 'saved_scenario',
      title: `Put saved scenario “${scenario.name}” into action`,
      summary: `Your saved simulation estimates ${snap.savedKwh.toFixed(1)} kWh/month (${snap.reductionPercent.toFixed(1)}%) lower appliance usage across ${activeCount} modeled group${activeCount === 1 ? '' : 's'}.`,
      practicalAction:
        'Save this scenario as a tracked action, assign a target date, and monitor subsequent recorded electricity bills to see observed changes.',
      evidence: [
        `Simulated baseline: ${snap.baselineKwh.toFixed(1)} kWh/month → optimized: ${snap.optimizedKwh.toFixed(1)} kWh/month.`,
        `Simulated financial impact: ₹${snap.savedCostInr.toFixed(2)}/month (${snap.costMethod.replace(/_/g, ' ')}).`,
        `Estimated avoided emissions: ${snap.savedEmissionsKgCo2e.toFixed(1)} kg CO₂e/month (${scenario.emissionFactorSnapshot.provenanceStatus} factor).`,
      ],
      limitations: snap.isSimplifiedEstimate
        ? 'Simulated appliance estimate using a simplified progressive tariff approximation; actual bills depend on total site usage and compliance.'
        : 'Simulated appliance estimate based on entered wattages, duty cycles, and hours — distinct from recorded utility meter measurements.',
      difficulty,
      confidence,
      priorityScore: computePriorityScore(60, confidence, difficulty, snap.savedKwh),
      estimatedMonthlySavingKwh: snap.savedKwh,
      estimatedMonthlySavingInr: snap.savedCostInr,
      estimatedMonthlySavingKgCo2e: snap.savedEmissionsKgCo2e,
      impactBasis: 'simulated_scenario',
      impactNote: 'Calculated from your saved Virtual auditor assumption snapshot (simulated, not observed).',
      linkedScenarioId: scenario.id,
      linkedApplianceId: null,
      linkedRecordId: null,
    });
  }

  // 4. Standby / phantom power reduction opportunities in appliance inventory
  const standbyCandidates = bundle.appliances
    .map((item) => ({ item, standbyKwh: computeApplianceStandbyMonthlyKwh(item) }))
    .filter((x) => x.standbyKwh >= 3)
    .sort((a, b) => b.standbyKwh - a.standbyKwh);

  if (standbyCandidates.length > 0) {
    const top = standbyCandidates[0];
    const costEst = estimateMarginalSavingInr(top.standbyKwh, bundle.tariff, referenceBaselineKwh);
    const carbonEst = calculateCarbonEmissions(top.standbyKwh, bundle.emissionFactor);

    recs.push({
      key: `standby_${sanitizeKeyPart(top.item.id)}`,
      category: 'standby_reduction',
      title: `Switch off standby draw on ${top.item.name}`,
      summary: `${top.item.quantity} unit${top.item.quantity === 1 ? '' : 's'} at ${top.item.standbyWatts} W standby for ${top.item.standbyHoursPerDay} h/day draw an estimated ${top.standbyKwh.toFixed(1)} kWh/month while idle.`,
      practicalAction:
        'Turn off wall switches or power strips after operating hours so equipment does not remain in standby overnight.',
      evidence: [
        `Formula: ${top.item.quantity} × ${top.item.standbyWatts} W × ${top.item.standbyHoursPerDay} h/day × ${top.item.daysPerMonth} days ÷ 1,000 = ${top.standbyKwh.toFixed(2)} kWh/month.`,
        costEst.note,
      ],
      limitations:
        'Assumes entered standby wattage and complete switch-off during idle hours; some shared electronics may need partial uptime.',
      difficulty: 'low',
      confidence: 'medium',
      priorityScore: computePriorityScore(52, 'medium', 'low', top.standbyKwh),
      estimatedMonthlySavingKwh: top.standbyKwh,
      estimatedMonthlySavingInr: costEst.amountInr,
      estimatedMonthlySavingKgCo2e: carbonEst.emissionsKgCo2e,
      impactBasis: 'appliance_estimate',
      impactNote: 'Deterministic appliance estimate if standby hours are eliminated completely.',
      linkedScenarioId: null,
      linkedApplianceId: top.item.id,
      linkedRecordId: null,
    });
  }

  // 5. Efficient replacement opportunities mapped to curated preset wattages (never invented)
  const allPresets = [...ALL_APPLIANCE_PRESETS.school, ...ALL_APPLIANCE_PRESETS.household];
  const presetByKey = new Map(allPresets.map((p) => [p.key, p]));

  const replacementCandidates = bundle.appliances
    .map((item) => {
      const preset = item.sourcePresetKey ? presetByKey.get(item.sourcePresetKey) : undefined;
      if (
        !preset?.suggestedReplacementWatts ||
        preset.suggestedReplacementWatts >= item.powerWatts
      ) {
        return null;
      }
      const baseKwh = computeApplianceActiveMonthlyKwh(item);
      const optKwh =
        (item.quantity *
          preset.suggestedReplacementWatts *
          item.hoursPerDay *
          item.daysPerMonth *
          item.dutyCycle) /
        1000;
      const savedKwh = Math.max(0, baseKwh - optKwh);
      if (savedKwh < 5) return null;
      return {
        item,
        replacementWatts: preset.suggestedReplacementWatts,
        replacementLabel: preset.suggestedReplacementLabel ?? `${preset.suggestedReplacementWatts} W alternative`,
        savedKwh,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.savedKwh - a.savedKwh);

  if (replacementCandidates.length > 0) {
    const top = replacementCandidates[0];
    const costEst = estimateMarginalSavingInr(top.savedKwh, bundle.tariff, referenceBaselineKwh);
    const carbonEst = calculateCarbonEmissions(top.savedKwh, bundle.emissionFactor);
    const difficulty: RecommendationDifficulty =
      top.item.category === 'cooling' && top.item.powerWatts >= 800 ? 'high' : 'medium';

    recs.push({
      key: `replace_${sanitizeKeyPart(top.item.id)}`,
      category: 'efficient_replacement',
      title: `Evaluate upgrading ${top.item.name} to ${top.replacementLabel}`,
      summary: `Lowering active wattage from ${top.item.powerWatts} W to ${top.replacementWatts} W across ${top.item.quantity} unit${top.item.quantity === 1 ? '' : 's'} could reduce estimated demand by ${top.savedKwh.toFixed(1)} kWh/month.`,
      practicalAction:
        'Test a phased replacement in the Virtual auditor and compare equipment purchase cost against expected bill savings during scheduled maintenance.',
      evidence: [
        `Entered inventory: ${top.item.quantity} × ${top.item.powerWatts} W, ${top.item.hoursPerDay} h/day, ${top.item.daysPerMonth} days/month, ${(top.item.dutyCycle * 100).toFixed(0)}% duty cycle.`,
        `Reference preset comparison: ${top.replacementLabel} saves ${top.savedKwh.toFixed(1)} kWh/month at identical runtime.`,
        costEst.note,
      ],
      limitations:
        'Does not include upfront capital cost or payback period. Preset replacement wattages are illustrative typical figures — verify product labels before purchasing.',
      difficulty,
      confidence: 'medium',
      priorityScore: computePriorityScore(48, 'medium', difficulty, top.savedKwh),
      estimatedMonthlySavingKwh: top.savedKwh,
      estimatedMonthlySavingInr: costEst.amountInr,
      estimatedMonthlySavingKgCo2e: carbonEst.emissionsKgCo2e,
      impactBasis: 'appliance_estimate',
      impactNote: 'Illustrative equipment replacement estimate — simulated, not observed.',
      linkedScenarioId: null,
      linkedApplianceId: top.item.id,
      linkedRecordId: null,
    });
  }

  // 6. Runtime optimization for highest active non-24h refrigeration load (conservative 1 hour/day estimate)
  const runtimeCandidates = bundle.appliances
    .filter((item) => item.category !== 'refrigeration' && item.hoursPerDay >= 2 && item.quantity > 0 && item.powerWatts > 0)
    .map((item) => {
      const reductionHours = Math.min(1, item.hoursPerDay * 0.25);
      const savedKwh =
        (item.quantity * item.powerWatts * reductionHours * item.daysPerMonth * item.dutyCycle) /
        1000;
      return { item, reductionHours, savedKwh };
    })
    .filter((x) => x.savedKwh >= 5)
    .sort((a, b) => b.savedKwh - a.savedKwh);

  if (runtimeCandidates.length > 0) {
    const top = runtimeCandidates[0];
    const costEst = estimateMarginalSavingInr(top.savedKwh, bundle.tariff, referenceBaselineKwh);
    const carbonEst = calculateCarbonEmissions(top.savedKwh, bundle.emissionFactor);
    const hoursLabel =
      top.reductionHours === 1
        ? '1 hour/day'
        : `${Math.round(top.reductionHours * 60)} minutes/day`;

    recs.push({
      key: `runtime_${sanitizeKeyPart(top.item.id)}`,
      category: 'runtime_optimization',
      title: `Trim daily runtime on ${top.item.name} by ${hoursLabel}`,
      summary: `As a major discretionary load, trimming ${hoursLabel} (from ${top.item.hoursPerDay} h/day) reduces estimated demand by ${top.savedKwh.toFixed(1)} kWh/month with zero equipment spend.`,
      practicalAction:
        'Switch off during unoccupied breaks, vacant rooms, or milder morning hours, and fine-tune the exact schedule in the Virtual auditor.',
      evidence: [
        `Active load baseline: ${computeApplianceActiveMonthlyKwh(top.item).toFixed(1)} kWh/month across ${top.item.quantity} unit${top.item.quantity === 1 ? '' : 's'}.`,
        `Conservative ${hoursLabel} reduction saves ${top.savedKwh.toFixed(1)} kWh/month at ${(top.item.dutyCycle * 100).toFixed(0)}% duty cycle.`,
        costEst.note,
      ],
      limitations:
        'Assumes safe, comfortable occupancy windows exist to trim runtime. Savings scale linearly only if actual hours match entered assumptions.',
      difficulty: 'low',
      confidence: 'medium',
      priorityScore: computePriorityScore(51, 'medium', 'low', top.savedKwh),
      estimatedMonthlySavingKwh: top.savedKwh,
      estimatedMonthlySavingInr: costEst.amountInr,
      estimatedMonthlySavingKgCo2e: carbonEst.emissionsKgCo2e,
      impactBasis: 'appliance_estimate',
      impactNote: 'Conservative behavioral reduction estimate — test in Virtual auditor before setting a goal.',
      linkedScenarioId: null,
      linkedApplianceId: top.item.id,
      linkedRecordId: null,
    });
  }

  // 7. Data quality & provenance recommendations
  if (overlapAudit.hasDuplicates || overlapAudit.hasOverlaps) {
    const pairCount = overlapAudit.duplicatePairs.length + overlapAudit.overlapPairs.length;
    recs.push({
      key: 'data_quality_overlaps',
      category: 'data_quality',
      title: `Resolve ${pairCount} overlapping or duplicate billing period${pairCount === 1 ? '' : 's'}`,
      summary:
        'Additive consumption totals are withheld while overlapping billing periods remain in your history to avoid double counting.',
      practicalAction:
        'Open Energy analysis → Records, compare flagged date ranges against your utility bills, and edit or delete duplicate entries.',
      evidence: [
        `Detected ${overlapAudit.duplicatePairs.length} exact duplicate pair(s) and ${overlapAudit.overlapPairs.length} partial overlap(s).`,
        `${overlapAudit.affectedRecordIds.length} record(s) affected.`,
      ],
      limitations: 'Resolving overlapping entries improves reporting accuracy and does not directly lower electricity consumption.',
      difficulty: 'low',
      confidence: 'high',
      priorityScore: computePriorityScore(68, 'high', 'low', null),
      estimatedMonthlySavingKwh: null,
      estimatedMonthlySavingInr: null,
      estimatedMonthlySavingKgCo2e: null,
      impactBasis: 'not_calculable',
      impactNote: 'Data-quality action — no direct kWh reduction.',
      linkedScenarioId: null,
      linkedApplianceId: null,
      linkedRecordId: overlapAudit.affectedRecordIds[0] ?? null,
    });
  }

  if (bundle.records.length < 4) {
    recs.push({
      key: 'data_quality_history',
      category: 'data_quality',
      title: 'Add at least 4 comparable electricity bills to unlock anomaly detection',
      summary: `Your workspace currently has ${bundle.records.length} recorded period${bundle.records.length === 1 ? '' : 's'}. WattWise requires at least 3 preceding comparable periods before flagging an anomaly.`,
      practicalAction:
        'Enter prior monthly bills manually or import a CSV template under Energy analysis → Records.',
      evidence: [
        `Current record count: ${bundle.records.length} (minimum 4 records needed to evaluate the newest against 3 prior periods).`,
      ],
      limitations: 'Anomaly detection compares periods of similar length (within a 1.35× day-count ratio).',
      difficulty: 'low',
      confidence: 'high',
      priorityScore: computePriorityScore(42, 'high', 'low', null),
      estimatedMonthlySavingKwh: null,
      estimatedMonthlySavingInr: null,
      estimatedMonthlySavingKgCo2e: null,
      impactBasis: 'not_calculable',
      impactNote: 'Improves analytical coverage — no direct kWh reduction.',
      linkedScenarioId: null,
      linkedApplianceId: null,
      linkedRecordId: null,
    });
  }

  if (bundle.tariff.isIllustrative || bundle.emissionFactor.provenanceStatus === 'illustrative') {
    const items: string[] = [];
    if (bundle.tariff.isIllustrative) items.push('electricity tariff');
    if (bundle.emissionFactor.provenanceStatus === 'illustrative') items.push('grid emission factor');
    recs.push({
      key: 'data_quality_provenance',
      category: 'data_quality',
      title: `Verify your ${items.join(' and ')} in Settings`,
      summary: `Your workspace currently uses an illustrative ${items.join(' and ')}. Updating them with your actual utility schedule improves financial and carbon accuracy.`,
      practicalAction:
        'Open Settings to enter your utility tariff slabs or flat rate and cite an official emission factor source before external reporting.',
      evidence: [
        ...(bundle.tariff.isIllustrative
          ? [`Tariff “${bundle.tariff.name}” is marked illustrative (₹${bundle.tariff.flatRatePerKwh.toFixed(2)}/kWh flat fallback).`]
          : []),
        ...(bundle.emissionFactor.provenanceStatus === 'illustrative'
          ? [`Emission factor (${bundle.emissionFactor.valueKgCo2ePerKwh} ${bundle.emissionFactor.unit}) is marked illustrative.`]
          : []),
      ],
      limitations: 'Updating settings changes cost and CO₂e calculations, not metered kWh.',
      difficulty: 'low',
      confidence: 'high',
      priorityScore: computePriorityScore(34, 'high', 'low', null),
      estimatedMonthlySavingKwh: null,
      estimatedMonthlySavingInr: null,
      estimatedMonthlySavingKgCo2e: null,
      impactBasis: 'not_calculable',
      impactNote: 'Improves reporting accuracy — no direct kWh reduction.',
      linkedScenarioId: null,
      linkedApplianceId: null,
      linkedRecordId: null,
    });
  }

  if (bundle.profile.operatingDaysPerWeek === null || !bundle.profile.scheduleNotes) {
    const missingDesc =
      bundle.profile.operatingDaysPerWeek === null
        ? 'operating days per week and schedule notes'
        : 'operating schedule notes';
    const avgDailyNote = latestRecord
      ? `Latest period averaged ${calculateAverageDailyUsage(latestRecord.consumptionKwh, latestRecord.periodStart, latestRecord.periodEnd).averageDailyKwh.toFixed(1)} kWh/day.`
      : 'No electricity records logged yet.';

    recs.push({
      key: 'data_quality_schedule',
      category: 'data_quality',
      title: `Record ${missingDesc} for clearer context`,
      summary:
        'Documenting active operating hours, exam weeks, or vacation closures helps distinguish planned schedule changes from unexpected electricity spikes.',
      practicalAction:
        'Add typical operating days and holiday notes in Settings under Workspace profile.',
      evidence: [avgDailyNote],
      limitations: 'Contextual metadata aids human interpretation and is never used to alter metered totals.',
      difficulty: 'low',
      confidence: 'low',
      priorityScore: computePriorityScore(24, 'low', 'low', null),
      estimatedMonthlySavingKwh: null,
      estimatedMonthlySavingInr: null,
      estimatedMonthlySavingKgCo2e: null,
      impactBasis: 'not_calculable',
      impactNote: 'Documentation aid — no direct kWh reduction.',
      linkedScenarioId: null,
      linkedApplianceId: null,
      linkedRecordId: null,
    });
  }

  // Deterministic descending sort: priorityScore → estimatedMonthlySavingKwh → key
  return recs.sort((a, b) => {
    if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
    const aSave = a.estimatedMonthlySavingKwh ?? -1;
    const bSave = b.estimatedMonthlySavingKwh ?? -1;
    if (bSave !== aSave) return bSave - aSave;
    return a.key.localeCompare(b.key);
  });
}
