import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Loader2, Upload, X } from 'lucide-react';
import { InlineNotice } from '../../components/StateFeedback';
import { formatInr, formatKwh } from '../../engine/consumption';
import {
  CSV_MAX_BYTES,
  CSV_MAX_ROWS,
  parseUsageCsv,
  SAMPLE_CSV_TEMPLATE,
} from '../../engine/csv';
import type {
  ActionResult,
  CsvImportSummary,
  CsvParseResult,
  CsvRowStatus,
  UsageRecord,
  UsageRecordInput,
} from '../../types/energy';

interface CsvImportDialogProps {
  open: boolean;
  existingRecords: UsageRecord[];
  isDemoPreview: boolean;
  onClose: () => void;
  onImport: (inputs: UsageRecordInput[]) => Promise<ActionResult<UsageRecord[]>>;
}

const STATUS_LABELS: Record<CsvRowStatus, { label: string; className: string }> = {
  valid: { label: 'Valid', className: 'text-[#193C31] font-medium' },
  overlap_warning: { label: 'Overlap', className: 'text-[#8A6116] font-medium' },
  duplicate_existing: { label: 'Duplicate (saved)', className: 'text-[#586B60] font-medium' },
  duplicate_in_file: { label: 'Duplicate (file)', className: 'text-[#586B60] font-medium' },
  invalid: { label: 'Invalid', className: 'text-[#991B1B] font-medium' },
};

