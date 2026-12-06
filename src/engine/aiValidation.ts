import { z } from 'zod';
import type {
  AiConceptId,
  AiStructuredResponse,
  AiTaskType,
  AnomalyEvaluation,
  AppLanguage,
  DeterministicRecommendation,
  GoalProgressEvaluation,
  WorkspaceBundle,
} from '../types/energy.js';
import { calculateAverageDailyUsage, sortRecordsChronologically } from './normalization.js';

/**
 * Strictly non-identifying analytical summary sent to an optional external AI provider.
 * Intentionally excludes user emails, UIDs, site names, street addresses, notes containing
 * free-form text, and billing receipts.
 */
export const nonIdentifyingAiPayloadSchema = z.object({
  siteType: z.enum(['school', 'household']),
  operatingDaysPerWeek: z.number().int().min(1).max(7).nullable(),
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
  tariffType: z.enum(['flat', 'progressive_slab']),
  tariffIsIllustrative: z.boolean(),
  flatRatePerKwh: z.number().finite().min(0).max(10_000),
  emissionFactorKgPerKwh: z.number().finite().min(0).max(10),
  emissionProvenance: z.enum(['illustrative', 'sourced']),
  recordSummary: z.object({
    count: z.number().int().min(0).max(500),
    recentPeriods: z
      .array(
        z.object({
          periodLabel: z.string().max(40),
          days: z.number().int().min(1).max(366),
          consumptionKwh: z.number().finite().min(0).max(100_000_000),
          averageDailyKwh: z.number().finite().min(0).max(10_000_000),
          hasActualBill: z.boolean(),
        })
      )
      .max(12),
  }),
  flaggedAnomalies: z
    .array(
      z.object({
        periodLabel: z.string().max(40),
        classification: z.enum(['higher_than_expected', 'lower_than_expected']),
        consumptionKwh: z.number().finite().min(0),
        averageDailyKwh: z.number().finite().min(0),
        baselineMedianDailyKwh: z.number().finite().min(0).nullable(),
        deviationPercent: z.number().finite().nullable(),
        reviewStatus: z.enum(['open', 'reviewed', 'dismissed']),
      })
    )
    .max(8),
  applianceSummary: z
    .array(
      z.object({
        category: z.string().max(40),
        quantity: z.number().int().min(0).max(100_000),
        powerWatts: z.number().finite().min(0).max(1_000_000),
        hoursPerDay: z.number().finite().min(0).max(24),
        daysPerMonth: z.number().int().min(0).max(31),
        dutyCycle: z.number().finite().gt(0).lte(1),
        standbyWatts: z.number().finite().min(0).max(10_000),
        standbyHoursPerDay: z.number().finite().min(0).max(24),
      })
    )
    .max(25),
  savedScenarioSummary: z
    .array(
      z.object({
        baselineKwh: z.number().finite().min(0),
        optimizedKwh: z.number().finite().min(0),
        savedKwh: z.number().finite().min(0),
        reductionPercent: z.number().finite().min(0).max(100),
        savedCostInr: z.number().finite().min(0),
        isSimplifiedEstimate: z.boolean(),
      })
    )
    .max(10),
  deterministicRecommendations: z
    .array(
      z.object({
        key: z.string().max(128),
        category: z.string().max(40),
        title: z.string().max(160),
        difficulty: z.enum(['low', 'medium', 'high']),
        confidence: z.enum(['high', 'medium', 'low']),
        priorityScore: z.number().finite().min(0).max(100),
        estimatedMonthlySavingKwh: z.number().finite().min(0).nullable(),
        estimatedMonthlySavingInr: z.number().finite().min(0).nullable(),
        impactBasis: z.enum(['simulated_scenario', 'appliance_estimate', 'not_calculable']),
      })
    )
    .max(12),
  goalSummary: z
    .array(
      z.object({
        metricType: z.enum(['kwh', 'percent', 'cost_inr']),
        targetValue: z.number().finite().gt(0),
        baselineKwh: z.number().finite().gt(0),
        observedReductionKwh: z.number().finite().nullable(),
        status: z.enum(['achieved', 'on_track', 'behind', 'awaiting_data', 'baseline_missing']),
      })
    )
    .max(8),
});

export type NonIdentifyingAiPayload = z.infer<typeof nonIdentifyingAiPayloadSchema>;

export const aiConceptIdSchema = z.enum([
  'watts-vs-kwh',
  'reading-bills',
  'tariffs',
  'carbon-emissions',
  'anomalies',
  'limitations',
]);

