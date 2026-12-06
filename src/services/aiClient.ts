import type { NonIdentifyingAiPayload } from '../engine/aiValidation';
import type { CopilotWorkspaceContext } from '../engine/copilotTools';
import { auth } from '../lib/firebase';
import type {
  AiAnalyzeApiResponse,
  AiConceptId,
  AiStatusResponse,
  AiTaskType,
  AppLanguage,
  CopilotChatApiResponse,
  CopilotStreamEvent,
} from '../types/energy';

export async function fetchAiServerStatus(): Promise<AiStatusResponse> {
  try {
    const res = await fetch('/api/ai/status', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return {
        configured: false,
        providerType: null,
        modelConfigured: false,
        maxRequestsPerMinute: 10,
      };
    }
    const data = (await res.json()) as Partial<AiStatusResponse>;
    return {
      configured: data.configured === true,
      providerType:
        data.providerType === 'openai_compatible' || data.providerType === 'anthropic_compatible'
          ? data.providerType
          : null,
      modelConfigured: data.modelConfigured === true,
      maxRequestsPerMinute:
        typeof data.maxRequestsPerMinute === 'number' && Number.isFinite(data.maxRequestsPerMinute)
          ? data.maxRequestsPerMinute
          : 10,
      allowlistEnforced: data.allowlistEnforced === true,
      rateLimitBackend:
        data.rateLimitBackend === 'distributed' || data.rateLimitBackend === 'instance_memory'
          ? data.rateLimitBackend
          : undefined,
      distributedRateLimitRequired: data.distributedRateLimitRequired === true,
      copilotSupported: data.copilotSupported !== false,
      streamingSupported: data.streamingSupported !== false,
      toolCallingProtocol:
        data.toolCallingProtocol === 'native_with_structured_fallback'
          ? 'native_with_structured_fallback'
          : undefined,
    };
  } catch {
    return {
      configured: false,
      providerType: null,
      modelConfigured: false,
      maxRequestsPerMinute: 10,
    };
  }
}

export async function requestAiExplanation(params: {
  siteId: string;
  task: AiTaskType;
  language: AppLanguage;
  conceptId?: AiConceptId;
  payload: NonIdentifyingAiPayload;
}): Promise<AiAnalyzeApiResponse> {
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    return {
      ok: false,
      code: 'UNAUTHENTICATED',
      error:
        'Sign in with a verified account to request optional AI explanations. Anonymous demo mode uses deterministic analysis only.',
    };
  }

  let idToken: string;
  try {
    idToken = await currentUser.getIdToken();
  } catch {
    return {
      ok: false,
      code: 'UNAUTHENTICATED',
      error: 'Could not read your session token. Please sign in again.',
    };
  }

  try {
    const res = await fetch('/api/ai/analyze', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
    });

    const data = (await res.json()) as AiAnalyzeApiResponse;
    return data;
  } catch {
    return {
      ok: false,
      code: 'PROVIDER_ERROR',
      error:
        'Unable to reach the WattWise analysis endpoint. Check your connection — deterministic recommendations remain fully available.',
    };
  }
}

