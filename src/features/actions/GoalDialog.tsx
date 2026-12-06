import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { formatPeriodLabel, sortRecordsChronologically } from '../../engine/normalization';
import { reductionGoalSchema } from '../../lib/validation';
import type {
  AuditorScenario,
  GoalMetricType,
  ReductionGoal,
  ReductionGoalInput,
  UsageRecord,
} from '../../types/energy';

interface GoalDialogProps {
  open: boolean;
  editingGoal: ReductionGoal | null;
  records: UsageRecord[];
  scenarios: AuditorScenario[];
  onClose: () => void;
  onSubmit: (input: ReductionGoalInput) => Promise<{ ok: boolean; error?: string }>;
}

export const GoalDialog: React.FC<GoalDialogProps> = ({
  open,
  editingGoal,
  records,
  scenarios,
  onClose,
  onSubmit,
}) => {
  const orderedDesc = sortRecordsChronologically(records, 'desc');

  const [title, setTitle] = useState('');
  const [metricType, setMetricType] = useState<GoalMetricType>('percent');
  const [targetValue, setTargetValue] = useState('10');
  const [baselineSource, setBaselineSource] = useState<string>('custom');
  const [baselineKwh, setBaselineKwh] = useState('');
  const [baselineCostInr, setBaselineCostInr] = useState('');
  const [baselineLabel, setBaselineLabel] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [linkedScenarioId, setLinkedScenarioId] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingGoal) {
      setTitle(editingGoal.title);
      setMetricType(editingGoal.metricType);
      setTargetValue(String(editingGoal.targetValue));
      setBaselineSource(editingGoal.baselineRecordId ?? 'custom');
      setBaselineKwh(String(editingGoal.baselineKwh));
      setBaselineCostInr(
        editingGoal.baselineCostInr !== null ? String(editingGoal.baselineCostInr) : ''
      );
      setBaselineLabel(editingGoal.baselineLabel);
      setTargetDate(editingGoal.targetDate);
      setLinkedScenarioId(editingGoal.linkedScenarioId ?? '');
      setNotes(editingGoal.notes ?? '');
    } else {
      const defaultRec = orderedDesc[0] ?? null;
      const defaultDate = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
      setTitle('');
      setMetricType('percent');
      setTargetValue('10');
      setBaselineSource(defaultRec ? defaultRec.id : 'custom');
      setBaselineKwh(defaultRec ? String(defaultRec.consumptionKwh) : '');
      setBaselineCostInr(
        defaultRec && defaultRec.actualCostInr !== null ? String(defaultRec.actualCostInr) : ''
      );
      setBaselineLabel(
        defaultRec ? formatPeriodLabel(defaultRec.periodStart, defaultRec.periodEnd) : 'Custom monthly baseline'
      );
      setTargetDate(defaultDate);
      setLinkedScenarioId('');
      setNotes('');
    }
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingGoal]);

  if (!open) return null;

  const handleBaselineSelect = (val: string) => {
    setBaselineSource(val);
    if (val === 'custom') return;
    const rec = records.find((r) => r.id === val);
    if (rec) {
      setBaselineKwh(String(rec.consumptionKwh));
      setBaselineCostInr(rec.actualCostInr !== null ? String(rec.actualCostInr) : '');
      setBaselineLabel(formatPeriodLabel(rec.periodStart, rec.periodEnd));
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const matchedRecord =
      baselineSource !== 'custom' ? records.find((r) => r.id === baselineSource) ?? null : null;

    const check = reductionGoalSchema.safeParse({
      title,
      metricType,
      targetValue: Number(targetValue),
      baselineKwh: Number(baselineKwh),
      baselineCostInr: baselineCostInr.trim() === '' ? null : Number(baselineCostInr),
      baselinePeriodStart: matchedRecord?.periodStart ?? editingGoal?.baselinePeriodStart ?? null,
      baselinePeriodEnd: matchedRecord?.periodEnd ?? editingGoal?.baselinePeriodEnd ?? null,
      baselineRecordId: matchedRecord?.id ?? null,
      baselineLabel: baselineLabel.trim() || 'Baseline period',
      targetDate,
      linkedScenarioId,
      notes,
    });

    if (!check.success) {
      setError(check.error.issues[0]?.message ?? 'Please check the goal values.');
      return;
    }

    setSaving(true);
    const res = await onSubmit(check.data);
    setSaving(false);
    if (!res.ok) {
      setError(res.error ?? 'Could not save reduction goal.');
      return;
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#222925]/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="goal-dialog-title"
    >
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl border border-[#D8DED3] bg-white p-6 atlas-reveal">
        <div className="flex items-start justify-between gap-4 border-b border-[#D8DED3] pb-4">
          <div>
            <h2 id="goal-dialog-title" className="text-lg font-semibold text-[#193C31]">
              {editingGoal ? 'Edit reduction goal' : 'Create reduction goal'}
            </h2>
            <p className="mt-0.5 text-xs text-[#586B60]">
              Progress is evaluated strictly against newer recorded electricity bills.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-lg text-[#586B60] hover:bg-[#F4F3EC] hover:text-[#193C31]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-5 space-y-4">
          {error && (
            <p role="alert" className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
              {error}
            </p>
          )}

          <div>
            <label htmlFor="goal-title" className="block text-xs font-medium text-[#222925] mb-1">
              Goal title
            </label>
            <input
              id="goal-title"
              type="text"
              required
              maxLength={140}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Cut monthly bill by 12% vs. August peak"
              className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm text-[#222925] focus:border-[#193C31] focus:outline-none focus:ring-2 focus:ring-[#193C31]/20"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="goal-metric" className="block text-xs font-medium text-[#222925] mb-1">
                Metric
              </label>
              <select
                id="goal-metric"
                value={metricType}
                onChange={(e) => setMetricType(e.target.value as GoalMetricType)}
                className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm text-[#222925] focus:border-[#193C31] focus:outline-none"
              >
                <option value="percent">Percentage (%)</option>
                <option value="kwh">Energy (kWh)</option>
                <option value="cost_inr">Cost (₹)</option>
              </select>
            </div>
            <div>
              <label htmlFor="goal-target" className="block text-xs font-medium text-[#222925] mb-1">
                Target reduction{' '}
                {metricType === 'percent' ? '(%)' : metricType === 'kwh' ? '(kWh)' : '(₹)'}
              </label>
              <input
                id="goal-target"
                type="number"
                required
                step="any"
                min="0.1"
                value={targetValue}
                onChange={(e) => setTargetValue(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm tabular-nums text-[#222925] focus:border-[#193C31] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="goal-date" className="block text-xs font-medium text-[#222925] mb-1">
                Target date
              </label>
              <input
                id="goal-date"
                type="date"
                required
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm text-[#222925] focus:border-[#193C31] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="goal-baseline-select" className="block text-xs font-medium text-[#222925] mb-1">
              Baseline reference period
            </label>
            <select
              id="goal-baseline-select"
              value={baselineSource}
              onChange={(e) => handleBaselineSelect(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm text-[#222925] focus:border-[#193C31] focus:outline-none"
            >
              {orderedDesc.map((r) => (
                <option key={r.id} value={r.id}>
                  {formatPeriodLabel(r.periodStart, r.periodEnd)} — {r.consumptionKwh} kWh
                </option>
              ))}
              <option value="custom">Custom baseline value</option>
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="goal-baseline-kwh" className="block text-xs font-medium text-[#222925] mb-1">
                Baseline consumption (kWh)
              </label>
              <input
                id="goal-baseline-kwh"
                type="number"
                required
                step="any"
                min="0.1"
                value={baselineKwh}
                onChange={(e) => setBaselineKwh(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm tabular-nums text-[#222925] focus:border-[#193C31] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="goal-baseline-label" className="block text-xs font-medium text-[#222925] mb-1">
                Baseline label
              </label>
              <input
                id="goal-baseline-label"
                type="text"
                required
                maxLength={120}
                value={baselineLabel}
                onChange={(e) => setBaselineLabel(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm text-[#222925] focus:border-[#193C31] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="goal-scenario" className="block text-xs font-medium text-[#222925] mb-1">
              Supporting simulated scenario (optional — shown separately from observed bills)
            </label>
            <select
              id="goal-scenario"
              value={linkedScenarioId}
              onChange={(e) => setLinkedScenarioId(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm text-[#222925] focus:border-[#193C31] focus:outline-none"
            >
              <option value="">None</option>
              {scenarios.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.summarySnapshot.savedKwh.toFixed(1)} kWh/mo est.)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="goal-notes" className="block text-xs font-medium text-[#222925] mb-1">
              Notes (optional)
            </label>
            <textarea
              id="goal-notes"
              rows={2}
              maxLength={500}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-lg border border-[#D8DED3] bg-white px-3 py-2 text-sm text-[#222925] focus:border-[#193C31] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#D8DED3]">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-[#D8DED3] text-sm font-medium text-[#586B60] hover:bg-[#F4F3EC]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 py-2 rounded-lg bg-[#193C31] text-sm font-medium text-white hover:bg-[#132f26] disabled:opacity-60 transition duration-100 active:scale-[0.985]"
            >
              {saving ? 'Saving…' : editingGoal ? 'Save changes' : 'Create goal'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
