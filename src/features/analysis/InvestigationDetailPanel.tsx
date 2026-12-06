import React, { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { InlineNotice } from '../../components/StateFeedback';
import {
  ANOMALY_POSSIBLE_EXPLANATIONS,
  getAnomalyClassificationLabel,
} from '../../engine/anomaly';
import { formatKwh } from '../../engine/consumption';
import { formatPeriodLabel } from '../../engine/normalization';
import type { ActionResult, AnomalyEvaluation, AnomalyReviewStatus } from '../../types/energy';

interface InvestigationDetailPanelProps {
  evaluation: AnomalyEvaluation | null;
  canWrite: boolean;
  isDemoPreview: boolean;
  onClose: () => void;
  onSaveReview: (
    evaluation: AnomalyEvaluation,
    status: AnomalyReviewStatus,
    userNote: string | null
  ) => Promise<ActionResult>;
}

export const InvestigationDetailPanel: React.FC<InvestigationDetailPanelProps> = ({
  evaluation,
  canWrite,
  isDemoPreview,
  onClose,
  onSaveReview,
}) => {
  const [status, setStatus] = useState<AnomalyReviewStatus>('open');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    if (!evaluation) return;
    setStatus(evaluation.reviewStatus);
    setNote(evaluation.userNote ?? '');
    setFeedback(null);
    setSaving(false);
  }, [evaluation]);

  useEffect(() => {
    if (!evaluation) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [evaluation, saving, onClose]);

  if (!evaluation) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !canWrite) return;
    setSaving(true);
    setFeedback(null);
    const res = await onSaveReview(evaluation, status, note.trim() === '' ? null : note.trim());
    setSaving(false);
    if (!res.ok) {
      setFeedback({
        tone: 'error',
        text: res.error ?? 'Could not save review note. Your text has been preserved.',
      });
      return;
    }
    setFeedback({
      tone: 'success',
      text: res.isUnsavedPreview
        ? 'Updated in temporary demo preview (unsaved).'
        : 'Investigation note saved.',
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#222925]/45 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="investigation-detail-title"
    >
      <div className="bg-[#FFFFFF] border-l border-[#D8DED3] w-full max-w-xl h-full overflow-y-auto p-6 sm:p-8 space-y-6">
        <div className="flex items-start justify-between gap-4 border-b border-[#D8DED3] pb-4">
          <div className="space-y-1">
            <p className="text-xs font-medium text-[#648575]">
              Investigation details · {getAnomalyClassificationLabel(evaluation.classification)}
            </p>
            <h2 id="investigation-detail-title" className="text-xl font-semibold text-[#193C31]">
              {formatPeriodLabel(evaluation.periodStart, evaluation.periodEnd, 'long')}
            </h2>
            <p className="text-xs text-[#586B60] tabular-nums">
              {evaluation.periodStart} to {evaluation.periodEnd} ({evaluation.days} inclusive days)
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close investigation panel"
            className="min-h-[44px] min-w-[44px] rounded-[8px] flex items-center justify-center text-[#586B60] hover:bg-[#F4F3EC]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-sm text-[#222925] leading-relaxed">{evaluation.summary}</p>

        {/* Transparent statistical evidence */}
        <section className="space-y-3" aria-label="Statistical metrics">
          <h3 className="text-sm font-semibold text-[#193C31]">Statistical breakdown</h3>
          <div className="grid grid-cols-2 gap-3 text-sm tabular-nums">
            <div className="p-3.5 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3]">
              <p className="text-xs text-[#586B60]">Period daily average</p>
              <p className="text-lg font-semibold text-[#193C31] mt-0.5">
                {evaluation.averageDailyKwh.toFixed(2)} kWh/day
              </p>
              <p className="text-xs text-[#586B60]">
                Total: {formatKwh(evaluation.consumptionKwh, 1)}
              </p>
            </div>

            <div className="p-3.5 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3]">
              <p className="text-xs text-[#586B60]">Prior historical median</p>
              <p className="text-lg font-semibold text-[#222925] mt-0.5">
                {evaluation.baselineMedianDailyKwh !== null
                  ? `${evaluation.baselineMedianDailyKwh.toFixed(2)} kWh/day`
                  : 'Unavailable'}
              </p>
              <p className="text-xs text-[#586B60]">
                {evaluation.comparableCount} comparable prior period
                {evaluation.comparableCount === 1 ? '' : 's'}
              </p>
            </div>

            <div className="p-3.5 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3]">
              <p className="text-xs text-[#586B60]">Median absolute deviation (MAD)</p>
              <p className="text-lg font-semibold text-[#222925] mt-0.5">
                {evaluation.baselineMadDailyKwh !== null
                  ? `${evaluation.baselineMadDailyKwh.toFixed(2)} kWh/day`
                  : 'Unavailable'}
              </p>
              <p className="text-xs text-[#586B60]">
                {evaluation.modifiedZScore !== null
                  ? `Modified z-score: ${evaluation.modifiedZScore.toFixed(2)}`
                  : evaluation.method === 'zero_variance_fallback'
                    ? 'Zero-variance tolerance used'
                    : evaluation.method === 'zero_baseline_fallback'
                      ? 'Zero-baseline floor used'
                      : `Requires ≥ ${evaluation.minHistoryRequired} prior periods`}
              </p>
            </div>

            <div className="p-3.5 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3]">
              <p className="text-xs text-[#586B60]">Deviation vs prior median</p>
              <p className="text-lg font-semibold text-[#222925] mt-0.5">
                {evaluation.deviationPercent !== null
                  ? `${evaluation.deviationPercent >= 0 ? '+' : ''}${evaluation.deviationPercent.toFixed(1)}%`
                  : 'Not defined'}
              </p>
              <p className="text-xs text-[#586B60]">Daily-normalized comparison</p>
            </div>
          </div>

          <p className="text-xs text-[#586B60] leading-relaxed">{evaluation.methodNote}</p>
        </section>

        {/* Preceding comparable baseline periods */}
        <section className="space-y-3" aria-label="Preceding comparable periods used">
          <h3 className="text-sm font-semibold text-[#193C31]">
            Preceding comparable periods used ({evaluation.precedingBaseline.length})
          </h3>
          {evaluation.precedingBaseline.length === 0 ? (
            <p className="text-xs text-[#586B60]">
              No earlier comparable billing periods precede this record. Future records are never
              used to evaluate an earlier period.
            </p>
          ) : (
            <div className="border border-[#D8DED3] rounded-[8px] overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse tabular-nums">
                <thead className="bg-[#F4F3EC] text-[#586B60] border-b border-[#D8DED3]">
                  <tr>
                    <th className="py-2 px-3 font-medium">Period</th>
                    <th className="py-2 px-3 font-medium text-right">Days</th>
                    <th className="py-2 px-3 font-medium text-right">Total kWh</th>
                    <th className="py-2 px-3 font-medium text-right">Daily kWh/day</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D8DED3]">
                  {evaluation.precedingBaseline.map((pt) => (
                    <tr key={pt.recordId}>
                      <td className="py-2 px-3 text-[#222925]">
                        {formatPeriodLabel(pt.periodStart, pt.periodEnd, 'medium')}
                      </td>
                      <td className="py-2 px-3 text-right text-[#586B60]">{pt.days}</td>
                      <td className="py-2 px-3 text-right text-[#222925]">
                        {formatKwh(pt.consumptionKwh, 1)}
                      </td>
                      <td className="py-2 px-3 text-right font-medium text-[#193C31]">
                        {pt.averageDailyKwh.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Neutral possible explanations (never claim waste or fabricate cause) */}
        <section className="space-y-2 border-t border-[#D8DED3] pt-5">
          <h3 className="text-sm font-semibold text-[#193C31]">
            Possible explanations to check
          </h3>
          <p className="text-xs text-[#586B60]">
            A statistical deviation indicates unusual usage compared with earlier bills—it is{' '}
            <strong className="text-[#222925]">not</strong> evidence of electricity waste. Common
            neutral factors include:
          </p>
          <ul className="space-y-1.5 text-xs text-[#222925] list-disc pl-5 leading-relaxed">
            {ANOMALY_POSSIBLE_EXPLANATIONS.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>

        {/* Review status & notes */}
        <form onSubmit={handleSubmit} className="space-y-4 border-t border-[#D8DED3] pt-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#193C31]">Context note & status</h3>
            {isDemoPreview && (
              <span className="text-xs text-[#586B60]">Unsaved preview</span>
            )}
          </div>

          {feedback && <InlineNotice tone={feedback.tone}>{feedback.text}</InlineNotice>}

          <div className="space-y-1.5">
            <label htmlFor="anomaly-status" className="block text-xs font-medium text-[#222925]">
              Review status
            </label>
            <select
              id="anomaly-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as AnomalyReviewStatus)}
              disabled={!canWrite || saving}
              className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925]"
            >
              <option value="open">Open — not yet reviewed</option>
              <option value="reviewed">Reviewed — context checked</option>
              <option value="dismissed">Dismissed — expected variation</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="anomaly-note" className="block text-xs font-medium text-[#222925]">
              Observed context note (optional)
            </label>
            <textarea
              id="anomaly-note"
              rows={3}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              disabled={!canWrite || saving}
              placeholder="e.g. Verified against bill receipt; extended afternoon exams or hot week."
              className="w-full px-3 py-2.5 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] resize-none"
            />
          </div>

          {canWrite && (
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#222925] disabled:opacity-50 transition-colors"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{isDemoPreview ? 'Update preview note' : 'Save review note'}</span>
            </button>
          )}
        </form>
      </div>
    </div>
  );
};
