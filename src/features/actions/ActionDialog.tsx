import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { conservationActionSchema } from '../../lib/validation';
import type {
  AuditorScenario,
  ConservationAction,
  ConservationActionInput,
  ConservationActionStatus,
  RecommendationCategory,
  RecommendationDifficulty,
} from '../../types/energy';

interface ActionDialogProps {
  open: boolean;
  editingAction: ConservationAction | null;
  scenarios: AuditorScenario[];
  onClose: () => void;
  onSubmit: (input: ConservationActionInput) => Promise<{ ok: boolean; error?: string }>;
}

const CATEGORIES: Array<{ value: RecommendationCategory; label: string }> = [
  { value: 'runtime_optimization', label: 'Runtime optimization' },
  { value: 'standby_reduction', label: 'Standby reduction' },
  { value: 'efficient_replacement', label: 'Efficient replacement' },
  { value: 'saved_scenario', label: 'Saved scenario' },
  { value: 'anomaly_review', label: 'Anomaly review' },
  { value: 'trend_watch', label: 'Trend review' },
  { value: 'data_quality', label: 'Data quality' },
];

export const ActionDialog: React.FC<ActionDialogProps> = ({
  open,
  editingAction,
  scenarios,
  onClose,
  onSubmit,
}) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<RecommendationCategory>('runtime_optimization');
  const [status, setStatus] = useState<ConservationActionStatus>('planned');
  const [difficulty, setDifficulty] = useState<RecommendationDifficulty>('low');
  const [estKwh, setEstKwh] = useState('');
  const [estInr, setEstInr] = useState('');
  const [linkedScenarioId, setLinkedScenarioId] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingAction) {
      setTitle(editingAction.title);
      setDescription(editingAction.description ?? '');
      setCategory(editingAction.category);
      setStatus(editingAction.status);
      setDifficulty(editingAction.difficulty);
      setEstKwh(
        editingAction.estimatedMonthlySavingKwh !== null
          ? String(editingAction.estimatedMonthlySavingKwh)
          : ''
      );
      setEstInr(
        editingAction.estimatedMonthlySavingInr !== null
          ? String(editingAction.estimatedMonthlySavingInr)
          : ''
      );
      setLinkedScenarioId(editingAction.linkedScenarioId ?? '');
      setTargetDate(editingAction.targetDate ?? '');
      setNotes(editingAction.notes ?? '');
    } else {
      setTitle('');
      setDescription('');
      setCategory('runtime_optimization');
      setStatus('planned');
      setDifficulty('low');
      setEstKwh('');
      setEstInr('');
      setLinkedScenarioId('');
      setTargetDate('');
      setNotes('');
    }
    setError(null);
  }, [open, editingAction]);

  if (!open) return null;

  const handleScenarioChange = (id: string) => {
    setLinkedScenarioId(id);
    const found = scenarios.find((s) => s.id === id);
    if (found && !estKwh && !estInr) {
      setEstKwh(String(Math.round(found.summarySnapshot.savedKwh * 10) / 10));
      setEstInr(String(Math.round(found.summarySnapshot.savedCostInr * 100) / 100));
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedKwh = estKwh.trim() === '' ? null : Number(estKwh);
    const parsedInr = estInr.trim() === '' ? null : Number(estInr);

    const check = conservationActionSchema.safeParse({
      title,
      description,
      category,
      status,
      difficulty,
      estimatedMonthlySavingKwh: parsedKwh,
      estimatedMonthlySavingInr: parsedInr,
      linkedScenarioId,
      linkedRecommendationKey: editingAction?.linkedRecommendationKey ?? null,
      targetDate,
      notes,
    });

    if (!check.success) {
      setError(check.error.issues[0]?.message ?? 'Please check the entered values.');
      return;
    }

    setSaving(true);
    const res = await onSubmit(check.data);
    setSaving(false);
    if (!res.ok) {
      setError(res.error ?? 'Could not save action.');
      return;
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#222925]/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="action-dialog-title"
    >
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl border border-[#D8DED3] bg-white p-6 atlas-reveal">
        <div className="flex items-start justify-between gap-4 border-b border-[#D8DED3] pb-4">
          <div>
            <h2 id="action-dialog-title" className="text-lg font-semibold text-[#193C31]">
              {editingAction ? 'Edit conservation action' : 'Add conservation action'}
            </h2>
            <p className="mt-0.5 text-xs text-[#586B60]">
              Track practical steps alongside status and optional simulated scenario estimates.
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
            <label htmlFor="action-title" className="block text-xs font-medium text-[#222925] mb-1">
              Action title
            </label>
            <input
              id="action-title"
              type="text"
              required
              maxLength={140}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Turn off classroom fans during lunch recess"
              className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm text-[#222925] focus:border-[#193C31] focus:outline-none focus:ring-2 focus:ring-[#193C31]/20"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="action-status" className="block text-xs font-medium text-[#222925] mb-1">
                Status
              </label>
              <select
                id="action-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as ConservationActionStatus)}
                className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm text-[#222925] focus:border-[#193C31] focus:outline-none"
              >
                <option value="planned">Planned</option>
                <option value="in_progress">In progress</option>
                <option value="completed">Completed</option>
              </select>
            </div>

            <div>
              <label htmlFor="action-difficulty" className="block text-xs font-medium text-[#222925] mb-1">
                Effort
              </label>
              <select
                id="action-difficulty"
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as RecommendationDifficulty)}
                className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm text-[#222925] focus:border-[#193C31] focus:outline-none"
              >
                <option value="low">Low effort</option>
                <option value="medium">Moderate</option>
                <option value="high">Higher effort</option>
              </select>
            </div>

            <div>
              <label htmlFor="action-date" className="block text-xs font-medium text-[#222925] mb-1">
                Target date
              </label>
              <input
                id="action-date"
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm text-[#222925] focus:border-[#193C31] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="action-category" className="block text-xs font-medium text-[#222925] mb-1">
                Category
              </label>
              <select
                id="action-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as RecommendationCategory)}
                className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm text-[#222925] focus:border-[#193C31] focus:outline-none"
              >
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="action-scenario" className="block text-xs font-medium text-[#222925] mb-1">
                Link saved scenario (optional)
              </label>
              <select
                id="action-scenario"
                value={linkedScenarioId}
                onChange={(e) => handleScenarioChange(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm text-[#222925] focus:border-[#193C31] focus:outline-none"
              >
                <option value="">None</option>
                {scenarios.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.summarySnapshot.savedKwh.toFixed(1)} kWh/mo)
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="action-kwh" className="block text-xs font-medium text-[#222925] mb-1">
                Est. simulated saving (kWh/mo)
              </label>
              <input
                id="action-kwh"
                type="number"
                step="0.1"
                min="0"
                value={estKwh}
                onChange={(e) => setEstKwh(e.target.value)}
                placeholder="Optional"
                className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm tabular-nums text-[#222925] focus:border-[#193C31] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="action-inr" className="block text-xs font-medium text-[#222925] mb-1">
                Est. financial saving (₹/mo)
              </label>
              <input
                id="action-inr"
                type="number"
                step="0.01"
                min="0"
                value={estInr}
                onChange={(e) => setEstInr(e.target.value)}
                placeholder="Optional"
                className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] bg-white px-3 text-sm tabular-nums text-[#222925] focus:border-[#193C31] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="action-desc" className="block text-xs font-medium text-[#222925] mb-1">
              Description (optional)
            </label>
            <textarea
              id="action-desc"
              rows={2}
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-lg border border-[#D8DED3] bg-white px-3 py-2 text-sm text-[#222925] focus:border-[#193C31] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="action-notes" className="block text-xs font-medium text-[#222925] mb-1">
              Implementation notes (optional)
            </label>
            <textarea
              id="action-notes"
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
              {saving ? 'Saving…' : editingAction ? 'Save changes' : 'Add action'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
