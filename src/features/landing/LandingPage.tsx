import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Home,
  School,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import { ApplianceVisualStage } from '../../components/ApplianceVisualLab';
import {
  AnimatedNumber,
  ATLAS_EASE,
  ATLAS_SPRING,
  AtlasReveal,
  TopographicBackdrop,
} from '../../components/MotionPrimitives';
import { createInitialDemoBundle, DEFAULT_FAN_SIMULATION } from '../../data/demo';
import { evaluateRecordAnomaly } from '../../engine/anomaly';
import {
  calculateApplianceConsumption,
  formatInr,
  formatKwh,
  formatPercent,
} from '../../engine/consumption';
import { formatPeriodLabel, sortRecordsChronologically } from '../../engine/normalization';
import type { ApplianceCategory, WorkspaceMode } from '../../types/energy';

interface LandingPageProps {
  mode: WorkspaceMode;
  isSignedIn: boolean;
  onEnterDemo: (route: 'overview' | 'auditor', mode: WorkspaceMode) => void;
  onOpenAuth: () => void;
  onOpenWorkspace: () => void;
}

interface PreviewPreset {
  id: 'school_fans' | 'home_ac';
  label: string;
  targetMode: WorkspaceMode;
  name: string;
  category: ApplianceCategory;
  quantity: number;
  powerWatts: number;
  hoursPerDay: number;
  daysPerMonth: number;
  dutyCycle: number;
  ratePerKwh: number;
  defaultReduction: number;
  caption: string;
}

const PREVIEW_PRESETS: PreviewPreset[] = [
  {
    id: 'school_fans',
    label: 'School fans',
    targetMode: 'school',
    name: DEFAULT_FAN_SIMULATION.name,
    category: 'cooling',
    quantity: DEFAULT_FAN_SIMULATION.quantity,
    powerWatts: DEFAULT_FAN_SIMULATION.powerWatts,
    hoursPerDay: DEFAULT_FAN_SIMULATION.hoursPerDay,
    daysPerMonth: DEFAULT_FAN_SIMULATION.daysPerMonth,
    dutyCycle: 1,
    ratePerKwh: DEFAULT_FAN_SIMULATION.ratePerKwh,
    defaultReduction: DEFAULT_FAN_SIMULATION.reductionHoursPerDay ?? 1.5,
    caption: '40 units · 60 W each · 22 working days/mo',
  },
  {
    id: 'home_ac',
    label: 'Home AC',
    targetMode: 'household',
    name: 'Split air conditioner (1.5 ton)',
    category: 'cooling',
    quantity: 1,
    powerWatts: 1500,
    hoursPerDay: 8,
    daysPerMonth: 30,
    dutyCycle: 0.7,
    ratePerKwh: 7,
    defaultReduction: 1.5,
    caption: '1 unit · 1,500 W · 70% compressor duty · 30 days/mo',
  },
];

