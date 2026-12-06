import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  Calculator,
  ChevronDown,
  ChevronUp,
  Info,
  Layers,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import {
  ApplianceVisualStage,
  MultiApplianceFlowDiagram,
} from '../../components/ApplianceVisualLab';
import {
  AnimatedNumber,
  ATLAS_EASE,
  SpringProgressBar,
  TopographicBackdrop,
} from '../../components/MotionPrimitives';
import { useWorkspace } from '../../context/WorkspaceContext';
import { DEFAULT_FAN_SIMULATION } from '../../data/demo';
import {
  ALL_APPLIANCE_PRESETS,
  APPLIANCE_CATEGORY_LABELS,
} from '../../data/presets';
import {
  createEmissionFactorSnapshot,
  createTariffSnapshot,
  evaluateMultiApplianceScenario,
  resolveWorkspaceMonthlyBaseline,
  toScenarioSummarySnapshot,
} from '../../engine/auditor';
import {
  formatInr,
  formatKwh,
  formatPercent,
} from '../../engine/consumption';
import type {
  ActionResult,
  ApplianceCategory,
  ApplianceIntervention,
  ApplianceItem,
  ApplianceItemInput,
  AppliancePreset,
  AppRoute,
  AuditorScenario,
  ScenarioApplianceSnapshot,
  ScenarioEmissionFactorSnapshot,
  ScenarioTariffSnapshot,
  ScenarioWorkspaceBaselineSnapshot,
} from '../../types/energy';
import { AiAssistantPanel } from '../actions/AiAssistantPanel';
import { ApplianceDialog } from './ApplianceDialog';
import { ApplianceInventoryPanel } from './ApplianceInventoryPanel';
import { SavedScenariosPanel } from './SavedScenariosPanel';
import { SaveScenarioDialog } from './SaveScenarioDialog';

type AuditorTab = 'simulate' | 'inventory' | 'scenarios';
type SimulationMode = 'single' | 'multi';

interface SingleDraft {
  applianceId: string;
  sourcePresetKey: string | null;
  name: string;
  category: ApplianceCategory;
  quantity: string;
  powerWatts: string;
  hoursPerDay: string;
  daysPerMonth: string;
  dutyCyclePercent: string;
  standbyWatts: string;
  standbyHoursPerDay: string;
  runtimeReductionHoursPerDay: string;
  replacementWatts: string;
  standbyReductionHoursPerDay: string;
  replacementStandbyWatts: string;
  useWorkspaceTariff: boolean;
  customFlatRate: string;
}

interface VirtualAuditorProps {
  onNotify?: (message: string) => void;
  onNavigate?: (route: AppRoute) => void;
  initialScenarioId?: string | null;
  onConsumeInitialScenario?: () => void;
}

const CATEGORIES = Object.keys(APPLIANCE_CATEGORY_LABELS) as ApplianceCategory[];

const PRESET_BY_KEY: Record<string, AppliancePreset> = {};
for (const list of Object.values(ALL_APPLIANCE_PRESETS)) {
  for (const preset of list) {
    PRESET_BY_KEY[preset.key] = preset;
  }
}

function parseNumberOrNaN(raw: string): number {
  const t = raw.trim();
  if (t === '') return Number.NaN;
  return Number(t);
}

function parseOptionalNumber(raw: string): number | null {
  const t = raw.trim();
  if (t === '') return null;
  return Number(t);
}

function createDefaultFanDraft(): SingleDraft {
  return {
    applianceId: 'quick_classroom_fans',
    sourcePresetKey: 'school_classroom_fans',
    name: DEFAULT_FAN_SIMULATION.name,
    category: 'cooling',
    quantity: String(DEFAULT_FAN_SIMULATION.quantity),
    powerWatts: String(DEFAULT_FAN_SIMULATION.powerWatts),
    hoursPerDay: String(DEFAULT_FAN_SIMULATION.hoursPerDay),
    daysPerMonth: String(DEFAULT_FAN_SIMULATION.daysPerMonth),
    dutyCyclePercent: '100',
    standbyWatts: '0',
    standbyHoursPerDay: '0',
    runtimeReductionHoursPerDay: String(DEFAULT_FAN_SIMULATION.reductionHoursPerDay ?? 1.5),
    replacementWatts: '',
    standbyReductionHoursPerDay: '0',
    replacementStandbyWatts: '',
    useWorkspaceTariff: false,
    customFlatRate: String(DEFAULT_FAN_SIMULATION.ratePerKwh),
  };
}

function draftFromAppliance(app: ApplianceItem, fallbackRate: number): SingleDraft {
  const defaultReduction =
    app.sourcePresetKey === 'school_classroom_fans'
      ? Math.min(1.5, app.hoursPerDay)
      : app.hoursPerDay >= 2
        ? 1
        : Math.round((app.hoursPerDay / 2) * 4) / 4;
  return {
    applianceId: app.id,
    sourcePresetKey: app.sourcePresetKey,
    name: app.name,
    category: app.category,
    quantity: String(app.quantity),
    powerWatts: String(app.powerWatts),
    hoursPerDay: String(app.hoursPerDay),
    daysPerMonth: String(app.daysPerMonth),
    dutyCyclePercent: String(Math.round(app.dutyCycle * 10000) / 100),
    standbyWatts: String(app.standbyWatts),
    standbyHoursPerDay: String(app.standbyHoursPerDay),
    runtimeReductionHoursPerDay: String(defaultReduction),
    replacementWatts: '',
    standbyReductionHoursPerDay: '0',
    replacementStandbyWatts: '',
    useWorkspaceTariff: true,
    customFlatRate: String(fallbackRate),
  };
}

function emptyIntervention(applianceId: string, enabled: boolean): ApplianceIntervention {
  return {
    applianceId,
    enabled,
    runtimeReductionHoursPerDay: 0,
    replacementWatts: null,
    standbyReductionHoursPerDay: 0,
    replacementStandbyWatts: null,
  };
}

function formatHours(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return value.toFixed(2).replace(/\.?0+$/, '') || '0';
}

