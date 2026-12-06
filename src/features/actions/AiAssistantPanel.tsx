import React, { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Lock, Sparkles } from 'lucide-react';
import { m } from 'motion/react';
import { ATLAS_EASE } from '../../components/MotionPrimitives';
import { useLanguage } from '../../context/LanguageContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import { buildNonIdentifyingAiPayload } from '../../engine/aiValidation';
import { fetchAiServerStatus, requestAiExplanation } from '../../services/aiClient';
import type {
  AiAnalyzeApiResponse,
  AiConceptId,
  AiStatusResponse,
  AiTaskType,
  AppRoute,
} from '../../types/energy';

interface AiAssistantPanelProps {
  onNavigate: (route: AppRoute) => void;
  availableTasks?: AiTaskType[];
  conceptId?: AiConceptId;
  compact?: boolean;
  titleOverride?: string;
  subtitleOverride?: string;
}

const DEFAULT_TASKS: AiTaskType[] = [
  'explain_findings',
  'interpret_anomalies',
  'prioritize_recommendations',
  'conservation_plan',
  'explain_audit',
];

export const AiAssistantPanel: React.FC<AiAssistantPanelProps> = ({
  onNavigate,
  availableTasks = DEFAULT_TASKS,
  conceptId,
  compact = false,
  titleOverride,
  subtitleOverride,
}) => {
  const { language, t } = useLanguage();
  const { bundle, anomalies, recommendations, goalEvaluations, isDemoPreview, user } =
    useWorkspace();

  const [status, setStatus] = useState<AiStatusResponse | null>(null);
  const [loadingTask, setLoadingTask] = useState<AiTaskType | null>(null);
  const [response, setResponse] = useState<AiAnalyzeApiResponse | null>(null);
  const [activeTask, setActiveTask] = useState<AiTaskType | null>(null);

  useEffect(() => {
    let mounted = true;
    void fetchAiServerStatus().then((res) => {
      if (mounted) setStatus(res);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const canRequest = Boolean(!isDemoPreview && user && status?.configured);

  const handleRunTask = async (task: AiTaskType) => {
    if (isDemoPreview || !user) {
      setResponse({
        ok: false,
        code: 'UNAUTHENTICATED',
        error: t.actionsPage.aiDemoBlocked,
      });
      return;
    }

    setLoadingTask(task);
    setActiveTask(task);
    setResponse(null);

    const payload = buildNonIdentifyingAiPayload(
      bundle,
      anomalies,
      recommendations,
      goalEvaluations
    );
    const result = await requestAiExplanation({
      siteId: bundle.site.id,
      task,
      language,
      ...(task === 'educational_concept' && conceptId ? { conceptId } : {}),
      payload,
    });
    setResponse(result);
    setLoadingTask(null);
  };

  const labelByTask: Record<AiTaskType, string> = {
    explain_findings: t.actionsPage.aiTaskExplain,
    interpret_anomalies: t.actionsPage.aiTaskAnomalies,
    prioritize_recommendations: t.actionsPage.aiTaskPrioritize,
    conservation_plan: t.actionsPage.aiTaskPlan,
    explain_audit: t.actionsPage.aiTaskAudit,
    educational_concept: t.actionsPage.aiTaskConcept,
  };

  const tasks = availableTasks.map((id) => ({ id, label: labelByTask[id] }));
  const recTitleByKey = new Map(recommendations.map((r) => [r.key, r.title]));

  return (
    <section
      className={`rounded-2xl border border-[#D8DED3] bg-white ${
        compact ? 'p-4 sm:p-5 space-y-4' : 'atlas-surface p-6 space-y-5'
      }`}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-[#193C31] flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#648575]" aria-hidden="true" />
            <span>{titleOverride ?? t.actionsPage.aiTitle}</span>
          </h2>
          <p className="mt-1 max-w-2xl text-xs sm:text-sm leading-relaxed text-[#586B60]">
            {subtitleOverride ?? t.actionsPage.aiSubtitle}
          </p>
        </div>
        {status && (
          <p className="text-xs text-[#586B60] shrink-0 font-mono tabular-nums">
            {status.configured
              ? `${t.actionsPage.aiConfiguredNote} · ${status.maxRequestsPerMinute}/min`
              : 'Deterministic mode (AI key unset)'}
          </p>
        )}
      </div>

      {/* Explicit status notice — never generates fake AI output */}
      {isDemoPreview ? (
        <div className="rounded-xl border border-[#D8DED3] bg-[#F4F3EC] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs sm:text-sm text-[#222925]">
            <Lock className="h-4 w-4 text-[#586B60] shrink-0 mt-0.5" aria-hidden="true" />
            <p>{t.actionsPage.aiDemoBlocked}</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('auth')}
            className="shrink-0 min-h-[44px] px-4 py-2 rounded-lg border border-[#193C31] text-xs sm:text-sm font-medium text-[#193C31] hover:bg-[#193C31] hover:text-white transition-colors duration-150 whitespace-nowrap"
          >
            {t.nav.signIn}
          </button>
        </div>
      ) : status && !status.configured ? (
        <div className="rounded-xl border border-[#D8DED3] bg-[#F4F3EC]/85 px-4 py-3 text-xs sm:text-sm text-[#222925]">
          {t.actionsPage.aiNotConfigured}
        </div>
      ) : null}

      {/* Explicit on-demand task triggers */}
      <div className="flex flex-wrap gap-2.5">
        {tasks.map((task) => {
          const isRunning = loadingTask === task.id;
          return (
            <button
              key={task.id}
              type="button"
              disabled={!canRequest || loadingTask !== null}
              onClick={() => void handleRunTask(task.id)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-[#193C31] bg-white text-xs sm:text-sm font-medium text-[#193C31] inline-flex items-center gap-2 hover:bg-[#E2EBD6]/70 disabled:opacity-45 disabled:cursor-not-allowed transition duration-150 active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#193C31] whitespace-nowrap"
            >
              {isRunning && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              <span>{isRunning ? t.actionsPage.aiGenerating : task.label}</span>
            </button>
          );
        })}
      </div>

      {/* Error / fallback message */}
      {response && !response.ok && (
        <div
          role="alert"
          className="rounded-xl border border-[#C49A64]/45 bg-[#C49A64]/10 px-4 py-3 text-xs sm:text-sm text-[#222925]"
        >
          {response.error ??
            'AI explanation could not be generated. Deterministic recommendations remain available.'}
        </div>
      )}

      {/* Validated structured AI response */}
      {response?.ok && response.data && (
        <m.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: ATLAS_EASE }}
          className="border-t border-[#D8DED3] pt-5 space-y-5"
          aria-live="polite"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#586B60]">
            <span>
              Task: {tasks.find((item) => item.id === activeTask)?.label ?? activeTask} · External
              AI narrative (verify against deterministic calculations)
            </span>
            {response.providerMeta && (
              <span className="font-mono tabular-nums">
                {response.providerMeta.modelId} ·{' '}
                {response.providerMeta.generatedAt.slice(0, 16).replace('T', ' ')} UTC
              </span>
            )}
          </div>

          {response.ungroundedNumberWarnings && response.ungroundedNumberWarnings.length > 0 && (
            <div className="rounded-xl border border-[#C49A64]/50 bg-[#C49A64]/10 px-4 py-3 space-y-1">
              <p className="text-xs font-semibold text-[#6F4C1E] flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 text-[#C49A64]" aria-hidden="true" />
                <span>{t.actionsPage.aiWarningsTitle}</span>
              </p>
              <ul className="list-disc pl-5 text-xs text-[#586B60] space-y-0.5">
                {response.ungroundedNumberWarnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <p className="text-sm leading-relaxed text-[#222925]">{response.data.summary}</p>

          {response.data.keyInsights.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#586B60] mb-1.5">
                Key points
              </h3>
              <ul className="list-disc pl-5 space-y-1 text-sm text-[#222925]">
                {response.data.keyInsights.map((pt, i) => (
                  <li key={i}>{pt}</li>
                ))}
              </ul>
            </div>
          )}

          {response.data.anomalyInterpretations.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#586B60]">
                Anomaly checks
              </h3>
              {response.data.anomalyInterpretations.map((a, i) => (
                <div
                  key={i}
                  className="rounded-xl border border-[#D8DED3] bg-[#F4F3EC]/60 p-3.5 space-y-1"
                >
                  <p className="text-sm font-medium text-[#193C31]">{a.periodLabel}</p>
                  <p className="text-xs text-[#222925]">{a.observation}</p>
                  {a.possibleFactorsToCheck.length > 0 && (
                    <p className="text-xs text-[#586B60]">
                      Factors to verify: {a.possibleFactorsToCheck.join('; ')}
                    </p>
                  )}
                  <p className="text-xs text-[#586B60] italic">{a.caution}</p>
                </div>
              ))}
            </div>
          )}

          {response.data.prioritizedRecommendationKeys.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#586B60]">
                Suggested review order
              </h3>
              <ol className="list-decimal pl-5 space-y-1.5 text-sm text-[#222925]">
                {response.data.prioritizedRecommendationKeys.map((item) => (
                  <li key={item.key}>
                    <span className="font-medium text-[#193C31]">
                      {recTitleByKey.get(item.key) ?? item.key}
                    </span>
                    <span className="text-xs text-[#586B60]"> — {item.rationale}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {response.data.conservationPlanSteps.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#586B60]">
                Draft conservation plan
              </h3>
              <ol className="space-y-2">
                {response.data.conservationPlanSteps.map((s, i) => (
                  <li key={i} className="border-b border-[#D8DED3]/70 pb-2 text-sm text-[#222925]">
                    <span className="font-medium text-[#193C31]">{s.timeframe}:</span> {s.step}
                    {s.note && <p className="text-xs text-[#586B60] mt-0.5">{s.note}</p>}
                  </li>
                ))}
              </ol>
            </div>
          )}

          {response.data.limitations.length > 0 && (
            <div className="text-xs text-[#586B60] border-t border-[#D8DED3]/70 pt-3">
              <span className="font-medium text-[#222925]">Limitations: </span>
              {response.data.limitations.join(' · ')}
            </div>
          )}
        </m.div>
      )}
    </section>
  );
};
