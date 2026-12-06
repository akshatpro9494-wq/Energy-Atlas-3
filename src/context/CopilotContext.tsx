import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  createEmissionFactorSnapshot,
  createTariffSnapshot,
  evaluateMultiApplianceScenario,
  resolveWorkspaceMonthlyBaseline,
  toScenarioSummarySnapshot,
} from '../engine/auditor';
import {
  buildCopilotWorkspaceContext,
  buildPromptForLegacyTask,
  MAX_COPILOT_HISTORY_MESSAGES,
  MAX_COPILOT_TOTAL_HISTORY_CHARS,
  MAX_COPILOT_USER_MESSAGE_CHARS,
} from '../engine/copilotTools';
import { fetchAiServerStatus, streamCopilotChat } from '../services/aiClient';
import type {
  ActionResult,
  AiConceptId,
  AiStatusResponse,
  AiTaskType,
  AppRoute,
  AuditorScenarioInput,
  ConservationActionInput,
  CopilotConversation,
  CopilotMessage,
  CopilotProposal,
  ScenarioApplianceSnapshot,
} from '../types/energy';
import { useLanguage } from './LanguageContext';
import { useWorkspace } from './WorkspaceContext';

const STORAGE_PREFIX = 'wattwise:copilot:v1:';
const MAX_CONVERSATIONS_PER_WORKSPACE = 12;
const MAX_MESSAGES_PER_CONVERSATION = 40;

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function storageKey(uid: string, siteId: string): string {
  return `${STORAGE_PREFIX}${encodeURIComponent(uid)}:${encodeURIComponent(siteId)}`;
}

function readStoredConversations(uid: string, siteId: string): CopilotConversation[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey(uid, siteId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (c): c is CopilotConversation =>
          Boolean(c) &&
          typeof c === 'object' &&
          typeof (c as CopilotConversation).id === 'string' &&
          (c as CopilotConversation).siteId === siteId &&
          Array.isArray((c as CopilotConversation).messages)
      )
      .slice(0, MAX_CONVERSATIONS_PER_WORKSPACE)
      .map((conv) => ({
        ...conv,
        messages: conv.messages.slice(-MAX_MESSAGES_PER_CONVERSATION).map((m) => ({
          ...m,
          // Never restore a stale streaming spinner after page reload
          isStreaming: false,
          statusLabel: undefined,
        })),
      }));
  } catch {
    return [];
  }
}

function writeStoredConversations(
  uid: string,
  siteId: string,
  conversations: CopilotConversation[]
): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = conversations
      .filter((c) => c.siteId === siteId && c.messages.length > 0)
      .slice(0, MAX_CONVERSATIONS_PER_WORKSPACE)
      .map((c) => ({
        ...c,
        messages: c.messages.slice(-MAX_MESSAGES_PER_CONVERSATION).map((m) => ({
          ...m,
          isStreaming: false,
          statusLabel: undefined,
        })),
      }));
    if (trimmed.length === 0) {
      window.localStorage.removeItem(storageKey(uid, siteId));
    } else {
      window.localStorage.setItem(storageKey(uid, siteId), JSON.stringify(trimmed));
    }
  } catch {
    // Ignore storage quota or private browsing errors gracefully
  }
}

export function clearCopilotHistoryForWorkspace(uid: string, siteId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(storageKey(uid, siteId));
  } catch {
    // Ignore
  }
}

export function clearAllCopilotHistoryForUser(uid: string): number {
  if (typeof window === 'undefined') return 0;
  let removed = 0;
  try {
    const prefix = `${STORAGE_PREFIX}${encodeURIComponent(uid)}:`;
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(prefix)) keys.push(k);
    }
    for (const k of keys) {
      window.localStorage.removeItem(k);
      removed += 1;
    }
  } catch {
    // Ignore
  }
  return removed;
}

export function countCopilotConversationsForWorkspace(uid: string, siteId: string): number {
  return readStoredConversations(uid, siteId).length;
}

