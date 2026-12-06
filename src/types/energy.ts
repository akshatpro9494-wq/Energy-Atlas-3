export type WorkspaceMode = 'school' | 'household';

export type AppRoute =
  | 'landing'
  | 'auth'
  | 'onboarding'
  | 'overview'
  | 'analysis'
  | 'auditor'
  | 'actions'
  | 'reports'
  | 'learn'
  | 'settings';

export type AppLanguage = 'en' | 'hi';

export type AnalysisTab = 'history' | 'records' | 'investigations';

export type DateRangePreset = 'last_6' | 'last_12' | 'all' | 'custom';

export type MemberRole = 'owner' | 'admin' | 'member' | 'viewer';

export type RecordSource = 'manual' | 'csv_import' | 'onboarding' | 'synthetic_demo';

export type TariffType = 'flat' | 'progressive_slab';

export type ProvenanceStatus = 'illustrative' | 'sourced';

export type AnomalyClassification =
  | 'higher_than_expected'
  | 'lower_than_expected'
  | 'ordinary_variation'
  | 'insufficient_data';

export type AnomalyReviewStatus = 'open' | 'reviewed' | 'dismissed';

export type AnomalyMethod =
  | 'modified_z_mad'
  | 'zero_variance_fallback'
  | 'zero_baseline_fallback'
  | 'insufficient_history';

// ---------------------------------------------------------------------------
// Preserved P0 interfaces
// ---------------------------------------------------------------------------
export interface MonthlyConsumptionRecord {
  month: string;
  shortMonth: string;
  kwh: number;
  highlight?: boolean;
  note?: string;
}

export interface DemoDataset {
  mode: WorkspaceMode;
  label: string;
  subtitle: string;
  ratePerKwh: number;
  isSynthetic: true;
  records: MonthlyConsumptionRecord[];
}

export interface ApplianceInput {
  name: string;
  quantity: number;
  powerWatts: number;
  hoursPerDay: number;
  daysPerMonth: number;
  ratePerKwh: number;
  reductionHoursPerDay?: number;
}

export type ApplianceValidationErrors = Partial<Record<keyof ApplianceInput, string>>;

export interface ValidationResult {
  valid: boolean;
  errors: ApplianceValidationErrors;
}

export interface ConsumptionResult {
  baselineKwh: number;
  baselineCost: number;
  optimizedKwh: number;
  optimizedCost: number;
  savedKwh: number;
  savedCost: number;
  reductionPercent: number;
}

export interface SimulationEvaluation {
  valid: boolean;
  errors: ApplianceValidationErrors;
  result: ConsumptionResult;
}

// ---------------------------------------------------------------------------
// P1A Domain Entities (M03, M04, M05)
// ---------------------------------------------------------------------------
export interface Site {
  id: string;
  ownerId: string;
  name: string;
  siteType: WorkspaceMode;
  currencyCode: string;
  defaultRatePerKwh: number;
  role: MemberRole;
  createdAt: string;
  updatedAt: string;
}

export interface SiteProfile {
  id: string;
  siteId: string;
  operatingDaysPerWeek: number | null;
  scheduleNotes: string | null;
  holidayNotes: string | null;
  updatedAt: string;
}

