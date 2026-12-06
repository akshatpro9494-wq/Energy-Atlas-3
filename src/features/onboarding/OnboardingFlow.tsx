import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Building2, Home, Loader2 } from 'lucide-react';
import { TopographicBackdrop } from '../../components/MotionPrimitives';
import { InlineNotice } from '../../components/StateFeedback';
import { useWorkspace } from '../../context/WorkspaceContext';
import { ILLUSTRATIVE_RATE_INR } from '../../data/demo';
import { onboardingWorkspaceSchema, usageRecordFormSchema } from '../../lib/validation';
import type { UsageRecordInput, WorkspaceMode } from '../../types/energy';

interface OnboardingFlowProps {
  onComplete: () => void;
  onCancel?: () => void;
  canCancel?: boolean;
}

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : Number.NaN;
}

export const OnboardingFlow: React.FC<OnboardingFlowProps> = ({
  onComplete,
  onCancel,
  canCancel = false,
}) => {
  const { createWorkspace, signOut, user } = useWorkspace();

  const [stage, setStage] = useState<1 | 2>(1);
  const [siteType, setSiteType] = useState<WorkspaceMode>('household');

  // Stage 2 fields
  const [name, setName] = useState('');
  const [defaultRate, setDefaultRate] = useState(String(ILLUSTRATIVE_RATE_INR));
  const [operatingDays, setOperatingDays] = useState<string>('7');
  const [scheduleNotes, setScheduleNotes] = useState('');
  const [holidayNotes, setHolidayNotes] = useState('');

  // Optional initial electricity record
  const [includeFirstRecord, setIncludeFirstRecord] = useState(false);
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [consumptionKwh, setConsumptionKwh] = useState('');
  const [actualCostInr, setActualCostInr] = useState('');
  const [recordNotes, setRecordNotes] = useState('');

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSelectType = (nextType: WorkspaceMode) => {
    setSiteType(nextType);
    setOperatingDays(nextType === 'school' ? '5' : '7');
  };

  const submitWorkspace = async (skipInitialRecord: boolean) => {
    if (submitting) return;
    setErrors({});
    setSubmitError(null);

    const parsedRate = Number(defaultRate.trim());
    const parsedDays = operatingDays.trim() === '' ? null : Number(operatingDays.trim());

    const wsCheck = onboardingWorkspaceSchema.safeParse({
      siteType,
      name,
      defaultRatePerKwh: defaultRate.trim() === '' ? Number.NaN : parsedRate,
      operatingDaysPerWeek: parsedDays,
      scheduleNotes: scheduleNotes.trim() || null,
      holidayNotes: holidayNotes.trim() || null,
    });

    const nextErrors: Record<string, string> = {};
    if (!wsCheck.success) {
      for (const issue of wsCheck.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!nextErrors[key]) nextErrors[key] = issue.message;
      }
    }

    let initialRecord: UsageRecordInput | null = null;
    if (!skipInitialRecord && includeFirstRecord) {
      const recCheck = usageRecordFormSchema.safeParse({
        periodStart,
        periodEnd,
        consumptionKwh: consumptionKwh.trim() === '' ? Number.NaN : Number(consumptionKwh.trim()),
        actualCostInr: parseOptionalNumber(actualCostInr),
        notes: recordNotes.trim() || null,
      });

      if (!recCheck.success) {
        for (const issue of recCheck.error.issues) {
          const key = `rec_${String(issue.path[0] ?? 'form')}`;
          if (!nextErrors[key]) nextErrors[key] = issue.message;
        }
      } else {
        initialRecord = {
          periodStart: recCheck.data.periodStart,
          periodEnd: recCheck.data.periodEnd,
          consumptionKwh: recCheck.data.consumptionKwh,
          actualCostInr: recCheck.data.actualCostInr,
          notes: recCheck.data.notes,
          source: 'onboarding',
        };
      }
    }

    if (Object.keys(nextErrors).length > 0 || !wsCheck.success) {
      setErrors(nextErrors);
      return;
    }

    setSubmitting(true);
    const res = await createWorkspace({
      ...wsCheck.data,
      initialRecord,
    });
    setSubmitting(false);

    if (!res.ok) {
      setSubmitError(res.error ?? 'Could not create workspace. Your inputs have been preserved.');
      return;
    }

    onComplete();
  };

  return (
    <div className="min-h-screen bg-[#F4F3EC] text-[#222925] flex flex-col relative overflow-hidden">
      <TopographicBackdrop
        variant="light"
        className="absolute inset-x-0 top-0 h-[420px] w-full opacity-70"
      />
      <header className="relative z-10 max-w-3xl w-full mx-auto px-4 sm:px-8 py-6 flex items-center justify-between gap-4">
        <span className="font-display text-2xl font-semibold tracking-tight text-[#193C31]">
          WattWise
        </span>
        <div className="flex items-center gap-3 text-xs text-[#586B60]">
          {user?.email && <span className="hidden sm:inline truncate max-w-[200px]">{user.email}</span>}
          {canCancel && onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="min-h-[44px] px-3 rounded-xl font-medium text-[#193C31] hover:bg-[#E2EBD6] transition-colors"
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void signOut()}
              className="min-h-[44px] px-3 rounded-xl font-medium text-[#586B60] hover:text-[#193C31] hover:bg-[#E2EBD6] transition-colors"
            >
              Sign out
            </button>
          )}
        </div>
      </header>

      <main className="relative z-10 flex-1 max-w-2xl w-full mx-auto px-4 sm:px-8 pt-4 pb-16 space-y-6">
        <div className="space-y-2">
          <p className="text-xs font-medium text-[#648575]">Step {stage} of 2 · Workspace setup</p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#193C31] tracking-tight">
            {stage === 1
              ? 'Choose your workspace type'
              : `Configure your ${siteType} workspace`}
          </h1>
          <p className="text-sm text-[#586B60] leading-relaxed">
            {stage === 1
              ? 'New workspaces start empty with zero synthetic demo data. Select the setting that best matches your electricity bills.'
              : 'Add a name and optional baseline schedule. You can log your first electricity record now or skip and start with an empty workspace.'}
          </p>
        </div>

        {submitError && (
          <InlineNotice tone="error" title="Could not create workspace">
            {submitError}
          </InlineNotice>
        )}

        {stage === 1 ? (
          <div className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] p-6 sm:p-8 space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4" role="radiogroup" aria-label="Workspace type">
              <button
                type="button"
                role="radio"
                aria-checked={siteType === 'household'}
                onClick={() => handleSelectType('household')}
                className={`text-left p-5 rounded-[8px] border transition-colors space-y-3 min-h-[120px] ${
                  siteType === 'household'
                    ? 'border-[#193C31] bg-[#E2EBD6]/60'
                    : 'border-[#D8DED3] bg-[#FFFFFF] hover:border-[#648575]'
                }`}
              >
                <Home className="w-5 h-5 text-[#193C31]" aria-hidden="true" />
                <div>
                  <p className="text-base font-semibold text-[#193C31]">Household workspace</p>
                  <p className="text-xs text-[#586B60] mt-1 leading-relaxed">
                    Track residential electricity bills, tariffs, and ordinary occupancy schedules.
                  </p>
                </div>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={siteType === 'school'}
                onClick={() => handleSelectType('school')}
                className={`text-left p-5 rounded-[8px] border transition-colors space-y-3 min-h-[120px] ${
                  siteType === 'school'
                    ? 'border-[#193C31] bg-[#E2EBD6]/60'
                    : 'border-[#D8DED3] bg-[#FFFFFF] hover:border-[#648575]'
                }`}
              >
                <Building2 className="w-5 h-5 text-[#193C31]" aria-hidden="true" />
                <div>
                  <p className="text-base font-semibold text-[#193C31]">School workspace</p>
                  <p className="text-xs text-[#586B60] mt-1 leading-relaxed">
                    Track a school building or wing with operating days and term holiday notes.
                  </p>
                </div>
              </button>
            </div>

            {siteType === 'school' && (
              <InlineNotice tone="info">
                School workspaces should be managed through an authorized adult educator or
                administrator account. Do not enter student personal information in workspace notes.
              </InlineNotice>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setStage(2)}
                className="min-h-[44px] px-6 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#222925] transition-colors"
              >
                <span>Continue</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitWorkspace(false);
            }}
            noValidate
            className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] p-6 sm:p-8 space-y-6"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5 sm:col-span-2">
                <label htmlFor="ws-name" className="block text-xs font-medium text-[#222925]">
                  Workspace name <span className="text-[#991B1B]">*</span>
                </label>
                <input
                  id="ws-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={
                    siteType === 'school'
                      ? 'e.g. North Wing Classrooms'
                      : 'e.g. Main Residence'
                  }
                  className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925]"
                />
                {errors.name && (
                  <p className="text-xs text-[#991B1B]" role="alert">
                    {errors.name}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ws-rate" className="block text-xs font-medium text-[#222925]">
                  Default electricity rate (₹/kWh)
                </label>
                <input
                  id="ws-rate"
                  type="number"
                  step="any"
                  min={0}
                  value={defaultRate}
                  onChange={(e) => setDefaultRate(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                />
                <p className="text-xs text-[#586B60]">
                  Illustrative default ₹7/kWh; progressive slabs can be configured in Settings.
                </p>
                {errors.defaultRatePerKwh && (
                  <p className="text-xs text-[#991B1B]" role="alert">
                    {errors.defaultRatePerKwh}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ws-days" className="block text-xs font-medium text-[#222925]">
                  {siteType === 'school'
                    ? 'Typical operating days / week (optional)'
                    : 'Typical occupied days / week (optional)'}
                </label>
                <input
                  id="ws-days"
                  type="number"
                  min={1}
                  max={7}
                  step={1}
                  value={operatingDays}
                  onChange={(e) => setOperatingDays(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label htmlFor="ws-schedule" className="block text-xs font-medium text-[#222925]">
                  {siteType === 'school'
                    ? 'Operating hours & holiday notes (optional)'
                    : 'Ordinary occupancy schedule (optional)'}
                </label>
                <input
                  id="ws-schedule"
                  type="text"
                  value={scheduleNotes}
                  onChange={(e) => setScheduleNotes(e.target.value)}
                  placeholder={
                    siteType === 'school'
                      ? 'e.g. Mon–Fri 08:00–15:30, closed during summer vacation'
                      : 'e.g. Mostly occupied evenings and weekends'
                  }
                  className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925]"
                />
              </div>

              {siteType === 'school' && (
                <div className="space-y-1.5 sm:col-span-2">
                  <label htmlFor="ws-holidays" className="block text-xs font-medium text-[#222925]">
                    Planned holiday months or breaks (optional)
                  </label>
                  <input
                    id="ws-holidays"
                    type="text"
                    value={holidayNotes}
                    onChange={(e) => setHolidayNotes(e.target.value)}
                    placeholder="e.g. May–June summer break, late December winter break"
                    className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925]"
                  />
                </div>
              )}
            </div>

            {/* Optional initial electricity record (progressive disclosure) */}
            <div className="border-t border-[#D8DED3] pt-5 space-y-4">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeFirstRecord}
                  onChange={(e) => setIncludeFirstRecord(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-[#D8DED3] accent-[#193C31]"
                />
                <span>
                  <span className="block text-sm font-medium text-[#193C31]">
                    Add an initial electricity record now (optional)
                  </span>
                  <span className="block text-xs text-[#586B60] mt-0.5">
                    Leave unchecked or click Skip to start with a completely empty workspace.
                  </span>
                </span>
              </label>

              {includeFirstRecord && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                  <div className="space-y-1.5">
                    <label htmlFor="init-start" className="block text-xs font-medium text-[#222925]">
                      Billing period start (inclusive)
                    </label>
                    <input
                      id="init-start"
                      type="date"
                      value={periodStart}
                      onChange={(e) => setPeriodStart(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                    />
                    {errors.rec_periodStart && (
                      <p className="text-xs text-[#991B1B]" role="alert">
                        {errors.rec_periodStart}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="init-end" className="block text-xs font-medium text-[#222925]">
                      Billing period end (inclusive)
                    </label>
                    <input
                      id="init-end"
                      type="date"
                      value={periodEnd}
                      onChange={(e) => setPeriodEnd(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                    />
                    {errors.rec_periodEnd && (
                      <p className="text-xs text-[#991B1B]" role="alert">
                        {errors.rec_periodEnd}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="init-kwh" className="block text-xs font-medium text-[#222925]">
                      Electricity consumed (kWh)
                    </label>
                    <input
                      id="init-kwh"
                      type="number"
                      step="any"
                      min={0}
                      value={consumptionKwh}
                      onChange={(e) => setConsumptionKwh(e.target.value)}
                      placeholder="e.g. 320"
                      className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                    />
                    {errors.rec_consumptionKwh && (
                      <p className="text-xs text-[#991B1B]" role="alert">
                        {errors.rec_consumptionKwh}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="init-cost" className="block text-xs font-medium text-[#222925]">
                      Actual bill amount (₹, optional)
                    </label>
                    <input
                      id="init-cost"
                      type="number"
                      step="any"
                      min={0}
                      value={actualCostInr}
                      onChange={(e) => setActualCostInr(e.target.value)}
                      placeholder="Leave blank to estimate"
                      className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                    />
                    {errors.rec_actualCostInr && (
                      <p className="text-xs text-[#991B1B]" role="alert">
                        {errors.rec_actualCostInr}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5 sm:col-span-2">
                    <label htmlFor="init-notes" className="block text-xs font-medium text-[#222925]">
                      Notes (optional)
                    </label>
                    <input
                      id="init-notes"
                      type="text"
                      value={recordNotes}
                      onChange={(e) => setRecordNotes(e.target.value)}
                      placeholder="e.g. First bill entered during setup"
                      className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925]"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[#D8DED3]">
              <button
                type="button"
                onClick={() => setStage(1)}
                disabled={submitting}
                className="min-h-[44px] px-4 rounded-[8px] border border-[#D8DED3] text-[#193C31] text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#F4F3EC] transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back</span>
              </button>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                {includeFirstRecord && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void submitWorkspace(true)}
                    className="min-h-[44px] px-4 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-[#586B60] hover:text-[#193C31] hover:bg-[#F4F3EC] text-sm font-medium transition-colors"
                  >
                    Skip record & create
                  </button>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] px-6 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#222925] disabled:opacity-50 transition-colors"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Create workspace</span>
                </button>
              </div>
            </div>
          </form>
        )}
      </main>
    </div>
  );
};
