import React from 'react';
import { Lock, Sparkles, ArrowUpRight } from 'lucide-react';
import { useCopilot } from '../../context/CopilotContext';
import { useLanguage } from '../../context/LanguageContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import type { AiConceptId, AiTaskType, AppRoute } from '../../types/energy';

interface AiAssistantPanelProps {
  onNavigate: (route: AppRoute) => void;
  availableTasks?: AiTaskType[];
  conceptId?: AiConceptId;
  compact?: boolean;
  titleOverride?: string;
  subtitleOverride?: string;
}

const DEFAULT_TASKS: AiTaskType[] = ['explain_findings', 'interpret_anomalies', 'prioritize_recommendations', 'conservation_plan', 'explain_audit'];

export const AiAssistantPanel: React.FC<AiAssistantPanelProps> = ({
  onNavigate, availableTasks = DEFAULT_TASKS, conceptId, compact = false, titleOverride, subtitleOverride,
}) => {
  const { t } = useLanguage();
  const { user, emailVerified, isDemoPreview } = useWorkspace();
  const { canUseCopilot, isGenerating, serverStatus, openCopilot, openWithLegacyTask } = useCopilot();
  const authenticated = Boolean(user && emailVerified && !isDemoPreview);
  const labels: Record<AiTaskType, string> = {
    explain_findings: t.actionsPage.aiTaskExplain,
    interpret_anomalies: t.actionsPage.aiTaskAnomalies,
    prioritize_recommendations: t.actionsPage.aiTaskPrioritize,
    conservation_plan: t.actionsPage.aiTaskPlan,
    explain_audit: t.actionsPage.aiTaskAudit,
    educational_concept: t.actionsPage.aiTaskConcept,
  };
  return (
    <section className={`rounded-2xl border border-[#D8DED3] bg-white ${compact ? 'p-4 space-y-3' : 'atlas-surface p-6 space-y-4'}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#193C31] flex items-center gap-2"><Sparkles className="h-4 w-4 text-[#648575]" aria-hidden="true" />{titleOverride ?? t.actionsPage.aiTitle}</h2>
          <p className="mt-1 text-sm text-[#586B60]">{subtitleOverride ?? t.actionsPage.aiSubtitle}</p>
        </div>
        {authenticated && <button type="button" onClick={openCopilot} className="min-h-[44px] rounded-xl bg-[#193C31] text-white px-3 text-xs font-medium inline-flex items-center gap-2">Claude <ArrowUpRight className="h-4 w-4" /></button>}
      </div>
      {!authenticated ? (
        <div className="rounded-xl bg-[#F4F3EC] p-3 flex flex-wrap items-center gap-3 text-xs text-[#586B60]"><Lock className="h-4 w-4" />{t.actionsPage.aiDemoBlocked}<button type="button" onClick={() => onNavigate('auth')} className="min-h-[44px] border border-[#193C31] rounded-lg px-3 text-[#193C31]">{t.nav.signIn}</button></div>
      ) : (
        <>
          {serverStatus && !serverStatus.configured && <p className="text-xs text-[#586B60]">{t.actionsPage.aiNotConfigured}</p>}
          <div className="flex flex-wrap gap-2">
            {availableTasks.map(task => <button key={task} type="button" disabled={!canUseCopilot || isGenerating} onClick={() => openWithLegacyTask(task, conceptId)} className="min-h-[44px] px-3 py-2 rounded-xl border border-[#D8DED3] text-xs font-medium text-[#193C31] hover:bg-[#E2EBD6] disabled:opacity-45 transition-colors">{labels[task]}</button>)}
          </div>
        </>
      )}
    </section>
  );
};