export interface UsageRecord {
  id: string;
  siteId: string;
  periodStart: string; // ISO YYYY-MM-DD (inclusive)
  periodEnd: string; // ISO YYYY-MM-DD (inclusive)
  consumptionKwh: number;
  actualCostInr: number | null;
  source: RecordSource;
  notes: string | null;
  isSynthetic?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UsageRecordInput {
  periodStart: string;
  periodEnd: string;
  consumptionKwh: number;
  actualCostInr: number | null;
  source?: Exclude<RecordSource, 'synthetic_demo'>;
  notes: string | null;
}

export interface TariffSlab {
  id?: string;
  slabOrder: number;
  minKwh: number;
  maxKwh: number | null; // null = open-ended top slab
  ratePerKwh: number;
}

export interface TariffConfig {
  id: string;
  siteId: string;
  name: string;
  tariffType: TariffType;
  flatRatePerKwh: number;
  fixedChargeInr: number;
  isActive: boolean;
  isIllustrative: boolean;
  notes: string | null;
  slabs: TariffSlab[];
  updatedAt: string;
}

export interface SlabChargeBreakdown {
  slabOrder: number;
  minKwh: number;
  maxKwh: number | null;
  ratePerKwh: number;
  unitsKwh: number;
  chargeInr: number;
}

export interface CostBreakdown {
  tariffType: TariffType;
  consumptionKwh: number;
  energyChargeInr: number;
  fixedChargeInr: number;
  totalCostInr: number;
  effectiveRatePerKwh: number;
  isIllustrative: boolean;
  slabs: SlabChargeBreakdown[];
}

export interface ResolvedRecordBill {
  basis: 'actual' | 'estimated';
  amountInr: number;
  actualCostInr: number | null;
  estimatedCostInr: number;
  differenceInr: number | null;
  breakdown: CostBreakdown;
}

export interface EmissionFactor {
  id: string;
  siteId: string;
  valueKgCo2ePerKwh: number;
  unit: string;
  region: string;
  referenceYear: number;
  sourceName: string;
  sourceUrl: string | null;
  provenanceStatus: ProvenanceStatus;
  isActive: boolean;
  updatedAt: string;
}

export interface CarbonEstimate {
  consumptionKwh: number;
  emissionsKgCo2e: number;
  emissionsTonnesCo2e: number;
  factor: EmissionFactor;
}

export interface CalendarEvent {
  id: string;
  siteId: string;
  title: string;
  eventType: 'holiday' | 'exam' | 'vacation' | 'weather' | 'schedule_change' | 'other';
  startDate: string;
  endDate: string;
  notes: string | null;
}

export interface AnomalyReviewRecord {
  id: string;
  siteId: string;
  usageRecordId: string;
  status: AnomalyReviewStatus;
  userNote: string | null;
  updatedAt: string;
}

export interface PrecedingBaselinePoint {
  recordId: string;
  periodStart: string;
  periodEnd: string;
  days: number;
  consumptionKwh: number;
  averageDailyKwh: number;
}

export interface AnomalyEvaluation {
  usageRecordId: string;
  periodStart: string;
  periodEnd: string;
  days: number;
  consumptionKwh: number;
  averageDailyKwh: number;
  classification: AnomalyClassification;
  method: AnomalyMethod;
  baselineMedianDailyKwh: number | null;
  baselineMadDailyKwh: number | null;
  deviationPercent: number | null;
  modifiedZScore: number | null;
  comparableCount: number;
  excludedIncomparableCount: number;
  minHistoryRequired: number;
  precedingBaseline: PrecedingBaselinePoint[];
  summary: string;
  methodNote: string;
  reviewStatus: AnomalyReviewStatus;
  userNote: string | null;
}

export interface PeriodOverlapPair {
  firstId: string;
  secondId: string;
  firstStart: string;
  firstEnd: string;
  secondStart: string;
  secondEnd: string;
  isExactDuplicate: boolean;
}

export interface DatasetOverlapAudit {
  hasDuplicates: boolean;
  hasOverlaps: boolean;
  duplicatePairs: PeriodOverlapPair[];
  overlapPairs: PeriodOverlapPair[];
  affectedRecordIds: string[];
}

export type CsvRowStatus =
  | 'valid'
  | 'overlap_warning'
  | 'duplicate_existing'
  | 'duplicate_in_file'
  | 'invalid';

export interface CsvParsedRow {
  rowNumber: number; // 1-based line index including header (data starts at 2)
  raw: Record<string, string>;
  status: CsvRowStatus;
  errors: string[];
  warnings: string[];
  parsed: UsageRecordInput | null;
}

export interface CsvParseResult {
  valid: boolean;
  fatalError: string | null;
  headers: string[];
  totalDataRows: number;
  rows: CsvParsedRow[];
  counts: {
    valid: number;
    overlapWarning: number;
    duplicateExisting: number;
    duplicateInFile: number;
    invalid: number;
  };
}

export interface CsvImportSummary {
  insertedCount: number;
  skippedDuplicateCount: number;
  skippedOverlapCount: number;
  invalidCount: number;
  failedCount: number;
  errorMessage?: string;
}

export interface WorkspaceBundle {
  site: Site;
  profile: SiteProfile;
  records: UsageRecord[];
  tariff: TariffConfig;
  emissionFactor: EmissionFactor;
  calendarEvents: CalendarEvent[];
  anomalyReviews: Record<string, AnomalyReviewRecord>;
  appliances: ApplianceItem[];
  scenarios: AuditorScenario[];
  actions: ConservationAction[];
  goals: ReductionGoal[];
  recommendationStates: Record<string, RecommendationStateRecord>;
  isSyntheticDemo: boolean;
}

export interface ActionResult<T = void> {
  ok: boolean;
  data?: T;
  error?: string;
  isUnsavedPreview?: boolean;
}

// ---------------------------------------------------------------------------
// P1B.2 Virtual Energy Auditor Domain Entities
// ---------------------------------------------------------------------------
export type ApplianceCategory =
  | 'cooling'
  | 'lighting'
  | 'computing'
  | 'heating'
  | 'refrigeration'
  | 'electronics'
  | 'other';

export interface ApplianceItem {
  id: string;
  siteId: string;
  name: string;
  category: ApplianceCategory;
  quantity: number;
  powerWatts: number;
  hoursPerDay: number;
  daysPerMonth: number;
  dutyCycle: number; // fraction in (0, 1], e.g. 1.0 = continuous, 0.35 = 35% compressor cycling
  standbyWatts: number;
  standbyHoursPerDay: number; // must satisfy hoursPerDay + standbyHoursPerDay <= 24
  notes: string | null;
  sourcePresetKey: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApplianceItemInput {
  name: string;
  category: ApplianceCategory;
  quantity: number;
  powerWatts: number;
  hoursPerDay: number;
  daysPerMonth: number;
  dutyCycle: number;
  standbyWatts: number;
  standbyHoursPerDay: number;
  notes: string | null;
  sourcePresetKey?: string | null;
}

export interface AppliancePreset {
  key: string;
  mode: WorkspaceMode;
  name: string;
  category: ApplianceCategory;
  quantity: number;
  powerWatts: number;
  hoursPerDay: number;
  daysPerMonth: number;
  dutyCycle: number;
  standbyWatts: number;
  standbyHoursPerDay: number;
  notes: string;
  suggestedReplacementWatts?: number;
  suggestedReplacementLabel?: string;
}

export interface ApplianceIntervention {
  applianceId: string;
  enabled: boolean;
  runtimeReductionHoursPerDay: number;
  replacementWatts: number | null;
  standbyReductionHoursPerDay: number;
  replacementStandbyWatts: number | null;
}

export interface ScenarioApplianceSnapshot {
  applianceId: string;
  name: string;
  category: ApplianceCategory;
  quantity: number;
  powerWatts: number;
  hoursPerDay: number;
  daysPerMonth: number;
  dutyCycle: number;
  standbyWatts: number;
  standbyHoursPerDay: number;
  enabled: boolean;
  runtimeReductionHoursPerDay: number;
  replacementWatts: number | null;
  standbyReductionHoursPerDay: number;
  replacementStandbyWatts: number | null;
}

export interface ScenarioTariffSnapshot {
  name: string;
  tariffType: TariffType;
  flatRatePerKwh: number;
  fixedChargeInr: number;
  isIllustrative: boolean;
  slabs: Array<{
    slabOrder: number;
    minKwh: number;
    maxKwh: number | null;
    ratePerKwh: number;
  }>;
}

export interface ScenarioEmissionFactorSnapshot {
  valueKgCo2ePerKwh: number;
  unit: string;
  region: string;
  referenceYear: number;
  sourceName: string;
  sourceUrl: string | null;
  provenanceStatus: ProvenanceStatus;
}

export interface ScenarioWorkspaceBaselineSnapshot {
  kwh: number | null;
  sourceLabel: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  isSynthetic: boolean;
}

export type ScenarioCostMethod =
  | 'flat_rate'
  | 'progressive_full_bill'
  | 'progressive_simplified_appliance_only';

export interface ScenarioSummarySnapshot {
  baselineKwh: number;
  optimizedKwh: number;
  savedKwh: number;
  reductionPercent: number;
  baselineCostInr: number;
  optimizedCostInr: number;
  savedCostInr: number;
  savedEmissionsKgCo2e: number;
  costMethod: ScenarioCostMethod;
  isSimplifiedEstimate: boolean;
}

export interface AuditorScenario {
  id: string;
  siteId: string;
  name: string;
  description: string | null;
  applianceSnapshots: ScenarioApplianceSnapshot[];
  tariffSnapshot: ScenarioTariffSnapshot;
  emissionFactorSnapshot: ScenarioEmissionFactorSnapshot;
  workspaceBaselineSnapshot: ScenarioWorkspaceBaselineSnapshot;
  summarySnapshot: ScenarioSummarySnapshot;
  createdAt: string;
  updatedAt: string;
}

export interface AuditorScenarioInput {
  name: string;
  description: string | null;
  applianceSnapshots: ScenarioApplianceSnapshot[];
  tariffSnapshot: ScenarioTariffSnapshot;
  emissionFactorSnapshot: ScenarioEmissionFactorSnapshot;
  workspaceBaselineSnapshot: ScenarioWorkspaceBaselineSnapshot;
  summarySnapshot: ScenarioSummarySnapshot;
}

export interface ApplianceSimulationResult {
  applianceId: string;
  name: string;
  category: ApplianceCategory;
  enabled: boolean;
  activeBaselineKwh: number;
  standbyBaselineKwh: number;
  baselineKwh: number;
  activeOptimizedKwh: number;
  standbyOptimizedKwh: number;
  optimizedKwh: number;
  savedKwh: number;
  reductionPercent: number;
  // Non-overlapping marginal decomposition (sums strictly to savedKwh)
  attributedRuntimeSavingKwh: number;
  attributedReplacementSavingKwh: number;
  attributedStandbySavingKwh: number;
  // Standalone (isolated) savings for showing interaction overlap honestly
  standaloneRuntimeSavingKwh: number;
  standaloneReplacementSavingKwh: number;
  standaloneStandbySavingKwh: number;
  interactionOverlapKwh: number;
  interventionTypes: Array<'runtime' | 'replacement' | 'standby'>;
}

export interface MultiApplianceValidationError {
  applianceId: string;
  field: string;
  message: string;
}

export interface MultiApplianceSimulationResult {
  valid: boolean;
  errors: MultiApplianceValidationError[];
  items: ApplianceSimulationResult[];
  enabledCount: number;
  // Energy totals (estimated appliance load & simulated savings — distinct from recorded bills)
  activeBaselineKwh: number;
  standbyBaselineKwh: number;
  baselineKwh: number;
  activeOptimizedKwh: number;
  standbyOptimizedKwh: number;
  optimizedKwh: number;
  savedKwh: number;
  reductionPercent: number;
  // Decomposition totals
  attributedRuntimeSavingKwh: number;
  attributedReplacementSavingKwh: number;
  attributedStandbySavingKwh: number;
  interactionOverlapKwh: number;
  // Financial impact
  costMethod: ScenarioCostMethod;
  isSimplifiedEstimate: boolean;
  costMethodLabel: string;
  costMethodNote: string;
  baselineCostInr: number;
  optimizedCostInr: number;
  savedCostInr: number;
  effectiveSavingRatePerKwh: number;
  // Whole-bill progressive context when applicable
  wholeBillBaselineKwh: number | null;
  wholeBillOptimizedKwh: number | null;
  wholeBillBaselineInr: number | null;
  wholeBillOptimizedInr: number | null;
  // Carbon impact
  baselineEmissionsKgCo2e: number;
  optimizedEmissionsKgCo2e: number;
  savedEmissionsKgCo2e: number;
  savedEmissionsTonnesCo2e: number;
  emissionProvenance: ProvenanceStatus;
}

// ---------------------------------------------------------------------------
// P1C Domain Entities — Recommendations, Actions, Goals, Reports & AI
// ---------------------------------------------------------------------------
export type RecommendationCategory =
  | 'anomaly_review'
  | 'trend_watch'
  | 'saved_scenario'
  | 'standby_reduction'
  | 'efficient_replacement'
  | 'runtime_optimization'
  | 'data_quality';

export type RecommendationDifficulty = 'low' | 'medium' | 'high';
export type RecommendationConfidence = 'high' | 'medium' | 'low';

export interface DeterministicRecommendation {
  key: string; // stable deterministic identifier across recomputations
  category: RecommendationCategory;
  title: string;
  summary: string;
  practicalAction: string;
  evidence: string[];
  limitations: string;
  difficulty: RecommendationDifficulty;
  confidence: RecommendationConfidence;
  priorityScore: number; // deterministic ranking score (0..100)
  // Calculable estimated impact only — null when not defensibly calculable
  estimatedMonthlySavingKwh: number | null;
  estimatedMonthlySavingInr: number | null;
  estimatedMonthlySavingKgCo2e: number | null;
  impactBasis: 'simulated_scenario' | 'appliance_estimate' | 'not_calculable';
  impactNote: string | null;
  linkedScenarioId: string | null;
  linkedApplianceId: string | null;
  linkedRecordId: string | null;
}

export type ConservationActionStatus = 'planned' | 'in_progress' | 'completed';

export interface ConservationAction {
  id: string;
  siteId: string;
  title: string;
  description: string | null;
  category: RecommendationCategory;
  status: ConservationActionStatus;
  difficulty: RecommendationDifficulty;
  estimatedMonthlySavingKwh: number | null;
  estimatedMonthlySavingInr: number | null;
  linkedScenarioId: string | null;
  linkedRecommendationKey: string | null;
  targetDate: string | null; // YYYY-MM-DD or null
  notes: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConservationActionInput {
  title: string;
  description: string | null;
  category: RecommendationCategory;
  status: ConservationActionStatus;
  difficulty: RecommendationDifficulty;
  estimatedMonthlySavingKwh: number | null;
  estimatedMonthlySavingInr: number | null;
  linkedScenarioId: string | null;
  linkedRecommendationKey: string | null;
  targetDate: string | null;
  notes: string | null;
}

export type GoalMetricType = 'kwh' | 'percent' | 'cost_inr';

export interface ReductionGoal {
  id: string;
  siteId: string;
  title: string;
  metricType: GoalMetricType;
  targetValue: number; // kWh to reduce, % to reduce, or INR to reduce per comparable period
  baselineKwh: number;
  baselineCostInr: number | null;
  baselinePeriodStart: string | null;
  baselinePeriodEnd: string | null;
  baselineRecordId: string | null;
  baselineLabel: string;
  targetDate: string; // YYYY-MM-DD
  linkedScenarioId: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReductionGoalInput {
  title: string;
  metricType: GoalMetricType;
  targetValue: number;
  baselineKwh: number;
  baselineCostInr: number | null;
  baselinePeriodStart: string | null;
  baselinePeriodEnd: string | null;
  baselineRecordId: string | null;
  baselineLabel: string;
  targetDate: string;
  linkedScenarioId: string | null;
  notes: string | null;
}

export type GoalProgressStatus =
  | 'achieved'
  | 'on_track'
  | 'behind'
  | 'awaiting_data'
  | 'baseline_missing';

export interface GoalProgressEvaluation {
  goal: ReductionGoal;
  status: GoalProgressStatus;
  comparisonRecord: UsageRecord | null;
  comparisonPeriodLabel: string | null;
  normalizedComparisonKwh: number | null;
  observedReductionKwh: number | null; // positive = reduction, negative = increase
  observedReductionPercent: number | null;
  observedReductionCostInr: number | null;
  targetReductionKwh: number | null;
  targetReductionPercent: number | null;
  targetReductionCostInr: number | null;
  progressPercent: number; // clamped 0..100 for bar visualization
  rawProgressPercent: number | null; // unclamped exact %
  usedDailyNormalization: boolean;
  linkedScenarioSimulatedKwh: number | null;
  evidenceNote: string;
  causalityDisclaimer: string;
}

export type RecommendationReviewState = 'active' | 'dismissed' | 'saved';

export interface RecommendationStateRecord {
  id: string; // equals recommendationKey (sanitized)
  siteId: string;
  recommendationKey: string;
  state: RecommendationReviewState;
  updatedAt: string;
}

export type AiTaskType =
  | 'explain_findings'
  | 'interpret_anomalies'
  | 'prioritize_recommendations'
  | 'conservation_plan'
  | 'explain_audit'
  | 'educational_concept';

export type AiConceptId =
  | 'watts-vs-kwh'
  | 'reading-bills'
  | 'tariffs'
  | 'carbon-emissions'
  | 'anomalies'
  | 'limitations';

export interface AiStatusResponse {
  configured: boolean;
  providerType: 'openai_compatible' | 'anthropic_compatible' | null;
  modelConfigured: boolean;
  maxRequestsPerMinute: number;
  allowlistEnforced?: boolean;
  rateLimitBackend?: 'distributed' | 'instance_memory';
  distributedRateLimitRequired?: boolean;
  copilotSupported?: boolean;
  streamingSupported?: boolean;
  toolCallingProtocol?: 'native_with_structured_fallback';
}

export interface AiStructuredResponse {
  summary: string;
  keyInsights: string[];
  anomalyInterpretations: Array<{
    periodLabel: string;
    observation: string;
    possibleFactorsToCheck: string[];
    caution: string;
  }>;
  prioritizedRecommendationKeys: Array<{
    key: string;
    rationale: string;
    suggestedOrder: number;
  }>;
  conservationPlanSteps: Array<{
    step: string;
    timeframe: string;
    linkedRecommendationKey: string | null;
    note: string;
  }>;
  limitations: string[];
}

export type AiErrorCode =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'RATE_LIMITED'
  | 'RATE_LIMIT_UNAVAILABLE'
  | 'AI_NOT_CONFIGURED'
  | 'INVALID_REQUEST'
  | 'PROVIDER_ERROR'
  | 'PROVIDER_TIMEOUT'
  | 'INVALID_AI_RESPONSE'
  | 'ABORTED';

export interface AiAnalyzeApiResponse {
  ok: boolean;
  code?: AiErrorCode;
  error?: string;
  retryAfterSeconds?: number;
  data?: AiStructuredResponse;
  ungroundedNumberWarnings?: string[];
  providerMeta?: {
    providerType: 'openai_compatible' | 'anthropic_compatible';
    modelId: string;
    generatedAt: string;
  };
}

// ---------------------------------------------------------------------------
// Claude Energy Copilot Conversational Domain Types
// ---------------------------------------------------------------------------
export type CopilotToolName =
  | 'analyze_consumption_history'
  | 'compare_billing_periods'
  | 'get_anomalies'
  | 'calculate_tariff_bill'
  | 'simulate_appliance_scenario'
  | 'compare_efficient_appliances'
  | 'calculate_carbon_impact'
  | 'get_recommendations_and_goals'
  | 'propose_auditor_scenario'
  | 'propose_conservation_action';

export type CopilotToolProtocol = 'native' | 'structured_fallback' | 'none';

export type CopilotChartSpec =
  | {
      id: string;
      kind: 'bar_series';
      title: string;
      subtitle?: string;
      unit: string;
      items: Array<{
        label: string;
        value: number;
        secondaryValue?: number;
        secondaryLabel?: string;
        tone?: 'default' | 'highlight' | 'anomaly_high' | 'anomaly_low';
      }>;
    }
  | {
      id: string;
      kind: 'comparison_pair';
      title: string;
      subtitle?: string;
      metrics: Array<{
        label: string;
        baseline: number;
        optimized: number;
        saved: number;
        unit: string;
        reductionPercent?: number;
      }>;
    }
  | {
      id: string;
      kind: 'slab_breakdown';
      title: string;
      subtitle?: string;
      fixedChargeInr: number;
      totalCostInr: number;
      slabs: Array<{
        label: string;
        unitsKwh: number;
        ratePerKwh: number;
        chargeInr: number;
      }>;
    }
  | {
      id: string;
      kind: 'appliance_ranking';
      title: string;
      subtitle?: string;
      unit: string;
      items: Array<{
        label: string;
        current: number;
        alternative?: number;
        saving?: number;
        meta?: string;
      }>;
    };

export interface CopilotToolTrace {
  callId: string;
  name: CopilotToolName;
  label: string;
  ok: boolean;
  summary: string;
  argumentsPreview: Record<string, unknown>;
}

export interface CopilotProposedScenario {
  id: string;
  kind: 'scenario';
  name: string;
  description: string | null;
  interventions: Array<{
    applianceId: string;
    label: string;
    enabled: boolean;
    runtimeReductionHoursPerDay: number;
    replacementWatts: number | null;
    standbyReductionHoursPerDay: number;
    replacementStandbyWatts: number | null;
  }>;
  summary: {
    baselineKwh: number;
    optimizedKwh: number;
    savedKwh: number;
    reductionPercent: number;
    savedCostInr: number;
    savedEmissionsKgCo2e: number;
    costMethodLabel: string;
    isSimplifiedEstimate: boolean;
  };
  note: string;
  status?: 'pending' | 'saved' | 'dismissed';
  savedEntityId?: string;
}

export interface CopilotProposedAction {
  id: string;
  kind: 'action';
  title: string;
  description: string | null;
  category: RecommendationCategory;
  difficulty: RecommendationDifficulty;
  estimatedMonthlySavingKwh: number | null;
  estimatedMonthlySavingInr: number | null;
  linkedRecommendationKey: string | null;
  targetDate: string | null;
  note: string | null;
  status?: 'pending' | 'saved' | 'dismissed';
  savedEntityId?: string;
}

export type CopilotProposal = CopilotProposedScenario | CopilotProposedAction;

export interface CopilotProviderMeta {
  providerType: 'openai_compatible' | 'anthropic_compatible';
  modelId: string;
  toolProtocol: CopilotToolProtocol;
  iterations: number;
  toolCallsExecuted: number;
  streamed: boolean;
  generatedAt: string;
}

export interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  isStreaming?: boolean;
  statusLabel?: string;
  taskOrigin?: AiTaskType;
  conceptId?: AiConceptId;
  toolTraces?: CopilotToolTrace[];
  charts?: CopilotChartSpec[];
  proposals?: CopilotProposal[];
  ungroundedNumberWarnings?: string[];
  providerMeta?: CopilotProviderMeta;
  error?: {
    code?: AiErrorCode;
    message: string;
    retryAfterSeconds?: number;
  };
}

export interface CopilotConversation {
  id: string;
  siteId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: CopilotMessage[];
}

export type CopilotStreamEvent =
  | {
      type: 'status';
      phase: 'thinking' | 'running_tools' | 'retrying_structured' | 'streaming';
      detail: string;
    }
  | {
      type: 'tool_start';
      callId: string;
      name: CopilotToolName;
      label: string;
    }
  | {
      type: 'tool_result';
      trace: CopilotToolTrace;
      chart?: CopilotChartSpec;
    }
  | {
      type: 'delta';
      text: string;
    }
  | {
      type: 'proposal';
      proposal: CopilotProposal;
    }
  | {
      type: 'done';
      content: string;
      toolTraces: CopilotToolTrace[];
      charts: CopilotChartSpec[];
      proposals: CopilotProposal[];
      ungroundedNumberWarnings: string[];
      providerMeta: CopilotProviderMeta;
    }
  | {
      type: 'error';
      code: AiErrorCode;
      error: string;
      retryAfterSeconds?: number;
    };

export interface CopilotChatApiResponse {
  ok: boolean;
  code?: AiErrorCode;
  error?: string;
  retryAfterSeconds?: number;
  content?: string;
  toolTraces?: CopilotToolTrace[];
  charts?: CopilotChartSpec[];
  proposals?: CopilotProposal[];
  ungroundedNumberWarnings?: string[];
  providerMeta?: CopilotProviderMeta;
}

export interface WorkspaceReportData {
  generatedAt: string;
  workspaceName: string;
  siteType: WorkspaceMode;
  isSyntheticDemo: boolean;
  currencyCode: string;
  dateRangeLabel: string;
  recordCount: number;
  totalKwh: number;
  averageDailyKwh: number | null;
  totalBillInr: number;
  actualBillCount: number;
  estimatedBillCount: number;
  estimatedEmissionsKgCo2e: number;
  estimatedEmissionsTonnesCo2e: number;
  emissionFactor: EmissionFactor;
  tariff: TariffConfig;
  profile: SiteProfile;
  records: Array<{
    id: string;
    periodStart: string;
    periodEnd: string;
    days: number;
    consumptionKwh: number;
    averageDailyKwh: number;
    billInr: number;
    billBasis: 'actual' | 'estimated';
    emissionsKgCo2e: number;
    source: RecordSource;
    notes: string | null;
  }>;
  anomalies: AnomalyEvaluation[];
  overlapAudit: DatasetOverlapAudit;
  recommendations: DeterministicRecommendation[];
  scenarios: AuditorScenario[];
  actions: ConservationAction[];
  goalEvaluations: GoalProgressEvaluation[];
  methodologyNotes: string[];
}


