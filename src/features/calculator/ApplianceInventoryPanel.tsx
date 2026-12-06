import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  Pencil,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  ALL_APPLIANCE_PRESETS,
  APPLIANCE_CATEGORY_LABELS,
} from '../../data/presets';
import { calculateApplianceBaselineKwh } from '../../engine/auditor';
import { formatKwh } from '../../engine/consumption';
import type {
  ActionResult,
  ApplianceItem,
  AppliancePreset,
  ScenarioWorkspaceBaselineSnapshot,
  WorkspaceMode,
} from '../../types/energy';

interface ApplianceInventoryPanelProps {
  siteType: WorkspaceMode;
  appliances: ApplianceItem[];
  workspaceBaseline: ScenarioWorkspaceBaselineSnapshot;
  canWrite: boolean;
  isDemoPreview: boolean;
  onOpenCreate: () => void;
  onOpenEdit: (appliance: ApplianceItem) => void;
  onDelete: (applianceId: string) => Promise<ActionResult>;
  onAddPreset: (preset: AppliancePreset) => Promise<ActionResult<ApplianceItem>>;
  onSimulateAppliance: (appliance: ApplianceItem) => void;
  onSimulateAll: () => void;
}

export const ApplianceInventoryPanel: React.FC<ApplianceInventoryPanelProps> = ({
  siteType,
  appliances,
  workspaceBaseline,
  canWrite,
  isDemoPreview,
  onOpenCreate,
  onOpenEdit,
  onDelete,
  onAddPreset,
  onSimulateAppliance,
  onSimulateAll,
}) => {
  const [showPresets, setShowPresets] = useState(appliances.length === 0);
  const [presetMode, setPresetMode] = useState<WorkspaceMode>(siteType);
  const [addingPresetKey, setAddingPresetKey] = useState<string | null>(null);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<ApplianceItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const presets = ALL_APPLIANCE_PRESETS[presetMode];
  const existingPresetKeys = new Set(
    appliances.map((a) => a.sourcePresetKey).filter((k): k is string => Boolean(k))
  );

  let totalActiveKwh = 0;
  let totalStandbyKwh = 0;
  const rows = appliances.map((app) => {
    const est = calculateApplianceBaselineKwh(app);
    totalActiveKwh += est.activeBaselineKwh;
    totalStandbyKwh += est.standbyBaselineKwh;
    return { app, est };
  });
  const totalEstimatedKwh = totalActiveKwh + totalStandbyKwh;

  const handleAddPresetClick = async (preset: AppliancePreset) => {
    setActionError(null);
    setAddingPresetKey(preset.key);
    const res = await onAddPreset(preset);
    setAddingPresetKey(null);
    if (!res.ok) {
      setActionError(res.error ?? 'Could not add preset appliance.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteItem) return;
    setActionError(null);
    setDeleting(true);
    const res = await onDelete(confirmDeleteItem.id);
    setDeleting(false);
    if (!res.ok) {
      setActionError(res.error ?? 'Could not delete appliance.');
      return;
    }
    setConfirmDeleteItem(null);
  };

  const billCoveragePercent =
    workspaceBaseline.kwh && workspaceBaseline.kwh > 0
      ? (totalEstimatedKwh / workspaceBaseline.kwh) * 100
      : null;

  return (
    <div className="space-y-6">
      {/* Top inventory summary comparing estimated appliance load vs recorded bill */}
      <section className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-[#193C31]">Appliance inventory</h2>
            <p className="text-xs text-[#586B60] mt-1">
              {isDemoPreview
                ? 'Editable demonstration inventory stored only in browser memory.'
                : 'Workspace-scoped appliance assumptions persisted in Cloud Firestore.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {appliances.length > 0 && (
              <button
                type="button"
                onClick={onSimulateAll}
                className="min-h-[44px] px-4 rounded-[8px] border border-[#648575] bg-[#E2EBD6] text-[#193C31] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#D6E7BA] transition-colors"
              >
                <Play className="w-4 h-4" />
                <span>Simulate inventory</span>
              </button>
            )}
            {canWrite && (
              <button
                type="button"
                onClick={onOpenCreate}
                className="min-h-[44px] px-4 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#222925] transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Add custom appliance</span>
              </button>
            )}
          </div>
        </div>

        {/* Distinct provenance summary: Estimated appliance load vs Recorded monthly bill */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-[#D8DED3] pt-4">
          <div className="p-3.5 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3]">
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#586B60]">
              Estimated inventory load
            </p>
            <p className="text-lg font-semibold text-[#193C31] mt-1 tabular-nums">
              {formatKwh(totalEstimatedKwh)}
            </p>
            <p className="text-[11px] text-[#586B60] tabular-nums mt-0.5">
              Active {formatKwh(totalActiveKwh)} · Standby {formatKwh(totalStandbyKwh)}
            </p>
          </div>

          <div className="p-3.5 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3]">
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#586B60]">
              {workspaceBaseline.isSynthetic ? 'Synthetic demo monthly bill' : 'Recorded monthly bill'}
            </p>
            <p className="text-lg font-semibold text-[#222925] mt-1 tabular-nums">
              {workspaceBaseline.kwh !== null ? formatKwh(workspaceBaseline.kwh) : 'Not recorded'}
            </p>
            <p className="text-[11px] text-[#586B60] mt-0.5 truncate">
              {workspaceBaseline.periodStart && workspaceBaseline.periodEnd
                ? `${workspaceBaseline.periodStart} to ${workspaceBaseline.periodEnd}`
                : 'Add a 25–35 day bill for full-bill progressive checks'}
            </p>
          </div>

          <div className="p-3.5 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3]">
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#586B60]">
              Share of recorded bill
            </p>
            <p className="text-lg font-semibold text-[#222925] mt-1 tabular-nums">
              {billCoveragePercent !== null ? `${billCoveragePercent.toFixed(1)}%` : '—'}
            </p>
            <p className="text-[11px] text-[#586B60] mt-0.5">
              {billCoveragePercent !== null && billCoveragePercent > 100
                ? 'Exceeds recorded bill—review runtime or duty assumptions'
                : 'Reference only; appliance totals are unmetered estimates'}
            </p>
          </div>
        </div>

        {actionError && (
          <p
            className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-[8px] p-3"
            role="alert"
          >
            {actionError}
          </p>
        )}

        {/* Inventory table (desktop) / stacked rows (mobile) */}
        {rows.length === 0 ? (
          <div className="p-8 rounded-[8px] border border-dashed border-[#D8DED3] bg-[#F4F3EC] text-center space-y-2">
            <p className="text-sm font-medium text-[#222925]">No appliances in this inventory yet</p>
            <p className="text-xs text-[#586B60] max-w-md mx-auto">
              Add a curated preset below or create a custom appliance with your own wattage, daily
              runtime, duty cycle, and standby draw.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto border border-[#D8DED3] rounded-[8px]">
            <table className="w-full text-left border-collapse min-w-[680px]">
              <thead>
                <tr className="bg-[#F4F3EC] border-b border-[#D8DED3] text-[11px] font-semibold uppercase tracking-wider text-[#586B60]">
                  <th className="py-3 px-4">Appliance</th>
                  <th className="py-3 px-3 text-right">Qty</th>
                  <th className="py-3 px-3 text-right">Power</th>
                  <th className="py-3 px-3 text-right">Schedule</th>
                  <th className="py-3 px-3 text-right">Duty / Standby</th>
                  <th className="py-3 px-3 text-right">Est. monthly</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D8DED3] text-sm">
                {rows.map(({ app, est }) => (
                  <tr key={app.id} className="bg-[#FFFFFF] hover:bg-[#F4F3EC]/60">
                    <td className="py-3 px-4">
                      <p className="font-medium text-[#222925]">{app.name}</p>
                      <p className="text-xs text-[#586B60]">
                        {APPLIANCE_CATEGORY_LABELS[app.category]}
                        {app.notes ? ` · ${app.notes}` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums text-[#222925]">
                      {app.quantity}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums text-[#222925]">
                      {app.powerWatts} W
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums text-[#586B60] text-xs">
                      {app.hoursPerDay} h/d · {app.daysPerMonth} d/mo
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums text-[#586B60] text-xs">
                      <span>{Math.round(app.dutyCycle * 100)}% duty</span>
                      {app.standbyWatts > 0 && app.standbyHoursPerDay > 0 && (
                        <span className="block">
                          {app.standbyWatts} W × {app.standbyHoursPerDay} h idle
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums">
                      <span className="font-semibold text-[#193C31]">
                        {formatKwh(est.totalBaselineKwh)}
                      </span>
                      {est.standbyBaselineKwh > 0 && (
                        <span className="block text-[11px] text-[#586B60]">
                          incl. {formatKwh(est.standbyBaselineKwh)} idle
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => onSimulateAppliance(app)}
                          title="Simulate this appliance"
                          className="min-h-[44px] px-2.5 rounded-[6px] text-xs font-medium text-[#193C31] hover:bg-[#E2EBD6] inline-flex items-center gap-1"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>Simulate</span>
                        </button>
                        {canWrite && (
                          <>
                            <button
                              type="button"
                              onClick={() => onOpenEdit(app)}
                              aria-label={`Edit ${app.name}`}
                              className="min-h-[44px] min-w-[44px] rounded-[6px] text-[#586B60] hover:bg-[#F4F3EC] hover:text-[#193C31] inline-flex items-center justify-center"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteItem(app)}
                              aria-label={`Delete ${app.name}`}
                              className="min-h-[44px] min-w-[44px] rounded-[6px] text-[#586B60] hover:bg-red-50 hover:text-red-700 inline-flex items-center justify-center"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Expandable curated household & school presets */}
      {canWrite && (
        <section className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] overflow-hidden">
          <button
            type="button"
            onClick={() => setShowPresets((v) => !v)}
            aria-expanded={showPresets}
            className="w-full min-h-[52px] px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-[#F4F3EC]/60 transition-colors"
          >
            <div>
              <h3 className="text-sm font-semibold text-[#193C31]">
                Starter appliance presets (editable typical values)
              </h3>
              <p className="text-xs text-[#586B60] mt-0.5">
                Add typical school or household appliances with one click, then adjust quantity and
                wattage to match your site.
              </p>
            </div>
            {showPresets ? (
              <ChevronUp className="w-4 h-4 text-[#193C31] shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#193C31] shrink-0" />
            )}
          </button>

          {showPresets && (
            <div className="border-t border-[#D8DED3] p-6 space-y-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPresetMode('school')}
                  className={`min-h-[44px] px-4 rounded-[8px] text-sm font-medium border transition-colors ${
                    presetMode === 'school'
                      ? 'bg-[#193C31] text-[#FFFFFF] border-[#193C31]'
                      : 'bg-[#F4F3EC] text-[#222925] border-[#D8DED3] hover:bg-[#E2EBD6]'
                  }`}
                >
                  School presets ({ALL_APPLIANCE_PRESETS.school.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPresetMode('household')}
                  className={`min-h-[44px] px-4 rounded-[8px] text-sm font-medium border transition-colors ${
                    presetMode === 'household'
                      ? 'bg-[#193C31] text-[#FFFFFF] border-[#193C31]'
                      : 'bg-[#F4F3EC] text-[#222925] border-[#D8DED3] hover:bg-[#E2EBD6]'
                  }`}
                >
                  Household presets ({ALL_APPLIANCE_PRESETS.household.length})
                </button>
              </div>

              <div className="divide-y divide-[#D8DED3] border border-[#D8DED3] rounded-[8px]">
                {presets.map((preset) => {
                  const est = calculateApplianceBaselineKwh(preset);
                  const alreadyAdded = existingPresetKeys.has(preset.key);
                  const isBusy = addingPresetKey === preset.key;
                  return (
                    <div
                      key={preset.key}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FFFFFF]"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-[#222925]">{preset.name}</span>
                          <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#F4F3EC] text-[#586B60] border border-[#D8DED3]">
                            {APPLIANCE_CATEGORY_LABELS[preset.category]}
                          </span>
                          {alreadyAdded && (
                            <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#E2EBD6] text-[#193C31]">
                              In inventory
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#586B60] tabular-nums">
                          {preset.quantity} units × {preset.powerWatts} W · {preset.hoursPerDay} h/d
                          · {preset.daysPerMonth} d/mo
                          {preset.dutyCycle < 1 ? ` · ${Math.round(preset.dutyCycle * 100)}% duty` : ''}
                          {preset.standbyWatts > 0
                            ? ` · ${preset.standbyWatts} W × ${preset.standbyHoursPerDay} h standby`
                            : ''}
                          {' · '}
                          <strong className="font-medium text-[#193C31]">
                            ~{formatKwh(est.totalBaselineKwh)}/mo
                          </strong>
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleAddPresetClick(preset)}
                        className="min-h-[44px] px-4 rounded-[8px] border border-[#D8DED3] bg-[#F4F3EC] text-[#193C31] text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-[#E2EBD6] disabled:opacity-60 shrink-0"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                        <span>{alreadyAdded ? 'Add another' : 'Add to inventory'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Delete confirmation modal */}
      {confirmDeleteItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#222925]/50"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-app-title"
        >
          <div className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] w-full max-w-md p-6 space-y-4">
            <h3 id="delete-app-title" className="text-base font-semibold text-[#193C31]">
              Remove appliance from inventory?
            </h3>
            <p className="text-sm text-[#586B60]">
              <strong className="text-[#222925]">{confirmDeleteItem.name}</strong> will be removed
              from your {isDemoPreview ? 'temporary demo preview' : 'workspace inventory'}. Existing
              saved scenarios retain their own historical snapshots and will not be altered.
            </p>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteItem(null)}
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
                <span>Remove appliance</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
