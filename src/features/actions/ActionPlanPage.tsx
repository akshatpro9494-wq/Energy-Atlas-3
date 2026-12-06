import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import {
  AnimatedNumber,
  ATLAS_EASE,
  ATLAS_SPRING,
  SpringProgressBar,
} from '../../components/MotionPrimitives';
import { useLanguage } from '../../context/LanguageContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import type {
  AppRoute,
  ConservationAction,
  ConservationActionStatus,
  DeterministicRecommendation,
  ReductionGoal,
} from '../../types/energy';
import { ActionDialog } from './ActionDialog';
import { AiAssistantPanel } from './AiAssistantPanel';
import { GoalDialog } from './GoalDialog';

interface ActionPlanPageProps {
  onNavigate: (route: AppRoute) => void;
  onOpenScenario: (scenarioId: string) => void;
}

type PlanTab = 'opportunities' | 'saved' | 'goals' | 'ai';

function formatInr(val: number): string {
  return `₹${new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(val)}`;
}

export const ActionPlanPage: React.FC<ActionPlanPageProps> = ({
  onNavigate,
  onOpenScenario,
}) => {
  const { t } = useLanguage();
  const {
    bundle,
    recommendations,
    goalEvaluations,
    canWrite,
    addAction,
    editAction,
    removeAction,
    addGoal,
    editGoal,
    removeGoal,
    setRecommendationState,
  } = useWorkspace();

  const [tab, setTab] = useState<PlanTab>('opportunities');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [showDismissed, setShowDismissed] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [actionDialogOpen, setActionDialogOpen] = useState(false);
  const [editingAction, setEditingAction] = useState<ConservationAction | null>(null);

  const [goalDialogOpen, setGoalDialogOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<ReductionGoal | null>(null);

  const savedRecKeys = useMemo(
    () =>
      new Set(
        bundle.actions
          .map((a) => a.linkedRecommendationKey)
          .filter((k): k is string => Boolean(k))
      ),
    [bundle.actions]
  );

  const activeRecs = useMemo(
    () =>
      recommendations.filter(
        (r) => bundle.recommendationStates[r.key]?.state !== 'dismissed'
      ),
    [recommendations, bundle.recommendationStates]
  );

  const dismissedRecs = useMemo(
    () =>
      recommendations.filter(
        (r) => bundle.recommendationStates[r.key]?.state === 'dismissed'
      ),
    [recommendations, bundle.recommendationStates]
  );

  // P2 hierarchy: 1 prominent lead recommendation at top, followed by remaining opportunities
  const leadRecommendation = activeRecs[0] ?? null;
  const secondaryRecommendations = activeRecs.slice(1);

  const scenarioNameById = useMemo(
    () => new Map(bundle.scenarios.map((s) => [s.id, s.name])),
    [bundle.scenarios]
  );

  const handleSaveRecAsAction = async (rec: DeterministicRecommendation) => {
    setFeedback(null);
    const res = await addAction({
      title: rec.title.slice(0, 140),
      description: rec.practicalAction.slice(0, 500),
      category: rec.category,
      status: 'planned',
      difficulty: rec.difficulty,
      estimatedMonthlySavingKwh: rec.estimatedMonthlySavingKwh,
      estimatedMonthlySavingInr: rec.estimatedMonthlySavingInr,
      linkedScenarioId: rec.linkedScenarioId,
      linkedRecommendationKey: rec.key,
      targetDate: null,
      notes: rec.impactNote,
    });
    if (res.ok) {
      await setRecommendationState(rec.key, 'saved');
      setFeedback(
        res.isUnsavedPreview
          ? 'Added to preview actions (not saved across refresh).'
          : 'Saved recommendation to your workspace action plan.'
      );
    } else {
      setFeedback(res.error ?? 'Could not save action.');
    }
  };

  const handleCycleStatus = async (
    action: ConservationAction,
    nextStatus: ConservationActionStatus
  ) => {
    if (action.status === nextStatus) return;
    setFeedback(null);
    const res = await editAction(action.id, {
      title: action.title,
      description: action.description,
      category: action.category,
      status: nextStatus,
      difficulty: action.difficulty,
      estimatedMonthlySavingKwh: action.estimatedMonthlySavingKwh,
      estimatedMonthlySavingInr: action.estimatedMonthlySavingInr,
      linkedScenarioId: action.linkedScenarioId,
      linkedRecommendationKey: action.linkedRecommendationKey,
      targetDate: action.targetDate,
      notes: action.notes,
    });
    if (!res.ok) {
      setFeedback(res.error ?? 'Could not update status.');
    } else if (nextStatus === 'completed') {
      const doneTotal = bundle.actions.filter((a) =>
        a.id === action.id ? true : a.status === 'completed'
      ).length;
      setFeedback(
        `Milestone logged: "${action.title}" marked complete (${doneTotal} of ${bundle.actions.length} done). Actual savings will be verified strictly by future recorded utility bills.`
      );
    }
  };

  const renderPrimaryLink = (rec: DeterministicRecommendation) => {
    if (rec.linkedScenarioId) {
      return (
        <button
          type="button"
          onClick={() => onOpenScenario(rec.linkedScenarioId!)}
          className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-lg border border-[#193C31] text-xs sm:text-sm font-medium text-[#193C31] hover:bg-[#193C31] hover:text-white transition-colors duration-150"
        >
          <span>{t.actionsPage.openScenario}</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      );
    }
    if (
      rec.category === 'standby_reduction' ||
      rec.category === 'efficient_replacement' ||
      rec.category === 'runtime_optimization'
    ) {
      return (
        <button
          type="button"
          onClick={() => onNavigate('auditor')}
          className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-lg border border-[#193C31] text-xs sm:text-sm font-medium text-[#193C31] hover:bg-[#193C31] hover:text-white transition-colors duration-150"
        >
          <span>{t.actionsPage.testInAuditor}</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      );
    }
    if (
      rec.category === 'anomaly_review' ||
      rec.category === 'trend_watch' ||
      rec.key === 'data_quality_overlaps' ||
      rec.key === 'data_quality_history'
    ) {
      return (
        <button
          type="button"
          onClick={() => onNavigate('analysis')}
          className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-lg border border-[#193C31] text-xs sm:text-sm font-medium text-[#193C31] hover:bg-[#193C31] hover:text-white transition-colors duration-150"
        >
          <span>{t.actionsPage.reviewInAnalysis}</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      );
    }
    return (
      <button
        type="button"
        onClick={() => onNavigate('settings')}
        className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-lg border border-[#193C31] text-xs sm:text-sm font-medium text-[#193C31] hover:bg-[#193C31] hover:text-white transition-colors duration-150"
      >
        <span>{t.actionsPage.openSettings}</span>
        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    );
  };

  const completedCount = bundle.actions.filter((a) => a.status === 'completed').length;

  return (
    <div className="space-y-8 atlas-fade-in">
      {/* Page Header */}
      <header className="border-b border-[#D8DED3] pb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-[#586B60]">
            {t.actionsPage.kicker}
          </p>
          <h1 className="mt-2 font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#193C31]">
            {t.actionsPage.title}
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#586B60]">
            {t.actionsPage.subtitle}
          </p>
        </div>

        {canWrite && (
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setEditingAction(null);
                setActionDialogOpen(true);
              }}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-[#193C31] text-sm font-medium text-white hover:bg-[#132f26] transition duration-100 active:scale-[0.985]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{t.actionsPage.newAction}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingGoal(null);
                setGoalDialogOpen(true);
              }}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg border border-[#D8DED3] bg-white text-sm font-medium text-[#193C31] hover:bg-[#F4F3EC] transition duration-100 active:scale-[0.985]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{t.actionsPage.newGoal}</span>
            </button>
          </div>
        )}
      </header>

      {/* Single Prominent Lead Recommendation (P2 hierarchy anchor) */}
      {leadRecommendation && (
        <section
          aria-label={t.actionsPage.leadLabel}
          className="atlas-meadow-panel rounded-2xl border border-[#193C31]/20 p-6 sm:p-7 space-y-4 shadow-atlas"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#586B60]">
            <span className="font-semibold uppercase tracking-[0.12em] text-[#193C31]">
              {t.actionsPage.leadLabel}
            </span>
            <span>
              {t.actionsPage.confidence[leadRecommendation.confidence]} ·{' '}
              {t.actionsPage.difficulty[leadRecommendation.difficulty]}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-8 space-y-2.5">
              <h2 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-[#193C31]">
                {leadRecommendation.title}
              </h2>
              <p className="text-sm leading-relaxed text-[#222925]">
                {leadRecommendation.summary}
              </p>
              <p className="text-sm text-[#193C31]">
                <span className="font-medium">{t.actionsPage.practicalAction}: </span>
                {leadRecommendation.practicalAction}
              </p>
            </div>

            <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-[#193C31]/15 pt-4 lg:pt-0 lg:pl-6 space-y-1">
              <p className="text-xs text-[#586B60]">{t.actionsPage.simulatedImpact}</p>
              {leadRecommendation.estimatedMonthlySavingKwh !== null ? (
                <>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-[#193C31]">
                    <AnimatedNumber
                      value={leadRecommendation.estimatedMonthlySavingKwh}
                      format={(v) => `${v.toFixed(1)} kWh/mo`}
                      durationMs={380}
                    />
                  </p>
                  <p className="text-xs text-[#586B60] tabular-nums">
                    {leadRecommendation.estimatedMonthlySavingInr !== null
                      ? `~${formatInr(leadRecommendation.estimatedMonthlySavingInr)}/mo`
                      : ''}
                    {leadRecommendation.estimatedMonthlySavingKgCo2e !== null
                      ? ` · ${leadRecommendation.estimatedMonthlySavingKgCo2e.toFixed(1)} kg CO₂e`
                      : ''}
                  </p>
                </>
              ) : (
                <p className="text-sm font-medium text-[#222925]">
                  {t.actionsPage.notCalculable}
                </p>
              )}
              {leadRecommendation.impactNote && (
                <p className="text-xs text-[#586B60] pt-1">{leadRecommendation.impactNote}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            {canWrite &&
              (savedRecKeys.has(leadRecommendation.key) ? (
                <span className="inline-flex items-center gap-1.5 min-h-[44px] px-3 text-xs sm:text-sm font-medium text-[#193C31]">
                  <BookmarkCheck className="h-4 w-4" aria-hidden="true" />
                  <span>{t.actionsPage.savedBadge}</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleSaveRecAsAction(leadRecommendation)}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-[#193C31] text-xs sm:text-sm font-medium text-white hover:bg-[#132f26] transition duration-100 active:scale-[0.985]"
                >
                  <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
                  <span>{t.actionsPage.saveToActions}</span>
                </button>
              ))}
            {renderPrimaryLink(leadRecommendation)}
            <button
              type="button"
              onClick={() =>
                setExpandedKey(
                  expandedKey === leadRecommendation.key ? null : leadRecommendation.key
                )
              }
              aria-expanded={expandedKey === leadRecommendation.key}
              className="inline-flex items-center gap-1 min-h-[44px] px-2 text-xs font-medium text-[#586B60] hover:text-[#193C31]"
            >
              <span>{t.actionsPage.evidence}</span>
              {expandedKey === leadRecommendation.key ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          <AnimatePresence initial={false}>
            {expandedKey === leadRecommendation.key && (
              <m.div
                key="lead-evidence"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2, ease: ATLAS_EASE }}
                className="border-t border-[#193C31]/15 pt-4 space-y-2 text-xs text-[#222925]"
              >
                <ul className="list-disc pl-5 space-y-1">
                  {leadRecommendation.evidence.map((ev, i) => (
                    <li key={i}>{ev}</li>
                  ))}
                </ul>
                <p className="text-[#586B60]">
                  <span className="font-medium text-[#222925]">{t.actionsPage.limitations}: </span>
                  {leadRecommendation.limitations}
                </p>
              </m.div>
            )}
          </AnimatePresence>
        </section>
      )}

      {/* Subtle distinction disclaimer */}
      <p className="text-xs text-[#586B60]">{t.actionsPage.distinctionNote}</p>

      <AnimatePresence>
        {feedback && (
          <m.div
            key="action-feedback"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: ATLAS_EASE }}
            className="rounded-xl border border-[#648575]/45 bg-[#E2EBD6]/75 px-4 py-3 text-xs sm:text-sm text-[#193C31] flex items-start gap-2.5"
          >
            <CheckCircle2 className="h-4 w-4 text-[#193C31] shrink-0 mt-0.5" aria-hidden="true" />
            <span className="font-medium">{feedback}</span>
          </m.div>
        )}
      </AnimatePresence>

      {/* Editorial Tab Bar with spring sliding underline */}
      <div
        role="tablist"
        aria-label="Action plan sections"
        className="flex gap-6 border-b border-[#D8DED3] overflow-x-auto"
      >
        {(
          [
            ['opportunities', `${t.actionsPage.tabOpportunities} (${activeRecs.length})`],
            [
              'saved',
              `${t.actionsPage.tabSaved} (${bundle.actions.length}${completedCount > 0 ? ` · ${completedCount} done` : ''})`,
            ],
            ['goals', `${t.actionsPage.tabGoals} (${bundle.goals.length})`],
            ['ai', t.actionsPage.tabAi],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`relative min-h-[44px] whitespace-nowrap pb-3 pt-1 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#193C31] ${
              tab === id ? 'text-[#193C31]' : 'text-[#586B60] hover:text-[#193C31]'
            }`}
          >
            <span>{label}</span>
            {tab === id && (
              <m.span
                layoutId="action-tab-underline"
                transition={ATLAS_SPRING}
                className="absolute left-0 right-0 bottom-0 h-0.5 bg-[#193C31] rounded-full"
              />
            )}
          </button>
        ))}
      </div>

      {/* TAB 1: Additional deterministic opportunities */}
      {tab === 'opportunities' && (
        <div className="space-y-4 atlas-fade-in">
          {activeRecs.length === 0 ? (
            <div className="rounded-xl border border-[#D8DED3] bg-white p-8 text-center text-sm text-[#586B60]">
              {t.actionsPage.emptyOpportunities}
            </div>
          ) : secondaryRecommendations.length === 0 ? (
            <p className="text-sm text-[#586B60]">
              Your lead recommendation above is the only active opportunity right now.
            </p>
          ) : (
            <div className="divide-y divide-[#D8DED3] rounded-xl border border-[#D8DED3] bg-white overflow-hidden">
              {secondaryRecommendations.map((rec) => {
                const isOpen = expandedKey === rec.key;
                const isSaved = savedRecKeys.has(rec.key);
                return (
                  <article key={rec.key} className="p-5 sm:p-6 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <p className="text-xs text-[#586B60]">
                          {t.actionsPage.confidence[rec.confidence]} ·{' '}
                          {t.actionsPage.difficulty[rec.difficulty]}
                          {rec.impactBasis !== 'not_calculable'
                            ? ` · ${rec.impactBasis === 'simulated_scenario' ? 'Saved scenario' : 'Appliance estimate'}`
                            : ''}
                        </p>
                        <h3 className="text-base font-semibold text-[#193C31]">{rec.title}</h3>
                        <p className="text-sm text-[#222925] leading-relaxed">{rec.summary}</p>
                      </div>
                      {rec.estimatedMonthlySavingKwh !== null && (
                        <div className="sm:text-right shrink-0">
                          <p className="text-base font-semibold tabular-nums text-[#193C31]">
                            {rec.estimatedMonthlySavingKwh.toFixed(1)} kWh/mo
                          </p>
                          {rec.estimatedMonthlySavingInr !== null && (
                            <p className="text-xs tabular-nums text-[#586B60]">
                              ~{formatInr(rec.estimatedMonthlySavingInr)}/mo est.
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      {canWrite &&
                        (isSaved ? (
                          <span className="inline-flex items-center gap-1.5 min-h-[44px] text-xs font-medium text-[#193C31]">
                            <BookmarkCheck className="h-4 w-4" aria-hidden="true" />
                            <span>{t.actionsPage.savedBadge}</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleSaveRecAsAction(rec)}
                            className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-lg bg-[#193C31] text-xs font-medium text-white hover:bg-[#132f26] transition duration-100 active:scale-[0.985]"
                          >
                            <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t.actionsPage.saveToActions}</span>
                          </button>
                        ))}
                      {renderPrimaryLink(rec)}
                      <button
                        type="button"
                        onClick={() => setExpandedKey(isOpen ? null : rec.key)}
                        aria-expanded={isOpen}
                        className="inline-flex items-center gap-1 min-h-[44px] px-2 text-xs font-medium text-[#586B60] hover:text-[#193C31]"
                      >
                        <span>{t.actionsPage.evidence}</span>
                        {isOpen ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => void setRecommendationState(rec.key, 'dismissed')}
                          className="ml-auto min-h-[44px] px-2 text-xs text-[#586B60] hover:text-[#222925]"
                        >
                          {t.actionsPage.dismiss}
                        </button>
                      )}
                    </div>

                    {isOpen && (
                      <div className="border-t border-[#D8DED3]/80 pt-3 space-y-2 text-xs text-[#222925] atlas-reveal">
                        <p>
                          <span className="font-medium text-[#193C31]">
                            {t.actionsPage.practicalAction}:{' '}
                          </span>
                          {rec.practicalAction}
                        </p>
                        <ul className="list-disc pl-5 space-y-1 text-[#586B60]">
                          {rec.evidence.map((ev, i) => (
                            <li key={i}>{ev}</li>
                          ))}
                        </ul>
                        <p className="text-[#586B60]">
                          <span className="font-medium text-[#222925]">
                            {t.actionsPage.limitations}:{' '}
                          </span>
                          {rec.limitations}
                        </p>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {dismissedRecs.length > 0 && (
            <div className="pt-2 space-y-2">
              <button
                type="button"
                onClick={() => setShowDismissed((v) => !v)}
                className="min-h-[44px] text-xs font-medium text-[#586B60] hover:text-[#193C31]"
              >
                {showDismissed ? t.actionsPage.hideDismissed : t.actionsPage.showDismissed} (
                {dismissedRecs.length})
              </button>
              {showDismissed && (
                <div className="divide-y divide-[#D8DED3] rounded-xl border border-[#D8DED3] bg-[#F4F3EC]/60">
                  {dismissedRecs.map((rec) => (
                    <div
                      key={rec.key}
                      className="px-4 py-3 flex items-center justify-between gap-4 text-xs"
                    >
                      <span className="text-[#586B60]">{rec.title}</span>
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => void setRecommendationState(rec.key, 'active')}
                          className="inline-flex items-center gap-1 min-h-[44px] px-2 font-medium text-[#193C31] hover:underline shrink-0"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>{t.actionsPage.restore}</span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Saved Conservation Actions */}
      {tab === 'saved' && (
        <div className="space-y-4 atlas-fade-in">
          {bundle.actions.length === 0 ? (
            <div className="rounded-xl border border-[#D8DED3] bg-white p-8 text-center space-y-3">
              <p className="text-sm text-[#586B60]">{t.actionsPage.emptyActions}</p>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingAction(null);
                    setActionDialogOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-[#193C31] text-sm font-medium text-white"
                >
                  <Plus className="h-4 w-4" />
                  <span>{t.actionsPage.newAction}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[#D8DED3] rounded-xl border border-[#D8DED3] bg-white overflow-hidden">
              {bundle.actions.map((action) => (
                <article key={action.id} className="p-5 sm:p-6 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <p className="text-xs text-[#586B60]">
                        {t.actionsPage.difficulty[action.difficulty]}
                        {action.targetDate ? ` · Target ${action.targetDate}` : ''}
                        {action.estimatedMonthlySavingKwh !== null
                          ? ` · Est. ${action.estimatedMonthlySavingKwh.toFixed(1)} kWh/mo (simulated)`
                          : ''}
                        {action.estimatedMonthlySavingInr !== null
                          ? ` (~${formatInr(action.estimatedMonthlySavingInr)})`
                          : ''}
                      </p>
                      <h3
                        className={`text-base font-semibold ${
                          action.status === 'completed'
                            ? 'text-[#586B60] line-through'
                            : 'text-[#193C31]'
                        }`}
                      >
                        {action.title}
                      </h3>
                      {action.description && (
                        <p className="text-sm text-[#222925]">{action.description}</p>
                      )}
                      {action.notes && (
                        <p className="text-xs text-[#586B60]">Note: {action.notes}</p>
                      )}
                      {action.linkedScenarioId && scenarioNameById.has(action.linkedScenarioId) && (
                        <button
                          type="button"
                          onClick={() => onOpenScenario(action.linkedScenarioId!)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#193C31] underline underline-offset-4 pt-1"
                        >
                          <span>
                            Scenario: {scenarioNameById.get(action.linkedScenarioId)}
                          </span>
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>

                    {canWrite && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          aria-label={`Edit ${action.title}`}
                          onClick={() => {
                            setEditingAction(action);
                            setActionDialogOpen(true);
                          }}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-[#586B60] hover:bg-[#F4F3EC] hover:text-[#193C31]"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${action.title}`}
                          onClick={() => void removeAction(action.id)}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-[#586B60] hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Status workflow segmented control */}
                  <div
                    className="inline-flex rounded-lg border border-[#D8DED3] bg-[#F4F3EC] p-0.5"
                    role="group"
                    aria-label={`Status for ${action.title}`}
                  >
                    {(['planned', 'in_progress', 'completed'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        disabled={!canWrite}
                        aria-pressed={action.status === st}
                        onClick={() => void handleCycleStatus(action, st)}
                        className={`min-h-[38px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors duration-150 ${
                          action.status === st
                            ? 'bg-[#193C31] text-white'
                            : 'text-[#586B60] hover:text-[#193C31]'
                        }`}
                      >
                        {t.actionsPage.actionStatus[st]}
                      </button>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Electricity Reduction Goals (observed consumption only) */}
      {tab === 'goals' && (
        <div className="space-y-4 atlas-fade-in">
          {goalEvaluations.length === 0 ? (
            <div className="rounded-xl border border-[#D8DED3] bg-white p-8 text-center space-y-3">
              <p className="text-sm text-[#586B60]">{t.actionsPage.emptyGoals}</p>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingGoal(null);
                    setGoalDialogOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-[#193C31] text-sm font-medium text-white"
                >
                  <Plus className="h-4 w-4" />
                  <span>{t.actionsPage.newGoal}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {goalEvaluations.map((ev) => {
                const { goal } = ev;
                const targetText =
                  goal.metricType === 'percent'
                    ? `-${goal.targetValue}%`
                    : goal.metricType === 'kwh'
                      ? `-${goal.targetValue} kWh`
                      : `-${formatInr(goal.targetValue)}`;
                return (
                  <article
                    key={goal.id}
                    className="rounded-xl border border-[#D8DED3] bg-white p-5 sm:p-6 space-y-4"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <p className="text-xs font-medium text-[#193C31]">
                          {t.actionsPage.goalStatus[ev.status]}
                          <span className="font-normal text-[#586B60]">
                            {' '}
                            · Baseline: {goal.baselineLabel} ({goal.baselineKwh.toFixed(1)} kWh) ·
                            Due {goal.targetDate}
                          </span>
                        </p>
                        <h3 className="text-base sm:text-lg font-semibold text-[#193C31]">
                          {goal.title}
                        </h3>
                      </div>

                      {canWrite && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            aria-label={`Edit goal ${goal.title}`}
                            onClick={() => {
                              setEditingGoal(goal);
                              setGoalDialogOpen(true);
                            }}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-[#586B60] hover:bg-[#F4F3EC] hover:text-[#193C31]"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete goal ${goal.title}`}
                            onClick={() => void removeGoal(goal.id)}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-[#586B60] hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Progress bar driven strictly by observed bills */}
                    <div className="space-y-1.5">
                      <div className="flex items-baseline justify-between text-xs">
                        <span className="text-[#586B60]">Target: {targetText}</span>
                        <span className="font-mono font-semibold tabular-nums text-[#193C31]">
                          {ev.rawProgressPercent !== null
                            ? `${Math.max(0, ev.rawProgressPercent).toFixed(0)}% observed`
                            : 'Awaiting newer bill'}
                        </span>
                      </div>
                      <SpringProgressBar
                        percent={ev.progressPercent}
                        trackClassName="bg-[#E2EBD6]"
                        fillClassName={
                          ev.status === 'achieved'
                            ? 'bg-[#193C31]'
                            : ev.status === 'behind'
                              ? 'bg-[#C49A64]'
                              : 'bg-[#648575]'
                        }
                        heightClassName="h-2.5"
                        ariaLabel={`Observed progress for ${goal.title}`}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1 text-xs">
                      <div>
                        <p className="text-[#586B60]">Observed change (recorded)</p>
                        <p className="mt-0.5 font-semibold tabular-nums text-[#193C31]">
                          {ev.observedReductionKwh !== null
                            ? `${ev.observedReductionKwh >= 0 ? '−' : '+'}${Math.abs(ev.observedReductionKwh).toFixed(1)} kWh (${ev.observedReductionPercent !== null ? `${ev.observedReductionPercent >= 0 ? '−' : '+'}${Math.abs(ev.observedReductionPercent).toFixed(1)}%` : '—'})`
                            : 'No newer bill yet'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[#586B60]">Latest compared period</p>
                        <p className="mt-0.5 font-medium text-[#222925]">
                          {ev.comparisonPeriodLabel ?? '—'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[#586B60]">Linked scenario (simulated)</p>
                        <p className="mt-0.5 font-medium tabular-nums text-[#222925]">
                          {ev.linkedScenarioSimulatedKwh !== null && goal.linkedScenarioId ? (
                            <button
                              type="button"
                              onClick={() => onOpenScenario(goal.linkedScenarioId!)}
                              className="underline underline-offset-4 text-[#193C31]"
                            >
                              {ev.linkedScenarioSimulatedKwh.toFixed(1)} kWh/mo modeled
                            </button>
                          ) : (
                            'None linked'
                          )}
                        </p>
                      </div>
                    </div>

                    <p className="text-xs text-[#586B60] leading-relaxed">{ev.evidenceNote}</p>
                    <p className="text-[11px] text-[#586B60]/90 leading-relaxed border-t border-[#D8DED3]/60 pt-2">
                      {ev.causalityDisclaimer}
                    </p>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Optional On-Demand External AI Explainer */}
      {tab === 'ai' && <AiAssistantPanel onNavigate={onNavigate} />}

      {/* Modals */}
      <ActionDialog
        open={actionDialogOpen}
        editingAction={editingAction}
        scenarios={bundle.scenarios}
        onClose={() => {
          setActionDialogOpen(false);
          setEditingAction(null);
        }}
        onSubmit={async (input) => {
          if (editingAction) {
            return editAction(editingAction.id, input);
          }
          return addAction(input);
        }}
      />

      <GoalDialog
        open={goalDialogOpen}
        editingGoal={editingGoal}
        records={bundle.records}
        scenarios={bundle.scenarios}
        onClose={() => {
          setGoalDialogOpen(false);
          setEditingGoal(null);
        }}
        onSubmit={async (input) => {
          if (editingGoal) {
            return editGoal(editingGoal.id, input);
          }
          return addGoal(input);
        }}
      />
    </div>
  );
};
