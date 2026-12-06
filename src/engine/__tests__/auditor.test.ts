import { describe, expect, it } from 'vitest';
import { createInitialDemoBundle, DEFAULT_FAN_SIMULATION } from '../../data/demo';
import {
  HOUSEHOLD_APPLIANCE_PRESETS,
  SCHOOL_APPLIANCE_PRESETS,
} from '../../data/presets';
import { applianceItemSchema } from '../../lib/validation';
import type {
  ScenarioApplianceSnapshot,
  ScenarioEmissionFactorSnapshot,
  ScenarioTariffSnapshot,
  UsageRecord,
} from '../../types/energy';
import {
  calculateApplianceBaselineKwh,
  calculateSingleApplianceScenario,
  evaluateMultiApplianceScenario,
  mergeAppliancesWithInterventions,
  resolveWorkspaceMonthlyBaseline,
  toScenarioSummarySnapshot,
  validateApplianceIntervention,
  validateAuditorAppliance,
} from '../auditor';
import { evaluateApplianceSimulation } from '../consumption';

const FLAT_7_TARIFF: ScenarioTariffSnapshot = {
  name: 'Illustrative flat ₹7/kWh',
  tariffType: 'flat',
  flatRatePerKwh: 7,
  fixedChargeInr: 0,
  isIllustrative: true,
  slabs: [],
};

const PROGRESSIVE_TARIFF: ScenarioTariffSnapshot = {
  name: 'Progressive 3-tier slab',
  tariffType: 'progressive_slab',
  flatRatePerKwh: 7,
  fixedChargeInr: 150,
  isIllustrative: false,
  slabs: [
    { slabOrder: 0, minKwh: 0, maxKwh: 100, ratePerKwh: 4 },
    { slabOrder: 1, minKwh: 100, maxKwh: 300, ratePerKwh: 6 },
    { slabOrder: 2, minKwh: 300, maxKwh: null, ratePerKwh: 9 },
  ],
};

const SAMPLE_EF: ScenarioEmissionFactorSnapshot = {
  valueKgCo2ePerKwh: 0.72,
  unit: 'kg CO2e/kWh',
  region: 'India (illustrative)',
  referenceYear: 2024,
  sourceName: 'Illustrative grid reference',
  sourceUrl: null,
  provenanceStatus: 'illustrative',
};

function makeSnapshot(
  overrides: Partial<ScenarioApplianceSnapshot> = {}
): ScenarioApplianceSnapshot {
  return {
    applianceId: 'app_fans',
    name: 'Classroom ceiling fans',
    category: 'cooling',
    quantity: 40,
    powerWatts: 60,
    hoursPerDay: 8,
    daysPerMonth: 22,
    dutyCycle: 1,
    standbyWatts: 0,
    standbyHoursPerDay: 0,
    enabled: true,
    runtimeReductionHoursPerDay: 1.5,
    replacementWatts: null,
    standbyReductionHoursPerDay: 0,
    replacementStandbyWatts: null,
    ...overrides,
  };
}