function deriveTitle(prompt: string): string {
  const clean = prompt.replace(/\s+/g, ' ').trim();
  if (clean.length <= 46) return clean || 'New conversation';
  return `${clean.slice(0, 45).trimEnd()}…`;
}

function buildBoundedApiMessages(
  messages: CopilotMessage[]
): Array<{ role: 'user' | 'assistant'; content: string }> {
  // Keep only non-empty completed messages plus the latest user message
  const clean = messages
    .filter((m) => m.content.trim().length > 0 && !m.error)
    .map((m) => ({
      role: m.role,
      content:
        m.role === 'user'
          ? m.content.trim().slice(0, MAX_COPILOT_USER_MESSAGE_CHARS)
          : m.content.trim().slice(0, 5_500),
    }));

  const sliced = clean.slice(-MAX_COPILOT_HISTORY_MESSAGES);
  // Enforce aggregate character budget from most recent backwards
  const selected: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  let total = 0;
  for (let i = sliced.length - 1; i >= 0; i -= 1) {
    const item = sliced[i];
    if (selected.length > 0 && total + item.content.length > MAX_COPILOT_TOTAL_HISTORY_CHARS) {
      break;
    }
    selected.unshift(item);
    total += item.content.length;
  }
  return selected;
}

interface CopilotContextValue {
  isOpen: boolean;
  isExpanded: boolean;
  canUseCopilot: boolean;
  isGenerating: boolean;
  currentRoute: AppRoute;
  serverStatus: AiStatusResponse | null;
  statusLoading: boolean;
  refreshServerStatus: () => Promise<void>;
  conversations: CopilotConversation[];
  activeConversationId: string | null;
  activeMessages: CopilotMessage[];
  openCopilot: () => void;
  closeCopilot: () => void;
  toggleCopilot: () => void;
  setExpanded: (expanded: boolean) => void;
  newConversation: () => void;
  selectConversation: (conversationId: string) => void;
  deleteConversation: (conversationId: string) => void;
  clearActiveWorkspaceHistory: () => void;
  clearAllMyHistory: () => number;
  sendMessage: (
    text: string,
    options?: { taskOrigin?: AiTaskType; conceptId?: AiConceptId; forceNewConversation?: boolean }
  ) => Promise<void>;
  openWithPrompt: (prompt: string, options?: { autoSend?: boolean }) => void;
  openWithLegacyTask: (task: AiTaskType, conceptId?: AiConceptId) => void;
  draftInput: string;
  setDraftInput: (value: string) => void;
  stopGeneration: () => void;
  retryFromMessage: (assistantMessageId?: string) => Promise<void>;
  confirmProposal: (
    messageId: string,
    proposal: CopilotProposal
  ) => Promise<ActionResult<{ id: string }>>;
  dismissProposal: (messageId: string, proposalId: string) => void;
}

const CopilotContext = createContext<CopilotContextValue | null>(null);

interface CopilotProviderProps {
  currentRoute: AppRoute;
  onNotify?: (message: string) => void;
  children: React.ReactNode;
}

