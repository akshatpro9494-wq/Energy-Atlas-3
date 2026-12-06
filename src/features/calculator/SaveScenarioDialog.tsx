import React, { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { formatInr, formatKwh, formatPercent } from '../../engine/consumption';
import { scenarioMetaSchema } from '../../lib/validation';
import type {
  ActionResult,
  AuditorScenario,
  MultiApplianceSimulationResult,
  ScenarioEmissionFactorSnapshot,
  ScenarioTariffSnapshot,
  ScenarioWorkspaceBaselineSnapshot,
} from '../../types/energy';

interface SaveScenarioDialogProps {
  open: boolean;
  editingScenario: AuditorScenario | null;
  simulation: MultiApplianceSimulationResult;
  tariffSnapshot: ScenarioTariffSnapshot;
  emissionFactorSnapshot: ScenarioEmissionFactorSnapshot;
  workspaceBaselineSnapshot: ScenarioWorkspaceBaselineSnapshot;
  enabledApplianceCount: number;
  isDemoPreview: boolean;
  onClose: () => void;
  onConfirm: (params: {
    name: string;
    description: string | null;
    saveAsCopy: boolean;
  }) => Promise<ActionResult<AuditorScenario>>;
}

export const SaveScenarioDialog: React.FC<SaveScenarioDialogProps> = ({
  open,
  editingScenario,
  simulation,
  tariffSnapshot,
  emissionFactorSnapshot,
  workspaceBaselineSnapshot,
  enabledApplianceCount,
  isDemoPreview,
  onClose,
  onConfirm,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saveAsCopy, setSaveAsCopy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(editingScenario ? editingScenario.name : '');
    setDescription(editingScenario?.description ?? '');
    setSaveAsCopy(false);
    setFieldErrors({});
    setSubmitError(null);
    setSaving(false);
  }, [open, editingScenario]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setSubmitError(null);

    const parsed = scenarioMetaSchema.safeParse({
      name,
      description: description.trim() === '' ? null : description.trim(),
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'name');
        if (!next[key]) next[key] = issue.message;
      }
      setFieldErrors(next);
      return;
    }

    setSaving(true);
    const res = await onConfirm({
      name: parsed.data.name,
      description: parsed.data.description,
      saveAsCopy: Boolean(editingScenario && saveAsCopy),
    });
    setSaving(false);

    if (!res.ok) {
      setSubmitError(res.error ?? 'Could not save scenario.');
      return;
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#222925]/50 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-scenario-title"
    >
      <div className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] w-full max-w-lg my-auto">
        <div className="flex items-start justify-between gap-4 p-6 border-b border-[#D8DED3]">
          <div>
            <h2 id="save-scenario-title" className="text-lg font-semibold text-[#193C31]">
              {editingScenario && !saveAsCopy
                ? 'Update saved scenario'
                : 'Save conservation scenario'}
            </h2>
            <p className="text-xs text-[#586B60] mt-1">
              {isDemoPreview
                ? 'Stored temporarily in demo preview memory (unsaved across page reloads).'
                : 'Locks exact appliance, tariff, emission factor, and baseline bill snapshots for reproducible comparison.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close dialog"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[8px] text-[#586B60] hover:bg-[#F4F3EC] hover:text-[#222925]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="scen-name" className="block text-xs font-medium text-[#222925]">
              Scenario name
            </label>
            <input
              id="scen-name"
              type="text"
              maxLength={120}
              placeholder="e.g. Summer fan shutdown + LED tube upgrade"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] focus:outline-none focus:ring-2 focus:ring-[#193C31]"
            />
            {fieldErrors.name && (
              <p className="text-xs text-red-700" role="alert">
                {fieldErrors.name}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="scen-desc" className="block text-xs font-medium text-[#222925]">
              Description / notes (optional)
            </label>
            <textarea
              id="scen-desc"
              rows={2}
              maxLength={500}
              placeholder="Summarize assumptions, target rooms, or implementation steps."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full p-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] focus:outline-none focus:ring-2 focus:ring-[#193C31]"
            />
            {fieldErrors.description && (
              <p className="text-xs text-red-700" role="alert">
                {fieldErrors.description}
              </p>
            )}
          </div>

          {editingScenario && (
            <label className="flex items-center gap-2.5 min-h-[44px] px-3 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3] text-xs font-medium text-[#222925] cursor-pointer">
              <input
                type="checkbox"
                checked={saveAsCopy}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setSaveAsCopy(checked);
                  if (checked && name.trim() === editingScenario.name) {
                    setName(`${editingScenario.name} (Copy)`.slice(0, 120));
                  }
                }}
                className="w-4 h-4 accent-[#193C31]"
              />
              <span>Save as a new copy (keep “{editingScenario.name}” unchanged)</span>
            </label>
          )}

          {/* Snapshot summary locked into the scenario document */}
          <div className="rounded-[8px] bg-[#E2EBD6] border border-[#D8DED3] p-4 space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#193C31]">
              Snapshot to be locked ({enabledApplianceCount}{' '}
              {enabledApplianceCount === 1 ? 'appliance' : 'appliances'})
            </p>
            <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
              <div>
                <span className="text-[#586B60] block">Simulated saving</span>
                <span className="font-semibold text-[#193C31]">
                  {formatKwh(simulation.savedKwh)} ({formatPercent(simulation.reductionPercent)})
                </span>
              </div>
              <div>
                <span className="text-[#586B60] block">Est. cost saving</span>
                <span className="font-semibold text-[#193C31]">
                  {formatInr(simulation.savedCostInr)}
                </span>
              </div>
              <div>
                <span className="text-[#586B60] block">Est. carbon saving</span>
                <span className="font-semibold text-[#193C31]">
                  {simulation.savedEmissionsKgCo2e.toFixed(1)} kg CO₂e
                </span>
              </div>
            </div>
            <div className="border-t border-[#D8DED3] pt-2 text-[11px] text-[#586B60] space-y-0.5">
              <p>
                Tariff: <span className="text-[#222925]">{tariffSnapshot.name}</span> (
                {tariffSnapshot.tariffType === 'flat'
                  ? `Flat ₹${tariffSnapshot.flatRatePerKwh}/kWh`
                  : `Progressive slabs · ${tariffSnapshot.slabs.length} tiers`}
                {tariffSnapshot.isIllustrative ? ' · illustrative' : ''})
              </p>
              <p>
                Emission factor:{' '}
                <span className="text-[#222925]">
                  {emissionFactorSnapshot.valueKgCo2ePerKwh} {emissionFactorSnapshot.unit}
                </span>{' '}
                ({emissionFactorSnapshot.provenanceStatus}, {emissionFactorSnapshot.referenceYear})
              </p>
              <p>
                Monthly bill baseline:{' '}
                <span className="text-[#222925]">
                  {workspaceBaselineSnapshot.kwh !== null
                    ? `${formatKwh(workspaceBaselineSnapshot.kwh)} (${workspaceBaselineSnapshot.sourceLabel ?? 'monthly bill'})`
                    : 'None (appliance-only estimate)'}
                </span>
              </p>
            </div>
          </div>

          {submitError && (
            <p
              className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-[8px] p-3"
              role="alert"
            >
              {submitError}
            </p>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="min-h-[44px] px-4 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm font-medium text-[#222925] hover:bg-[#F4F3EC]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#222925] disabled:opacity-60"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {editingScenario && !saveAsCopy ? 'Update scenario' : 'Save scenario'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
