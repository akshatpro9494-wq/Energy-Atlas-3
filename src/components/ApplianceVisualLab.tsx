import React from 'react';
import { m, useReducedMotion } from 'motion/react';
import { formatKwh } from '../engine/consumption';
import type { ApplianceCategory, ScenarioApplianceSnapshot } from '../types/energy';

export interface ApplianceVisualModelProps {
  name: string;
  category: ApplianceCategory;
  quantity: number;
  powerWatts: number;
  effectiveWatts: number;
  hoursPerDay: number;
  optimizedHoursPerDay: number;
  dutyCycle: number; // 0..1
  standbyWatts: number;
  optimizedStandbyWatts: number;
  standbyHoursPerDay: number;
  optimizedStandbyHoursPerDay: number;
  reductionPercent: number;
  compact?: boolean;
}

type VisualKind = 'fan' | 'ac' | 'lighting' | 'computing' | 'thermal' | 'refrigeration' | 'meter';

function detectVisualKind(name: string, category: ApplianceCategory): VisualKind {
  const lower = name.toLowerCase();
  if (/fan|bldc|ventilat|exhaust|cooler/.test(lower)) return 'fan';
  if (/\bac\b|air\s*cond|split|hvac|chiller/.test(lower)) return 'ac';
  if (/fridge|refrigerat|freezer|cold/.test(lower)) return 'refrigeration';
  if (/led|tube|bulb|lamp|light|luminaire|cfl|halogen/.test(lower)) return 'lighting';
  if (/pc|computer|desktop|laptop|server|projector|printer|monitor|tv|router|smart\s*board|lab/.test(lower)) {
    return 'computing';
  }
  if (/geyser|heater|kettle|iron|pump|motor|boiler|oven|microwave|induction/.test(lower)) {
    return 'thermal';
  }

  switch (category) {
    case 'cooling':
      return 'fan';
    case 'lighting':
      return 'lighting';
    case 'computing':
    case 'electronics':
      return 'computing';
    case 'heating':
      return 'thermal';
    case 'refrigeration':
      return 'refrigeration';
    default:
      return 'meter';
  }
}

/**
 * Interactive SVG scientific appliance illustration whose animated operating state
 * responds live to wattage, active hours, reduction, duty cycle, replacement efficiency,
 * and standby draw. Strictly honors prefers-reduced-motion.
 */