const EDITORIAL_STEPS = [
  {
    number: '01',
    title: 'Record real electricity bills',
    body: 'Enter monthly utility statements manually or import a CSV. WattWise normalizes uneven billing periods into exact daily kWh/day intensities—without smart meters or sensors.',
  },
  {
    number: '02',
    title: 'Explore unusual changes',
    body: 'Compare each bill against its preceding median using Median Absolute Deviation (MAD) so genuine anomalies stand out calmly from ordinary seasonal swings.',
  },
  {
    number: '03',
    title: 'Simulate in the energy lab',
    body: 'Adjust runtime, efficient replacements, and standby loads without double-counting overlapping hours. Save reproducible scenarios with locked tariff snapshots.',
  },
  {
    number: '04',
    title: 'Verify with future bills',
    body: 'Turn evidence-backed recommendations into tracked conservation actions while keeping modeled savings strictly distinct from observed utility reductions.',
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({
  mode,
  isSignedIn,
  onEnterDemo,
  onOpenAuth,
  onOpenWorkspace,
}) => {
  const prefersReduced = useReducedMotion();
  const [presetId, setPresetId] = useState<'school_fans' | 'home_ac'>('school_fans');
  const [reductionHours, setReductionHours] = useState<number>(
    DEFAULT_FAN_SIMULATION.reductionHoursPerDay ?? 1.5
  );
  const [showModeSelector, setShowModeSelector] = useState(false);
  const [bentoMode, setBentoMode] = useState<WorkspaceMode>('school');
  const [hoveredBarId, setHoveredBarId] = useState<string | null>(null);

  const activePreset =
    PREVIEW_PRESETS.find((p) => p.id === presetId) ?? PREVIEW_PRESETS[0];

  const handleSwitchPreset = (nextId: 'school_fans' | 'home_ac') => {
    const found = PREVIEW_PRESETS.find((p) => p.id === nextId);
    if (!found) return;
    setPresetId(nextId);
    setReductionHours(found.defaultReduction);
  };

  // Authoritative deterministic calculation (exact P0 math for school fans)
  const previewResult = useMemo(() => {
    const raw = calculateApplianceConsumption({
      name: activePreset.name,
      quantity: activePreset.quantity,
      powerWatts: activePreset.powerWatts * activePreset.dutyCycle,
      hoursPerDay: activePreset.hoursPerDay,
      daysPerMonth: activePreset.daysPerMonth,
      ratePerKwh: activePreset.ratePerKwh,
      reductionHoursPerDay: reductionHours,
    });
    return raw;
  }, [activePreset, reductionHours]);

  // Real synthetic demo series for the interactive analytics preview card
  const demoBundles = useMemo(() => {
    const school = createInitialDemoBundle('school');
    const household = createInitialDemoBundle('household');
    return { school, household };
  }, []);

  const activeBentoRecords = useMemo(() => {
    const bundle = demoBundles[bentoMode];
    const asc = sortRecordsChronologically(bundle.records, 'asc').slice(-6);
    const maxKwh = Math.max(1, ...asc.map((r) => r.consumptionKwh));
    return asc.map((rec) => {
      const ev = evaluateRecordAnomaly(rec, bundle.records);
      return {
        id: rec.id,
        shortLabel: formatPeriodLabel(rec.periodStart, rec.periodEnd, 'short'),
        fullLabel: formatPeriodLabel(rec.periodStart, rec.periodEnd, 'long'),
        kwh: rec.consumptionKwh,
        ratio: rec.consumptionKwh / maxKwh,
        flagged:
          ev.classification === 'higher_than_expected' ||
          ev.classification === 'lower_than_expected',
        classification: ev.classification,
        deviationPercent: ev.deviationPercent,
      };
    });
  }, [demoBundles, bentoMode]);

  const activeBar =
    activeBentoRecords.find((b) => b.id === hoveredBarId) ??
    activeBentoRecords.find((b) => b.flagged) ??
    activeBentoRecords[activeBentoRecords.length - 1];

  const optimizedHours = Math.max(0, activePreset.hoursPerDay - reductionHours);
  const illustrativeCo2Saved = previewResult.savedKwh * 0.727;

  return (
    <div className="min-h-screen text-[#222925] relative overflow-x-clip">
      {/* Strict 3-zone sticky glassmorphic Top Bar */}
      <header className="sticky top-0 z-40 bg-[#F4F3EC]/82 backdrop-blur-md border-b border-[#D8DED3]/80">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <a
            href="#top"
            className="font-display text-2xl font-semibold tracking-tight text-[#193C31] whitespace-nowrap shrink-0"
          >
            WattWise
          </a>

          {/* Zone 2: 4 concise single-line text nav links */}
          <nav
            aria-label="Landing navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#586B60]"
          >
            <a
              href="#live-lab"
              className="hover:text-[#193C31] transition-colors whitespace-nowrap shrink-0 underline-offset-8 hover:underline"
            >
              Live lab
            </a>
            <a
              href="#capabilities"
              className="hover:text-[#193C31] transition-colors whitespace-nowrap shrink-0 underline-offset-8 hover:underline"
            >
              Capabilities
            </a>
            <a
              href="#how-it-works"
              className="hover:text-[#193C31] transition-colors whitespace-nowrap shrink-0 underline-offset-8 hover:underline"
            >
              How it works
            </a>
            <a
              href="#demos"
              className="hover:text-[#193C31] transition-colors whitespace-nowrap shrink-0 underline-offset-8 hover:underline"
            >
              Demos
            </a>
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={isSignedIn ? onOpenWorkspace : onOpenAuth}
              className="min-h-[44px] px-5 rounded-xl bg-[#193C31] text-[#FFFFFF] text-sm font-medium hover:bg-[#112A22] transition-all duration-150 active:scale-[0.985] shadow-sm whitespace-nowrap shrink-0"
            >
              {isSignedIn ? 'Open workspace' : 'Sign in'}
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="relative">
        {/* HERO SECTION — Atmospheric editorial split */}
        <section className="relative overflow-hidden border-b border-[#D8DED3]/80">
          <TopographicBackdrop
            variant="light"
            className="absolute inset-0 w-full h-full opacity-90"
          />

          <div className="relative max-w-6xl mx-auto px-4 sm:px-8 pt-10 pb-16 sm:pt-16 sm:pb-24">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
              {/* Left editorial column */}
              <AtlasReveal immediate className="lg:col-span-6 space-y-6">
                <p className="text-xs sm:text-sm font-medium text-[#648575]">
                  Software-only electricity atlas · Schools &amp; households
                </p>

                <h1
                  className="font-display font-semibold tracking-tight text-[#193C31] leading-[1.04]"
                  style={{ fontSize: 'clamp(2.5rem, 4.7vw, 4.15rem)' }}
                >
                  Make every unit count.
                </h1>

                <p className="text-base sm:text-lg text-[#586B60] leading-relaxed max-w-xl">
                  Turn ordinary electricity bills into clear daily patterns, anomaly checks, and
                  interactive appliance simulations—no smart meters or extra hardware required.
                </p>

                {/* Single dominant CTA + quiet secondary chooser */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => onEnterDemo('overview', mode)}
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#112A22] transition-all duration-150 active:scale-[0.985] shadow-atlas whitespace-nowrap shrink-0"
                  >
                    <span>Explore free demo</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowModeSelector(true)}
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-[#FFFFFF]/90 border border-[#D8DED3] text-[#193C31] text-sm font-medium inline-flex items-center justify-center hover:bg-[#E2EBD6]/70 hover:border-[#648575] transition-all duration-150 whitespace-nowrap shrink-0"
                  >
                    Get started
                  </button>
                </div>

                {/* Unboxed inline metadata (no pill clutter) */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-3 text-xs text-[#586B60] border-t border-[#D8DED3]/80">
                  <span>Zero hardware required</span>
                  <span aria-hidden="true">·</span>
                  <span>Deterministic math</span>
                  <span aria-hidden="true">·</span>
                  <span>English &amp; हिन्दी</span>
                  <span aria-hidden="true">·</span>
                  <span>Synthetic demo isolated</span>
                </div>
              </AtlasReveal>

              {/* Right: Live Interactive Energy Instrument Preview */}
              <AtlasReveal immediate delay={0.08} className="lg:col-span-6" y={18}>
                <div
                  id="live-lab"
                  className="atlas-glass rounded-2xl p-5 sm:p-7 space-y-5 scroll-mt-24"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D8DED3]/85 pb-4">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#648575]">
                        Interactive preview · {activePreset.caption}
                      </p>
                      <h2 className="text-lg font-semibold text-[#193C31] mt-0.5 truncate">
                        {activePreset.name}
                      </h2>
                    </div>

                    {/* Interactive preset switcher (functional segmented control) */}
                    <div
                      className="inline-flex rounded-lg border border-[#D8DED3] bg-[#F4F3EC] p-0.5 shrink-0"
                      role="group"
                      aria-label="Preview appliance preset"
                    >
                      {PREVIEW_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleSwitchPreset(preset.id)}
                          aria-pressed={presetId === preset.id}
                          className={`min-h-[34px] px-3 rounded-md text-xs font-medium transition-all duration-150 whitespace-nowrap ${
                            presetId === preset.id
                              ? 'bg-[#193C31] text-white shadow-sm'
                              : 'text-[#586B60] hover:text-[#193C31]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Animated SVG Scientific Model + 24h cycle ring */}
                  <ApplianceVisualStage
                    name={activePreset.name}
                    category={activePreset.category}
                    quantity={activePreset.quantity}
                    powerWatts={activePreset.powerWatts}
                    effectiveWatts={activePreset.powerWatts}
                    hoursPerDay={activePreset.hoursPerDay}
                    optimizedHoursPerDay={optimizedHours}
                    dutyCycle={activePreset.dutyCycle}
                    standbyWatts={0}
                    optimizedStandbyWatts={0}
                    standbyHoursPerDay={0}
                    optimizedStandbyHoursPerDay={0}
                    reductionPercent={previewResult.reductionPercent}
                    compact
                  />

                  {/* Tactile range slider */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-4">
                      <label
                        htmlFor="landing-fan-reduction"
                        className="text-sm font-medium text-[#222925]"
                      >
                        Trim unnecessary daily runtime
                      </label>
                      <span className="font-mono text-sm font-semibold text-[#193C31] tabular-nums">
                        −{reductionHours.toFixed(1)} hrs / day
                      </span>
                    </div>
                    <input
                      id="landing-fan-reduction"
                      type="range"
                      min={0}
                      max={activePreset.hoursPerDay}
                      step={0.5}
                      value={reductionHours}
                      onChange={(e) => setReductionHours(Number(e.target.value))}
                      className="w-full atlas-slider"
                    />
                    <div className="flex justify-between text-xs text-[#586B60] tabular-nums">
                      <span>0 hrs (baseline {formatKwh(previewResult.baselineKwh, 1)})</span>
                      <span>Max {activePreset.hoursPerDay} hrs/day</span>
                    </div>
                  </div>

                  {/* Deep forest live readout strip */}
                  <div className="atlas-forest-panel rounded-xl p-4 sm:p-5 grid grid-cols-3 gap-3 text-white">
                    <div>
                      <p className="text-[11px] text-[#D6E7BA]/80">Monthly saving</p>
                      <p className="font-mono text-lg sm:text-xl font-semibold text-[#D6E7BA] mt-1">
                        <AnimatedNumber
                          value={previewResult.savedKwh}
                          format={(v) => formatKwh(v, 1)}
                        />
                      </p>
                      <p className="text-[11px] text-white/70 tabular-nums mt-0.5">
                        {formatPercent(previewResult.reductionPercent)} load
                      </p>
                    </div>
                    <div className="border-l border-white/15 pl-3">
                      <p className="text-[11px] text-[#D6E7BA]/80">Est. bill drop</p>
                      <p className="font-mono text-lg sm:text-xl font-semibold text-white mt-1">
                        <AnimatedNumber
                          value={previewResult.savedCost}
                          format={(v) => formatInr(v, 2)}
                        />
                      </p>
                      <p className="text-[11px] text-white/70 mt-0.5">
                        @ ₹{activePreset.ratePerKwh}/kWh
                      </p>
                    </div>
                    <div className="border-l border-white/15 pl-3">
                      <p className="text-[11px] text-[#D6E7BA]/80">Est. CO₂e</p>
                      <p className="font-mono text-lg sm:text-xl font-semibold text-white mt-1">
                        <AnimatedNumber
                          value={illustrativeCo2Saved}
                          format={(v) => `${v.toFixed(1)} kg`}
                        />
                      </p>
                      <p className="text-[11px] text-white/70 mt-0.5">Illustrative</p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-0.5">
                    <p className="text-[11px] text-[#586B60]">
                      Simulated estimate · Not metered savings
                    </p>
                    <button
                      type="button"
                      onClick={() => onEnterDemo('auditor', activePreset.targetMode)}
                      className="min-h-[44px] px-4 rounded-xl bg-[#E2EBD6] text-[#193C31] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-[#D6E7BA] transition-colors whitespace-nowrap shrink-0"
                    >
                      <span>Open virtual laboratory</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </AtlasReveal>
            </div>
          </div>
        </section>

        {/* ANIMATED ENERGY-FLOW ARCHITECTURE STRIP */}
        <section
          aria-label="WattWise energy intelligence pipeline"
          className="max-w-6xl mx-auto px-4 sm:px-8 py-14 sm:py-16"
        >
          <AtlasReveal className="atlas-surface rounded-2xl p-6 sm:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#648575]">End-to-end signal flow</p>
                <h2 className="font-display text-2xl font-semibold text-[#193C31] mt-1">
                  From raw paper bills to verified conservation
                </h2>
              </div>
              <p className="text-xs text-[#586B60] max-w-sm">
                Every stage runs on transparent, deterministic math—keeping modeled estimates
                separate from recorded utility bills.
              </p>
            </div>

            <div className="relative">
              {/* Desktop horizontal animated energy conduit SVG */}
              <svg
                aria-hidden="true"
                viewBox="0 0 960 32"
                className="hidden md:block w-full h-8 -mb-5 pointer-events-none"
              >
                <line
                  x1="115"
                  y1="16"
                  x2="845"
                  y2="16"
                  stroke="#D8DED3"
                  strokeWidth="2.5"
                />
                <line
                  x1="115"
                  y1="16"
                  x2="845"
                  y2="16"
                  stroke="#648575"
                  strokeWidth="2.5"
                  className={!prefersReduced ? 'atlas-flow-line' : undefined}
                />
                {[115, 358, 602, 845].map((cx, i) => (
                  <g key={cx}>
                    <circle cx={cx} cy="16" r="7" fill="#F4F3EC" stroke="#193C31" strokeWidth="2" />
                    <circle
                      cx={cx}
                      cy="16"
                      r="3"
                      fill={i === 3 ? '#193C31' : i === 1 ? '#C49A64' : '#648575'}
                    />
                  </g>
                ))}
              </svg>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-5 pt-2">
                {[
                  {
                    label: '01. Manual & CSV bills',
                    meta: 'Recorded input',
                    detail: 'Inclusive billing dates, kWh, and optional actual ₹ charges.',
                  },
                  {
                    label: '02. Median + MAD audit',
                    meta: 'Statistical check',
                    detail: 'Flags unusually high or low daily intensities without blaming faults.',
                  },
                  {
                    label: '03. Virtual energy lab',
                    meta: 'Simulated projection',
                    detail: 'Test runtime, replacement, and standby changes simultaneously.',
                  },
                  {
                    label: '04. Observed goal check',
                    meta: 'Verified outcome',
                    detail: 'Tracks real reduction goals strictly against newer recorded bills.',
                  },
                ].map((node) => (
                  <div
                    key={node.label}
                    className="rounded-xl bg-[#F4F3EC]/75 border border-[#D8DED3] p-4 space-y-1.5"
                  >
                    <p className="text-[11px] font-medium text-[#648575]">{node.meta}</p>
                    <h3 className="text-sm font-semibold text-[#193C31]">{node.label}</h3>
                    <p className="text-xs text-[#586B60] leading-relaxed">{node.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          </AtlasReveal>
        </section>

        {/* ASYMMETRIC CAPABILITIES BENTO SHOWCASE */}
        <section
          id="capabilities"
          className="max-w-6xl mx-auto px-4 sm:px-8 pb-16 sm:pb-24 space-y-8 scroll-mt-24"
        >
          <AtlasReveal className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[#648575]">Built for clarity</p>
              <h2 className="font-display text-3xl sm:text-4xl font-semibold text-[#193C31] mt-1">
                Explore patterns instead of static spreadsheets
              </h2>
            </div>
            <p className="text-sm text-[#586B60] max-w-md">
              Inspect anomalies, compare flat or progressive slab tariffs, and generate clean
              printable reports for school committees or families.
            </p>
          </AtlasReveal>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Marquee Card (7 cols): Live interactive synthetic bar chart */}
            <AtlasReveal className="lg:col-span-7 flex">
              <div className="atlas-surface rounded-2xl p-6 sm:p-7 flex flex-col justify-between gap-6 w-full">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-[#648575]">
                      Interactive chart preview · Synthetic demonstration data
                    </p>
                    <h3 className="text-xl font-semibold text-[#193C31]">
                      Spot unusual periods calmly
                    </h3>
                  </div>

                  <div
                    className="inline-flex rounded-lg border border-[#D8DED3] bg-[#F4F3EC] p-0.5"
                    role="group"
                    aria-label="Preview dataset"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setBentoMode('school');
                        setHoveredBarId(null);
                      }}
                      aria-pressed={bentoMode === 'school'}
                      className={`min-h-[34px] px-3 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                        bentoMode === 'school'
                          ? 'bg-[#193C31] text-white'
                          : 'text-[#586B60] hover:text-[#193C31]'
                      }`}
                    >
                      School wing
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBentoMode('household');
                        setHoveredBarId(null);
                      }}
                      aria-pressed={bentoMode === 'household'}
                      className={`min-h-[34px] px-3 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                        bentoMode === 'household'
                          ? 'bg-[#193C31] text-white'
                          : 'text-[#586B60] hover:text-[#193C31]'
                      }`}
                    >
                      Household
                    </button>
                  </div>
                </div>

                {/* Hoverable bar readout */}
                {activeBar && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-3.5 py-2.5 rounded-xl bg-[#F4F3EC] border border-[#D8DED3] tabular-nums">
                    <span className="font-medium text-[#193C31]">
                      {activeBar.fullLabel}:{' '}
                      <span className="font-mono font-semibold">
                        {formatKwh(activeBar.kwh, 0)}
                      </span>
                    </span>
                    <span
                      className={
                        activeBar.classification === 'higher_than_expected'
                          ? 'text-[#966C36] font-medium'
                          : 'text-[#586B60]'
                      }
                    >
                      {activeBar.classification === 'higher_than_expected'
                        ? `Higher than expected${
                            activeBar.deviationPercent !== null
                              ? ` (+${activeBar.deviationPercent.toFixed(0)}% vs median)`
                              : ''
                          }`
                        : activeBar.classification === 'lower_than_expected'
                          ? 'Lower than expected'
                          : 'Ordinary variation'}
                    </span>
                  </div>
                )}

                {/* Animated proportional bars */}
                <div
                  className="grid grid-cols-6 gap-2.5 sm:gap-4 items-end h-44 pt-4"
                  role="group"
                  aria-label="Interactive 6-period consumption preview"
                >
                  {activeBentoRecords.map((bar, idx) => {
                    const isFocused = activeBar?.id === bar.id;
                    const isHigh = bar.classification === 'higher_than_expected';
                    return (
                      <button
                        key={bar.id}
                        type="button"
                        onMouseEnter={() => setHoveredBarId(bar.id)}
                        onFocus={() => setHoveredBarId(bar.id)}
                        onClick={() => setHoveredBarId(bar.id)}
                        className="group flex flex-col items-center justify-end h-full gap-2 focus:outline-none"
                        aria-label={`${bar.fullLabel}: ${bar.kwh} kWh`}
                      >
                        <span
                          className={`font-mono text-[10px] sm:text-[11px] tabular-nums transition-opacity ${
                            isFocused ? 'text-[#193C31] font-semibold opacity-100' : 'text-[#586B60] opacity-75'
                          }`}
                        >
                          {Math.round(bar.kwh)}
                        </span>
                        <div className="w-full flex-1 flex items-end">
                          <m.div
                            key={`${bentoMode}-${bar.id}`}
                            initial={prefersReduced ? false : { scaleY: 0 }}
                            animate={{ scaleY: Math.max(0.12, bar.ratio) }}
                            transition={
                              prefersReduced
                                ? { duration: 0 }
                                : { duration: 0.45, delay: idx * 0.04, ease: ATLAS_EASE }
                            }
                            style={{ transformOrigin: 'bottom center' }}
                            className={`w-full h-full rounded-t-lg transition-colors duration-150 ${
                              isHigh
                                ? isFocused
                                  ? 'bg-[#B1854D]'
                                  : 'bg-[#C49A64]'
                                : isFocused
                                  ? 'bg-[#112A22]'
                                  : 'bg-[#193C31]/85 group-hover:bg-[#193C31]'
                            }`}
                          />
                        </div>
                        <span
                          className={`text-[11px] transition-colors ${
                            isFocused ? 'text-[#193C31] font-semibold' : 'text-[#586B60]'
                          }`}
                        >
                          {bar.shortLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#D8DED3]/80 text-xs text-[#586B60]">
                  <div className="flex items-center gap-4">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-[2px] bg-[#193C31]" />
                      Standard period
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-[2px] bg-[#C49A64]" />
                      Worth checking
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onEnterDemo('overview', bentoMode)}
                    className="font-semibold text-[#193C31] inline-flex items-center gap-1 hover:underline underline-offset-4 whitespace-nowrap"
                  >
                    <span>Inspect {bentoMode} overview</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </AtlasReveal>

            {/* Right Dark Scientific Rigor Card (5 cols) */}
            <AtlasReveal delay={0.1} className="lg:col-span-5 flex">
              <div className="atlas-forest-panel rounded-2xl p-6 sm:p-7 text-white flex flex-col justify-between gap-6 w-full relative overflow-hidden">
                <TopographicBackdrop
                  variant="dark"
                  className="absolute inset-0 w-full h-full opacity-75"
                />
                <div className="relative space-y-4">
                  <p className="text-xs font-medium text-[#D6E7BA]">
                    Scientific transparency
                  </p>
                  <h3 className="font-display text-2xl font-semibold text-white leading-snug">
                    Deterministic engines you can inspect and verify
                  </h3>
                  <p className="text-sm text-white/80 leading-relaxed">
                    All energy, progressive slab cost, carbon emission, and statistical anomaly
                    calculations run as pure, testable equations—never black-box guesses.
                  </p>

                  <div className="space-y-3 pt-2">
                    <div className="rounded-xl bg-white/8 border border-[#D6E7BA]/20 px-4 py-3 font-mono text-xs text-[#D6E7BA]">
                      <p className="text-[10px] text-white/60 font-sans mb-1">
                        Appliance monthly load
                      </p>
                      kWh = (Q × W × h × d × duty) ÷ 1,000
                    </div>
                    <div className="rounded-xl bg-white/8 border border-[#D6E7BA]/20 px-4 py-3 font-mono text-xs text-[#D6E7BA]">
                      <p className="text-[10px] text-white/60 font-sans mb-1">
                        Robust anomaly check
                      </p>
                      z = 0.6745 × (x − median) ÷ MAD
                    </div>
                  </div>
                </div>

                <div className="relative border-t border-white/15 pt-4 space-y-2 text-xs text-white/80">
                  <p className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[#D6E7BA] shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Reference check: 40 × 60 W fans trimmed 1.5 h/day = 79.2 kWh saved.</span>
                  </p>
                  <p className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[#D6E7BA] shrink-0 mt-0.5" aria-hidden="true" />
                    <span>Optional server-side AI explains findings without altering numbers.</span>
                  </p>
                </div>
              </div>
            </AtlasReveal>
          </div>
        </section>

        {/* HOW IT WORKS — Clean editorial numbered grid */}
        <section
          id="how-it-works"
          className="border-t border-[#D8DED3]/80 bg-[#FFFFFF]/55 scroll-mt-16"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-8 py-16 sm:py-24 space-y-12">
            <AtlasReveal className="max-w-2xl space-y-2">
              <p className="text-xs font-medium text-[#648575]">How WattWise works</p>
              <h2 className="font-display text-3xl sm:text-4xl font-semibold text-[#193C31]">
                Four calm steps from awareness to lower bills
              </h2>
            </AtlasReveal>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
              {EDITORIAL_STEPS.map((step, i) => (
                <AtlasReveal key={step.number} delay={i * 0.06} className="space-y-3">
                  <p className="font-mono text-sm font-semibold text-[#648575] border-b border-[#D8DED3] pb-2">
                    {step.number}.
                  </p>
                  <h3 className="text-base font-semibold text-[#193C31]">{step.title}</h3>
                  <p className="text-sm text-[#586B60] leading-relaxed">{step.body}</p>
                </AtlasReveal>
              ))}
            </div>
          </div>
        </section>

        {/* DUAL SCHOOL & HOUSEHOLD DEMO CONVERSION SECTION */}
        <section
          id="demos"
          className="max-w-6xl mx-auto px-4 sm:px-8 py-16 sm:py-24 scroll-mt-16"
        >
          <AtlasReveal className="atlas-forest-panel rounded-3xl p-7 sm:p-12 text-white relative overflow-hidden space-y-10">
            <TopographicBackdrop
              variant="dark"
              className="absolute inset-0 w-full h-full opacity-80"
            />

            <div className="relative max-w-2xl space-y-3">
              <p className="text-xs font-medium text-[#D6E7BA]">
                Try without creating an account
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-semibold text-white">
                Step into an interactive demonstration workspace
              </h2>
              <p className="text-sm sm:text-base text-white/80 leading-relaxed">
                Explore pre-loaded synthetic electricity records, run appliance simulations, and
                inspect printable reports in memory. When ready, sign in to save your own workspace
                securely in Cloud Firestore.
              </p>
            </div>

            <div className="relative grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* School demo entry */}
              <div className="rounded-2xl bg-white/10 backdrop-blur-sm border border-[#D6E7BA]/25 p-6 flex flex-col justify-between gap-6 transition-colors hover:bg-white/14">
                <div className="space-y-2.5">
                  <div className="inline-flex items-center gap-2 text-xs font-medium text-[#D6E7BA]">
                    <School className="w-4 h-4" aria-hidden="true" />
                    <span>School demonstration · Synthetic dataset</span>
                  </div>
                  <h3 className="font-display text-2xl font-semibold text-white">
                    Campus &amp; classroom wing
                  </h3>
                  <p className="text-sm text-white/80 leading-relaxed">
                    Includes 40 classroom ceiling fans, LED tube banks, computer lab workstations,
                    and six billing periods with a flagged seasonal spike.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onEnterDemo('overview', 'school')}
                    className="min-h-[44px] px-5 rounded-xl bg-[#D6E7BA] text-[#193C31] text-sm font-semibold inline-flex items-center gap-2 hover:bg-white transition-colors whitespace-nowrap"
                  >
                    <BarChart3 className="w-4 h-4" aria-hidden="true" />
                    <span>Launch school demo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onEnterDemo('auditor', 'school')}
                    className="min-h-[44px] px-4 rounded-xl border border-white/25 text-white text-sm font-medium inline-flex items-center gap-1.5 hover:bg-white/10 transition-colors whitespace-nowrap"
                  >
                    <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
                    <span>Open lab</span>
                  </button>
                </div>
              </div>

              {/* Household demo entry */}
              <div className="rounded-2xl bg-white/10 backdrop-blur-sm border border-[#D6E7BA]/25 p-6 flex flex-col justify-between gap-6 transition-colors hover:bg-white/14">
                <div className="space-y-2.5">
                  <div className="inline-flex items-center gap-2 text-xs font-medium text-[#D6E7BA]">
                    <Home className="w-4 h-4" aria-hidden="true" />
                    <span>Household demonstration · Synthetic dataset</span>
                  </div>
                  <h3 className="font-display text-2xl font-semibold text-white">
                    Residential electricity profile
                  </h3>
                  <p className="text-sm text-white/80 leading-relaxed">
                    Explore everyday home appliances—split ACs, refrigeration duty cycles, LED
                    lighting, and standby electronics—alongside six sample bills.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onEnterDemo('overview', 'household')}
                    className="min-h-[44px] px-5 rounded-xl bg-[#D6E7BA] text-[#193C31] text-sm font-semibold inline-flex items-center gap-2 hover:bg-white transition-colors whitespace-nowrap"
                  >
                    <BarChart3 className="w-4 h-4" aria-hidden="true" />
                    <span>Launch household demo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onEnterDemo('auditor', 'household')}
                    className="min-h-[44px] px-4 rounded-xl border border-white/25 text-white text-sm font-medium inline-flex items-center gap-1.5 hover:bg-white/10 transition-colors whitespace-nowrap"
                  >
                    <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
                    <span>Open lab</span>
                  </button>
                </div>
              </div>
            </div>
          </AtlasReveal>
        </section>
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="border-t border-[#D8DED3] bg-[#F4F3EC]">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 py-10 flex flex-col sm:flex-row sm:items-center justify-between gap-6 text-xs text-[#586B60]">
          <div className="space-y-1">
            <p className="font-display text-lg font-semibold text-[#193C31]">WattWise</p>
            <p>
              Software-only electricity awareness &amp; conservation platform · Demonstration
              datasets are synthetic and kept isolated from saved workspaces.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5 shrink-0">
            <button
              type="button"
              onClick={() => onEnterDemo('overview', 'school')}
              className="hover:text-[#193C31] transition-colors whitespace-nowrap"
            >
              School demo
            </button>
            <button
              type="button"
              onClick={() => onEnterDemo('overview', 'household')}
              className="hover:text-[#193C31] transition-colors whitespace-nowrap"
            >
              Household demo
            </button>
            <button
              type="button"
              onClick={() => onEnterDemo('auditor', mode)}
              className="hover:text-[#193C31] transition-colors whitespace-nowrap"
            >
              Virtual laboratory
            </button>
            <button
              type="button"
              onClick={isSignedIn ? onOpenWorkspace : onOpenAuth}
              className="font-medium text-[#193C31] hover:underline underline-offset-4 whitespace-nowrap"
            >
              {isSignedIn ? 'Open workspace' : 'Sign in'}
            </button>
          </div>
        </div>
      </footer>

      {/* Animated Get started chooser modal */}
      <AnimatePresence>
        {showModeSelector && (
          <m.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 bg-[#112A22]/45 backdrop-blur-[3px] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="workspace-selector-title"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowModeSelector(false);
            }}
          >
            <m.div
              initial={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
              transition={ATLAS_SPRING}
              className="bg-[#FFFFFF] border border-[#D8DED3] rounded-2xl max-w-md w-full p-6 space-y-5 shadow-atlasFloat"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2
                    id="workspace-selector-title"
                    className="font-display text-xl font-semibold text-[#193C31]"
                  >
                    Get started with WattWise
                  </h2>
                  <p className="text-sm text-[#586B60] mt-1">
                    Sign in to save your own electricity bills, or try a synthetic demonstration
                    workspace anonymously.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowModeSelector(false)}
                  aria-label="Close workspace selector"
                  className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[#586B60] hover:bg-[#F4F3EC] transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowModeSelector(false);
                    if (isSignedIn) {
                      onOpenWorkspace();
                    } else {
                      onOpenAuth();
                    }
                  }}
                  className="w-full min-h-[44px] text-left p-4 rounded-xl bg-[#193C31] text-[#FFFFFF] hover:bg-[#112A22] transition-colors"
                >
                  <p className="text-sm font-semibold">
                    {isSignedIn ? 'Open my saved workspace' : 'Sign in or create a workspace'}
                  </p>
                  <p className="text-xs text-[#D6E7BA] mt-1">
                    Google Sign-In or email &amp; password via Firebase. Real workspaces start empty.
                  </p>
                </button>

                <div className="border-t border-[#D8DED3] pt-3 space-y-2.5">
                  <p className="text-xs font-medium text-[#586B60]">
                    Anonymous demo preview (no personal info required)
                  </p>

                  <button
                    type="button"
                    onClick={() => {
                      setShowModeSelector(false);
                      onEnterDemo('overview', 'school');
                    }}
                    className="w-full min-h-[44px] text-left p-4 rounded-xl border border-[#D8DED3] hover:border-[#193C31] hover:bg-[#E2EBD6]/50 transition-colors"
                  >
                    <p className="text-sm font-semibold text-[#193C31]">School demonstration</p>
                    <p className="text-xs text-[#586B60] mt-1">
                      Sample school wing electricity records at ₹7/kWh illustrative rate (unsaved
                      preview).
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowModeSelector(false);
                      onEnterDemo('overview', 'household');
                    }}
                    className="w-full min-h-[44px] text-left p-4 rounded-xl border border-[#D8DED3] hover:border-[#193C31] hover:bg-[#E2EBD6]/50 transition-colors"
                  >
                    <p className="text-sm font-semibold text-[#193C31]">Household demonstration</p>
                    <p className="text-xs text-[#586B60] mt-1">
                      Sample residential electricity profile at ₹7/kWh illustrative rate (unsaved
                      preview).
                    </p>
                  </button>
                </div>
              </div>
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
};
