import { describe, expect, it } from 'vitest';
import { createInitialDemoBundle, DEFAULT_FAN_SIMULATION } from '../../data/demo';
import type { TariffConfig, UsageRecord } from '../../types/energy';
import {
  analyzeUsageAnomalies,
  computeMad,
  computeMedian,
  evaluateRecordAnomaly,
} from '../anomaly';
import {
  calculateCarbonEmissions,
  createIllustrativeEmissionFactor,
  ILLUSTRATIVE_EMISSION_FACTOR_VALUE,
  isSafeHttpUrl,
} from '../carbon';
import { compareRecordsNormalized, summarizePeriodWindow } from '../comparison';
import {
  calculateApplianceConsumption,
  calculateCostInr,
  calculateEnergyKwh,
  evaluateApplianceSimulation,
  validateApplianceInput,
} from '../consumption';
import {
  exportUsageRecordsToCsv,
  parseUsageCsv,
  SAMPLE_CSV_TEMPLATE,
  sanitizeCsvCell,
} from '../csv';
import {
  arePeriodsComparable,
  calculateAverageDailyUsage,
  calculateInclusiveDays,
  detectDatasetOverlaps,
  findDuplicateAndOverlappingRecords,
  isValidIsoDate,
  validateBillingPeriod,
} from '../normalization';
import {
  calculateTariffCost,
  createIllustrativeFlatTariff,
  resolveRecordBill,
  validateTariffSlabs,
} from '../tariff';

