import Papa from 'papaparse';
import type {
  AnomalyEvaluation,
  DateRangePreset,
  DeterministicRecommendation,
  GoalProgressEvaluation,
  WorkspaceBundle,
  WorkspaceReportData,
} from '../types/energy';
import { calculateCarbonEmissions } from './carbon';
import { filterRecordsByRange } from './comparison';
import { sanitizeCsvCell } from './csv';
import {
  calculateAverageDailyUsage,
  detectDatasetOverlaps,
  sortRecordsChronologically,
} from './normalization';
import { resolveRecordBill } from './tariff';

export function buildWorkspaceReport(
  bundle: WorkspaceBundle,
  allAnomalies: AnomalyEvaluation[],
  recommendations: DeterministicRecommendation[],
  goalEvaluations: GoalProgressEvaluation[],
  rangePreset: DateRangePreset = 'all',
  customStart?: string,
  customEnd?: string,
  generatedAt = new Date().toISOString()
): WorkspaceReportData {
  const filtered = filterRecordsByRange(bundle.records, rangePreset, customStart, customEnd);
  const orderedAsc = sortRecordsChronologically(filtered, 'asc');
  const overlapAudit = detectDatasetOverlaps(orderedAsc);

  const filteredIds = new Set(orderedAsc.map((r) => r.id));
  const anomalies = allAnomalies.filter((a) => filteredIds.has(a.usageRecordId));

  let totalKwh = 0;
  let totalDays = 0;
  let totalBillInr = 0;
  let actualBillCount = 0;
  let estimatedBillCount = 0;
  let estimatedEmissionsKgCo2e = 0;

  const reportRecords = orderedAsc.map((record) => {
    const norm = calculateAverageDailyUsage(
      record.consumptionKwh,
      record.periodStart,
      record.periodEnd
    );
    const resolved = resolveRecordBill(record, bundle.tariff);
    const carbon = calculateCarbonEmissions(record.consumptionKwh, bundle.emissionFactor);

    totalKwh += record.consumptionKwh;
    totalDays += norm.days;
    totalBillInr += resolved.amountInr;
    if (resolved.basis === 'actual') actualBillCount += 1;
    else estimatedBillCount += 1;
    estimatedEmissionsKgCo2e += carbon.emissionsKgCo2e;

    return {
      id: record.id,
      periodStart: record.periodStart,
      periodEnd: record.periodEnd,
      days: norm.days,
      consumptionKwh: record.consumptionKwh,
      averageDailyKwh: norm.averageDailyKwh,
      billInr: resolved.amountInr,
      billBasis: resolved.basis,
      emissionsKgCo2e: carbon.emissionsKgCo2e,
      source: record.source,
      notes: record.notes,
    };
  });

  let dateRangeLabel = 'No recorded periods';
  if (orderedAsc.length > 0) {
    const first = orderedAsc[0].periodStart;
    const last = orderedAsc[orderedAsc.length - 1].periodEnd;
    dateRangeLabel = `${first} to ${last}`;
  }

  const methodologyNotes: string[] = [
    'Consumption normalization: Billing period duration is inclusive (start and end dates included). Average daily usage equals consumption_kwh ÷ inclusive days.',
    bundle.tariff.tariffType === 'progressive_slab'
      ? `Tariff calculation: Progressive slab tariff “${bundle.tariff.name}” with ₹${bundle.tariff.fixedChargeInr.toFixed(2)} fixed charge.${bundle.tariff.isIllustrative ? ' Marked illustrative — verify against utility bill.' : ''}`
      : `Tariff calculation: Flat rate tariff “${bundle.tariff.name}” at ₹${bundle.tariff.flatRatePerKwh.toFixed(2)}/kWh + ₹${bundle.tariff.fixedChargeInr.toFixed(2)} fixed charge.${bundle.tariff.isIllustrative ? ' Marked illustrative — verify against utility bill.' : ''}`,
    `Cost basis: Actual utility bill amounts are preferred when recorded (${actualBillCount} actual, ${estimatedBillCount} estimated in this report window).`,
    `Carbon emissions: Calculated as kWh × ${bundle.emissionFactor.valueKgCo2ePerKwh} ${bundle.emissionFactor.unit} (${bundle.emissionFactor.region}, ${bundle.emissionFactor.referenceYear}; status: ${bundle.emissionFactor.provenanceStatus}; source: ${bundle.emissionFactor.sourceName}).`,
    'Anomaly detection: Modified z-score using median and Median Absolute Deviation (MAD) across preceding comparable billing periods (minimum 3 prior comparable periods within 1.35× length ratio). Statistical flags indicate variation, not proven faults.',
    'Simulated vs. observed figures: Virtual auditor scenarios and appliance recommendations represent estimated impacts based on entered wattages, duty cycles, and hours. Reduction goals are evaluated exclusively against actual recorded bills.',
  ];

  if (bundle.isSyntheticDemo) {
    methodologyNotes.unshift(
      'Synthetic demonstration dataset: All records, scenarios, actions, and goals in this report come from an isolated synthetic preview and do not represent a real metered building.'
    );
  }
  if (overlapAudit.hasDuplicates || overlapAudit.hasOverlaps) {
    methodologyNotes.unshift(
      'Overlap warning: Duplicate or overlapping billing periods exist inside this date range. Review individual rows carefully because additive totals may double-count shared days.'
    );
  }

  return {
    generatedAt,
    workspaceName: bundle.site.name,
    siteType: bundle.site.siteType,
    isSyntheticDemo: bundle.isSyntheticDemo,
    currencyCode: bundle.site.currencyCode,
    dateRangeLabel,
    recordCount: reportRecords.length,
    totalKwh,
    averageDailyKwh: totalDays > 0 ? totalKwh / totalDays : null,
    totalBillInr,
    actualBillCount,
    estimatedBillCount,
    estimatedEmissionsKgCo2e,
    estimatedEmissionsTonnesCo2e: estimatedEmissionsKgCo2e / 1000,
    emissionFactor: bundle.emissionFactor,
    tariff: bundle.tariff,
    profile: bundle.profile,
    records: reportRecords,
    anomalies,
    overlapAudit,
    recommendations,
    scenarios: bundle.scenarios,
    actions: bundle.actions,
    goalEvaluations,
    methodologyNotes,
  };
}

