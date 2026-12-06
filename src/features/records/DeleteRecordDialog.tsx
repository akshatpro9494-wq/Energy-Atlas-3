import React, { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { InlineNotice } from '../../components/StateFeedback';
import { formatKwh } from '../../engine/consumption';
import { formatPeriodLabel } from '../../engine/normalization';
import type { ActionResult, UsageRecord } from '../../types/energy';

interface DeleteRecordDialogProps {
  record: UsageRecord | null;
  isDemoPreview: boolean;
  onClose: () => void;
  onConfirm: (recordId: string) => Promise<ActionResult>;
}

export const DeleteRecordDialog: React.FC<DeleteRecordDialogProps> = ({
  record,
  isDemoPreview,
  onClose,
  onConfirm,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setSubmitting(false);
  }, [record?.id]);

  useEffect(() => {
    if (!record) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [record, submitting, onClose]);

  if (!record) return null;

  const handleDelete = async () => {
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    const res = await onConfirm(record.id);
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error ?? 'Could not delete electricity record.');
      return;
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#222925]/45 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-record-title"
    >
      <div className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] w-full max-w-md p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <h2 id="delete-record-title" className="text-lg font-semibold text-[#193C31]">
            Delete electricity record?
          </h2>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close confirmation dialog"
            className="min-h-[44px] min-w-[44px] rounded-[8px] flex items-center justify-center text-[#586B60] hover:bg-[#F4F3EC]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-sm text-[#586B60] leading-relaxed">
          You are about to remove the record for{' '}
          <strong className="text-[#222925]">
            {formatPeriodLabel(record.periodStart, record.periodEnd, 'long')}
          </strong>{' '}
          ({record.periodStart} to {record.periodEnd} ·{' '}
          <span className="tabular-nums">{formatKwh(record.consumptionKwh, 1)}</span>).
          {isDemoPreview
            ? ' In demo preview, you can restore synthetic data at any time with Reset demo.'
            : ' Any linked investigation note will also be removed. This action cannot be undone.'}
        </p>

        {error && <InlineNotice tone="error">{error}</InlineNotice>}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3 pt-2 border-t border-[#D8DED3]">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-[#193C31] text-sm font-medium hover:bg-[#F4F3EC] transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleDelete()}
            className="min-h-[44px] px-5 rounded-[8px] bg-[#991B1B] text-[#FFFFFF] text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#7F1D1D] disabled:opacity-50 transition-colors"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>Delete record</span>
          </button>
        </div>
      </div>
    </div>
  );
};
