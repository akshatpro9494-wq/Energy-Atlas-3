import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, X } from 'lucide-react';
import { APPLIANCE_CATEGORY_LABELS } from '../../data/presets';
import { calculateApplianceBaselineKwh } from '../../engine/auditor';
import { formatKwh } from '../../engine/consumption';
import { applianceItemSchema } from '../../lib/validation';
import type {
  ActionResult,
  ApplianceCategory,
  ApplianceItem,
  ApplianceItemInput,
} from '../../types/energy';

interface ApplianceDialogProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialAppliance: ApplianceItem | null;
  defaultDaysPerMonth: number;
  isDemoPreview: boolean;
  onClose: () => void;
  onSave: (input: ApplianceItemInput) => Promise<ActionResult<ApplianceItem>>;
}

interface DraftState {
  name: string;
  category: ApplianceCategory;
  quantity: string;
  powerWatts: string;
  hoursPerDay: string;
  daysPerMonth: string;
  dutyCyclePercent: string;
  standbyWatts: string;
  standbyHoursPerDay: string;
  notes: string;
}

const CATEGORIES = Object.keys(APPLIANCE_CATEGORY_LABELS) as ApplianceCategory[];

function parseNum(raw: string): number {
  const t = raw.trim();
  if (t === '') return Number.NaN;
  return Number(t);
}

function buildInitialDraft(
  appliance: ApplianceItem | null,
  defaultDaysPerMonth: number
): DraftState {
  if (!appliance) {
    return {
      name: '',
      category: 'cooling',
      quantity: '1',
      powerWatts: '60',
      hoursPerDay: '6',
      daysPerMonth: String(defaultDaysPerMonth),
      dutyCyclePercent: '100',
      standbyWatts: '0',
      standbyHoursPerDay: '0',
      notes: '',
    };
  }
  return {
    name: appliance.name,
    category: appliance.category,
    quantity: String(appliance.quantity),
    powerWatts: String(appliance.powerWatts),
    hoursPerDay: String(appliance.hoursPerDay),
    daysPerMonth: String(appliance.daysPerMonth),
    dutyCyclePercent: String(Math.round(appliance.dutyCycle * 10000) / 100),
    standbyWatts: String(appliance.standbyWatts),
    standbyHoursPerDay: String(appliance.standbyHoursPerDay),
    notes: appliance.notes ?? '',
  };
}

