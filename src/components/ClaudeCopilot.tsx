import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  History,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  RotateCcw,
  Square,
  SquarePen,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import { useCopilot } from '../context/CopilotContext';
import { useLanguage } from '../context/LanguageContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { MAX_COPILOT_USER_MESSAGE_CHARS } from '../engine/copilotTools';
import type {
  AiTaskType,
  AppRoute,
  CopilotMessage,
  CopilotProposal,
} from '../types/energy';
import { CopilotCharts } from './CopilotCharts';
import { CopilotMarkdown } from './CopilotMarkdown';
import { ATLAS_EASE, ATLAS_SPRING } from './MotionPrimitives';

/**
 * Refined Claude-inspired radial starburst mark rendered in Energy Atlas 2.0 palette.
 */
export const ClaudeEmblem: React.FC<{ className?: string }> = ({ className = 'h-5 w-5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    className={className}
  >
    <path
      d="M12 2.2v6.1M12 15.7v6.1M2.2 12h6.1M15.7 12h6.1M5.07 5.07l4.31 4.31M14.62 14.62l4.31 4.31M18.93 5.07l-4.31 4.31M9.38 14.62l-4.31 4.31M8.25 2.95l2.35 5.65M13.4 15.4l2.35 5.65M21.05 8.25l-5.65 2.35M8.6 13.4l-5.65 2.35"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
    />
    <circle cx="12" cy="12" r="2.1" fill="currentColor" />
  </svg>
);

const ROUTE_BADGE_LABELS: Record<AppRoute, { en: string; hi: string }> = {
  landing: { en: 'Home', hi: 'होम' },
  auth: { en: 'Account', hi: 'खाता' },
  onboarding: { en: 'Setup', hi: 'सेटअप' },
  overview: { en: 'Overview', hi: 'सारांश' },
  analysis: { en: 'Energy Analysis', hi: 'ऊर्जा विश्लेषण' },
  auditor: { en: 'Virtual Auditor', hi: 'वर्चुअल ऑडिटर' },
  actions: { en: 'Action Plan', hi: 'कार्य योजना' },
  reports: { en: 'Reports', hi: 'रिपोर्ट्स' },
  learn: { en: 'Learn', hi: 'सीखें' },
  settings: { en: 'Settings', hi: 'सेटिंग्स' },
};

interface ProposalCardProps {
  messageId: string;
  proposal: CopilotProposal;
  canWrite: boolean;
  onConfirm: (messageId: string, proposal: CopilotProposal) => Promise<{ ok: boolean; error?: string; data?: { id: string } }>;
  onDismiss: (messageId: string, proposalId: string) => void;
  onOpenSaved: (proposal: CopilotProposal) => void;
}

const ProposalCard: React.FC<ProposalCardProps> = ({
  messageId,
  proposal,
  canWrite,
  onConfirm,
  onDismiss,
  onOpenSaved,
}) => {
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const status = proposal.status ?? 'pending';

  const handleConfirm = async () => {
    setErr(null);
    setSaving(true);
    const res = await onConfirm(messageId, proposal);
    setSaving(false);
    if (!res.ok) {
      setErr(res.error ?? 'Could not save proposal.');
    }
  };

  if (status === 'dismissed') {
    return (
      <div className="rounded-xl border border-[#D8DED3] bg-[#F4F3EC]/60 px-3 py-2 text-[11.5px] text-[#586B60] flex items-center justify-between">
        <span>
          Dismissed {proposal.kind === 'scenario' ? 'scenario' : 'action'} suggestion:{' '}
          <strong className="font-medium text-[#222925]">
            {proposal.kind === 'scenario' ? proposal.name : proposal.title}
          </strong>
        </span>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-[#648575]/45 bg-[#E2EBD6]/45 p-3.5 space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[#193C31]">
            {proposal.kind === 'scenario'
              ? 'Suggested scenario · requires confirmation'
              : 'Suggested conservation action · requires confirmation'}
          </p>
          <p className="text-xs font-semibold text-[#193C31] mt-0.5 break-words">
            {proposal.kind === 'scenario' ? proposal.name : proposal.title}
          </p>
        </div>
        {status === 'saved' && (
          <span className="shrink-0 inline-flex items-center gap-1 rounded-md bg-[#193C31] px-2 py-0.5 text-[10.5px] font-medium text-[#D6E7BA]">
            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
            Saved
          </span>
        )}
      </div>

      {proposal.description && (
        <p className="text-[12px] text-[#222925] leading-relaxed">{proposal.description}</p>
      )}

      {proposal.kind === 'scenario' ? (
        <div className="grid grid-cols-3 gap-2 rounded-lg bg-white/90 border border-[#D8DED3] p-2 text-center">
          <div>
            <span className="block text-[10px] text-[#586B60]">Est. saving</span>
            <span className="font-mono text-xs font-semibold tabular-nums text-[#193C31]">
              {proposal.summary.savedKwh} kWh/mo
            </span>
          </div>
          <div>
            <span className="block text-[10px] text-[#586B60]">Est. cost</span>
            <span className="font-mono text-xs font-semibold tabular-nums text-[#193C31]">
              ₹{proposal.summary.savedCostInr.toLocaleString('en-IN')}/mo
            </span>
          </div>
          <div>
            <span className="block text-[10px] text-[#586B60]">Reduction</span>
            <span className="font-mono text-xs font-semibold tabular-nums text-[#193C31]">
              {proposal.summary.reductionPercent}%
            </span>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2 text-[11px] text-[#586B60]">
          <span className="rounded bg-white border border-[#D8DED3] px-2 py-0.5 capitalize">
            Difficulty: {proposal.difficulty}
          </span>
          {proposal.estimatedMonthlySavingKwh !== null && (
            <span className="rounded bg-white border border-[#D8DED3] px-2 py-0.5 font-mono tabular-nums text-[#193C31]">
              ~{proposal.estimatedMonthlySavingKwh} kWh/mo
            </span>
          )}
          {proposal.estimatedMonthlySavingInr !== null && (
            <span className="rounded bg-white border border-[#D8DED3] px-2 py-0.5 font-mono tabular-nums text-[#193C31]">
              ~₹{proposal.estimatedMonthlySavingInr.toLocaleString('en-IN')}/mo
            </span>
          )}
          {proposal.targetDate && (
            <span className="rounded bg-white border border-[#D8DED3] px-2 py-0.5 font-mono tabular-nums">
              Target: {proposal.targetDate}
            </span>
          )}
        </div>
      )}

      {err && (
        <p role="alert" className="text-[11.5px] text-[#991B1B] bg-white/80 rounded-lg px-2.5 py-1.5 border border-[#991B1B]/25">
          {err}
        </p>
      )}

      {status === 'pending' ? (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            disabled={saving || !canWrite}
            onClick={() => void handleConfirm()}
            className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#193C31] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#112A22] disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {saving
                ? 'Saving…'
                : proposal.kind === 'scenario'
                  ? 'Confirm & save scenario'
                  : 'Confirm & add action'}
            </span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => onDismiss(messageId, proposal.id)}
            className="min-h-[40px] px-3 py-1.5 rounded-lg border border-[#D8DED3] bg-white text-xs font-medium text-[#586B60] hover:text-[#193C31] hover:border-[#648575] transition-colors"
          >
            Dismiss
          </button>
          {!canWrite && (
            <span className="text-[11px] text-[#586B60]">Viewer role cannot save changes.</span>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onOpenSaved(proposal)}
          className="text-xs font-medium text-[#193C31] underline underline-offset-4 hover:text-[#112A22]"
        >
          {proposal.kind === 'scenario' ? 'Open in Virtual Auditor →' : 'View in Action Plan →'}
        </button>
      )}
    </div>
  );
};

interface MessageCardProps {
  message: CopilotMessage;
  isLastAssistant: boolean;
  isGenerating: boolean;
  canWrite: boolean;
  onRetry: (id: string) => void;
  onConfirmProposal: ProposalCardProps['onConfirm'];
  onDismissProposal: ProposalCardProps['onDismiss'];
  onOpenSavedProposal: ProposalCardProps['onOpenSaved'];
}

const MessageCard: React.FC<MessageCardProps> = ({
  message,
  isLastAssistant,
  isGenerating,
  canWrite,
  onRetry,
  onConfirmProposal,
  onDismissProposal,
  onOpenSavedProposal,
}) => {
  const [tracesOpen, setTracesOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[88%] rounded-2xl rounded-br-sm bg-[#193C31] text-white px-3.5 py-2.5 text-[13px] leading-relaxed shadow-sm whitespace-pre-wrap break-words">
          {message.content}
        </div>
      </div>
    );
  }

  const traces = message.toolTraces ?? [];
  const charts = message.charts ?? [];
  const proposals = message.proposals ?? [];
  const warnings = message.ungroundedNumberWarnings ?? [];

  const handleCopy = async () => {
    if (!message.content) return;
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted iframes
    }
  };

  return (
    <article className="flex items-start gap-2.5">
      <div
        className="mt-0.5 h-7 w-7 rounded-lg bg-[#193C31] text-[#D6E7BA] flex items-center justify-center shrink-0"
        aria-hidden="true"
      >
        <ClaudeEmblem className="h-4 w-4" />
      </div>

      <div className="min-w-0 flex-1 rounded-2xl rounded-tl-sm border border-[#D8DED3] bg-white p-3.5 space-y-2.5 shadow-[0_1px_2px_rgba(25,60,49,0.03)]">
        {/* Live streaming / tool phase indicator */}
        {message.isStreaming && message.statusLabel && (
          <div className="flex items-center gap-2 text-xs text-[#586B60]" role="status" aria-live="polite">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#193C31] shrink-0" aria-hidden="true" />
            <span>{message.statusLabel}</span>
          </div>
        )}

        {/* Deterministic mathematical tool audit accordion */}
        {traces.length > 0 && (
          <div className="rounded-xl border border-[#D8DED3] bg-[#F4F3EC]/80 overflow-hidden">
            <button
              type="button"
              onClick={() => setTracesOpen((v) => !v)}
              aria-expanded={tracesOpen}
              className="w-full px-3 py-2 text-[11.5px] font-medium text-[#193C31] flex items-center justify-between gap-2 hover:bg-[#E2EBD6]/50 transition-colors"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <Calculator className="h-3.5 w-3.5 text-[#648575] shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {traces.length} deterministic calculation{traces.length === 1 ? '' : 's'} verified
                </span>
              </span>
              {tracesOpen ? (
                <ChevronDown className="h-3.5 w-3.5 text-[#586B60] shrink-0" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-[#586B60] shrink-0" aria-hidden="true" />
              )}
            </button>

            {tracesOpen && (
              <ul className="border-t border-[#D8DED3]/80 px-3 py-2 space-y-1.5 text-[11px] bg-white/75">
                {traces.map((tr) => (
                  <li key={tr.callId} className="flex items-start gap-1.5">
                    <span
                      className={`mt-1 h-1.5 w-1.5 rounded-full shrink-0 ${
                        tr.ok ? 'bg-[#193C31]' : 'bg-[#C49A64]'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 text-[#222925] leading-snug">
                      <strong className="font-medium text-[#193C31]">{tr.label}:</strong>{' '}
                      <span className="text-[#586B60]">{tr.summary}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Contextual inline data visualizations produced by deterministic tools */}
        {charts.length > 0 && <CopilotCharts charts={charts} />}

        {/* Markdown narrative + accessible tables */}
        {message.content && (
          <div className={message.isStreaming ? 'relative' : ''}>
            <CopilotMarkdown content={message.content} />
            {message.isStreaming && (
              <span
                className="inline-block w-1.5 h-4 ml-0.5 align-middle bg-[#193C31] atlas-shimmer rounded-sm"
                aria-hidden="true"
              />
            )}
          </div>
        )}

        {/* Error state with inline retry */}
        {message.error && (
          <div
            role="alert"
            className="rounded-xl border border-[#C49A64]/55 bg-[#C49A64]/10 px-3 py-2.5 text-xs text-[#222925] space-y-2"
          >
            <p className="leading-relaxed">{message.error.message}</p>
            {!isGenerating && (
              <button
                type="button"
                onClick={() => onRetry(message.id)}
                className="min-h-[36px] px-3 py-1 rounded-lg border border-[#193C31] bg-white text-xs font-medium text-[#193C31] inline-flex items-center gap-1.5 hover:bg-[#E2EBD6]/70 transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
            )}
          </div>
        )}

        {/* Explicit numerical grounding audit warning when any figure wasn't in tool outputs */}
        {!message.isStreaming && warnings.length > 0 && (
          <div className="rounded-xl border border-[#C49A64]/50 bg-[#C49A64]/10 px-3 py-2 space-y-1">
            <p className="text-[11px] font-semibold text-[#6F4C1E] flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 text-[#C49A64] shrink-0" aria-hidden="true" />
              <span>Verify flagged figures against WattWise engine outputs</span>
            </p>
            <ul className="list-disc pl-4 text-[11px] text-[#586B60] space-y-0.5">
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Interactive read-only proposal confirmation cards */}
        {proposals.length > 0 && (
          <div className="space-y-2 pt-0.5">
            {proposals.map((prop) => (
              <ProposalCard
                key={prop.id}
                messageId={message.id}
                proposal={prop}
                canWrite={canWrite}
                onConfirm={onConfirmProposal}
                onDismiss={onDismissProposal}
                onOpenSaved={onOpenSavedProposal}
              />
            ))}
          </div>
        )}

        {/* Footer metadata & actions */}
        {!message.isStreaming && !message.error && message.content && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#D8DED3]/70 text-[10.5px] text-[#586B60]">
            <span className="font-mono tabular-nums truncate">
              {message.providerMeta
                ? `${message.providerMeta.modelId}${
                    message.providerMeta.toolProtocol === 'structured_fallback'
                      ? ' · structured tools'
                      : message.providerMeta.toolProtocol === 'native'
                        ? ' · native tools'
                        : ''
                  }`
                : 'Energy Copilot'}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleCopy()}
                aria-label="Copy response"
                className="min-h-[30px] px-2 rounded-md inline-flex items-center gap-1 hover:bg-[#F4F3EC] hover:text-[#193C31] transition-colors"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-[#193C31]" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </button>
              {isLastAssistant && !isGenerating && (
                <button
                  type="button"
                  onClick={() => onRetry(message.id)}
                  aria-label="Regenerate response"
                  className="min-h-[30px] px-2 rounded-md inline-flex items-center gap-1 hover:bg-[#F4F3EC] hover:text-[#193C31] transition-colors"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </article>
  );
};

interface ClaudeCopilotProps {
  onNavigate: (route: AppRoute, options?: { scenarioId?: string }) => void;
}

export const ClaudeCopilot: React.FC<ClaudeCopilotProps> = ({ onNavigate }) => {
  const prefersReduced = useReducedMotion();
  const { language, t } = useLanguage();
  const isHi = language === 'hi';
  const {
    user,
    emailVerified,
    isDemoPreview,
    bundle,
    sites,
    canWrite,
    useRealWorkspaceMode,
  } = useWorkspace();

  const {
    isOpen,
    isExpanded,
    canUseCopilot,
    isGenerating,
    currentRoute,
    serverStatus,
    conversations,
    activeConversationId,
    activeMessages,
    closeCopilot,
    toggleCopilot,
    setExpanded,
    newConversation,
    selectConversation,
    deleteConversation,
    clearActiveWorkspaceHistory,
    sendMessage,
    openWithLegacyTask,
    draftInput,
    setDraftInput,
    stopGeneration,
    retryFromMessage,
    confirmProposal,
    dismissProposal,
  } = useCopilot();

  const [isDesktop, setIsDesktop] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsDesktop(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Show persistent floating Claude icon on the right side of the authenticated application
  const isAuthenticated = Boolean(user && emailVerified);

  // Keyboard shortcuts: Alt+K to toggle copilot, Escape to close
  useEffect(() => {
    if (!isAuthenticated) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        toggleCopilot();
      } else if (e.key === 'Escape' && isOpen) {
        if (historyOpen) {
          setHistoryOpen(false);
        } else {
          closeCopilot();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAuthenticated, isOpen, historyOpen, toggleCopilot, closeCopilot]);

  // Focus input when opened on desktop
  useEffect(() => {
    if (isOpen && !isDemoPreview && isDesktop) {
      const timer = window.setTimeout(() => {
        textareaRef.current?.focus();
      }, 180);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [isOpen, isDemoPreview, isDesktop]);

  // Keep conversation scrolled to bottom as tokens stream in
  useEffect(() => {
    if (!isOpen) return;
    scrollEndRef.current?.scrollIntoView({
      behavior: isGenerating || prefersReduced ? 'auto' : 'smooth',
      block: 'end',
    });
  }, [isOpen, activeMessages.length, activeMessages[activeMessages.length - 1]?.content, activeMessages[activeMessages.length - 1]?.toolTraces?.length, isGenerating, prefersReduced]);

  // Auto-resize textarea height
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [draftInput]);

  // Dynamic page-aware suggested natural-language prompts
  const suggestedPrompts = useMemo(() => {
    const baseEn = [
      'Analyze my electricity consumption.',
      'Why did my electricity bill increase?',
      'How can I reduce my consumption by 15%?',
      'Compare my existing appliances with more efficient alternatives.',
      'Simulate reducing fan runtime by two hours.',
      'Create a practical conservation plan.',
    ];
    const baseHi = [
      'मेरी बिजली खपत का विश्लेषण करें।',
      'मेरा बिजली बिल क्यों बढ़ा?',
      'मैं अपनी खपत 15% कैसे कम कर सकता हूँ?',
      'मेरे मौजूदा उपकरणों की अधिक कुशल विकल्पों से तुलना करें।',
      'पंखे का समय दो घंटे कम करने का सिमुलेशन चलाएं।',
      'एक व्यावहारिक बिजली बचत योजना बनाएं।',
    ];
    const list = isHi ? [...baseHi] : [...baseEn];
    // Reorder slightly to prioritize prompts most relevant to current page
    if (currentRoute === 'auditor') {
      return [list[4], list[3], list[2], list[5], list[0], list[1]];
    }
    if (currentRoute === 'analysis') {
      return [list[1], list[0], list[2], list[4], list[3], list[5]];
    }
    if (currentRoute === 'actions') {
      return [list[5], list[2], list[3], list[4], list[0], list[1]];
    }
    return list;
  }, [currentRoute, isHi]);

  const preservedTasks: Array<{ id: AiTaskType; label: string }> = useMemo(
    () => [
      { id: 'explain_findings', label: t.actionsPage.aiTaskExplain },
      { id: 'interpret_anomalies', label: t.actionsPage.aiTaskAnomalies },
      { id: 'prioritize_recommendations', label: t.actionsPage.aiTaskPrioritize },
      { id: 'conservation_plan', label: t.actionsPage.aiTaskPlan },
      { id: 'explain_audit', label: t.actionsPage.aiTaskAudit },
    ],
    [t.actionsPage]
  );

  if (!isAuthenticated) {
    return null;
  }

  const routeLabel = isHi
    ? ROUTE_BADGE_LABELS[currentRoute].hi
    : ROUTE_BADGE_LABELS[currentRoute].en;

  const lastAssistantId = [...activeMessages]
    .reverse()
    .find((msg) => msg.role === 'assistant')?.id;

  const handleSubmit = () => {
    if (!draftInput.trim() || isGenerating || !canUseCopilot) return;
    void sendMessage(draftInput);
  };

  const handleOpenSavedProposal = (proposal: CopilotProposal) => {
    closeCopilot();
    if (proposal.kind === 'scenario') {
      onNavigate('auditor', { scenarioId: proposal.savedEntityId });
    } else {
      onNavigate('actions');
    }
  };

  const panelBody = (
    <div className="flex flex-col h-full min-h-0 bg-[#F4F3EC] text-[#222925]">
      {/* Mobile sheet grab handle */}
      <div className="lg:hidden flex justify-center pt-2 pb-1 bg-white rounded-t-2xl">
        <span className="h-1 w-10 rounded-full bg-[#D8DED3]" aria-hidden="true" />
      </div>

      {/* Header */}
      <header className="bg-white border-b border-[#D8DED3] px-4 py-3 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="h-9 w-9 rounded-xl bg-[#193C31] text-[#D6E7BA] flex items-center justify-center shrink-0">
            <ClaudeEmblem className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-[15px] font-semibold text-[#193C31] leading-tight truncate">
              {isHi ? 'ऊर्जा कोपायलट' : 'Energy Copilot'}
            </h2>
            <p className="text-[11px] text-[#586B60] truncate">
              {isDemoPreview
                ? isHi
                  ? 'डेमो पूर्वावलोकन (लॉक)'
                  : 'Demo preview (read-only)'
                : `${bundle.site.name} · ${routeLabel}`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!isDemoPreview && (
            <>
              <button
                type="button"
                onClick={() => {
                  setHistoryOpen((v) => !v);
                  setConfirmClear(false);
                }}
                aria-expanded={historyOpen}
                aria-label={isHi ? 'चैट इतिहास' : 'Conversation history'}
                title={isHi ? 'चैट इतिहास' : 'Conversation history'}
                className={`min-h-[40px] min-w-[40px] px-2 rounded-lg inline-flex items-center justify-center gap-1 text-xs font-medium transition-colors ${
                  historyOpen
                    ? 'bg-[#E2EBD6] text-[#193C31]'
                    : 'text-[#586B60] hover:bg-[#F4F3EC] hover:text-[#193C31]'
                }`}
              >
                <History className="h-4 w-4" aria-hidden="true" />
                {conversations.length > 0 && (
                  <span className="font-mono text-[10.5px] tabular-nums">
                    {conversations.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setHistoryOpen(false);
                  newConversation();
                }}
                disabled={isGenerating}
                aria-label={isHi ? 'नई बातचीत' : 'New conversation'}
                title={isHi ? 'नई बातचीत' : 'New conversation'}
                className="min-h-[40px] min-w-[40px] rounded-lg inline-flex items-center justify-center text-[#586B60] hover:bg-[#F4F3EC] hover:text-[#193C31] transition-colors"
              >
                <SquarePen className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setExpanded(!isExpanded)}
            aria-label={isExpanded ? 'Collapse panel width' : 'Expand panel width'}
            title={isExpanded ? 'Default width' : 'Wider panel'}
            className="hidden lg:inline-flex min-h-[40px] min-w-[40px] rounded-lg items-center justify-center text-[#586B60] hover:bg-[#F4F3EC] hover:text-[#193C31] transition-colors"
          >
            {isExpanded ? (
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={closeCopilot}
            aria-label={isHi ? 'पैनल बंद करें' : 'Close Energy Copilot'}
            className="min-h-[40px] min-w-[40px] rounded-lg inline-flex items-center justify-center text-[#586B60] hover:bg-[#F4F3EC] hover:text-[#193C31] transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Collapsible per-workspace private history list */}
      <AnimatePresence initial={false}>
        {historyOpen && !isDemoPreview && (
          <m.div
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={prefersReduced ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
            transition={{ duration: 0.2, ease: ATLAS_EASE }}
            className="bg-white border-b border-[#D8DED3] overflow-hidden shrink-0"
          >
            <div className="p-3 space-y-2 max-h-60 overflow-y-auto">
              <div className="flex items-center justify-between gap-2 px-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#586B60]">
                  {isHi ? 'इस कार्यक्षेत्र की बातचीत' : 'Private workspace chats'}
                </p>
                {conversations.length > 0 && !confirmClear && (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    className="text-[11px] font-medium text-[#991B1B] hover:underline inline-flex items-center gap-1"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    <span>{isHi ? 'सब हटाएं' : 'Clear all'}</span>
                  </button>
                )}
                {confirmClear && (
                  <div className="inline-flex items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        clearActiveWorkspaceHistory();
                        setConfirmClear(false);
                        setHistoryOpen(false);
                      }}
                      className="px-2 py-0.5 rounded bg-[#991B1B] text-white font-medium"
                    >
                      Confirm clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="px-1.5 py-0.5 text-[#586B60] hover:text-[#193C31]"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              {conversations.length === 0 ? (
                <p className="text-xs text-[#586B60] px-1 py-2">
                  {isHi
                    ? 'इस कार्यक्षेत्र में अभी कोई सहेजी गई बातचीत नहीं है।'
                    : 'No saved conversations for this workspace yet.'}
                </p>
              ) : (
                <ul className="space-y-1">
                  {conversations.map((conv) => {
                    const active = conv.id === activeConversationId;
                    return (
                      <li key={conv.id} className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            selectConversation(conv.id);
                            setHistoryOpen(false);
                          }}
                          disabled={isGenerating}
                          className={`flex-1 min-w-0 text-left px-2.5 py-2 rounded-lg text-xs transition-colors ${
                            active
                              ? 'bg-[#E2EBD6] text-[#193C31] font-medium'
                              : 'text-[#222925] hover:bg-[#F4F3EC]'
                          }`}
                        >
                          <span className="block truncate">{conv.title}</span>
                          <span className="block text-[10px] text-[#586B60] font-mono tabular-nums mt-0.5">
                            {conv.messages.length} msgs · {conv.updatedAt.slice(0, 10)}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={isGenerating}
                          onClick={() => deleteConversation(conv.id)}
                          aria-label={`Delete conversation ${conv.title}`}
                          className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[#586B60] hover:bg-[#F4F3EC] hover:text-[#991B1B]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </m.div>
        )}
      </AnimatePresence>

      {/* Main message scroll area */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4">
        {/* Demo mode guard when signed-in user explores synthetic demo */}
        {isDemoPreview ? (
          <div className="rounded-2xl border border-[#D8DED3] bg-white p-5 space-y-3">
            <div className="flex items-start gap-2.5">
              <Lock className="h-4 w-4 text-[#648575] mt-0.5 shrink-0" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[#193C31]">
                  {isHi
                    ? 'डेमो मोड में कोपायलट उपलब्ध नहीं है'
                    : 'Switch to your saved workspace to chat'}
                </p>
                <p className="text-xs leading-relaxed text-[#586B60]">
                  {isHi
                    ? 'API कोटा सुरक्षित रखने के लिए सिंथेटिक डेमो केवल स्थानीय गणितीय विश्लेषण का उपयोग करता है।'
                    : 'To protect API quota and isolate workspace data, Energy Copilot runs only inside verified, saved workspaces. Synthetic demo mode uses deterministic calculations only.'}
                </p>
              </div>
            </div>
            {sites.length > 0 && (
              <button
                type="button"
                onClick={useRealWorkspaceMode}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#193C31] text-white text-xs font-medium hover:bg-[#112A22] transition-colors"
              >
                {isHi ? 'मेरे कार्यक्षेत्र पर लौटें' : 'Return to saved workspace'}
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Honest unconfigured / rate-limit-guard notice */}
            {serverStatus && !serverStatus.configured && (
              <div className="rounded-xl border border-[#C49A64]/45 bg-white px-3.5 py-3 text-xs text-[#222925] space-y-1">
                <p className="font-semibold text-[#193C31]">
                  {isHi
                    ? 'बाहरी AI प्रदाता कॉन्फ़िगर नहीं है'
                    : 'External AI provider is not configured on this server'}
                </p>
                <p className="text-[#586B60] leading-relaxed">
                  {t.actionsPage.aiNotConfigured}
                </p>
              </div>
            )}

            {serverStatus?.configured &&
              serverStatus.distributedRateLimitRequired &&
              serverStatus.rateLimitBackend !== 'distributed' && (
                <div className="rounded-xl border border-[#C49A64]/55 bg-[#C49A64]/10 px-3.5 py-2.5 text-xs text-[#222925]">
                  Distributed rate limiting (Upstash Redis) is required before chat requests are
                  served on this deployment.
                </div>
              )}

            {/* Empty / Welcome state with page-aware prompts & preserved task chips */}
            {activeMessages.length === 0 ? (
              <div className="space-y-4">
                <div className="rounded-2xl border border-[#D8DED3] bg-white p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#193C31]">
                      {isHi ? 'क्लॉड ऊर्जा कोपायलट' : 'Grounded in your workspace math'}
                    </span>
                    <span className="text-[10.5px] font-mono tabular-nums text-[#586B60]">
                      {bundle.records.length} bills · {bundle.appliances.length} appliances
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-[#586B60]">
                    {isHi
                      ? 'अपनी बिजली खपत, बिल बदलाव, उपकरण सिमुलेशन या बचत लक्ष्य के बारे में स्वाभाविक भाषा में पूछें। सभी गणनाएं WattWise के सटीक इंजनों से होती हैं और कुछ भी सहेजने से पहले आपकी पुष्टि ली जाती है।'
                      : 'Ask natural-language questions about your bills, tariff slabs, appliances, anomalies, or reduction targets. Every calculation runs through WattWise’s read-only deterministic engines, and saving changes always requires your confirmation.'}
                  </p>
                </div>

                <div className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#586B60] px-0.5">
                    {isHi ? 'सुझाए गए प्रश्न' : 'Suggested questions'}
                  </p>
                  <div className="grid grid-cols-1 gap-1.5">
                    {suggestedPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        disabled={!canUseCopilot || isGenerating}
                        onClick={() => void sendMessage(prompt)}
                        className="w-full min-h-[42px] text-left px-3.5 py-2 rounded-xl border border-[#D8DED3] bg-white text-xs text-[#222925] hover:border-[#648575] hover:bg-[#E2EBD6]/35 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-between gap-2"
                      >
                        <span className="leading-snug">{prompt}</span>
                        <ChevronRight className="h-3.5 w-3.5 text-[#648575] shrink-0" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 pt-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#586B60] px-0.5">
                    {isHi ? 'त्वरित विश्लेषण कार्य' : 'Quick analysis actions'}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {preservedTasks.map((task) => (
                      <button
                        key={task.id}
                        type="button"
                        disabled={!canUseCopilot || isGenerating}
                        onClick={() => openWithLegacyTask(task.id)}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg border border-[#193C31]/25 bg-[#E2EBD6]/55 text-[11.5px] font-medium text-[#193C31] hover:bg-[#D6E7BA]/75 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                      >
                        {task.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3.5">
                {activeMessages.map((msg) => (
                  <MessageCard
                    key={msg.id}
                    message={msg}
                    isLastAssistant={msg.id === lastAssistantId}
                    isGenerating={isGenerating}
                    canWrite={canWrite}
                    onRetry={(id) => void retryFromMessage(id)}
                    onConfirmProposal={confirmProposal}
                    onDismissProposal={dismissProposal}
                    onOpenSavedProposal={handleOpenSavedProposal}
                  />
                ))}
              </div>
            )}
          </>
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Composer */}
      {!isDemoPreview && (
        <div className="bg-white border-t border-[#D8DED3] px-3.5 pt-3 pb-3 atlas-mobile-nav-pad shrink-0 space-y-1.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmit();
            }}
            className="flex items-end gap-2 rounded-xl border border-[#D8DED3] bg-[#F4F3EC]/70 px-3 py-2 focus-within:border-[#193C31] focus-within:bg-white transition-colors"
          >
            <label htmlFor="wattwise-copilot-input" className="sr-only">
              {isHi ? 'ऊर्जा कोपायलट से पूछें' : 'Ask Energy Copilot'}
            </label>
            <textarea
              ref={textareaRef}
              id="wattwise-copilot-input"
              rows={1}
              value={draftInput}
              maxLength={MAX_COPILOT_USER_MESSAGE_CHARS}
              disabled={!canUseCopilot && !isGenerating}
              onChange={(e) => setDraftInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder={
                canUseCopilot
                  ? isHi
                    ? 'बिजली बिल, उपकरण या बचत के बारे में पूछें…'
                    : 'Ask about bills, appliances, slabs, or savings…'
                  : isHi
                    ? 'AI प्रदाता कॉन्फ़िगर होने पर संदेश भेजें…'
                    : 'Configure server AI provider to start chatting…'
              }
              className="flex-1 resize-none bg-transparent text-[13px] leading-relaxed text-[#222925] placeholder:text-[#586B60] focus:outline-none min-h-[28px] max-h-32 py-1 disabled:cursor-not-allowed"
            />

            {isGenerating ? (
              <button
                type="button"
                onClick={stopGeneration}
                aria-label={isHi ? 'रोकें' : 'Stop generation'}
                title={isHi ? 'जनरेशन रोकें' : 'Stop generation'}
                className="min-h-[40px] min-w-[40px] rounded-lg bg-[#193C31] text-[#D6E7BA] flex items-center justify-center shrink-0 hover:bg-[#112A22] transition-colors"
              >
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!canUseCopilot || !draftInput.trim()}
                aria-label={isHi ? 'संदेश भेजें' : 'Send message'}
                className="min-h-[40px] min-w-[40px] rounded-lg bg-[#193C31] text-white flex items-center justify-center shrink-0 hover:bg-[#112A22] disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
              >
                <ArrowUp className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </form>

          <div className="flex items-center justify-between gap-2 px-0.5 text-[10.5px] text-[#586B60]">
            <span className="truncate">
              {isHi
                ? 'चैट व ऊर्जा संदर्भ FreeModel को भेजे जाते हैं · इतिहास इस डिवाइस पर'
                : 'Chat and energy context sent to FreeModel · History on this device'}
            </span>
            <span className="font-mono tabular-nums shrink-0">
              {draftInput.length > 1_400
                ? `${draftInput.length}/${MAX_COPILOT_USER_MESSAGE_CHARS}`
                : serverStatus?.configured
                  ? `${serverStatus.maxRequestsPerMinute}/min`
                  : ''}
            </span>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Persistent Claude-inspired floating icon on the right side */}
      <AnimatePresence>
        {!isOpen && (
          <m.button
            type="button"
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: 12 }}
            animate={prefersReduced ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: 12 }}
            transition={prefersReduced ? { duration: 0.1 } : ATLAS_SPRING}
            onClick={toggleCopilot}
            aria-label={isHi ? 'ऊर्जा कोपायलट खोलें (Alt+K)' : 'Open Energy Copilot (Alt+K)'}
            aria-expanded={isOpen}
            aria-controls="wattwise-copilot-drawer"
            title={isHi ? 'ऊर्जा कोपायलट (Alt+K)' : 'Energy Copilot (Alt+K)'}
            className="fixed right-4 bottom-[74px] lg:right-6 lg:bottom-6 z-40 group min-h-[52px] min-w-[52px] lg:h-[52px] lg:px-4 rounded-2xl bg-[#193C31] text-[#D6E7BA] border border-[#D6E7BA]/25 shadow-[0_12px_30px_-10px_rgba(17,42,34,0.55)] hover:bg-[#112A22] active:scale-[0.97] transition-all duration-150 inline-flex items-center justify-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#193C31] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F4F3EC] no-print"
          >
            <ClaudeEmblem className="h-5 w-5 shrink-0 transition-transform duration-300 group-hover:rotate-45" />
            <span className="hidden lg:inline text-xs font-semibold tracking-tight text-white whitespace-nowrap">
              {isHi ? 'कोपायलट' : 'Ask Claude'}
            </span>
          </m.button>
        )}
      </AnimatePresence>

      {/* Mount a single responsive drawer; duplicate hidden DOM breaks input focus and scroll refs. */}
      <AnimatePresence>
        {isOpen && (
          <m.div
            key="copilot-drawer-container"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className={isDesktop ? 'fixed inset-y-0 right-0 z-50 no-print pointer-events-none' : 'fixed inset-0 z-50 flex items-end bg-[#112A22]/45 no-print'}
            onClick={(e) => { if (!isDesktop && e.target === e.currentTarget) closeCopilot(); }}
          >
            <m.aside
              id="wattwise-copilot-drawer"
              role="complementary"
              aria-label="Energy Copilot chat panel"
              initial={prefersReduced ? { opacity: 0 } : isDesktop ? { x: '100%' } : { y: '100%' }}
              animate={prefersReduced ? { opacity: 1 } : { x: 0, y: 0 }}
              exit={prefersReduced ? { opacity: 0 } : isDesktop ? { x: '100%' } : { y: '100%' }}
              transition={prefersReduced ? { duration: 0.12 } : ATLAS_SPRING}
              className={isDesktop
                ? `pointer-events-auto h-full flex flex-col border-l border-[#D8DED3] shadow-[-16px_0_40px_-24px_rgba(17,42,34,0.38)] transition-[width] duration-200 ${isExpanded ? 'w-[540px]' : 'w-[420px]'}`
                : 'w-full h-[92dvh] rounded-t-2xl border-t border-[#D8DED3] overflow-hidden shadow-2xl'}
            >
              {panelBody}
            </m.aside>
          </m.div>
        )}
      </AnimatePresence>
    </>
  );
};