/**
 * Exports the report's billing period rows + key scenario/action/goal tables into a single
 * spreadsheet-safe CSV with formula-injection neutralization on every cell.
 */
export function exportReportSummaryToCsv(report: WorkspaceReportData): string {
  const rows: string[][] = [
    ['section', 'item_or_period', 'metric_1', 'metric_2', 'metric_3', 'status_or_basis', 'notes'],
    [
      'metadata',
      sanitizeCsvCell(report.workspaceName),
      sanitizeCsvCell(report.siteType),
      sanitizeCsvCell(report.dateRangeLabel),
      sanitizeCsvCell(report.generatedAt),
      report.isSyntheticDemo ? 'synthetic_demo' : 'workspace',
      sanitizeCsvCell(
        `WattWise Report · Emission factor: ${report.emissionFactor.valueKgCo2ePerKwh} ${report.emissionFactor.unit} (${report.emissionFactor.provenanceStatus})`
      ),
    ],
  ];

  for (const r of report.records) {
    rows.push([
      'usage_record',
      sanitizeCsvCell(`${r.periodStart} to ${r.periodEnd}`),
      sanitizeCsvCell(`${r.consumptionKwh.toFixed(2)} kWh`),
      sanitizeCsvCell(`${r.averageDailyKwh.toFixed(2)} kWh/day (${r.days}d)`),
      sanitizeCsvCell(`INR ${r.billInr.toFixed(2)}`),
      sanitizeCsvCell(r.billBasis),
      sanitizeCsvCell(r.notes ?? ''),
    ]);
  }

  for (const a of report.anomalies) {
    if (a.classification === 'higher_than_expected' || a.classification === 'lower_than_expected') {
      rows.push([
        'anomaly',
        sanitizeCsvCell(`${a.periodStart} to ${a.periodEnd}`),
        sanitizeCsvCell(a.classification),
        sanitizeCsvCell(
          a.deviationPercent !== null ? `${a.deviationPercent.toFixed(1)}%` : 'n/a'
        ),
        sanitizeCsvCell(`${a.averageDailyKwh.toFixed(2)} kWh/day`),
        sanitizeCsvCell(a.reviewStatus),
        sanitizeCsvCell(a.userNote ?? a.summary),
      ]);
    }
  }

  for (const s of report.scenarios) {
    rows.push([
      'saved_scenario_simulated',
      sanitizeCsvCell(s.name),
      sanitizeCsvCell(`Baseline ${s.summarySnapshot.baselineKwh.toFixed(2)} kWh`),
      sanitizeCsvCell(`Saved ${s.summarySnapshot.savedKwh.toFixed(2)} kWh (${s.summarySnapshot.reductionPercent.toFixed(1)}%)`),
      sanitizeCsvCell(`INR ${s.summarySnapshot.savedCostInr.toFixed(2)}/mo`),
      sanitizeCsvCell(s.summarySnapshot.costMethod),
      sanitizeCsvCell(s.description ?? 'Simulated appliance estimate'),
    ]);
  }

  for (const act of report.actions) {
    rows.push([
      'conservation_action',
      sanitizeCsvCell(act.title),
      sanitizeCsvCell(
        act.estimatedMonthlySavingKwh !== null
          ? `Est. ${act.estimatedMonthlySavingKwh.toFixed(1)} kWh/mo`
          : 'Not estimated'
      ),
      sanitizeCsvCell(act.difficulty),
      sanitizeCsvCell(act.targetDate ?? ''),
      sanitizeCsvCell(act.status),
      sanitizeCsvCell(act.notes ?? act.description ?? ''),
    ]);
  }

  for (const ev of report.goalEvaluations) {
    rows.push([
      'reduction_goal_observed',
      sanitizeCsvCell(ev.goal.title),
      sanitizeCsvCell(`Target: ${ev.goal.targetValue} (${ev.goal.metricType})`),
      sanitizeCsvCell(
        ev.observedReductionKwh !== null
          ? `Observed ${ev.observedReductionKwh.toFixed(1)} kWh`
          : 'Awaiting data'
      ),
      sanitizeCsvCell(ev.goal.targetDate),
      sanitizeCsvCell(ev.status),
      sanitizeCsvCell(ev.evidenceNote),
    ]);
  }

  return Papa.unparse(rows, { newline: '\r\n' });
}