export const VirtualAuditor: React.FC<VirtualAuditorProps> = ({
  onNotify,
  onNavigate,
  initialScenarioId,
  onConsumeInitialScenario,
}) => {
  const {
    bundle,
    canWrite,
    isDemoPreview,
    addAppliance,
    editAppliance,
    removeAppliance,
    saveScenario,
    updateSavedScenario,
    duplicateScenario,
    removeScenario,
  } = useWorkspace();

  const [activeTab, setActiveTab] = useState<AuditorTab>('simulate');
  const [simMode, setSimMode] = useState<SimulationMode>('single');

  // Single-appliance mode state (starts on preserved exact P0 classroom fans scenario)
  const [singleDraft, setSingleDraft] = useState<SingleDraft>(() => createDefaultFanDraft());
  const [showAssumptions, setShowAssumptions] = useState(false);
  const [showFormula, setShowFormula] = useState(false);
  const [showAuditAi, setShowAuditAi] = useState(false);

  // Multi-appliance mode state (keyed by applianceId)
  const [interventions, setInterventions] = useState<Record<string, ApplianceIntervention>>({});
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);

  // Loaded saved scenario state (preserves locked historical snapshots until user opts to use active settings)
  const [loadedScenario, setLoadedScenario] = useState<AuditorScenario | null>(null);
  const [loadedSnapshotRows, setLoadedSnapshotRows] = useState<ScenarioApplianceSnapshot[] | null>(
    null
  );
  const [useLockedSnapshotAssumptions, setUseLockedSnapshotAssumptions] = useState(false);

  // Dialog states
  const [applianceDialog, setApplianceDialog] = useState<{
    open: boolean;
    mode: 'create' | 'edit';
    appliance: ApplianceItem | null;
  }>({ open: false, mode: 'create', appliance: null });
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [quickAddError, setQuickAddError] = useState<string | null>(null);

  // Reset loaded scenario & multi-row interventions whenever the active workspace switches
  useEffect(() => {
    setLoadedScenario(null);
    setLoadedSnapshotRows(null);
    setUseLockedSnapshotAssumptions(false);
    setExpandedRowId(null);
    setQuickAddError(null);
    const initial: Record<string, ApplianceIntervention> = {};
    for (const app of bundle.appliances) {
      initial[app.id] = emptyIntervention(app.id, true);
    }
    setInterventions(initial);
    // Intentionally scoped to workspace switch so user slider edits aren't wiped by appliance CRUD
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle.site.id, bundle.isSyntheticDemo]);

  // Keep interventions map synchronized when inventory appliances are added/edited
  useEffect(() => {
    setInterventions((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const app of bundle.appliances) {
        const existing = next[app.id];
        if (!existing) {
          next[app.id] = emptyIntervention(app.id, true);
          changed = true;
        } else {
          const clampedRuntime = Math.min(existing.runtimeReductionHoursPerDay, app.hoursPerDay);
          const clampedStandbyH = Math.min(
            existing.standbyReductionHoursPerDay,
            app.standbyHoursPerDay
          );
          const clampedRepW =
            existing.replacementWatts !== null
              ? Math.min(existing.replacementWatts, app.powerWatts)
              : null;
          const clampedRepSW =
            existing.replacementStandbyWatts !== null
              ? Math.min(existing.replacementStandbyWatts, app.standbyWatts)
              : null;
          if (
            clampedRuntime !== existing.runtimeReductionHoursPerDay ||
            clampedStandbyH !== existing.standbyReductionHoursPerDay ||
            clampedRepW !== existing.replacementWatts ||
            clampedRepSW !== existing.replacementStandbyWatts
          ) {
            next[app.id] = {
              ...existing,
              runtimeReductionHoursPerDay: clampedRuntime,
              standbyReductionHoursPerDay: clampedStandbyH,
              replacementWatts: clampedRepW,
              replacementStandbyWatts: clampedRepSW,
            };
            changed = true;
          }
        }
      }
      return changed ? next : prev;
    });
  }, [bundle.appliances]);

  const activeWorkspaceBaseline = useMemo<ScenarioWorkspaceBaselineSnapshot>(
    () => resolveWorkspaceMonthlyBaseline(bundle.records, bundle.isSyntheticDemo),
    [bundle.records, bundle.isSyntheticDemo]
  );

  const activeTariffSnapshot = useMemo<ScenarioTariffSnapshot>(
    () => createTariffSnapshot(bundle.tariff),
    [bundle.tariff]
  );

  const activeEmissionSnapshot = useMemo<ScenarioEmissionFactorSnapshot>(
    () => createEmissionFactorSnapshot(bundle.emissionFactor),
    [bundle.emissionFactor]
  );

  // Build effective tariff, emission factor, and workspace baseline snapshots for the live simulation
  const effectiveTariffSnapshot = useMemo<ScenarioTariffSnapshot>(() => {
    if (loadedScenario && useLockedSnapshotAssumptions) {
      return loadedScenario.tariffSnapshot;
    }
    if (simMode === 'single' && !singleDraft.useWorkspaceTariff) {
      const rate = parseNumberOrNaN(singleDraft.customFlatRate);
      return {
        name: 'Quick custom flat rate',
        tariffType: 'flat',
        flatRatePerKwh: Number.isFinite(rate) && rate >= 0 ? rate : 0,
        fixedChargeInr: 0,
        isIllustrative: true,
        slabs: [],
      };
    }
    return activeTariffSnapshot;
  }, [
    loadedScenario,
    useLockedSnapshotAssumptions,
    simMode,
    singleDraft.useWorkspaceTariff,
    singleDraft.customFlatRate,
    activeTariffSnapshot,
  ]);

  const effectiveEmissionSnapshot = useMemo<ScenarioEmissionFactorSnapshot>(() => {
    if (loadedScenario && useLockedSnapshotAssumptions) {
      return loadedScenario.emissionFactorSnapshot;
    }
    return activeEmissionSnapshot;
  }, [loadedScenario, useLockedSnapshotAssumptions, activeEmissionSnapshot]);

  const effectiveBaselineSnapshot = useMemo<ScenarioWorkspaceBaselineSnapshot>(() => {
    if (loadedScenario && useLockedSnapshotAssumptions) {
      return loadedScenario.workspaceBaselineSnapshot;
    }
    return activeWorkspaceBaseline;
  }, [loadedScenario, useLockedSnapshotAssumptions, activeWorkspaceBaseline]);

  // Extra custom flat-rate validation error for single mode
  const customRateError = useMemo(() => {
    if (simMode !== 'single' || singleDraft.useWorkspaceTariff) return null;
    if (loadedScenario && useLockedSnapshotAssumptions) return null;
    const rate = parseNumberOrNaN(singleDraft.customFlatRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 10_000) {
      return 'Electricity rate must be between ₹0 and ₹10,000/kWh.';
    }
    return null;
  }, [
    simMode,
    singleDraft.useWorkspaceTariff,
    singleDraft.customFlatRate,
    loadedScenario,
    useLockedSnapshotAssumptions,
  ]);

  // Build appliance snapshots array for the current simulation mode
  const currentSnapshots = useMemo<ScenarioApplianceSnapshot[]>(() => {
    if (simMode === 'single') {
      const dutyPct = parseNumberOrNaN(singleDraft.dutyCyclePercent);
      return [
        {
          applianceId: singleDraft.applianceId || 'quick_appliance',
          name: singleDraft.name,
          category: singleDraft.category,
          quantity: parseNumberOrNaN(singleDraft.quantity),
          powerWatts: parseNumberOrNaN(singleDraft.powerWatts),
          hoursPerDay: parseNumberOrNaN(singleDraft.hoursPerDay),
          daysPerMonth: parseNumberOrNaN(singleDraft.daysPerMonth),
          dutyCycle: Number.isFinite(dutyPct) ? dutyPct / 100 : Number.NaN,
          standbyWatts: parseNumberOrNaN(singleDraft.standbyWatts),
          standbyHoursPerDay: parseNumberOrNaN(singleDraft.standbyHoursPerDay),
          enabled: true,
          runtimeReductionHoursPerDay: parseNumberOrNaN(singleDraft.runtimeReductionHoursPerDay),
          replacementWatts: parseOptionalNumber(singleDraft.replacementWatts),
          standbyReductionHoursPerDay: parseNumberOrNaN(singleDraft.standbyReductionHoursPerDay),
          replacementStandbyWatts: parseOptionalNumber(singleDraft.replacementStandbyWatts),
        },
      ];
    }

    // Multi-appliance mode: if viewing a loaded scenario's locked snapshot rows, show those directly
    // (plus allow adding live workspace items not in the snapshot).
    if (loadedSnapshotRows && useLockedSnapshotAssumptions) {
      return loadedSnapshotRows.map((snap) => {
        const iv = interventions[snap.applianceId];
        return iv
          ? {
              ...snap,
              enabled: iv.enabled,
              runtimeReductionHoursPerDay: iv.runtimeReductionHoursPerDay,
              replacementWatts: iv.replacementWatts,
              standbyReductionHoursPerDay: iv.standbyReductionHoursPerDay,
              replacementStandbyWatts: iv.replacementStandbyWatts,
            }
          : snap;
      });
    }

    const fromInventory: ScenarioApplianceSnapshot[] = bundle.appliances.map((app) => {
      const iv = interventions[app.id] ?? emptyIntervention(app.id, false);
      return {
        applianceId: app.id,
        name: app.name,
        category: app.category,
        quantity: app.quantity,
        powerWatts: app.powerWatts,
        hoursPerDay: app.hoursPerDay,
        daysPerMonth: app.daysPerMonth,
        dutyCycle: app.dutyCycle,
        standbyWatts: app.standbyWatts,
        standbyHoursPerDay: app.standbyHoursPerDay,
        enabled: iv.enabled,
        runtimeReductionHoursPerDay: iv.runtimeReductionHoursPerDay,
        replacementWatts: iv.replacementWatts,
        standbyReductionHoursPerDay: iv.standbyReductionHoursPerDay,
        replacementStandbyWatts: iv.replacementStandbyWatts,
      };
    });

    // Preserve any snapshot-only appliances from a loaded scenario whose original inventory item was deleted
    if (loadedSnapshotRows) {
      const invIds = new Set(bundle.appliances.map((a) => a.id));
      for (const snap of loadedSnapshotRows) {
        if (!invIds.has(snap.applianceId)) {
          const iv = interventions[snap.applianceId];
          fromInventory.push(
            iv
              ? {
                  ...snap,
                  enabled: iv.enabled,
                  runtimeReductionHoursPerDay: iv.runtimeReductionHoursPerDay,
                  replacementWatts: iv.replacementWatts,
                  standbyReductionHoursPerDay: iv.standbyReductionHoursPerDay,
                  replacementStandbyWatts: iv.replacementStandbyWatts,
                }
              : snap
          );
        }
      }
    }

    return fromInventory;
  }, [
    simMode,
    singleDraft,
    loadedSnapshotRows,
    useLockedSnapshotAssumptions,
    interventions,
    bundle.appliances,
  ]);

  const simulation = useMemo(
    () =>
      evaluateMultiApplianceScenario({
        appliances: currentSnapshots,
        tariff: effectiveTariffSnapshot,
        emissionFactor: effectiveEmissionSnapshot,
        workspaceBaseline: effectiveBaselineSnapshot,
      }),
    [
      currentSnapshots,
      effectiveTariffSnapshot,
      effectiveEmissionSnapshot,
      effectiveBaselineSnapshot,
    ]
  );

  const singleFieldErrors = useMemo(() => {
    const map: Record<string, string> = {};
    if (simMode === 'single') {
      for (const err of simulation.errors) {
        if (!map[err.field]) map[err.field] = err.message;
      }
    }
    return map;
  }, [simMode, simulation.errors]);

  const isSimulationValid = simulation.valid && !customRateError;
  const canSaveCurrentScenario =
    canWrite && isSimulationValid && simulation.enabledCount > 0 && currentSnapshots.length > 0;

  // Single mode slider bounds
  const parsedSingleHours = parseNumberOrNaN(singleDraft.hoursPerDay);
  const maxSingleSlider =
    Number.isFinite(parsedSingleHours) && parsedSingleHours >= 0 && parsedSingleHours <= 24
      ? parsedSingleHours
      : 24;
  const parsedSingleReduction = parseNumberOrNaN(singleDraft.runtimeReductionHoursPerDay);
  const singleSliderVal =
    Number.isFinite(parsedSingleReduction) && parsedSingleReduction >= 0
      ? Math.min(parsedSingleReduction, maxSingleSlider)
      : 0;
  const singleRemainingDailyHours = Number.isFinite(parsedSingleHours)
    ? Math.max(0, Math.round((24 - parsedSingleHours) * 100) / 100)
    : 24;
  const singlePresetSuggestion =
    singleDraft.sourcePresetKey ? PRESET_BY_KEY[singleDraft.sourcePresetKey] : undefined;

  const updateSingleField = (field: keyof SingleDraft, value: string | boolean) => {
    setSingleDraft((prev) => {
      const next = { ...prev, [field]: value } as SingleDraft;
      if (field === 'hoursPerDay' && typeof value === 'string') {
        const nextHours = parseNumberOrNaN(value);
        const curRed = parseNumberOrNaN(prev.runtimeReductionHoursPerDay);
        if (Number.isFinite(nextHours) && nextHours >= 0) {
          if (Number.isFinite(curRed) && curRed > nextHours) {
            next.runtimeReductionHoursPerDay = String(nextHours);
          }
          const curStandbyH = parseNumberOrNaN(prev.standbyHoursPerDay);
          if (Number.isFinite(curStandbyH) && nextHours + curStandbyH > 24) {
            const clampedStandby = Math.max(0, Math.round((24 - nextHours) * 100) / 100);
            next.standbyHoursPerDay = String(clampedStandby);
            const curStandbyRed = parseNumberOrNaN(prev.standbyReductionHoursPerDay);
            if (Number.isFinite(curStandbyRed) && curStandbyRed > clampedStandby) {
              next.standbyReductionHoursPerDay = String(clampedStandby);
            }
          }
        }
      }
      if (field === 'standbyHoursPerDay' && typeof value === 'string') {
        const nextSH = parseNumberOrNaN(value);
        const curSRed = parseNumberOrNaN(prev.standbyReductionHoursPerDay);
        if (Number.isFinite(nextSH) && nextSH >= 0 && Number.isFinite(curSRed) && curSRed > nextSH) {
          next.standbyReductionHoursPerDay = String(nextSH);
        }
      }
      return next;
    });
  };

  const updateMultiIntervention = (
    applianceId: string,
    patch: Partial<ApplianceIntervention>
  ) => {
    setInterventions((prev) => ({
      ...prev,
      [applianceId]: {
        ...(prev[applianceId] ?? emptyIntervention(applianceId, true)),
        ...patch,
      },
    }));
  };

  const handleReset = () => {
    setLoadedScenario(null);
    setLoadedSnapshotRows(null);
    setUseLockedSnapshotAssumptions(false);
    setQuickAddError(null);
    if (simMode === 'single') {
      setSingleDraft(createDefaultFanDraft());
    } else {
      const cleared: Record<string, ApplianceIntervention> = {};
      for (const app of bundle.appliances) {
        cleared[app.id] = emptyIntervention(app.id, true);
      }
      setInterventions(cleared);
    }
  };

  const handleLoadScenario = (scenario: AuditorScenario) => {
    setLoadedScenario(scenario);
    setLoadedSnapshotRows(scenario.applianceSnapshots.map((s) => ({ ...s })));
    setUseLockedSnapshotAssumptions(true);
    setExpandedRowId(null);

    if (scenario.applianceSnapshots.length === 1) {
      const snap = scenario.applianceSnapshots[0];
      setSimMode('single');
      setSingleDraft({
        applianceId: snap.applianceId,
        sourcePresetKey: null,
        name: snap.name,
        category: snap.category,
        quantity: String(snap.quantity),
        powerWatts: String(snap.powerWatts),
        hoursPerDay: String(snap.hoursPerDay),
        daysPerMonth: String(snap.daysPerMonth),
        dutyCyclePercent: String(Math.round(snap.dutyCycle * 10000) / 100),
        standbyWatts: String(snap.standbyWatts),
        standbyHoursPerDay: String(snap.standbyHoursPerDay),
        runtimeReductionHoursPerDay: String(snap.runtimeReductionHoursPerDay),
        replacementWatts: snap.replacementWatts === null ? '' : String(snap.replacementWatts),
        standbyReductionHoursPerDay: String(snap.standbyReductionHoursPerDay),
        replacementStandbyWatts:
          snap.replacementStandbyWatts === null ? '' : String(snap.replacementStandbyWatts),
        useWorkspaceTariff: scenario.tariffSnapshot.tariffType === 'progressive_slab',
        customFlatRate: String(scenario.tariffSnapshot.flatRatePerKwh),
      });
    } else {
      setSimMode('multi');
      const nextIv: Record<string, ApplianceIntervention> = {};
      for (const snap of scenario.applianceSnapshots) {
        nextIv[snap.applianceId] = {
          applianceId: snap.applianceId,
          enabled: snap.enabled,
          runtimeReductionHoursPerDay: snap.runtimeReductionHoursPerDay,
          replacementWatts: snap.replacementWatts,
          standbyReductionHoursPerDay: snap.standbyReductionHoursPerDay,
          replacementStandbyWatts: snap.replacementStandbyWatts,
        };
      }
      for (const app of bundle.appliances) {
        if (!nextIv[app.id]) {
          nextIv[app.id] = emptyIntervention(app.id, false);
        }
      }
      setInterventions(nextIv);
    }

    setActiveTab('simulate');
    onNotify?.(`Loaded scenario “${scenario.name}” with its historical snapshot.`);
  };

  useEffect(() => {
    if (!initialScenarioId) return;
    const match = bundle.scenarios.find((s) => s.id === initialScenarioId);
    if (match) {
      handleLoadScenario(match);
    }
    onConsumeInitialScenario?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialScenarioId, bundle.scenarios]);

  const handleSaveScenarioConfirm = async (params: {
    name: string;
    description: string | null;
    saveAsCopy: boolean;
  }): Promise<ActionResult<AuditorScenario>> => {
    const snapshotsToPersist = currentSnapshots
      .filter((s) => s.enabled || currentSnapshots.length <= 50)
      .slice(0, 50);

    const payload = {
      name: params.name,
      description: params.description,
      applianceSnapshots:
        snapshotsToPersist.length > 0 ? snapshotsToPersist : currentSnapshots.slice(0, 50),
      tariffSnapshot: effectiveTariffSnapshot,
      emissionFactorSnapshot: effectiveEmissionSnapshot,
      workspaceBaselineSnapshot: effectiveBaselineSnapshot,
      summarySnapshot: toScenarioSummarySnapshot(simulation),
    };

    const isUpdate = Boolean(loadedScenario && !params.saveAsCopy);
    const res =
      isUpdate && loadedScenario
        ? await updateSavedScenario(loadedScenario.id, payload)
        : await saveScenario(payload);

    if (res.ok && res.data) {
      setLoadedScenario(res.data);
      setLoadedSnapshotRows(res.data.applianceSnapshots.map((s) => ({ ...s })));
      setUseLockedSnapshotAssumptions(true);
      onNotify?.(
        res.isUnsavedPreview
          ? isUpdate
            ? 'Scenario updated in temporary demo preview (unsaved).'
            : 'Scenario saved in temporary demo preview (unsaved).'
          : isUpdate
            ? 'Saved scenario updated in your workspace.'
            : 'Conservation scenario saved to your workspace.'
      );
    }
    return res;
  };

  const handleSaveApplianceDialog = async (
    input: ApplianceItemInput
  ): Promise<ActionResult<ApplianceItem>> => {
    const isEdit = applianceDialog.mode === 'edit' && Boolean(applianceDialog.appliance);
    const res =
      isEdit && applianceDialog.appliance
        ? await editAppliance(applianceDialog.appliance.id, input)
        : await addAppliance(input);

    if (res.ok) {
      onNotify?.(
        res.isUnsavedPreview
          ? isEdit
            ? 'Appliance updated in temporary demo preview (unsaved).'
            : 'Appliance added to temporary demo preview (unsaved).'
          : isEdit
            ? 'Appliance updated and saved.'
            : 'Appliance added to workspace inventory.'
      );
    }
    return res;
  };

  const handleAddPreset = async (preset: AppliancePreset): Promise<ActionResult<ApplianceItem>> => {
    const res = await addAppliance({
      name: preset.name,
      category: preset.category,
      quantity: preset.quantity,
      powerWatts: preset.powerWatts,
      hoursPerDay: preset.hoursPerDay,
      daysPerMonth: preset.daysPerMonth,
      dutyCycle: preset.dutyCycle,
      standbyWatts: preset.standbyWatts,
      standbyHoursPerDay: preset.standbyHoursPerDay,
      notes: preset.notes,
      sourcePresetKey: preset.key,
    });
    if (res.ok) {
      onNotify?.(
        res.isUnsavedPreview
          ? `Added “${preset.name}” to temporary demo inventory (unsaved).`
          : `Added “${preset.name}” to workspace inventory.`
      );
    }
    return res;
  };

  const handleDeleteAppliance = async (applianceId: string): Promise<ActionResult> => {
    const res = await removeAppliance(applianceId);
    if (res.ok) {
      onNotify?.(
        res.isUnsavedPreview
          ? 'Appliance removed from temporary demo inventory (unsaved).'
          : 'Appliance removed from workspace inventory.'
      );
    }
    return res;
  };

  const handleDuplicateScenario = async (
    scenarioId: string
  ): Promise<ActionResult<AuditorScenario>> => {
    const res = await duplicateScenario(scenarioId);
    if (res.ok) {
      onNotify?.(
        res.isUnsavedPreview
          ? 'Scenario duplicated in temporary demo preview (unsaved).'
          : 'Scenario duplicated and saved.'
      );
    }
    return res;
  };

  const handleDeleteScenario = async (scenarioId: string): Promise<ActionResult> => {
    const res = await removeScenario(scenarioId);
    if (res.ok) {
      if (loadedScenario?.id === scenarioId) {
        setLoadedScenario(null);
        setLoadedSnapshotRows(null);
        setUseLockedSnapshotAssumptions(false);
      }
      onNotify?.(
        res.isUnsavedPreview
          ? 'Scenario deleted from temporary demo preview (unsaved).'
          : 'Saved scenario deleted.'
      );
    }
    return res;
  };

  const handleAddQuickToInventory = async () => {
    setQuickAddError(null);
    if (!isSimulationValid) {
      setQuickAddError('Fix the highlighted assumption errors before adding to inventory.');
      return;
    }
    const snap = currentSnapshots[0];
    if (!snap) return;
    const res = await addAppliance({
      name: snap.name,
      category: snap.category,
      quantity: snap.quantity,
      powerWatts: snap.powerWatts,
      hoursPerDay: snap.hoursPerDay,
      daysPerMonth: snap.daysPerMonth,
      dutyCycle: snap.dutyCycle,
      standbyWatts: snap.standbyWatts,
      standbyHoursPerDay: snap.standbyHoursPerDay,
      notes: null,
      sourcePresetKey: singleDraft.sourcePresetKey,
    });
    if (!res.ok) {
      setQuickAddError(res.error ?? 'Could not add appliance to inventory.');
      return;
    }
    if (res.data) {
      setSingleDraft((p) => ({ ...p, applianceId: res.data!.id }));
    }
    onNotify?.(
      res.isUnsavedPreview
        ? `Added “${snap.name}” to temporary demo inventory (unsaved).`
        : `Saved “${snap.name}” to workspace inventory.`
    );
  };

  const singleIsInInventory = bundle.appliances.some((a) => a.id === singleDraft.applianceId);

  // Proportional bar percentages for baseline vs optimized comparison
  const maxBarKwh = Math.max(simulation.baselineKwh, simulation.optimizedKwh, 0.001);
  const baselineBarPct = isSimulationValid ? (simulation.baselineKwh / maxBarKwh) * 100 : 0;
  const optimizedBarPct = isSimulationValid ? (simulation.optimizedKwh / maxBarKwh) * 100 : 0;

  // Live visual instrument parameters derived safely from authoritative single-appliance snapshot
  const activeSnap = currentSnapshots[0];
  const visQuantity =
    activeSnap && Number.isFinite(activeSnap.quantity) ? Math.max(0, activeSnap.quantity) : 0;
  const visPowerW =
    activeSnap && Number.isFinite(activeSnap.powerWatts) ? Math.max(0, activeSnap.powerWatts) : 0;
  const visEffW =
    activeSnap &&
    activeSnap.replacementWatts !== null &&
    Number.isFinite(activeSnap.replacementWatts)
      ? Math.max(0, Math.min(visPowerW, activeSnap.replacementWatts))
      : visPowerW;
  const visHours =
    activeSnap && Number.isFinite(activeSnap.hoursPerDay)
      ? Math.max(0, Math.min(24, activeSnap.hoursPerDay))
      : 0;
  const visReducedH =
    activeSnap && Number.isFinite(activeSnap.runtimeReductionHoursPerDay)
      ? Math.max(0, Math.min(visHours, activeSnap.runtimeReductionHoursPerDay))
      : 0;
  const visOptHours = Math.max(0, visHours - visReducedH);
  const visDays =
    activeSnap && Number.isFinite(activeSnap.daysPerMonth)
      ? Math.max(0, activeSnap.daysPerMonth)
      : 0;
  const visDuty =
    activeSnap && Number.isFinite(activeSnap.dutyCycle)
      ? Math.max(0, Math.min(1, activeSnap.dutyCycle))
      : 1;
  const visStandbyW =
    activeSnap && Number.isFinite(activeSnap.standbyWatts)
      ? Math.max(0, activeSnap.standbyWatts)
      : 0;
  const visOptStandbyW =
    activeSnap &&
    activeSnap.replacementStandbyWatts !== null &&
    Number.isFinite(activeSnap.replacementStandbyWatts)
      ? Math.max(0, Math.min(visStandbyW, activeSnap.replacementStandbyWatts))
      : visStandbyW;
  const visStandbyH =
    activeSnap && Number.isFinite(activeSnap.standbyHoursPerDay)
      ? Math.max(0, Math.min(24, activeSnap.standbyHoursPerDay))
      : 0;
  const visOptStandbyH = Math.max(
    0,
    visStandbyH -
      (activeSnap && Number.isFinite(activeSnap.standbyReductionHoursPerDay)
        ? Math.max(0, activeSnap.standbyReductionHoursPerDay)
        : 0)
  );

  // Stacked attribution widths when savedKwh > 0
  const showAttribution =
    isSimulationValid &&
    simulation.savedKwh > 0 &&
    ([
      simulation.attributedRuntimeSavingKwh > 0.001,
      simulation.attributedReplacementSavingKwh > 0.001,
      simulation.attributedStandbySavingKwh > 0.001,
    ].filter(Boolean).length > 1 ||
      simulation.interactionOverlapKwh > 0.001);

  const attrTotal = Math.max(simulation.savedKwh, 1e-9);
  const runtimeAttrW = (simulation.attributedRuntimeSavingKwh / attrTotal) * 400;
  const replacementAttrW = (simulation.attributedReplacementSavingKwh / attrTotal) * 400;
  const standbyAttrW = Math.max(0, 400 - runtimeAttrW - replacementAttrW);

  const defaultDaysPerMonth = bundle.site.siteType === 'school' ? 22 : 30;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-[#586B60] tracking-wide">
            {isDemoPreview
              ? 'Demo preview · Unsaved simulations'
              : 'Software-only estimate · Not metered'}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#193C31] tracking-tight">
            Virtual energy auditor
          </h1>
          <p className="text-sm text-[#586B60] max-w-2xl">
            Experiment with live appliance schematics, combine runtime, replacement, and standby
            interventions, and save reproducible conservation scenarios.
          </p>
        </div>

        {activeTab === 'simulate' && (
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={handleReset}
              className="min-h-[44px] px-4 rounded-xl bg-[#FFFFFF] border border-[#D8DED3] text-[#193C31] text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#E2EBD6] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reset</span>
            </button>
            {canWrite && (
              <button
                type="button"
                disabled={!canSaveCurrentScenario}
                onClick={() => setSaveDialogOpen(true)}
                className="min-h-[44px] px-4 rounded-xl bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#112A22] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shadow-sm"
              >
                <Save className="w-4 h-4" />
                <span>{loadedScenario ? 'Update / save copy' : 'Save scenario'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Primary 3-tab navigation bar */}
      <div
        role="tablist"
        aria-label="Virtual energy auditor sections"
        className="inline-flex flex-wrap gap-1.5 p-1 rounded-xl bg-[#FFFFFF] border border-[#D8DED3] shadow-atlas"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'simulate'}
          onClick={() => setActiveTab('simulate')}
          className={`min-h-[44px] px-4 rounded-lg text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
            activeTab === 'simulate'
              ? 'bg-[#193C31] text-[#FFFFFF] shadow-sm'
              : 'text-[#586B60] hover:text-[#193C31] hover:bg-[#F4F3EC]'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" />
          <span>Simulate</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'inventory'}
          onClick={() => setActiveTab('inventory')}
          className={`min-h-[44px] px-4 rounded-lg text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
            activeTab === 'inventory'
              ? 'bg-[#193C31] text-[#FFFFFF] shadow-sm'
              : 'text-[#586B60] hover:text-[#193C31] hover:bg-[#F4F3EC]'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>Inventory ({bundle.appliances.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'scenarios'}
          onClick={() => setActiveTab('scenarios')}
          className={`min-h-[44px] px-4 rounded-lg text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
            activeTab === 'scenarios'
              ? 'bg-[#193C31] text-[#FFFFFF] shadow-sm'
              : 'text-[#586B60] hover:text-[#193C31] hover:bg-[#F4F3EC]'
          }`}
        >
          <BookmarkCheck className="w-4 h-4" />
          <span>Scenarios ({bundle.scenarios.length})</span>
        </button>
      </div>

      {/* TAB 1: SIMULATE */}
      {activeTab === 'simulate' && (
        <div className="space-y-6">
          {/* Active loaded scenario banner */}
          {loadedScenario && (
            <div className="rounded-[8px] bg-[#E2EBD6] border border-[#648575] px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
              <div className="space-y-0.5">
                <p className="font-semibold text-[#193C31]">
                  Loaded scenario: {loadedScenario.name}
                </p>
                <p className="text-[#586B60]">
                  {useLockedSnapshotAssumptions
                    ? 'Using locked historical tariff, emission factor, baseline bill, and appliance snapshots for exact reproducibility.'
                    : 'Re-evaluating with your current workspace tariff, emission factor, and live inventory values.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setUseLockedSnapshotAssumptions((v) => !v)}
                  className="min-h-[38px] px-3 rounded-[6px] bg-[#FFFFFF] border border-[#648575] text-[#193C31] font-medium hover:bg-[#F4F3EC]"
                >
                  {useLockedSnapshotAssumptions
                    ? 'Switch to current settings'
                    : 'Restore locked snapshot'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLoadedScenario(null);
                    setLoadedSnapshotRows(null);
                    setUseLockedSnapshotAssumptions(false);
                  }}
                  aria-label="Detach loaded scenario"
                  className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-[6px] text-[#193C31] hover:bg-[#D6E7BA]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Mode toggle: Single appliance vs Multi-appliance scenario */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-flex rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] p-1 self-start">
              <button
                type="button"
                onClick={() => setSimMode('single')}
                className={`min-h-[40px] px-3.5 rounded-[6px] text-xs sm:text-sm font-medium transition-colors ${
                  simMode === 'single'
                    ? 'bg-[#193C31] text-[#FFFFFF]'
                    : 'text-[#586B60] hover:text-[#193C31]'
                }`}
              >
                Single appliance
              </button>
              <button
                type="button"
                onClick={() => setSimMode('multi')}
                className={`min-h-[40px] px-3.5 rounded-[6px] text-xs sm:text-sm font-medium transition-colors ${
                  simMode === 'multi'
                    ? 'bg-[#193C31] text-[#FFFFFF]'
                    : 'text-[#586B60] hover:text-[#193C31]'
                }`}
              >
                Multi-appliance ({bundle.appliances.length})
              </button>
            </div>

            <p className="text-xs text-[#586B60]">
              Tariff basis:{' '}
              <span className="font-medium text-[#222925]">{simulation.costMethodLabel}</span>
            </p>
          </div>

          {/* Primary Simulation Card */}
          <section className="atlas-surface rounded-2xl p-6 sm:p-8 space-y-6">
            {/* SINGLE APPLIANCE CONTROLS */}
            {simMode === 'single' && (
              <>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#D8DED3] pb-4">
                  <div>
                    <h2 className="text-lg font-semibold text-[#222925]">
                      {singleDraft.name.trim() || 'Unnamed appliance'}
                    </h2>
                    <p className="text-xs text-[#586B60] mt-1 tabular-nums">
                      {singleDraft.quantity || '0'} units · {singleDraft.powerWatts || '0'} W each ·{' '}
                      {singleDraft.hoursPerDay || '0'} hrs/day · {singleDraft.daysPerMonth || '0'}{' '}
                      days/mo
                      {singleDraft.dutyCyclePercent !== '100'
                        ? ` · ${singleDraft.dutyCyclePercent}% duty`
                        : ''}
                      {parseNumberOrNaN(singleDraft.standbyWatts) > 0 &&
                      parseNumberOrNaN(singleDraft.standbyHoursPerDay) > 0
                        ? ` · ${singleDraft.standbyWatts} W × ${singleDraft.standbyHoursPerDay} h standby`
                        : ''}
                      {' · '}
                      {effectiveTariffSnapshot.tariffType === 'flat'
                        ? `₹${effectiveTariffSnapshot.flatRatePerKwh}/kWh`
                        : effectiveTariffSnapshot.name}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                    {canWrite && !singleIsInInventory && (
                      <button
                        type="button"
                        onClick={() => void handleAddQuickToInventory()}
                        className="min-h-[44px] px-3.5 rounded-[8px] bg-[#FFFFFF] border border-[#D8DED3] text-[#193C31] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#F4F3EC]"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add to inventory</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowAssumptions((prev) => !prev)}
                      aria-expanded={showAssumptions}
                      className="min-h-[44px] px-4 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3] text-[#193C31] text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#E2EBD6] transition-colors"
                    >
                      <span>Edit assumptions &amp; upgrades</span>
                      {showAssumptions ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {quickAddError && (
                  <p className="text-xs text-red-700" role="alert">
                    {quickAddError}
                  </p>
                )}

                {/* Interactive SVG hardware schematic & 24-hour daily cycle ring */}
                <ApplianceVisualStage
                  name={singleDraft.name.trim() || 'Appliance'}
                  category={singleDraft.category}
                  quantity={visQuantity}
                  powerWatts={visPowerW}
                  effectiveWatts={visEffW}
                  hoursPerDay={visHours}
                  optimizedHoursPerDay={visOptHours}
                  dutyCycle={visDuty}
                  standbyWatts={visStandbyW}
                  optimizedStandbyWatts={visOptStandbyW}
                  standbyHoursPerDay={visStandbyH}
                  optimizedStandbyHoursPerDay={visOptStandbyH}
                  reductionPercent={isSimulationValid ? simulation.reductionPercent : 0}
                />

                {/* Prominent primary runtime-reduction slider */}
                <div className="space-y-3 rounded-xl border border-[#D8DED3] bg-[#F4F3EC]/60 p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-4">
                    <label
                      htmlFor="auditor-reduction-slider"
                      className="text-sm font-medium text-[#222925]"
                    >
                      Daily unnecessary runtime reduction
                    </label>
                    <span className="font-mono text-base font-semibold text-[#193C31] tabular-nums">
                      {formatHours(singleSliderVal)} hrs / day
                    </span>
                  </div>

                  <input
                    id="auditor-reduction-slider"
                    type="range"
                    min={0}
                    max={maxSingleSlider}
                    step={0.25}
                    value={singleSliderVal}
                    onChange={(e) =>
                      updateSingleField('runtimeReductionHoursPerDay', e.target.value)
                    }
                    className="w-full atlas-slider"
                  />

                  <div className="flex justify-between text-xs text-[#586B60] tabular-nums">
                    <span>0 hrs/day</span>
                    <span>Max: {formatHours(maxSingleSlider)} hrs/day</span>
                  </div>
                  {singleFieldErrors.runtimeReductionHoursPerDay && (
                    <p className="text-xs text-red-700" role="alert">
                      {singleFieldErrors.runtimeReductionHoursPerDay}
                    </p>
                  )}
                </div>
              </>
            )}

            {/* MULTI-APPLIANCE CONTROLS */}
            {simMode === 'multi' && (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#D8DED3] pb-4">
                  <div>
                    <h2 className="text-lg font-semibold text-[#222925]">
                      Combined inventory scenario
                    </h2>
                    <p className="text-xs text-[#586B60] mt-1">
                      Toggle appliances and adjust runtime reductions, efficient replacements, or
                      standby reductions. Combined savings never double-count overlapping hours or
                      duty cycles.
                    </p>
                  </div>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('inventory')}
                      className="min-h-[44px] px-3.5 rounded-[8px] border border-[#D8DED3] bg-[#F4F3EC] text-[#193C31] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#E2EBD6] self-start sm:self-auto shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Manage inventory</span>
                    </button>
                  )}
                </div>

                {currentSnapshots.length === 0 ? (
                  <div className="p-8 rounded-[8px] border border-dashed border-[#D8DED3] bg-[#F4F3EC] text-center space-y-3">
                    <p className="text-sm font-medium text-[#222925]">
                      Your workspace appliance inventory is empty
                    </p>
                    <p className="text-xs text-[#586B60] max-w-md mx-auto">
                      Add starter presets or custom appliances in the Inventory tab to build
                      multi-appliance conservation scenarios.
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('inventory')}
                      className="min-h-[44px] px-4 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#222925]"
                    >
                      <Layers className="w-4 h-4" />
                      <span>Open appliance inventory</span>
                    </button>
                  </div>
                ) : (
                  <>
                    {isSimulationValid && simulation.baselineKwh > 0 && (
                      <MultiApplianceFlowDiagram
                        snapshots={currentSnapshots}
                        baselineKwh={simulation.baselineKwh}
                        optimizedKwh={simulation.optimizedKwh}
                        savedKwh={simulation.savedKwh}
                        itemResults={simulation.items}
                      />
                    )}
                    <div className="divide-y divide-[#D8DED3] border border-[#D8DED3] rounded-xl overflow-hidden">
                    {currentSnapshots.map((snap) => {
                      const itemResult = simulation.items.find(
                        (it) => it.applianceId === snap.applianceId
                      );
                      const rowErrors = simulation.errors.filter(
                        (e) => e.applianceId === snap.applianceId
                      );
                      const isExpanded = expandedRowId === snap.applianceId;
                      const invMatch = bundle.appliances.find((a) => a.id === snap.applianceId);
                      const presetHint =
                        invMatch?.sourcePresetKey
                          ? PRESET_BY_KEY[invMatch.sourcePresetKey]
                          : undefined;

                      return (
                        <div
                          key={snap.applianceId}
                          className={`p-4 space-y-3 ${
                            snap.enabled ? 'bg-[#FFFFFF]' : 'bg-[#F4F3EC]/50 opacity-75'
                          }`}
                        >
                          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                            <label className="flex items-start gap-3 cursor-pointer min-w-0">
                              <input
                                type="checkbox"
                                checked={snap.enabled}
                                onChange={(e) =>
                                  updateMultiIntervention(snap.applianceId, {
                                    enabled: e.target.checked,
                                  })
                                }
                                className="w-4 h-4 mt-1 accent-[#193C31] shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-[#222925] truncate">
                                  {snap.name}
                                </p>
                                <p className="text-xs text-[#586B60] tabular-nums">
                                  {snap.quantity} × {snap.powerWatts} W · {snap.hoursPerDay} h/d ·{' '}
                                  {snap.daysPerMonth} d/mo
                                  {snap.dutyCycle < 1
                                    ? ` · ${Math.round(snap.dutyCycle * 100)}% duty`
                                    : ''}
                                  {snap.standbyWatts > 0 && snap.standbyHoursPerDay > 0
                                    ? ` · ${snap.standbyWatts} W × ${snap.standbyHoursPerDay} h idle`
                                    : ''}
                                </p>
                              </div>
                            </label>

                            <div className="flex items-center justify-between md:justify-end gap-3 shrink-0">
                              <div className="text-left md:text-right tabular-nums">
                                <p className="text-xs text-[#586B60]">
                                  Base:{' '}
                                  {itemResult ? formatKwh(itemResult.baselineKwh) : '—'}
                                </p>
                                {snap.enabled && itemResult && itemResult.savedKwh > 0 && (
                                  <p className="text-xs font-semibold text-[#193C31]">
                                    −{formatKwh(itemResult.savedKwh)} (
                                    {formatPercent(itemResult.reductionPercent)})
                                  </p>
                                )}
                              </div>

                              <button
                                type="button"
                                disabled={!snap.enabled}
                                onClick={() =>
                                  setExpandedRowId(isExpanded ? null : snap.applianceId)
                                }
                                aria-expanded={isExpanded}
                                className="min-h-[44px] px-3 rounded-[6px] border border-[#D8DED3] bg-[#F4F3EC] text-xs font-medium text-[#193C31] inline-flex items-center gap-1 hover:bg-[#E2EBD6] disabled:opacity-40"
                              >
                                <span>Upgrades</span>
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </div>

                          {snap.enabled && snap.hoursPerDay > 0 && (
                            <div className="pl-7 space-y-1.5">
                              <div className="flex items-center justify-between text-xs">
                                <label
                                  htmlFor={`slider-${snap.applianceId}`}
                                  className="text-[#586B60]"
                                >
                                  Runtime reduction
                                </label>
                                <span className="font-medium text-[#193C31] tabular-nums">
                                  −{formatHours(snap.runtimeReductionHoursPerDay)} /{' '}
                                  {formatHours(snap.hoursPerDay)} hrs/day
                                </span>
                              </div>
                              <input
                                id={`slider-${snap.applianceId}`}
                                type="range"
                                min={0}
                                max={snap.hoursPerDay}
                                step={0.25}
                                value={Math.min(
                                  snap.runtimeReductionHoursPerDay,
                                  snap.hoursPerDay
                                )}
                                onChange={(e) =>
                                  updateMultiIntervention(snap.applianceId, {
                                    runtimeReductionHoursPerDay: Number(e.target.value),
                                  })
                                }
                                className="w-full atlas-slider"
                              />
                            </div>
                          )}

                          {/* Expandable replacement & standby controls per appliance */}
                          {snap.enabled && isExpanded && (
                            <div className="ml-7 mt-2 p-4 rounded-[8px] bg-[#F4F3EC] border border-[#D8DED3] space-y-3">
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <div className="space-y-1">
                                  <label
                                    htmlFor={`rep-w-${snap.applianceId}`}
                                    className="block text-xs font-medium text-[#222925]"
                                  >
                                    Replacement power (W)
                                  </label>
                                  <input
                                    id={`rep-w-${snap.applianceId}`}
                                    type="number"
                                    step="any"
                                    min={0}
                                    max={snap.powerWatts}
                                    placeholder={`Current: ${snap.powerWatts} W`}
                                    value={
                                      snap.replacementWatts === null
                                        ? ''
                                        : String(snap.replacementWatts)
                                    }
                                    onChange={(e) => {
                                      const raw = e.target.value.trim();
                                      updateMultiIntervention(snap.applianceId, {
                                        replacementWatts: raw === '' ? null : Number(raw),
                                      });
                                    }}
                                    className="w-full min-h-[44px] px-3 rounded-[6px] border border-[#D8DED3] bg-[#FFFFFF] text-xs text-[#222925] tabular-nums"
                                  />
                                  {presetHint?.suggestedReplacementWatts !== undefined &&
                                    presetHint.suggestedReplacementWatts < snap.powerWatts && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateMultiIntervention(snap.applianceId, {
                                            replacementWatts:
                                              presetHint.suggestedReplacementWatts!,
                                          })
                                        }
                                        className="text-[11px] font-medium text-[#193C31] underline hover:text-[#222925]"
                                      >
                                        Try {presetHint.suggestedReplacementLabel}
                                      </button>
                                    )}
                                </div>

                                <div className="space-y-1">
                                  <label
                                    htmlFor={`sby-h-${snap.applianceId}`}
                                    className="block text-xs font-medium text-[#222925]"
                                  >
                                    Standby hrs reduced / day
                                  </label>
                                  <input
                                    id={`sby-h-${snap.applianceId}`}
                                    type="number"
                                    step="0.25"
                                    min={0}
                                    max={snap.standbyHoursPerDay}
                                    disabled={snap.standbyHoursPerDay <= 0}
                                    value={String(snap.standbyReductionHoursPerDay)}
                                    onChange={(e) =>
                                      updateMultiIntervention(snap.applianceId, {
                                        standbyReductionHoursPerDay: Number(e.target.value || 0),
                                      })
                                    }
                                    className="w-full min-h-[44px] px-3 rounded-[6px] border border-[#D8DED3] bg-[#FFFFFF] text-xs text-[#222925] tabular-nums disabled:opacity-50"
                                  />
                                  <p className="text-[11px] text-[#586B60] tabular-nums">
                                    Baseline: {snap.standbyHoursPerDay} h/d
                                  </p>
                                </div>

                                <div className="space-y-1">
                                  <label
                                    htmlFor={`sby-w-${snap.applianceId}`}
                                    className="block text-xs font-medium text-[#222925]"
                                  >
                                    Replacement standby (W)
                                  </label>
                                  <input
                                    id={`sby-w-${snap.applianceId}`}
                                    type="number"
                                    step="any"
                                    min={0}
                                    max={snap.standbyWatts}
                                    disabled={snap.standbyWatts <= 0}
                                    placeholder={
                                      snap.standbyWatts > 0
                                        ? `Current: ${snap.standbyWatts} W`
                                        : 'No standby draw'
                                    }
                                    value={
                                      snap.replacementStandbyWatts === null
                                        ? ''
                                        : String(snap.replacementStandbyWatts)
                                    }
                                    onChange={(e) => {
                                      const raw = e.target.value.trim();
                                      updateMultiIntervention(snap.applianceId, {
                                        replacementStandbyWatts: raw === '' ? null : Number(raw),
                                      });
                                    }}
                                    className="w-full min-h-[44px] px-3 rounded-[6px] border border-[#D8DED3] bg-[#FFFFFF] text-xs text-[#222925] tabular-nums disabled:opacity-50"
                                  />
                                  {snap.standbyHoursPerDay > 0 && snap.standbyWatts > 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateMultiIntervention(snap.applianceId, {
                                          standbyReductionHoursPerDay: snap.standbyHoursPerDay,
                                          replacementStandbyWatts: null,
                                        })
                                      }
                                      className="text-[11px] font-medium text-[#193C31] underline hover:text-[#222925]"
                                    >
                                      Switch off completely at wall
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateMultiIntervention(snap.applianceId, {
                                      runtimeReductionHoursPerDay: 0,
                                      replacementWatts: null,
                                      standbyReductionHoursPerDay: 0,
                                      replacementStandbyWatts: null,
                                    })
                                  }
                                  className="text-xs font-medium text-[#586B60] hover:text-[#193C31] underline"
                                >
                                  Clear interventions for this appliance
                                </button>
                              </div>
                            </div>
                          )}

                          {rowErrors.length > 0 && (
                            <div className="pl-7 space-y-0.5" role="alert">
                              {rowErrors.map((err, i) => (
                                <p key={`${err.field}-${i}`} className="text-xs text-red-700">
                                  {err.message}
                                </p>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Prominent Potential Saving Highlight Band (Deep forest Energy Atlas 2.0 instrument) */}
            <div className="atlas-forest-panel relative overflow-hidden rounded-2xl p-5 sm:p-6 text-white">
              <TopographicBackdrop
                variant="dark"
                className="absolute inset-0 w-full h-full opacity-90"
              />
              <div className="relative z-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                <div>
                  <p className="text-xs font-medium text-[#D6E7BA]/85">
                    Potential energy reduction
                  </p>
                  <p className="font-mono text-2xl sm:text-[26px] font-semibold text-[#D6E7BA] mt-1 tabular-nums">
                    {isSimulationValid ? (
                      <AnimatedNumber
                        value={simulation.savedKwh}
                        format={(v) => formatKwh(v)}
                        durationMs={320}
                      />
                    ) : (
                      '—'
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-[#D6E7BA]/85">
                    Potential cost saving
                    {simulation.isSimplifiedEstimate ? ' (simplified)' : ''}
                  </p>
                  <p className="font-mono text-2xl sm:text-[26px] font-semibold text-white mt-1 tabular-nums">
                    {isSimulationValid ? (
                      <AnimatedNumber
                        value={simulation.savedCostInr}
                        format={(v) => formatInr(v)}
                        durationMs={320}
                      />
                    ) : (
                      '—'
                    )}
                  </p>
                  {isSimulationValid && simulation.savedKwh > 0 && (
                    <p className="text-[11px] text-white/70 tabular-nums mt-0.5">
                      Avg. ₹{simulation.effectiveSavingRatePerKwh.toFixed(2)}/kWh saved
                    </p>
                  )}
                </div>
                <div>
                  <p className="text-xs font-medium text-[#D6E7BA]/85">Relative reduction</p>
                  <p className="font-mono text-2xl sm:text-[26px] font-semibold text-[#D6E7BA] mt-1 tabular-nums">
                    {isSimulationValid ? (
                      <AnimatedNumber
                        value={simulation.reductionPercent}
                        format={(v) => formatPercent(v)}
                        durationMs={320}
                      />
                    ) : (
                      '—'
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-[#D6E7BA]/85">
                    Est. carbon saving ({effectiveEmissionSnapshot.provenanceStatus})
                  </p>
                  <p className="font-mono text-2xl sm:text-[26px] font-semibold text-white mt-1 tabular-nums">
                    {isSimulationValid ? (
                      <AnimatedNumber
                        value={simulation.savedEmissionsKgCo2e}
                        format={(v) => `${v.toFixed(1)} kg`}
                        durationMs={320}
                      />
                    ) : (
                      '—'
                    )}
                  </p>
                  <p className="text-[11px] text-white/70 tabular-nums mt-0.5">
                    CO₂e at {effectiveEmissionSnapshot.valueKgCo2ePerKwh} kg/kWh
                  </p>
                </div>
              </div>
            </div>

            {/* Before vs After comparison cards + GPU spring progress bars */}
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 sm:p-5 rounded-xl bg-[#F4F3EC] border border-[#D8DED3] space-y-1">
                  <p className="text-xs font-medium uppercase tracking-wider text-[#586B60]">
                    Before (estimated baseline)
                  </p>
                  <p className="font-mono text-xl font-semibold text-[#222925] tabular-nums">
                    {isSimulationValid ? (
                      <AnimatedNumber
                        value={simulation.baselineKwh}
                        format={(v) => formatKwh(v)}
                        durationMs={320}
                      />
                    ) : (
                      '—'
                    )}
                  </p>
                  {isSimulationValid && simulation.standbyBaselineKwh > 0 && (
                    <p className="text-xs text-[#586B60] tabular-nums">
                      Active {formatKwh(simulation.activeBaselineKwh)} · Standby{' '}
                      {formatKwh(simulation.standbyBaselineKwh)}
                    </p>
                  )}
                  <p className="text-sm text-[#586B60] tabular-nums">
                    {simulation.costMethod === 'progressive_full_bill' &&
                    simulation.wholeBillBaselineInr !== null
                      ? `Full est. bill (${formatKwh(simulation.wholeBillBaselineKwh ?? 0)}): ${formatInr(simulation.wholeBillBaselineInr)}`
                      : `Estimated cost: ${isSimulationValid ? formatInr(simulation.baselineCostInr) : '—'}`}
                  </p>
                </div>

                <div className="p-4 sm:p-5 rounded-xl bg-[#FFFFFF] border border-[#648575] space-y-1 shadow-atlas">
                  <p className="text-xs font-medium uppercase tracking-wider text-[#648575]">
                    After (simulated optimized)
                  </p>
                  <p className="font-mono text-xl font-semibold text-[#193C31] tabular-nums">
                    {isSimulationValid ? (
                      <AnimatedNumber
                        value={simulation.optimizedKwh}
                        format={(v) => formatKwh(v)}
                        durationMs={320}
                      />
                    ) : (
                      '—'
                    )}
                  </p>
                  {isSimulationValid && simulation.standbyBaselineKwh > 0 && (
                    <p className="text-xs text-[#586B60] tabular-nums">
                      Active {formatKwh(simulation.activeOptimizedKwh)} · Standby{' '}
                      {formatKwh(simulation.standbyOptimizedKwh)}
                    </p>
                  )}
                  <p className="text-sm text-[#586B60] tabular-nums">
                    {simulation.costMethod === 'progressive_full_bill' &&
                    simulation.wholeBillOptimizedInr !== null
                      ? `Full est. bill (${formatKwh(simulation.wholeBillOptimizedKwh ?? 0)}): ${formatInr(simulation.wholeBillOptimizedInr)}`
                      : `Estimated cost: ${isSimulationValid ? formatInr(simulation.optimizedCostInr) : '—'}`}
                  </p>
                </div>
              </div>

              {isSimulationValid && simulation.baselineKwh > 0 && (
                <div className="p-4 sm:p-5 rounded-xl border border-[#D8DED3] bg-[#F4F3EC]/55 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#586B60]">
                    <span className="font-medium text-[#222925]">
                      Baseline vs. optimized load (monthly kWh)
                    </span>
                    <span className="font-mono tabular-nums text-[#193C31] font-medium">
                      Simulated reduction: {formatKwh(simulation.savedKwh)} (
                      {formatPercent(simulation.reductionPercent)})
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-[#586B60] tabular-nums">
                        <span>Before (baseline)</span>
                        <span className="font-mono font-medium text-[#222925]">
                          {formatKwh(simulation.baselineKwh)}
                        </span>
                      </div>
                      <SpringProgressBar
                        percent={baselineBarPct}
                        trackClassName="bg-[#E2EBD6]"
                        fillClassName="bg-[#648575]"
                        heightClassName="h-2.5"
                        ariaLabel={`Baseline load ${formatKwh(simulation.baselineKwh)}`}
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-[#586B60] tabular-nums">
                        <span>After (optimized)</span>
                        <span className="font-mono font-medium text-[#193C31]">
                          {formatKwh(simulation.optimizedKwh)}
                        </span>
                      </div>
                      <SpringProgressBar
                        percent={optimizedBarPct}
                        trackClassName="bg-[#E2EBD6]"
                        fillClassName="bg-[#193C31]"
                        heightClassName="h-2.5"
                        ariaLabel={`Optimized load ${formatKwh(simulation.optimizedKwh)}`}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Non-overlapping sequential savings attribution when combining interventions */}
              {showAttribution && (
                <div className="p-4 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#193C31]">
                      Non-overlapping savings breakdown
                    </span>
                    <span className="text-[#586B60] tabular-nums">
                      Total: {formatKwh(simulation.savedKwh)}
                    </span>
                  </div>
                  <svg
                    viewBox="0 0 400 12"
                    className="w-full h-3 block rounded-[3px]"
                    role="img"
                    aria-label="Savings attribution across runtime reduction, efficient replacement, and standby reduction"
                  >
                    <rect x={0} y={0} width={runtimeAttrW} height={12} fill="#193C31" />
                    <rect
                      x={runtimeAttrW}
                      y={0}
                      width={replacementAttrW}
                      height={12}
                      fill="#648575"
                    />
                    <rect
                      x={runtimeAttrW + replacementAttrW}
                      y={0}
                      width={standbyAttrW}
                      height={12}
                      fill="#D6E7BA"
                    />
                  </svg>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-[#586B60] tabular-nums">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 bg-[#193C31] inline-block rounded-[2px]" />
                      Runtime reduction: {formatKwh(simulation.attributedRuntimeSavingKwh)}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 bg-[#648575] inline-block rounded-[2px]" />
                      Efficient replacement (remaining hours):{' '}
                      {formatKwh(simulation.attributedReplacementSavingKwh)}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 bg-[#D6E7BA] border border-[#648575] inline-block rounded-[2px]" />
                      Standby reduction: {formatKwh(simulation.attributedStandbySavingKwh)}
                    </span>
                  </div>
                  {simulation.interactionOverlapKwh > 0.001 && (
                    <p className="text-[11px] text-[#586B60] flex items-start gap-1.5 pt-1 border-t border-[#D8DED3]">
                      <Info className="w-3.5 h-3.5 text-[#648575] shrink-0 mt-0.5" />
                      <span>
                        Prevented {formatKwh(simulation.interactionOverlapKwh)} of double-counting:
                        wattage upgrades apply only to the hours the appliance still runs after
                        runtime reduction.
                      </span>
                    </p>
                  )}
                </div>
              )}

              {/* Progressive tariff transparency callout */}
              {effectiveTariffSnapshot.tariffType === 'progressive_slab' && (
                <div
                  className={`p-3.5 rounded-[8px] border text-xs flex items-start gap-2.5 ${
                    simulation.isSimplifiedEstimate
                      ? 'bg-amber-50 border-amber-200 text-amber-950'
                      : 'bg-[#F4F3EC] border-[#D8DED3] text-[#222925]'
                  }`}
                >
                  {simulation.isSimplifiedEstimate ? (
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  ) : (
                    <Info className="w-4 h-4 text-[#193C31] shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-0.5">
                    <p className="font-semibold">{simulation.costMethodLabel}</p>
                    <p className="text-[11px] opacity-90">{simulation.costMethodNote}</p>
                  </div>
                </div>
              )}
            </div>

            {/* EXPANDABLE ASSUMPTIONS & UPGRADES DRAWER (Single-appliance mode) */}
            {simMode === 'single' && showAssumptions && (
              <div className="border-t border-[#D8DED3] pt-6 space-y-6">
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-[#193C31]">
                    Baseline appliance assumptions
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    <div className="space-y-1.5 sm:col-span-2 lg:col-span-1">
                      <label
                        htmlFor="input-name"
                        className="block text-xs font-medium text-[#222925]"
                      >
                        Appliance name
                      </label>
                      <input
                        id="input-name"
                        type="text"
                        maxLength={120}
                        value={singleDraft.name}
                        onChange={(e) => updateSingleField('name', e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925]"
                      />
                      {singleFieldErrors.name && (
                        <p className="text-xs text-red-700" role="alert">
                          {singleFieldErrors.name}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="input-category"
                        className="block text-xs font-medium text-[#222925]"
                      >
                        Category
                      </label>
                      <select
                        id="input-category"
                        value={singleDraft.category}
                        onChange={(e) => updateSingleField('category', e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925]"
                      >
                        {CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {APPLIANCE_CATEGORY_LABELS[cat]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="input-quantity"
                        className="block text-xs font-medium text-[#222925]"
                      >
                        Quantity (units)
                      </label>
                      <input
                        id="input-quantity"
                        type="number"
                        step={1}
                        min={0}
                        value={singleDraft.quantity}
                        onChange={(e) => updateSingleField('quantity', e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                      />
                      {singleFieldErrors.quantity && (
                        <p className="text-xs text-red-700" role="alert">
                          {singleFieldErrors.quantity}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="input-power"
                        className="block text-xs font-medium text-[#222925]"
                      >
                        Active power (W / unit)
                      </label>
                      <input
                        id="input-power"
                        type="number"
                        step="any"
                        min={0}
                        value={singleDraft.powerWatts}
                        onChange={(e) => updateSingleField('powerWatts', e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                      />
                      {singleFieldErrors.powerWatts && (
                        <p className="text-xs text-red-700" role="alert">
                          {singleFieldErrors.powerWatts}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="input-hours"
                        className="block text-xs font-medium text-[#222925]"
                      >
                        Operating hours / day (0–24)
                      </label>
                      <input
                        id="input-hours"
                        type="number"
                        step="0.25"
                        min={0}
                        max={24}
                        value={singleDraft.hoursPerDay}
                        onChange={(e) => updateSingleField('hoursPerDay', e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                      />
                      {singleFieldErrors.hoursPerDay && (
                        <p className="text-xs text-red-700" role="alert">
                          {singleFieldErrors.hoursPerDay}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="input-days"
                        className="block text-xs font-medium text-[#222925]"
                      >
                        Operating days / month (0–31)
                      </label>
                      <input
                        id="input-days"
                        type="number"
                        step={1}
                        min={0}
                        max={31}
                        value={singleDraft.daysPerMonth}
                        onChange={(e) => updateSingleField('daysPerMonth', e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                      />
                      {singleFieldErrors.daysPerMonth && (
                        <p className="text-xs text-red-700" role="alert">
                          {singleFieldErrors.daysPerMonth}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="input-duty"
                        className="block text-xs font-medium text-[#222925]"
                      >
                        Duty cycle (% active only)
                      </label>
                      <input
                        id="input-duty"
                        type="number"
                        step={1}
                        min={1}
                        max={100}
                        value={singleDraft.dutyCyclePercent}
                        onChange={(e) => updateSingleField('dutyCyclePercent', e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                      />
                      {singleFieldErrors.dutyCycle && (
                        <p className="text-xs text-red-700" role="alert">
                          {singleFieldErrors.dutyCycle}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="input-standby-w"
                        className="block text-xs font-medium text-[#222925]"
                      >
                        Standby power (W / unit)
                      </label>
                      <input
                        id="input-standby-w"
                        type="number"
                        step="any"
                        min={0}
                        value={singleDraft.standbyWatts}
                        onChange={(e) => updateSingleField('standbyWatts', e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                      />
                      {singleFieldErrors.standbyWatts && (
                        <p className="text-xs text-red-700" role="alert">
                          {singleFieldErrors.standbyWatts}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="input-standby-h"
                        className="block text-xs font-medium text-[#222925]"
                      >
                        Standby hrs / day (max {singleRemainingDailyHours})
                      </label>
                      <input
                        id="input-standby-h"
                        type="number"
                        step="0.25"
                        min={0}
                        max={singleRemainingDailyHours}
                        value={singleDraft.standbyHoursPerDay}
                        onChange={(e) => updateSingleField('standbyHoursPerDay', e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                      />
                      {singleFieldErrors.standbyHoursPerDay && (
                        <p className="text-xs text-red-700" role="alert">
                          {singleFieldErrors.standbyHoursPerDay}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Combined intervention fields: replacement wattage & standby reduction */}
                <div className="border-t border-[#D8DED3] pt-5 space-y-3">
                  <h3 className="text-sm font-semibold text-[#193C31]">
                    Additional interventions (combined without double-counting)
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="input-rep-watts"
                        className="block text-xs font-medium text-[#222925]"
                      >
                        Efficient replacement wattage (W)
                      </label>
                      <input
                        id="input-rep-watts"
                        type="number"
                        step="any"
                        min={0}
                        placeholder="Leave blank for no upgrade"
                        value={singleDraft.replacementWatts}
                        onChange={(e) => updateSingleField('replacementWatts', e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                      />
                      {singlePresetSuggestion?.suggestedReplacementWatts !== undefined && (
                        <button
                          type="button"
                          onClick={() =>
                            updateSingleField(
                              'replacementWatts',
                              String(singlePresetSuggestion.suggestedReplacementWatts)
                            )
                          }
                          className="text-[11px] font-medium text-[#193C31] underline hover:text-[#222925]"
                        >
                          Use {singlePresetSuggestion.suggestedReplacementLabel}
                        </button>
                      )}
                      {singleFieldErrors.replacementWatts && (
                        <p className="text-xs text-red-700" role="alert">
                          {singleFieldErrors.replacementWatts}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="input-sby-red-h"
                        className="block text-xs font-medium text-[#222925]"
                      >
                        Standby hrs reduced / day
                      </label>
                      <input
                        id="input-sby-red-h"
                        type="number"
                        step="0.25"
                        min={0}
                        max={24}
                        value={singleDraft.standbyReductionHoursPerDay}
                        onChange={(e) =>
                          updateSingleField('standbyReductionHoursPerDay', e.target.value)
                        }
                        className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                      />
                      {singleFieldErrors.standbyReductionHoursPerDay && (
                        <p className="text-xs text-red-700" role="alert">
                          {singleFieldErrors.standbyReductionHoursPerDay}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="input-rep-sby-w"
                        className="block text-xs font-medium text-[#222925]"
                      >
                        Replacement standby power (W)
                      </label>
                      <input
                        id="input-rep-sby-w"
                        type="number"
                        step="any"
                        min={0}
                        placeholder="Leave blank if unchanged"
                        value={singleDraft.replacementStandbyWatts}
                        onChange={(e) =>
                          updateSingleField('replacementStandbyWatts', e.target.value)
                        }
                        className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                      />
                      {singleFieldErrors.replacementStandbyWatts && (
                        <p className="text-xs text-red-700" role="alert">
                          {singleFieldErrors.replacementStandbyWatts}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Tariff selection */}
                {!(loadedScenario && useLockedSnapshotAssumptions) && (
                  <div className="border-t border-[#D8DED3] pt-5 space-y-3">
                    <h3 className="text-sm font-semibold text-[#193C31]">Tariff rate basis</h3>
                    <div className="flex flex-col sm:flex-row sm:items-end gap-4">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => updateSingleField('useWorkspaceTariff', false)}
                          className={`min-h-[44px] px-3.5 rounded-[8px] text-xs font-medium border ${
                            !singleDraft.useWorkspaceTariff
                              ? 'bg-[#193C31] text-[#FFFFFF] border-[#193C31]'
                              : 'bg-[#F4F3EC] text-[#222925] border-[#D8DED3]'
                          }`}
                        >
                          Quick custom flat rate
                        </button>
                        <button
                          type="button"
                          onClick={() => updateSingleField('useWorkspaceTariff', true)}
                          className={`min-h-[44px] px-3.5 rounded-[8px] text-xs font-medium border ${
                            singleDraft.useWorkspaceTariff
                              ? 'bg-[#193C31] text-[#FFFFFF] border-[#193C31]'
                              : 'bg-[#F4F3EC] text-[#222925] border-[#D8DED3]'
                          }`}
                        >
                          Active workspace tariff ({bundle.tariff.tariffType === 'flat' ? `₹${bundle.tariff.flatRatePerKwh}/kWh` : 'Progressive slabs'})
                        </button>
                      </div>

                      {!singleDraft.useWorkspaceTariff && (
                        <div className="space-y-1.5 sm:w-48">
                          <label
                            htmlFor="input-rate"
                            className="block text-xs font-medium text-[#222925]"
                          >
                            Electricity rate (₹/kWh)
                          </label>
                          <input
                            id="input-rate"
                            type="number"
                            step="0.1"
                            min={0}
                            value={singleDraft.customFlatRate}
                            onChange={(e) => updateSingleField('customFlatRate', e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-sm text-[#222925] tabular-nums"
                          />
                          {customRateError && (
                            <p className="text-xs text-red-700" role="alert">
                              {customRateError}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {!isSimulationValid && (
              <p className="text-xs text-red-700" role="alert">
                {customRateError ??
                  'Please correct the highlighted assumption or intervention values to calculate savings.'}
              </p>
            )}

            {/* Progressive disclosure: Scientific formula inspection & optional AI explanation */}
            <div className="flex flex-wrap items-center gap-2.5 border-t border-[#D8DED3] pt-4">
              <button
                type="button"
                onClick={() => setShowFormula((v) => !v)}
                aria-expanded={showFormula}
                className="min-h-[44px] px-3.5 rounded-lg border border-[#D8DED3] bg-[#F4F3EC]/70 text-xs font-medium text-[#193C31] inline-flex items-center gap-2 hover:bg-[#E2EBD6] transition-colors whitespace-nowrap"
              >
                <Calculator className="w-3.5 h-3.5 text-[#648575]" />
                <span>{showFormula ? 'Hide live formula' : 'Inspect formula'}</span>
                {showFormula ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>

              {onNavigate && (
                <button
                  type="button"
                  onClick={() => setShowAuditAi((v) => !v)}
                  aria-expanded={showAuditAi}
                  className="min-h-[44px] px-3.5 rounded-lg border border-[#D8DED3] bg-[#FFFFFF] text-xs font-medium text-[#193C31] inline-flex items-center gap-2 hover:bg-[#E2EBD6] transition-colors whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#648575]" />
                  <span>{showAuditAi ? 'Hide AI explanation' : 'Explain results with AI'}</span>
                  {showAuditAi ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
            </div>

            <AnimatePresence initial={false}>
              {showFormula && isSimulationValid && (
                <m.div
                  key="formula-drawer"
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.22, ease: ATLAS_EASE }}
                  className="rounded-xl border border-[#D8DED3] bg-[#F4F3EC]/80 p-4 sm:p-5 space-y-2.5 text-xs text-[#222925]"
                >
                  <p className="font-semibold text-[#193C31]">
                    Deterministic equation (exact, unrounded intermediate math)
                  </p>
                  {simMode === 'single' ? (
                    <div className="space-y-1.5 font-mono text-[11px] sm:text-xs bg-white border border-[#D8DED3] rounded-lg p-3 overflow-x-auto tabular-nums">
                      <p>
                        Baseline active = ({visQuantity} × {visPowerW} W × {formatHours(visHours)}{' '}
                        h × {visDays} d × {visDuty.toFixed(2)}) ÷ 1000 ={' '}
                        <strong className="text-[#193C31]">
                          {formatKwh(simulation.activeBaselineKwh)}
                        </strong>
                      </p>
                      <p>
                        Optimized active = ({visQuantity} × {visEffW} W ×{' '}
                        {formatHours(visOptHours)} h × {visDays} d × {visDuty.toFixed(2)}) ÷ 1000 ={' '}
                        <strong className="text-[#193C31]">
                          {formatKwh(simulation.activeOptimizedKwh)}
                        </strong>
                      </p>
                      {simulation.standbyBaselineKwh > 0 && (
                        <p>
                          Standby: {formatKwh(simulation.standbyBaselineKwh)} →{' '}
                          {formatKwh(simulation.standbyOptimizedKwh)}
                        </p>
                      )}
                      <p className="text-[#193C31] pt-1 border-t border-[#D8DED3]">
                        Saved = {formatKwh(simulation.baselineKwh)} −{' '}
                        {formatKwh(simulation.optimizedKwh)} ={' '}
                        <strong>{formatKwh(simulation.savedKwh)}</strong> (
                        {formatPercent(simulation.reductionPercent)}) · CO₂e ={' '}
                        {simulation.savedKwh.toFixed(2)} ×{' '}
                        {effectiveEmissionSnapshot.valueKgCo2ePerKwh} ={' '}
                        <strong>{simulation.savedEmissionsKgCo2e.toFixed(1)} kg</strong>
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1 font-mono text-[11px] sm:text-xs bg-white border border-[#D8DED3] rounded-lg p-3 overflow-x-auto tabular-nums">
                      <p>
                        Sum across {simulation.enabledCount} enabled appliance
                        {simulation.enabledCount === 1 ? '' : 's'}:{' '}
                        {formatKwh(simulation.baselineKwh)} − {formatKwh(simulation.optimizedKwh)} ={' '}
                        <strong className="text-[#193C31]">{formatKwh(simulation.savedKwh)}</strong>
                      </p>
                      <p>
                        Sequential attribution avoids double-counting: runtime reduction first,
                        efficient replacement on remaining active hours only, then standby delta.
                      </p>
                    </div>
                  )}
                </m.div>
              )}
            </AnimatePresence>

            <AnimatePresence initial={false}>
              {showAuditAi && onNavigate && (
                <m.div
                  key="audit-ai-drawer"
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.22, ease: ATLAS_EASE }}
                >
                  <AiAssistantPanel
                    onNavigate={onNavigate}
                    compact
                    availableTasks={['explain_audit', 'conservation_plan']}
                    titleOverride="Optional AI audit explanation"
                    subtitleOverride="Interprets your saved workspace scenarios and appliance inventory on demand without altering any calculation."
                  />
                </m.div>
              )}
            </AnimatePresence>

            {/* Clear provenance footer distinguishing recorded vs estimated vs simulated */}
            <p className="text-xs text-[#586B60] border-t border-[#D8DED3] pt-4">
              <strong className="font-medium text-[#222925]">Distinction of figures:</strong>{' '}
              Appliance baselines are unmetered estimates calculated from your wattage, schedule,
              duty cycle, and standby inputs. Simulated savings are deterministic mathematical
              projections—not measured or verified reductions. Recorded usage comes solely from
              electricity bills entered under Energy Analysis.
            </p>
          </section>
        </div>
      )}

      {/* TAB 2: INVENTORY */}
      {activeTab === 'inventory' && (
        <ApplianceInventoryPanel
          siteType={bundle.site.siteType}
          appliances={bundle.appliances}
          workspaceBaseline={activeWorkspaceBaseline}
          canWrite={canWrite}
          isDemoPreview={isDemoPreview}
          onOpenCreate={() =>
            setApplianceDialog({ open: true, mode: 'create', appliance: null })
          }
          onOpenEdit={(appliance) =>
            setApplianceDialog({ open: true, mode: 'edit', appliance })
          }
          onDelete={handleDeleteAppliance}
          onAddPreset={handleAddPreset}
          onSimulateAppliance={(appliance) => {
            setLoadedScenario(null);
            setLoadedSnapshotRows(null);
            setUseLockedSnapshotAssumptions(false);
            setSingleDraft(draftFromAppliance(appliance, bundle.tariff.flatRatePerKwh));
            setSimMode('single');
            setShowAssumptions(false);
            setActiveTab('simulate');
          }}
          onSimulateAll={() => {
            setLoadedScenario(null);
            setLoadedSnapshotRows(null);
            setUseLockedSnapshotAssumptions(false);
            setInterventions((prev) => {
              const next = { ...prev };
              for (const app of bundle.appliances) {
                next[app.id] = {
                  ...(next[app.id] ?? emptyIntervention(app.id, true)),
                  enabled: true,
                };
              }
              return next;
            });
            setSimMode('multi');
            setActiveTab('simulate');
          }}
        />
      )}

      {/* TAB 3: SAVED SCENARIOS */}
      {activeTab === 'scenarios' && (
        <SavedScenariosPanel
          scenarios={bundle.scenarios}
          activeTariff={bundle.tariff}
          activeEmissionFactor={bundle.emissionFactor}
          canWrite={canWrite}
          isDemoPreview={isDemoPreview}
          onLoadScenario={handleLoadScenario}
          onDuplicateScenario={handleDuplicateScenario}
          onDeleteScenario={handleDeleteScenario}
        />
      )}

      {/* Modals */}
      <ApplianceDialog
        open={applianceDialog.open}
        mode={applianceDialog.mode}
        initialAppliance={applianceDialog.appliance}
        defaultDaysPerMonth={defaultDaysPerMonth}
        isDemoPreview={isDemoPreview}
        onClose={() => setApplianceDialog({ open: false, mode: 'create', appliance: null })}
        onSave={handleSaveApplianceDialog}
      />

      <SaveScenarioDialog
        open={saveDialogOpen}
        editingScenario={loadedScenario}
        simulation={simulation}
        tariffSnapshot={effectiveTariffSnapshot}
        emissionFactorSnapshot={effectiveEmissionSnapshot}
        workspaceBaselineSnapshot={effectiveBaselineSnapshot}
        enabledApplianceCount={simulation.enabledCount}
        isDemoPreview={isDemoPreview}
        onClose={() => setSaveDialogOpen(false)}
        onConfirm={handleSaveScenarioConfirm}
      />
    </div>
  );
};