export const aiAnalyzeRequestSchema = z.object({
  siteId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid site identifier.'),
  task: z.enum([
    'explain_findings',
    'interpret_anomalies',
    'prioritize_recommendations',
    'conservation_plan',
    'explain_audit',
    'educational_concept',
  ]),
  language: z.enum(['en', 'hi']).default('en'),
  conceptId: aiConceptIdSchema.optional(),
  payload: nonIdentifyingAiPayloadSchema,
});

export type AiAnalyzeRequest = z.infer<typeof aiAnalyzeRequestSchema>;

export const aiStructuredResponseSchema: z.ZodType<AiStructuredResponse> = z.object({
  summary: z.string().trim().min(1).max(1200),
  keyInsights: z.array(z.string().trim().min(1).max(400)).max(8).default([]),
  anomalyInterpretations: z
    .array(
      z.object({
        periodLabel: z.string().trim().min(1).max(60),
        observation: z.string().trim().min(1).max(500),
        possibleFactorsToCheck: z.array(z.string().trim().min(1).max(200)).max(5).default([]),
        caution: z.string().trim().min(1).max(300),
      })
    )
    .max(8)
    .default([]),
  prioritizedRecommendationKeys: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(128),
        rationale: z.string().trim().min(1).max(400),
        suggestedOrder: z.number().int().min(1).max(20),
      })
    )
    .max(12)
    .default([]),
  conservationPlanSteps: z
    .array(
      z.object({
        step: z.string().trim().min(1).max(400),
        timeframe: z.string().trim().min(1).max(80),
        linkedRecommendationKey: z.string().trim().max(128).nullable().default(null),
        note: z.string().trim().max(300).default(''),
      })
    )
    .max(10)
    .default([]),
  limitations: z.array(z.string().trim().min(1).max(300)).max(8).default([]),
});

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Strips all personally identifying and free-form text fields from a workspace bundle
 * before transmitting analytical metrics to an external AI provider.
 */
export function buildNonIdentifyingAiPayload(
  bundle: WorkspaceBundle,
  anomalies: AnomalyEvaluation[],
  recommendations: DeterministicRecommendation[],
  goalEvaluations: GoalProgressEvaluation[]
): NonIdentifyingAiPayload {
  const ordered = sortRecordsChronologically(bundle.records, 'asc');
  const recent = ordered.slice(-12);

  return {
    siteType: bundle.site.siteType,
    operatingDaysPerWeek: bundle.profile.operatingDaysPerWeek,
    currencyCode: bundle.site.currencyCode,
    tariffType: bundle.tariff.tariffType,
    tariffIsIllustrative: bundle.tariff.isIllustrative,
    flatRatePerKwh: round2(bundle.tariff.flatRatePerKwh),
    emissionFactorKgPerKwh: round2(bundle.emissionFactor.valueKgCo2ePerKwh),
    emissionProvenance: bundle.emissionFactor.provenanceStatus,
    recordSummary: {
      count: bundle.records.length,
      recentPeriods: recent.map((r) => {
        const norm = calculateAverageDailyUsage(r.consumptionKwh, r.periodStart, r.periodEnd);
        return {
          periodLabel: `${r.periodStart.slice(0, 7)}`,
          days: norm.days,
          consumptionKwh: round2(r.consumptionKwh),
          averageDailyKwh: round2(norm.averageDailyKwh),
          hasActualBill: r.actualCostInr !== null,
        };
      }),
    },
    flaggedAnomalies: anomalies
      .filter(
        (a) =>
          a.classification === 'higher_than_expected' ||
          a.classification === 'lower_than_expected'
      )
      .slice(-8)
      .map((a) => ({
        periodLabel: a.periodStart.slice(0, 7),
        classification: a.classification as 'higher_than_expected' | 'lower_than_expected',
        consumptionKwh: round2(a.consumptionKwh),
        averageDailyKwh: round2(a.averageDailyKwh),
        baselineMedianDailyKwh:
          a.baselineMedianDailyKwh !== null ? round2(a.baselineMedianDailyKwh) : null,
        deviationPercent: a.deviationPercent !== null ? round2(a.deviationPercent) : null,
        reviewStatus: a.reviewStatus,
      })),
    applianceSummary: bundle.appliances.slice(0, 25).map((item) => ({
      category: item.category,
      quantity: item.quantity,
      powerWatts: round2(item.powerWatts),
      hoursPerDay: round2(item.hoursPerDay),
      daysPerMonth: item.daysPerMonth,
      dutyCycle: round2(item.dutyCycle),
      standbyWatts: round2(item.standbyWatts),
      standbyHoursPerDay: round2(item.standbyHoursPerDay),
    })),
    savedScenarioSummary: bundle.scenarios.slice(0, 10).map((s) => ({
      baselineKwh: round2(s.summarySnapshot.baselineKwh),
      optimizedKwh: round2(s.summarySnapshot.optimizedKwh),
      savedKwh: round2(s.summarySnapshot.savedKwh),
      reductionPercent: round2(s.summarySnapshot.reductionPercent),
      savedCostInr: round2(s.summarySnapshot.savedCostInr),
      isSimplifiedEstimate: s.summarySnapshot.isSimplifiedEstimate,
    })),
    deterministicRecommendations: recommendations.slice(0, 12).map((rec) => ({
      key: rec.key,
      category: rec.category,
      title: rec.title,
      difficulty: rec.difficulty,
      confidence: rec.confidence,
      priorityScore: round2(rec.priorityScore),
      estimatedMonthlySavingKwh:
        rec.estimatedMonthlySavingKwh !== null ? round2(rec.estimatedMonthlySavingKwh) : null,
      estimatedMonthlySavingInr:
        rec.estimatedMonthlySavingInr !== null ? round2(rec.estimatedMonthlySavingInr) : null,
      impactBasis: rec.impactBasis,
    })),
    goalSummary: goalEvaluations.slice(0, 8).map((ev) => ({
      metricType: ev.goal.metricType,
      targetValue: round2(ev.goal.targetValue),
      baselineKwh: round2(ev.goal.baselineKwh),
      observedReductionKwh:
        ev.observedReductionKwh !== null ? round2(ev.observedReductionKwh) : null,
      status: ev.status,
    })),
  };
}