function makeRecord(
  id: string,
  periodStart: string,
  periodEnd: string,
  consumptionKwh: number,
  actualCostInr: number | null = null
): UsageRecord {
  return {
    id,
    siteId: 'site-1',
    periodStart,
    periodEnd,
    consumptionKwh,
    actualCostInr,
    source: 'manual',
    notes: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

describe('P0 Electricity Consumption Engine (preserved)', () => {
  it('computes the verified default classroom fan scenario accurately', () => {
    // 40 fans × 60 W × 8 h × 22 d / 1000 = 422.4 kWh
    const res = calculateApplianceConsumption(DEFAULT_FAN_SIMULATION);
    expect(res.baselineKwh).toBeCloseTo(422.4, 10);
    expect(res.baselineCost).toBeCloseTo(2956.8, 10);
    // 1.5 h/day reduction: 40 × 60 × 1.5 × 22 / 1000 = 79.2 kWh
    expect(res.savedKwh).toBeCloseTo(79.2, 10);
    expect(res.savedCost).toBeCloseTo(554.4, 10);
    expect(res.optimizedKwh).toBeCloseTo(343.2, 10);
    expect(res.optimizedCost).toBeCloseTo(2402.4, 10);
    expect(res.reductionPercent).toBeCloseTo(18.75, 10);
  });

  it('handles zero consumption cleanly without NaN or division errors', () => {
    const res = calculateApplianceConsumption({
      name: 'Idle projector',
      quantity: 0,
      powerWatts: 250,
      hoursPerDay: 4,
      daysPerMonth: 20,
      ratePerKwh: 7,
      reductionHoursPerDay: 0,
    });
    expect(res.baselineKwh).toBe(0);
    expect(res.baselineCost).toBe(0);
    expect(res.savedKwh).toBe(0);
    expect(res.reductionPercent).toBe(0);
    expect(calculateCostInr(0, 7)).toBe(0);
  });

  it('handles decimal power, runtime, and tariff values without premature rounding', () => {
    const kwh = calculateEnergyKwh(3, 18.75, 4.35, 19);
    expect(kwh).toBeCloseTo((3 * 18.75 * 4.35 * 19) / 1000, 12);
    const cost = calculateCostInr(kwh, 6.875);
    expect(cost).toBeCloseTo(kwh * 6.875, 12);
  });

  it('rejects negative, NaN, Infinity, and out-of-range inputs', () => {
    expect(() => calculateEnergyKwh(-1, 60, 8, 22)).toThrow(RangeError);
    expect(() => calculateEnergyKwh(1.5, 60, 8, 22)).toThrow(RangeError);
    expect(() => calculateEnergyKwh(1, Number.NaN, 8, 22)).toThrow(RangeError);
    expect(() => calculateEnergyKwh(1, Number.POSITIVE_INFINITY, 8, 22)).toThrow(RangeError);
    expect(() => calculateEnergyKwh(1, 60, 25, 22)).toThrow(RangeError);
    expect(() => calculateEnergyKwh(1, 60, 8, 32)).toThrow(RangeError);
    expect(() => calculateCostInr(-10, 7)).toThrow(RangeError);
    expect(() => calculateCostInr(10, Number.NaN)).toThrow(RangeError);

    const validation = validateApplianceInput({
      name: '   ',
      quantity: -2,
      powerWatts: Number.NaN,
      hoursPerDay: 26,
      daysPerMonth: 40,
      ratePerKwh: -1,
      reductionHoursPerDay: 30,
    });
    expect(validation.valid).toBe(false);
    expect(Object.keys(validation.errors).length).toBeGreaterThanOrEqual(6);

    const safeEval = evaluateApplianceSimulation({
      ...DEFAULT_FAN_SIMULATION,
      powerWatts: Number.POSITIVE_INFINITY,
    });
    expect(safeEval.valid).toBe(false);
    expect(safeEval.result.baselineKwh).toBe(0);
  });
});

describe('M03 Tariff & Cost Estimation Engine', () => {
  const slabTariff: TariffConfig = {
    id: 'tariff-1',
    siteId: 'site-1',
    name: 'Test incremental slabs',
    tariffType: 'progressive_slab',
    flatRatePerKwh: 7,
    fixedChargeInr: 125,
    isActive: true,
    isIllustrative: true,
    notes: null,
    slabs: [
      { slabOrder: 0, minKwh: 0, maxKwh: 100, ratePerKwh: 4 },
      { slabOrder: 1, minKwh: 100, maxKwh: 300, ratePerKwh: 6 },
      { slabOrder: 2, minKwh: 300, maxKwh: null, ratePerKwh: 9 },
    ],
    updatedAt: '2026-01-01T00:00:00Z',
  };

  it('calculates progressive consumption slabs incrementally at exact boundaries', () => {
    // At 100 kWh: 100 * 4 = 400 + 125 fixed = 525
    const at100 = calculateTariffCost(100, slabTariff);
    expect(at100.energyChargeInr).toBeCloseTo(400, 10);
    expect(at100.totalCostInr).toBeCloseTo(525, 10);

    // At 300 kWh: (100 * 4) + (200 * 6) = 1600 + 125 = 1725 (NOT 300 * 6 = 1800)
    const at300 = calculateTariffCost(300, slabTariff);
    expect(at300.energyChargeInr).toBeCloseTo(1600, 10);
    expect(at300.totalCostInr).toBeCloseTo(1725, 10);

    // At 350.5 kWh: (100 * 4) + (200 * 6) + (50.5 * 9) = 400 + 1200 + 454.5 = 2054.5 + 125 = 2179.5
    // Confirms top rate (9) is NEVER applied retroactively to all 350.5 units (which would be 3154.5)
    const at350 = calculateTariffCost(350.5, slabTariff);
    expect(at350.energyChargeInr).toBeCloseTo(2054.5, 10);
    expect(at350.fixedChargeInr).toBe(125);
    expect(at350.totalCostInr).toBeCloseTo(2179.5, 10);
    expect(at350.slabs.map((s) => s.unitsKwh)).toEqual([100, 200, 50.5]);
  });

  it('retains fixed charges at zero consumption without dividing by zero', () => {
    const zero = calculateTariffCost(0, slabTariff);
    expect(zero.energyChargeInr).toBe(0);
    expect(zero.fixedChargeInr).toBe(125);
    expect(zero.totalCostInr).toBe(125);
    expect(zero.effectiveRatePerKwh).toBe(0);
  });

  it('rejects non-contiguous, gapped, or closed-top slabs', () => {
    expect(validateTariffSlabs([]).valid).toBe(false);
    expect(
      validateTariffSlabs([{ slabOrder: 0, minKwh: 10, maxKwh: null, ratePerKwh: 5 }]).valid
    ).toBe(false);
    expect(
      validateTariffSlabs([
        { slabOrder: 0, minKwh: 0, maxKwh: 100, ratePerKwh: 4 },
        { slabOrder: 1, minKwh: 120, maxKwh: null, ratePerKwh: 6 },
      ]).valid
    ).toBe(false);
    expect(
      validateTariffSlabs([{ slabOrder: 0, minKwh: 0, maxKwh: 200, ratePerKwh: 4 }]).valid
    ).toBe(false);
  });

  it('keeps actual user-entered bills distinct from estimated tariff costs', () => {
    const flat = createIllustrativeFlatTariff('site-1', 7, 50);
    const withActual = resolveRecordBill({ consumptionKwh: 200, actualCostInr: 1520 }, flat);
    expect(withActual.basis).toBe('actual');
    expect(withActual.amountInr).toBe(1520);
    expect(withActual.estimatedCostInr).toBe(1450);
    expect(withActual.differenceInr).toBe(70);

    const estimatedOnly = resolveRecordBill({ consumptionKwh: 200, actualCostInr: null }, flat);
    expect(estimatedOnly.basis).toBe('estimated');
    expect(estimatedOnly.amountInr).toBe(1450);
    expect(estimatedOnly.actualCostInr).toBeNull();
  });
});

describe('M03 Carbon Footprint Engine', () => {
  it('computes emissions with 0.727 explicitly marked illustrative', () => {
    const factor = createIllustrativeEmissionFactor('site-1');
    expect(factor.valueKgCo2ePerKwh).toBe(ILLUSTRATIVE_EMISSION_FACTOR_VALUE);
    expect(factor.provenanceStatus).toBe('illustrative');

    const est = calculateCarbonEmissions(400, factor);
    expect(est.emissionsKgCo2e).toBeCloseTo(290.8, 10);
    expect(est.emissionsTonnesCo2e).toBeCloseTo(0.2908, 10);
  });

  it('rejects negative/non-finite consumption or factor and blocks unsafe URL schemes', () => {
    const factor = createIllustrativeEmissionFactor('site-1');
    expect(() => calculateCarbonEmissions(-5, factor)).toThrow(RangeError);
    expect(() => calculateCarbonEmissions(Number.NaN, factor)).toThrow(RangeError);
    expect(() =>
      calculateCarbonEmissions(100, { ...factor, valueKgCo2ePerKwh: -0.1 })
    ).toThrow(RangeError);

    expect(isSafeHttpUrl('https://cea.nic.in/report')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,hi')).toBe(false);
  });
});

describe('M03 Billing-Period Normalization & Historical Comparisons', () => {
  it('uses strict inclusive UTC date semantics and rejects impossible calendar dates', () => {
    expect(calculateInclusiveDays('2026-06-01', '2026-06-01')).toBe(1);
    expect(calculateInclusiveDays('2026-06-01', '2026-06-30')).toBe(30);
    expect(calculateInclusiveDays('2026-08-01', '2026-08-31')).toBe(31);
    expect(calculateInclusiveDays('2024-02-01', '2024-02-29')).toBe(29); // leap year
    expect(isValidIsoDate('2026-02-29')).toBe(false);
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(validateBillingPeriod('2026-06-30', '2026-06-01').valid).toBe(false);
  });

  it('normalizes unequal billing periods and withholds misleading % change when incomparable', () => {
    // 28-day Feb (280 kWh = 10 kWh/day) vs 31-day Jan (310 kWh = 10 kWh/day) => 0% daily change
    const febVsJan = compareRecordsNormalized(
      { periodStart: '2026-02-01', periodEnd: '2026-02-28', consumptionKwh: 280 },
      { periodStart: '2026-01-01', periodEnd: '2026-01-31', consumptionKwh: 310 }
    );
    expect(febVsJan.comparable).toBe(true);
    expect(febVsJan.dailyDeltaPercent).toBeCloseTo(0, 10);
    expect(febVsJan.rawTotalPercentSafe).toBe(false);

    // 7-day stub vs 31-day full month => incomparable (ratio 4.43 > 1.35)
    expect(arePeriodsComparable(7, 31).comparable).toBe(false);
    const stubVsMonth = compareRecordsNormalized(
      { periodStart: '2026-03-01', periodEnd: '2026-03-07', consumptionKwh: 90 },
      { periodStart: '2026-02-01', periodEnd: '2026-02-28', consumptionKwh: 280 }
    );
    expect(stubVsMonth.comparable).toBe(false);
    expect(stubVsMonth.dailyDeltaPercent).toBeNull();

    const norm = calculateAverageDailyUsage(310, '2026-01-01', '2026-01-31');
    expect(norm.averageDailyKwh).toBeCloseTo(10, 10);
  });

  it('detects exact duplicates and overlapping periods without falsely flagging adjacent bills', () => {
    const existing = [
      makeRecord('r1', '2026-06-01', '2026-06-30', 300),
      makeRecord('r2', '2026-07-01', '2026-07-31', 310),
    ];

    // Adjacent August bill is clean
    const aug = findDuplicateAndOverlappingRecords(
      { periodStart: '2026-08-01', periodEnd: '2026-08-31' },
      existing
    );
    expect(aug.exactDuplicates).toHaveLength(0);
    expect(aug.overlapping).toHaveLength(0);

    // Exact duplicate June
    const dup = findDuplicateAndOverlappingRecords(
      { periodStart: '2026-06-01', periodEnd: '2026-06-30' },
      existing
    );
    expect(dup.exactDuplicates).toHaveLength(1);

    // Partial overlap
    const overlap = findDuplicateAndOverlappingRecords(
      { periodStart: '2026-06-15', periodEnd: '2026-07-15' },
      existing
    );
    expect(overlap.overlapping).toHaveLength(2);

    // Window summary withholds aggregate sums when overlaps exist
    const overlappedDataset = [
      ...existing,
      makeRecord('r3', '2026-06-15', '2026-07-15', 305),
    ];
    const audit = detectDatasetOverlaps(overlappedDataset);
    expect(audit.hasOverlaps).toBe(true);
    const summary = summarizePeriodWindow(
      overlappedDataset,
      createIllustrativeFlatTariff('site-1', 7, 0)
    );
    expect(summary.hasOverlapsOrDuplicates).toBe(true);
    expect(summary.totalKwh).toBeNull();
  });
});

describe('M03 Robust Statistical Anomaly Detection (Median + MAD)', () => {
  it('computes median and MAD accurately for odd and even sample sizes', () => {
    expect(computeMedian([10, 2, 8])).toBe(8);
    expect(computeMedian([10, 2, 8, 4])).toBe(6);
    expect(computeMad([10, 10, 12, 14])).toBe(1);
  });

  it('returns insufficient_data when fewer than minHistory preceding comparable periods exist', () => {
    const records = [
      makeRecord('1', '2026-01-01', '2026-01-31', 310),
      makeRecord('2', '2026-02-01', '2026-02-28', 280),
      makeRecord('3', '2026-03-01', '2026-03-31', 900), // only 2 preceding
      makeRecord('4', '2026-04-01', '2026-04-30', 300), // future relative to #3, must NOT leak back
    ];
    const eval3 = evaluateRecordAnomaly(records[2], records, { minHistory: 3 });
    expect(eval3.classification).toBe('insufficient_data');
    expect(eval3.comparableCount).toBe(2);
    expect(eval3.baselineMedianDailyKwh).toBeNull();
  });

  it('handles zero-variance history (MAD === 0) with positive median and zero median without division errors', () => {
    // Identical prior daily averages: 10 kWh/day each (300/30, 310/31, 300/30)
    const flatPositive = [
      makeRecord('1', '2026-04-01', '2026-04-30', 300),
      makeRecord('2', '2026-05-01', '2026-05-31', 310),
      makeRecord('3', '2026-06-01', '2026-06-30', 300),
      makeRecord('4', '2026-07-01', '2026-07-31', 372), // 12 kWh/day (+20% >= 15%)
      makeRecord('5', '2026-08-01', '2026-08-31', 217), // 7 kWh/day (-30%)
    ];
    const high = evaluateRecordAnomaly(flatPositive[3], flatPositive);
    expect(high.method).toBe('zero_variance_fallback');
    expect(high.baselineMadDailyKwh).toBe(0);
    expect(high.modifiedZScore).toBeNull();
    expect(high.classification).toBe('higher_than_expected');
    expect(Number.isFinite(high.deviationPercent)).toBe(true);

    // Lower-than-expected against flat history
    const flatPlusLow = [...flatPositive.slice(0, 3), flatPositive[4]];
    const low = evaluateRecordAnomaly(flatPlusLow[3], flatPlusLow);
    expect(low.classification).toBe('lower_than_expected');

    // All-zero prior baseline (median === 0, MAD === 0)
    const zeroHistory = [
      makeRecord('z1', '2026-01-01', '2026-01-31', 0),
      makeRecord('z2', '2026-02-01', '2026-02-28', 0),
      makeRecord('z3', '2026-03-01', '2026-03-31', 0),
      makeRecord('z4', '2026-04-01', '2026-04-30', 0),
      makeRecord('z5', '2026-05-01', '2026-05-31', 62), // 2 kWh/day above 0.5 floor
    ];
    const stillZero = evaluateRecordAnomaly(zeroHistory[3], zeroHistory);
    expect(stillZero.method).toBe('zero_baseline_fallback');
    expect(stillZero.classification).toBe('ordinary_variation');
    expect(stillZero.deviationPercent).toBeNull();

    const jumpFromZero = evaluateRecordAnomaly(zeroHistory[4], zeroHistory);
    expect(jumpFromZero.classification).toBe('higher_than_expected');
  });

  it('flags August authentically in synthetic School and Household demo bundles', () => {
    const school = createInitialDemoBundle('school');
    const schoolEvals = analyzeUsageAnomalies(school.records);
    const schoolAug = schoolEvals.find((e) => e.periodStart === '2026-08-01');
    expect(schoolAug?.classification).toBe('higher_than_expected');

    const home = createInitialDemoBundle('household');
    const homeEvals = analyzeUsageAnomalies(home.records);
    const homeAug = homeEvals.find((e) => e.periodStart === '2026-08-01');
    expect(homeAug?.classification).toBe('higher_than_expected');

    // Earliest 3 months explicitly report insufficient history
    expect(schoolEvals.slice(0, 3).every((e) => e.classification === 'insufficient_data')).toBe(
      true
    );
  });
});

describe('M05 CSV Import Validation & Formula-Injection Sanitization', () => {
  it('parses the provided sample CSV template cleanly', () => {
    const res = parseUsageCsv(SAMPLE_CSV_TEMPLATE, []);
    expect(res.valid).toBe(true);
    expect(res.counts.valid).toBe(3);
    expect(res.counts.invalid).toBe(0);
  });

  it('rejects empty CSV, missing required headers, and oversize row counts', () => {
    expect(parseUsageCsv('', []).valid).toBe(false);
    expect(parseUsageCsv('start,end,units\n2026-01-01,2026-01-31,100', []).valid).toBe(false);

    const manyRows = [
      'period_start,period_end,consumption_kwh',
      '2026-01-01,2026-01-31,100',
      '2026-02-01,2026-02-28,110',
      '2026-03-01,2026-03-31,120',
    ].join('\n');
    expect(parseUsageCsv(manyRows, [], { maxRows: 2 }).valid).toBe(false);
  });

  it('preserves invalid rows, detects in-file & existing duplicates, and flags overlaps', () => {
    const existing = [makeRecord('e1', '2026-01-01', '2026-01-31', 300)];
    const csv = [
      'period_start,period_end,consumption_kwh,actual_cost_inr,notes',
      '2026-01-01,2026-01-31,300,2100,Duplicate of existing',
      '2026-02-01,2026-02-28,280,,Valid February',
      '2026-02-01,2026-02-28,290,,Duplicate inside file',
      '2026-02-15,2026-03-15,310,,Overlaps February',
      '2026-04-30,2026-04-01,200,,Inverted date range',
      '2026-05-01,2026-05-31,-50,,Negative consumption',
      '2026-06-01,2026-06-30,abc,xyz,Non-numeric values',
    ].join('\n');

    const res = parseUsageCsv(csv, existing);
    expect(res.valid).toBe(true);
    expect(res.totalDataRows).toBe(7);
    expect(res.counts.duplicateExisting).toBe(1);
    expect(res.counts.valid).toBe(1);
    expect(res.counts.duplicateInFile).toBe(1);
    expect(res.counts.overlapWarning).toBe(1);
    expect(res.counts.invalid).toBe(3);
    // Every single row preserved for explicit preview feedback
    expect(res.rows).toHaveLength(7);
  });

  it('neutralizes spreadsheet formula-injection triggers on CSV export', () => {
    expect(sanitizeCsvCell('=SUM(A1:A10)')).toBe("'=SUM(A1:A10)");
    expect(sanitizeCsvCell('+cmd|calc')).toBe("'+cmd|calc");
    expect(sanitizeCsvCell('-2+3')).toBe("'-2+3");
    expect(sanitizeCsvCell('@HYPERLINK("http://evil")')).toBe('\'@HYPERLINK("http://evil")');
    expect(sanitizeCsvCell('  =1+1')).toBe("'  =1+1");
    expect(sanitizeCsvCell('Regular bill note')).toBe('Regular bill note');

    const exported = exportUsageRecordsToCsv([
      {
        periodStart: '2026-01-01',
        periodEnd: '2026-01-31',
        consumptionKwh: 320,
        actualCostInr: 2240,
        notes: '=CMD() malicious formula',
      },
    ]);
    expect(exported).toContain("'=CMD() malicious formula");
  });
});
