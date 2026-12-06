import { describe, expect, it } from 'vitest';
import { createInitialDemoBundle } from '../../data/demo';
import {
  createSlidingWindowRateLimiter,
  getPublicAiStatus,
  isSafeAiEndpointUrl,
  readAiServerConfig,
  runProviderAiAnalysis,
  type AiServerConfig,
} from '../../server/aiAdapter';
import type { ReductionGoal, UsageRecord, WorkspaceBundle } from '../../types/energy';
import {
  aiAnalyzeRequestSchema,
  aiStructuredResponseSchema,
  auditAiNumericalClaims,
  buildAiPromptMessages,
  buildNonIdentifyingAiPayload,
} from '../aiValidation';
import { evaluateRecordAnomaly } from '../anomaly';
import { evaluateAllGoals, evaluateGoalProgress } from '../goals';
import { detectDatasetOverlaps } from '../normalization';
import { generateDeterministicRecommendations } from '../recommendations';
import {
  buildWorkspaceExportJson,
  buildWorkspaceReport,
  exportReportSummaryToCsv,
} from '../reports';
import { createIllustrativeFlatTariff } from '../tariff';

function makeRecord(
  id: string,
  periodStart: string,
  periodEnd: string,
  consumptionKwh: number,
  actualCostInr: number | null = null,
  notes: string | null = null
): UsageRecord {
  return {
    id,
    siteId: 'site-1',
    periodStart,
    periodEnd,
    consumptionKwh,
    actualCostInr,
    source: 'manual',
    notes,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

function makeEmptyBundle(): WorkspaceBundle {
  const base = createInitialDemoBundle('school');
  return {
    ...base,
    site: {
      ...base.site,
      id: 'real-site-1',
      ownerId: 'uid-owner-123',
      name: 'St. Xavier Private Academy, 42 MG Road',
    },
    profile: {
      ...base.profile,
      siteId: 'real-site-1',
      operatingDaysPerWeek: null,
      scheduleNotes: null,
      holidayNotes: null,
    },
    records: [],
    appliances: [],
    scenarios: [],
    actions: [],
    goals: [],
    anomalyReviews: {},
    recommendationStates: {},
    isSyntheticDemo: false,
  };
}

// ---------------------------------------------------------------------------
// 1. Deterministic Recommendation Engine
// ---------------------------------------------------------------------------
describe('generateDeterministicRecommendations', () => {
  it('detects open elevated anomaly without inventing a root cause, plus deterministic ordering', () => {
    const bundle = createInitialDemoBundle('school');
    // Ensure saved scenario is not yet linked to an action so scenario rec fires too
    bundle.actions = [];
    const anomalies = bundle.records.map((r) => evaluateRecordAnomaly(r, bundle.records));
    const overlapAudit = detectDatasetOverlaps(bundle.records);

    const recs1 = generateDeterministicRecommendations(bundle, anomalies, overlapAudit);
    const recs2 = generateDeterministicRecommendations(bundle, anomalies, overlapAudit);

    // Strictly deterministic order
    expect(recs1.map((r) => r.key)).toEqual(recs2.map((r) => r.key));
    for (let i = 1; i < recs1.length; i += 1) {
      expect(recs1[i - 1].priorityScore).toBeGreaterThanOrEqual(recs1[i].priorityScore);
    }

    const anomalyRec = recs1.find((r) => r.category === 'anomaly_review');
    expect(anomalyRec).toBeDefined();
    expect(anomalyRec?.estimatedMonthlySavingKwh).toBeNull();
    expect(anomalyRec?.impactBasis).toBe('not_calculable');
    expect(anomalyRec?.summary.toLowerCase()).toContain('no root cause is assumed');

    // Unlinked saved scenario appears
    const scenarioRec = recs1.find((r) => r.category === 'saved_scenario');
    expect(scenarioRec).toBeDefined();
    expect(scenarioRec?.impactBasis).toBe('simulated_scenario');
    expect(scenarioRec?.estimatedMonthlySavingKwh).toBeGreaterThan(0);

    // Standby, preset replacement, and runtime optimization appear when present
    expect(recs1.some((r) => r.category === 'runtime_optimization')).toBe(true);
    expect(recs1.some((r) => r.category === 'efficient_replacement')).toBe(true);
    expect(recs1.some((r) => r.category === 'standby_reduction')).toBe(true);

    // Illustrative tariff/emission provenance check
    expect(recs1.some((r) => r.key === 'data_quality_provenance')).toBe(true);
  });

  it('flags a recent upward trend (>= 8% daily delta) when latest month is not already flagged as anomaly', () => {
    const bundle = makeEmptyBundle();
    bundle.records = [
      makeRecord('r1', '2026-09-01', '2026-09-30', 300), // 10 kWh/day
      makeRecord('r2', '2026-10-01', '2026-10-31', 356.5), // 11.5 kWh/day (+15%)
    ];
    const anomalies = bundle.records.map((r) => evaluateRecordAnomaly(r, bundle.records));
    const overlapAudit = detectDatasetOverlaps(bundle.records);

    const recs = generateDeterministicRecommendations(bundle, anomalies, overlapAudit);
    const trendRec = recs.find((r) => r.category === 'trend_watch');
    expect(trendRec).toBeDefined();
    expect(trendRec?.estimatedMonthlySavingKwh).toBeNull();
    expect(trendRec?.impactBasis).toBe('not_calculable');
  });

  it('handles empty workspace cleanly and flags data-quality history & schedule gaps', () => {
    const bundle = makeEmptyBundle();
    const overlapAudit = detectDatasetOverlaps(bundle.records);
    const recs = generateDeterministicRecommendations(bundle, [], overlapAudit);

    expect(recs.some((r) => r.key === 'data_quality_history')).toBe(true);
    expect(recs.some((r) => r.key === 'data_quality_schedule')).toBe(true);
    expect(recs.some((r) => r.key === 'data_quality_overlaps')).toBe(false);
    expect(recs.every((r) => r.estimatedMonthlySavingKwh === null)).toBe(true);
  });

  it('flags overlapping billing periods with high confidence', () => {
    const bundle = makeEmptyBundle();
    bundle.records = [
      makeRecord('r1', '2026-09-01', '2026-09-30', 300),
      makeRecord('r2', '2026-09-15', '2026-10-15', 310),
    ];
    const overlapAudit = detectDatasetOverlaps(bundle.records);
    const recs = generateDeterministicRecommendations(bundle, [], overlapAudit);

    const overlapRec = recs.find((r) => r.key === 'data_quality_overlaps');
    expect(overlapRec).toBeDefined();
    expect(overlapRec?.confidence).toBe('high');
  });
});

// ---------------------------------------------------------------------------
// 2. Reduction Goal Progress Evaluation
// ---------------------------------------------------------------------------
describe('evaluateGoalProgress & evaluateAllGoals', () => {
  const tariff = createIllustrativeFlatTariff('site-1', 7, 0);

  function makeGoal(overrides: Partial<ReductionGoal> = {}): ReductionGoal {
    return {
      id: 'g1',
      siteId: 'site-1',
      title: 'Cut monthly use',
      metricType: 'kwh',
      targetValue: 50,
      baselineKwh: 500,
      baselineCostInr: 3500,
      baselinePeriodStart: '2026-08-01',
      baselinePeriodEnd: '2026-08-30', // 30 inclusive days
      baselineRecordId: 'base',
      baselineLabel: 'Aug 2026',
      targetDate: '2026-12-31',
      linkedScenarioId: null,
      notes: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      ...overrides,
    };
  }

  it('returns baseline_missing when baseline or target is zero/negative/NaN', () => {
    const resZero = evaluateGoalProgress(makeGoal({ baselineKwh: 0 }), [], tariff);
    const resNeg = evaluateGoalProgress(makeGoal({ targetValue: -10 }), [], tariff);
    expect(resZero.status).toBe('baseline_missing');
    expect(resNeg.status).toBe('baseline_missing');
    expect(resZero.progressPercent).toBe(0);
  });

  it('returns awaiting_data when no recorded period strictly follows the baseline', () => {
    const records = [makeRecord('base', '2026-08-01', '2026-08-30', 500, 3500)];
    const res = evaluateGoalProgress(makeGoal(), records, tariff);
    expect(res.status).toBe('awaiting_data');
    expect(res.observedReductionKwh).toBeNull();
    expect(res.progressPercent).toBe(0);
  });

  it('evaluates kwh goal across achieved, on_track, and behind states strictly from recorded bills', () => {
    const base = makeRecord('base', '2026-08-01', '2026-08-30', 500, 3500);

    const achieved = evaluateGoalProgress(
      makeGoal({ targetValue: 50 }),
      [base, makeRecord('sep', '2026-09-01', '2026-09-30', 440, 3080)],
      tariff
    );
    expect(achieved.status).toBe('achieved');
    expect(achieved.observedReductionKwh).toBeCloseTo(60, 5);
    expect(achieved.progressPercent).toBe(100);
    expect(achieved.usedDailyNormalization).toBe(false);

    const onTrack = evaluateGoalProgress(
      makeGoal({ targetValue: 50 }),
      [base, makeRecord('sep', '2026-09-01', '2026-09-30', 470, 3290)],
      tariff
    );
    expect(onTrack.status).toBe('on_track');
    expect(onTrack.progressPercent).toBeCloseTo(60, 5);

    const behind = evaluateGoalProgress(
      makeGoal({ targetValue: 50 }),
      [base, makeRecord('sep', '2026-09-01', '2026-09-30', 520, 3640)],
      tariff
    );
    expect(behind.status).toBe('behind');
    expect(behind.observedReductionKwh).toBeCloseTo(-20, 5);
    expect(behind.progressPercent).toBe(0);
  });

  it('supports percent and cost_inr goals, daily normalization, and keeps simulated scenario separate', () => {
    const demo = createInitialDemoBundle('school');
    const scenario = demo.scenarios[0];
    const base = makeRecord('base', '2026-08-01', '2026-08-30', 300, 2100); // 30 days = 10 kWh/day
    // 31-day month using 279 kWh = 9 kWh/day -> normalized to 30 days = 270 kWh (30 kWh / 10% saved)
    const oct = makeRecord('oct', '2026-10-01', '2026-10-31', 279, 1953);

    const pctGoal = evaluateGoalProgress(
      makeGoal({
        metricType: 'percent',
        targetValue: 10,
        baselineKwh: 300,
        baselineCostInr: 2100,
        linkedScenarioId: scenario.id,
      }),
      [base, oct],
      tariff,
      demo.scenarios
    );
    expect(pctGoal.usedDailyNormalization).toBe(true);
    expect(pctGoal.normalizedComparisonKwh).toBeCloseTo(270, 5);
    expect(pctGoal.observedReductionPercent).toBeCloseTo(10, 5);
    expect(pctGoal.status).toBe('achieved');
    expect(pctGoal.linkedScenarioSimulatedKwh).toBe(scenario.summarySnapshot.savedKwh);
    expect(pctGoal.causalityDisclaimer.toLowerCase()).toContain('recorded electricity bills');

    const costGoal = evaluateGoalProgress(
      makeGoal({
        metricType: 'cost_inr',
        targetValue: 210,
        baselineKwh: 300,
        baselineCostInr: 2100,
      }),
      [base, oct],
      tariff
    );
    expect(costGoal.observedReductionCostInr).toBeCloseTo(210, 5);
    expect(costGoal.status).toBe('achieved');

    const sorted = evaluateAllGoals(
      [
        makeGoal({ id: 'later', targetDate: '2027-03-01' }),
        makeGoal({ id: 'sooner', targetDate: '2026-11-30' }),
      ],
      [base, oct],
      tariff
    );
    expect(sorted.map((e) => e.goal.id)).toEqual(['sooner', 'later']);
  });
});

// ---------------------------------------------------------------------------
// 3. Reports, Safe CSV Formula Neutralization & JSON Export
// ---------------------------------------------------------------------------
describe('buildWorkspaceReport, exportReportSummaryToCsv & buildWorkspaceExportJson', () => {
  it('builds accurate totals and neutralizes spreadsheet formula injection in CSV cells', () => {
    const bundle = createInitialDemoBundle('household');
    bundle.site.name = '=SUM(A1:A10)';
    bundle.records[0] = { ...bundle.records[0], notes: '+cmd|\' /C calc\'!A0' };
    bundle.actions[0] = { ...bundle.actions[0], title: '@IMPORTXML("http://evil")', notes: '-1+1' };

    const anomalies = bundle.records.map((r) => evaluateRecordAnomaly(r, bundle.records));
    const overlapAudit = detectDatasetOverlaps(bundle.records);
    const recs = generateDeterministicRecommendations(bundle, anomalies, overlapAudit);
    const goalEvals = evaluateAllGoals(bundle.goals, bundle.records, bundle.tariff, bundle.scenarios);

    const report = buildWorkspaceReport(
      bundle,
      anomalies,
      recs,
      goalEvals,
      'all',
      undefined,
      undefined,
      '2026-12-06T00:00:00.000Z'
    );
    expect(report.recordCount).toBe(bundle.records.length);
    expect(report.isSyntheticDemo).toBe(true);
    expect(report.methodologyNotes[0]).toContain('Synthetic demonstration dataset');

    const csv = exportReportSummaryToCsv(report);
    expect(csv).toContain("'=SUM(A1:A10)");
    expect(csv).toContain("'+cmd|");
    expect(csv).toContain("'@IMPORTXML");
    expect(csv).toContain("'-1+1");

    const jsonStr = buildWorkspaceExportJson(bundle, '2026-12-06T00:00:00.000Z');
    const parsed = JSON.parse(jsonStr) as { schema: string; records: unknown[]; actions: unknown[] };
    expect(parsed.schema).toBe('wattwise-workspace-export');
    expect(parsed.records.length).toBe(bundle.records.length);
    expect(parsed.actions.length).toBe(bundle.actions.length);
  });
});

// ---------------------------------------------------------------------------
// 4. Non-Identifying AI Payload, Schema Validation & Numerical Claim Audit
// ---------------------------------------------------------------------------
describe('aiValidation helpers', () => {
  it('strips site name, emails, UIDs, and free-form notes from AI payload', () => {
    const bundle = makeEmptyBundle();
    bundle.site.name = 'Secret Principal Residence 99 Elm Street';
    bundle.site.ownerId = 'uid_sensitive_999';
    bundle.profile.scheduleNotes = 'Contact principal@school.edu.in at 9876543210';
    bundle.records = [
      makeRecord(
        'r1',
        '2026-10-01',
        '2026-10-31',
        410,
        2870,
        'Bill paid by rahul.sharma@example.com receipt #ABC123'
      ),
    ];

    const anomalies = bundle.records.map((r) => evaluateRecordAnomaly(r, bundle.records));
    const overlap = detectDatasetOverlaps(bundle.records);
    const recs = generateDeterministicRecommendations(bundle, anomalies, overlap);
    const goalEvals = evaluateAllGoals(bundle.goals, bundle.records, bundle.tariff, bundle.scenarios);

    const payload = buildNonIdentifyingAiPayload(bundle, anomalies, recs, goalEvals);
    const serialized = JSON.stringify(payload);

    expect(serialized).not.toContain('Secret Principal Residence');
    expect(serialized).not.toContain('uid_sensitive_999');
    expect(serialized).not.toContain('principal@school.edu.in');
    expect(serialized).not.toContain('rahul.sharma@example.com');
    expect(serialized).not.toContain('9876543210');

    const reqCheck = aiAnalyzeRequestSchema.safeParse({
      siteId: 'site_abc-123',
      task: 'explain_findings',
      language: 'en',
      payload,
    });
    expect(reqCheck.success).toBe(true);

    const prompt = buildAiPromptMessages('explain_findings', 'hi', payload);
    expect(prompt.system).toContain('Hindi');
  });

  it('passes grounded numbers and flags unsupported invented claims', () => {
    const bundle = createInitialDemoBundle('school');
    const anomalies = bundle.records.map((r) => evaluateRecordAnomaly(r, bundle.records));
    const overlap = detectDatasetOverlaps(bundle.records);
    const recs = generateDeterministicRecommendations(bundle, anomalies, overlap);
    const goalEvals = evaluateAllGoals(bundle.goals, bundle.records, bundle.tariff, bundle.scenarios);
    const payload = buildNonIdentifyingAiPayload(bundle, anomalies, recs, goalEvals);

    const grounded = aiStructuredResponseSchema.parse({
      summary: 'August recorded 510 kWh across 31 days at an illustrative flat rate of ₹7/kWh.',
      keyInsights: ['November dropped to 288 kWh.'],
      anomalyInterpretations: [],
      prioritizedRecommendationKeys: [],
      conservationPlanSteps: [],
      limitations: ['Synthetic dataset.'],
    });
    expect(auditAiNumericalClaims(grounded, payload)).toHaveLength(0);

    const hallucinated = aiStructuredResponseSchema.parse({
      summary: 'You could instantly save 9999 kWh and ₹45000 per month.',
      keyInsights: [],
      anomalyInterpretations: [],
      prioritizedRecommendationKeys: [],
      conservationPlanSteps: [],
      limitations: [],
    });
    const warnings = auditAiNumericalClaims(hallucinated, payload);
    expect(warnings.length).toBeGreaterThanOrEqual(2);
    expect(warnings.some((w) => w.includes('9999'))).toBe(true);
    expect(warnings.some((w) => w.includes('45000'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 5. Server-Side External AI Adapter (URL validation, rate limiter, providers)
// ---------------------------------------------------------------------------
describe('server/aiAdapter', () => {
  it('accepts public https URLs and rejects insecure, private, loopback, metadata, and credentialed URLs', () => {
    expect(isSafeAiEndpointUrl('https://api.openai.com/v1/chat/completions')).toBe(true);
    expect(isSafeAiEndpointUrl('https://api.anthropic.com/v1/messages')).toBe(true);

    const rejected = [
      '',
      'not-a-url',
      'http://api.openai.com/v1/chat/completions',
      'https://localhost/v1/chat',
      'https://sub.localhost/v1/chat',
      'https://printer.local/v1',
      'https://service.internal/v1',
      'https://metadata.google.internal/computeMetadata/v1',
      'https://127.0.0.1/v1',
      'https://10.0.0.1/v1',
      'https://172.16.0.1/v1',
      'https://192.168.1.1/v1',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/v1',
      'https://[fe80::1]/v1',
      'https://[fd12::1]/v1',
      'https://user:pass@api.openai.com/v1/chat',
    ];
    for (const url of rejected) {
      expect(isSafeAiEndpointUrl(url), `Expected rejection for ${url}`).toBe(false);
    }
  });

  it('never leaks API keys or endpoints in getPublicAiStatus', () => {
    const cfg = readAiServerConfig({
      AI_PROVIDER_TYPE: 'openai_compatible',
      AI_PROVIDER_ENDPOINT: 'https://api.openai.com/v1/chat/completions',
      AI_MODEL_ID: 'gpt-4o-mini',
      AI_API_KEY: 'sk-super-secret-value',
      AI_MAX_REQUESTS_PER_MINUTE: '12',
    });
    expect(cfg.configured).toBe(true);
    const status = getPublicAiStatus(cfg);
    expect(status).toEqual({
      configured: true,
      providerType: 'openai_compatible',
      modelConfigured: true,
      maxRequestsPerMinute: 12,
    });
    expect(JSON.stringify(status)).not.toContain('sk-super-secret-value');
    expect(JSON.stringify(status)).not.toContain('api.openai.com');
  });

  it('enforces sliding-window rate limits with retryAfterSeconds', () => {
    const limiter = createSlidingWindowRateLimiter(60_000);
    expect(limiter.check('u1', 2, 1_000).allowed).toBe(true);
    expect(limiter.check('u1', 2, 2_000).allowed).toBe(true);
    const blocked = limiter.check('u1', 2, 3_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    // Allowed again after window expires
    expect(limiter.check('u1', 2, 62_000).allowed).toBe(true);
  });

  const sampleBundle = createInitialDemoBundle('school');
  const sampleAnoms = sampleBundle.records.map((r) => evaluateRecordAnomaly(r, sampleBundle.records));
  const sampleRecs = generateDeterministicRecommendations(
    sampleBundle,
    sampleAnoms,
    detectDatasetOverlaps(sampleBundle.records)
  );
  const samplePayload = buildNonIdentifyingAiPayload(
    sampleBundle,
    sampleAnoms,
    sampleRecs,
    evaluateAllGoals(sampleBundle.goals, sampleBundle.records, sampleBundle.tariff, sampleBundle.scenarios)
  );
  const validRecKey = samplePayload.deterministicRecommendations[0].key;

  const openAiConfig: AiServerConfig = {
    configured: true,
    providerType: 'openai_compatible',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    modelId: 'test-model',
    apiKey: 'test-key',
    timeoutMs: 5_000,
    maxRequestsPerMinute: 10,
    maxTokens: 500,
  };

  it('returns 503 AI_NOT_CONFIGURED when credentials are missing', async () => {
    const unconfigured = readAiServerConfig({});
    const res = await runProviderAiAnalysis({
      config: unconfigured,
      task: 'explain_findings',
      language: 'en',
      payload: samplePayload,
    });
    expect(res.status).toBe(503);
    expect(res.body.ok).toBe(false);
    if (!res.body.ok) expect(res.body.code).toBe('AI_NOT_CONFIGURED');
  });

  it('parses OpenAI-compatible 200 response and strips hallucinated recommendation keys', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: 'August peaked at 510 kWh.',
                  keyInsights: ['November dropped to 288 kWh.'],
                  anomalyInterpretations: [],
                  prioritizedRecommendationKeys: [
                    { key: validRecKey, rationale: 'Highest score.', suggestedOrder: 1 },
                    { key: 'hallucinated_key_xyz', rationale: 'Fake.', suggestedOrder: 2 },
                  ],
                  conservationPlanSteps: [
                    {
                      step: 'Inspect August bill.',
                      timeframe: 'Week 1',
                      linkedRecommendationKey: 'hallucinated_key_xyz',
                      note: '',
                    },
                  ],
                  limitations: [],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const res = await runProviderAiAnalysis({
      config: openAiConfig,
      task: 'prioritize_recommendations',
      language: 'en',
      payload: samplePayload,
      fetchImpl: mockFetch,
    });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    if (res.body.ok) {
      expect(res.body.data).toBeDefined();
      expect(res.body.data?.prioritizedRecommendationKeys.map((p) => p.key)).toEqual([validRecKey]);
      expect(res.body.data?.conservationPlanSteps[0].linkedRecommendationKey).toBeNull();
      expect(res.body.ungroundedNumberWarnings).toHaveLength(0);
    }
  });

  it('parses Anthropic-compatible 200 response wrapped in JSON code fence', async () => {
    const anthropicConfig: AiServerConfig = {
      ...openAiConfig,
      providerType: 'anthropic_compatible',
      endpoint: 'https://api.anthropic.com/v1/messages',
    };
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          content: [
            {
              type: 'text',
              text: '```json\n{"summary":"November was 288 kWh.","keyInsights":[],"anomalyInterpretations":[],"prioritizedRecommendationKeys":[],"conservationPlanSteps":[],"limitations":[]}\n```',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const res = await runProviderAiAnalysis({
      config: anthropicConfig,
      task: 'explain_findings',
      language: 'en',
      payload: samplePayload,
      fetchImpl: mockFetch,
    });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it('handles provider HTTP 500, malformed JSON, and AbortError timeout cleanly', async () => {
    const failFetch: typeof fetch = async () => new Response('boom', { status: 500 });
    const failRes = await runProviderAiAnalysis({
      config: openAiConfig,
      task: 'explain_findings',
      language: 'en',
      payload: samplePayload,
      fetchImpl: failFetch,
    });
    expect(failRes.status).toBe(502);
    if (!failRes.body.ok) expect(failRes.body.code).toBe('PROVIDER_ERROR');

    const badJsonFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: 'Not JSON at all' } }] }),
        { status: 200 }
      );
    const badJsonRes = await runProviderAiAnalysis({
      config: openAiConfig,
      task: 'explain_findings',
      language: 'en',
      payload: samplePayload,
      fetchImpl: badJsonFetch,
    });
    expect(badJsonRes.status).toBe(502);
    if (!badJsonRes.body.ok) expect(badJsonRes.body.code).toBe('INVALID_AI_RESPONSE');

    const timeoutFetch: typeof fetch = async () => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    };
    const timeoutRes = await runProviderAiAnalysis({
      config: openAiConfig,
      task: 'explain_findings',
      language: 'en',
      payload: samplePayload,
      fetchImpl: timeoutFetch,
    });
    expect(timeoutRes.status).toBe(504);
    if (!timeoutRes.body.ok) expect(timeoutRes.body.code).toBe('PROVIDER_TIMEOUT');
  });
});