function makeUsageRecord(
  id: string,
  periodStart: string,
  periodEnd: string,
  consumptionKwh: number
): UsageRecord {
  return {
    id,
    siteId: 'site_test',
    periodStart,
    periodEnd,
    consumptionKwh,
    actualCostInr: null,
    source: 'manual',
    notes: null,
    isSynthetic: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('P1B.2 Virtual Energy Auditor deterministic engine', () => {
  it('preserves the exact P0 classroom ceiling fan calculation', () => {
    const legacy = evaluateApplianceSimulation(DEFAULT_FAN_SIMULATION);
    expect(legacy.valid).toBe(true);

    const fanSnap = makeSnapshot();
    const res = evaluateMultiApplianceScenario({
      appliances: [fanSnap],
      tariff: FLAT_7_TARIFF,
      emissionFactor: SAMPLE_EF,
    });

    expect(res.valid).toBe(true);
    expect(res.baselineKwh).toBeCloseTo(422.4, 8);
    expect(res.optimizedKwh).toBeCloseTo(343.2, 8);
    expect(res.savedKwh).toBeCloseTo(79.2, 8);
    expect(res.savedCostInr).toBeCloseTo(554.4, 8);
    expect(res.reductionPercent).toBeCloseTo(18.75, 8);
    expect(res.baselineCostInr).toBeCloseTo(2956.8, 8);
    expect(res.optimizedCostInr).toBeCloseTo(2402.4, 8);
    expect(res.savedEmissionsKgCo2e).toBeCloseTo(79.2 * 0.72, 8);

    // Must agree identically with untouched P0 consumption engine
    expect(res.baselineKwh).toBeCloseTo(legacy.result.baselineKwh, 10);
    expect(res.optimizedKwh).toBeCloseTo(legacy.result.optimizedKwh, 10);
    expect(res.savedKwh).toBeCloseTo(legacy.result.savedKwh, 10);
    expect(res.savedCostInr).toBeCloseTo(legacy.result.savedCost, 10);
    expect(res.reductionPercent).toBeCloseTo(legacy.result.reductionPercent, 10);
  });

  it('applies duty cycle strictly once to active draw and never to standby draw', () => {
    // 1 split AC: 1500 W, 6 h active at 65% duty cycle, 3 W standby for 18 h, 30 days
    const ac = makeSnapshot({
      applianceId: 'app_ac',
      name: 'Split AC',
      quantity: 1,
      powerWatts: 1500,
      hoursPerDay: 6,
      daysPerMonth: 30,
      dutyCycle: 0.65,
      standbyWatts: 3,
      standbyHoursPerDay: 18,
      runtimeReductionHoursPerDay: 2,
      replacementWatts: 1000,
      standbyReductionHoursPerDay: 18,
      replacementStandbyWatts: null,
    });

    const baseline = calculateApplianceBaselineKwh(ac);
    // Active = 1 * 1500 * 0.65 * 6 * 30 / 1000 = 175.5 kWh
    expect(baseline.activeBaselineKwh).toBeCloseTo(175.5, 8);
    // Standby = 1 * 3 * 18 * 30 / 1000 = 1.62 kWh (NOT multiplied by 0.65!)
    expect(baseline.standbyBaselineKwh).toBeCloseTo(1.62, 8);
    expect(baseline.totalBaselineKwh).toBeCloseTo(177.12, 8);

    const item = calculateSingleApplianceScenario(ac);
    // Optimized active = 1 * 1000 * 0.65 * 4 * 30 / 1000 = 78.0 kWh
    expect(item.activeOptimizedKwh).toBeCloseTo(78.0, 8);
    expect(item.standbyOptimizedKwh).toBeCloseTo(0, 8);
    expect(item.savedKwh).toBeCloseTo(177.12 - 78.0, 8);
    expect(
      item.attributedRuntimeSavingKwh +
        item.attributedReplacementSavingKwh +
        item.attributedStandbySavingKwh
    ).toBeCloseTo(item.savedKwh, 10);
  });

  it('prevents overlapping / double-counted savings when combining runtime and replacement', () => {
    // 40 fans × 60 W × 8 h × 22 d = 422.4 kWh
    // Runtime reduction: -2 h/d (standalone = 105.6 kWh)
    // Efficient replacement: 60 W -> 30 W (standalone = 211.2 kWh)
    // Naive additive sum = 316.8 kWh (WRONG!)
    // True multiplicative optimized = 40 * 30 * 6 * 22 / 1000 = 158.4 kWh -> saved = 264.0 kWh
    // Interaction overlap = 316.8 - 264.0 = 52.8 kWh
    const combined = makeSnapshot({
      runtimeReductionHoursPerDay: 2,
      replacementWatts: 30,
    });

    const item = calculateSingleApplianceScenario(combined);
    expect(item.baselineKwh).toBeCloseTo(422.4, 8);
    expect(item.optimizedKwh).toBeCloseTo(158.4, 8);
    expect(item.savedKwh).toBeCloseTo(264.0, 8);
    expect(item.standaloneRuntimeSavingKwh).toBeCloseTo(105.6, 8);
    expect(item.standaloneReplacementSavingKwh).toBeCloseTo(211.2, 8);
    expect(item.interactionOverlapKwh).toBeCloseTo(52.8, 8);

    // Sequential attribution sums strictly to exact savedKwh
    expect(item.attributedRuntimeSavingKwh).toBeCloseTo(105.6, 8);
    expect(item.attributedReplacementSavingKwh).toBeCloseTo(158.4, 8);
    expect(item.attributedStandbySavingKwh).toBeCloseTo(0, 8);
    expect(
      item.attributedRuntimeSavingKwh +
        item.attributedReplacementSavingKwh +
        item.attributedStandbySavingKwh
    ).toBeCloseTo(item.savedKwh, 10);
  });

  it('prevents double-counting when combining standby hour reduction and standby wattage replacement', () => {
    // 25 PCs, 8 W standby × 20 h/d × 20 d/mo = 80 kWh standby baseline
    // Reduce standby by 10 h/d AND replace standby draw 8 W -> 2 W
    // Optimized standby = 25 * 2 * 10 * 20 / 1000 = 10 kWh -> saved = 70 kWh
    // Naive sum = (25*8*10*20 + 25*6*20*20)/1000 = 40 + 60 = 100 kWh -> overlap = 30 kWh
    const pcs = makeSnapshot({
      applianceId: 'app_pcs',
      quantity: 25,
      powerWatts: 100,
      hoursPerDay: 4,
      daysPerMonth: 20,
      standbyWatts: 8,
      standbyHoursPerDay: 20,
      runtimeReductionHoursPerDay: 0,
      replacementWatts: null,
      standbyReductionHoursPerDay: 10,
      replacementStandbyWatts: 2,
    });

    const item = calculateSingleApplianceScenario(pcs);
    expect(item.standbyBaselineKwh).toBeCloseTo(80, 8);
    expect(item.standbyOptimizedKwh).toBeCloseTo(10, 8);
    expect(item.attributedStandbySavingKwh).toBeCloseTo(70, 8);
    expect(item.savedKwh).toBeCloseTo(70, 8);
    expect(item.interactionOverlapKwh).toBeCloseTo(30, 8);
  });

  it('aggregates multiple enabled appliances and excludes disabled appliances', () => {
    const fans = makeSnapshot({
      applianceId: 'app_1',
      enabled: true,
      runtimeReductionHoursPerDay: 1.5, // saves 79.2 kWh from 422.4 kWh
    });
    const tubes = makeSnapshot({
      applianceId: 'app_2',
      name: 'LED upgrade',
      category: 'lighting',
      quantity: 20,
      powerWatts: 40,
      hoursPerDay: 5,
      daysPerMonth: 25,
      enabled: true,
      runtimeReductionHoursPerDay: 0,
      replacementWatts: 20, // base 100 kWh, opt 50 kWh, saves 50 kWh
    });
    const disabledHeater = makeSnapshot({
      applianceId: 'app_3',
      name: 'Disabled heater',
      category: 'heating',
      quantity: 10,
      powerWatts: 2000,
      hoursPerDay: 4,
      daysPerMonth: 30,
      enabled: false,
      runtimeReductionHoursPerDay: 4,
    });

    const res = evaluateMultiApplianceScenario({
      appliances: [fans, tubes, disabledHeater],
      tariff: { ...FLAT_7_TARIFF, fixedChargeInr: 250 },
      emissionFactor: SAMPLE_EF,
    });

    expect(res.valid).toBe(true);
    expect(res.enabledCount).toBe(2);
    expect(res.baselineKwh).toBeCloseTo(522.4, 8);
    expect(res.optimizedKwh).toBeCloseTo(393.2, 8);
    expect(res.savedKwh).toBeCloseTo(129.2, 8);
    // Fixed monthly charge cancels out identically in flat energy difference
    expect(res.savedCostInr).toBeCloseTo(129.2 * 7, 8);
  });

  it('handles zero baselines safely without NaN or Infinity', () => {
    const zeroQty = makeSnapshot({ quantity: 0, runtimeReductionHoursPerDay: 0 });
    const zeroWatts = makeSnapshot({
      applianceId: 'z2',
      powerWatts: 0,
      runtimeReductionHoursPerDay: 2,
    });
    const zeroHours = makeSnapshot({
      applianceId: 'z3',
      hoursPerDay: 0,
      runtimeReductionHoursPerDay: 0,
    });

    const res = evaluateMultiApplianceScenario({
      appliances: [zeroQty, zeroWatts, zeroHours],
      tariff: FLAT_7_TARIFF,
      emissionFactor: SAMPLE_EF,
    });

    expect(res.valid).toBe(true);
    expect(res.baselineKwh).toBe(0);
    expect(res.optimizedKwh).toBe(0);
    expect(res.savedKwh).toBe(0);
    expect(res.reductionPercent).toBe(0);
    expect(res.savedCostInr).toBe(0);
    expect(res.effectiveSavingRatePerKwh).toBe(0);
    expect(res.savedEmissionsKgCo2e).toBe(0);
    expect(Number.isFinite(res.reductionPercent)).toBe(true);

    // All appliances disabled returns clean zero result
    const emptyRes = evaluateMultiApplianceScenario({
      appliances: [makeSnapshot({ enabled: false })],
      tariff: FLAT_7_TARIFF,
      emissionFactor: SAMPLE_EF,
    });
    expect(emptyRes.valid).toBe(true);
    expect(emptyRes.enabledCount).toBe(0);
    expect(emptyRes.savedKwh).toBe(0);
  });

  it('rejects invalid operating durations, duty cycles, non-finite inputs, and out-of-range interventions', () => {
    // Active + standby > 24 h
    const over24 = validateAuditorAppliance({
      name: 'Overclocked PC',
      quantity: 1,
      powerWatts: 100,
      hoursPerDay: 10,
      daysPerMonth: 22,
      dutyCycle: 1,
      standbyWatts: 5,
      standbyHoursPerDay: 15,
    });
    expect(over24.valid).toBe(false);
    expect(over24.errors.standbyHoursPerDay).toBeTruthy();

    // Duty cycle 0 and > 1
    expect(
      validateAuditorAppliance({
        name: 'Zero duty',
        quantity: 1,
        powerWatts: 100,
        hoursPerDay: 5,
        daysPerMonth: 20,
        dutyCycle: 0,
        standbyWatts: 0,
        standbyHoursPerDay: 0,
      }).valid
    ).toBe(false);

    expect(
      validateAuditorAppliance({
        name: 'Over duty',
        quantity: 1,
        powerWatts: 100,
        hoursPerDay: 5,
        daysPerMonth: 20,
        dutyCycle: 1.2,
        standbyWatts: 0,
        standbyHoursPerDay: 0,
      }).valid
    ).toBe(false);

    // NaN, Infinity, negative, non-integer quantity & days > 31
    const badNumbers = validateAuditorAppliance({
      name: ' ',
      quantity: 1.5,
      powerWatts: Number.POSITIVE_INFINITY,
      hoursPerDay: -1,
      daysPerMonth: 32,
      dutyCycle: Number.NaN,
      standbyWatts: -5,
      standbyHoursPerDay: 25,
    });
    expect(badNumbers.valid).toBe(false);
    expect(Object.keys(badNumbers.errors).length).toBeGreaterThanOrEqual(7);

    // Intervention exceeding baseline bounds
    const badIv = validateApplianceIntervention(
      {
        applianceId: 'a1',
        powerWatts: 60,
        hoursPerDay: 8,
        standbyWatts: 5,
        standbyHoursPerDay: 10,
      },
      {
        runtimeReductionHoursPerDay: 9,
        replacementWatts: 80,
        standbyReductionHoursPerDay: 12,
        replacementStandbyWatts: 6,
      }
    );
    expect(badIv).toHaveLength(4);

    // Evaluation returns valid: false instead of throwing NaN
    const badEval = evaluateMultiApplianceScenario({
      appliances: [makeSnapshot({ runtimeReductionHoursPerDay: 12 })],
      tariff: FLAT_7_TARIFF,
      emissionFactor: SAMPLE_EF,
    });
    expect(badEval.valid).toBe(false);
    expect(badEval.errors.length).toBeGreaterThan(0);
    expect(badEval.savedKwh).toBe(0);
  });

  it('compares complete bills under progressive tariffs when a suitable monthly baseline exists', () => {
    // Baseline monthly bill = 350 kWh
    // Slab bill(350) = 150 fixed + 100*4 + 200*6 + 50*9 = 150 + 400 + 1200 + 450 = ₹2,200
    // Simulated appliance saves 100 kWh -> optimized whole bill = 250 kWh
    // Slab bill(250) = 150 fixed + 100*4 + 150*6 = 150 + 400 + 900 = ₹1,450
    // Exact marginal saving = 50*9 + 50*6 = 450 + 300 = ₹750 (fixed charge cancels!)
    const snap = makeSnapshot({
      quantity: 10,
      powerWatts: 100,
      hoursPerDay: 5,
      daysPerMonth: 20, // 100 kWh base
      runtimeReductionHoursPerDay: 5, // saves 100 kWh
    });

    const res = evaluateMultiApplianceScenario({
      appliances: [snap],
      tariff: PROGRESSIVE_TARIFF,
      emissionFactor: SAMPLE_EF,
      workspaceBaseline: {
        kwh: 350,
        sourceLabel: 'Latest recorded monthly bill (2026-02-01 to 2026-02-28)',
        periodStart: '2026-02-01',
        periodEnd: '2026-02-28',
        isSynthetic: false,
      },
    });

    expect(res.valid).toBe(true);
    expect(res.costMethod).toBe('progressive_full_bill');
    expect(res.isSimplifiedEstimate).toBe(false);
    expect(res.wholeBillBaselineKwh).toBe(350);
    expect(res.wholeBillOptimizedKwh).toBe(250);
    expect(res.wholeBillBaselineInr).toBeCloseTo(2200, 8);
    expect(res.wholeBillOptimizedInr).toBeCloseTo(1450, 8);
    expect(res.savedCostInr).toBeCloseTo(750, 8);
    expect(res.effectiveSavingRatePerKwh).toBeCloseTo(7.5, 8);
  });

  it('clearly labels simplified appliance-only progressive estimates when no suitable baseline exists', () => {
    const snap = makeSnapshot({
      quantity: 10,
      powerWatts: 100,
      hoursPerDay: 5,
      daysPerMonth: 20, // 100 kWh base
      runtimeReductionHoursPerDay: 5, // saves 100 kWh
    });

    // Case A: no workspace baseline
    const noBase = evaluateMultiApplianceScenario({
      appliances: [snap],
      tariff: PROGRESSIVE_TARIFF,
      emissionFactor: SAMPLE_EF,
      workspaceBaseline: null,
    });
    expect(noBase.valid).toBe(true);
    expect(noBase.costMethod).toBe('progressive_simplified_appliance_only');
    expect(noBase.isSimplifiedEstimate).toBe(true);
    // Appliance-only slabs: 100 kWh in tier 0 (₹4/kWh) = ₹400
    expect(noBase.savedCostInr).toBeCloseTo(400, 8);

    // Case B: workspace baseline smaller than simulated saving (80 kWh < 100 kWh)
    const tooSmallBase = evaluateMultiApplianceScenario({
      appliances: [snap],
      tariff: PROGRESSIVE_TARIFF,
      emissionFactor: SAMPLE_EF,
      workspaceBaseline: {
        kwh: 80,
        sourceLabel: 'Short small bill',
        periodStart: '2026-02-01',
        periodEnd: '2026-02-28',
        isSynthetic: false,
      },
    });
    expect(tooSmallBase.costMethod).toBe('progressive_simplified_appliance_only');
    expect(tooSmallBase.isSimplifiedEstimate).toBe(true);
  });

  it('resolves the latest monthly-comparable (25-35 day) workspace baseline record', () => {
    const records: UsageRecord[] = [
      makeUsageRecord('r1', '2026-01-01', '2026-01-31', 410), // 31 days (valid)
      makeUsageRecord('r2', '2026-02-01', '2026-02-28', 385), // 28 days (valid, latest)
      makeUsageRecord('r3', '2026-03-01', '2026-03-10', 120), // 10 days (too short)
      makeUsageRecord('r4', '2026-03-11', '2026-04-30', 900), // 51 days (too long)
      makeUsageRecord('r5', '2026-05-01', '2026-05-30', 0), // 30 days but 0 kWh (ignored)
    ];

    const resolved = resolveWorkspaceMonthlyBaseline(records, false);
    expect(resolved.kwh).toBe(385);
    expect(resolved.periodStart).toBe('2026-02-01');
    expect(resolved.periodEnd).toBe('2026-02-28');
    expect(resolved.isSynthetic).toBe(false);

    // Only non-monthly records -> null kwh
    const none = resolveWorkspaceMonthlyBaseline([records[2], records[3]], false);
    expect(none.kwh).toBeNull();
  });

  it('preserves reproducible historical scenario snapshots when workspace settings change', () => {
    const savedTariffSnapshot: ScenarioTariffSnapshot = { ...FLAT_7_TARIFF };
    const savedEfSnapshot: ScenarioEmissionFactorSnapshot = { ...SAMPLE_EF };
    const savedAppliances = [makeSnapshot()];

    const firstEval = evaluateMultiApplianceScenario({
      appliances: savedAppliances,
      tariff: savedTariffSnapshot,
      emissionFactor: savedEfSnapshot,
    });
    const summary = toScenarioSummarySnapshot(firstEval);

    // Workspace later updates tariff to ₹12/kWh and EF to 0.90 kg/kWh
    const laterWorkspaceTariff: ScenarioTariffSnapshot = {
      ...FLAT_7_TARIFF,
      flatRatePerKwh: 12,
    };
    const laterWorkspaceEf: ScenarioEmissionFactorSnapshot = {
      ...SAMPLE_EF,
      valueKgCo2ePerKwh: 0.9,
    };

    const reEvaluatedFromSnapshot = evaluateMultiApplianceScenario({
      appliances: savedAppliances,
      tariff: savedTariffSnapshot,
      emissionFactor: savedEfSnapshot,
    });
    const reEvaluatedWithNewSettings = evaluateMultiApplianceScenario({
      appliances: savedAppliances,
      tariff: laterWorkspaceTariff,
      emissionFactor: laterWorkspaceEf,
    });

    expect(reEvaluatedFromSnapshot.savedCostInr).toBeCloseTo(summary.savedCostInr, 10);
    expect(reEvaluatedFromSnapshot.savedEmissionsKgCo2e).toBeCloseTo(
      summary.savedEmissionsKgCo2e,
      10
    );
    expect(reEvaluatedWithNewSettings.savedCostInr).toBeGreaterThan(summary.savedCostInr);
  });

  it('validates all curated school & household presets and isolated demo bundles', () => {
    const allPresets = [...SCHOOL_APPLIANCE_PRESETS, ...HOUSEHOLD_APPLIANCE_PRESETS];
    expect(allPresets.length).toBeGreaterThanOrEqual(10);

    for (const preset of allPresets) {
      expect(validateAuditorAppliance(preset).valid).toBe(true);
      const zodRes = applianceItemSchema.safeParse({
        name: preset.name,
        category: preset.category,
        quantity: preset.quantity,
        powerWatts: preset.powerWatts,
        hoursPerDay: preset.hoursPerDay,
        daysPerMonth: preset.daysPerMonth,
        dutyCycle: preset.dutyCycle,
        standbyWatts: preset.standbyWatts,
        standbyHoursPerDay: preset.standbyHoursPerDay,
        notes: preset.notes,
      });
      expect(zodRes.success).toBe(true);
    }

    const schoolDemo = createInitialDemoBundle('school');
    const homeDemo = createInitialDemoBundle('household');
    expect(schoolDemo.isSyntheticDemo).toBe(true);
    expect(homeDemo.isSyntheticDemo).toBe(true);
    expect(schoolDemo.appliances.length).toBeGreaterThan(0);
    expect(homeDemo.appliances.length).toBeGreaterThan(0);
    expect(schoolDemo.scenarios.length).toBeGreaterThan(0);
    expect(homeDemo.scenarios.length).toBeGreaterThan(0);

    // Demo school sample scenario preserves exact classroom fan math
    const merged = mergeAppliancesWithInterventions(schoolDemo.appliances, {
      [schoolDemo.appliances[0].id]: {
        applianceId: schoolDemo.appliances[0].id,
        enabled: true,
        runtimeReductionHoursPerDay: 1.5,
        replacementWatts: null,
        standbyReductionHoursPerDay: 0,
        replacementStandbyWatts: null,
      },
    });
    const fanSample = evaluateMultiApplianceScenario({
      appliances: merged,
      tariff: FLAT_7_TARIFF,
      emissionFactor: SAMPLE_EF,
    });
    expect(fanSample.baselineKwh).toBeCloseTo(422.4, 8);
    expect(fanSample.optimizedKwh).toBeCloseTo(343.2, 8);
    expect(fanSample.savedKwh).toBeCloseTo(79.2, 8);
    expect(fanSample.savedCostInr).toBeCloseTo(554.4, 8);
    expect(fanSample.reductionPercent).toBeCloseTo(18.75, 8);
  });
});