export const CopilotProvider: React.FC<CopilotProviderProps> = ({
  currentRoute,
  onNotify,
  children,
}) => {
  const { language } = useLanguage();
  const {
    user,
    emailVerified,
    isDemoPreview,
    activeSiteId,
    workspaceLoading,
    bundle,
    anomalies,
    recommendations,
    goalEvaluations,
    canWrite,
    saveScenario,
    addAction,
  } = useWorkspace();

  const uid = user?.uid ?? null;
  const siteId = bundle.site.id;
  const isAuthenticatedWorkspace = Boolean(uid && emailVerified && !isDemoPreview && !bundle.isSyntheticDemo && !workspaceLoading && activeSiteId === siteId);

  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [draftInput, setDraftInput] = useState('');
  const [serverStatus, setServerStatus] = useState<AiStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [conversations, setConversations] = useState<CopilotConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const activeScopeRef = useRef<string>('');
  const conversationsRef = useRef<CopilotConversation[]>([]);
  conversationsRef.current = conversations;

  const refreshServerStatus = useCallback(async () => {
    setStatusLoading(true);
    const res = await fetchAiServerStatus();
    setServerStatus(res);
    setStatusLoading(false);
  }, []);

  // Load non-secret AI status once on mount
  useEffect(() => {
    void refreshServerStatus();
  }, [refreshServerStatus]);

  useEffect(() => () => { abortRef.current?.abort(); activeScopeRef.current = ''; }, []);

  // Isolate conversations strictly by (uid, siteId); abort any in-flight stream on switch/logout
  useEffect(() => {
    const scope = isAuthenticatedWorkspace && uid ? `${uid}:${siteId}` : '';
    if (activeScopeRef.current !== scope) {
      abortRef.current?.abort();
      abortRef.current = null;
      setIsGenerating(false);
      setDraftInput('');
      activeScopeRef.current = scope;
    }

    if (!isAuthenticatedWorkspace || !uid) {
      setConversations([]);
      setActiveConversationId(null);
      if (!user) setIsOpen(false);
      return;
    }

    const loaded = readStoredConversations(uid, siteId);
    setConversations(loaded);
    setActiveConversationId(loaded[0]?.id ?? null);
  }, [isAuthenticatedWorkspace, uid, siteId, user]);

  // Persist private conversations scoped to current (uid, siteId)
  const persistConversations = useCallback(
    (next: CopilotConversation[], targetUid: string, targetSiteId: string) => {
      writeStoredConversations(targetUid, targetSiteId, next);
    },
    []
  );

  // Listen to storage-clearing broadcasts from Settings -> Privacy & Data
  const clearActiveWorkspaceHistory = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsGenerating(false);
    if (uid && siteId) {
      clearCopilotHistoryForWorkspace(uid, siteId);
    }
    setConversations([]);
    setActiveConversationId(null);
  }, [uid, siteId]);

  const clearAllMyHistory = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsGenerating(false);
    if (!uid) return 0;
    const count = clearAllCopilotHistoryForUser(uid);
    setConversations([]);
    setActiveConversationId(null);
    return count;
  }, [uid]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [conversations, activeConversationId]
  );

  const activeMessages = activeConversation?.messages ?? [];

  const canUseCopilot = Boolean(isAuthenticatedWorkspace && serverStatus?.configured && serverStatus.copilotSupported && (!serverStatus.distributedRateLimitRequired || serverStatus.rateLimitBackend === 'distributed'));

  const openCopilot = useCallback(() => {
    setIsOpen(true);
    void refreshServerStatus();
  }, [refreshServerStatus]);

  const closeCopilot = useCallback(() => setIsOpen(false), []);
  const toggleCopilot = useCallback(() => {
    setIsOpen((prev) => {
      const next = !prev;
      if (next) void refreshServerStatus();
      return next;
    });
  }, [refreshServerStatus]);

  const newConversation = useCallback(() => {
    if (isGenerating) {
      abortRef.current?.abort();
      abortRef.current = null;
      setIsGenerating(false);
    }
    setActiveConversationId(null);
  }, [isGenerating]);

  const selectConversation = useCallback(
    (conversationId: string) => {
      if (isGenerating) {
        abortRef.current?.abort();
        abortRef.current = null;
        setIsGenerating(false);
      }
      setActiveConversationId(conversationId);
    },
    [isGenerating]
  );

  const deleteConversation = useCallback(
    (conversationId: string) => {
      if (!uid || !siteId) return;
      setConversations((prev) => {
        const next = prev.filter((c) => c.id !== conversationId);
        persistConversations(next, uid, siteId);
        return next;
      });
      setActiveConversationId((prevId) => {
        if (prevId !== conversationId) return prevId;
        const remaining = conversationsRef.current.filter((c) => c.id !== conversationId);
        return remaining[0]?.id ?? null;
      });
    },
    [uid, siteId, persistConversations]
  );

  const stopGeneration = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsGenerating(false);
    if (!uid || !siteId) return;
    setConversations((prev) => {
      const next = prev.map((c) => ({
        ...c,
        messages: c.messages.map((m) =>
          m.isStreaming
            ? {
                ...m,
                isStreaming: false,
                statusLabel: undefined,
                content:
                  m.content.trim().length > 0
                    ? `${m.content.trimEnd()}\n\n*(Generation stopped.)*`
                    : '*(Generation stopped before any text was received.)*',
              }
            : m
        ),
      }));
      persistConversations(next, uid, siteId);
      return next;
    });
  }, [uid, siteId, persistConversations]);

  const executeTurn = useCallback(
    async (params: {
      conversationId: string;
      historyForApi: CopilotMessage[];
      assistantMsgId: string;
      scopeKey: string;
      targetUid: string;
      targetSiteId: string;
    }) => {
      const { conversationId, historyForApi, assistantMsgId, scopeKey, targetUid, targetSiteId } =
        params;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setIsGenerating(true);

      const updateAssistant = (updater: (msg: CopilotMessage) => CopilotMessage, persist = false) => {
        if (activeScopeRef.current !== scopeKey) return;
        setConversations((prev) => {
          const next = prev.map((conv) =>
            conv.id !== conversationId
              ? conv
              : {
                  ...conv,
                  updatedAt: new Date().toISOString(),
                  messages: conv.messages.map((m) =>
                    m.id === assistantMsgId ? updater(m) : m
                  ),
                }
          );
          if (persist) {
            persistConversations(next, targetUid, targetSiteId);
          }
          return next;
        });
      };

      const workspaceContext = buildCopilotWorkspaceContext(
        bundle,
        anomalies,
        recommendations,
        goalEvaluations,
        currentRoute
      );

      const apiMessages = buildBoundedApiMessages(historyForApi);

      await streamCopilotChat({
        siteId: targetSiteId,
        conversationId,
        language,
        messages: apiMessages,
        workspaceContext,
        signal: controller.signal,
        onEvent: (ev) => {
          if (activeScopeRef.current !== scopeKey || controller.signal.aborted) return;
          switch (ev.type) {
            case 'status':
              updateAssistant((m) => ({ ...m, statusLabel: ev.detail }));
              break;
            case 'tool_start':
              updateAssistant((m) => ({
                ...m,
                statusLabel: `Running ${ev.label.toLowerCase()}…`,
              }));
              break;
            case 'tool_result':
              updateAssistant((m) => ({
                ...m,
                toolTraces: [...(m.toolTraces ?? []), ev.trace],
                charts: ev.chart ? [...(m.charts ?? []), ev.chart] : m.charts,
              }));
              break;
            case 'proposal':
              updateAssistant((m) => ({
                ...m,
                proposals: [...(m.proposals ?? []), ev.proposal],
              }));
              break;
            case 'delta':
              updateAssistant((m) => ({
                ...m,
                statusLabel: undefined,
                content: `${m.content}${ev.text}`,
              }));
              break;
            case 'done':
              updateAssistant(
                (m) => ({
                  ...m,
                  content: ev.content,
                  isStreaming: false,
                  statusLabel: undefined,
                  toolTraces: ev.toolTraces,
                  charts: ev.charts,
                  proposals: ev.proposals.map((p) => {
                    const existing = m.proposals?.find((ep) => ep.id === p.id);
                    return existing?.status ? { ...p, status: existing.status } : p;
                  }),
                  ungroundedNumberWarnings: ev.ungroundedNumberWarnings,
                  providerMeta: ev.providerMeta,
                  error: undefined,
                }),
                true
              );
              break;
            case 'error':
              updateAssistant(
                (m) => ({
                  ...m,
                  isStreaming: false,
                  statusLabel: undefined,
                  error: {
                    code: ev.code,
                    message: ev.error,
                    retryAfterSeconds: ev.retryAfterSeconds,
                  },
                }),
                true
              );
              break;
          }
        },
      });

      if (abortRef.current === controller) {
        abortRef.current = null;
        setIsGenerating(false);
      }
    },
    [bundle, anomalies, recommendations, goalEvaluations, currentRoute, language, persistConversations]
  );

  const sendMessage = useCallback(
    async (
      rawText: string,
      options?: { taskOrigin?: AiTaskType; conceptId?: AiConceptId; forceNewConversation?: boolean }
    ) => {
      const trimmed = rawText.trim().slice(0, MAX_COPILOT_USER_MESSAGE_CHARS);
      if (!trimmed) return;
      if (!canUseCopilot || !uid || abortRef.current) return;

      const now = new Date().toISOString();
      const userMsg: CopilotMessage = {
        id: makeId('msg-u'),
        role: 'user',
        content: trimmed,
        createdAt: now,
        taskOrigin: options?.taskOrigin,
        conceptId: options?.conceptId,
      };
      const assistantMsg: CopilotMessage = {
        id: makeId('msg-a'),
        role: 'assistant',
        content: '',
        createdAt: now,
        isStreaming: true,
        statusLabel: 'Connecting to Energy Copilot…',
        toolTraces: [],
        charts: [],
        proposals: [],
      };

      const existingConv =
        !options?.forceNewConversation && activeConversationId
          ? conversationsRef.current.find((c) => c.id === activeConversationId) ?? null
          : null;

      const convId = existingConv ? existingConv.id : makeId('conv');
      const updatedHistory = [...(existingConv?.messages ?? []), userMsg];

      const nextConv: CopilotConversation = existingConv
        ? {
            ...existingConv,
            updatedAt: now,
            messages: [...updatedHistory, assistantMsg].slice(-MAX_MESSAGES_PER_CONVERSATION),
          }
        : {
            id: convId,
            siteId,
            title: deriveTitle(trimmed),
            createdAt: now,
            updatedAt: now,
            messages: [userMsg, assistantMsg],
          };

      const nextList = [
        nextConv,
        ...conversationsRef.current.filter((c) => c.id !== convId),
      ].slice(0, MAX_CONVERSATIONS_PER_WORKSPACE);

      setConversations(nextList);
      setActiveConversationId(convId);
      setDraftInput('');
      persistConversations(nextList, uid, siteId);

      await executeTurn({
        conversationId: convId,
        historyForApi: updatedHistory,
        assistantMsgId: assistantMsg.id,
        scopeKey: `${uid}:${siteId}`,
        targetUid: uid,
        targetSiteId: siteId,
      });
    },
    [canUseCopilot, uid, siteId, activeConversationId, persistConversations, executeTurn]
  );

  const retryFromMessage = useCallback(
    async (assistantMessageId?: string) => {
      if (!canUseCopilot || !uid || !activeConversationId || isGenerating || abortRef.current) return;
      const conv = conversationsRef.current.find((c) => c.id === activeConversationId);
      if (!conv || conv.messages.length === 0) return;

      let targetIdx = -1;
      if (assistantMessageId) {
        targetIdx = conv.messages.findIndex((m) => m.id === assistantMessageId);
      } else {
        for (let i = conv.messages.length - 1; i >= 0; i -= 1) {
          if (conv.messages[i].role === 'assistant') {
            targetIdx = i;
            break;
          }
        }
      }
      if (targetIdx <= 0) return;
      const historyUpToUser = conv.messages.slice(0, targetIdx);
      if (historyUpToUser[historyUpToUser.length - 1]?.role !== 'user') return;

      const retryAssistant: CopilotMessage = {
        id: makeId('msg-a'),
        role: 'assistant',
        content: '',
        createdAt: new Date().toISOString(),
        isStreaming: true,
        statusLabel: 'Retrying calculation…',
        toolTraces: [],
        charts: [],
        proposals: [],
      };

      const nextConv: CopilotConversation = {
        ...conv,
        updatedAt: new Date().toISOString(),
        messages: [...historyUpToUser, retryAssistant],
      };
      const nextList = [
        nextConv,
        ...conversationsRef.current.filter((c) => c.id !== conv.id),
      ];
      setConversations(nextList);
      persistConversations(nextList, uid, siteId);

      await executeTurn({
        conversationId: conv.id,
        historyForApi: historyUpToUser,
        assistantMsgId: retryAssistant.id,
        scopeKey: `${uid}:${siteId}`,
        targetUid: uid,
        targetSiteId: siteId,
      });
    },
    [canUseCopilot, uid, siteId, activeConversationId, isGenerating, persistConversations, executeTurn]
  );

  const openWithPrompt = useCallback(
    (prompt: string, options?: { autoSend?: boolean }) => {
      setIsOpen(true);
      if (options?.autoSend && canUseCopilot && !isGenerating) {
        void sendMessage(prompt);
      } else {
        setDraftInput(prompt);
      }
    },
    [canUseCopilot, isGenerating, sendMessage]
  );

  const openWithLegacyTask = useCallback(
    (task: AiTaskType, conceptId?: AiConceptId) => {
      const prompt = buildPromptForLegacyTask(task, language, conceptId);
      setIsOpen(true);
      if (canUseCopilot && !isGenerating) {
        void sendMessage(prompt, { taskOrigin: task, conceptId });
      } else {
        setDraftInput(prompt);
      }
    },
    [language, canUseCopilot, isGenerating, sendMessage]
  );

  const updateProposalState = useCallback(
    (
      messageId: string,
      proposalId: string,
      status: 'saved' | 'dismissed',
      savedEntityId?: string
    ) => {
      if (!uid || !siteId) return;
      setConversations((prev) => {
        const next = prev.map((conv) => ({
          ...conv,
          messages: conv.messages.map((m) =>
            m.id !== messageId
              ? m
              : {
                  ...m,
                  proposals: m.proposals?.map((p) =>
                    p.id === proposalId ? { ...p, status, savedEntityId } : p
                  ),
                }
          ),
        }));
        persistConversations(next, uid, siteId);
        return next;
      });
    },
    [uid, siteId, persistConversations]
  );

  const confirmProposal = useCallback(
    async (
      messageId: string,
      proposal: CopilotProposal
    ): Promise<ActionResult<{ id: string }>> => {
      if (!isAuthenticatedWorkspace || !canWrite || isGenerating || proposal.status === 'saved' || proposal.status === 'dismissed') {
        return {
          ok: false,
          error: 'Your workspace role is read-only. Ask an owner or editor to save changes.',
        };
      }

      if (proposal.kind === 'scenario') {
        const ivById = new Map(proposal.interventions.map((iv) => [iv.applianceId, iv]));
        const snapshots: ScenarioApplianceSnapshot[] = bundle.appliances.map((app) => {
          const iv = ivById.get(app.id);
          return {
            applianceId: app.id,
            name: app.name,
            category: app.category,
            quantity: app.quantity,
            powerWatts: app.powerWatts,
            hoursPerDay: app.hoursPerDay,
            daysPerMonth: app.daysPerMonth,
            dutyCycle: app.dutyCycle,
            standbyWatts: app.standbyWatts,
            standbyHoursPerDay: app.standbyHoursPerDay,
            enabled: Boolean(iv?.enabled),
            runtimeReductionHoursPerDay: iv ? iv.runtimeReductionHoursPerDay : 0,
            replacementWatts: iv ? iv.replacementWatts : null,
            standbyReductionHoursPerDay: iv ? iv.standbyReductionHoursPerDay : 0,
            replacementStandbyWatts: iv ? iv.replacementStandbyWatts : null,
          };
        });

        const enabledAny = snapshots.some((s) => s.enabled);
        if (!enabledAny) {
          return {
            ok: false,
            error:
              'The referenced appliances are no longer present in your workspace inventory.',
          };
        }

        const tariffSnap = createTariffSnapshot(bundle.tariff);
        const efSnap = createEmissionFactorSnapshot(bundle.emissionFactor);
        const wsBaseline = resolveWorkspaceMonthlyBaseline(bundle.records, bundle.isSyntheticDemo);
        const sim = evaluateMultiApplianceScenario({
          appliances: snapshots,
          tariff: tariffSnap,
          emissionFactor: efSnap,
          workspaceBaseline: wsBaseline,
        });

        if (!sim.valid) {
          return {
            ok: false,
            error: sim.errors[0]?.message ?? 'Proposed scenario failed deterministic validation.',
          };
        }

        const input: AuditorScenarioInput = {
          name: proposal.name,
          description: proposal.description ?? 'Created from confirmed Energy Copilot proposal.',
          applianceSnapshots: snapshots,
          tariffSnapshot: tariffSnap,
          emissionFactorSnapshot: efSnap,
          workspaceBaselineSnapshot: wsBaseline,
          summarySnapshot: toScenarioSummarySnapshot(sim),
        };

        const res = await saveScenario(input);
        if (!res.ok || !res.data) {
          return { ok: false, error: res.error ?? 'Could not save scenario.' };
        }
        updateProposalState(messageId, proposal.id, 'saved', res.data.id);
        onNotify?.(`Saved scenario "${res.data.name}" to Virtual Auditor.`);
        return { ok: true, data: { id: res.data.id } };
      }

      const actionInput: ConservationActionInput = {
        title: proposal.title,
        description: proposal.description,
        category: proposal.category,
        status: 'planned',
        difficulty: proposal.difficulty,
        estimatedMonthlySavingKwh: proposal.estimatedMonthlySavingKwh,
        estimatedMonthlySavingInr: proposal.estimatedMonthlySavingInr,
        linkedScenarioId: null,
        linkedRecommendationKey: proposal.linkedRecommendationKey,
        targetDate: proposal.targetDate,
        notes: proposal.note ?? 'Added from confirmed Energy Copilot proposal.',
      };

      const res = await addAction(actionInput);
      if (!res.ok || !res.data) {
        return { ok: false, error: res.error ?? 'Could not save conservation action.' };
      }
      updateProposalState(messageId, proposal.id, 'saved', res.data.id);
      onNotify?.(`Added "${res.data.title}" to your Action Plan.`);
      return { ok: true, data: { id: res.data.id } };
    },
    [isAuthenticatedWorkspace, canWrite, isGenerating, bundle, saveScenario, addAction, updateProposalState, onNotify]
  );

  const dismissProposal = useCallback(
    (messageId: string, proposalId: string) => {
      updateProposalState(messageId, proposalId, 'dismissed');
    },
    [updateProposalState]
  );

  const value = useMemo<CopilotContextValue>(
    () => ({
      isOpen,
      isExpanded,
      canUseCopilot,
      isGenerating,
      currentRoute,
      serverStatus,
      statusLoading,
      refreshServerStatus,
      conversations,
      activeConversationId,
      activeMessages,
      openCopilot,
      closeCopilot,
      toggleCopilot,
      setExpanded: setIsExpanded,
      newConversation,
      selectConversation,
      deleteConversation,
      clearActiveWorkspaceHistory,
      clearAllMyHistory,
      sendMessage,
      openWithPrompt,
      openWithLegacyTask,
      draftInput,
      setDraftInput,
      stopGeneration,
      retryFromMessage,
      confirmProposal,
      dismissProposal,
    }),
    [
      isOpen,
      isExpanded,
      canUseCopilot,
      isGenerating,
      currentRoute,
      serverStatus,
      statusLoading,
      refreshServerStatus,
      conversations,
      activeConversationId,
      activeMessages,
      openCopilot,
      closeCopilot,
      toggleCopilot,
      newConversation,
      selectConversation,
      deleteConversation,
      clearActiveWorkspaceHistory,
      clearAllMyHistory,
      sendMessage,
      openWithPrompt,
      openWithLegacyTask,
      draftInput,
      stopGeneration,
      retryFromMessage,
      confirmProposal,
      dismissProposal,
    ]
  );

  return <CopilotContext.Provider value={value}>{children}</CopilotContext.Provider>;
};

export function useCopilot(): CopilotContextValue {
  const ctx = useContext(CopilotContext);
  if (!ctx) {
    throw new Error('useCopilot must be used inside a CopilotProvider.');
  }
  return ctx;
}
