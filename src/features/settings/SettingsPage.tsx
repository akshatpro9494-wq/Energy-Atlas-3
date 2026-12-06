import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, LogOut, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { InlineNotice } from '../../components/StateFeedback';
import { useWorkspace } from '../../context/WorkspaceContext';
import {
  createIllustrativeEmissionFactor,
  ILLUSTRATIVE_EMISSION_FACTOR_VALUE,
} from '../../engine/carbon';
import { formatInr, formatKwh } from '../../engine/consumption';
import { calculateTariffCost, ILLUSTRATIVE_PROGRESSIVE_SLABS } from '../../engine/tariff';
import {
  emissionFactorSettingsSchema,
  tariffSettingsSchema,
  workspaceSettingsSchema,
} from '../../lib/validation';
import type { ProvenanceStatus, TariffSlab, TariffType, WorkspaceMode } from '../../types/energy';
import { PrivacyAndDataSection } from './PrivacyAndDataSection';

interface SettingsPageProps {
  onOpenAuth: () => void;
  onOpenNewWorkspace: () => void;
}

interface SlabDraft {
  minKwh: string;
  maxKwh: string; // empty string = open-ended
  ratePerKwh: string;
}

function toSlabDrafts(slabs: TariffSlab[]): SlabDraft[] {
  const ordered =
    slabs.length > 0
      ? [...slabs].sort((a, b) => a.slabOrder - b.slabOrder)
      : ILLUSTRATIVE_PROGRESSIVE_SLABS;
  return ordered.map((s) => ({
    minKwh: String(s.minKwh),
    maxKwh: s.maxKwh === null ? '' : String(s.maxKwh),
    ratePerKwh: String(s.ratePerKwh),
  }));
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  onOpenAuth,
  onOpenNewWorkspace,
}) => {
  const {
    bundle,
    user,
    sites,
    firebaseConfigured,
    missingConfigFields,
    configInvalidReason,
    needsEmailVerification,
    isDemoPreview,
    hasUnsavedPreviewChanges,
    canManageSettings,
    resetDemoPreview,
    selectSite,
    signOut,
    saveWorkspaceProfile,
    saveTariff,
    saveEmissionFactor,
  } = useWorkspace();

  // Workspace profile form state
  const [wsName, setWsName] = useState(bundle.site.name);
  const [wsType, setWsType] = useState<WorkspaceMode>(bundle.site.siteType);
  const [wsRate, setWsRate] = useState(String(bundle.site.defaultRatePerKwh));
  const [wsDays, setWsDays] = useState(
    bundle.profile.operatingDaysPerWeek === null ? '' : String(bundle.profile.operatingDaysPerWeek)
  );
  const [wsSchedule, setWsSchedule] = useState(bundle.profile.scheduleNotes ?? '');
  const [wsHolidays, setWsHolidays] = useState(bundle.profile.holidayNotes ?? '');
  const [wsSaving, setWsSaving] = useState(false);
  const [wsFeedback, setWsFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null
  );

  // Tariff form state
  const [tariffName, setTariffName] = useState(bundle.tariff.name);
  const [tariffType, setTariffType] = useState<TariffType>(bundle.tariff.tariffType);
  const [flatRate, setFlatRate] = useState(String(bundle.tariff.flatRatePerKwh));
  const [fixedCharge, setFixedCharge] = useState(String(bundle.tariff.fixedChargeInr));
  const [tariffIllustrative, setTariffIllustrative] = useState(bundle.tariff.isIllustrative);
  const [tariffNotes, setTariffNotes] = useState(bundle.tariff.notes ?? '');
  const [slabDrafts, setSlabDrafts] = useState<SlabDraft[]>(() => toSlabDrafts(bundle.tariff.slabs));
  const [sampleKwh, setSampleKwh] = useState('350');
  const [tariffSaving, setTariffSaving] = useState(false);
  const [tariffFeedback, setTariffFeedback] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  // Emission factor form state
  const [efValue, setEfValue] = useState(String(bundle.emissionFactor.valueKgCo2ePerKwh));
  const [efUnit, setEfUnit] = useState(bundle.emissionFactor.unit);
  const [efRegion, setEfRegion] = useState(bundle.emissionFactor.region);
  const [efYear, setEfYear] = useState(String(bundle.emissionFactor.referenceYear));
  const [efSourceName, setEfSourceName] = useState(bundle.emissionFactor.sourceName);
  const [efSourceUrl, setEfSourceUrl] = useState(bundle.emissionFactor.sourceUrl ?? '');
  const [efStatus, setEfStatus] = useState<ProvenanceStatus>(
    bundle.emissionFactor.provenanceStatus
  );
  const [efSaving, setEfSaving] = useState(false);
  const [efFeedback, setEfFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null
  );

  const [signingOut, setSigningOut] = useState(false);

  // Re-sync local form state when active workspace changes
  useEffect(() => {
    setWsName(bundle.site.name);
    setWsType(bundle.site.siteType);
    setWsRate(String(bundle.site.defaultRatePerKwh));
    setWsDays(
      bundle.profile.operatingDaysPerWeek === null
        ? ''
        : String(bundle.profile.operatingDaysPerWeek)
    );
    setWsSchedule(bundle.profile.scheduleNotes ?? '');
    setWsHolidays(bundle.profile.holidayNotes ?? '');
    setWsFeedback(null);

    setTariffName(bundle.tariff.name);
    setTariffType(bundle.tariff.tariffType);
    setFlatRate(String(bundle.tariff.flatRatePerKwh));
    setFixedCharge(String(bundle.tariff.fixedChargeInr));
    setTariffIllustrative(bundle.tariff.isIllustrative);
    setTariffNotes(bundle.tariff.notes ?? '');
    setSlabDrafts(toSlabDrafts(bundle.tariff.slabs));
    setTariffFeedback(null);

    setEfValue(String(bundle.emissionFactor.valueKgCo2ePerKwh));
    setEfUnit(bundle.emissionFactor.unit);
    setEfRegion(bundle.emissionFactor.region);
    setEfYear(String(bundle.emissionFactor.referenceYear));
    setEfSourceName(bundle.emissionFactor.sourceName);
    setEfSourceUrl(bundle.emissionFactor.sourceUrl ?? '');
    setEfStatus(bundle.emissionFactor.provenanceStatus);
    setEfFeedback(null);
  }, [bundle.site.id, bundle.site.updatedAt, bundle.tariff.updatedAt, bundle.emissionFactor.updatedAt]);

  const parsedSlabs: TariffSlab[] = useMemo(
    () =>
      slabDrafts.map((d, idx) => ({
        slabOrder: idx,
        minKwh: d.minKwh.trim() === '' ? Number.NaN : Number(d.minKwh.trim()),
        maxKwh: d.maxKwh.trim() === '' ? null : Number(d.maxKwh.trim()),
        ratePerKwh: d.ratePerKwh.trim() === '' ? Number.NaN : Number(d.ratePerKwh.trim()),
      })),
    [slabDrafts]
  );

  const sampleBillPreview = useMemo(() => {
    const kwh = Number(sampleKwh.trim());
    if (sampleKwh.trim() === '' || !Number.isFinite(kwh) || kwh < 0) return null;
    try {
      return calculateTariffCost(kwh, {
        tariffType,
        flatRatePerKwh: Number(flatRate.trim()),
        fixedChargeInr: Number(fixedCharge.trim() || '0'),
        isIllustrative: tariffIllustrative,
        slabs: parsedSlabs,
      });
    } catch {
      return null;
    }
  }, [sampleKwh, tariffType, flatRate, fixedCharge, tariffIllustrative, parsedSlabs]);

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (wsSaving || !canManageSettings) return;
    setWsFeedback(null);

    const parsed = workspaceSettingsSchema.safeParse({
      name: wsName,
      siteType: wsType,
      defaultRatePerKwh: wsRate.trim() === '' ? Number.NaN : Number(wsRate.trim()),
      operatingDaysPerWeek: wsDays.trim() === '' ? null : Number(wsDays.trim()),
      scheduleNotes: wsSchedule.trim() || null,
      holidayNotes: wsHolidays.trim() || null,
    });

    if (!parsed.success) {
      setWsFeedback({
        tone: 'error',
        text: parsed.error.issues[0]?.message ?? 'Please review the workspace fields.',
      });
      return;
    }

    setWsSaving(true);
    const res = await saveWorkspaceProfile(parsed.data);
    setWsSaving(false);

    if (!res.ok) {
      setWsFeedback({
        tone: 'error',
        text: res.error ?? 'Could not save workspace settings.',
      });
      return;
    }

    setWsFeedback({
      tone: 'success',
      text: res.isUnsavedPreview
        ? 'Updated in temporary demo preview (unsaved).'
        : 'Workspace settings saved.',
    });
  };

  const handleAddSlab = () => {
    setSlabDrafts((prev) => {
      if (prev.length === 0) {
        return [{ minKwh: '0', maxKwh: '', ratePerKwh: '7' }];
      }
      const next = prev.map((s) => ({ ...s }));
      const last = next[next.length - 1];
      const lastMin = Number(last.minKwh) || 0;
      const splitPoint = lastMin + 100;
      last.maxKwh = String(splitPoint);
      next.push({
        minKwh: String(splitPoint),
        maxKwh: '',
        ratePerKwh: last.ratePerKwh || '7',
      });
      return next;
    });
  };

  const handleRemoveSlab = (index: number) => {
    setSlabDrafts((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((_, i) => i !== index).map((s) => ({ ...s }));
      next[0].minKwh = '0';
      for (let i = 1; i < next.length; i += 1) {
        next[i].minKwh = next[i - 1].maxKwh || String(i * 100);
      }
      next[next.length - 1].maxKwh = '';
      return next;
    });
  };

  const handleSlabChange = (index: number, field: keyof SlabDraft, value: string) => {
    setSlabDrafts((prev) => {
      const next = prev.map((s) => ({ ...s }));
      next[index][field] = value;
      // Keep adjacent slab start contiguous automatically when editing an upper bound
      if (field === 'maxKwh' && index < next.length - 1) {
        next[index + 1].minKwh = value;
      }
      return next;
    });
  };

  const handleSaveTariff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (tariffSaving || !canManageSettings) return;
    setTariffFeedback(null);

    const parsed = tariffSettingsSchema.safeParse({
      name: tariffName,
      tariffType,
      flatRatePerKwh: flatRate.trim() === '' ? Number.NaN : Number(flatRate.trim()),
      fixedChargeInr: fixedCharge.trim() === '' ? 0 : Number(fixedCharge.trim()),
      isIllustrative: tariffIllustrative,
      notes: tariffNotes.trim() || null,
      slabs: parsedSlabs,
    });

    if (!parsed.success) {
      setTariffFeedback({
        tone: 'error',
        text: parsed.error.issues[0]?.message ?? 'Please review tariff configuration.',
      });
      return;
    }

    setTariffSaving(true);
    const res = await saveTariff(parsed.data);
    setTariffSaving(false);

    if (!res.ok) {
      setTariffFeedback({
        tone: 'error',
        text: res.error ?? 'Could not save tariff configuration.',
      });
      return;
    }

    setTariffFeedback({
      tone: 'success',
      text: res.isUnsavedPreview
        ? 'Tariff updated in temporary demo preview (unsaved).'
        : 'Tariff configuration saved for this workspace.',
    });
  };

  const handleSaveEmissionFactor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (efSaving || !canManageSettings) return;
    setEfFeedback(null);

    const parsed = emissionFactorSettingsSchema.safeParse({
      valueKgCo2ePerKwh: efValue.trim() === '' ? Number.NaN : Number(efValue.trim()),
      unit: efUnit,
      region: efRegion,
      referenceYear: efYear.trim() === '' ? Number.NaN : Number(efYear.trim()),
      sourceName: efSourceName,
      sourceUrl: efSourceUrl.trim() || null,
      provenanceStatus: efStatus,
    });

    if (!parsed.success) {
      setEfFeedback({
        tone: 'error',
        text: parsed.error.issues[0]?.message ?? 'Please review emission factor fields.',
      });
      return;
    }

    setEfSaving(true);
    const res = await saveEmissionFactor(parsed.data);
    setEfSaving(false);

    if (!res.ok) {
      setEfFeedback({
        tone: 'error',
        text: res.error ?? 'Could not save emission factor.',
      });
      return;
    }

    setEfFeedback({
      tone: 'success',
      text: res.isUnsavedPreview
        ? 'Emission factor updated in temporary demo preview (unsaved).'
        : 'Emission factor saved for this workspace.',
    });
  };

  const handleResetIllustrativeFactor = () => {
    const def = createIllustrativeEmissionFactor(bundle.site.id);
    setEfValue(String(def.valueKgCo2ePerKwh));
    setEfUnit(def.unit);
    setEfRegion(def.region);
    setEfYear(String(def.referenceYear));
    setEfSourceName(def.sourceName);
    setEfSourceUrl('');
    setEfStatus('illustrative');
    setEfFeedback(null);
  };

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-medium text-[#586B60]">
          Scoped to workspace: <span className="text-[#222925]">{bundle.site.name}</span>
          <span aria-hidden="true"> · </span>
          <span>{isDemoPreview ? 'Unsaved demo preview' : `Role: ${bundle.site.role}`}</span>
        </p>
        <h1 className="text-2xl sm:text-3xl font-semibold text-[#193C31] tracking-tight mt-1.5">
          Settings
        </h1>
        <p className="text-sm text-[#586B60] mt-1">
          Configure workspace details, electricity tariff schedules, emission factor provenance,
          and account access.
        </p>
      </div>

      {!canManageSettings && (
        <InlineNotice tone="info">
          You have read-only settings access in this workspace ({bundle.site.role}). Only workspace
          owners or administrators can change workspace configuration, tariffs, or emission factors.
        </InlineNotice>
      )}

      {/* 1. Workspace details */}
      <section className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] p-6 space-y-5">
        <div className="border-b border-[#D8DED3] pb-3">
          <h2 className="text-lg font-semibold text-[#193C31]">Workspace profile</h2>
          <p className="text-xs text-[#586B60] mt-0.5">
            Name, type, default rate, and minimal operating schedule context.
          </p>
        </div>

        {wsFeedback && <InlineNotice tone={wsFeedback.tone}>{wsFeedback.text}</InlineNotice>}

        <form onSubmit={handleSaveWorkspace} noValidate className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="set-ws-name" className="block text-xs font-medium text-[#222925]">
                Workspace name
              </label>
              <input
                id="set-ws-name"
                type="text"
                value={wsName}
                onChange={(e) => setWsName(e.target.value)}
                disabled={!canManageSettings || wsSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] text-sm text-[#222925] disabled:bg-[#F4F3EC]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="set-ws-type" className="block text-xs font-medium text-[#222925]">
                Workspace type
              </label>
              <select
                id="set-ws-type"
                value={wsType}
                onChange={(e) => setWsType(e.target.value as WorkspaceMode)}
                disabled={!canManageSettings || wsSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] disabled:bg-[#F4F3EC]"
              >
                <option value="school">School</option>
                <option value="household">Household</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="set-ws-rate" className="block text-xs font-medium text-[#222925]">
                Default electricity rate (₹/kWh)
              </label>
              <input
                id="set-ws-rate"
                type="number"
                step="any"
                min={0}
                value={wsRate}
                onChange={(e) => setWsRate(e.target.value)}
                disabled={!canManageSettings || wsSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] text-sm text-[#222925] tabular-nums disabled:bg-[#F4F3EC]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="set-ws-days" className="block text-xs font-medium text-[#222925]">
                {wsType === 'school'
                  ? 'Typical operating days / week'
                  : 'Typical occupied days / week'}
              </label>
              <input
                id="set-ws-days"
                type="number"
                step={1}
                min={1}
                max={7}
                value={wsDays}
                onChange={(e) => setWsDays(e.target.value)}
                disabled={!canManageSettings || wsSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] text-sm text-[#222925] tabular-nums disabled:bg-[#F4F3EC]"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="set-ws-schedule" className="block text-xs font-medium text-[#222925]">
                Schedule notes (optional)
              </label>
              <input
                id="set-ws-schedule"
                type="text"
                maxLength={500}
                value={wsSchedule}
                onChange={(e) => setWsSchedule(e.target.value)}
                disabled={!canManageSettings || wsSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] text-sm text-[#222925] disabled:bg-[#F4F3EC]"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="set-ws-holidays" className="block text-xs font-medium text-[#222925]">
                {wsType === 'school' ? 'Holiday & break notes (optional)' : 'Occupancy notes (optional)'}
              </label>
              <input
                id="set-ws-holidays"
                type="text"
                maxLength={500}
                value={wsHolidays}
                onChange={(e) => setWsHolidays(e.target.value)}
                disabled={!canManageSettings || wsSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] text-sm text-[#222925] disabled:bg-[#F4F3EC]"
              />
            </div>
          </div>

          {canManageSettings && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={wsSaving}
                className="min-h-[44px] px-5 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#222925] disabled:opacity-50 transition-colors"
              >
                {wsSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{isDemoPreview ? 'Update preview profile' : 'Save profile'}</span>
              </button>
            </div>
          )}
        </form>
      </section>

      {/* 2. Tariff configuration */}
      <section className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] p-6 space-y-5">
        <div className="border-b border-[#D8DED3] pb-3">
          <h2 className="text-lg font-semibold text-[#193C31]">Tariff configuration</h2>
          <p className="text-xs text-[#586B60] mt-0.5">
            Supports flat rates or incremental progressive consumption slabs plus explicit fixed
            charges. WattWise never invents state-specific tariffs—enter the rates from your own
            electricity bill.
          </p>
        </div>

        {tariffFeedback && (
          <InlineNotice tone={tariffFeedback.tone}>{tariffFeedback.text}</InlineNotice>
        )}

        <form onSubmit={handleSaveTariff} noValidate className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="tariff-name" className="block text-xs font-medium text-[#222925]">
                Tariff label
              </label>
              <input
                id="tariff-name"
                type="text"
                value={tariffName}
                onChange={(e) => setTariffName(e.target.value)}
                disabled={!canManageSettings || tariffSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] text-sm text-[#222925] disabled:bg-[#F4F3EC]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="tariff-fixed" className="block text-xs font-medium text-[#222925]">
                Fixed charge per billing period (₹)
              </label>
              <input
                id="tariff-fixed"
                type="number"
                step="any"
                min={0}
                value={fixedCharge}
                onChange={(e) => setFixedCharge(e.target.value)}
                disabled={!canManageSettings || tariffSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] text-sm text-[#222925] tabular-nums disabled:bg-[#F4F3EC]"
              />
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#222925]">Calculation method</span>
            <div
              className="inline-flex p-1 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3]"
              role="group"
              aria-label="Tariff structure"
            >
              <button
                type="button"
                disabled={!canManageSettings || tariffSaving}
                onClick={() => setTariffType('flat')}
                className={`min-h-[40px] px-4 rounded-[6px] text-xs font-medium transition-colors whitespace-nowrap ${
                  tariffType === 'flat'
                    ? 'bg-[#193C31] text-[#FFFFFF]'
                    : 'text-[#586B60] hover:text-[#222925]'
                }`}
              >
                Flat rate
              </button>
              <button
                type="button"
                disabled={!canManageSettings || tariffSaving}
                onClick={() => setTariffType('progressive_slab')}
                className={`min-h-[40px] px-4 rounded-[6px] text-xs font-medium transition-colors whitespace-nowrap ${
                  tariffType === 'progressive_slab'
                    ? 'bg-[#193C31] text-[#FFFFFF]'
                    : 'text-[#586B60] hover:text-[#222925]'
                }`}
              >
                Progressive slabs (incremental)
              </button>
            </div>
          </div>

          {tariffType === 'flat' ? (
            <div className="max-w-xs space-y-1.5">
              <label htmlFor="tariff-flat-rate" className="block text-xs font-medium text-[#222925]">
                Flat rate (₹/kWh)
              </label>
              <input
                id="tariff-flat-rate"
                type="number"
                step="any"
                min={0}
                value={flatRate}
                onChange={(e) => setFlatRate(e.target.value)}
                disabled={!canManageSettings || tariffSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] text-sm text-[#222925] tabular-nums disabled:bg-[#F4F3EC]"
              />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-[#586B60]">
                  Each slab applies only to the units inside its range (never retroactively to lower
                  slabs). The final slab must remain open-ended.
                </p>
                {canManageSettings && (
                  <button
                    type="button"
                    onClick={handleAddSlab}
                    className="min-h-[40px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#F4F3EC] text-[#193C31] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#E2EBD6] whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add slab</span>
                  </button>
                )}
              </div>

              <div className="border border-[#D8DED3] rounded-[8px] overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse tabular-nums">
                  <thead className="bg-[#F4F3EC] text-[#586B60] border-b border-[#D8DED3]">
                    <tr>
                      <th className="py-2 px-3 font-medium">Slab</th>
                      <th className="py-2 px-3 font-medium">From (kWh)</th>
                      <th className="py-2 px-3 font-medium">Up to (kWh)</th>
                      <th className="py-2 px-3 font-medium">Rate (₹/kWh)</th>
                      {canManageSettings && (
                        <th className="py-2 px-3 font-medium text-right">Remove</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D8DED3]">
                    {slabDrafts.map((slab, idx) => {
                      const isFirst = idx === 0;
                      const isLast = idx === slabDrafts.length - 1;
                      return (
                        <tr key={idx}>
                          <td className="py-2 px-3 text-[#586B60]">Tier {idx + 1}</td>
                          <td className="py-2 px-3">
                            <input
                              type="number"
                              step="any"
                              min={0}
                              value={slab.minKwh}
                              disabled={isFirst || !canManageSettings || tariffSaving}
                              aria-label={`Slab ${idx + 1} minimum kWh`}
                              onChange={(e) => handleSlabChange(idx, 'minKwh', e.target.value)}
                              className="w-24 min-h-[38px] px-2 rounded-[6px] border border-[#D8DED3] text-xs disabled:bg-[#F4F3EC]"
                            />
                          </td>
                          <td className="py-2 px-3">
                            {isLast ? (
                              <span className="text-[#586B60]">No limit (∞)</span>
                            ) : (
                              <input
                                type="number"
                                step="any"
                                min={0}
                                value={slab.maxKwh}
                                disabled={!canManageSettings || tariffSaving}
                                aria-label={`Slab ${idx + 1} upper limit kWh`}
                                onChange={(e) => handleSlabChange(idx, 'maxKwh', e.target.value)}
                                className="w-24 min-h-[38px] px-2 rounded-[6px] border border-[#D8DED3] text-xs disabled:bg-[#F4F3EC]"
                              />
                            )}
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="number"
                              step="any"
                              min={0}
                              value={slab.ratePerKwh}
                              disabled={!canManageSettings || tariffSaving}
                              aria-label={`Slab ${idx + 1} rate in rupees per kWh`}
                              onChange={(e) => handleSlabChange(idx, 'ratePerKwh', e.target.value)}
                              className="w-24 min-h-[38px] px-2 rounded-[6px] border border-[#D8DED3] text-xs disabled:bg-[#F4F3EC]"
                            />
                          </td>
                          {canManageSettings && (
                            <td className="py-2 px-3 text-right">
                              <button
                                type="button"
                                disabled={slabDrafts.length <= 1 || tariffSaving}
                                onClick={() => handleRemoveSlab(idx)}
                                aria-label={`Remove slab ${idx + 1}`}
                                className="min-h-[36px] min-w-[36px] rounded-[6px] inline-flex items-center justify-center text-[#586B60] hover:text-[#991B1B] disabled:opacity-30"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Live sample bill checker */}
          <div className="bg-[#F4F3EC] border border-[#D8DED3] rounded-[8px] p-4 space-y-2 text-xs tabular-nums">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="sample-bill-kwh" className="font-medium text-[#193C31]">
                Preview estimated bill for:
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="sample-bill-kwh"
                  type="number"
                  min={0}
                  step="any"
                  value={sampleKwh}
                  onChange={(e) => setSampleKwh(e.target.value)}
                  className="w-24 min-h-[36px] px-2 rounded-[6px] border border-[#D8DED3] bg-[#FFFFFF] text-xs text-right"
                />
                <span className="text-[#586B60]">kWh</span>
              </div>
            </div>
            {sampleBillPreview ? (
              <p className="text-[#222925]">
                Energy charge: <strong>{formatInr(sampleBillPreview.energyChargeInr)}</strong> +
                Fixed charge: <strong>{formatInr(sampleBillPreview.fixedChargeInr)}</strong> ={' '}
                <strong className="text-[#193C31]">
                  {formatInr(sampleBillPreview.totalCostInr)}
                </strong>{' '}
                (effective {formatInr(sampleBillPreview.effectiveRatePerKwh)}/kWh for{' '}
                {formatKwh(sampleBillPreview.consumptionKwh, 0)})
              </p>
            ) : (
              <p className="text-[#8A6116]">
                Fix slab bounds or rate values above to preview the estimated bill.
              </p>
            )}
          </div>

          <label className="flex items-center gap-2.5 text-xs text-[#222925] cursor-pointer">
            <input
              type="checkbox"
              checked={tariffIllustrative}
              disabled={!canManageSettings || tariffSaving}
              onChange={(e) => setTariffIllustrative(e.target.checked)}
              className="h-4 w-4 accent-[#193C31]"
            />
            <span>Label this tariff as illustrative (uncheck once matched to your actual bill)</span>
          </label>

          {canManageSettings && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={tariffSaving}
                className="min-h-[44px] px-5 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#222925] disabled:opacity-50 transition-colors"
              >
                {tariffSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{isDemoPreview ? 'Update preview tariff' : 'Save tariff'}</span>
              </button>
            </div>
          )}
        </form>
      </section>

      {/* 3. Emission factor provenance */}
      <section className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#D8DED3] pb-3">
          <div>
            <h2 className="text-lg font-semibold text-[#193C31]">Emission factor configuration</h2>
            <p className="text-xs text-[#586B60] mt-0.5">
              Used for carbon estimates (kWh × factor). The default{' '}
              <span className="tabular-nums">{ILLUSTRATIVE_EMISSION_FACTOR_VALUE}</span> kg CO₂e/kWh
              example remains explicitly labeled as illustrative unless verified provenance is
              entered.
            </p>
          </div>
          {canManageSettings && (
            <button
              type="button"
              onClick={handleResetIllustrativeFactor}
              className="min-h-[40px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#F4F3EC] text-[#193C31] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#E2EBD6] self-start whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset to 0.727 example</span>
            </button>
          )}
        </div>

        {efFeedback && <InlineNotice tone={efFeedback.tone}>{efFeedback.text}</InlineNotice>}

        <form onSubmit={handleSaveEmissionFactor} noValidate className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="ef-value" className="block text-xs font-medium text-[#222925]">
                Value
              </label>
              <input
                id="ef-value"
                type="number"
                step="0.001"
                min={0}
                max={10}
                value={efValue}
                onChange={(e) => setEfValue(e.target.value)}
                disabled={!canManageSettings || efSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] text-sm tabular-nums disabled:bg-[#F4F3EC]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ef-unit" className="block text-xs font-medium text-[#222925]">
                Unit
              </label>
              <input
                id="ef-unit"
                type="text"
                value={efUnit}
                onChange={(e) => setEfUnit(e.target.value)}
                disabled={!canManageSettings || efSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] text-sm disabled:bg-[#F4F3EC]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ef-year" className="block text-xs font-medium text-[#222925]">
                Reference year
              </label>
              <input
                id="ef-year"
                type="number"
                step={1}
                min={1990}
                max={2100}
                value={efYear}
                onChange={(e) => setEfYear(e.target.value)}
                disabled={!canManageSettings || efSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] text-sm tabular-nums disabled:bg-[#F4F3EC]"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="ef-region" className="block text-xs font-medium text-[#222925]">
                Geographic region
              </label>
              <input
                id="ef-region"
                type="text"
                value={efRegion}
                onChange={(e) => setEfRegion(e.target.value)}
                disabled={!canManageSettings || efSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] text-sm disabled:bg-[#F4F3EC]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ef-status" className="block text-xs font-medium text-[#222925]">
                Provenance status
              </label>
              <select
                id="ef-status"
                value={efStatus}
                onChange={(e) => setEfStatus(e.target.value as ProvenanceStatus)}
                disabled={!canManageSettings || efSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm disabled:bg-[#F4F3EC]"
              >
                <option value="illustrative">Illustrative (example)</option>
                <option value="sourced">Sourced (verified reference)</option>
              </select>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="ef-source" className="block text-xs font-medium text-[#222925]">
                Source name or publication
              </label>
              <input
                id="ef-source"
                type="text"
                value={efSourceName}
                onChange={(e) => setEfSourceName(e.target.value)}
                disabled={!canManageSettings || efSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] text-sm disabled:bg-[#F4F3EC]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ef-url" className="block text-xs font-medium text-[#222925]">
                Source URL (optional)
              </label>
              <input
                id="ef-url"
                type="url"
                value={efSourceUrl}
                onChange={(e) => setEfSourceUrl(e.target.value)}
                placeholder="https://…"
                disabled={!canManageSettings || efSaving}
                className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] text-sm disabled:bg-[#F4F3EC]"
              />
            </div>
          </div>

          {canManageSettings && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={efSaving}
                className="min-h-[44px] px-5 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#222925] disabled:opacity-50 transition-colors"
              >
                {efSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {isDemoPreview ? 'Update preview factor' : 'Save emission factor'}
                </span>
              </button>
            </div>
          )}
        </form>
      </section>

      {/* 4. Account, workspaces & demo controls */}
      <section className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] p-6 space-y-5">
        <div className="border-b border-[#D8DED3] pb-3">
          <h2 className="text-lg font-semibold text-[#193C31]">Account & storage</h2>
          <p className="text-xs text-[#586B60] mt-0.5">
            Manage authentication, workspace switching, or reset your demonstration preview.
          </p>
        </div>

        {!firebaseConfigured ? (
          <InlineNotice tone="warning" title="Firebase project not configured">
            <p>
              {configInvalidReason ??
                `Missing configuration fields in firebase-applet-config.json: ${missingConfigFields.join(', ')}.`}{' '}
              Complete Firebase setup to enable persistent Cloud Firestore workspaces.
            </p>
          </InlineNotice>
        ) : user ? (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-[#222925]">
                  Signed in as {user.email ?? user.uid}
                </p>
                <p className="text-xs text-[#586B60]">
                  {needsEmailVerification
                    ? 'Email verification required before Cloud Firestore workspaces unlock'
                    : `${sites.length} workspace${sites.length === 1 ? '' : 's'} connected via Cloud Firestore`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {needsEmailVerification ? (
                  <button
                    type="button"
                    onClick={onOpenAuth}
                    className="min-h-[44px] px-4 rounded-[8px] border border-[#D8DED3] bg-[#F4F3EC] text-[#193C31] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#E2EBD6]"
                  >
                    <span>Verify email</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenNewWorkspace}
                    className="min-h-[44px] px-4 rounded-[8px] border border-[#D8DED3] bg-[#F4F3EC] text-[#193C31] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#E2EBD6]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New workspace</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={signingOut}
                  onClick={async () => {
                    setSigningOut(true);
                    await signOut();
                    setSigningOut(false);
                  }}
                  className="min-h-[44px] px-4 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-[#991B1B] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#FDF2F2] disabled:opacity-50"
                >
                  {signingOut ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <LogOut className="w-3.5 h-3.5" />
                  )}
                  <span>Sign out</span>
                </button>
              </div>
            </div>

            {sites.length > 1 && (
              <div className="space-y-1.5 max-w-sm">
                <label htmlFor="switch-site" className="block text-xs font-medium text-[#222925]">
                  Switch active workspace
                </label>
                <select
                  id="switch-site"
                  value={bundle.site.id}
                  onChange={(e) => void selectSite(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm"
                >
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.siteType} · {s.role})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-[#222925]">Browsing in anonymous demo mode</p>
              <p className="text-xs text-[#586B60]">
                Sign in to create a real persistent workspace backed by Cloud Firestore.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenAuth}
              className="min-h-[44px] px-5 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-sm font-medium hover:bg-[#222925] transition-colors shrink-0"
            >
              Sign in / Create account
            </button>
          </div>
        )}

        {isDemoPreview && (
          <div className="border-t border-[#D8DED3] pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-[#222925]">
                Demo preview state{hasUnsavedPreviewChanges ? ' (modified, unsaved)' : ' (default)'}
              </p>
              <p className="text-xs text-[#586B60]">
                Changes made in demo preview stay only in memory and reset when you reload the page.
              </p>
            </div>
            <button
              type="button"
              disabled={!hasUnsavedPreviewChanges}
              onClick={resetDemoPreview}
              className="min-h-[44px] px-4 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-[#193C31] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#E2EBD6] disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset synthetic demo</span>
            </button>
          </div>
        )}
      </section>

      <PrivacyAndDataSection />
    </div>
  );
};
