import React, { useId, useState } from 'react';
import { BarChart3, TrendingUp } from 'lucide-react';
import { m, useReducedMotion } from 'motion/react';
import type { AnomalyClassification } from '../types/energy';
import { ATLAS_EASE } from './MotionPrimitives';

export interface BarChartDatum {
  id: string;
  shortLabel: string;
  fullLabel: string;
  value: number;
  secondaryText?: string;
  classification?: AnomalyClassification;
  isSelected?: boolean;
  isOverlapping?: boolean;
}

interface UsageBarChartProps {
  data: BarChartDatum[];
  unit: string;
  yAxisLabel: string;
  xAxisLabel?: string;
  ariaLabel: string;
  valueDecimals?: number;
  referenceLineValue?: number | null;
  referenceLineLabel?: string;
  onSelectBar?: (id: string) => void;
  allowViewToggle?: boolean;
}

function computeNiceMax(maxValue: number): number {
  if (!Number.isFinite(maxValue) || maxValue <= 0) return 10;
  const magnitude = Math.pow(10, Math.floor(Math.log10(maxValue)));
  const normalized = maxValue / magnitude;
  let nice: number;
  if (normalized <= 1.2) nice = 1.2;
  else if (normalized <= 1.5) nice = 1.5;
  else if (normalized <= 2) nice = 2;
  else if (normalized <= 2.5) nice = 2.5;
  else if (normalized <= 3) nice = 3;
  else if (normalized <= 4) nice = 4;
  else if (normalized <= 5) nice = 5;
  else if (normalized <= 6) nice = 6;
  else if (normalized <= 8) nice = 8;
  else nice = 10;
  return Math.max(nice * magnitude, maxValue * 1.08);
}

function formatAxisTick(value: number, decimals: number): string {
  if (value === 0) return '0';
  if (decimals === 0 || Math.abs(value - Math.round(value)) < 1e-6) {
    return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(value));
  }
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(value);
}

function classificationTag(c?: AnomalyClassification): string | null {
  if (c === 'higher_than_expected') return 'Higher than expected';
  if (c === 'lower_than_expected') return 'Lower than expected';
  return null;
}

