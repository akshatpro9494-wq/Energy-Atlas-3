import React, { useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { AnimatedNumber, SpringProgressBar } from '../../components/MotionPrimitives';
import type { AiConceptId, AppLanguage } from '../../types/energy';

interface LearnInteractiveDemoProps {
  topicId: AiConceptId;
  language: AppLanguage;
}

const WattsVsKwhDemo: React.FC<{ isHi: boolean }> = ({ isHi }) => {
  const prefersReduced = useReducedMotion();
  const [watts, setWatts] = useState(1000);
  const [hours, setHours] = useState(2);
  const kwh = (watts * hours) / 1000;
  const costInr = kwh * 7;
  const spinDuration = watts > 0 ? Math.max(0.7, Math.min(6, 3200 / watts)) : 0;

  return (
    <div className="rounded-xl border border-[#D8DED3] bg-gradient-to-br from-[#F4F3EC] to-white p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#193C31]">
          {isHi ? 'इंटरैक्टिव प्रयोग · मीटर डिस्क' : 'Interactive lab · Utility meter'}
        </p>
        <span className="font-mono text-xs text-[#586B60] tabular-nums">
          {watts} W × {hours} h ÷ 1000
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
        <div className="md:col-span-5 flex items-center gap-4">
          <svg
            viewBox="0 0 110 92"
            className="w-24 h-20 shrink-0"
            role="img"
            aria-label={`Utility meter running at ${watts} watts consuming ${kwh.toFixed(2)} kilowatt-hours`}
          >
            <rect x="6" y="8" width="98" height="76" rx="12" fill="#193C31" />
            <rect x="16" y="18" width="78" height="26" rx="5" fill="#F4F3EC" />
            <text
              x="55"
              y="35"
              textAnchor="middle"
              className="fill-[#193C31] font-mono text-[11px] font-semibold"
            >
              {kwh.toFixed(2)} kWh
            </text>
            {/* Spinning aluminum induction wheel */}
            <rect x="20" y="54" width="70" height="14" rx="7" fill="#112A22" />
            <g>
              <line
                x1="28"
                y1="61"
                x2="82"
                y2="61"
                stroke="#D6E7BA"
                strokeWidth="3.5"
                strokeDasharray="10 8"
                strokeLinecap="round"
                style={
                  !prefersReduced && spinDuration > 0
                    ? {
                        animation: `atlasFlowDash ${spinDuration.toFixed(2)}s linear infinite`,
                      }
                    : undefined
                }
              />
            </g>
          </svg>
          <div className="space-y-0.5 tabular-nums">
            <p className="font-mono text-xl font-semibold text-[#193C31]">
              <AnimatedNumber value={kwh} format={(v) => `${v.toFixed(2)} kWh`} durationMs={240} />
            </p>
            <p className="text-xs text-[#586B60]">
              {isHi ? '₹7/kWh पर अनुमान:' : 'Illustrative at ₹7/kWh:'}{' '}
              <span className="font-mono font-medium text-[#222925]">₹{costInr.toFixed(2)}</span>
            </p>
          </div>
        </div>

        <div className="md:col-span-7 space-y-3">
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <label htmlFor="demo-watts" className="font-medium text-[#222925]">
                {isHi ? 'उपकरण शक्ति (Watts)' : 'Appliance power (Watts)'}
              </label>
              <span className="font-mono text-[#193C31] tabular-nums">{watts} W</span>
            </div>
            <input
              id="demo-watts"
              type="range"
              min={60}
              max={2000}
              step={20}
              value={watts}
              onChange={(e) => setWatts(Number(e.target.value))}
              className="w-full atlas-slider"
            />
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <label htmlFor="demo-hours" className="font-medium text-[#222925]">
                {isHi ? 'चलने का समय (घंटे)' : 'Run duration (hours)'}
              </label>
              <span className="font-mono text-[#193C31] tabular-nums">{hours} h</span>
            </div>
            <input
              id="demo-hours"
              type="range"
              min={0.5}
              max={12}
              step={0.5}
              value={hours}
              onChange={(e) => setHours(Number(e.target.value))}
              className="w-full atlas-slider"
            />
          </div>
        </div>
      </div>
    </div>
  );
};

const BillingNormalizationDemo: React.FC<{ isHi: boolean }> = ({ isHi }) => {
  const [dailyKwh, setDailyKwh] = useState(12);
  const [daysB, setDaysB] = useState(34);
  const daysA = 28;
  const totalA = dailyKwh * daysA;
  const totalB = dailyKwh * daysB;
  const rawDiffPct = ((totalB - totalA) / totalA) * 100;
  const maxTotal = Math.max(totalA, totalB, 1);

  return (
    <div className="rounded-xl border border-[#D8DED3] bg-gradient-to-br from-[#F4F3EC] to-white p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#193C31]">
          {isHi ? 'इंटरैक्टिव प्रयोग · बिल अवधि तुलना' : 'Interactive lab · Billing length bias'}
        </p>
        <span className="font-mono text-xs text-[#8C642D] tabular-nums">
          {isHi ? 'कच्चा अंतर:' : 'Raw bill gap:'} {rawDiffPct >= 0 ? '+' : ''}
          {rawDiffPct.toFixed(1)}% · {isHi ? 'दैनिक अंतर: 0.0%' : 'Daily rate gap: 0.0%'}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1">
          <div className="flex justify-between text-xs">
            <label htmlFor="demo-daily-rate" className="font-medium text-[#222925]">
              {isHi ? 'समान दैनिक उपयोग' : 'Same daily habit'}
            </label>
            <span className="font-mono text-[#193C31] tabular-nums">{dailyKwh} kWh/day</span>
          </div>
          <input
            id="demo-daily-rate"
            type="range"
            min={4}
            max={30}
            step={1}
            value={dailyKwh}
            onChange={(e) => setDailyKwh(Number(e.target.value))}
            className="w-full atlas-slider"
          />
        </div>
        <div className="space-y-1">
          <div className="flex justify-between text-xs">
            <label htmlFor="demo-days-b" className="font-medium text-[#222925]">
              {isHi ? 'दूसरे बिल के दिन (बनाम 28 दिन)' : 'Second bill length (vs. 28 days)'}
            </label>
            <span className="font-mono text-[#193C31] tabular-nums">{daysB} days</span>
          </div>
          <input
            id="demo-days-b"
            type="range"
            min={26}
            max={38}
            step={1}
            value={daysB}
            onChange={(e) => setDaysB(Number(e.target.value))}
            className="w-full atlas-slider"
          />
        </div>
      </div>

      <div className="space-y-2.5 text-xs">
        <div className="space-y-1">
          <div className="flex justify-between tabular-nums">
            <span className="text-[#586B60]">
              {isHi ? `बिल A (${daysA} दिन)` : `Bill A (${daysA} days)`}
            </span>
            <span className="font-mono font-medium text-[#193C31]">
              {totalA} kWh ({dailyKwh.toFixed(1)} kWh/day)
            </span>
          </div>
          <SpringProgressBar
            percent={(totalA / maxTotal) * 100}
            fillClassName="bg-[#648575]"
            ariaLabel={`Bill A ${totalA} kWh`}
          />
        </div>
        <div className="space-y-1">
          <div className="flex justify-between tabular-nums">
            <span className="text-[#586B60]">
              {isHi ? `बिल B (${daysB} दिन)` : `Bill B (${daysB} days)`}
            </span>
            <span className="font-mono font-medium text-[#8C642D]">
              {totalB} kWh ({dailyKwh.toFixed(1)} kWh/day)
            </span>
          </div>
          <SpringProgressBar
            percent={(totalB / maxTotal) * 100}
            fillClassName={Math.abs(rawDiffPct) >= 12 ? 'bg-[#C49A64]' : 'bg-[#193C31]'}
            ariaLabel={`Bill B ${totalB} kWh`}
          />
        </div>
      </div>
    </div>
  );
};

const ProgressiveSlabDemo: React.FC<{ isHi: boolean }> = ({ isHi }) => {
  const [usage, setUsage] = useState(380);
  const [saving, setSaving] = useState(50);

  const calcSlabBill = (kwh: number) => {
    const s1 = Math.min(kwh, 100);
    const s2 = Math.min(Math.max(0, kwh - 100), 200);
    const s3 = Math.max(0, kwh - 300);
    return {
      s1,
      s2,
      s3,
      total: s1 * 4 + s2 * 6.5 + s3 * 9,
    };
  };

  const base = calcSlabBill(usage);
  const opt = calcSlabBill(Math.max(0, usage - saving));
  const moneySaved = base.total - opt.total;
  const maxRef = 500;

  return (
    <div className="rounded-xl border border-[#D8DED3] bg-gradient-to-br from-[#F4F3EC] to-white p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#193C31]">
          {isHi ? 'इंटरैक्टिव प्रयोग · स्लैब बचत' : 'Interactive lab · Top-slab savings'}
        </p>
        <span className="font-mono text-xs font-semibold text-[#193C31] tabular-nums">
          {isHi ? 'बचत:' : 'Avoided:'} ₹{moneySaved.toFixed(0)} (
          {saving > 0 ? `₹${(moneySaved / saving).toFixed(2)}/kWh` : '₹0/kWh'})
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1">
          <div className="flex justify-between text-xs">
            <label htmlFor="demo-slab-usage" className="font-medium text-[#222925]">
              {isHi ? 'मासिक खपत' : 'Monthly usage'}
            </label>
            <span className="font-mono text-[#193C31] tabular-nums">{usage} kWh</span>
          </div>
          <input
            id="demo-slab-usage"
            type="range"
            min={80}
            max={500}
            step={10}
            value={usage}
            onChange={(e) => {
              const next = Number(e.target.value);
              setUsage(next);
              if (saving > next) setSaving(next);
            }}
            className="w-full atlas-slider"
          />
        </div>
        <div className="space-y-1">
          <div className="flex justify-between text-xs">
            <label htmlFor="demo-slab-save" className="font-medium text-[#222925]">
              {isHi ? 'कटौती (kWh)' : 'Conservation cut'}
            </label>
            <span className="font-mono text-[#193C31] tabular-nums">−{saving} kWh</span>
          </div>
          <input
            id="demo-slab-save"
            type="range"
            min={0}
            max={Math.min(180, usage)}
            step={10}
            value={saving}
            onChange={(e) => setSaving(Number(e.target.value))}
            className="w-full atlas-slider"
          />
        </div>
      </div>

      {/* Stacked slab bar */}
      <div className="space-y-2">
        <div className="h-5 w-full rounded-lg bg-[#E4E8DF] overflow-hidden flex">
          <div
            style={{ width: `${(opt.s1 / maxRef) * 100}%` }}
            className="h-full bg-[#648575] transition-all duration-200"
            title="Slab 1 (0–100 kWh @ ₹4)"
          />
          <div
            style={{ width: `${(opt.s2 / maxRef) * 100}%` }}
            className="h-full bg-[#193C31] transition-all duration-200"
            title="Slab 2 (101–300 kWh @ ₹6.50)"
          />
          <div
            style={{ width: `${(opt.s3 / maxRef) * 100}%` }}
            className="h-full bg-[#C49A64] transition-all duration-200"
            title="Slab 3 (300+ kWh @ ₹9)"
          />
          <div
            style={{ width: `${(saving / maxRef) * 100}%` }}
            className="h-full bg-[#D6E7BA] border-l border-dashed border-[#193C31] transition-all duration-200"
            title="Trimmed units"
          />
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#586B60] tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#648575]" />
            0–100 kWh (₹4)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#193C31]" />
            101–300 kWh (₹6.50)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#C49A64]" />
            300+ kWh (₹9)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#D6E7BA] border border-[#193C31]/40" />
            {isHi ? 'बची यूनिट' : 'Trimmed top units'}
          </span>
        </div>
      </div>
    </div>
  );
};

const CarbonMixDemo: React.FC<{ isHi: boolean }> = ({ isHi }) => {
  const [preset, setPreset] = useState<'low' | 'default' | 'high'>('default');
  const sampleKwh = 422.4;
  const factors = {
    low: {
      val: 0.32,
      labelEn: 'High-renewable mix (0.32)',
      labelHi: 'अधिक नवीकरणीय (0.32)',
    },
    default: {
      val: 0.727,
      labelEn: 'WattWise illustrative (0.727)',
      labelHi: 'WattWise उदाहरण (0.727)',
    },
    high: {
      val: 0.92,
      labelEn: 'Coal-heavy grid (0.92)',
      labelHi: 'कोयला-प्रधान ग्रिड (0.92)',
    },
  };
  const current = factors[preset];
  const kg = sampleKwh * current.val;

  return (
    <div className="rounded-xl border border-[#D8DED3] bg-gradient-to-br from-[#F4F3EC] to-white p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#193C31]">
          {isHi
            ? 'इंटरैक्टिव प्रयोग · 422.4 kWh पर उत्सर्जन'
            : 'Interactive lab · Same 422.4 kWh across grid mixes'}
        </p>
        <span className="font-mono text-sm font-semibold text-[#193C31] tabular-nums">
          <AnimatedNumber value={kg} format={(v) => `${v.toFixed(1)} kg CO₂e`} durationMs={260} />
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        {(['low', 'default', 'high'] as const).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setPreset(key)}
            aria-pressed={preset === key}
            className={`min-h-[40px] px-3 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
              preset === key
                ? 'bg-[#193C31] text-white border-[#193C31]'
                : 'bg-white text-[#222925] border-[#D8DED3] hover:bg-[#E2EBD6]'
            }`}
          >
            {isHi ? factors[key].labelHi : factors[key].labelEn}
          </button>
        ))}
      </div>

      <SpringProgressBar
        percent={(current.val / 1.0) * 100}
        fillClassName={preset === 'high' ? 'bg-[#C49A64]' : 'bg-[#193C31]'}
        ariaLabel={`Estimated emissions ${kg.toFixed(1)} kg CO2e`}
      />
    </div>
  );
};

export const LearnInteractiveDemo: React.FC<LearnInteractiveDemoProps> = ({
  topicId,
  language,
}) => {
  const isHi = language === 'hi';
  if (topicId === 'watts-vs-kwh') return <WattsVsKwhDemo isHi={isHi} />;
  if (topicId === 'reading-bills') return <BillingNormalizationDemo isHi={isHi} />;
  if (topicId === 'tariffs') return <ProgressiveSlabDemo isHi={isHi} />;
  if (topicId === 'carbon-emissions') return <CarbonMixDemo isHi={isHi} />;
  return null;
};
