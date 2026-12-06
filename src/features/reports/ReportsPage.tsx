import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, Printer } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { ATLAS_EASE } from '../../components/MotionPrimitives';
import { useLanguage } from '../../context/LanguageContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import { formatCo2e } from '../../engine/carbon';
import { formatPeriodLabel } from '../../engine/normalization';
import {
  buildWorkspaceExportJson,
  buildWorkspaceReport,
  exportReportSummaryToCsv,
} from '../../engine/reports';
import type { DateRangePreset } from '../../types/energy';

function triggerDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatInr(val: number): string {
  return `₹${new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(val)}`;
}

function formatKwh(val: number): string {
  return `${new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  }).format(val)} kWh`;
}

export const ReportsPage: React.FC = () => {
  const { t } = useLanguage();
  const { bundle, anomalies, recommendations, goalEvaluations } = useWorkspace();
  const [rangePreset, setRangePreset] = useState<DateRangePreset>('all');
  const [includeMethodology, setIncludeMethodology] = useState(true);
  const [includeScenarios, setIncludeScenarios] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const report = useMemo(
    () =>
      buildWorkspaceReport(
        bundle,
        anomalies,
        recommendations,
        goalEvaluations,
        rangePreset
      ),
    [bundle, anomalies, recommendations, goalEvaluations, rangePreset]
  );

  const safeSlug = bundle.site.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'workspace';

  const handleExportCsv = () => {
    const csv = exportReportSummaryToCsv(report);
    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerDownload(csv, `wattwise-report-${safeSlug}-${dateStamp}.csv`, 'text/csv;charset=utf-8;');
    setStatusMessage('Exported formula-safe CSV summary.');
  };

  const handleExportJson = () => {
    const json = buildWorkspaceExportJson(bundle);
    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerDownload(json, `wattwise-export-${safeSlug}-${dateStamp}.json`, 'application/json;charset=utf-8;');
    setStatusMessage('Exported portable workspace JSON.');
  };

  const handlePrintPdf = () => {
    setStatusMessage(null);
    window.print();
  };

  const flaggedAnomalies = report.anomalies.filter(
    (a) => a.classification === 'higher_than_expected' || a.classification === 'lower_than_expected'
  );
  const maxBarKwh = Math.max(1, ...report.records.map((r) => r.consumptionKwh));

  return (
    <div className="space-y-8 atlas-fade-in">
      {/* Header & Controls (hidden on print) */}
      <header className="border-b border-[#D8DED3] pb-6 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between no-print">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-[#586B60]">
            {t.reportsPage.kicker}
          </p>
          <h1 className="mt-2 font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#193C31]">
            {t.reportsPage.title}
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#586B60]">
            {t.reportsPage.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handlePrintPdf}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-lg bg-[#193C31] text-white text-sm font-medium hover:bg-[#132f26] transition duration-100 active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#193C31] focus-visible:ring-offset-2"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>{t.reportsPage.printPdf}</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-lg border border-[#D8DED3] bg-white text-[#193C31] text-sm font-medium hover:bg-[#F4F3EC] transition duration-100 active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#193C31]"
          >
            <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
            <span>{t.reportsPage.exportCsv}</span>
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-lg border border-[#D8DED3] bg-white text-[#193C31] text-sm font-medium hover:bg-[#F4F3EC] transition duration-100 active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#193C31]"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>{t.reportsPage.exportJson}</span>
          </button>
        </div>
      </header>

      {/* Filter & section options (no-print) */}
      <div className="flex flex-wrap items-center justify-between gap-4 text-sm no-print">
        <div className="inline-flex rounded-lg border border-[#D8DED3] bg-white p-1" role="group" aria-label="Report period range">
          {([
            ['all', t.reportsPage.rangeAll],
            ['last_12', t.reportsPage.range12],
            ['last_6', t.reportsPage.range6],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setRangePreset(key)}
              aria-pressed={rangePreset === key}
              className={`min-h-[38px] px-3 py-1.5 rounded-md text-xs sm:text-sm font-medium transition-colors duration-150 ${
                rangePreset === key
                  ? 'bg-[#193C31] text-white'
                  : 'text-[#586B60] hover:text-[#193C31]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs sm:text-sm text-[#586B60]">
          <label className="inline-flex items-center gap-2 min-h-[44px] cursor-pointer">
            <input
              type="checkbox"
              checked={includeScenarios}
              onChange={(e) => setIncludeScenarios(e.target.checked)}
              className="h-4 w-4 accent-[#193C31] rounded"
            />
            <span>Include saved scenarios</span>
          </label>
          <label className="inline-flex items-center gap-2 min-h-[44px] cursor-pointer">
            <input
              type="checkbox"
              checked={includeMethodology}
              onChange={(e) => setIncludeMethodology(e.target.checked)}
              className="h-4 w-4 accent-[#193C31] rounded"
            />
            <span>Include methodology</span>
          </label>
        </div>
      </div>

      <AnimatePresence>
        {statusMessage && (
          <m.div
            key="report-export-status"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: ATLAS_EASE }}
            className="rounded-xl border border-[#648575]/45 bg-[#E2EBD6]/75 px-4 py-2.5 text-xs font-medium text-[#193C31] inline-flex items-center gap-2 no-print"
          >
            <CheckCircle2 className="h-4 w-4 text-[#193C31]" aria-hidden="true" />
            <span>{statusMessage}</span>
          </m.div>
        )}
      </AnimatePresence>

      {/* Printable Editorial Document Sheet */}
      <article className="atlas-surface rounded-2xl p-6 sm:p-10 space-y-10 print-sheet">
        {/* Document masthead */}
        <div className="border-b border-[#D8DED3] pb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#648575]">
              WattWise · Energy Atlas Report
            </p>
            <h2 className="mt-1.5 font-display text-2xl font-semibold text-[#193C31]">
              {report.workspaceName}
            </h2>
            <p className="mt-1 text-xs text-[#586B60]">
              {report.siteType === 'school' ? 'School workspace' : 'Household workspace'} · Window:{' '}
              {report.dateRangeLabel} · Generated {report.generatedAt.slice(0, 10)}
            </p>
          </div>
          <div className="text-xs text-[#586B60] sm:text-right space-y-0.5">
            <p className="font-medium text-[#222925]">
              {report.isSyntheticDemo ? 'Synthetic demonstration dataset' : 'Saved workspace record'}
            </p>
            <p>
              Tariff: {report.tariff.name} ({report.tariff.isIllustrative ? 'illustrative' : 'verified'})
            </p>
            <p>
              Emission factor: {report.emissionFactor.valueKgCo2ePerKwh} {report.emissionFactor.unit} (
              {report.emissionFactor.provenanceStatus})
            </p>
          </div>
        </div>

        {(report.overlapAudit.hasDuplicates || report.overlapAudit.hasOverlaps) && (
          <div className="rounded-xl border border-[#C49A64]/50 bg-[#C49A64]/10 px-4 py-3 text-xs text-[#222925]">
            {t.reportsPage.overlapWarning}
          </div>
        )}

        {/* Executive metrics (clean editorial ledger strip, no pill clutter) */}
        <section aria-label="Executive metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 border-b border-[#D8DED3] pb-8">
          <div>
            <p className="text-xs text-[#586B60]">{t.reportsPage.totalConsumption}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-[#193C31]">
              {report.overlapAudit.hasDuplicates || report.overlapAudit.hasOverlaps
                ? 'Withheld'
                : formatKwh(report.totalKwh)}
            </p>
            <p className="mt-1 text-xs text-[#586B60]">{report.recordCount} recorded periods</p>
          </div>
          <div>
            <p className="text-xs text-[#586B60]">{t.reportsPage.avgDaily}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-[#193C31]">
              {report.averageDailyKwh !== null &&
              !report.overlapAudit.hasDuplicates &&
              !report.overlapAudit.hasOverlaps
                ? `${report.averageDailyKwh.toFixed(1)} kWh/d`
                : '—'}
            </p>
            <p className="mt-1 text-xs text-[#586B60]">Inclusive daily normalized</p>
          </div>
          <div>
            <p className="text-xs text-[#586B60]">{t.reportsPage.totalCost}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-[#193C31]">
              {report.overlapAudit.hasDuplicates || report.overlapAudit.hasOverlaps
                ? 'Withheld'
                : formatInr(report.totalBillInr)}
            </p>
            <p className="mt-1 text-xs text-[#586B60]">
              {report.actualBillCount} actual · {report.estimatedBillCount} estimated
            </p>
          </div>
          <div>
            <p className="text-xs text-[#586B60]">{t.reportsPage.estimatedEmissions}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-[#193C31]">
              {report.overlapAudit.hasDuplicates || report.overlapAudit.hasOverlaps
                ? 'Withheld'
                : formatCo2e(report.estimatedEmissionsKgCo2e, 1)}
            </p>
            <p className="mt-1 text-xs text-[#586B60]">
              {report.emissionFactor.provenanceStatus === 'illustrative'
                ? 'Illustrative factor'
                : report.emissionFactor.sourceName}
            </p>
          </div>
        </section>

        {/* Consumption History Chart + Table */}
        <section className="space-y-4 print-avoid-break">
          <h3 className="text-base font-semibold text-[#193C31]">{t.reportsPage.sectionHistory}</h3>
          {report.records.length === 0 ? (
            <p className="text-sm text-[#586B60]">{t.reportsPage.noRecords}</p>
          ) : (
            <>
              <div className="pt-2 pb-1">
                <svg
                  viewBox={`0 0 ${Math.max(320, report.records.length * 56)} 130`}
                  className="w-full h-36"
                  role="img"
                  aria-label={`Bar chart of recorded electricity consumption across ${report.records.length} billing periods.`}
                >
                  <line x1="0" y1="104" x2={Math.max(320, report.records.length * 56)} y2="104" stroke="#D8DED3" strokeWidth="1" />
                  {report.records.map((rec, idx) => {
                    const width = Math.max(320, report.records.length * 56);
                    const slot = width / report.records.length;
                    const barW = Math.min(34, slot * 0.6);
                    const x = idx * slot + (slot - barW) / 2;
                    const h = Math.max(3, (rec.consumptionKwh / maxBarKwh) * 86);
                    const y = 104 - h;
                    const flaggedItem = flaggedAnomalies.find((a) => a.usageRecordId === rec.id);
                    const barColor =
                      flaggedItem?.classification === 'higher_than_expected'
                        ? '#C49A64'
                        : flaggedItem?.classification === 'lower_than_expected'
                          ? '#648575'
                          : '#193C31';
                    return (
                      <g key={rec.id}>
                        <rect
                          x={x}
                          y={y}
                          width={barW}
                          height={h}
                          rx={3}
                          fill={barColor}
                        />
                        <text
                          x={x + barW / 2}
                          y="120"
                          textAnchor="middle"
                          fontSize="9"
                          fill="#586B60"
                        >
                          {formatPeriodLabel(rec.periodStart, rec.periodEnd, 'short')}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-[#D8DED3] text-[#586B60]">
                      <th className="py-2 pr-3 font-medium">Period</th>
                      <th className="py-2 px-3 font-medium text-right">Days</th>
                      <th className="py-2 px-3 font-medium text-right">kWh</th>
                      <th className="py-2 px-3 font-medium text-right">kWh/day</th>
                      <th className="py-2 px-3 font-medium text-right">Bill (₹)</th>
                      <th className="py-2 px-3 font-medium">Basis</th>
                      <th className="py-2 pl-3 font-medium text-right">Est. CO₂e</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D8DED3]/70">
                    {report.records.map((rec) => (
                      <tr key={rec.id}>
                        <td className="py-2.5 pr-3 font-medium text-[#222925] whitespace-nowrap">
                          {formatPeriodLabel(rec.periodStart, rec.periodEnd)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-[#586B60]">
                          {rec.days}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-[#193C31] font-medium">
                          {rec.consumptionKwh.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-[#586B60]">
                          {rec.averageDailyKwh.toFixed(1)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-[#222925]">
                          {formatInr(rec.billInr)}
                        </td>
                        <td className="py-2.5 px-3 text-[#586B60] capitalize">
                          {rec.billBasis}
                        </td>
                        <td className="py-2.5 pl-3 text-right tabular-nums text-[#586B60]">
                          {rec.emissionsKgCo2e.toFixed(1)} kg
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>

        {/* Anomalies */}
        <section className="space-y-3 border-t border-[#D8DED3] pt-7 print-avoid-break">
          <h3 className="text-base font-semibold text-[#193C31]">{t.reportsPage.sectionAnomalies}</h3>
          {flaggedAnomalies.length === 0 ? (
            <p className="text-sm text-[#586B60]">
              No periods flagged above or below expected variation in this range (requires at least 3 preceding comparable periods).
            </p>
          ) : (
            <div className="divide-y divide-[#D8DED3]/70">
              {flaggedAnomalies.map((a) => (
                <div key={a.usageRecordId} className="py-3 space-y-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-sm font-medium text-[#193C31]">
                      {formatPeriodLabel(a.periodStart, a.periodEnd)} —{' '}
                      {a.classification === 'higher_than_expected'
                        ? 'Higher than expected'
                        : 'Lower than expected'}
                    </p>
                    <p className="text-xs text-[#586B60] capitalize">
                      Review: {a.reviewStatus}
                      {a.deviationPercent !== null
                        ? ` · ${a.deviationPercent > 0 ? '+' : ''}${a.deviationPercent.toFixed(1)}% vs. median`
                        : ''}
                    </p>
                  </div>
                  <p className="text-xs text-[#586B60]">{a.summary}</p>
                  {a.userNote && (
                    <p className="text-xs text-[#222925] italic">Note: {a.userNote}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Prioritized recommendations */}
        <section className="space-y-3 border-t border-[#D8DED3] pt-7 print-avoid-break">
          <h3 className="text-base font-semibold text-[#193C31]">
            {t.reportsPage.sectionRecommendations}
          </h3>
          {report.recommendations.length === 0 ? (
            <p className="text-sm text-[#586B60]">No deterministic recommendations generated.</p>
          ) : (
            <ol className="space-y-3 list-decimal pl-5">
              {report.recommendations.slice(0, 6).map((rec) => (
                <li key={rec.key} className="text-sm text-[#222925] pl-1">
                  <span className="font-medium text-[#193C31]">{rec.title}</span>
                  <span className="text-xs text-[#586B60]">
                    {' '}
                    · {rec.confidence} confidence · {rec.difficulty} effort
                    {rec.estimatedMonthlySavingKwh !== null
                      ? ` · Est. ${rec.estimatedMonthlySavingKwh.toFixed(1)} kWh/mo (${formatInr(rec.estimatedMonthlySavingInr ?? 0)})`
                      : ''}
                  </span>
                  <p className="text-xs text-[#586B60] mt-0.5">{rec.practicalAction}</p>
                </li>
              ))}
            </ol>
          )}
        </section>

        {/* Saved Scenarios (Simulated) */}
        {includeScenarios && (
          <section className="space-y-3 border-t border-[#D8DED3] pt-7 print-avoid-break">
            <h3 className="text-base font-semibold text-[#193C31]">
              {t.reportsPage.sectionScenarios}
            </h3>
            {report.scenarios.length === 0 ? (
              <p className="text-sm text-[#586B60]">No saved Virtual auditor scenarios yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-[#D8DED3] text-[#586B60]">
                      <th className="py-2 pr-3 font-medium">Scenario</th>
                      <th className="py-2 px-3 font-medium text-right">Baseline</th>
                      <th className="py-2 px-3 font-medium text-right">Optimized</th>
                      <th className="py-2 px-3 font-medium text-right">Est. Saving</th>
                      <th className="py-2 pl-3 font-medium text-right">Est. ₹/mo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D8DED3]/70">
                    {report.scenarios.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2.5 pr-3 text-[#222925] font-medium">{s.name}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-[#586B60]">
                          {s.summarySnapshot.baselineKwh.toFixed(1)} kWh
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-[#586B60]">
                          {s.summarySnapshot.optimizedKwh.toFixed(1)} kWh
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-[#193C31] font-medium">
                          {s.summarySnapshot.savedKwh.toFixed(1)} kWh (
                          {s.summarySnapshot.reductionPercent.toFixed(1)}%)
                        </td>
                        <td className="py-2.5 pl-3 text-right tabular-nums text-[#193C31]">
                          {formatInr(s.summarySnapshot.savedCostInr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* Tracked Actions & Goals */}
        <section className="space-y-4 border-t border-[#D8DED3] pt-7 print-avoid-break">
          <h3 className="text-base font-semibold text-[#193C31]">
            {t.reportsPage.sectionActionsGoals}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[#586B60] mb-2">
                Saved actions ({report.actions.length})
              </h4>
              {report.actions.length === 0 ? (
                <p className="text-xs text-[#586B60]">No tracked conservation actions.</p>
              ) : (
                <ul className="space-y-2 text-xs text-[#222925]">
                  {report.actions.map((a) => (
                    <li key={a.id} className="border-b border-[#D8DED3]/60 pb-2">
                      <span className="font-medium text-[#193C31]">{a.title}</span>
                      <span className="text-[#586B60]">
                        {' '}
                        · {a.status.replace('_', ' ')}
                        {a.targetDate ? ` · Due ${a.targetDate}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[#586B60] mb-2">
                Reduction goals — observed ({report.goalEvaluations.length})
              </h4>
              {report.goalEvaluations.length === 0 ? (
                <p className="text-xs text-[#586B60]">No reduction goals configured.</p>
              ) : (
                <ul className="space-y-2 text-xs text-[#222925]">
                  {report.goalEvaluations.map((ev) => (
                    <li key={ev.goal.id} className="border-b border-[#D8DED3]/60 pb-2">
                      <span className="font-medium text-[#193C31]">{ev.goal.title}</span>
                      <span className="text-[#586B60]">
                        {' '}
                        · {ev.status.replace('_', ' ')} · Target {ev.goal.targetDate}
                      </span>
                      <p className="text-[#586B60] mt-0.5">{ev.evidenceNote}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>

        {/* Methodology */}
        {includeMethodology && (
          <section className="space-y-2.5 border-t border-[#D8DED3] pt-7 print-avoid-break">
            <h3 className="text-base font-semibold text-[#193C31]">
              {t.reportsPage.sectionMethodology}
            </h3>
            <ul className="space-y-1.5 text-xs leading-relaxed text-[#586B60] list-disc pl-5">
              {report.methodologyNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </section>
        )}
      </article>
    </div>
  );
};