export const ApplianceDialog: React.FC<ApplianceDialogProps> = ({
  open,
  mode,
  initialAppliance,
  defaultDaysPerMonth,
  isDemoPreview,
  onClose,
  onSave,
}) => {
  const [draft, setDraft] = useState<DraftState>(() =>
    buildInitialDraft(initialAppliance, defaultDaysPerMonth)
  );
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(buildInitialDraft(initialAppliance, defaultDaysPerMonth));
    const hasAdvancedValues = Boolean(
      initialAppliance &&
        (initialAppliance.dutyCycle < 1 ||
          initialAppliance.standbyWatts > 0 ||
          initialAppliance.standbyHoursPerDay > 0 ||
          initialAppliance.notes)
    );
    setShowAdvanced(hasAdvancedValues);
    setFieldErrors({});
    setSubmitError(null);
    setSaving(false);
  }, [open, initialAppliance, defaultDaysPerMonth]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  const activeHrs = parseNum(draft.hoursPerDay);
  const standbyHrs = parseNum(draft.standbyHoursPerDay);
  const remainingDailyHours = Number.isFinite(activeHrs)
    ? Math.max(0, Math.round((24 - activeHrs) * 100) / 100)
    : 24;

  let previewBaseline: { activeBaselineKwh: number; standbyBaselineKwh: number; totalBaselineKwh: number } | null =
    null;
  try {
    const pct = parseNum(draft.dutyCyclePercent);
    previewBaseline = calculateApplianceBaselineKwh({
      quantity: parseNum(draft.quantity),
      powerWatts: parseNum(draft.powerWatts),
      hoursPerDay: activeHrs,
      daysPerMonth: parseNum(draft.daysPerMonth),
      dutyCycle: Number.isFinite(pct) ? pct / 100 : Number.NaN,
      standbyWatts: parseNum(draft.standbyWatts),
      standbyHoursPerDay: standbyHrs,
    });
  } catch {
    previewBaseline = null;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setSubmitError(null);

    const pct = parseNum(draft.dutyCyclePercent);
    const candidate = {
      name: draft.name,
      category: draft.category,
      quantity: parseNum(draft.quantity),
      powerWatts: parseNum(draft.powerWatts),
      hoursPerDay: parseNum(draft.hoursPerDay),
      daysPerMonth: parseNum(draft.daysPerMonth),
      dutyCycle: Number.isFinite(pct) ? pct / 100 : Number.NaN,
      standbyWatts: parseNum(draft.standbyWatts),
      standbyHoursPerDay: parseNum(draft.standbyHoursPerDay),
      notes: draft.notes.trim() === '' ? null : draft.notes.trim(),
    };

    const parsed = applianceItemSchema.safeParse(candidate);
    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!nextErrors[key]) nextErrors[key] = issue.message;
      }
      setFieldErrors(nextErrors);
      if (nextErrors.dutyCycle || nextErrors.standbyWatts || nextErrors.standbyHoursPerDay || nextErrors.notes) {
        setShowAdvanced(true);
      }
      return;
    }

    setSaving(true);
    const res = await onSave({
      ...parsed.data,
      sourcePresetKey: initialAppliance?.sourcePresetKey ?? null,
    });
    setSaving(false);

    if (!res.ok) {
      setSubmitError(res.error ?? 'Could not save appliance.');
      return;
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#222925]/50 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="appliance-dialog-title"
    >
      <div className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] w-full max-w-xl my-auto">
        <div className="flex items-start justify-between gap-4 p-6 border-b border-[#D8DED3]">
          <div>
            <h2 id="appliance-dialog-title" className="text-lg font-semibold text-[#193C31]">
              {mode === 'edit' ? 'Edit appliance' : 'Add custom appliance'}
            </h2>
            <p className="text-xs text-[#586B60] mt-1">
              {isDemoPreview
                ? 'Saved temporarily in demo preview memory (not written to a database).'
                : 'Stored in your workspace appliance inventory for multi-appliance simulations.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close dialog"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[8px] border border-transparent text-[#586B60] hover:bg-[#F4F3EC] hover:text-[#222925]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="app-name" className="block text-xs font-medium text-[#222925]">
                Appliance name
              </label>
              <input
                id="app-name"
                type="text"
                maxLength={120}
                placeholder="e.g. Science lab ceiling fans"
                value={draft.name}
                onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] focus:outline-none focus:ring-2 focus:ring-[#193C31]"
              />
              {fieldErrors.name && (
                <p className="text-xs text-red-700" role="alert">
                  {fieldErrors.name}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="app-category" className="block text-xs font-medium text-[#222925]">
                Category
              </label>
              <select
                id="app-category"
                value={draft.category}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, category: e.target.value as ApplianceCategory }))
                }
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] focus:outline-none focus:ring-2 focus:ring-[#193C31]"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {APPLIANCE_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="app-qty" className="block text-xs font-medium text-[#222925]">
                Quantity (units)
              </label>
              <input
                id="app-qty"
                type="number"
                step={1}
                min={0}
                max={100000}
                value={draft.quantity}
                onChange={(e) => setDraft((p) => ({ ...p, quantity: e.target.value }))}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#193C31]"
              />
              {fieldErrors.quantity && (
                <p className="text-xs text-red-700" role="alert">
                  {fieldErrors.quantity}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="app-watts" className="block text-xs font-medium text-[#222925]">
                Active power per unit (W)
              </label>
              <input
                id="app-watts"
                type="number"
                step="any"
                min={0}
                max={1000000}
                value={draft.powerWatts}
                onChange={(e) => setDraft((p) => ({ ...p, powerWatts: e.target.value }))}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#193C31]"
              />
              {fieldErrors.powerWatts && (
                <p className="text-xs text-red-700" role="alert">
                  {fieldErrors.powerWatts}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="app-hours" className="block text-xs font-medium text-[#222925]">
                Active runtime / day (0–24 h)
              </label>
              <input
                id="app-hours"
                type="number"
                step="0.25"
                min={0}
                max={24}
                value={draft.hoursPerDay}
                onChange={(e) => setDraft((p) => ({ ...p, hoursPerDay: e.target.value }))}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#193C31]"
              />
              {fieldErrors.hoursPerDay && (
                <p className="text-xs text-red-700" role="alert">
                  {fieldErrors.hoursPerDay}
                </p>
              )}
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="app-days" className="block text-xs font-medium text-[#222925]">
                Operating days / month (0–31)
              </label>
              <input
                id="app-days"
                type="number"
                step={1}
                min={0}
                max={31}
                value={draft.daysPerMonth}
                onChange={(e) => setDraft((p) => ({ ...p, daysPerMonth: e.target.value }))}
                className="w-full sm:max-w-[200px] min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#193C31]"
              />
              {fieldErrors.daysPerMonth && (
                <p className="text-xs text-red-700" role="alert">
                  {fieldErrors.daysPerMonth}
                </p>
              )}
            </div>
          </div>

          {/* Progressive disclosure for duty cycle & standby draw */}
          <div className="border-t border-[#D8DED3] pt-4">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="min-h-[44px] w-full flex items-center justify-between gap-3 px-3 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3] text-sm font-medium text-[#193C31] hover:bg-[#E2EBD6] transition-colors"
            >
              <span>Advanced parameters (duty cycle, standby power & notes)</span>
              {showAdvanced ? (
                <ChevronUp className="w-4 h-4 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 shrink-0" />
              )}
            </button>

            {showAdvanced && (
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="app-duty" className="block text-xs font-medium text-[#222925]">
                    Duty cycle (% of active)
                  </label>
                  <input
                    id="app-duty"
                    type="number"
                    step="1"
                    min={1}
                    max={100}
                    value={draft.dutyCyclePercent}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, dutyCyclePercent: e.target.value }))
                    }
                    className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#193C31]"
                  />
                  <p className="text-[11px] text-[#586B60]">
                    100% continuous; ~35% fridge, ~65% AC. Applied to active draw only.
                  </p>
                  {fieldErrors.dutyCycle && (
                    <p className="text-xs text-red-700" role="alert">
                      {fieldErrors.dutyCycle}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="app-standby-w"
                    className="block text-xs font-medium text-[#222925]"
                  >
                    Standby power (W / unit)
                  </label>
                  <input
                    id="app-standby-w"
                    type="number"
                    step="any"
                    min={0}
                    max={10000}
                    value={draft.standbyWatts}
                    onChange={(e) => setDraft((p) => ({ ...p, standbyWatts: e.target.value }))}
                    className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#193C31]"
                  />
                  <p className="text-[11px] text-[#586B60]">
                    Idle/phantom draw when plugged in off-use.
                  </p>
                  {fieldErrors.standbyWatts && (
                    <p className="text-xs text-red-700" role="alert">
                      {fieldErrors.standbyWatts}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="app-standby-h"
                    className="block text-xs font-medium text-[#222925]"
                  >
                    Standby hours / day
                  </label>
                  <input
                    id="app-standby-h"
                    type="number"
                    step="0.25"
                    min={0}
                    max={remainingDailyHours}
                    value={draft.standbyHoursPerDay}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, standbyHoursPerDay: e.target.value }))
                    }
                    className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#193C31]"
                  />
                  <p className="text-[11px] text-[#586B60]">
                    Max {remainingDailyHours} h/day (active + standby ≤ 24 h).
                  </p>
                  {fieldErrors.standbyHoursPerDay && (
                    <p className="text-xs text-red-700" role="alert">
                      {fieldErrors.standbyHoursPerDay}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5 sm:col-span-3">
                  <label htmlFor="app-notes" className="block text-xs font-medium text-[#222925]">
                    Assumption notes (optional)
                  </label>
                  <textarea
                    id="app-notes"
                    rows={2}
                    maxLength={500}
                    placeholder="Where located, nameplate rating source, or usage pattern."
                    value={draft.notes}
                    onChange={(e) => setDraft((p) => ({ ...p, notes: e.target.value }))}
                    className="w-full p-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] focus:outline-none focus:ring-2 focus:ring-[#193C31]"
                  />
                  {fieldErrors.notes && (
                    <p className="text-xs text-red-700" role="alert">
                      {fieldErrors.notes}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Instant estimated consumption preview */}
          <div className="p-4 rounded-[8px] bg-[#E2EBD6] border border-[#D8DED3] flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-[#586B60]">
                Estimated monthly baseline (unmetered)
              </p>
              {previewBaseline && previewBaseline.standbyBaselineKwh > 0 && (
                <p className="text-[11px] text-[#586B60] tabular-nums mt-0.5">
                  Active: {formatKwh(previewBaseline.activeBaselineKwh)} · Standby:{' '}
                  {formatKwh(previewBaseline.standbyBaselineKwh)}
                </p>
              )}
            </div>
            <p className="text-lg font-semibold text-[#193C31] tabular-nums">
              {previewBaseline ? formatKwh(previewBaseline.totalBaselineKwh) : '—'}
            </p>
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
              <span>{mode === 'edit' ? 'Save changes' : 'Add appliance'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
