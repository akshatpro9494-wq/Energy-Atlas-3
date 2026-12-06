import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  GitCompare,
  Loader2,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import { evaluateMultiApplianceScenario } from '../../engine/auditor';
import { formatInr, formatKwh, formatPercent } from '../../engine/consumption';
import type {
  ActionResult,
  AuditorScenario,
  EmissionFactor,
  TariffConfig,
} from '../../types/energy';

interface SavedScenariosPanelProps {
  scenarios: AuditorScenario[];
  activeTariff: TariffConfig;
  activeEmissionFactor: EmissionFactor;
  canWrite: boolean;
  isDemoPreview: boolean;
  onLoadScenario: (scenario: AuditorScenario) => void;
  onDuplicateScenario: (scenarioId: string) => Promise<ActionResult<AuditorScenario>>;
  onDeleteScenario: (scenarioId: string) => Promise<ActionResult>;
}

function formatDateShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatCostMethodBadge(method: AuditorScenario['summarySnapshot']['costMethod']): string {
  switch (method) {
    case 'progressive_full_bill':
      return 'Complete progressive bill';
    case 'progressive_simplified_appliance_only':
      return 'Simplified progressive estimate';
    default:
      return 'Flat rate';
  }
}

export const SavedScenariosPanel: React.FC<SavedScenariosPanelProps> = ({
  scenarios,
  activeTariff,
  activeEmissionFactor,
  canWrite,
  isDemoPreview,
  onLoadScenario,
  onDuplicateScenario,
  onDeleteScenario,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showCompare, setShowCompare] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [deletingScenario, setDeletingScenario] = useState<AuditorScenario | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Re-evaluate each saved scenario strictly against its OWN historical snapshots for deterministic verification
  const evaluatedById = useMemo(() => {
    const map: Record<string, ReturnType<typeof evaluateMultiApplianceScenario>> = {};
    for (const sc of scenarios) {
      map[sc.id] = evaluateMultiApplianceScenario({
        appliances: sc.applianceSnapshots,
        tariff: sc.tariffSnapshot,
        emissionFactor: sc.emissionFactorSnapshot,
        workspaceBaseline: sc.workspaceBaselineSnapshot,
      });
    }
    return map;
  }, [scenarios]);

  const validCompareIds = compareIds.filter((id) => scenarios.some((s) => s.id === id));
  const comparedScenarios = validCompareIds
    .map((id) => scenarios.find((s) => s.id === id))
    .filter((s): s is AuditorScenario => Boolean(s));

  const toggleCompare = (scenarioId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(scenarioId)) {
        const next = prev.filter((id) => id !== scenarioId);
        if (next.length < 2) setShowCompare(false);
        return next;
      }
      if (prev.length >= 3) {
        return [...prev.slice(1), scenarioId];
      }
      return [...prev, scenarioId];
    });
  };

  const handleDuplicate = async (scenarioId: string) => {
    setErrorMsg(null);
    setDuplicatingId(scenarioId);
    const res = await onDuplicateScenario(scenarioId);
    setDuplicatingId(null);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Could not duplicate scenario.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingScenario) return;
    setErrorMsg(null);
    setDeleting(true);
    const res = await onDeleteScenario(deletingScenario.id);
    setDeleting(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Could not delete scenario.');
      return;
    }
    setCompareIds((prev) => prev.filter((id) => id !== deletingScenario.id));
    setDeletingScenario(null);
  };

  const maxCompareBaseline = useMemo(() => {
    let max = 0;
    for (const sc of comparedScenarios) {
      const ev = evaluatedById[sc.id];
      const base = ev?.valid ? ev.baselineKwh : sc.summarySnapshot.baselineKwh;
      if (base > max) max = base;
    }
    return max > 0 ? max : 1;
  }, [comparedScenarios, evaluatedById]);

  return (
    <div className="space-y-6">
      <section className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-[#193C31]">Saved scenarios</h2>
            <p className="text-xs text-[#586B60] mt-1">
              {isDemoPreview
                ? 'Temporary in-memory scenarios (unsaved). Sign in to persist scenarios to your workspace.'
                : 'Every scenario preserves its own historical tariff, emission factor, baseline bill, and appliance snapshots.'}
            </p>
          </div>

          {scenarios.length >= 2 && (
            <div className="flex items-center gap-2">
              {validCompareIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCompareIds([]);
                    setShowCompare(false);
                  }}
                  className="min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-xs font-medium text-[#586B60] hover:bg-[#F4F3EC]"
                >
                  Clear ({validCompareIds.length})
                </button>
              )}
              <button
                type="button"
                disabled={validCompareIds.length < 2}
                onClick={() => setShowCompare((v) => !v)}
                className="min-h-[44px] px-4 rounded-[8px] border border-[#648575] bg-[#E2EBD6] text-[#193C31] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#D6E7BA] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                <GitCompare className="w-4 h-4" />
                <span>
                  {showCompare
                    ? 'Hide comparison'
                    : `Compare (${validCompareIds.length}/3)`}
                </span>
              </button>
            </div>
          )}
        </div>

        {errorMsg && (
          <p
            className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-[8px] p-3"
            role="alert"
          >
            {errorMsg}
          </p>
        )}

        {/* Side-by-side comparison panel (2 to 3 scenarios) */}
        {showCompare && comparedScenarios.length >= 2 && (
          <div className="rounded-[8px] border border-[#648575] bg-[#F4F3EC] p-5 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#193C31]">
                  Side-by-side scenario comparison
                </h3>
                <p className="text-xs text-[#586B60]">
                  Values reflect each scenario&apos;s locked historical assumptions (simulated
                  estimates, not measured savings).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCompare(false)}
                aria-label="Close comparison view"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[8px] text-[#586B60] hover:bg-[#E2EBD6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Lightweight responsive SVG baseline vs optimized bar comparison */}
            <div className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[8px] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#586B60]">
                <span className="font-medium text-[#222925]">
                  Monthly energy comparison (kWh)
                </span>
                <span className="inline-flex items-center gap-4">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-2.5 bg-[#D8DED3] border border-[#648575] inline-block rounded-[2px]" />
                    Baseline
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-2.5 bg-[#193C31] inline-block rounded-[2px]" />
                    Optimized
                  </span>
                </span>
              </div>
              <div className="space-y-3">
                {comparedScenarios.map((sc) => {
                  const ev = evaluatedById[sc.id];
                  const baseKwh = ev?.valid ? ev.baselineKwh : sc.summarySnapshot.baselineKwh;
                  const optKwh = ev?.valid ? ev.optimizedKwh : sc.summarySnapshot.optimizedKwh;
                  const baseW = Math.max(0, Math.min(400, (baseKwh / maxCompareBaseline) * 400));
                  const optW = Math.max(0, Math.min(400, (optKwh / maxCompareBaseline) * 400));
                  return (
                    <div key={sc.id} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="font-medium text-[#222925] truncate">{sc.name}</span>
                        <span className="text-[#586B60] tabular-nums shrink-0">
                          {formatKwh(baseKwh)} → {formatKwh(optKwh)}
                        </span>
                      </div>
                      <svg
                        viewBox="0 0 400 22"
                        className="w-full h-5 block"
                        role="img"
                        aria-label={`${sc.name}: baseline ${formatKwh(baseKwh)}, optimized ${formatKwh(optKwh)}`}
                      >
                        <rect x={0} y={1} width={400} height={8} rx={2} fill="#F4F3EC" />
                        <rect x={0} y={1} width={baseW} height={8} rx={2} fill="#648575" opacity={0.45} />
                        <rect x={0} y={12} width={400} height={8} rx={2} fill="#F4F3EC" />
                        <rect x={0} y={12} width={optW} height={8} rx={2} fill="#193C31" />
                      </svg>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="overflow-x-auto bg-[#FFFFFF] border border-[#D8DED3] rounded-[8px]">
              <table className="w-full text-left border-collapse text-xs min-w-[540px]">
                <thead>
                  <tr className="bg-[#E2EBD6] border-b border-[#D8DED3] text-[#193C31]">
                    <th className="py-2.5 px-3 font-semibold">Metric</th>
                    {comparedScenarios.map((sc) => (
                      <th key={sc.id} className="py-2.5 px-3 font-semibold">
                        {sc.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D8DED3] tabular-nums">
                  <tr>
                    <td className="py-2.5 px-3 text-[#586B60]">Enabled appliances</td>
                    {comparedScenarios.map((sc) => (
                      <td key={sc.id} className="py-2.5 px-3 text-[#222925]">
                        {sc.applianceSnapshots.filter((a) => a.enabled).length}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 text-[#586B60]">Est. baseline load</td>
                    {comparedScenarios.map((sc) => {
                      const ev = evaluatedById[sc.id];
                      return (
                        <td key={sc.id} className="py-2.5 px-3 text-[#222925]">
                          {formatKwh(ev?.valid ? ev.baselineKwh : sc.summarySnapshot.baselineKwh)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 text-[#586B60]">Optimized load</td>
                    {comparedScenarios.map((sc) => {
                      const ev = evaluatedById[sc.id];
                      return (
                        <td key={sc.id} className="py-2.5 px-3 text-[#222925]">
                          {formatKwh(ev?.valid ? ev.optimizedKwh : sc.summarySnapshot.optimizedKwh)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr className="bg-[#F4F3EC]/60 font-semibold">
                    <td className="py-2.5 px-3 text-[#193C31]">Simulated energy saving</td>
                    {comparedScenarios.map((sc) => {
                      const ev = evaluatedById[sc.id];
                      const kwh = ev?.valid ? ev.savedKwh : sc.summarySnapshot.savedKwh;
                      const pct = ev?.valid
                        ? ev.reductionPercent
                        : sc.summarySnapshot.reductionPercent;
                      return (
                        <td key={sc.id} className="py-2.5 px-3 text-[#193C31]">
                          {formatKwh(kwh)} ({formatPercent(pct)})
                        </td>
                      );
                    })}
                  </tr>
                  <tr className="font-semibold">
                    <td className="py-2.5 px-3 text-[#193C31]">Est. monthly cost saving</td>
                    {comparedScenarios.map((sc) => {
                      const ev = evaluatedById[sc.id];
                      return (
                        <td key={sc.id} className="py-2.5 px-3 text-[#193C31]">
                          {formatInr(ev?.valid ? ev.savedCostInr : sc.summarySnapshot.savedCostInr)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 text-[#586B60]">Est. carbon saving</td>
                    {comparedScenarios.map((sc) => {
                      const ev = evaluatedById[sc.id];
                      const kg = ev?.valid
                        ? ev.savedEmissionsKgCo2e
                        : sc.summarySnapshot.savedEmissionsKgCo2e;
                      return (
                        <td key={sc.id} className="py-2.5 px-3 text-[#222925]">
                          {kg.toFixed(1)} kg CO₂e
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 text-[#586B60]">Tariff snapshot</td>
                    {comparedScenarios.map((sc) => (
                      <td key={sc.id} className="py-2.5 px-3 text-[#586B60]">
                        {sc.tariffSnapshot.tariffType === 'flat'
                          ? `Flat ₹${sc.tariffSnapshot.flatRatePerKwh}/kWh`
                          : `${formatCostMethodBadge(sc.summarySnapshot.costMethod)}`}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 text-[#586B60]">Emission factor snapshot</td>
                    {comparedScenarios.map((sc) => (
                      <td key={sc.id} className="py-2.5 px-3 text-[#586B60]">
                        {sc.emissionFactorSnapshot.valueKgCo2ePerKwh}{' '}
                        {sc.emissionFactorSnapshot.unit} ({sc.emissionFactorSnapshot.provenanceStatus})
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Saved scenario list */}
        {scenarios.length === 0 ? (
          <div className="p-8 rounded-[8px] border border-dashed border-[#D8DED3] bg-[#F4F3EC] text-center space-y-2">
            <p className="text-sm font-medium text-[#222925]">No saved scenarios yet</p>
            <p className="text-xs text-[#586B60] max-w-md mx-auto">
              Configure a single or multi-appliance intervention in the Simulate tab and click Save
              scenario to preserve a reproducible snapshot.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {scenarios.map((sc) => {
              const ev = evaluatedById[sc.id];
              const isExpanded = expandedId === sc.id;
              const isSelectedForCompare = validCompareIds.includes(sc.id);
              const enabledSnaps = sc.applianceSnapshots.filter((a) => a.enabled);

              const tariffChanged =
                sc.tariffSnapshot.tariffType !== activeTariff.tariffType ||
                (sc.tariffSnapshot.tariffType === 'flat' &&
                  Math.abs(sc.tariffSnapshot.flatRatePerKwh - activeTariff.flatRatePerKwh) > 1e-6);
              const efChanged =
                Math.abs(
                  sc.emissionFactorSnapshot.valueKgCo2ePerKwh -
                    activeEmissionFactor.valueKgCo2ePerKwh
                ) > 1e-6;

              const savedKwh = ev?.valid ? ev.savedKwh : sc.summarySnapshot.savedKwh;
              const savedCost = ev?.valid ? ev.savedCostInr : sc.summarySnapshot.savedCostInr;
              const reductionPct = ev?.valid
                ? ev.reductionPercent
                : sc.summarySnapshot.reductionPercent;
              const savedCarbon = ev?.valid
                ? ev.savedEmissionsKgCo2e
                : sc.summarySnapshot.savedEmissionsKgCo2e;

              return (
                <article
                  key={sc.id}
                  className={`rounded-[8px] border transition-colors ${
                    isSelectedForCompare
                      ? 'border-[#193C31] bg-[#F4F3EC]/70'
                      : 'border-[#D8DED3] bg-[#FFFFFF]'
                  }`}
                >
                  <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0">
                      {scenarios.length >= 2 && (
                        <label className="min-h-[44px] min-w-[28px] flex items-center cursor-pointer pt-0.5">
                          <input
                            type="checkbox"
                            checked={isSelectedForCompare}
                            onChange={() => toggleCompare(sc.id)}
                            aria-label={`Select ${sc.name} for comparison`}
                            className="w-4 h-4 accent-[#193C31]"
                          />
                        </label>
                      )}
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold text-[#222925] truncate">
                            {sc.name}
                          </h3>
                          {sc.summarySnapshot.isSimplifiedEstimate && (
                            <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-amber-50 text-amber-900 border border-amber-200">
                              Simplified estimate
                            </span>
                          )}
                          {(tariffChanged || efChanged) && (
                            <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#F4F3EC] text-[#586B60] border border-[#D8DED3]">
                              Historical snapshot differs from active settings
                            </span>
                          )}
                        </div>
                        {sc.description && (
                          <p className="text-xs text-[#586B60]">{sc.description}</p>
                        )}
                        <p className="text-xs text-[#586B60] tabular-nums">
                          {enabledSnaps.length}{' '}
                          {enabledSnaps.length === 1 ? 'appliance' : 'appliances'} · Updated{' '}
                          {formatDateShort(sc.updatedAt)} ·{' '}
                          {formatCostMethodBadge(sc.summarySnapshot.costMethod)}
                        </p>
                      </div>
                    </div>

                    {/* Key reproduced metrics + actions */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between lg:justify-end gap-4">
                      <div className="grid grid-cols-3 gap-4 text-left sm:text-right tabular-nums">
                        <div>
                          <span className="text-[11px] text-[#586B60] block">Energy saved</span>
                          <span className="text-sm font-semibold text-[#193C31]">
                            {formatKwh(savedKwh)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] text-[#586B60] block">Cost saved</span>
                          <span className="text-sm font-semibold text-[#193C31]">
                            {formatInr(savedCost)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] text-[#586B60] block">Reduction</span>
                          <span className="text-sm font-semibold text-[#193C31]">
                            {formatPercent(reductionPct)}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 border-t sm:border-t-0 border-[#D8DED3] pt-2 sm:pt-0">
                        <button
                          type="button"
                          onClick={() => onLoadScenario(sc)}
                          className="min-h-[44px] px-3 rounded-[6px] bg-[#E2EBD6] text-[#193C31] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#D6E7BA]"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>Load / edit</span>
                        </button>
                        {canWrite && (
                          <button
                            type="button"
                            disabled={duplicatingId === sc.id}
                            onClick={() => void handleDuplicate(sc.id)}
                            aria-label={`Duplicate ${sc.name}`}
                            title="Duplicate scenario"
                            className="min-h-[44px] min-w-[44px] rounded-[6px] text-[#586B60] hover:bg-[#F4F3EC] hover:text-[#193C31] inline-flex items-center justify-center disabled:opacity-50"
                          >
                            {duplicatingId === sc.id ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : sc.id)}
                          aria-expanded={isExpanded}
                          aria-label={`View snapshot details for ${sc.name}`}
                          title="Snapshot details"
                          className="min-h-[44px] min-w-[44px] rounded-[6px] text-[#586B60] hover:bg-[#F4F3EC] hover:text-[#193C31] inline-flex items-center justify-center"
                        >
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </button>
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => setDeletingScenario(sc)}
                            aria-label={`Delete ${sc.name}`}
                            title="Delete scenario"
                            className="min-h-[44px] min-w-[44px] rounded-[6px] text-[#586B60] hover:bg-red-50 hover:text-red-700 inline-flex items-center justify-center"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Expandable historical snapshot breakdown */}
                  {isExpanded && (
                    <div className="border-t border-[#D8DED3] bg-[#F4F3EC]/60 p-4 sm:p-5 space-y-4 text-xs">
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div className="p-3 rounded-[6px] bg-[#FFFFFF] border border-[#D8DED3]">
                          <p className="font-semibold text-[#193C31]">Locked tariff snapshot</p>
                          <p className="text-[#222925] mt-1">{sc.tariffSnapshot.name}</p>
                          <p className="text-[#586B60] mt-0.5 tabular-nums">
                            {sc.tariffSnapshot.tariffType === 'flat'
                              ? `Flat ₹${sc.tariffSnapshot.flatRatePerKwh}/kWh`
                              : `Progressive (${sc.tariffSnapshot.slabs.length} slabs)`}
                            {sc.tariffSnapshot.fixedChargeInr > 0
                              ? ` · Fixed ₹${sc.tariffSnapshot.fixedChargeInr}`
                              : ''}
                            {sc.tariffSnapshot.isIllustrative ? ' · illustrative' : ''}
                          </p>
                        </div>

                        <div className="p-3 rounded-[6px] bg-[#FFFFFF] border border-[#D8DED3]">
                          <p className="font-semibold text-[#193C31]">
                            Locked emission factor snapshot
                          </p>
                          <p className="text-[#222925] mt-1 tabular-nums">
                            {sc.emissionFactorSnapshot.valueKgCo2ePerKwh}{' '}
                            {sc.emissionFactorSnapshot.unit} → {savedCarbon.toFixed(1)} kg CO₂e
                            saved
                          </p>
                          <p className="text-[#586B60] mt-0.5">
                            {sc.emissionFactorSnapshot.sourceName} (
                            {sc.emissionFactorSnapshot.referenceYear},{' '}
                            {sc.emissionFactorSnapshot.provenanceStatus})
                          </p>
                        </div>

                        <div className="p-3 rounded-[6px] bg-[#FFFFFF] border border-[#D8DED3]">
                          <p className="font-semibold text-[#193C31]">
                            Locked workspace baseline bill
                          </p>
                          <p className="text-[#222925] mt-1 tabular-nums">
                            {sc.workspaceBaselineSnapshot.kwh !== null
                              ? formatKwh(sc.workspaceBaselineSnapshot.kwh)
                              : 'None stored'}
                          </p>
                          <p className="text-[#586B60] mt-0.5">
                            {sc.workspaceBaselineSnapshot.sourceLabel ??
                              'Evaluated on appliance load alone'}
                          </p>
                        </div>
                      </div>

                      <div className="overflow-x-auto bg-[#FFFFFF] border border-[#D8DED3] rounded-[6px]">
                        <table className="w-full text-left border-collapse min-w-[560px]">
                          <thead>
                            <tr className="bg-[#F4F3EC] border-b border-[#D8DED3] text-[11px] text-[#586B60]">
                              <th className="py-2 px-3">Appliance snapshot</th>
                              <th className="py-2 px-3">Baseline assumptions</th>
                              <th className="py-2 px-3">Interventions</th>
                              <th className="py-2 px-3 text-right">Est. saved</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#D8DED3] tabular-nums">
                            {enabledSnaps.map((snap) => {
                              const itemRes = ev?.items.find(
                                (it) => it.applianceId === snap.applianceId
                              );
                              const ivParts: string[] = [];
                              if (snap.runtimeReductionHoursPerDay > 0) {
                                ivParts.push(`−${snap.runtimeReductionHoursPerDay} h/d active`);
                              }
                              if (
                                snap.replacementWatts !== null &&
                                snap.replacementWatts < snap.powerWatts
                              ) {
                                ivParts.push(
                                  `${snap.powerWatts} W → ${snap.replacementWatts} W`
                                );
                              }
                              if (snap.standbyReductionHoursPerDay > 0) {
                                ivParts.push(`−${snap.standbyReductionHoursPerDay} h/d idle`);
                              }
                              if (
                                snap.replacementStandbyWatts !== null &&
                                snap.replacementStandbyWatts < snap.standbyWatts
                              ) {
                                ivParts.push(
                                  `idle ${snap.standbyWatts} W → ${snap.replacementStandbyWatts} W`
                                );
                              }
                              return (
                                <tr key={snap.applianceId}>
                                  <td className="py-2 px-3 font-medium text-[#222925]">
                                    {snap.name}
                                  </td>
                                  <td className="py-2 px-3 text-[#586B60]">
                                    {snap.quantity} × {snap.powerWatts} W · {snap.hoursPerDay} h/d ·{' '}
                                    {snap.daysPerMonth} d/mo
                                    {snap.dutyCycle < 1
                                      ? ` · ${Math.round(snap.dutyCycle * 100)}% duty`
                                      : ''}
                                    {snap.standbyWatts > 0 && snap.standbyHoursPerDay > 0
                                      ? ` · ${snap.standbyWatts} W × ${snap.standbyHoursPerDay} h idle`
                                      : ''}
                                  </td>
                                  <td className="py-2 px-3 text-[#222925]">
                                    {ivParts.length > 0 ? ivParts.join(' · ') : 'No reduction'}
                                  </td>
                                  <td className="py-2 px-3 text-right font-semibold text-[#193C31]">
                                    {itemRes ? formatKwh(itemRes.savedKwh) : '—'}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Delete scenario confirmation modal */}
      {deletingScenario && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#222925]/50"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-scen-title"
        >
          <div className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] w-full max-w-md p-6 space-y-4">
            <h3 id="delete-scen-title" className="text-base font-semibold text-[#193C31]">
              Delete saved scenario?
            </h3>
            <p className="text-sm text-[#586B60]">
              <strong className="text-[#222925]">{deletingScenario.name}</strong> and its stored
              historical snapshot will be permanently removed from your{' '}
              {isDemoPreview ? 'temporary demo preview' : 'workspace'}.
            </p>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeletingScenario(null)}
                className="min-h-[44px] px-4 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm font-medium text-[#222925] hover:bg-[#F4F3EC]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="min-h-[44px] px-4 rounded-[8px] bg-red-700 text-[#FFFFFF] text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-red-800 disabled:opacity-60"
              >
                {deleting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Delete scenario</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