/**
 * Extracts numeric tokens representing energy/currency/percentage magnitudes from AI output
 * and compares them against the deterministic numbers provided in the request payload.
 * Flags any unsupported numerical claims so users always know deterministic values remain authoritative.
 */
function collectAllowedNumbers(value: unknown, bucket: Set<number>): void {
  if (typeof value === 'number' && Number.isFinite(value)) {
    bucket.add(Math.abs(value));
    bucket.add(Math.round(Math.abs(value)));
    bucket.add(Math.round(Math.abs(value) * 10) / 10);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectAllowedNumbers(item, bucket);
    return;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectAllowedNumbers(v, bucket);
    }
  }
}

export function auditAiNumericalClaims(
  response: AiStructuredResponse,
  payload: NonIdentifyingAiPayload
): string[] {
  const allowed = new Set<number>();
  collectAllowedNumbers(payload, allowed);

  // Also allow simple totals derived directly from recent periods / years present in labels
  const recentTotalKwh = payload.recordSummary.recentPeriods.reduce(
    (sum, p) => sum + p.consumptionKwh,
    0
  );
  if (recentTotalKwh > 0) {
    allowed.add(recentTotalKwh);
    allowed.add(Math.round(recentTotalKwh));
  }
  const recTotalKwh = payload.deterministicRecommendations.reduce(
    (sum, r) => sum + (r.estimatedMonthlySavingKwh ?? 0),
    0
  );
  if (recTotalKwh > 0) {
    allowed.add(recTotalKwh);
    allowed.add(Math.round(recTotalKwh));
  }
  for (const p of payload.recordSummary.recentPeriods) {
    const year = Number(p.periodLabel.slice(0, 4));
    if (Number.isFinite(year)) allowed.add(year);
  }

  const texts: string[] = [
    response.summary,
    ...response.keyInsights,
    ...response.anomalyInterpretations.flatMap((a) => [
      a.observation,
      a.caution,
      ...a.possibleFactorsToCheck,
    ]),
    ...response.prioritizedRecommendationKeys.map((p) => p.rationale),
    ...response.conservationPlanSteps.flatMap((s) => [s.step, s.note]),
  ];

  // Match numbers accompanied by energy, currency, power, carbon, or percent units
  const metricPattern =
    /(?:₹|rs\.?|inr)\s*([0-9][0-9,]*(?:\.[0-9]+)?)|([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:kwh|wh|watts?|w\b|%|percent|kg\s*co2e?|tonnes?|days?)/gi;

  const warnings: string[] = [];
  const seenTokens = new Set<string>();

  for (const text of texts) {
    let match: RegExpExecArray | null;
    metricPattern.lastIndex = 0;
    while ((match = metricPattern.exec(text)) !== null) {
      const rawNum = (match[1] ?? match[2] ?? '').replace(/,/g, '');
      const parsed = Number(rawNum);
      if (!Number.isFinite(parsed)) continue;
      // Small ordinal/timeframe counts (e.g. "7 days", "30 days", "100%") are routine phrasing
      if (match[0].toLowerCase().includes('day') && (parsed === 7 || parsed === 14 || parsed === 30 || parsed === 60 || parsed === 90)) {
        continue;
      }

      const isSupported = Array.from(allowed).some((ref) => {
        const tolerance = Math.max(0.5, ref * 0.02); // 2% rounding tolerance
        return Math.abs(ref - parsed) <= tolerance;
      });

      if (!isSupported) {
        const snippet = match[0].trim();
        if (!seenTokens.has(snippet)) {
          seenTokens.add(snippet);
          warnings.push(
            `Figure "${snippet}" in the AI explanation did not directly match the deterministic metrics submitted. Rely on WattWise's calculated values above.`
          );
        }
      }
    }
  }

  return warnings.slice(0, 6);
}

const CONCEPT_LABELS: Record<AiConceptId, string> = {
  'watts-vs-kwh': 'Watts (instantaneous power) versus kilowatt-hours (energy over time)',
  'reading-bills': 'Reading billing periods and inclusive daily normalization (kWh/day)',
  tariffs: 'Flat rate versus progressive slab electricity tariffs',
  'carbon-emissions': 'Grid emission factors and provenance labels (illustrative vs. sourced)',
  anomalies: 'Statistical anomaly screening using preceding Median and MAD',
  limitations: 'Simulated appliance estimates versus observed utility bill reductions',
};

export function buildAiPromptMessages(
  task: AiTaskType,
  language: AppLanguage,
  payload: NonIdentifyingAiPayload,
  conceptId?: AiConceptId
): { system: string; user: string } {
  const languageDirective =
    language === 'hi'
      ? 'Respond in clear, natural Hindi (Devanagari script) for text fields, while keeping JSON keys, recommendation keys, and units (kWh, ₹, %, CO₂e) exact.'
      : 'Respond in clear, restrained, factual English suitable for a school administrator, student, or household member.';

  const conceptFocus = conceptId ? CONCEPT_LABELS[conceptId] : CONCEPT_LABELS['watts-vs-kwh'];

  const taskDirective: Record<AiTaskType, string> = {
    explain_findings:
      'Summarize the workspace electricity record pattern, tariff/emission provenance, appliance composition, and saved scenario context without inventing causes.',
    interpret_anomalies:
      'Interpret only the flagged anomalies provided. Offer possible operational factors to verify (e.g., occupancy, weather, schedule changes, billing-length changes) without asserting a definitive root cause.',
    prioritize_recommendations:
      'Order the existing deterministicRecommendation keys from highest practical priority to lowest, explaining why using ONLY their provided confidence, difficulty, and estimated savings.',
    conservation_plan:
      'Draft a practical, phased conservation plan referencing the existing deterministicRecommendation keys, keeping observed consumption strictly distinct from simulated savings.',
    explain_audit:
      'Explain the appliance inventory composition and saved virtual auditor scenarios in plain language. Clearly distinguish estimated appliance baselines and simulated savings from recorded historical bills, and note if progressive tariff calculations are simplified estimates.',
    educational_concept: `Teach the concept "${conceptFocus}" clearly for students and families, tying examples strictly to the numbers already present in this workspace JSON without inventing extra readings or savings.`,
  };

  const system = [
    'You are an analytical explainer for WattWise, a software-only electricity awareness tool.',
    'STRICT RULES:',
    '1. Never invent electricity readings, bill totals, savings numbers, appliance wattages, or causes of anomalies.',
    '2. Cite ONLY numbers explicitly present in the provided JSON data. If an impact is null, state that it is not calculable from current data.',
    '3. Keep simulated appliance savings strictly distinct from recorded historical consumption.',
    '4. Only reference recommendation keys that exist verbatim in deterministicRecommendations.',
    '5. Output ONLY a single valid JSON object matching this exact schema (no markdown fences, no commentary):',
    '{"summary":string,"keyInsights":string[],"anomalyInterpretations":[{"periodLabel":string,"observation":string,"possibleFactorsToCheck":string[],"caution":string}],"prioritizedRecommendationKeys":[{"key":string,"rationale":string,"suggestedOrder":number}],"conservationPlanSteps":[{"step":string,"timeframe":string,"linkedRecommendationKey":string|null,"note":string}],"limitations":string[]}',
    languageDirective,
  ].join('\n');

  const user = JSON.stringify({
    task,
    ...(task === 'educational_concept' && conceptId ? { conceptId } : {}),
    instruction: taskDirective[task],
    data: payload,
  });

  return { system, user };
}
