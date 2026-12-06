import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Info,
  Plus,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import {
  AnimatedNumber,
  ATLAS_EASE,
  TopographicBackdrop,
} from '../../components/MotionPrimitives';
import {
  EmptyStateCard,
  InlineNotice,
  WorkspaceLoadingSkeleton,
} from '../../components/StateFeedback';
import { UsageBarChart, type BarChartDatum } from '../../components/UsageBarChart';
import { useWorkspace } from '../../context/WorkspaceContext';
import { computeMedian, getAnomalyClassificationLabel } from '../../engine/anomaly';
import { compareRecordsNormalized, summarizePeriodWindow } from '../../engine/comparison';
import { formatInr, formatKwh } from '../../engine/consumption';
import {
  calculateAverageDailyUsage,
  formatPeriodLabel,
  sortRecordsChronologically,
} from '../../engine/normalization';
import { resolveRecordBill } from '../../engine/tariff';
import type { AnalysisTab, AppRoute } from '../../types/energy';

interface OverviewDashboardProps {
  onNavigate: (route: AppRoute, options?: { tab?: AnalysisTab; investigationId?: string }) => void;
  onOpenAddRecord: () => void;
  onOpenCsvImport: () => void;
}

type OverviewWindow = '6' | '12' | 'all';

export const OverviewDashboard: React.FC<OverviewDashboardProps> = ({
  onNavigate,
  onOpenAddRecord,
  onOpenCsvImport,
}) => {
  const prefersReduced = useReducedMotion();
  const {
    bundle,
    anomaliesByRecordId,
    overlapAudit,
    isDemoPreview,
    hasUnsavedPreviewChanges,
    workspaceLoading,
    workspaceError,
    refreshActiveWorkspace,
    canWrite,
  } = useWorkspace();

  const orderedAsc = useMemo(
    () => sortRecordsChronologically(bundle.records, 'asc'),
    [bundle.records]
  );

  const [windowSize, setWindowSize] = useState<OverviewWindow>('6');
  const [chartMetric, setChartMetric] = useState<'total' | 'daily'>('total');
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [openInfoMetric, setOpenInfoMetric] = useState<'kwh' | 'bill' | null>(null);
  const [anomalyExpanded, setAnomalyExpanded] = useState(false);

  const visibleRecords = useMemo(() => {
    if (windowSize === '6') return orderedAsc.slice(-6);
    if (windowSize === '12') return orderedAsc.slice(-12);
    return orderedAsc;
  }, [orderedAsc, windowSize]);

  useEffect(() => {
    if (orderedAsc.length === 0) {
      setSelectedRecordId(null);
      return;
    }
    if (!selectedRecordId || !orderedAsc.some((r) => r.id === selectedRecordId)) {
      setSelectedRecordId(orderedAsc[orderedAsc.length - 1].id);
    }
  }, [orderedAsc, selectedRecordId]);

  if (workspaceLoading) {
    return <WorkspaceLoadingSkeleton title="Loading energy overview…" />;
  }

  if (workspaceError && !isDemoPreview) {
    return (
      <InlineNotice
        tone="error"
        title="Could not load workspace overview"
        action={
          <button
            type="button"
            onClick={() => void refreshActiveWorkspace()}
            className="min-h-[44px] px-4 rounded-xl bg-[#FFFFFF] border border-[#DFB4B4] text-[#5C1A1A] text-xs font-medium hover:bg-[#FDF2F2]"
          >
            Retry
          </button>
        }
      >
        {workspaceError}
      </InlineNotice>
    );
  }

  // Empty-state experience for real (or cleared) workspaces — never invent fictional history
  if (orderedAsc.length === 0) {
    return (
      <div className="space-y-8">
        <div>
          <p className="text-xs font-medium text-[#586B60]">
            {isDemoPreview ? 'Synthetic demo preview · Unsaved' : 'Recorded workspace data'} ·{' '}
            {bundle.site.siteType === 'school' ? 'School workspace' : 'Household workspace'}
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#193C31] mt-2">
            {bundle.site.name}
          </h1>
          <p className="text-sm text-[#586B60] mt-1">
            No electricity records yet. Add bills manually or import a CSV to see your consumption
            and cost overview.
          </p>
        </div>

        <EmptyStateCard
          title="Add your first electricity record"
          description="WattWise builds charts, normalized daily comparisons, and statistical anomaly checks strictly from the records you enter—no smart meters or synthetic filler data."
          primaryAction={
            canWrite ? (
              <button
                type="button"
                onClick={onOpenAddRecord}
                className="min-h-[44px] px-5 rounded-xl bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#112A22] transition-colors shadow-sm"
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
                className="min-h-[44px] px-5 rounded-xl bg-[#FFFFFF] border border-[#D8DED3] text-[#193C31] text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#E2EBD6] transition-colors"
              >
                <Upload className="w-4 h-4" />
                <span>Import CSV</span>
              </button>
            ) : undefined
          }
        />

        <section className="atlas-forest-panel rounded-2xl p-6 sm:p-7 text-white relative overflow-hidden flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <TopographicBackdrop variant="dark" className="absolute inset-0 w-full h-full opacity-70" />
          <div className="relative space-y-1.5">
            <h2 className="font-display text-xl font-semibold text-white">
              Simulate practical savings in the Virtual energy laboratory
            </h2>
            <p className="text-sm text-white/80">
              Available immediately—test how reducing unnecessary appliance runtime affects monthly
              electricity use with interactive SVG models.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('auditor')}
            className="relative min-h-[44px] px-5 py-3 rounded-xl bg-[#D6E7BA] text-[#193C31] text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-white transition-colors shrink-0 whitespace-nowrap"
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>Open virtual lab</span>
          </button>
        </section>
      </div>
    );
  }

  const selectedRecord =
    orderedAsc.find((r) => r.id === selectedRecordId) ?? orderedAsc[orderedAsc.length - 1];
  const selectedIndex = orderedAsc.findIndex((r) => r.id === selectedRecord.id);
  const previousRecord = selectedIndex > 0 ? orderedAsc[selectedIndex - 1] : null;

  const selectedNorm = calculateAverageDailyUsage(
    selectedRecord.consumptionKwh,
    selectedRecord.periodStart,
    selectedRecord.periodEnd
  );
  const selectedBill = resolveRecordBill(selectedRecord, bundle.tariff);
  const comparison = previousRecord
    ? compareRecordsNormalized(selectedRecord, previousRecord)
    : null;

  const windowSummary = summarizePeriodWindow(visibleRecords, bundle.tariff);

  const relevantInvestigation =
    anomaliesByRecordId[selectedRecord.id]?.classification === 'higher_than_expected' ||
    anomaliesByRecordId[selectedRecord.id]?.classification === 'lower_than_expected'
      ? anomaliesByRecordId[selectedRecord.id]
      : [...visibleRecords]
          .reverse()
          .map((r) => anomaliesByRecordId[r.id])
          .find(
            (ev) =>
              ev &&
              (ev.classification === 'higher_than_expected' ||
                ev.classification === 'lower_than_expected')
          ) ?? anomaliesByRecordId[selectedRecord.id];

  const chartData: BarChartDatum[] = visibleRecords.map((record) => {
    const evalItem = anomaliesByRecordId[record.id];
    const norm = calculateAverageDailyUsage(
      record.consumptionKwh,
      record.periodStart,
      record.periodEnd
    );
    const bill = resolveRecordBill(record, bundle.tariff);
    return {
      id: record.id,
      shortLabel: formatPeriodLabel(record.periodStart, record.periodEnd, 'short'),
      fullLabel: formatPeriodLabel(record.periodStart, record.periodEnd, 'long'),
      value: chartMetric === 'daily' ? norm.averageDailyKwh : record.consumptionKwh,
      secondaryText:
        chartMetric === 'daily'
          ? `${formatKwh(record.consumptionKwh, 0)} · ${norm.days} days · ${formatInr(bill.amountInr, 0)}`
          : `${norm.averageDailyKwh.toFixed(1)} kWh/day · ${norm.days} days · ${formatInr(bill.amountInr, 0)}`,
      classification: evalItem?.classification,
      isSelected: record.id === selectedRecord.id,
      isOverlapping: overlapAudit.affectedRecordIds.includes(record.id),
    };
  });

  const windowMedian =
    chartData.length >= 3 ? computeMedian(chartData.map((d) => d.value)) : null;

  // Mini sparkline path for the primary consumption card
  const sparkPath = (() => {
    if (visibleRecords.length < 2) return null;
    const vals = visibleRecords.map((r) => r.consumptionKwh);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = Math.max(1, max - min);
    return vals
      .map((v, i) => {
        const x = (i / (vals.length - 1)) * 96;
        const y = 24 - ((v - min) / span) * 20;
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  })();

  const windowSpanLabel =
    visibleRecords.length === 1
      ? formatPeriodLabel(visibleRecords[0].periodStart, visibleRecords[0].periodEnd, 'medium')
      : `${formatPeriodLabel(visibleRecords[0].periodStart, visibleRecords[0].periodEnd, 'medium')} – ${formatPeriodLabel(
          visibleRecords[visibleRecords.length - 1].periodStart,
          visibleRecords[visibleRecords.length - 1].periodEnd,
          'medium'
        )}`;

  const dataSourceLabel = isDemoPreview
    ? hasUnsavedPreviewChanges
      ? 'Synthetic demo data · Includes unsaved preview edits'
      : 'Synthetic demo data'
    : 'Recorded data';

  const tariffCaption =
    bundle.tariff.tariffType === 'flat'
      ? `₹${bundle.tariff.flatRatePerKwh}/kWh flat${
          bundle.tariff.fixedChargeInr > 0
            ? ` + ${formatInr(bundle.tariff.fixedChargeInr, 0)} fixed`
            : ''
        }${bundle.tariff.isIllustrative ? ' (illustrative)' : ''}`
      : `${bundle.tariff.name} (progressive slabs${
          bundle.tariff.isIllustrative ? ', illustrative' : ''
        })`;

  const isHigherAnomaly = relevantInvestigation?.classification === 'higher_than_expected';
  const kwhDecimals = selectedRecord.consumptionKwh % 1 === 0 ? 0 : 1;
  const billDecimals = selectedBill.amountInr % 1 === 0 ? 0 : 2;

  return (
    <div className="space-y-8">
      {/* Header + period selector */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#D8DED3]/85 pb-6">
        <div className="space-y-1.5 min-w-0">
          <p className="text-xs font-medium text-[#586B60]">
            <span>{dataSourceLabel}</span>
            <span aria-hidden="true"> · </span>
            <span>{tariffCaption}</span>
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#193C31] tracking-tight">
            {bundle.site.name}
          </h1>
          <p className="text-sm text-[#586B60]">
            Manual electricity billing overview · Click any chart bar or choose a period to inspect
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-2">
            <label htmlFor="overview-period-select" className="text-xs font-medium text-[#586B60]">
              Period
            </label>
            <select
              id="overview-period-select"
              value={selectedRecord.id}
              onChange={(e) => setSelectedRecordId(e.target.value)}
              className="min-h-[44px] px-3 rounded-xl border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] font-medium hover:border-[#648575] transition-colors"
            >
              {[...orderedAsc].reverse().map((rec) => (
                <option key={rec.id} value={rec.id}>
                  {formatPeriodLabel(rec.periodStart, rec.periodEnd, 'medium')}
                  {rec.isSynthetic ? ' (demo)' : ''}
                </option>
              ))}
            </select>
          </div>

          {canWrite && (
            <button
              type="button"
              onClick={onOpenAddRecord}
              className="min-h-[44px] px-4 rounded-xl bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center gap-1.5 hover:bg-[#112A22] transition-all duration-150 active:scale-[0.985] shadow-sm whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Add record</span>
            </button>
          )}
        </div>
      </div>

      {windowSummary.hasOverlapsOrDuplicates && (
        <InlineNotice
          tone="warning"
          title="Overlapping billing periods in recent window"
          action={
            <button
              type="button"
              onClick={() => onNavigate('analysis', { tab: 'records' })}
              className="min-h-[40px] px-3 rounded-lg bg-[#FFFFFF] border border-[#C49A64] text-xs font-medium text-[#3B2A12] whitespace-nowrap"
            >
              Review records
            </button>
          }
        >
          Multi-period totals are paused so overlapping electricity bills are not double-counted.
          Individual period figures remain accurate.
        </InlineNotice>
      )}

      {/* Two primary Energy Atlas 2.0 numerical metric cards with animated counters & contextual help */}
      <section
        aria-label="Key electricity metrics"
        className="grid grid-cols-1 md:grid-cols-2 gap-6"
      >
        {/* Metric 1: Electricity consumed */}
        <div className="atlas-surface rounded-2xl p-6 space-y-3 transition-shadow duration-200 hover:shadow-atlasFloat">
          <div className="flex items-center justify-between gap-2 text-xs text-[#586B60]">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-medium text-[#586B60]">Electricity consumed</span>
              <button
                type="button"
                onClick={() => setOpenInfoMetric(openInfoMetric === 'kwh' ? null : 'kwh')}
                aria-expanded={openInfoMetric === 'kwh'}
                aria-label="Explain how electricity consumed and daily intensity are calculated"
                className="p-1 rounded-md text-[#648575] hover:text-[#193C31] hover:bg-[#E2EBD6]/60 transition-colors"
              >
                <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
            <span>{selectedRecord.isSynthetic ? 'Synthetic demo' : 'Recorded data'}</span>
          </div>

          <div className="flex items-end justify-between gap-4">
            <p className="font-mono text-3xl sm:text-4xl font-semibold text-[#193C31] tracking-tight">
              <AnimatedNumber
                value={selectedRecord.consumptionKwh}
                format={(v) => formatKwh(v, kwhDecimals)}
              />
            </p>
            {sparkPath && (
              <svg
                viewBox="0 0 100 28"
                className="w-24 h-7 shrink-0 hidden sm:block"
                aria-hidden="true"
              >
                <path
                  d={sparkPath}
                  fill="none"
                  stroke="#648575"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#586B60] tabular-nums">
            <span>{formatPeriodLabel(selectedRecord.periodStart, selectedRecord.periodEnd, 'long')}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono font-medium text-[#222925]">
              {selectedNorm.averageDailyKwh.toFixed(1)} kWh/day
            </span>
            <span>({selectedNorm.days} days)</span>
            {comparison?.dailyDeltaPercent !== null &&
              comparison?.dailyDeltaPercent !== undefined && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`inline-flex items-center gap-0.5 font-semibold ${
                      comparison.dailyDeltaPercent > 10
                        ? 'text-[#966C36]'
                        : comparison.dailyDeltaPercent < 0
                          ? 'text-[#193C31]'
                          : 'text-[#586B60]'
                    }`}
                  >
                    {comparison.dailyDeltaPercent >= 0 ? (
                      <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <ArrowDownRight className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {comparison.dailyDeltaPercent >= 0 ? '+' : ''}
                    {comparison.dailyDeltaPercent.toFixed(1)}% daily vs prior
                  </span>
                </>
              )}
          </div>

          {windowSummary.totalKwh !== null && visibleRecords.length > 1 && (
            <p className="text-xs text-[#586B60] tabular-nums pt-2 border-t border-[#D8DED3]/70">
              {visibleRecords.length}-period window total:{' '}
              <span className="font-mono font-medium text-[#222925]">
                {formatKwh(windowSummary.totalKwh, 0)}
              </span>
            </p>
          )}

          <AnimatePresence initial={false}>
            {openInfoMetric === 'kwh' && (
              <m.div
                initial={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                animate={prefersReduced ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
                exit={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                transition={{ duration: 0.2, ease: ATLAS_EASE }}
                className="overflow-hidden"
              >
                <p className="text-xs text-[#222925] bg-[#F4F3EC] border border-[#D8DED3] rounded-xl p-3 mt-1 leading-relaxed">
                  Daily intensity divides period kWh by inclusive billing days (
                  <span className="font-mono">
                    {selectedRecord.consumptionKwh} ÷ {selectedNorm.days} ={' '}
                    {selectedNorm.averageDailyKwh.toFixed(2)} kWh/day
                  </span>
                  ) so longer and shorter bills can be compared fairly.
                </p>
              </m.div>
            )}
          </AnimatePresence>
        </div>

        {/* Metric 2: Actual or estimated bill */}
        <div className="atlas-surface rounded-2xl p-6 space-y-3 transition-shadow duration-200 hover:shadow-atlasFloat">
          <div className="flex items-center justify-between gap-2 text-xs text-[#586B60]">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-medium text-[#586B60]">
                {selectedBill.basis === 'actual'
                  ? 'Actual electricity bill'
                  : 'Estimated electricity bill'}
              </span>
              <button
                type="button"
                onClick={() => setOpenInfoMetric(openInfoMetric === 'bill' ? null : 'bill')}
                aria-expanded={openInfoMetric === 'bill'}
                aria-label="Explain how the electricity bill is determined"
                className="p-1 rounded-md text-[#648575] hover:text-[#193C31] hover:bg-[#E2EBD6]/60 transition-colors"
              >
                <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
            <span>
              {selectedBill.basis === 'actual' ? 'Recorded bill' : 'Tariff estimate'}
            </span>
          </div>

          <p className="font-mono text-3xl sm:text-4xl font-semibold text-[#193C31] tracking-tight">
            <AnimatedNumber
              value={selectedBill.amountInr}
              format={(v) => formatInr(v, billDecimals)}
            />
          </p>

          <p className="text-xs text-[#586B60] tabular-nums">
            {selectedBill.basis === 'actual'
              ? `User-entered bill · Tariff estimate: ${formatInr(selectedBill.estimatedCostInr, 0)}`
              : `Calculated from ${tariffCaption}`}
          </p>

          {windowSummary.combinedDisplayCostInr !== null && visibleRecords.length > 1 && (
            <p className="text-xs text-[#586B60] tabular-nums pt-2 border-t border-[#D8DED3]/70">
              {visibleRecords.length}-period window total:{' '}
              <span className="font-mono font-medium text-[#222925]">
                {formatInr(windowSummary.combinedDisplayCostInr, 0)}
              </span>
              {windowSummary.actualBillCount > 0 && windowSummary.estimatedOnlyCount > 0
                ? ' (actual + estimated)'
                : windowSummary.actualBillCount === 0
                  ? ' (estimated)'
                  : ' (actual)'}
            </p>
          )}

          <AnimatePresence initial={false}>
            {openInfoMetric === 'bill' && (
              <m.div
                initial={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                animate={prefersReduced ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
                exit={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                transition={{ duration: 0.2, ease: ATLAS_EASE }}
                className="overflow-hidden"
              >
                <p className="text-xs text-[#222925] bg-[#F4F3EC] border border-[#D8DED3] rounded-xl p-3 mt-1 leading-relaxed">
                  Whenever you enter an actual bill total, WattWise shows your recorded figure first.
                  Otherwise, it models energy + fixed charges using your active workspace tariff (
                  {tariffCaption}).
                </p>
              </m.div>
            )}
          </AnimatePresence>
        </div>
      </section>

      {/* Interactive consumption chart with window & metric filters */}
      <section
        aria-label="Consumption exploration chart"
        className="atlas-surface rounded-2xl p-6 sm:p-7 space-y-5"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg sm:text-xl font-semibold text-[#193C31]">
              {windowSize === '6' && visibleRecords.length >= 6
                ? `Six-month consumption (${windowSpanLabel})`
                : `Consumption history (${windowSpanLabel})`}
            </h2>
            <p className="text-xs text-[#586B60] mt-0.5">
              {chartMetric === 'daily'
                ? 'Normalized daily intensity (kWh/day) · Hover or select any period to inspect'
                : 'Total electricity per billing period (kWh) · Hover or select any period to inspect'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Total vs Daily metric toggle */}
            <div
              className="inline-flex rounded-lg border border-[#D8DED3] bg-[#F4F3EC] p-0.5"
              role="group"
              aria-label="Chart metric"
            >
              <button
                type="button"
                onClick={() => setChartMetric('total')}
                aria-pressed={chartMetric === 'total'}
                className={`min-h-[34px] px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  chartMetric === 'total'
                    ? 'bg-[#193C31] text-white'
                    : 'text-[#586B60] hover:text-[#193C31]'
                }`}
              >
                Total kWh
              </button>
              <button
                type="button"
                onClick={() => setChartMetric('daily')}
                aria-pressed={chartMetric === 'daily'}
                className={`min-h-[34px] px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  chartMetric === 'daily'
                    ? 'bg-[#193C31] text-white'
                    : 'text-[#586B60] hover:text-[#193C31]'
                }`}
              >
                kWh / day
              </button>
            </div>

            {/* Period window filter */}
            {orderedAsc.length > 6 && (
              <div
                className="inline-flex rounded-lg border border-[#D8DED3] bg-[#F4F3EC] p-0.5"
                role="group"
                aria-label="Billing window"
              >
                {(
                  [
                    ['6', 'Last 6'],
                    ['12', 'Last 12'],
                    ['all', 'All'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setWindowSize(val)}
                    aria-pressed={windowSize === val}
                    className={`min-h-[34px] px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                      windowSize === val
                        ? 'bg-white text-[#193C31] shadow-sm'
                        : 'text-[#586B60] hover:text-[#193C31]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => onNavigate('analysis', { tab: 'history' })}
              className="min-h-[36px] px-3 rounded-lg text-xs font-semibold text-[#193C31] hover:bg-[#E2EBD6] inline-flex items-center gap-1 whitespace-nowrap transition-colors"
            >
              <span>Full analysis</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <UsageBarChart
          data={chartData}
          unit={chartMetric === 'daily' ? 'kWh/day' : 'kWh'}
          yAxisLabel={chartMetric === 'daily' ? 'Daily average' : 'Electricity consumed'}
          xAxisLabel="Billing period"
          ariaLabel={`Interactive chart showing electricity consumption across ${visibleRecords.length} recent billing periods`}
          valueDecimals={chartMetric === 'daily' ? 1 : 0}
          referenceLineValue={windowMedian}
          referenceLineLabel={
            windowMedian !== null
              ? `Window median: ${windowMedian.toFixed(chartMetric === 'daily' ? 1 : 0)} ${
                  chartMetric === 'daily' ? 'kWh/d' : 'kWh'
                }`
              : undefined
          }
          onSelectBar={(id) => setSelectedRecordId(id)}
        />

        {/* Selected vs prior period interactive comparison bar */}
        {previousRecord && comparison && (
          <div className="rounded-xl bg-[#F4F3EC]/85 border border-[#D8DED3] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs tabular-nums">
            <span className="text-[#586B60]">
              Comparison:{' '}
              <strong className="font-semibold text-[#193C31]">
                {formatPeriodLabel(selectedRecord.periodStart, selectedRecord.periodEnd, 'medium')}
              </strong>{' '}
              vs.{' '}
              <strong className="font-medium text-[#222925]">
                {formatPeriodLabel(previousRecord.periodStart, previousRecord.periodEnd, 'medium')}
              </strong>
            </span>
            <span className="font-mono text-[#222925]">
              {selectedNorm.averageDailyKwh.toFixed(1)} vs{' '}
              {calculateAverageDailyUsage(
                previousRecord.consumptionKwh,
                previousRecord.periodStart,
                previousRecord.periodEnd
              ).averageDailyKwh.toFixed(1)}{' '}
              kWh/day
              {comparison.dailyDeltaPercent !== null &&
                ` (${comparison.dailyDeltaPercent >= 0 ? '+' : ''}${comparison.dailyDeltaPercent.toFixed(1)}%)`}
            </span>
          </div>
        )}

        {/* Expandable inline anomaly investigation preview */}
        {relevantInvestigation && (
          <div
            className={`rounded-xl border p-4 space-y-3 transition-colors ${
              isHigherAnomaly
                ? 'bg-[#C49A64]/10 border-[#C49A64]/45'
                : 'bg-[#F4F3EC] border-[#D8DED3]'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <Info
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    isHigherAnomaly ? 'text-[#966C36]' : 'text-[#193C31]'
                  }`}
                  aria-hidden="true"
                />
                <div className="text-sm text-[#222925] leading-relaxed space-y-0.5">
                  <p>
                    <span className="font-semibold text-[#193C31]">
                      {formatPeriodLabel(
                        relevantInvestigation.periodStart,
                        relevantInvestigation.periodEnd,
                        'long'
                      )}{' '}
                      — {getAnomalyClassificationLabel(relevantInvestigation.classification)}:{' '}
                    </span>
                    {relevantInvestigation.summary}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 self-start">
                <button
                  type="button"
                  onClick={() => setAnomalyExpanded((v) => !v)}
                  aria-expanded={anomalyExpanded}
                  className="min-h-[40px] px-3 rounded-lg bg-[#FFFFFF]/90 border border-[#D8DED3] text-[#193C31] text-xs font-medium hover:bg-[#E2EBD6] inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                >
                  <span>{anomalyExpanded ? 'Hide evidence' : 'Quick evidence'}</span>
                  {anomalyExpanded ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onNavigate('analysis', {
                      tab: 'investigations',
                      investigationId: relevantInvestigation.usageRecordId,
                    })
                  }
                  className="min-h-[40px] px-3.5 rounded-lg bg-[#193C31] text-white text-xs font-medium hover:bg-[#112A22] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <span>Investigate</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <AnimatePresence initial={false}>
              {anomalyExpanded && (
                <m.div
                  initial={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  animate={prefersReduced ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
                  exit={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  transition={{ duration: 0.22, ease: ATLAS_EASE }}
                  className="overflow-hidden"
                >
                  <div className="pt-3 border-t border-[#D8DED3]/80 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs tabular-nums">
                    <div>
                      <p className="text-[#586B60]">Period daily average</p>
                      <p className="font-mono font-semibold text-[#193C31] mt-0.5">
                        {relevantInvestigation.averageDailyKwh.toFixed(2)} kWh/day (
                        {relevantInvestigation.days} days)
                      </p>
                    </div>
                    <div>
                      <p className="text-[#586B60]">Preceding baseline median</p>
                      <p className="font-mono font-semibold text-[#193C31] mt-0.5">
                        {relevantInvestigation.baselineMedianDailyKwh !== null
                          ? `${relevantInvestigation.baselineMedianDailyKwh.toFixed(2)} kWh/day`
                          : 'Insufficient prior history'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#586B60]">Deviation vs. median</p>
                      <p className="font-mono font-semibold text-[#193C31] mt-0.5">
                        {relevantInvestigation.deviationPercent !== null
                          ? `${relevantInvestigation.deviationPercent >= 0 ? '+' : ''}${relevantInvestigation.deviationPercent.toFixed(1)}%`
                          : '—'}
                      </p>
                    </div>
                    <p className="sm:col-span-3 text-[11px] text-[#586B60] leading-relaxed">
                      Statistical checks identify periods worth checking—not automatic equipment
                      faults. Common causes include heatwaves, school events, exam schedules, or
                      meter-reading adjustments.
                    </p>
                  </div>
                </m.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </section>

      {/* Atmospheric Invitation to Virtual Energy Laboratory */}
      <section className="atlas-forest-panel rounded-2xl p-6 sm:p-8 text-white relative overflow-hidden flex flex-col sm:flex-row sm:items-center justify-between gap-5">
        <TopographicBackdrop variant="dark" className="absolute inset-0 w-full h-full opacity-75" />
        <div className="relative space-y-1.5 max-w-2xl">
          <p className="text-xs font-medium text-[#D6E7BA]">Virtual energy laboratory</p>
          <h2 className="font-display text-2xl font-semibold text-white">
            Simulate practical appliance savings before making changes
          </h2>
          <p className="text-sm text-white/80 leading-relaxed">
            Watch live SVG appliance models respond as you adjust runtime, efficient replacements,
            and standby power—with instant kWh, cost, and carbon estimates.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('auditor')}
          className="relative min-h-[46px] px-5 py-3 rounded-xl bg-[#D6E7BA] text-[#193C31] text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-white transition-colors shrink-0 whitespace-nowrap shadow-sm"
        >
          <span>Open virtual lab</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </section>
    </div>
  );
};
