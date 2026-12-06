import { calculateCarbonEmissions } from './carbon.js';
import { calculateInclusiveDays } from './normalization.js';
import { calculateTariffCost } from './tariff.js';
import type {
  ApplianceIntervention,
  ApplianceItem,
  ApplianceItemInput,
  ApplianceSimulationResult,
  EmissionFactor,
  MultiApplianceSimulationResult,
  MultiApplianceValidationError,
  ScenarioApplianceSnapshot,
  ScenarioCostMethod,
  ScenarioEmissionFactorSnapshot,
  ScenarioSummarySnapshot,
  ScenarioTariffSnapshot,
  ScenarioWorkspaceBaselineSnapshot,
  TariffConfig,
  UsageRecord,
} from '../types/energy.js';

const MAX_QUANTITY = 100_000;
const MAX_POWER_WATTS = 1_000_000;
const MAX_STANDBY_WATTS = 10_000;
const MAX_HOURS_PER_DAY = 24;
const MAX_DAYS_PER_MONTH = 31;
const MIN_MONTHLY_COMPARABLE_DAYS = 25;
const MAX_MONTHLY_COMPARABLE_DAYS = 35;
const DURATION_EPSILON = 1e-9;

function isFiniteNonNegative(val: number): boolean {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0;
}

export interface ApplianceFieldErrors {
  name?: string;
  quantity?: string;
  powerWatts?: string;
  hoursPerDay?: string;
  daysPerMonth?: string;
  dutyCycle?: string;
  standbyWatts?: string;
  standbyHoursPerDay?: string;
}

/**
 * Validates a single appliance's physical parameters, including duty cycle (0 < d <= 1)
 * and the strict 24-hour daily duration invariant (active hours + standby hours <= 24).
 */