export const ApplianceVisualStage: React.FC<ApplianceVisualModelProps> = ({
  name,
  category,
  quantity,
  powerWatts,
  effectiveWatts,
  hoursPerDay,
  optimizedHoursPerDay,
  dutyCycle,
  standbyWatts,
  optimizedStandbyWatts,
  standbyHoursPerDay: _standbyHoursPerDay,
  optimizedStandbyHoursPerDay,
  reductionPercent,
  compact = false,
}) => {
  const prefersReduced = useReducedMotion();
  const kind = detectVisualKind(name, category);

  const safeHours = Number.isFinite(hoursPerDay) ? Math.max(0, Math.min(24, hoursPerDay)) : 0;
  const safeOptHours = Number.isFinite(optimizedHoursPerDay)
    ? Math.max(0, Math.min(24, optimizedHoursPerDay))
    : 0;
  const savedHours = Math.max(0, safeHours - safeOptHours);
  const safeStandbyH = Number.isFinite(optimizedStandbyHoursPerDay)
    ? Math.max(0, Math.min(24 - safeOptHours, optimizedStandbyHoursPerDay))
    : 0;
  const safeDuty = Number.isFinite(dutyCycle) ? Math.max(0.05, Math.min(1, dutyCycle)) : 1;
  const isRunning = safeOptHours > 0 && effectiveWatts > 0 && quantity > 0;
  const isUpgraded = effectiveWatts < powerWatts && effectiveWatts > 0;
  const hasActiveStandby = optimizedStandbyWatts > 0 && safeStandbyH > 0;
  const totalDemandKw =
    Number.isFinite(quantity) && Number.isFinite(effectiveWatts)
      ? Math.max(0, (quantity * effectiveWatts * safeDuty) / 1000)
      : 0;
  const baseDemandKw =
    Number.isFinite(quantity) && Number.isFinite(powerWatts)
      ? Math.max(0, (quantity * powerWatts * safeDuty) / 1000)
      : 0;

  // Fan spin period smoothly reflects active runtime ratio & wattage (slower/calm when reduced)
  const activityRatio = safeHours > 0 ? safeOptHours / safeHours : 0;
  const fanPeriodSeconds = !isRunning
    ? 0
    : Math.max(0.95, Math.min(4.2, 2.8 - activityRatio * 1.45 - (effectiveWatts > 60 ? 0.3 : 0)));

  // 24-hour cycle ring geometry (radius 44, circumference = 2*pi*44 ≈ 276.46)
  const ringR = 44;
  const ringC = 2 * Math.PI * ringR;
  const activeLen = (safeOptHours / 24) * ringC;
  const savedLen = (savedHours / 24) * ringC;
  const standbyLen = (safeStandbyH / 24) * ringC;

  const stateLabel = !isRunning
    ? 'Idle / Off'
    : isUpgraded && savedHours > 0
      ? 'Upgraded + trimmed'
      : isUpgraded
        ? 'Efficient retrofit'
        : savedHours > 0
          ? 'Schedule optimized'
          : 'Baseline running';

  return (
    <div
      className={`rounded-xl border border-[#D8DED3] bg-gradient-to-br from-[#F4F3EC] via-[#FFFFFF] to-[#E2EBD6]/55 ${
        compact ? 'p-4' : 'p-5 sm:p-6'
      }`}
    >
      <div
        className={`grid grid-cols-1 ${
          compact ? 'sm:grid-cols-12 gap-4 items-center' : 'md:grid-cols-12 gap-6 items-center'
        }`}
      >
        {/* Left: Interactive SVG Appliance Instrument */}
        <div
          className={`${
            compact ? 'sm:col-span-6' : 'md:col-span-6'
          } flex flex-col items-center justify-center relative`}
        >
          <div className="w-full max-w-[230px] aspect-[4/3] flex items-center justify-center relative">
            <svg
              viewBox="0 0 220 160"
              className="w-full h-full overflow-visible"
              role="img"
              aria-label={`Interactive scientific model of ${name}: ${stateLabel}, ${safeOptHours.toFixed(1)} active hours per day at ${effectiveWatts} W`}
            >
              <defs>
                <radialGradient id={`glow-${kind}`} cx="50%" cy="50%" r="50%">
                  <stop
                    offset="0%"
                    stopColor={isRunning ? '#D6E7BA' : '#D8DED3'}
                    stopOpacity={isRunning ? 0.65 : 0.25}
                  />
                  <stop offset="100%" stopColor="#D6E7BA" stopOpacity="0" />
                </radialGradient>
                <linearGradient id="forestMetal" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#245243" />
                  <stop offset="100%" stopColor="#193C31" />
                </linearGradient>
                <linearGradient id="lightCone" x1="50%" y1="0%" x2="50%" y2="100%">
                  <stop offset="0%" stopColor="#D6E7BA" stopOpacity={isRunning ? 0.72 : 0.04} />
                  <stop offset="100%" stopColor="#D6E7BA" stopOpacity="0" />
                </linearGradient>
              </defs>

              {/* Soft instrument grid reticle */}
              <circle
                cx="110"
                cy="80"
                r="66"
                fill={`url(#glow-${kind})`}
              />
              <circle
                cx="110"
                cy="80"
                r="62"
                fill="none"
                stroke="#D8DED3"
                strokeWidth="1"
                strokeDasharray="3 5"
              />

              {/* Live power feed circuit conduit (left -> appliance) */}
              <path
                d="M 8 80 L 42 80"
                fill="none"
                stroke={isRunning ? '#648575' : hasActiveStandby ? '#C49A64' : '#D8DED3'}
                strokeWidth="2.5"
                strokeLinecap="round"
                className={isRunning && !prefersReduced ? 'atlas-flow-line' : undefined}
              />
              <circle
                cx="8"
                cy="80"
                r="3.5"
                fill={isRunning ? '#193C31' : hasActiveStandby ? '#C49A64' : '#9AA89D'}
              />

              {/* Efficiency retrofit aura ring */}
              {isUpgraded && (
                <circle
                  cx="110"
                  cy="80"
                  r="54"
                  fill="none"
                  stroke="#648575"
                  strokeWidth="1.75"
                  strokeDasharray="6 4"
                />
              )}

              {/* MODEL 1: Precision Ceiling Fan */}
              {kind === 'fan' && (
                <g>
                  {/* Airflow concentric ripple rings */}
                  {isRunning && (
                    <g
                      className={!prefersReduced ? 'atlas-wave-breath' : undefined}
                      fill="none"
                      stroke="#648575"
                      strokeOpacity={0.28 + activityRatio * 0.28}
                      strokeWidth="1.2"
                    >
                      <path d="M 62 42 A 60 60 0 0 1 158 42" strokeDasharray="4 6" />
                      <path d="M 158 118 A 60 60 0 0 1 62 118" strokeDasharray="4 6" />
                    </g>
                  )}

                  {/* Rotating 3-blade assembly */}
                  <g
                    className={isRunning && !prefersReduced ? 'atlas-spin-fan' : undefined}
                    style={
                      isRunning && !prefersReduced
                        ? ({ '--fan-duration': `${fanPeriodSeconds.toFixed(2)}s` } as React.CSSProperties)
                        : undefined
                    }
                  >
                    {[0, 120, 240].map((deg) => (
                      <g key={deg} transform={`rotate(${deg} 110 80)`}>
                        <rect
                          x="104.5"
                          y="26"
                          width="11"
                          height="44"
                          rx="5.5"
                          fill={isRunning ? 'url(#forestMetal)' : '#9AA89D'}
                        />
                        <line
                          x1="110"
                          y1="32"
                          x2="110"
                          y2="62"
                          stroke={isUpgraded ? '#D6E7BA' : '#648575'}
                          strokeWidth="1.5"
                          strokeLinecap="round"
                        />
                      </g>
                    ))}
                  </g>

                  {/* Center motor hub */}
                  <circle cx="110" cy="80" r="15" fill="#193C31" stroke="#FFFFFF" strokeWidth="2.5" />
                  <circle
                    cx="110"
                    cy="80"
                    r="6"
                    fill={isRunning ? '#D6E7BA' : '#D8DED3'}
                  />
                </g>
              )}

              {/* MODEL 2: Split Air Conditioner */}
              {kind === 'ac' && (
                <g>
                  <rect
                    x="46"
                    y="38"
                    width="128"
                    height="44"
                    rx="10"
                    fill="#FFFFFF"
                    stroke="#193C31"
                    strokeWidth="2"
                  />
                  <line x1="58" y1="68" x2="162" y2="68" stroke="#D8DED3" strokeWidth="1.5" />
                  {/* Intake louver */}
                  <rect
                    x="58"
                    y="71"
                    width="104"
                    height="5"
                    rx="2.5"
                    fill={isRunning ? '#193C31' : '#9AA89D'}
                  />
                  {/* Digital setpoint readout */}
                  <rect x="132" y="48" width="28" height="12" rx="3" fill="#193C31" />
                  <text
                    x="146"
                    y="57"
                    textAnchor="middle"
                    className="fill-[#D6E7BA] font-mono text-[8px]"
                  >
                    {Math.round(safeDuty * 100)}%
                  </text>
                  {/* Airflow streamlines */}
                  {isRunning &&
                    [74, 98, 122, 146].map((xPos, i) => (
                      <path
                        key={i}
                        d={`M ${xPos} 82 Q ${xPos + (i < 2 ? -6 : 6)} 104, ${xPos + (i < 2 ? -10 : 10)} 128`}
                        fill="none"
                        stroke={isUpgraded ? '#648575' : '#193C31'}
                        strokeOpacity={0.35 + safeDuty * 0.45}
                        strokeWidth="2"
                        strokeLinecap="round"
                        className={!prefersReduced ? 'atlas-flow-line' : undefined}
                      />
                    ))}
                </g>
              )}

              {/* MODEL 3: Architectural Lighting / LED */}
              {kind === 'lighting' && (
                <g>
                  {/* Soft illumination cone */}
                  <polygon
                    points="64,62 156,62 186,138 34,138"
                    fill="url(#lightCone)"
                    style={{
                      opacity: isRunning ? Math.max(0.25, Math.min(1, 0.35 + activityRatio * 0.65)) : 0.08,
                      transition: 'opacity 220ms ease',
                    }}
                  />
                  {/* Mounting rod */}
                  <line x1="80" y1="22" x2="80" y2="48" stroke="#648575" strokeWidth="2" />
                  <line x1="140" y1="22" x2="140" y2="48" stroke="#648575" strokeWidth="2" />
                  {/* Fixture body */}
                  <rect
                    x="52"
                    y="46"
                    width="116"
                    height="14"
                    rx="7"
                    fill="url(#forestMetal)"
                  />
                  <rect
                    x="62"
                    y="58"
                    width="96"
                    height="6"
                    rx="3"
                    fill={isRunning ? '#D6E7BA' : '#D8DED3'}
                    stroke="#193C31"
                    strokeWidth="0.8"
                  />
                  {isRunning && (
                    <g stroke="#648575" strokeWidth="1.5" strokeLinecap="round" opacity="0.65">
                      <line x1="82" y1="74" x2="76" y2="90" />
                      <line x1="110" y1="74" x2="110" y2="94" />
                      <line x1="138" y1="74" x2="144" y2="90" />
                    </g>
                  )}
                </g>
              )}

              {/* MODEL 4: IT / Lab Computing Workstation */}
              {kind === 'computing' && (
                <g>
                  <rect
                    x="56"
                    y="38"
                    width="108"
                    height="68"
                    rx="8"
                    fill="#193C31"
                    stroke="#112A22"
                    strokeWidth="2"
                  />
                  <rect
                    x="63"
                    y="45"
                    width="94"
                    height="50"
                    rx="4"
                    fill={isRunning ? '#245243' : '#222925'}
                  />
                  {/* Live waveform on display */}
                  {isRunning ? (
                    <path
                      d="M 70 72 L 84 72 L 92 58 L 101 84 L 111 64 L 120 74 L 130 62 L 138 72 L 150 72"
                      fill="none"
                      stroke="#D6E7BA"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className={!prefersReduced ? 'atlas-flow-line' : undefined}
                    />
                  ) : (
                    <line
                      x1="74"
                      y1="70"
                      x2="146"
                      y2="70"
                      stroke={hasActiveStandby ? '#C49A64' : '#586B60'}
                      strokeWidth="1.5"
                      strokeDasharray="3 4"
                    />
                  )}
                  {/* Standby indicator indicator on bezel */}
                  <circle
                    cx="152"
                    cy="101"
                    r="2.5"
                    fill={isRunning ? '#D6E7BA' : hasActiveStandby ? '#C49A64' : '#586B60'}
                  />
                  {/* Stand */}
                  <rect x="102" y="106" width="16" height="14" fill="#648575" />
                  <rect x="82" y="118" width="56" height="6" rx="3" fill="#193C31" />
                </g>
              )}

              {/* MODEL 5: Thermal / Water Heater / Pump */}
              {kind === 'thermal' && (
                <g>
                  <rect
                    x="74"
                    y="30"
                    width="72"
                    height="96"
                    rx="18"
                    fill="#FFFFFF"
                    stroke="#193C31"
                    strokeWidth="2"
                  />
                  {/* Internal heating element / fluid coil */}
                  <path
                    d="M 94 106 Q 126 96, 94 86 Q 126 76, 94 66 Q 126 56, 110 46"
                    fill="none"
                    stroke={isRunning ? '#C49A64' : '#9AA89D'}
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    className={isRunning && !prefersReduced ? 'atlas-flow-line' : undefined}
                  />
                  {/* Pressure/Temp dial */}
                  <circle cx="110" cy="48" r="10" fill="#193C31" />
                  <line
                    x1="110"
                    y1="48"
                    x2={isRunning ? '116' : '105'}
                    y2={isRunning ? '43' : '44'}
                    stroke="#D6E7BA"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </g>
              )}

              {/* MODEL 6: Refrigeration */}
              {kind === 'refrigeration' && (
                <g>
                  <rect
                    x="76"
                    y="26"
                    width="68"
                    height="108"
                    rx="8"
                    fill="#FFFFFF"
                    stroke="#193C31"
                    strokeWidth="2"
                  />
                  <line x1="76" y1="62" x2="144" y2="62" stroke="#193C31" strokeWidth="1.5" />
                  <line x1="86" y1="36" x2="86" y2="54" stroke="#648575" strokeWidth="3" strokeLinecap="round" />
                  <line x1="86" y1="72" x2="86" y2="100" stroke="#648575" strokeWidth="3" strokeLinecap="round" />
                  {/* Duty cycle compressor bar */}
                  <rect x="98" y="80" width="34" height="32" rx="4" fill="#F4F3EC" stroke="#D8DED3" />
                  <rect
                    x="103"
                    y={107 - safeDuty * 22}
                    width="24"
                    height={safeDuty * 22}
                    rx="2"
                    fill={isRunning ? '#193C31' : '#9AA89D'}
                  />
                </g>
              )}

              {/* MODEL 7: Generic Scientific Wattmeter */}
              {kind === 'meter' && (
                <g>
                  <circle cx="110" cy="84" r="46" fill="#FFFFFF" stroke="#193C31" strokeWidth="2.5" />
                  <path
                    d="M 76 100 A 38 38 0 1 1 144 100"
                    fill="none"
                    stroke="#E2EBD6"
                    strokeWidth="8"
                    strokeLinecap="round"
                  />
                  <path
                    d="M 76 100 A 38 38 0 0 1 110 46"
                    fill="none"
                    stroke={isRunning ? '#193C31' : '#9AA89D'}
                    strokeWidth="8"
                    strokeLinecap="round"
                  />
                  <line
                    x1="110"
                    y1="86"
                    x2={110 + Math.cos((-2.3 + activityRatio * 2.4)) * 28}
                    y2={86 + Math.sin((-2.3 + activityRatio * 2.4)) * 28}
                    stroke="#C49A64"
                    strokeWidth="2.8"
                    strokeLinecap="round"
                  />
                  <circle cx="110" cy="86" r="5" fill="#193C31" />
                </g>
              )}

              {/* Output efficiency telemetry conduit (right side) */}
              <path
                d="M 178 80 L 212 80"
                fill="none"
                stroke={reductionPercent > 0 ? '#193C31' : '#D8DED3'}
                strokeWidth="2"
                strokeDasharray="4 4"
              />
              <circle
                cx="212"
                cy="80"
                r="3.5"
                fill={reductionPercent > 0 ? '#D6E7BA' : '#D8DED3'}
                stroke="#193C31"
                strokeWidth="1.2"
              />
            </svg>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[11px] text-[#586B60] tabular-nums mt-1">
            <span className="font-semibold text-[#193C31]">{stateLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">
              {totalDemandKw.toFixed(2)} kW
              {isUpgraded && baseDemandKw > totalDemandKw
                ? ` (from ${baseDemandKw.toFixed(2)} kW)`
                : ''}
            </span>
            {standbyWatts > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#966C36]">
                  Standby {optimizedStandbyWatts} W
                </span>
              </>
            )}
          </div>
        </div>

        {/* Right: 24-Hour Daily Operating Cycle Ring */}
        <div
          className={`${
            compact ? 'sm:col-span-6' : 'md:col-span-6'
          } flex items-center gap-4 sm:gap-5 border-t ${
            compact ? 'sm:border-t-0 sm:border-l pt-4 sm:pt-0 sm:pl-4' : 'md:border-t-0 md:border-l pt-4 md:pt-0 md:pl-6'
          } border-[#D8DED3]`}
        >
          <div className="shrink-0 w-[106px] h-[106px] relative">
            <svg viewBox="0 0 112 112" className="w-full h-full -rotate-90" aria-hidden="true">
              {/* Off/background 24h track */}
              <circle
                cx="56"
                cy="56"
                r={ringR}
                fill="none"
                stroke="#E4E8DF"
                strokeWidth="12"
              />
              {/* Active optimized hours */}
              {activeLen > 0 && (
                <m.circle
                  cx="56"
                  cy="56"
                  r={ringR}
                  fill="none"
                  stroke="#193C31"
                  strokeWidth="12"
                  strokeDasharray={`${activeLen} ${ringC}`}
                  strokeDashoffset={0}
                  initial={false}
                  animate={{ strokeDasharray: `${activeLen} ${ringC}` }}
                  transition={prefersReduced ? { duration: 0 } : { duration: 0.3 }}
                />
              )}
              {/* Saved / reduced hours */}
              {savedLen > 0 && (
                <m.circle
                  cx="56"
                  cy="56"
                  r={ringR}
                  fill="none"
                  stroke="#D6E7BA"
                  strokeWidth="12"
                  strokeDasharray={`${savedLen} ${ringC}`}
                  strokeDashoffset={-activeLen}
                  initial={false}
                  animate={{
                    strokeDasharray: `${savedLen} ${ringC}`,
                    strokeDashoffset: -activeLen,
                  }}
                  transition={prefersReduced ? { duration: 0 } : { duration: 0.3 }}
                />
              )}
              {/* Standby draw hours */}
              {standbyLen > 0 && (
                <circle
                  cx="56"
                  cy="56"
                  r={ringR}
                  fill="none"
                  stroke="#C49A64"
                  strokeWidth="12"
                  strokeDasharray={`${standbyLen} ${ringC}`}
                  strokeDashoffset={-(activeLen + savedLen)}
                />
              )}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
              <span className="font-mono text-sm font-semibold text-[#193C31] tabular-nums leading-none">
                {safeOptHours.toFixed(1)}h
              </span>
              <span className="text-[10px] text-[#586B60] mt-0.5">of 24h</span>
            </div>
          </div>

          <div className="space-y-1.5 text-xs min-w-0 flex-1">
            <p className="font-semibold text-[#193C31]">24-hour operating cycle</p>
            <div className="space-y-1 text-[11px] text-[#586B60] tabular-nums">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 truncate">
                  <span className="w-2.5 h-2.5 rounded-[2px] bg-[#193C31] shrink-0" />
                  Active run
                </span>
                <span className="font-mono font-medium text-[#222925]">{safeOptHours.toFixed(1)} h</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 truncate">
                  <span className="w-2.5 h-2.5 rounded-[2px] bg-[#D6E7BA] border border-[#648575] shrink-0" />
                  Trimmed
                </span>
                <span className="font-mono font-medium text-[#193C31]">
                  {savedHours > 0 ? `−${savedHours.toFixed(1)} h` : '0.0 h'}
                </span>
              </div>
              {safeStandbyH > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-[#C49A64] shrink-0" />
                    Standby
                  </span>
                  <span className="font-mono font-medium text-[#966C36]">
                    {safeStandbyH.toFixed(1)} h
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 truncate">
                  <span className="w-2.5 h-2.5 rounded-[2px] bg-[#E4E8DF] shrink-0" />
                  Powered off
                </span>
                <span className="font-mono">
                  {Math.max(0, 24 - safeOptHours - savedHours - safeStandbyH).toFixed(1)} h
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface MultiApplianceFlowDiagramProps {
  snapshots: ScenarioApplianceSnapshot[];
  baselineKwh: number;
  optimizedKwh: number;
  savedKwh: number;
  itemResults: Array<{
    applianceId: string;
    baselineKwh: number;
    optimizedKwh: number;
    savedKwh: number;
  }>;
}

/**
 * Interactive SVG energy distribution diagram for multi-appliance scenarios:
 * visualizes Grid Supply -> Enabled Appliances -> Optimized Load vs. Saved kWh.
 */
export const MultiApplianceFlowDiagram: React.FC<MultiApplianceFlowDiagramProps> = ({
  snapshots,
  baselineKwh,
  optimizedKwh,
  savedKwh,
  itemResults,
}) => {
  const prefersReduced = useReducedMotion();
  const enabled = snapshots.filter((s) => s.enabled).slice(0, 5);
  if (enabled.length === 0 || baselineKwh <= 0) return null;

  const resultMap = new Map(itemResults.map((it) => [it.applianceId, it]));
  const extraCount = Math.max(0, snapshots.filter((s) => s.enabled).length - enabled.length);
  const svgHeight = Math.max(150, enabled.length * 36 + 34);
  const optRatio = Math.max(0.05, optimizedKwh / baselineKwh);
  const savedRatio = Math.max(0, savedKwh / baselineKwh);

  return (
    <div className="rounded-xl border border-[#D8DED3] bg-gradient-to-br from-[#F4F3EC]/90 to-[#FFFFFF] p-4 sm:p-5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-[#193C31]">
          Live multi-appliance energy flow
        </span>
        <span className="text-[#586B60] tabular-nums">
          Baseline {formatKwh(baselineKwh, 1)} → Optimized {formatKwh(optimizedKwh, 1)}
          {savedKwh > 0 ? ` · Saved ${formatKwh(savedKwh, 1)}` : ''}
        </span>
      </div>

      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 640 ${svgHeight}`}
          className="w-full h-auto min-w-[340px]"
          role="img"
          aria-label={`Energy flow diagram showing ${formatKwh(baselineKwh, 1)} baseline across ${snapshots.filter((s) => s.enabled).length} appliances splitting into ${formatKwh(optimizedKwh, 1)} optimized load and ${formatKwh(savedKwh, 1)} saved`}
        >
          {/* Left Source Node */}
          <rect
            x="10"
            y={svgHeight / 2 - 30}
            width="116"
            height="60"
            rx="10"
            fill="#193C31"
          />
          <text x="68" y={svgHeight / 2 - 4} textAnchor="middle" className="fill-[#D6E7BA] text-[10px] font-medium">
            Baseline Load
          </text>
          <text x="68" y={svgHeight / 2 + 13} textAnchor="middle" className="fill-white font-mono text-[11px] font-semibold">
            {baselineKwh.toFixed(0)} kWh
          </text>

          {/* Middle Appliance Nodes & Flow Conduits */}
          {enabled.map((snap, idx) => {
            const res = resultMap.get(snap.applianceId);
            const share = res ? res.baselineKwh / baselineKwh : 0;
            const nodeY = 18 + idx * 36;
            const cy = nodeY + 13;
            const strokeW = Math.max(1.5, Math.min(8, share * 18));
            const hasSaving = (res?.savedKwh ?? 0) > 0.05;

            return (
              <g key={snap.applianceId}>
                <path
                  d={`M 126 ${svgHeight / 2} C 175 ${svgHeight / 2}, 182 ${cy}, 230 ${cy}`}
                  fill="none"
                  stroke="#648575"
                  strokeOpacity={0.55}
                  strokeWidth={strokeW}
                  className={!prefersReduced ? 'atlas-flow-line' : undefined}
                />
                <rect
                  x="230"
                  y={nodeY}
                  width="174"
                  height="26"
                  rx="6"
                  fill="#FFFFFF"
                  stroke={hasSaving ? '#193C31' : '#D8DED3'}
                  strokeWidth={hasSaving ? 1.4 : 1}
                />
                <text
                  x="240"
                  y={cy + 3.5}
                  className="fill-[#222925] text-[10px] font-medium"
                >
                  {snap.name.length > 18 ? `${snap.name.slice(0, 17)}…` : snap.name}
                </text>
                <text
                  x="396"
                  y={cy + 3.5}
                  textAnchor="end"
                  className="fill-[#586B60] font-mono text-[9.5px]"
                >
                  {(res?.optimizedKwh ?? 0).toFixed(0)} kWh
                </text>

                {/* Outbound to Optimized Load */}
                <path
                  d={`M 404 ${cy} C 455 ${cy}, 460 ${svgHeight * 0.34}, 504 ${svgHeight * 0.34}`}
                  fill="none"
                  stroke="#193C31"
                  strokeOpacity={0.45}
                  strokeWidth={Math.max(1.2, strokeW * optRatio)}
                />
                {/* Outbound to Saved Pool */}
                {hasSaving && (
                  <path
                    d={`M 404 ${cy} C 455 ${cy}, 460 ${svgHeight * 0.72}, 504 ${svgHeight * 0.72}`}
                    fill="none"
                    stroke="#648575"
                    strokeOpacity={0.75}
                    strokeWidth={Math.max(1.5, strokeW * Math.max(0.25, savedRatio))}
                    className={!prefersReduced ? 'atlas-flow-line' : undefined}
                  />
                )}
              </g>
            );
          })}

          {/* Right Target 1: Optimized Load */}
          <rect
            x="504"
            y={svgHeight * 0.34 - 24}
            width="126"
            height="48"
            rx="9"
            fill="#FFFFFF"
            stroke="#193C31"
            strokeWidth="1.6"
          />
          <text
            x="567"
            y={svgHeight * 0.34 - 4}
            textAnchor="middle"
            className="fill-[#586B60] text-[9.5px] font-medium"
          >
            Optimized Load
          </text>
          <text
            x="567"
            y={svgHeight * 0.34 + 12}
            textAnchor="middle"
            className="fill-[#193C31] font-mono text-[11px] font-semibold"
          >
            {optimizedKwh.toFixed(1)} kWh
          </text>

          {/* Right Target 2: Saved Energy */}
          <rect
            x="504"
            y={svgHeight * 0.72 - 24}
            width="126"
            height="48"
            rx="9"
            fill={savedKwh > 0 ? '#E2EBD6' : '#F4F3EC'}
            stroke={savedKwh > 0 ? '#648575' : '#D8DED3'}
            strokeWidth="1.4"
          />
          <text
            x="567"
            y={svgHeight * 0.72 - 4}
            textAnchor="middle"
            className="fill-[#193C31] text-[9.5px] font-medium"
          >
            Simulated Saving
          </text>
          <text
            x="567"
            y={svgHeight * 0.72 + 12}
            textAnchor="middle"
            className="fill-[#193C31] font-mono text-[11px] font-semibold"
          >
            {savedKwh > 0 ? `−${savedKwh.toFixed(1)} kWh` : '0.0 kWh'}
          </text>
        </svg>
      </div>
      {extraCount > 0 && (
        <p className="text-[11px] text-[#586B60]">
          Showing top 5 of {enabled.length + extraCount} enabled appliances in diagram. Totals include all enabled items.
        </p>
      )}
    </div>
  );
};
