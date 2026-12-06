import React from 'react';
import type { CopilotChartSpec } from '../types/energy';

interface CopilotChartsProps {
  charts: CopilotChartSpec[];
}

function fmtNum(n: number, unit?: string): string {
  if (!Number.isFinite(n)) return '0';
  const formatted = new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: Math.abs(n) >= 100 ? 1 : 2,
  }).format(n);
  if (unit === '₹') return `₹${formatted}`;
  return unit ? `${formatted} ${unit}` : formatted;
}

const BarSeriesChart: React.FC<{ chart: Extract<CopilotChartSpec, { kind: 'bar_series' }> }> = ({
  chart,
}) => {
  const maxVal = Math.max(1, ...chart.items.map((it) => it.value));
  const hasHighAnomaly = chart.items.some((it) => it.tone === 'anomaly_high');
  const hasLowAnomaly = chart.items.some((it) => it.tone === 'anomaly_low');

  return (
    <figure
      className="rounded-xl border border-[#D8DED3] bg-[#F4F3EC]/70 p-3 space-y-2.5"
      aria-label={chart.title}
    >
      <figcaption className="flex flex-col gap-0.5">
        <span className="text-xs font-semibold text-[#193C31]">{chart.title}</span>
        {chart.subtitle && <span className="text-[11px] text-[#586B60]">{chart.subtitle}</span>}
      </figcaption>

      <div className="space-y-1.5">
        {chart.items.map((item) => {
          const pct = Math.max(2, Math.min(100, (item.value / maxVal) * 100));
          const barColor =
            item.tone === 'anomaly_high'
              ? 'bg-[#C49A64]'
              : item.tone === 'anomaly_low'
                ? 'bg-[#648575]'
                : 'bg-[#193C31]';
          return (
            <div key={item.label} className="grid grid-cols-[58px_1fr_auto] items-center gap-2">
              <span className="text-[11px] font-mono tabular-nums text-[#586B60] truncate">
                {item.label}
              </span>
              <div className="h-3 rounded bg-white border border-[#D8DED3]/80 overflow-hidden">
                <div
                  className={`h-full rounded-r ${barColor} transition-all duration-300`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className="text-[11px] font-mono tabular-nums text-[#222925] text-right whitespace-nowrap">
                {fmtNum(item.value)} {chart.unit}
              </span>
            </div>
          );
        })}
      </div>

      {(hasHighAnomaly || hasLowAnomaly) && (
        <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-[#D8DED3]/70 text-[10.5px] text-[#586B60]">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-[#193C31]" aria-hidden="true" />
            Ordinary
          </span>
          {hasHighAnomaly && (
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-[#C49A64]" aria-hidden="true" />
              Higher than expected
            </span>
          )}
          {hasLowAnomaly && (
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-[#648575]" aria-hidden="true" />
              Lower than expected
            </span>
          )}
        </div>
      )}
    </figure>
  );
};

const ComparisonPairChart: React.FC<{
  chart: Extract<CopilotChartSpec, { kind: 'comparison_pair' }>;
}> = ({ chart }) => {
  return (
    <figure
      className="rounded-xl border border-[#D8DED3] bg-[#F4F3EC]/70 p-3 space-y-2.5"
      aria-label={chart.title}
    >
      <figcaption className="flex flex-col gap-0.5">
        <span className="text-xs font-semibold text-[#193C31]">{chart.title}</span>
        {chart.subtitle && <span className="text-[11px] text-[#586B60]">{chart.subtitle}</span>}
      </figcaption>

      <div className="space-y-2.5">
        {chart.metrics.map((m) => {
          const maxVal = Math.max(1, m.baseline, m.optimized);
          const basePct = Math.max(2, (m.baseline / maxVal) * 100);
          const optPct = Math.max(2, (m.optimized / maxVal) * 100);
          const delta = m.optimized - m.baseline;
          const isReduction = delta <= 0;
          return (
            <div key={m.label} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-[#222925]">{m.label}</span>
                <span
                  className={`font-mono tabular-nums font-medium ${
                    isReduction ? 'text-[#193C31]' : 'text-[#7C531E]'
                  }`}
                >
                  {delta === 0
                    ? 'No change'
                    : isReduction
                      ? `−${fmtNum(Math.abs(delta), m.unit)}`
                      : `+${fmtNum(delta, m.unit)}`}
                  {m.reductionPercent !== undefined && m.reductionPercent !== 0
                    ? ` (${m.reductionPercent > 0 ? '−' : '+'}${Math.abs(m.reductionPercent).toFixed(1)}%)`
                    : ''}
                </span>
              </div>
              <div className="space-y-1">
                <div className="grid grid-cols-[62px_1fr_auto] items-center gap-1.5">
                  <span className="text-[10.5px] text-[#586B60]">Baseline</span>
                  <div className="h-2.5 rounded bg-white border border-[#D8DED3]/80 overflow-hidden">
                    <div
                      className="h-full bg-[#648575]/65 rounded-r"
                      style={{ width: `${basePct}%` }}
                    />
                  </div>
                  <span className="text-[10.5px] font-mono tabular-nums text-[#586B60] whitespace-nowrap">
                    {fmtNum(m.baseline, m.unit)}
                  </span>
                </div>
                <div className="grid grid-cols-[62px_1fr_auto] items-center gap-1.5">
                  <span className="text-[10.5px] text-[#193C31] font-medium">Compared</span>
                  <div className="h-2.5 rounded bg-white border border-[#D8DED3]/80 overflow-hidden">
                    <div
                      className={`h-full rounded-r ${isReduction ? 'bg-[#193C31]' : 'bg-[#C49A64]'}`}
                      style={{ width: `${optPct}%` }}
                    />
                  </div>
                  <span className="text-[10.5px] font-mono tabular-nums text-[#193C31] font-medium whitespace-nowrap">
                    {fmtNum(m.optimized, m.unit)}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </figure>
  );
};

const SlabBreakdownChart: React.FC<{
  chart: Extract<CopilotChartSpec, { kind: 'slab_breakdown' }>;
}> = ({ chart }) => {
  const maxCharge = Math.max(1, ...chart.slabs.map((s) => s.chargeInr));
  return (
    <figure
      className="rounded-xl border border-[#D8DED3] bg-[#F4F3EC]/70 p-3 space-y-2.5"
      aria-label={chart.title}
    >
      <figcaption className="flex items-start justify-between gap-2">
        <div>
          <span className="block text-xs font-semibold text-[#193C31]">{chart.title}</span>
          {chart.subtitle && (
            <span className="block text-[11px] text-[#586B60]">{chart.subtitle}</span>
          )}
        </div>
        <span className="font-mono text-xs font-semibold tabular-nums text-[#193C31] whitespace-nowrap">
          {fmtNum(chart.totalCostInr, '₹')}
        </span>
      </figcaption>

      <div className="space-y-1.5">
        {chart.slabs.map((slab, idx) => {
          const pct = slab.chargeInr > 0 ? Math.max(3, (slab.chargeInr / maxCharge) * 100) : 0;
          return (
            <div key={idx} className="space-y-0.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#222925] font-medium">
                  {slab.label}{' '}
                  <span className="text-[#586B60] font-normal font-mono">
                    @ ₹{slab.ratePerKwh}/kWh
                  </span>
                </span>
                <span className="font-mono tabular-nums text-[#222925]">
                  {fmtNum(slab.unitsKwh)} kWh · {fmtNum(slab.chargeInr, '₹')}
                </span>
              </div>
              <div className="h-2 rounded bg-white border border-[#D8DED3]/80 overflow-hidden">
                <div
                  className="h-full bg-[#193C31] rounded-r"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {chart.fixedChargeInr > 0 && (
        <div className="flex items-center justify-between pt-1.5 border-t border-[#D8DED3]/70 text-[11px] text-[#586B60]">
          <span>Fixed monthly charge</span>
          <span className="font-mono tabular-nums">{fmtNum(chart.fixedChargeInr, '₹')}</span>
        </div>
      )}
    </figure>
  );
};

const ApplianceRankingChart: React.FC<{
  chart: Extract<CopilotChartSpec, { kind: 'appliance_ranking' }>;
}> = ({ chart }) => {
  const maxVal = Math.max(1, ...chart.items.map((it) => it.current));
  return (
    <figure
      className="rounded-xl border border-[#D8DED3] bg-[#F4F3EC]/70 p-3 space-y-2.5"
      aria-label={chart.title}
    >
      <figcaption className="flex flex-col gap-0.5">
        <span className="text-xs font-semibold text-[#193C31]">{chart.title}</span>
        {chart.subtitle && <span className="text-[11px] text-[#586B60]">{chart.subtitle}</span>}
      </figcaption>

      <div className="space-y-2">
        {chart.items.map((item) => {
          const curPct = Math.max(2, (item.current / maxVal) * 100);
          const altPct =
            item.alternative !== undefined ? Math.max(2, (item.alternative / maxVal) * 100) : null;
          return (
            <div key={item.label} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-[#222925] truncate">
                  {item.label}
                  {item.meta && (
                    <span className="ml-1.5 text-[10.5px] font-normal text-[#586B60] font-mono">
                      {item.meta}
                    </span>
                  )}
                </span>
                {item.saving !== undefined && item.saving > 0 ? (
                  <span className="font-mono tabular-nums text-[#193C31] font-medium whitespace-nowrap">
                    −{fmtNum(item.saving)} {chart.unit}
                  </span>
                ) : (
                  <span className="font-mono tabular-nums text-[#586B60] whitespace-nowrap">
                    {fmtNum(item.current)} {chart.unit}
                  </span>
                )}
              </div>
              <div className="relative h-3 rounded bg-white border border-[#D8DED3]/80 overflow-hidden">
                <div
                  className="absolute inset-y-0 left-0 bg-[#D6E7BA] border-r border-[#648575]/40"
                  style={{ width: `${curPct}%` }}
                />
                {altPct !== null ? (
                  <div
                    className="absolute inset-y-0 left-0 bg-[#193C31]"
                    style={{ width: `${altPct}%` }}
                  />
                ) : (
                  <div
                    className="absolute inset-y-0 left-0 bg-[#648575]"
                    style={{ width: `${curPct}%` }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center gap-3 pt-1 border-t border-[#D8DED3]/70 text-[10.5px] text-[#586B60]">
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-[#193C31]" aria-hidden="true" />
          Efficient load
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-[#D6E7BA] border border-[#648575]/40" aria-hidden="true" />
          Saved vs current
        </span>
      </div>
    </figure>
  );
};

export const CopilotCharts: React.FC<CopilotChartsProps> = React.memo(({ charts }) => {
  if (!charts || charts.length === 0) return null;
  return (
    <div className="space-y-2.5 my-2">
      {charts.map((chart) => {
        switch (chart.kind) {
          case 'bar_series':
            return <BarSeriesChart key={chart.id} chart={chart} />;
          case 'comparison_pair':
            return <ComparisonPairChart key={chart.id} chart={chart} />;
          case 'slab_breakdown':
            return <SlabBreakdownChart key={chart.id} chart={chart} />;
          case 'appliance_ranking':
            return <ApplianceRankingChart key={chart.id} chart={chart} />;
        }
      })}
    </div>
  );
});

CopilotCharts.displayName = 'CopilotCharts';