export async function streamCopilotChat(params: {
  siteId: string;
  conversationId?: string;
  language: AppLanguage;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  workspaceContext: CopilotWorkspaceContext;
  signal?: AbortSignal;
  onEvent: (event: CopilotStreamEvent) => void;
}): Promise<CopilotChatApiResponse> {
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    const err: CopilotChatApiResponse = {
      ok: false,
      code: 'UNAUTHENTICATED',
      error:
        'Sign in with a verified account and open a saved workspace to use Energy Copilot. Anonymous demo mode uses deterministic calculations only.',
    };
    params.onEvent({ type: 'error', code: 'UNAUTHENTICATED', error: err.error! });
    return err;
  }

  let idToken: string;
  try {
    idToken = await currentUser.getIdToken();
  } catch {
    const err: CopilotChatApiResponse = {
      ok: false,
      code: 'UNAUTHENTICATED',
      error: 'Could not read your session token. Please sign in again.',
    };
    params.onEvent({ type: 'error', code: 'UNAUTHENTICATED', error: err.error! });
    return err;
  }

  try {
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        siteId: params.siteId,
        conversationId: params.conversationId,
        language: params.language,
        stream: true,
        messages: params.messages,
        workspaceContext: params.workspaceContext,
      }),
      signal: params.signal,
    });

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();

    if (!res.ok || !contentType.includes('text/event-stream')) {
      const data = (await res.json().catch(() => null)) as CopilotChatApiResponse | null;
      if (data?.ok && data.content && data.providerMeta) {
        const doneEvent: CopilotStreamEvent = {
          type: 'done',
          content: data.content,
          toolTraces: data.toolTraces ?? [],
          charts: data.charts ?? [],
          proposals: data.proposals ?? [],
          ungroundedNumberWarnings: data.ungroundedNumberWarnings ?? [],
          providerMeta: data.providerMeta,
        };
        params.onEvent(doneEvent);
        return data;
      }
      const errResp: CopilotChatApiResponse = {
        ok: false,
        code: data?.code ?? 'PROVIDER_ERROR',
        retryAfterSeconds: data?.retryAfterSeconds,
        error:
          data?.error ??
          `Energy Copilot request failed (HTTP ${res.status}). Deterministic tools remain available.`,
      };
      params.onEvent({
        type: 'error',
        code: errResp.code!,
        error: errResp.error!,
        retryAfterSeconds: errResp.retryAfterSeconds,
      });
      return errResp;
    }

    if (!res.body || typeof res.body.getReader !== 'function') {
      const errResp: CopilotChatApiResponse = {
        ok: false,
        code: 'PROVIDER_ERROR',
        error: 'Streaming response body was unavailable.',
      };
      params.onEvent({ type: 'error', code: 'PROVIDER_ERROR', error: errResp.error! });
      return errResp;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResponse: CopilotChatApiResponse | null = null;

    const handleBlock = (rawBlock: string) => {
      const lines = rawBlock.split('\n');
      const dataLines: string[] = [];
      for (const l of lines) {
        if (l.startsWith('data:')) {
          dataLines.push(l.slice(5).trim());
        }
      }
      if (dataLines.length === 0) return;
      const joined = dataLines.join('\n');
      if (!joined || joined === '[DONE]') return;
      let ev: CopilotStreamEvent;
      try {
        ev = JSON.parse(joined) as CopilotStreamEvent;
      } catch {
        return;
      }
      params.onEvent(ev);
      if (ev.type === 'done') {
        finalResponse = {
          ok: true,
          content: ev.content,
          toolTraces: ev.toolTraces,
          charts: ev.charts,
          proposals: ev.proposals,
          ungroundedNumberWarnings: ev.ungroundedNumberWarnings,
          providerMeta: ev.providerMeta,
        };
      } else if (ev.type === 'error') {
        finalResponse = {
          ok: false,
          code: ev.code,
          error: ev.error,
          retryAfterSeconds: ev.retryAfterSeconds,
        };
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() ?? '';
          for (const b of blocks) handleBlock(b);
        }
      }
      if (buffer.trim()) handleBlock(buffer);
    } finally {
      reader.releaseLock();
    }

    if (finalResponse) return finalResponse;
    const fallbackErr: CopilotChatApiResponse = {
      ok: false,
      code: 'PROVIDER_ERROR',
      error: 'The copilot stream ended before finishing. Please retry.',
    };
    params.onEvent({ type: 'error', code: 'PROVIDER_ERROR', error: fallbackErr.error! });
    return fallbackErr;
  } catch (err) {
    if (
      params.signal?.aborted ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      return { ok: false, code: 'ABORTED', error: 'Generation stopped.' };
    }
    const netErr: CopilotChatApiResponse = {
      ok: false,
      code: 'PROVIDER_ERROR',
      error:
        'Unable to reach the WattWise Energy Copilot endpoint. Check your connection — deterministic calculations remain fully available.',
    };
    params.onEvent({ type: 'error', code: 'PROVIDER_ERROR', error: netErr.error! });
    return netErr;
  }
}
