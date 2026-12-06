import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  Download,
  ExternalLink,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { AnimatedNumber } from '../../components/MotionPrimitives';
import {
  EmptyStateCard,
  InlineNotice,
  WorkspaceLoadingSkeleton,
} from '../../components/StateFeedback';
import { UsageBarChart, type BarChartDatum } from '../../components/UsageBarChart';
import { useWorkspace } from '../../context/WorkspaceContext';
import { computeMedian, getAnomalyClassificationLabel } from '../../engine/anomaly';
import { calculateCarbonEmissions, formatCo2e, isSafeHttpUrl } from '../../engine/carbon';
import {
  compareRecordsNormalized,
  filterRecordsByRange,
  summarizePeriodWindow,
} from '../../engine/comparison';
import { formatInr, formatKwh } from '../../engine/consumption';
import { exportUsageRecordsToCsv } from '../../engine/csv';
import {
  calculateAverageDailyUsage,
  formatPeriodLabel,
  sortRecordsChronologically,
} from '../../engine/normalization';
import { resolveRecordBill } from '../../engine/tariff';
import type {
  AnalysisTab,
  AnomalyClassification,
  DateRangePreset,
  UsageRecord,
} from '../../types/energy';
import { InvestigationDetailPanel } from './InvestigationDetailPanel';

interface EnergyAnalysisPageProps {
  activeTab: AnalysisTab;
  onTabChange: (tab: AnalysisTab) => void;
  initialInvestigationId?: string | null;
  onConsumeInitialInvestigation?: () => void;
  onOpenAddRecord: () => void;
  onOpenEditRecord: (record: UsageRecord) => void;
  onOpenDeleteRecord: (record: UsageRecord) => void;
  onOpenCsvImport: () => void;
}

function downloadSafeCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

const CLASSIFICATION_TEXT_STYLES: Record<AnomalyClassification, string> = {
  higher_than_expected: 'text-[#8C642D] font-medium',
  lower_than_expected: 'text-[#193C31] font-medium',
  ordinary_variation: 'text-[#586B60]',
  insufficient_data: 'text-[#586B60]',
};