export function validateAuditorAppliance(
  input: Pick<
    ApplianceItemInput,
    | 'name'
    | 'quantity'
    | 'powerWatts'
    | 'hoursPerDay'
    | 'daysPerMonth'
    | 'dutyCycle'
    | 'standbyWatts'
    | 'standbyHoursPerDay'
  >
): { valid: boolean; errors: ApplianceFieldErrors } {
  const errors: ApplianceFieldErrors = {};

  if (!input.name || input.name.trim().length === 0) {
    errors.name = 'Enter an appliance name.';
  } else if (input.name.trim().length > 120) {
    errors.name = 'Appliance name cannot exceed 120 characters.';
  }

  if (
    !isFiniteNonNegative(input.quantity) ||
    !Number.isInteger(input.quantity) ||
    input.quantity > MAX_QUANTITY
  ) {
    errors.quantity = `Quantity must be a whole number between 0 and ${MAX_QUANTITY.toLocaleString('en-IN')}.`;
  }

  if (!isFiniteNonNegative(input.powerWatts) || input.powerWatts > MAX_POWER_WATTS) {
    errors.powerWatts = 'Active power must be between 0 and 1,000,000 W.';
  }

  if (!isFiniteNonNegative(input.hoursPerDay) || input.hoursPerDay > MAX_HOURS_PER_DAY) {
    errors.hoursPerDay = 'Daily active runtime must be between 0 and 24 hours.';
  }

  if (
    !isFiniteNonNegative(input.daysPerMonth) ||
    !Number.isInteger(input.daysPerMonth) ||
    input.daysPerMonth > MAX_DAYS_PER_MONTH
  ) {
    errors.daysPerMonth = 'Operating days must be a whole number between 0 and 31.';
  }

  if (
    typeof input.dutyCycle !== 'number' ||
    !Number.isFinite(input.dutyCycle) ||
    input.dutyCycle <= 0 ||
    input.dutyCycle > 1
  ) {
    errors.dutyCycle = 'Duty cycle must be greater than 0% and at most 100%.';
  }

  if (!isFiniteNonNegative(input.standbyWatts) || input.standbyWatts > MAX_STANDBY_WATTS) {
    errors.standbyWatts = 'Standby power must be between 0 and 10,000 W.';
  }

  if (
    !isFiniteNonNegative(input.standbyHoursPerDay) ||
    input.standbyHoursPerDay > MAX_HOURS_PER_DAY
  ) {
    errors.standbyHoursPerDay = 'Daily standby hours must be between 0 and 24 hours.';
  }

  if (
    isFiniteNonNegative(input.hoursPerDay) &&
    isFiniteNonNegative(input.standbyHoursPerDay) &&
    input.hoursPerDay + input.standbyHoursPerDay > MAX_HOURS_PER_DAY + DURATION_EPSILON
  ) {
    errors.standbyHoursPerDay = `Active (${input.hoursPerDay} h) + standby (${input.standbyHoursPerDay} h) cannot exceed 24 hours per day.`;
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

/**
 * Validates conservation intervention values against an appliance's baseline parameters.
 */
export function validateApplianceIntervention(
  appliance: Pick<
    ScenarioApplianceSnapshot,
    'applianceId' | 'powerWatts' | 'hoursPerDay' | 'standbyWatts' | 'standbyHoursPerDay'
  >,
  intervention: Pick<
    ScenarioApplianceSnapshot,
    | 'runtimeReductionHoursPerDay'
    | 'replacementWatts'
    | 'standbyReductionHoursPerDay'
    | 'replacementStandbyWatts'
  >
): MultiApplianceValidationError[] {
  const errors: MultiApplianceValidationError[] = [];

  if (!isFiniteNonNegative(intervention.runtimeReductionHoursPerDay)) {
    errors.push({
      applianceId: appliance.applianceId,
      field: 'runtimeReductionHoursPerDay',
      message: 'Runtime reduction must be 0 hours or greater.',
    });
  } else if (
    isFiniteNonNegative(appliance.hoursPerDay) &&
    intervention.runtimeReductionHoursPerDay > appliance.hoursPerDay + DURATION_EPSILON
  ) {
    errors.push({
      applianceId: appliance.applianceId,
      field: 'runtimeReductionHoursPerDay',
      message: 'Runtime reduction cannot exceed daily active runtime.',
    });
  }

  if (intervention.replacementWatts !== null) {
    if (!isFiniteNonNegative(intervention.replacementWatts)) {
      errors.push({
        applianceId: appliance.applianceId,
        field: 'replacementWatts',
        message: 'Replacement wattage must be 0 W or greater.',
      });
    } else if (
      isFiniteNonNegative(appliance.powerWatts) &&
      intervention.replacementWatts > appliance.powerWatts + DURATION_EPSILON
    ) {
      errors.push({
        applianceId: appliance.applianceId,
        field: 'replacementWatts',
        message: 'Replacement wattage cannot exceed baseline active power.',
      });
    }
  }

  if (!isFiniteNonNegative(intervention.standbyReductionHoursPerDay)) {
    errors.push({
      applianceId: appliance.applianceId,
      field: 'standbyReductionHoursPerDay',
      message: 'Standby reduction must be 0 hours or greater.',
    });
  } else if (
    isFiniteNonNegative(appliance.standbyHoursPerDay) &&
    intervention.standbyReductionHoursPerDay > appliance.standbyHoursPerDay + DURATION_EPSILON
  ) {
    errors.push({
      applianceId: appliance.applianceId,
      field: 'standbyReductionHoursPerDay',
      message: 'Standby reduction cannot exceed daily standby hours.',
    });
  }

  if (intervention.replacementStandbyWatts !== null) {
    if (!isFiniteNonNegative(intervention.replacementStandbyWatts)) {
      errors.push({
        applianceId: appliance.applianceId,
        field: 'replacementStandbyWatts',
        message: 'Replacement standby wattage must be 0 W or greater.',
      });
    } else if (
      isFiniteNonNegative(appliance.standbyWatts) &&
      intervention.replacementStandbyWatts > appliance.standbyWatts + DURATION_EPSILON
    ) {
      errors.push({
        applianceId: appliance.applianceId,
        field: 'replacementStandbyWatts',
        message: 'Replacement standby wattage cannot exceed baseline standby power.',
      });
    }
  }

  return errors;
}

/**
 * Pure deterministic baseline consumption calculation for a single appliance.
 * Duty cycle is applied ONLY to active draw (never to standby draw).
 */
export function calculateApplianceBaselineKwh(
  appliance: Pick<
    ApplianceItemInput,
    | 'quantity'
    | 'powerWatts'
    | 'hoursPerDay'
    | 'daysPerMonth'
    | 'dutyCycle'
    | 'standbyWatts'
    | 'standbyHoursPerDay'
  >
): { activeBaselineKwh: number; standbyBaselineKwh: number; totalBaselineKwh: number } {
  const check = validateAuditorAppliance({ name: 'check', ...appliance });
  if (!check.valid) {
    throw new RangeError(Object.values(check.errors).join(' '));
  }

  const activeBaselineKwh =
    (appliance.quantity *
      appliance.powerWatts *
      appliance.dutyCycle *
      appliance.hoursPerDay *
      appliance.daysPerMonth) /
    1000;

  const standbyBaselineKwh =
    (appliance.quantity *
      appliance.standbyWatts *
      appliance.standbyHoursPerDay *
      appliance.daysPerMonth) /
    1000;

  return {
    activeBaselineKwh,
    standbyBaselineKwh,
    totalBaselineKwh: activeBaselineKwh + standbyBaselineKwh,
  };
}

/**
 * Evaluates a single appliance under runtime reduction, efficient replacement,
 * standby reduction, or combined interventions without overlapping or double-counting savings.
 */
export function calculateSingleApplianceScenario(
  snapshot: ScenarioApplianceSnapshot
): ApplianceSimulationResult {
  const { activeBaselineKwh, standbyBaselineKwh, totalBaselineKwh } =
    calculateApplianceBaselineKwh(snapshot);

  const interventionErrors = validateApplianceIntervention(snapshot, snapshot);
  if (interventionErrors.length > 0) {
    throw new RangeError(interventionErrors.map((e) => e.message).join(' '));
  }

  if (!snapshot.enabled) {
    return {
      applianceId: snapshot.applianceId,
      name: snapshot.name,
      category: snapshot.category,
      enabled: false,
      activeBaselineKwh,
      standbyBaselineKwh,
      baselineKwh: totalBaselineKwh,
      activeOptimizedKwh: activeBaselineKwh,
      standbyOptimizedKwh: standbyBaselineKwh,
      optimizedKwh: totalBaselineKwh,
      savedKwh: 0,
      reductionPercent: 0,
      attributedRuntimeSavingKwh: 0,
      attributedReplacementSavingKwh: 0,
      attributedStandbySavingKwh: 0,
      standaloneRuntimeSavingKwh: 0,
      standaloneReplacementSavingKwh: 0,
      standaloneStandbySavingKwh: 0,
      interactionOverlapKwh: 0,
      interventionTypes: [],
    };
  }

  const optWatts =
    snapshot.replacementWatts !== null ? snapshot.replacementWatts : snapshot.powerWatts;
  const optHours = Math.max(0, snapshot.hoursPerDay - snapshot.runtimeReductionHoursPerDay);

  const optStandbyWatts =
    snapshot.replacementStandbyWatts !== null
      ? snapshot.replacementStandbyWatts
      : snapshot.standbyWatts;
  const optStandbyHours = Math.max(
    0,
    snapshot.standbyHoursPerDay - snapshot.standbyReductionHoursPerDay
  );

  // Multiplicative combined active energy (prevents overlapping savings!)
  // Duty cycle is applied exactly once to active draw.
  const activeOptimizedKwh =
    (snapshot.quantity *
      optWatts *
      snapshot.dutyCycle *
      optHours *
      snapshot.daysPerMonth) /
    1000;

  // Standby energy during idle hours (never multiplied by active duty cycle)
  const standbyOptimizedKwh =
    (snapshot.quantity *
      optStandbyWatts *
      optStandbyHours *
      snapshot.daysPerMonth) /
    1000;

  const optimizedKwh = activeOptimizedKwh + standbyOptimizedKwh;
  const savedKwh = Math.max(0, totalBaselineKwh - optimizedKwh);
  const reductionPercent = totalBaselineKwh > 0 ? (savedKwh / totalBaselineKwh) * 100 : 0;

  // Standalone (isolated) savings for showing interaction overlap honestly
  const standaloneRuntimeSavingKwh =
    (snapshot.quantity *
      snapshot.powerWatts *
      snapshot.dutyCycle *
      snapshot.runtimeReductionHoursPerDay *
      snapshot.daysPerMonth) /
    1000;

  const standaloneReplacementSavingKwh =
    (snapshot.quantity *
      Math.max(0, snapshot.powerWatts - optWatts) *
      snapshot.dutyCycle *
      snapshot.hoursPerDay *
      snapshot.daysPerMonth) /
    1000;

  const standaloneStandbyHoursSavingKwh =
    (snapshot.quantity *
      snapshot.standbyWatts *
      snapshot.standbyReductionHoursPerDay *
      snapshot.daysPerMonth) /
    1000;

  const standaloneStandbyWattsSavingKwh =
    (snapshot.quantity *
      Math.max(0, snapshot.standbyWatts - optStandbyWatts) *
      snapshot.standbyHoursPerDay *
      snapshot.daysPerMonth) /
    1000;

  const standaloneStandbySavingKwh =
    standaloneStandbyHoursSavingKwh + standaloneStandbyWattsSavingKwh;

  // Exact sequential (non-overlapping) attribution summing to savedKwh:
  // 1. Runtime reduction at baseline watts
  const attributedRuntimeSavingKwh = standaloneRuntimeSavingKwh;
  // 2. Efficient replacement applied strictly to remaining optimized hours
  const attributedReplacementSavingKwh =
    (snapshot.quantity *
      Math.max(0, snapshot.powerWatts - optWatts) *
      snapshot.dutyCycle *
      optHours *
      snapshot.daysPerMonth) /
    1000;
  // 3. Combined standby saving (hours + watts without double-counting)
  const attributedStandbySavingKwh = Math.max(0, standbyBaselineKwh - standbyOptimizedKwh);

  const naiveSum =
    standaloneRuntimeSavingKwh + standaloneReplacementSavingKwh + standaloneStandbySavingKwh;
  const interactionOverlapKwh = Math.max(0, naiveSum - savedKwh);

  const interventionTypes: Array<'runtime' | 'replacement' | 'standby'> = [];
  if (snapshot.runtimeReductionHoursPerDay > 0) interventionTypes.push('runtime');
  if (snapshot.replacementWatts !== null && snapshot.replacementWatts < snapshot.powerWatts) {
    interventionTypes.push('replacement');
  }
  if (
    snapshot.standbyReductionHoursPerDay > 0 ||
    (snapshot.replacementStandbyWatts !== null &&
      snapshot.replacementStandbyWatts < snapshot.standbyWatts)
  ) {
    interventionTypes.push('standby');
  }

  return {
    applianceId: snapshot.applianceId,
    name: snapshot.name,
    category: snapshot.category,
    enabled: true,
    activeBaselineKwh,
    standbyBaselineKwh,
    baselineKwh: totalBaselineKwh,
    activeOptimizedKwh,
    standbyOptimizedKwh,
    optimizedKwh,
    savedKwh,
    reductionPercent,
    attributedRuntimeSavingKwh,
    attributedReplacementSavingKwh,
    attributedStandbySavingKwh,
    standaloneRuntimeSavingKwh,
    standaloneReplacementSavingKwh,
    standaloneStandbySavingKwh,
    interactionOverlapKwh,
    interventionTypes,
  };
}

/**
 * Selects the most recent monthly-comparable (25–35 inclusive days) workspace usage record
 * as a complete-bill baseline for progressive slab tariff savings evaluation.
 */
export function resolveWorkspaceMonthlyBaseline(
  records: UsageRecord[],
  isSyntheticDemo: boolean
): ScenarioWorkspaceBaselineSnapshot {
  const monthlyRecords = records
    .filter((rec) => {
      if (!Number.isFinite(rec.consumptionKwh) || rec.consumptionKwh <= 0) return false;
      try {
        const days = calculateInclusiveDays(rec.periodStart, rec.periodEnd);
        return days >= MIN_MONTHLY_COMPARABLE_DAYS && days <= MAX_MONTHLY_COMPARABLE_DAYS;
      } catch {
        return false;
      }
    })
    .sort((a, b) => a.periodEnd.localeCompare(b.periodEnd) || a.periodStart.localeCompare(b.periodStart));

  if (monthlyRecords.length === 0) {
    return {
      kwh: null,
      sourceLabel: null,
      periodStart: null,
      periodEnd: null,
      isSynthetic: isSyntheticDemo,
    };
  }

  const latest = monthlyRecords[monthlyRecords.length - 1];
  return {
    kwh: latest.consumptionKwh,
    sourceLabel: isSyntheticDemo
      ? `Latest synthetic demo bill (${latest.periodStart} to ${latest.periodEnd})`
      : `Latest recorded monthly bill (${latest.periodStart} to ${latest.periodEnd})`,
    periodStart: latest.periodStart,
    periodEnd: latest.periodEnd,
    isSynthetic: Boolean(latest.isSynthetic || isSyntheticDemo),
  };
}

export function createTariffSnapshot(tariff: TariffConfig): ScenarioTariffSnapshot {
  return {
    name: tariff.name,
    tariffType: tariff.tariffType,
    flatRatePerKwh: tariff.flatRatePerKwh,
    fixedChargeInr: tariff.fixedChargeInr,
    isIllustrative: tariff.isIllustrative,
    slabs: tariff.slabs
      .slice(0, 20)
      .sort((a, b) => a.slabOrder - b.slabOrder)
      .map((s, idx) => ({
        slabOrder: idx,
        minKwh: s.minKwh,
        maxKwh: s.maxKwh,
        ratePerKwh: s.ratePerKwh,
      })),
  };
}

export function createEmissionFactorSnapshot(
  factor: EmissionFactor
): ScenarioEmissionFactorSnapshot {
  return {
    valueKgCo2ePerKwh: factor.valueKgCo2ePerKwh,
    unit: factor.unit,
    region: factor.region,
    referenceYear: factor.referenceYear,
    sourceName: factor.sourceName,
    sourceUrl: factor.sourceUrl,
    provenanceStatus: factor.provenanceStatus,
  };
}

export function mergeAppliancesWithInterventions(
  appliances: ApplianceItem[],
  interventions: Record<string, ApplianceIntervention>
): ScenarioApplianceSnapshot[] {
  return appliances.map((app) => {
    const iv = interventions[app.id];
    return {
      applianceId: app.id,
      name: app.name,
      category: app.category,
      quantity: app.quantity,
      powerWatts: app.powerWatts,
      hoursPerDay: app.hoursPerDay,
      daysPerMonth: app.daysPerMonth,
      dutyCycle: app.dutyCycle,
      standbyWatts: app.standbyWatts,
      standbyHoursPerDay: app.standbyHoursPerDay,
      enabled: iv ? iv.enabled : false,
      runtimeReductionHoursPerDay: iv ? iv.runtimeReductionHoursPerDay : 0,
      replacementWatts: iv ? iv.replacementWatts : null,
      standbyReductionHoursPerDay: iv ? iv.standbyReductionHoursPerDay : 0,
      replacementStandbyWatts: iv ? iv.replacementStandbyWatts : null,
    };
  });
}

function buildEmptyResult(
  errors: MultiApplianceValidationError[],
  tariff: ScenarioTariffSnapshot,
  emissionFactor: ScenarioEmissionFactorSnapshot
): MultiApplianceSimulationResult {
  const costMethod: ScenarioCostMethod =
    tariff.tariffType === 'flat' ? 'flat_rate' : 'progressive_simplified_appliance_only';
  return {
    valid: errors.length === 0,
    errors,
    items: [],
    enabledCount: 0,
    activeBaselineKwh: 0,
    standbyBaselineKwh: 0,
    baselineKwh: 0,
    activeOptimizedKwh: 0,
    standbyOptimizedKwh: 0,
    optimizedKwh: 0,
    savedKwh: 0,
    reductionPercent: 0,
    attributedRuntimeSavingKwh: 0,
    attributedReplacementSavingKwh: 0,
    attributedStandbySavingKwh: 0,
    interactionOverlapKwh: 0,
    costMethod,
    isSimplifiedEstimate: tariff.tariffType === 'progressive_slab',
    costMethodLabel:
      tariff.tariffType === 'flat'
        ? `Flat rate (₹${tariff.flatRatePerKwh}/kWh)`
        : 'Simplified progressive estimate',
    costMethodNote:
      errors.length > 0
        ? 'Correct the highlighted appliance or intervention values to calculate savings.'
        : 'Select or enable at least one appliance to simulate consumption and savings.',
    baselineCostInr: 0,
    optimizedCostInr: 0,
    savedCostInr: 0,
    effectiveSavingRatePerKwh: 0,
    wholeBillBaselineKwh: null,
    wholeBillOptimizedKwh: null,
    wholeBillBaselineInr: null,
    wholeBillOptimizedInr: null,
    baselineEmissionsKgCo2e: 0,
    optimizedEmissionsKgCo2e: 0,
    savedEmissionsKgCo2e: 0,
    savedEmissionsTonnesCo2e: 0,
    emissionProvenance: emissionFactor.provenanceStatus,
  };
}

/**
 * Pure deterministic multi-appliance scenario evaluation.
 * - Aggregates baseline and optimized energy ONLY across `enabled` appliances in the scenario.
 * - For flat tariffs, multiplies energy strictly by flatRatePerKwh (fixed charges cancel out).
 * - For progressive slab tariffs, compares complete baseline and optimized bills when a suitable
 *   monthly workspace baseline (>= simulated savings) exists; otherwise computes and clearly
 *   labels a simplified appliance-only incremental slab estimate.
 * - Reuses `calculateTariffCost` and `calculateCarbonEmissions` verbatim.
 */
export function evaluateMultiApplianceScenario(params: {
  appliances: ScenarioApplianceSnapshot[];
  tariff: ScenarioTariffSnapshot;
  emissionFactor: ScenarioEmissionFactorSnapshot;
  workspaceBaseline?: ScenarioWorkspaceBaselineSnapshot | null;
}): MultiApplianceSimulationResult {
  const { appliances, tariff, emissionFactor, workspaceBaseline } = params;
  const errors: MultiApplianceValidationError[] = [];

  for (const snap of appliances) {
    if (!snap.enabled) continue;
    const appCheck = validateAuditorAppliance(snap);
    if (!appCheck.valid) {
      for (const [field, message] of Object.entries(appCheck.errors)) {
        if (message) {
          errors.push({ applianceId: snap.applianceId, field, message });
        }
      }
    }
    const ivErrors = validateApplianceIntervention(snap, snap);
    errors.push(...ivErrors);
  }

  if (errors.length > 0) {
    return buildEmptyResult(errors, tariff, emissionFactor);
  }

  const items = appliances.map((snap) => {
    if (!snap.enabled) {
      // Safely compute baseline preview for disabled items when valid
      const check = validateAuditorAppliance(snap);
      if (!check.valid) {
        return {
          applianceId: snap.applianceId,
          name: snap.name,
          category: snap.category,
          enabled: false,
          activeBaselineKwh: 0,
          standbyBaselineKwh: 0,
          baselineKwh: 0,
          activeOptimizedKwh: 0,
          standbyOptimizedKwh: 0,
          optimizedKwh: 0,
          savedKwh: 0,
          reductionPercent: 0,
          attributedRuntimeSavingKwh: 0,
          attributedReplacementSavingKwh: 0,
          attributedStandbySavingKwh: 0,
          standaloneRuntimeSavingKwh: 0,
          standaloneReplacementSavingKwh: 0,
          standaloneStandbySavingKwh: 0,
          interactionOverlapKwh: 0,
          interventionTypes: [],
        } satisfies ApplianceSimulationResult;
      }
    }
    return calculateSingleApplianceScenario(snap);
  });

  const enabledItems = items.filter((item) => item.enabled);
  if (enabledItems.length === 0) {
    return buildEmptyResult([], tariff, emissionFactor);
  }

  let activeBaselineKwh = 0;
  let standbyBaselineKwh = 0;
  let activeOptimizedKwh = 0;
  let standbyOptimizedKwh = 0;
  let attributedRuntimeSavingKwh = 0;
  let attributedReplacementSavingKwh = 0;
  let attributedStandbySavingKwh = 0;
  let interactionOverlapKwh = 0;

  for (const item of enabledItems) {
    activeBaselineKwh += item.activeBaselineKwh;
    standbyBaselineKwh += item.standbyBaselineKwh;
    activeOptimizedKwh += item.activeOptimizedKwh;
    standbyOptimizedKwh += item.standbyOptimizedKwh;
    attributedRuntimeSavingKwh += item.attributedRuntimeSavingKwh;
    attributedReplacementSavingKwh += item.attributedReplacementSavingKwh;
    attributedStandbySavingKwh += item.attributedStandbySavingKwh;
    interactionOverlapKwh += item.interactionOverlapKwh;
  }

  const baselineKwh = activeBaselineKwh + standbyBaselineKwh;
  const optimizedKwh = activeOptimizedKwh + standbyOptimizedKwh;
  const savedKwh = Math.max(0, baselineKwh - optimizedKwh);
  const reductionPercent = baselineKwh > 0 ? (savedKwh / baselineKwh) * 100 : 0;

  // Deterministic financial calculation via existing tariff engine
  let costMethod: ScenarioCostMethod;
  let isSimplifiedEstimate = false;
  let costMethodLabel: string;
  let costMethodNote: string;
  let baselineCostInr = 0;
  let optimizedCostInr = 0;
  let savedCostInr = 0;
  let wholeBillBaselineKwh: number | null = null;
  let wholeBillOptimizedKwh: number | null = null;
  let wholeBillBaselineInr: number | null = null;
  let wholeBillOptimizedInr: number | null = null;

  try {
    if (tariff.tariffType === 'flat') {
      costMethod = 'flat_rate';
      // Evaluate energy charge only (fixed charge cancels out identically across bills)
      const energyOnlyTariff = { ...tariff, fixedChargeInr: 0 };
      const baseCost = calculateTariffCost(baselineKwh, energyOnlyTariff);
      const optCost = calculateTariffCost(optimizedKwh, energyOnlyTariff);
      baselineCostInr = baseCost.energyChargeInr;
      optimizedCostInr = optCost.energyChargeInr;
      savedCostInr = Math.max(0, baselineCostInr - optimizedCostInr);
      costMethodLabel = tariff.isIllustrative
        ? `Illustrative flat rate (₹${tariff.flatRatePerKwh}/kWh)`
        : `Flat rate (₹${tariff.flatRatePerKwh}/kWh)`;
      costMethodNote =
        tariff.fixedChargeInr > 0
          ? `Fixed monthly charge (₹${tariff.fixedChargeInr}) is unchanged by appliance savings and excluded from the per-appliance saving difference.`
          : tariff.isIllustrative
            ? 'Uses an illustrative flat rate. Update your actual electricity tariff in Settings.'
            : 'Calculated using your workspace flat energy rate.';
    } else {
      // Progressive consumption slabs: prefer complete-bill comparison when suitable baseline exists
      const baseKwh = workspaceBaseline?.kwh ?? null;
      const hasSuitableBaseline =
        typeof baseKwh === 'number' &&
        Number.isFinite(baseKwh) &&
        baseKwh > 0 &&
        baseKwh >= savedKwh - DURATION_EPSILON;

      if (hasSuitableBaseline && baseKwh !== null) {
        costMethod = 'progressive_full_bill';
        isSimplifiedEstimate = false;
        const optWholeKwh = Math.max(0, baseKwh - savedKwh);
        const baseBill = calculateTariffCost(baseKwh, tariff);
        const optBill = calculateTariffCost(optWholeKwh, tariff);

        wholeBillBaselineKwh = baseKwh;
        wholeBillOptimizedKwh = optWholeKwh;
        wholeBillBaselineInr = baseBill.totalCostInr;
        wholeBillOptimizedInr = optBill.totalCostInr;

        baselineCostInr = baseBill.totalCostInr;
        optimizedCostInr = optBill.totalCostInr;
        savedCostInr = Math.max(0, baseBill.totalCostInr - optBill.totalCostInr);

        costMethodLabel = 'Complete progressive bill comparison';
        costMethodNote = `Compared full estimated bill at ${baseKwh.toFixed(1)} kWh (${workspaceBaseline?.sourceLabel ?? 'monthly baseline'}) against ${optWholeKwh.toFixed(1)} kWh after simulated savings. Fixed charge (₹${tariff.fixedChargeInr}) cancels out in the saving.`;
      } else {
        costMethod = 'progressive_simplified_appliance_only';
        isSimplifiedEstimate = true;
        const energyOnlyTariff = { ...tariff, fixedChargeInr: 0 };
        const baseBill = calculateTariffCost(baselineKwh, energyOnlyTariff);
        const optBill = calculateTariffCost(optimizedKwh, energyOnlyTariff);

        baselineCostInr = baseBill.energyChargeInr;
        optimizedCostInr = optBill.energyChargeInr;
        savedCostInr = Math.max(0, baseBill.energyChargeInr - optBill.energyChargeInr);

        costMethodLabel = 'Simplified progressive estimate (no full-bill baseline)';
        costMethodNote =
          typeof baseKwh === 'number' && baseKwh > 0 && baseKwh < savedKwh
            ? `Simulated saving (${savedKwh.toFixed(1)} kWh) exceeds the latest recorded monthly bill (${baseKwh.toFixed(1)} kWh), so progressive slabs were evaluated on simulated appliance load alone.`
            : 'No monthly-comparable recorded bill (25–35 days) was found. Add a monthly electricity record for exact marginal top-slab bill savings; this simplified estimate evaluates progressive slabs on the simulated appliance load alone.';
      }
    }
  } catch (err) {
    return buildEmptyResult(
      [
        {
          applianceId: '_tariff',
          field: 'tariff',
          message: err instanceof Error ? err.message : 'Invalid tariff configuration.',
        },
      ],
      tariff,
      emissionFactor
    );
  }

  const effectiveSavingRatePerKwh = savedKwh > 0 ? savedCostInr / savedKwh : 0;

  // Carbon impact using existing deterministic engine
  const factorAdapter: EmissionFactor = {
    id: 'snapshot',
    siteId: 'snapshot',
    isActive: true,
    updatedAt: '',
    ...emissionFactor,
  };
  const baseCarbon = calculateCarbonEmissions(baselineKwh, factorAdapter);
  const optCarbon = calculateCarbonEmissions(optimizedKwh, factorAdapter);
  const savedCarbonKg = Math.max(0, baseCarbon.emissionsKgCo2e - optCarbon.emissionsKgCo2e);

  return {
    valid: true,
    errors: [],
    items,
    enabledCount: enabledItems.length,
    activeBaselineKwh,
    standbyBaselineKwh,
    baselineKwh,
    activeOptimizedKwh,
    standbyOptimizedKwh,
    optimizedKwh,
    savedKwh,
    reductionPercent,
    attributedRuntimeSavingKwh,
    attributedReplacementSavingKwh,
    attributedStandbySavingKwh,
    interactionOverlapKwh,
    costMethod,
    isSimplifiedEstimate,
    costMethodLabel,
    costMethodNote,
    baselineCostInr,
    optimizedCostInr,
    savedCostInr,
    effectiveSavingRatePerKwh,
    wholeBillBaselineKwh,
    wholeBillOptimizedKwh,
    wholeBillBaselineInr,
    wholeBillOptimizedInr,
    baselineEmissionsKgCo2e: baseCarbon.emissionsKgCo2e,
    optimizedEmissionsKgCo2e: optCarbon.emissionsKgCo2e,
    savedEmissionsKgCo2e: savedCarbonKg,
    savedEmissionsTonnesCo2e: savedCarbonKg / 1000,
    emissionProvenance: emissionFactor.provenanceStatus,
  };
}

export function toScenarioSummarySnapshot(
  result: MultiApplianceSimulationResult
): ScenarioSummarySnapshot {
  return {
    baselineKwh: result.baselineKwh,
    optimizedKwh: result.optimizedKwh,
    savedKwh: result.savedKwh,
    reductionPercent: result.reductionPercent,
    baselineCostInr: result.baselineCostInr,
    optimizedCostInr: result.optimizedCostInr,
    savedCostInr: result.savedCostInr,
    savedEmissionsKgCo2e: result.savedEmissionsKgCo2e,
    costMethod: result.costMethod,
    isSimplifiedEstimate: result.isSimplifiedEstimate,
  };
}