export const UsageBarChart: React.FC<UsageBarChartProps> = ({
  data,
  unit,
  yAxisLabel,
  xAxisLabel = 'Billing period',
  ariaLabel,
  valueDecimals = 0,
  referenceLineValue = null,
  referenceLineLabel,
  onSelectBar,
  allowViewToggle = true,
}) => {
  const prefersReduced = useReducedMotion();
  const uid = useId().replace(/:/g, '');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'bars' | 'trend'>('bars');

  if (data.length === 0) {
    return null;
  }

  const maxDatum = Math.max(
    ...data.map((d) => (Number.isFinite(d.value) ? d.value : 0)),
    referenceLineValue && Number.isFinite(referenceLineValue) ? referenceLineValue : 0
  );
  const yMax = computeNiceMax(maxDatum);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => yMax * t);

  const svgWidth = 720;
  const svgHeight = 304;
  const padLeft = 72;
  const padRight = 22;
  const padTop = 34;
  const padBottom = 52;
  const plotWidth = svgWidth - padLeft - padRight;
  const plotHeight = svgHeight - padTop - padBottom;
  const baseY = padTop + plotHeight;

  const slotWidth = plotWidth / data.length;
  const barWidth = Math.min(50, Math.max(14, slotWidth * 0.56));
  const showValueAboveBar = data.length <= 12;

  const activeDatum =
    data.find((d) => d.id === hoveredId) ?? data.find((d) => d.isSelected) ?? null;

  const points = data.map((datum, idx) => {
    const ratio = yMax > 0 ? Math.max(0, datum.value) / yMax : 0;
    const cx = padLeft + idx * slotWidth + slotWidth / 2;
    const cy = baseY - ratio * plotHeight;
    return { datum, idx, ratio, cx, cy };
  });

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.cx.toFixed(1)} ${p.cy.toFixed(1)}`)
    .join(' ');
  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].cx.toFixed(1)} ${baseY} L ${points[0].cx.toFixed(1)} ${baseY} Z`
      : '';

  const hoveredPoint = hoveredId ? points.find((p) => p.datum.id === hoveredId) ?? null : null;

  const hasHigh = data.some((d) => d.classification === 'higher_than_expected');
  const hasLow = data.some((d) => d.classification === 'lower_than_expected');

  return (
    <div className="space-y-3">
      {/* Interactive readout header + legend + bar/trend switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#586B60] tabular-nums">
        <div className="min-h-[24px] flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {activeDatum ? (
            <>
              <span className="font-semibold text-[#193C31]">{activeDatum.fullLabel}:</span>
              <span className="font-mono font-semibold text-[#222925]">
                {formatAxisTick(activeDatum.value, valueDecimals)} {unit}
              </span>
              {activeDatum.secondaryText && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{activeDatum.secondaryText}</span>
                </>
              )}
              {classificationTag(activeDatum.classification) && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      activeDatum.classification === 'higher_than_expected'
                        ? 'text-[#966C36] font-semibold'
                        : 'text-[#193C31] font-semibold'
                    }
                  >
                    {classificationTag(activeDatum.classification)}
                  </span>
                </>
              )}
            </>
          ) : (
            <span>
              {onSelectBar ? 'Select or hover any period to inspect details.' : `${yAxisLabel} (${unit})`}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="flex items-center gap-3 text-[11px]">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="inline-block w-2.5 h-2.5 rounded-[3px] bg-[#193C31]" />
              <span>Standard</span>
            </span>
            {(hasHigh || !hasLow) && (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="inline-block w-2.5 h-2.5 rounded-[3px] bg-[#C49A64]" />
                <span>Higher than expected</span>
              </span>
            )}
            {hasLow && (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="inline-block w-2.5 h-2.5 rounded-[3px] bg-[#648575]" />
                <span>Lower than expected</span>
              </span>
            )}
          </div>

          {allowViewToggle && data.length >= 2 && (
            <div
              className="inline-flex rounded-lg border border-[#D8DED3] bg-[#F4F3EC] p-0.5"
              role="group"
              aria-label="Chart visualization style"
            >
              <button
                type="button"
                onClick={() => setViewMode('bars')}
                aria-pressed={viewMode === 'bars'}
                aria-label="Bar chart view"
                className={`min-h-[30px] px-2 rounded-md inline-flex items-center gap-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'bars'
                    ? 'bg-white text-[#193C31] shadow-sm'
                    : 'text-[#586B60] hover:text-[#193C31]'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Bars</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('trend')}
                aria-pressed={viewMode === 'trend'}
                aria-label="Trend line view"
                className={`min-h-[30px] px-2 rounded-md inline-flex items-center gap-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'trend'
                    ? 'bg-white text-[#193C31] shadow-sm'
                    : 'text-[#586B60] hover:text-[#193C31]'
                }`}
              >
                <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Trend</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Responsive interactive SVG with floating tooltip overlay */}
      <div className="relative w-full overflow-x-auto">
        <div className="relative min-w-[320px]">
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            role="img"
            aria-label={ariaLabel}
            className="w-full h-auto select-none block"
          >
            <defs>
              <linearGradient id={`bar-forest-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#245243" />
                <stop offset="100%" stopColor="#193C31" />
              </linearGradient>
              <linearGradient id={`bar-active-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#193C31" />
                <stop offset="100%" stopColor="#112A22" />
              </linearGradient>
              <linearGradient id={`bar-amber-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#D1AA76" />
                <stop offset="100%" stopColor="#B88B52" />
              </linearGradient>
              <linearGradient id={`bar-sage-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#779988" />
                <stop offset="100%" stopColor="#587767" />
              </linearGradient>
              <linearGradient id={`area-fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#648575" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#D6E7BA" stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {/* Y-axis label */}
            <text
              x={16}
              y={padTop + plotHeight / 2}
              textAnchor="middle"
              transform={`rotate(-90 16 ${padTop + plotHeight / 2})`}
              className="fill-[#586B60] text-[11px]"
            >
              {yAxisLabel} ({unit})
            </text>

            {/* Horizontal gridlines and Y ticks */}
            {ticks.map((tick, idx) => {
              const y = baseY - (tick / yMax) * plotHeight;
              return (
                <g key={idx}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={svgWidth - padRight}
                    y2={y}
                    stroke={idx === 0 ? '#8C9B8F' : '#D8DED3'}
                    strokeWidth={idx === 0 ? 1.25 : 0.85}
                    strokeDasharray={idx === 0 ? undefined : '3 4'}
                  />
                  <text
                    x={padLeft - 10}
                    y={y + 4}
                    textAnchor="end"
                    className="fill-[#586B60] font-mono text-[10.5px] tabular-nums"
                  >
                    {formatAxisTick(tick, valueDecimals)}
                  </text>
                </g>
              );
            })}

            {/* Left Y-axis spine */}
            <line
              x1={padLeft}
              y1={padTop}
              x2={padLeft}
              y2={baseY}
              stroke="#8C9B8F"
              strokeWidth={1.25}
            />

            {/* Optional baseline reference line (e.g. historical median) */}
            {referenceLineValue !== null &&
              Number.isFinite(referenceLineValue) &&
              referenceLineValue > 0 &&
              referenceLineValue <= yMax && (
                <g>
                  <line
                    x1={padLeft}
                    y1={baseY - (referenceLineValue / yMax) * plotHeight}
                    x2={svgWidth - padRight}
                    y2={baseY - (referenceLineValue / yMax) * plotHeight}
                    stroke="#648575"
                    strokeWidth={1.35}
                    strokeDasharray="6 4"
                  />
                  {referenceLineLabel && (
                    <text
                      x={svgWidth - padRight}
                      y={baseY - (referenceLineValue / yMax) * plotHeight - 6}
                      textAnchor="end"
                      className="fill-[#193C31] text-[10px] font-medium"
                    >
                      {referenceLineLabel}
                    </text>
                  )}
                </g>
              )}

            {/* TREND VIEW: Area fill + animated stroke */}
            {viewMode === 'trend' && points.length >= 2 && (
              <g>
                <m.path
                  d={areaPath}
                  fill={`url(#area-fill-${uid})`}
                  initial={prefersReduced ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.35 }}
                />
                <m.path
                  d={linePath}
                  fill="none"
                  stroke="#193C31"
                  strokeWidth={2.6}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  initial={prefersReduced ? false : { pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.55, ease: ATLAS_EASE }}
                />
              </g>
            )}

            {/* Bars or interactive trend points */}
            {points.map(({ datum, idx, ratio, cx, cy }) => {
              const rawHeight = ratio * plotHeight;
              const barHeight = datum.value > 0 ? Math.max(4, rawHeight) : 1;
              const x = padLeft + idx * slotWidth + (slotWidth - barWidth) / 2;
              const y = baseY - barHeight;

              const isHigh = datum.classification === 'higher_than_expected';
              const isLow = datum.classification === 'lower_than_expected';
              const isFlagged = isHigh || isLow;
              const isHovered = hoveredId === datum.id;
              const isSelected = Boolean(datum.isSelected);

              const fill = isHigh
                ? `url(#bar-amber-${uid})`
                : isLow
                  ? `url(#bar-sage-${uid})`
                  : isHovered || isSelected
                    ? `url(#bar-active-${uid})`
                    : `url(#bar-forest-${uid})`;

              const showEveryNthLabel = data.length > 14 ? 2 : 1;
              const renderXLabel = idx % showEveryNthLabel === 0 || idx === data.length - 1;

              return (
                <g
                  key={datum.id}
                  role={onSelectBar ? 'button' : undefined}
                  tabIndex={onSelectBar ? 0 : undefined}
                  aria-label={`${datum.fullLabel}: ${formatAxisTick(datum.value, valueDecimals)} ${unit}${
                    isHigh
                      ? ', higher than expected'
                      : isLow
                        ? ', lower than expected'
                        : ''
                  }`}
                  onClick={onSelectBar ? () => onSelectBar(datum.id) : undefined}
                  onKeyDown={
                    onSelectBar
                      ? (e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectBar(datum.id);
                          }
                        }
                      : undefined
                  }
                  onMouseEnter={() => setHoveredId(datum.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onFocus={() => setHoveredId(datum.id)}
                  onBlur={() => setHoveredId(null)}
                  className={onSelectBar ? 'cursor-pointer outline-none' : undefined}
                >
                  {/* Generous invisible hit region */}
                  <rect
                    x={padLeft + idx * slotWidth}
                    y={padTop}
                    width={slotWidth}
                    height={plotHeight + 24}
                    fill="transparent"
                  />

                  {/* Soft vertical highlight band on hover/select */}
                  {(isSelected || isHovered) && (
                    <rect
                      x={x - 5}
                      y={padTop}
                      width={barWidth + 10}
                      height={plotHeight}
                      rx={6}
                      fill={isHigh ? '#C49A64' : '#D6E7BA'}
                      opacity={isHigh ? 0.14 : 0.4}
                    />
                  )}

                  {viewMode === 'bars' ? (
                    <g
                      style={{
                        transformOrigin: `${cx}px ${baseY}px`,
                      }}
                    >
                      <m.rect
                        x={x}
                        y={y}
                        width={barWidth}
                        height={barHeight}
                        rx={5}
                        fill={fill}
                        stroke={isSelected ? '#112A22' : isHigh ? '#966C36' : 'none'}
                        strokeWidth={isSelected ? 1.75 : isHigh ? 1 : 0}
                        initial={prefersReduced ? false : { scaleY: 0, opacity: 0.6 }}
                        animate={{ scaleY: 1, opacity: 1 }}
                        transition={
                          prefersReduced
                            ? { duration: 0 }
                            : {
                                duration: 0.42,
                                delay: Math.min(idx * 0.03, 0.36),
                                ease: ATLAS_EASE,
                              }
                        }
                        style={{ transformOrigin: `${cx}px ${baseY}px` }}
                      />
                      {/* Subtle lime cap indicator on selected bar */}
                      {isSelected && barHeight >= 10 && (
                        <rect
                          x={x + 4}
                          y={y + 3}
                          width={Math.max(4, barWidth - 8)}
                          height={2.5}
                          rx={1.25}
                          fill={isHigh ? '#FFFFFF' : '#D6E7BA'}
                        />
                      )}
                    </g>
                  ) : (
                    <g>
                      {(isHovered || isSelected) && (
                        <line
                          x1={cx}
                          y1={cy}
                          x2={cx}
                          y2={baseY}
                          stroke={isHigh ? '#C49A64' : '#648575'}
                          strokeWidth={1.2}
                          strokeDasharray="3 3"
                        />
                      )}
                      <circle
                        cx={cx}
                        cy={cy}
                        r={isHovered || isSelected ? 7.5 : isFlagged ? 6 : 4.5}
                        fill={isHigh ? '#C49A64' : isLow ? '#648575' : '#193C31'}
                        stroke="#FFFFFF"
                        strokeWidth={2}
                      />
                    </g>
                  )}

                  {/* Numeric value directly above bar */}
                  {showValueAboveBar && (
                    <text
                      x={cx}
                      y={Math.max(padTop - 9, (viewMode === 'bars' ? y : cy) - 9)}
                      textAnchor="middle"
                      className={`font-mono text-[10.5px] tabular-nums ${
                        isHigh
                          ? 'fill-[#966C36] font-semibold'
                          : isSelected || isHovered
                            ? 'fill-[#193C31] font-semibold'
                            : 'fill-[#222925] font-medium'
                      }`}
                    >
                      {formatAxisTick(datum.value, valueDecimals)}
                    </text>
                  )}

                  {/* Accessible non-color marker for flagged anomaly periods */}
                  {isFlagged && (
                    <text
                      x={cx}
                      y={padTop + plotHeight + 30}
                      textAnchor="middle"
                      className={`text-[8.5px] font-semibold ${
                        isHigh ? 'fill-[#966C36]' : 'fill-[#587767]'
                      }`}
                    >
                      {isHigh ? '▲ High' : '▼ Low'}
                    </text>
                  )}

                  {renderXLabel && (
                    <text
                      x={cx}
                      y={padTop + plotHeight + 18}
                      textAnchor="middle"
                      className={`text-[11px] ${
                        isHigh
                          ? 'fill-[#966C36] font-semibold'
                          : isSelected || isHovered
                            ? 'fill-[#193C31] font-semibold'
                            : 'fill-[#586B60]'
                      }`}
                    >
                      {datum.shortLabel}
                    </text>
                  )}
                </g>
              );
            })}

            {/* X-axis label */}
            <text
              x={padLeft + plotWidth / 2}
              y={svgHeight - 6}
              textAnchor="middle"
              className="fill-[#586B60] text-[11px]"
            >
              {xAxisLabel}
            </text>
          </svg>

          {/* Subtle floating translucent tooltip following hovered bar */}
          {hoveredPoint && (
            <div
              aria-hidden="true"
              style={{
                left: `${Math.min(78, Math.max(22, (hoveredPoint.cx / svgWidth) * 100))}%`,
                top: `${Math.max(4, ((hoveredPoint.cy - 18) / svgHeight) * 100)}%`,
                transform: 'translate(-50%, -100%)',
              }}
              className="pointer-events-none hidden sm:block absolute z-20 px-3 py-2 rounded-xl bg-[#193C31]/95 text-white text-[11px] shadow-atlasDark border border-[#D6E7BA]/25 whitespace-nowrap transition-transform duration-100"
            >
              <p className="font-semibold text-[#D6E7BA]">{hoveredPoint.datum.fullLabel}</p>
              <p className="font-mono font-semibold mt-0.5">
                {formatAxisTick(hoveredPoint.datum.value, valueDecimals)} {unit}
              </p>
              {hoveredPoint.datum.secondaryText && (
                <p className="text-[10px] text-white/75 mt-0.5">{hoveredPoint.datum.secondaryText}</p>
              )}
              {classificationTag(hoveredPoint.datum.classification) && (
                <p className="text-[10px] text-[#E6C79C] font-medium mt-0.5">
                  {classificationTag(hoveredPoint.datum.classification)}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
