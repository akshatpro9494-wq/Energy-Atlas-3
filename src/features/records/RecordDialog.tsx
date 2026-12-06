import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { InlineNotice } from '../../components/StateFeedback';
import { formatInr, formatKwh } from '../../engine/consumption';
import {
  findDuplicateAndOverlappingRecords,
  formatPeriodLabel,
  validateBillingPeriod,
} from '../../engine/normalization';
import { calculateTariffCost } from '../../engine/tariff';
import { usageRecordFormSchema } from '../../lib/validation';
import type { ActionResult, TariffConfig, UsageRecord, UsageRecordInput } from '../../types/energy';

interface RecordDialogProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialRecord?: UsageRecord | null;
  existingRecords: UsageRecord[];
  tariff: TariffConfig;
  isDemoPreview: boolean;
  onClose: () => void;
  onSave: (input: UsageRecordInput) => Promise<ActionResult<UsageRecord>>;
}

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export const RecordDialog: React.FC<RecordDialogProps> = ({
  open,
  mode,
  initialRecord,
  existingRecords,
  tariff,
  isDemoPreview,
  onClose,
  onSave,
}) => {
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [consumptionKwh, setConsumptionKwh] = useState('');
  const [actualCostInr, setActualCostInr] = useState('');
  const [notes, setNotes] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmOverlap, setConfirmOverlap] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Initialize form whenever dialog opens
  useEffect(() => {
    if (!open) return;
    if (mode === 'edit' && initialRecord) {
      setPeriodStart(initialRecord.periodStart);
      setPeriodEnd(initialRecord.periodEnd);
      setConsumptionKwh(String(initialRecord.consumptionKwh));
      setActualCostInr(
        initialRecord.actualCostInr === null ? '' : String(initialRecord.actualCostInr)
      );
      setNotes(initialRecord.notes ?? '');
    } else {
      setPeriodStart('');
      setPeriodEnd('');
      setConsumptionKwh('');
      setActualCostInr('');
      setNotes('');
    }
    setFieldErrors({});
    setSaveError(null);
    setConfirmOverlap(false);
    setSubmitting(false);
  }, [open, mode, initialRecord]);

  // Escape key closes modal when not submitting
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  const periodCheck = useMemo(() => {
    if (!periodStart || !periodEnd) return null;
    return validateBillingPeriod(periodStart, periodEnd);
  }, [periodStart, periodEnd]);

  const conflictCheck = useMemo(() => {
    if (!periodCheck?.valid) return { exactDuplicates: [], overlapping: [] };
    return findDuplicateAndOverlappingRecords(
      { periodStart, periodEnd },
      existingRecords,
      mode === 'edit' ? initialRecord?.id : undefined
    );
  }, [periodCheck, periodStart, periodEnd, existingRecords, mode, initialRecord?.id]);

  const liveEstimate = useMemo(() => {
    const kwhNum = Number(consumptionKwh.trim());
    if (consumptionKwh.trim() === '' || !Number.isFinite(kwhNum) || kwhNum < 0) return null;
    try {
      const breakdown = calculateTariffCost(kwhNum, tariff);
      const daily = periodCheck?.valid ? kwhNum / periodCheck.days : null;
      return { breakdown, daily };
    } catch {
      return null;
    }
  }, [consumptionKwh, tariff, periodCheck]);

  if (!open) return null;

  const hasExactDuplicate = conflictCheck.exactDuplicates.length > 0;
  const hasOverlap = conflictCheck.overlapping.length > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return; // Prevent repeated submissions while processing
    setFieldErrors({});
    setSaveError(null);

    const parsed = usageRecordFormSchema.safeParse({
      periodStart,
      periodEnd,
      consumptionKwh: consumptionKwh.trim() === '' ? Number.NaN : Number(consumptionKwh.trim()),
      actualCostInr: parseOptionalNumber(actualCostInr),
      notes: notes.trim() === '' ? null : notes.trim(),
    });

    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!next[key]) next[key] = issue.message;
      }
      setFieldErrors(next);
      return;
    }

    if (hasExactDuplicate) {
      setSaveError(
        'A record with these exact start and end dates already exists. Edit the existing record instead.'
      );
      return;
    }

    if (hasOverlap && !confirmOverlap) {
      setSaveError(
        'This billing period overlaps an existing record. Confirm the overlap acknowledgement below or adjust the dates.'
      );
      return;
    }

    setSubmitting(true);
    const result = await onSave({
      periodStart: parsed.data.periodStart,
      periodEnd: parsed.data.periodEnd,
      consumptionKwh: parsed.data.consumptionKwh,
      actualCostInr: parsed.data.actualCostInr,
      notes: parsed.data.notes,
      source: 'manual',
    });
    setSubmitting(false);

    if (!result.ok) {
      // Preserve all entered values on save failure
      setSaveError(result.error ?? 'Save failed. Your entered values have been preserved.');
      return;
    }

    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#222925]/45 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-dialog-title"
    >
      <div className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] w-full max-w-lg p-6 space-y-5 my-auto">
        <div className="flex items-start justify-between gap-4 border-b border-[#D8DED3] pb-4">
          <div>
            <h2 id="record-dialog-title" className="text-lg font-semibold text-[#193C31]">
              {mode === 'edit' ? 'Edit electricity record' : 'Add electricity record'}
            </h2>
            <p className="text-xs text-[#586B60] mt-1">
              Dates are inclusive (for example, 1 Jun to 30 Jun = 30 days).
              {isDemoPreview ? ' Saved only to temporary in-memory preview.' : ''}
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close dialog"
            className="min-h-[44px] min-w-[44px] rounded-[8px] flex items-center justify-center text-[#586B60] hover:bg-[#F4F3EC] disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {saveError && (
          <InlineNotice tone="error">{saveError}</InlineNotice>
        )}

        {hasExactDuplicate && (
          <InlineNotice tone="error" title="Duplicate billing period">
            A record covering {formatPeriodLabel(periodStart, periodEnd, 'long')} already exists in
            this workspace.
          </InlineNotice>
        )}

        {!hasExactDuplicate && hasOverlap && (
          <InlineNotice tone="warning" title="Overlapping billing period detected">
            <p>
              Overlaps with{' '}
              {conflictCheck.overlapping
                .slice(0, 2)
                .map((r) => `${r.periodStart} to ${r.periodEnd}`)
                .join(', ')}
              . Overlapping records pause summed totals to prevent double-counting.
            </p>
            <label className="flex items-center gap-2 mt-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={confirmOverlap}
                onChange={(e) => setConfirmOverlap(e.target.checked)}
                className="h-4 w-4 accent-[#193C31]"
              />
              <span>Save overlapping record anyway</span>
            </label>
          </InlineNotice>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="rec-start" className="block text-xs font-medium text-[#222925]">
                Period start <span className="text-[#991B1B]">*</span>
              </label>
              <input
                id="rec-start"
                type="date"
                value={periodStart}
                onChange={(e) => {
                  setPeriodStart(e.target.value);
                  setConfirmOverlap(false);
                }}
                disabled={submitting}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
              />
              {fieldErrors.periodStart && (
                <p className="text-xs text-[#991B1B]" role="alert">
                  {fieldErrors.periodStart}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="rec-end" className="block text-xs font-medium text-[#222925]">
                Period end <span className="text-[#991B1B]">*</span>
              </label>
              <input
                id="rec-end"
                type="date"
                value={periodEnd}
                onChange={(e) => {
                  setPeriodEnd(e.target.value);
                  setConfirmOverlap(false);
                }}
                disabled={submitting}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
              />
              {fieldErrors.periodEnd && (
                <p className="text-xs text-[#991B1B]" role="alert">
                  {fieldErrors.periodEnd}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="rec-kwh" className="block text-xs font-medium text-[#222925]">
                Electricity consumed (kWh) <span className="text-[#991B1B]">*</span>
              </label>
              <input
                id="rec-kwh"
                type="number"
                step="any"
                min={0}
                value={consumptionKwh}
                onChange={(e) => setConsumptionKwh(e.target.value)}
                disabled={submitting}
                placeholder="e.g. 340"
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
              />
              {fieldErrors.consumptionKwh && (
                <p className="text-xs text-[#991B1B]" role="alert">
                  {fieldErrors.consumptionKwh}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="rec-cost" className="block text-xs font-medium text-[#222925]">
                Actual bill amount (₹, optional)
              </label>
              <input
                id="rec-cost"
                type="number"
                step="any"
                min={0}
                value={actualCostInr}
                onChange={(e) => setActualCostInr(e.target.value)}
                disabled={submitting}
                placeholder="From utility bill"
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
              />
              {fieldErrors.actualCostInr && (
                <p className="text-xs text-[#991B1B]" role="alert">
                  {fieldErrors.actualCostInr}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="rec-notes" className="block text-xs font-medium text-[#222925]">
              Notes (optional)
            </label>
            <textarea
              id="rec-notes"
              rows={2}
              maxLength={500}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={submitting}
              placeholder="e.g. School exams, holiday closure, or hot weather note"
              className="w-full px-3 py-2.5 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] resize-none"
            />
            {fieldErrors.notes && (
              <p className="text-xs text-[#991B1B]" role="alert">
                {fieldErrors.notes}
              </p>
            )}
          </div>

          {/* Live deterministic preview */}
          {(periodCheck?.valid || liveEstimate) && (
            <div className="bg-[#F4F3EC] border border-[#D8DED3] rounded-[8px] px-4 py-3 text-xs text-[#586B60] flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
              {periodCheck?.valid && (
                <span>
                  Length: <strong className="text-[#222925]">{periodCheck.days} days</strong>
                </span>
              )}
              {liveEstimate?.daily !== null && liveEstimate?.daily !== undefined && (
                <span>
                  Daily average:{' '}
                  <strong className="text-[#222925]">
                    {formatKwh(liveEstimate.daily, 2)}/day
                  </strong>
                </span>
              )}
              {liveEstimate && (
                <span>
                  Estimated tariff bill:{' '}
                  <strong className="text-[#193C31]">
                    {formatInr(liveEstimate.breakdown.totalCostInr)}
                  </strong>
                  {tariff.isIllustrative ? ' (illustrative)' : ''}
                </span>
              )}
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3 pt-3 border-t border-[#D8DED3]">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-[#193C31] text-sm font-medium hover:bg-[#F4F3EC] transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || hasExactDuplicate}
              className="min-h-[44px] px-5 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#222925] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {isDemoPreview
                  ? mode === 'edit'
                    ? 'Update preview'
                    : 'Add to preview'
                  : mode === 'edit'
                    ? 'Save changes'
                    : 'Save record'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