/**
 * Builds a clean, portable JSON export of the entire active workspace.
 */
export function buildWorkspaceExportJson(
  bundle: WorkspaceBundle,
  exportedAt = new Date().toISOString()
): string {
  const payload = {
    product: 'WattWise',
    schema: 'wattwise-workspace-export',
    schemaVersion: '1.0',
    exportedAt,
    isSyntheticDemo: bundle.isSyntheticDemo,
    workspace: {
      name: bundle.site.name,
      siteType: bundle.site.siteType,
      currencyCode: bundle.site.currencyCode,
      defaultRatePerKwh: bundle.site.defaultRatePerKwh,
      operatingDaysPerWeek: bundle.profile.operatingDaysPerWeek,
      scheduleNotes: bundle.profile.scheduleNotes,
      holidayNotes: bundle.profile.holidayNotes,
    },
    tariff: {
      name: bundle.tariff.name,
      tariffType: bundle.tariff.tariffType,
      flatRatePerKwh: bundle.tariff.flatRatePerKwh,
      fixedChargeInr: bundle.tariff.fixedChargeInr,
      isIllustrative: bundle.tariff.isIllustrative,
      notes: bundle.tariff.notes,
      slabs: bundle.tariff.slabs,
    },
    emissionFactor: {
      valueKgCo2ePerKwh: bundle.emissionFactor.valueKgCo2ePerKwh,
      unit: bundle.emissionFactor.unit,
      region: bundle.emissionFactor.region,
      referenceYear: bundle.emissionFactor.referenceYear,
      sourceName: bundle.emissionFactor.sourceName,
      sourceUrl: bundle.emissionFactor.sourceUrl,
      provenanceStatus: bundle.emissionFactor.provenanceStatus,
    },
    records: bundle.records,
    anomalyReviews: Object.values(bundle.anomalyReviews),
    appliances: bundle.appliances,
    scenarios: bundle.scenarios,
    actions: bundle.actions,
    goals: bundle.goals,
  };
  return JSON.stringify(payload, null, 2);
}