export const EnergyAnalysisPage: React.FC<EnergyAnalysisPageProps> = ({
  activeTab,
  onTabChange,
  initialInvestigationId,
  onConsumeInitialInvestigation,
  onOpenAddRecord,
  onOpenEditRecord,
  onOpenDeleteRecord,
  onOpenCsvImport,
}) => {
  const {
    bundle,
    anomalies,
    anomaliesByRecordId,
    overlapAudit,
    isDemoPreview,
    hasUnsavedPreviewChanges,
    workspaceLoading,
    workspaceError,
    refreshActiveWorkspace,
    canWrite,
    saveAnomalyReview,
  } = useWorkspace();

  // Usage history controls
  const [rangePreset, setRangePreset] = useState<DateRangePreset>('last_6');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [chartMetric, setChartMetric] = useState<'total' | 'daily'>('total');
  const [showDataTable, setShowDataTable] = useState(true);

  // Records tab filters
  const [recordYearFilter, setRecordYearFilter] = useState<string>('all');
  const [recordQuery, setRecordQuery] = useState('');

  // Investigations tab filters & drawer
  const [anomalyFilter, setAnomalyFilter] = useState<
    'all' | 'flagged' | 'ordinary' | 'insufficient'
  >('all');
  const [inspectedRecordId, setInspectedRecordId] = useState<string | null>(null);

  useEffect(() => {
    if (initialInvestigationId) {
      setInspectedRecordId(initialInvestigationId);
      onConsumeInitialInvestigation?.();
    }
  }, [initialInvestigationId, onConsumeInitialInvestigation]);

  const orderedAsc = useMemo(
    () => sortRecordsChronologically(bundle.records, 'asc'),
    [bundle.records]
  );

  const historyRecords = useMemo(
    () => filterRecordsByRange(orderedAsc, rangePreset, customStart, customEnd),
    [orderedAsc, rangePreset, customStart, customEnd]
  );

  const historySummary = useMemo(
    () => summarizePeriodWindow(historyRecords, bundle.tariff),
    [historyRecords, bundle.tariff]
  );

  const historyCarbon = useMemo(() => {
    if (historySummary.totalKwh === null) return null;
    return calculateCarbonEmissions(historySummary.totalKwh, bundle.emissionFactor);
  }, [historySummary.totalKwh, bundle.emissionFactor]);

  const latestComparison = useMemo(() => {
    if (historyRecords.length < 2) return null;
    const latest = historyRecords[historyRecords.length - 1];
    const prior = historyRecords[historyRecords.length - 2];
    return {
      latest,
      prior,
      result: compareRecordsNormalized(latest, prior),
    };
  }, [historyRecords]);

  const availableYears = useMemo(() => {
    const years = new Set<string>();
    for (const r of bundle.records) {
      years.add(r.periodStart.slice(0, 4));
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [bundle.records]);

  const filteredRecordsDesc = useMemo(() => {
    const q = recordQuery.trim().toLowerCase();
    return sortRecordsChronologically(bundle.records, 'desc').filter((r) => {
      if (recordYearFilter !== 'all' && !r.periodStart.startsWith(recordYearFilter)) {
        return false;
      }
      if (q) {
        const label = formatPeriodLabel(r.periodStart, r.periodEnd, 'long').toLowerCase();
        const note = (r.notes ?? '').toLowerCase();
        if (
          !label.includes(q) &&
          !note.includes(q) &&
          !r.periodStart.includes(q) &&
          !r.periodEnd.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [bundle.records, recordYearFilter, recordQuery]);

  const filteredAnomaliesDesc = useMemo(() => {
    const desc = [...anomalies].reverse();
    if (anomalyFilter === 'flagged') {
      return desc.filter(
        (a) =>
          a.classification === 'higher_than_expected' ||
          a.classification === 'lower_than_expected'
      );
    }
    if (anomalyFilter === 'ordinary') {
      return desc.filter((a) => a.classification === 'ordinary_variation');
    }
    if (anomalyFilter === 'insufficient') {
      return desc.filter((a) => a.classification === 'insufficient_data');
    }
    return desc;
  }, [anomalies, anomalyFilter]);

  const flaggedCount = useMemo(
    () =>
      anomalies.filter(
        (a) =>
          a.classification === 'higher_than_expected' ||
          a.classification === 'lower_than_expected'
      ).length,
    [anomalies]
  );

  const inspectedEvaluation = inspectedRecordId
    ? anomaliesByRecordId[inspectedRecordId] ?? null
    : null;

  if (workspaceLoading) {
    return <WorkspaceLoadingSkeleton title="Loading energy analysis…" />;
  }

  if (workspaceError && !isDemoPreview) {
    return (
      <InlineNotice
        tone="error"
        title="Could not load energy analysis"
        action={
          <button
            type="button"
            onClick={() => void refreshActiveWorkspace()}
            className="min-h-[44px] px-4 rounded-[8px] bg-[#FFFFFF] border border-[#DFB4B4] text-[#5C1A1A] text-xs font-medium"
          >
            Retry
          </button>
        }
      >
        {workspaceError}
      </InlineNotice>
    );
  }

  const chartData: BarChartDatum[] = historyRecords.map((rec) => {
    const norm = calculateAverageDailyUsage(rec.consumptionKwh, rec.periodStart, rec.periodEnd);
    const evalItem = anomaliesByRecordId[rec.id];
    const bill = resolveRecordBill(rec, bundle.tariff);
    return {
      id: rec.id,
      shortLabel: formatPeriodLabel(rec.periodStart, rec.periodEnd, 'short'),
      fullLabel: formatPeriodLabel(rec.periodStart, rec.periodEnd, 'long'),
      value: chartMetric === 'daily' ? norm.averageDailyKwh : rec.consumptionKwh,
      secondaryText:
        chartMetric === 'daily'
          ? `${formatKwh(rec.consumptionKwh, 0)} over ${norm.days} days · ${formatInr(bill.amountInr, 0)} (${bill.basis})`
          : `${norm.averageDailyKwh.toFixed(1)} kWh/day (${norm.days} days) · ${formatInr(bill.amountInr, 0)} (${bill.basis})`,
      classification: evalItem?.classification,
      isOverlapping: overlapAudit.affectedRecordIds.includes(rec.id),
    };
  });

  const referenceMedian =
    historyRecords.length >= 3
      ? computeMedian(chartData.map((d) => d.value))
      : null;

  const hasUnequalPeriods =
    historyRecords.length > 1 &&
    new Set(
      historyRecords.map(
        (r) => calculateAverageDailyUsage(r.consumptionKwh, r.periodStart, r.periodEnd).days
      )
    ).size > 1;

  const handleExportCsv = () => {
    const csv = exportUsageRecordsToCsv(orderedAsc);
    const safeName = bundle.site.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    downloadSafeCsv(`${safeName || 'wattwise'}-records.csv`, csv);
  };

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-[#586B60]">
            {isDemoPreview
              ? hasUnsavedPreviewChanges
                ? 'Synthetic demo data · Unsaved preview changes'
                : 'Synthetic demo data'
              : 'Recorded workspace data'}
            <span aria-hidden="true"> · </span>
            <span className="tabular-nums">
              {bundle.records.length} record{bundle.records.length === 1 ? '' : 's'}
            </span>
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#193C31] tracking-tight">
            Energy analysis
          </h1>
          <p className="text-sm text-[#586B60]">
            Usage history, normalized daily comparisons, electricity records, and statistical
            investigations.
          </p>
        </div>

        {canWrite && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onOpenCsvImport}
              className="min-h-[44px] px-4 rounded-[8px] bg-[#FFFFFF] border border-[#D8DED3] text-[#193C31] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#E2EBD6] transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4" />
              <span>Import CSV</span>
            </button>
            <button
              type="button"
              onClick={onOpenAddRecord}
              className="min-h-[44px] px-4 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#222925] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Add record</span>
            </button>
          </div>
        )}
      </div>

      {/* Three approved subsections: Usage history | Records | Investigations */}
      <div
        className="inline-flex flex-wrap gap-1 p-1 rounded-xl bg-[#FFFFFF] border border-[#D8DED3] shadow-atlas"
        role="tablist"
        aria-label="Energy analysis sections"
      >
        {(
          [
            { id: 'history', label: 'Usage history' },
            { id: 'records', label: `Records (${bundle.records.length})` },
            {
              id: 'investigations',
              label:
                flaggedCount > 0 ? `Investigations (${flaggedCount})` : 'Investigations',
            },
          ] as const
        ).map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onTabChange(tab.id)}
              className={`min-h-[44px] px-4 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
                isActive
                  ? 'bg-[#193C31] text-[#FFFFFF] shadow-sm'
                  : 'text-[#586B60] hover:text-[#193C31] hover:bg-[#F4F3EC]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Global overlap warning if overlapping/duplicate periods exist */}
      {(overlapAudit.hasOverlaps || overlapAudit.hasDuplicates) && (
        <InlineNotice tone="warning" title="Overlapping billing periods detected">
          {overlapAudit.overlapPairs.length + overlapAudit.duplicatePairs.length} pair
          {overlapAudit.overlapPairs.length + overlapAudit.duplicatePairs.length === 1 ? '' : 's'}{' '}
          of billing periods overlap in this workspace. Aggregate kWh, cost, and carbon sums are
          withheld until overlapping dates are corrected to avoid double-counting.
        </InlineNotice>
      )}

      {/* Empty state if zero records across workspace */}
      {bundle.records.length === 0 ? (
        <EmptyStateCard
          title="No electricity records in this workspace"
          description="Add your first billing period manually or import a CSV spreadsheet to analyze usage trends, estimate costs, and run anomaly checks."
          primaryAction={
            canWrite ? (
              <button
                type="button"
                onClick={onOpenAddRecord}
                className="min-h-[44px] px-5 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#222925]"
              >
                <Plus className="w-4 h-4" />
                <span>Add first record</span>
              </button>
            ) : undefined
          }
          secondaryAction={
            canWrite ? (
              <button
                type="button"
                onClick={onOpenCsvImport}
                className="min-h-[44px] px-5 rounded-[8px] bg-[#FFFFFF] border border-[#D8DED3] text-[#193C31] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#E2EBD6]"
              >
                <Upload className="w-4 h-4" />
                <span>Import CSV</span>
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* ================================================================= */}
          {/* TAB 1: USAGE HISTORY                                              */}
          {/* ================================================================= */}
          {activeTab === 'history' && (
            <div className="space-y-6">
              {/* Filter bar: Date range + Metric mode */}
              <div className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-[#586B60] mr-1">Date range:</span>
                  {(
                    [
                      { id: 'last_6', label: 'Last 6' },
                      { id: 'last_12', label: 'Last 12' },
                      { id: 'all', label: 'All' },
                      { id: 'custom', label: 'Custom' },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setRangePreset(preset.id)}
                      className={`min-h-[40px] px-3 rounded-[6px] text-xs font-medium border whitespace-nowrap transition-colors ${
                        rangePreset === preset.id
                          ? 'bg-[#E2EBD6] border-[#648575] text-[#193C31]'
                          : 'bg-[#FFFFFF] border-[#D8DED3] text-[#586B60] hover:text-[#222925]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}

                  {rangePreset === 'custom' && (
                    <div className="flex flex-wrap items-center gap-2 pl-1">
                      <input
                        type="date"
                        aria-label="Custom range start date"
                        value={customStart}
                        onChange={(e) => setCustomStart(e.target.value)}
                        className="min-h-[40px] px-2.5 rounded-[6px] border border-[#D8DED3] text-xs tabular-nums"
                      />
                      <span className="text-xs text-[#586B60]">to</span>
                      <input
                        type="date"
                        aria-label="Custom range end date"
                        value={customEnd}
                        onChange={(e) => setCustomEnd(e.target.value)}
                        className="min-h-[40px] px-2.5 rounded-[6px] border border-[#D8DED3] text-xs tabular-nums"
                      />
                    </div>
                  )}
                </div>

                <div
                  className="inline-flex p-1 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3] self-start lg:self-auto"
                  role="group"
                  aria-label="Chart comparison basis"
                >
                  <button
                    type="button"
                    onClick={() => setChartMetric('total')}
                    className={`min-h-[38px] px-3 rounded-[6px] text-xs font-medium whitespace-nowrap transition-colors ${
                      chartMetric === 'total'
                        ? 'bg-[#FFFFFF] text-[#193C31] border border-[#D8DED3]'
                        : 'text-[#586B60] hover:text-[#222925]'
                    }`}
                  >
                    Total (kWh)
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMetric('daily')}
                    className={`min-h-[38px] px-3 rounded-[6px] text-xs font-medium whitespace-nowrap transition-colors ${
                      chartMetric === 'daily'
                        ? 'bg-[#FFFFFF] text-[#193C31] border border-[#D8DED3]'
                        : 'text-[#586B60] hover:text-[#222925]'
                    }`}
                  >
                    Daily avg (kWh/day)
                  </button>
                </div>
              </div>

              {historyRecords.length === 0 ? (
                <InlineNotice tone="info">
                  No records match the selected date range. Widen the custom dates or switch to
                  All.
                </InlineNotice>
              ) : (
                <>
                  {/* Main chart card */}
                  <section className="atlas-surface rounded-2xl p-6 space-y-5">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div>
                        <h2 className="text-lg font-semibold text-[#222925]">
                          {chartMetric === 'daily'
                            ? 'Daily-normalized electricity consumption'
                            : 'Billing-period electricity consumption'}
                        </h2>
                        <p className="text-xs text-[#586B60] mt-0.5">
                          {chartMetric === 'daily'
                            ? 'Period consumption divided by inclusive billing days for fair comparison across unequal months.'
                            : hasUnequalPeriods
                              ? 'Billing lengths vary in this range. Switch to Daily avg (kWh/day) for normalized comparisons.'
                              : 'Total electricity consumed per recorded billing period.'}
                        </p>
                      </div>
                      {latestComparison && (
                        <div className="text-xs text-[#586B60] sm:text-right tabular-nums">
                          <p className="font-medium text-[#222925]">
                            Latest vs prior daily rate:{' '}
                            {latestComparison.result.dailyDeltaPercent !== null
                              ? `${latestComparison.result.dailyDeltaPercent >= 0 ? '+' : ''}${latestComparison.result.dailyDeltaPercent.toFixed(1)}%`
                              : 'Not comparable'}
                          </p>
                          <p>{latestComparison.result.note}</p>
                        </div>
                      )}
                    </div>

                    <UsageBarChart
                      data={chartData}
                      unit={chartMetric === 'daily' ? 'kWh/day' : 'kWh'}
                      yAxisLabel={chartMetric === 'daily' ? 'Daily average' : 'Consumption'}
                      xAxisLabel="Billing period"
                      ariaLabel={`Electricity consumption chart (${chartMetric === 'daily' ? 'kWh per day' : 'total kWh'})`}
                      valueDecimals={chartMetric === 'daily' ? 1 : 0}
                      referenceLineValue={referenceMedian}
                      referenceLineLabel={
                        referenceMedian !== null
                          ? `Window median: ${referenceMedian.toFixed(chartMetric === 'daily' ? 1 : 0)} ${chartMetric === 'daily' ? 'kWh/day' : 'kWh'}`
                          : undefined
                      }
                      onSelectBar={(id) => setInspectedRecordId(id)}
                    />
                  </section>

                  {/* Compact summary strip: Expenditure + Carbon provenance */}
                  <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="atlas-surface rounded-2xl p-6 space-y-3 tabular-nums">
                      <h3 className="text-sm font-semibold text-[#193C31]">
                        Expenditure breakdown ({historyRecords.length} period
                        {historyRecords.length === 1 ? '' : 's'})
                      </h3>
                      {historySummary.hasOverlapsOrDuplicates ? (
                        <p className="text-xs text-[#8C642D]">
                          Summed expenditure paused due to overlapping billing periods in this range.
                        </p>
                      ) : (
                        <dl className="space-y-2 text-sm">
                          <div className="flex justify-between gap-4 border-b border-[#D8DED3] pb-2">
                            <dt className="text-[#586B60]">Total consumption</dt>
                            <dd className="font-mono font-semibold text-[#193C31]">
                              <AnimatedNumber
                                value={historySummary.totalKwh ?? 0}
                                format={(v) => formatKwh(v, 1)}
                                durationMs={360}
                              />
                            </dd>
                          </div>
                          <div className="flex justify-between gap-4 border-b border-[#D8DED3] pb-2">
                            <dt className="text-[#586B60]">Weighted daily average</dt>
                            <dd className="font-medium text-[#222925]">
                              {(historySummary.weightedDailyKwh ?? 0).toFixed(2)} kWh/day (
                              {historySummary.totalDays} days)
                            </dd>
                          </div>
                          <div className="flex justify-between gap-4 border-b border-[#D8DED3] pb-2">
                            <dt className="text-[#586B60]">
                              Recorded actual bills ({historySummary.actualBillCount})
                            </dt>
                            <dd className="font-medium text-[#222925]">
                              {historySummary.actualBillCount > 0
                                ? formatInr(historySummary.totalActualBillsInr ?? 0)
                                : 'None entered'}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-4">
                            <dt className="text-[#586B60]">
                              Tariff-estimated total (all {historySummary.recordCount})
                            </dt>
                            <dd className="font-medium text-[#222925]">
                              {formatInr(historySummary.totalEstimatedBillsInr ?? 0)}
                            </dd>
                          </div>
                        </dl>
                      )}
                      <p className="text-xs text-[#586B60]">
                        Actual user-entered bills are kept strictly separate from tariff estimates.
                      </p>
                    </div>

                    <div className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] p-6 space-y-3 tabular-nums">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-[#193C31]">
                          Estimated carbon footprint
                        </h3>
                        <span className="text-xs font-medium text-[#586B60]">
                          {bundle.emissionFactor.provenanceStatus === 'illustrative'
                            ? 'Illustrative factor'
                            : 'Sourced factor'}
                        </span>
                      </div>

                      {historyCarbon ? (
                        <div>
                          <p className="text-2xl font-semibold text-[#193C31]">
                            {formatCo2e(historyCarbon.emissionsKgCo2e, 1)}
                          </p>
                          <p className="text-xs text-[#586B60] mt-1">
                            {historyCarbon.emissionsTonnesCo2e.toFixed(3)} t CO₂e across{' '}
                            {formatKwh(historyCarbon.consumptionKwh, 1)}
                          </p>
                        </div>
                      ) : (
                        <p className="text-xs text-[#8A6116]">
                          Total emissions paused due to overlapping billing periods in this range.
                        </p>
                      )}

                      <div className="text-xs text-[#586B60] space-y-1 border-t border-[#D8DED3] pt-3 leading-relaxed">
                        <p>
                          Factor:{' '}
                          <strong className="text-[#222925]">
                            {bundle.emissionFactor.valueKgCo2ePerKwh} {bundle.emissionFactor.unit}
                          </strong>{' '}
                          · {bundle.emissionFactor.region} ({bundle.emissionFactor.referenceYear})
                        </p>
                        <p>
                          Source: {bundle.emissionFactor.sourceName}
                          {bundle.emissionFactor.sourceUrl &&
                            isSafeHttpUrl(bundle.emissionFactor.sourceUrl) && (
                              <>
                                {' '}
                                <a
                                  href={bundle.emissionFactor.sourceUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 text-[#193C31] underline underline-offset-2"
                                >
                                  <span>reference</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              </>
                            )}
                        </p>
                      </div>
                    </div>
                  </section>

                  {/* Accessible chart data table */}
                  <section className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] p-6 space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="text-sm font-semibold text-[#193C31]">
                        Chart data table (accessible view)
                      </h3>
                      <button
                        type="button"
                        onClick={() => setShowDataTable((prev) => !prev)}
                        aria-expanded={showDataTable}
                        className="text-xs font-medium text-[#193C31] hover:underline underline-offset-2 min-h-[36px] px-2"
                      >
                        {showDataTable ? 'Hide table' : 'Show table'}
                      </button>
                    </div>

                    {showDataTable && (
                      <div className="overflow-x-auto border border-[#D8DED3] rounded-[8px]">
                        <table className="w-full text-left text-xs border-collapse tabular-nums">
                          <caption className="sr-only">
                            Electricity consumption, daily average, actual or estimated bill, and
                            carbon emissions for the selected billing periods
                          </caption>
                          <thead className="bg-[#F4F3EC] text-[#586B60] border-b border-[#D8DED3]">
                            <tr>
                              <th className="py-2.5 px-3 font-medium">Billing period</th>
                              <th className="py-2.5 px-3 font-medium text-right">Days</th>
                              <th className="py-2.5 px-3 font-medium text-right">Total kWh</th>
                              <th className="py-2.5 px-3 font-medium text-right">Daily kWh/day</th>
                              <th className="py-2.5 px-3 font-medium text-right">Actual ₹</th>
                              <th className="py-2.5 px-3 font-medium text-right">Estimated ₹</th>
                              <th className="py-2.5 px-3 font-medium text-right">Est. kg CO₂e</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#D8DED3]">
                            {historyRecords.map((rec) => {
                              const norm = calculateAverageDailyUsage(
                                rec.consumptionKwh,
                                rec.periodStart,
                                rec.periodEnd
                              );
                              const bill = resolveRecordBill(rec, bundle.tariff);
                              const carbon = calculateCarbonEmissions(
                                rec.consumptionKwh,
                                bundle.emissionFactor
                              );
                              return (
                                <tr key={rec.id} className="hover:bg-[#F4F3EC]/60">
                                  <td className="py-2.5 px-3 font-medium text-[#222925] whitespace-nowrap">
                                    {formatPeriodLabel(rec.periodStart, rec.periodEnd, 'medium')}
                                  </td>
                                  <td className="py-2.5 px-3 text-right text-[#586B60]">
                                    {norm.days}
                                  </td>
                                  <td className="py-2.5 px-3 text-right text-[#222925]">
                                    {formatKwh(rec.consumptionKwh, 1)}
                                  </td>
                                  <td className="py-2.5 px-3 text-right text-[#193C31] font-medium">
                                    {norm.averageDailyKwh.toFixed(2)}
                                  </td>
                                  <td className="py-2.5 px-3 text-right text-[#222925]">
                                    {bill.actualCostInr !== null
                                      ? formatInr(bill.actualCostInr)
                                      : '—'}
                                  </td>
                                  <td className="py-2.5 px-3 text-right text-[#586B60]">
                                    {formatInr(bill.estimatedCostInr)}
                                  </td>
                                  <td className="py-2.5 px-3 text-right text-[#586B60]">
                                    {carbon.emissionsKgCo2e.toFixed(1)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                </>
              )}
            </div>
          )}

          {/* ================================================================= */}
          {/* TAB 2: RECORDS (CRUD LEDGER)                                      */}
          {/* ================================================================= */}
          {activeTab === 'records' && (
            <div className="space-y-4">
              <div className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 flex-1">
                  <input
                    type="search"
                    value={recordQuery}
                    onChange={(e) => setRecordQuery(e.target.value)}
                    placeholder="Filter by month, date, or note…"
                    aria-label="Filter electricity records"
                    className="min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] w-full sm:w-64"
                  />
                  <select
                    value={recordYearFilter}
                    onChange={(e) => setRecordYearFilter(e.target.value)}
                    aria-label="Filter by year"
                    className="min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925]"
                  >
                    <option value="all">All years</option>
                    {availableYears.map((yr) => (
                      <option key={yr} value={yr}>
                        {yr}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="min-h-[44px] px-4 rounded-[8px] border border-[#D8DED3] bg-[#F4F3EC] text-[#193C31] text-xs font-medium inline-flex items-center justify-center gap-2 hover:bg-[#E2EBD6] whitespace-nowrap shrink-0 transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>Export CSV</span>
                </button>
              </div>

              <div className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] overflow-x-auto">
                <table className="w-full text-left text-sm border-collapse tabular-nums">
                  <thead className="bg-[#F4F3EC] text-[#586B60] text-xs border-b border-[#D8DED3]">
                    <tr>
                      <th className="py-3 px-4 font-medium">Billing period</th>
                      <th className="py-3 px-4 font-medium text-right">Days</th>
                      <th className="py-3 px-4 font-medium text-right">Consumption</th>
                      <th className="py-3 px-4 font-medium text-right">Daily avg</th>
                      <th className="py-3 px-4 font-medium text-right">Bill (actual / est.)</th>
                      <th className="py-3 px-4 font-medium">Source & notes</th>
                      {canWrite && (
                        <th className="py-3 px-4 font-medium text-right">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D8DED3]">
                    {filteredRecordsDesc.map((record) => {
                      const norm = calculateAverageDailyUsage(
                        record.consumptionKwh,
                        record.periodStart,
                        record.periodEnd
                      );
                      const bill = resolveRecordBill(record, bundle.tariff);
                      const isOverlap = overlapAudit.affectedRecordIds.includes(record.id);
                      const sourceText =
                        record.source === 'synthetic_demo'
                          ? 'Synthetic demo'
                          : record.source === 'csv_import'
                            ? 'CSV import'
                            : record.source === 'onboarding'
                              ? 'Onboarding'
                              : 'Manual';

                      return (
                        <tr
                          key={record.id}
                          className={
                            isOverlap ? 'bg-[#FBF7EC]/70' : 'hover:bg-[#F4F3EC]/50'
                          }
                        >
                          <td className="py-3 px-4 whitespace-nowrap">
                            <p className="font-medium text-[#222925]">
                              {formatPeriodLabel(record.periodStart, record.periodEnd, 'medium')}
                            </p>
                            <p className="text-xs text-[#586B60]">
                              {record.periodStart} to {record.periodEnd}
                              {isOverlap ? ' · Overlaps' : ''}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-right text-[#586B60]">{norm.days}</td>
                          <td className="py-3 px-4 text-right font-medium text-[#193C31] whitespace-nowrap">
                            {formatKwh(record.consumptionKwh, 1)}
                          </td>
                          <td className="py-3 px-4 text-right text-[#586B60] whitespace-nowrap">
                            {norm.averageDailyKwh.toFixed(2)} kWh/d
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <p className="font-medium text-[#222925]">
                              {formatInr(bill.amountInr)}
                            </p>
                            <p className="text-xs text-[#586B60]">
                              {bill.basis === 'actual' ? 'Actual bill' : 'Estimated'}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-xs text-[#586B60] max-w-[240px]">
                            <p className="font-medium text-[#222925]">{sourceText}</p>
                            {record.notes && (
                              <p className="truncate mt-0.5" title={record.notes}>
                                {record.notes}
                              </p>
                            )}
                          </td>
                          {canWrite && (
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => onOpenEditRecord(record)}
                                  aria-label={`Edit record ${record.periodStart} to ${record.periodEnd}`}
                                  className="min-h-[40px] min-w-[40px] rounded-[6px] inline-flex items-center justify-center text-[#586B60] hover:text-[#193C31] hover:bg-[#E2EBD6] transition-colors"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onOpenDeleteRecord(record)}
                                  aria-label={`Delete record ${record.periodStart} to ${record.periodEnd}`}
                                  className="min-h-[40px] min-w-[40px] rounded-[6px] inline-flex items-center justify-center text-[#586B60] hover:text-[#991B1B] hover:bg-[#FDF2F2] transition-colors"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                    {filteredRecordsDesc.length === 0 && (
                      <tr>
                        <td
                          colSpan={canWrite ? 7 : 6}
                          className="py-8 text-center text-sm text-[#586B60]"
                        >
                          No records match the current filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* TAB 3: INVESTIGATIONS (ANOMALY DETECTION)                         */}
          {/* ================================================================= */}
          {activeTab === 'investigations' && (
            <div className="space-y-5">
              <InlineNotice tone="info">
                Every period is compared strictly against{' '}
                <strong>preceding comparable billing periods</strong> using historical median and
                median absolute deviation (MAD) on daily-normalized kWh/day. An anomaly highlights
                unusual variation—it is not evidence of electricity waste.
              </InlineNotice>

              <div
                className="inline-flex flex-wrap gap-1 p-1 rounded-[8px] bg-[#FFFFFF] border border-[#D8DED3] text-xs"
                role="group"
                aria-label="Filter investigations by classification"
              >
                {(
                  [
                    { id: 'all', label: `All (${anomalies.length})` },
                    { id: 'flagged', label: `Flagged (${flaggedCount})` },
                    {
                      id: 'ordinary',
                      label: `Ordinary (${anomalies.filter((a) => a.classification === 'ordinary_variation').length})`,
                    },
                    {
                      id: 'insufficient',
                      label: `Insufficient history (${anomalies.filter((a) => a.classification === 'insufficient_data').length})`,
                    },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setAnomalyFilter(item.id)}
                    className={`min-h-[40px] px-3 rounded-[6px] font-medium whitespace-nowrap transition-colors ${
                      anomalyFilter === item.id
                        ? 'bg-[#E2EBD6] text-[#193C31]'
                        : 'text-[#586B60] hover:text-[#222925]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] divide-y divide-[#D8DED3]">
                {filteredAnomaliesDesc.map((ev) => {
                  const isFlagged =
                    ev.classification === 'higher_than_expected' ||
                    ev.classification === 'lower_than_expected';
                  return (
                    <button
                      key={ev.usageRecordId}
                      type="button"
                      onClick={() => setInspectedRecordId(ev.usageRecordId)}
                      className={`w-full text-left p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#F4F3EC]/70 transition-colors ${
                        isFlagged ? 'bg-[#F4F3EC]/40' : ''
                      }`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className={CLASSIFICATION_TEXT_STYLES[ev.classification]}>
                            {getAnomalyClassificationLabel(ev.classification)}
                          </span>
                          <span aria-hidden="true" className="text-[#586B60]">
                            ·
                          </span>
                          <span className="text-[#586B60] tabular-nums">
                            {ev.comparableCount} prior comparable period
                            {ev.comparableCount === 1 ? '' : 's'}
                          </span>
                          {ev.reviewStatus !== 'open' && (
                            <>
                              <span aria-hidden="true" className="text-[#586B60]">
                                ·
                              </span>
                              <span className="text-[#193C31] capitalize">{ev.reviewStatus}</span>
                            </>
                          )}
                        </div>

                        <p className="text-base font-semibold text-[#193C31]">
                          {formatPeriodLabel(ev.periodStart, ev.periodEnd, 'long')}
                        </p>
                        <p className="text-xs text-[#586B60] leading-relaxed">{ev.summary}</p>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0 tabular-nums">
                        <div className="sm:text-right">
                          <p className="text-sm font-semibold text-[#222925]">
                            {ev.averageDailyKwh.toFixed(2)} kWh/day
                          </p>
                          <p className="text-xs text-[#586B60]">
                            {ev.deviationPercent !== null
                              ? `${ev.deviationPercent >= 0 ? '+' : ''}${ev.deviationPercent.toFixed(1)}% vs median`
                              : ev.classification === 'insufficient_data'
                                ? `Need ${ev.minHistoryRequired} prior`
                                : 'Baseline 0'}
                          </p>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#586B60]" aria-hidden="true" />
                      </div>
                    </button>
                  );
                })}

                {filteredAnomaliesDesc.length === 0 && (
                  <p className="p-8 text-center text-sm text-[#586B60]">
                    No billing periods match this investigation filter.
                  </p>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* On-demand Investigation Detail Panel */}
      <InvestigationDetailPanel
        evaluation={inspectedEvaluation}
        canWrite={canWrite}
        isDemoPreview={isDemoPreview}
        onClose={() => setInspectedRecordId(null)}
        onSaveReview={saveAnomalyReview}
      />
    </div>
  );
};