function triggerCsvDownload(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const CsvImportDialog: React.FC<CsvImportDialogProps> = ({
  open,
  existingRecords,
  isDemoPreview,
  onClose,
  onImport,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parseResult, setParseResult] = useState<CsvParseResult | null>(null);
  const [includeOverlaps, setIncludeOverlaps] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [summary, setSummary] = useState<CsvImportSummary | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'issues' | 'ready'>('all');

  useEffect(() => {
    if (!open) return;
    setFileName(null);
    setParseResult(null);
    setIncludeOverlaps(false);
    setSubmitting(false);
    setSummary(null);
    setStatusFilter('all');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  const rowsToInsert = useMemo(() => {
    if (!parseResult || !parseResult.valid) return [];
    return parseResult.rows.filter(
      (row) =>
        row.parsed !== null &&
        (row.status === 'valid' || (includeOverlaps && row.status === 'overlap_warning'))
    );
  }, [parseResult, includeOverlaps]);

  const visibleRows = useMemo(() => {
    if (!parseResult) return [];
    if (statusFilter === 'issues') {
      return parseResult.rows.filter((r) => r.status !== 'valid');
    }
    if (statusFilter === 'ready') {
      return parseResult.rows.filter(
        (r) => r.status === 'valid' || (includeOverlaps && r.status === 'overlap_warning')
      );
    }
    return parseResult.rows;
  }, [parseResult, statusFilter, includeOverlaps]);

  if (!open) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setSummary(null);
    if (!file) return;

    setFileName(file.name);
    if (file.size > CSV_MAX_BYTES) {
      setParseResult({
        valid: false,
        fatalError: `Selected file (${(file.size / 1_048_576).toFixed(2)} MB) exceeds the 1.0 MB import limit.`,
        headers: [],
        totalDataRows: 0,
        rows: [],
        counts: {
          valid: 0,
          overlapWarning: 0,
          duplicateExisting: 0,
          duplicateInFile: 0,
          invalid: 0,
        },
      });
      return;
    }

    try {
      const text = await file.text();
      const result = parseUsageCsv(text, existingRecords);
      setParseResult(result);
    } catch {
      setParseResult({
        valid: false,
        fatalError: 'Could not read the selected file. Check that it is a valid UTF-8 CSV file.',
        headers: [],
        totalDataRows: 0,
        rows: [],
        counts: {
          valid: 0,
          overlapWarning: 0,
          duplicateExisting: 0,
          duplicateInFile: 0,
          invalid: 0,
        },
      });
    }
  };

  const handleConfirmImport = async () => {
    if (submitting || !parseResult || rowsToInsert.length === 0) return;
    setSubmitting(true);
    const payload = rowsToInsert.map((r) => r.parsed as UsageRecordInput);
    const res = await onImport(payload);
    setSubmitting(false);

    const skippedDuplicateCount =
      parseResult.counts.duplicateExisting + parseResult.counts.duplicateInFile;
    const skippedOverlapCount = includeOverlaps ? 0 : parseResult.counts.overlapWarning;

    if (!res.ok) {
      setSummary({
        insertedCount: 0,
        skippedDuplicateCount,
        skippedOverlapCount,
        invalidCount: parseResult.counts.invalid,
        failedCount: payload.length,
        errorMessage: res.error ?? 'Import failed before records could be saved.',
      });
      return;
    }

    setSummary({
      insertedCount: res.data?.length ?? payload.length,
      skippedDuplicateCount,
      skippedOverlapCount,
      invalidCount: parseResult.counts.invalid,
      failedCount: 0,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#222925]/45 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="csv-import-title"
    >
      <div className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] w-full max-w-4xl p-6 space-y-5 my-auto max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#D8DED3] pb-4 shrink-0">
          <div>
            <h2 id="csv-import-title" className="text-lg font-semibold text-[#193C31]">
              Import electricity records from CSV
            </h2>
            <p className="text-xs text-[#586B60] mt-1">
              Use unambiguous <span className="font-mono">YYYY-MM-DD</span> dates. Limit:{' '}
              {CSV_MAX_ROWS} rows / 1 MB. Invalid rows are shown explicitly and never silently
              discarded.
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close CSV import dialog"
            className="min-h-[44px] min-w-[44px] rounded-[8px] flex items-center justify-center text-[#586B60] hover:bg-[#F4F3EC]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto space-y-5 pr-1">
          {/* Summary state after confirmation */}
          {summary ? (
            <div className="space-y-4">
              {summary.failedCount > 0 ? (
                <InlineNotice tone="error" title="Import could not be saved">
                  {summary.errorMessage}
                </InlineNotice>
              ) : (
                <InlineNotice
                  tone="success"
                  title={
                    isDemoPreview
                      ? 'Added to temporary preview (unsaved)'
                      : 'CSV import confirmed and saved'
                  }
                >
                  {summary.insertedCount} record{summary.insertedCount === 1 ? '' : 's'}{' '}
                  {isDemoPreview
                    ? 'added to your in-memory demo preview. Reloading resets preview changes.'
                    : 'persisted to your workspace database.'}
                </InlineNotice>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm tabular-nums">
                <div className="p-4 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3]">
                  <p className="text-xs text-[#586B60]">Imported</p>
                  <p className="text-2xl font-semibold text-[#193C31] mt-1">
                    {summary.insertedCount}
                  </p>
                </div>
                <div className="p-4 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3]">
                  <p className="text-xs text-[#586B60]">Skipped duplicates</p>
                  <p className="text-2xl font-semibold text-[#222925] mt-1">
                    {summary.skippedDuplicateCount}
                  </p>
                </div>
                <div className="p-4 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3]">
                  <p className="text-xs text-[#586B60]">Skipped overlaps</p>
                  <p className="text-2xl font-semibold text-[#222925] mt-1">
                    {summary.skippedOverlapCount}
                  </p>
                </div>
                <div className="p-4 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3]">
                  <p className="text-xs text-[#586B60]">Invalid rows</p>
                  <p className="text-2xl font-semibold text-[#991B1B] mt-1">
                    {summary.invalidCount}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Step 1: Template + File Picker */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3] space-y-3">
                  <p className="text-xs font-semibold text-[#193C31]">
                    1. Download sample CSV template
                  </p>
                  <p className="text-xs text-[#586B60] leading-relaxed">
                    Columns:{' '}
                    <span className="font-mono text-[#222925]">
                      period_start, period_end, consumption_kwh, actual_cost_inr, notes
                    </span>
                    . Only the first three are required.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      triggerCsvDownload('wattwise-sample-records.csv', SAMPLE_CSV_TEMPLATE)
                    }
                    className="min-h-[44px] px-4 rounded-[8px] bg-[#FFFFFF] border border-[#D8DED3] text-[#193C31] text-xs font-medium inline-flex items-center gap-2 hover:bg-[#E2EBD6] transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download sample CSV</span>
                  </button>
                </div>

                <div className="p-4 rounded-[8px] bg-[#FFFFFF] border border-[#D8DED3] space-y-3">
                  <p className="text-xs font-semibold text-[#193C31]">2. Select CSV file</p>
                  <p className="text-xs text-[#586B60]">
                    {fileName ? (
                      <>
                        Selected: <strong className="text-[#222925]">{fileName}</strong>
                      </>
                    ) : (
                      'Choose a UTF-8 .csv file to validate and preview before importing.'
                    )}
                  </p>
                  <input
                    ref={fileInputRef}
                    id="csv-file-input"
                    type="file"
                    accept=".csv,text/csv"
                    onChange={(e) => void handleFileChange(e)}
                    className="sr-only"
                  />
                  <label
                    htmlFor="csv-file-input"
                    className="min-h-[44px] px-4 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-xs font-medium inline-flex items-center gap-2 hover:bg-[#222925] cursor-pointer transition-colors"
                  >
                    <Upload className="w-4 h-4" />
                    <span>{fileName ? 'Choose another file' : 'Select CSV file'}</span>
                  </label>
                </div>
              </div>

              {/* Fatal parse error */}
              {parseResult && !parseResult.valid && parseResult.fatalError && (
                <InlineNotice tone="error" title="Could not parse CSV">
                  {parseResult.fatalError}
                </InlineNotice>
              )}

              {/* Step 2: Validation preview */}
              {parseResult && parseResult.valid && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#D8DED3] pt-4">
                    <div className="text-xs text-[#586B60] tabular-nums flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span>
                        <strong className="text-[#222925]">{parseResult.totalDataRows}</strong> rows
                        scanned
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        <strong className="text-[#193C31]">{parseResult.counts.valid}</strong> valid
                      </span>
                      {parseResult.counts.overlapWarning > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            <strong className="text-[#8A6116]">
                              {parseResult.counts.overlapWarning}
                            </strong>{' '}
                            overlapping
                          </span>
                        </>
                      )}
                      {parseResult.counts.duplicateExisting + parseResult.counts.duplicateInFile >
                        0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            <strong className="text-[#586B60]">
                              {parseResult.counts.duplicateExisting +
                                parseResult.counts.duplicateInFile}
                            </strong>{' '}
                            duplicate
                          </span>
                        </>
                      )}
                      {parseResult.counts.invalid > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            <strong className="text-[#991B1B]">{parseResult.counts.invalid}</strong>{' '}
                            invalid
                          </span>
                        </>
                      )}
                    </div>

                    <div
                      className="inline-flex p-1 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3] text-xs"
                      role="group"
                      aria-label="Filter CSV preview rows"
                    >
                      {(
                        [
                          { id: 'all', label: 'All rows' },
                          { id: 'ready', label: 'Will import' },
                          { id: 'issues', label: 'Issues' },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setStatusFilter(tab.id)}
                          className={`px-3 py-1.5 rounded-[6px] font-medium whitespace-nowrap transition-colors ${
                            statusFilter === tab.id
                              ? 'bg-[#FFFFFF] text-[#193C31] border border-[#D8DED3]'
                              : 'text-[#586B60] hover:text-[#222925]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {parseResult.counts.overlapWarning > 0 && (
                    <InlineNotice tone="warning" title="Overlapping billing periods found">
                      <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeOverlaps}
                          onChange={(e) => setIncludeOverlaps(e.target.checked)}
                          className="h-4 w-4 accent-[#193C31]"
                        />
                        <span>
                          Include {parseResult.counts.overlapWarning} overlapping row
                          {parseResult.counts.overlapWarning === 1 ? '' : 's'} (unchecked skips them
                          to protect aggregate totals)
                        </span>
                      </label>
                    </InlineNotice>
                  )}

                  <div className="border border-[#D8DED3] rounded-[8px] overflow-x-auto max-h-72">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-[#F4F3EC] text-[#586B60] sticky top-0 border-b border-[#D8DED3]">
                        <tr>
                          <th className="py-2.5 px-3 font-medium">Row</th>
                          <th className="py-2.5 px-3 font-medium">Status</th>
                          <th className="py-2.5 px-3 font-medium">Start</th>
                          <th className="py-2.5 px-3 font-medium">End</th>
                          <th className="py-2.5 px-3 font-medium text-right">kWh</th>
                          <th className="py-2.5 px-3 font-medium text-right">Actual ₹</th>
                          <th className="py-2.5 px-3 font-medium">Feedback</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#D8DED3] tabular-nums">
                        {visibleRows.map((row) => {
                          const meta = STATUS_LABELS[row.status];
                          const feedback = [...row.errors, ...row.warnings];
                          return (
                            <tr
                              key={row.rowNumber}
                              className={row.status === 'invalid' ? 'bg-[#FDF2F2]/60' : undefined}
                            >
                              <td className="py-2 px-3 text-[#586B60]">{row.rowNumber}</td>
                              <td className={`py-2 px-3 whitespace-nowrap ${meta.className}`}>
                                {meta.label}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                {row.raw.period_start || '—'}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                {row.raw.period_end || '—'}
                              </td>
                              <td className="py-2 px-3 text-right whitespace-nowrap">
                                {row.parsed
                                  ? formatKwh(row.parsed.consumptionKwh, 1)
                                  : row.raw.consumption_kwh || '—'}
                              </td>
                              <td className="py-2 px-3 text-right whitespace-nowrap">
                                {row.parsed && row.parsed.actualCostInr !== null
                                  ? formatInr(row.parsed.actualCostInr)
                                  : row.raw.actual_cost_inr || '—'}
                              </td>
                              <td className="py-2 px-3 text-[#586B60] max-w-[260px]">
                                {feedback.length > 0 ? feedback.join(' ') : row.raw.notes || 'Ready'}
                              </td>
                            </tr>
                          );
                        })}
                        {visibleRows.length === 0 && (
                          <tr>
                            <td colSpan={7} className="py-6 text-center text-[#586B60]">
                              No rows match this filter.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-[#D8DED3] shrink-0">
          <p className="text-xs text-[#586B60]">
            Exported CSV cells automatically escape leading spreadsheet formula characters.
          </p>
          <div className="flex flex-col-reverse sm:flex-row gap-3">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-[#193C31] text-sm font-medium hover:bg-[#F4F3EC] transition-colors"
            >
              {summary ? 'Done' : 'Cancel'}
            </button>
            {!summary && parseResult?.valid && (
              <button
                type="button"
                disabled={submitting || rowsToInsert.length === 0}
                onClick={() => void handleConfirmImport()}
                className="min-h-[44px] px-5 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#222925] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  Confirm import ({rowsToInsert.length} row{rowsToInsert.length === 1 ? '' : 's'})
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
