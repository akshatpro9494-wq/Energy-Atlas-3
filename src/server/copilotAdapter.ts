import {
  auditCopilotNumericalClaims,
  buildCopilotSystemPrompt,
  COPILOT_TOOL_LABELS,
  COPILOT_TOOL_SPECS,
  executeCopilotTool,
  isValidCopilotToolName,
  MAX_COPILOT_TOOL_ITERATIONS,
  MAX_COPILOT_TOTAL_TOOL_CALLS,
  structuredToolEnvelopeSchema,
  type CopilotWorkspaceContext,
} from '../engine/copilotTools.js';
import type {
  AiErrorCode,
  AppLanguage,
  CopilotChartSpec,
  CopilotChatApiResponse,
  CopilotProposal,
  CopilotProviderMeta,
  CopilotStreamEvent,
  CopilotToolProtocol,
  CopilotToolTrace,
} from '../types/energy.js';
import {
  isSafeAiEndpointUrl,
  normalizeOpenAiCompletionsEndpoint,
  verifyResolvedHostIsPublic,
  type AiServerConfig,
  type DnsLookupFn,
} from './aiAdapter.js';

const MAX_UPSTREAM_BYTES = 524_288; // 512 KB hard cap for JSON or SSE payload

interface InternalToolCall {
  id: string;
  name: string;
  argumentsRaw: string;
  parsedArgs?: Record<string, unknown>;
}

interface ParsedProviderTurn {
  ok: true;
  text: string;
  toolCalls: InternalToolCall[];
  streamed: boolean;
}

interface ProviderTurnError {
  ok: false;
  status: number;
  code: AiErrorCode;
  error: string;
  unsupportedTools?: boolean;
  unsupportedStream?: boolean;
}

type ProviderTurnResult = ParsedProviderTurn | ProviderTurnError;

export interface RunCopilotChatParams {
  config: AiServerConfig;
  language: AppLanguage;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  workspaceContext: CopilotWorkspaceContext;
  wantStream: boolean;
  signal?: AbortSignal;
  onEvent?: (event: CopilotStreamEvent) => void;
  fetchImpl?: typeof fetch;
  dnsLookupImpl?: DnsLookupFn;
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof Error && err.name === 'AbortError') ||
    (typeof err === 'object' &&
      err !== null &&
      'name' in err &&
      (err as { name: string }).name === 'AbortError')
  );
}

async function readBoundedText(
  response: Response,
  maxBytes = MAX_UPSTREAM_BYTES
): Promise<{ ok: true; text: string } | { ok: false }> {
  const lenHeader = response.headers?.get?.('content-length');
  if (lenHeader) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) return { ok: false };
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) return { ok: false };
    return { ok: true, text };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false };
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}

function mapHttpError(status: number, bodyPreview: string): ProviderTurnError {
  if (status >= 300 && status < 400) {
    return {
      ok: false,
      status: 502,
      code: 'PROVIDER_ERROR',
      error:
        'External AI provider returned a redirect, which is blocked for security. Deterministic calculations remain available.',
    };
  }
  const unsupportedTools =
    (status === 400 || status === 422 || status === 501) &&
    /\b(tools?|tool_choice|function_call|functions|tool calling|not support(?:ed)?.*tool)\b/i.test(
      bodyPreview
    );
  const unsupportedStream =
    (status === 400 || status === 422) && /\bstream(?:ing)?\b/i.test(bodyPreview);

  const error =
    status === 401 || status === 403
      ? `External AI provider rejected credentials (HTTP ${status}). Deterministic calculations remain available.`
      : status === 402 || status === 429
        ? `External AI provider quota or rate limit was reached (HTTP ${status}). Please try again shortly — deterministic calculations remain available.`
        : status === 404
          ? 'Configured AI model or endpoint was not found on the provider (HTTP 404). Automatic model substitution is disabled; deterministic calculations remain available.'
          : `External AI provider returned HTTP ${status}. Deterministic calculations remain available.`;

  return {
    ok: false,
    status: 502,
    code: 'PROVIDER_ERROR',
    error,
    unsupportedTools,
    unsupportedStream,
  };
}

function buildOpenAiToolsPayload() {
  return COPILOT_TOOL_SPECS.map((spec) => ({
    type: 'function' as const,
    function: {
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
    },
  }));
}

function buildAnthropicToolsPayload() {
  return COPILOT_TOOL_SPECS.map((spec) => ({
    name: spec.name,
    description: spec.description,
    input_schema: spec.parameters,
  }));
}

function extractJsonObject(raw: string): string | null {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  return candidate.slice(start, end + 1);
}

function safeParseJsonObject(raw: string): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const extracted = extractJsonObject(raw);
    if (extracted) {
      try {
        const parsed: unknown = JSON.parse(extracted);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // Fall through
      }
    }
  }
  return {};
}

async function consumeOpenAiSse(
  response: Response,
  onDelta?: (text: string) => void
): Promise<ProviderTurnResult> {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const bounded = await readBoundedText(response);
    if (!bounded.ok) {
      return {
        ok: false,
        status: 502,
        code: 'INVALID_AI_RESPONSE',
        error: 'External AI stream exceeded the maximum allowed size.',
      };
    }
    return parseOpenAiJsonBody(bounded.text);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let totalBytes = 0;
  let fullText = '';
  const toolAcc = new Map<number, { id: string; name: string; argumentsRaw: string }>();

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let parsed: {
      choices?: Array<{
        delta?: {
          content?: unknown;
          tool_calls?: Array<{
            index?: number;
            id?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
      }>;
    };
    try {
      parsed = JSON.parse(payload) as typeof parsed;
    } catch {
      return;
    }
    const delta = parsed.choices?.[0]?.delta;
    if (!delta) return;

    if (typeof delta.content === 'string' && delta.content.length > 0) {
      fullText += delta.content;
      onDelta?.(delta.content);
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = typeof tc.index === 'number' ? tc.index : 0;
        const current = toolAcc.get(idx) ?? {
          id: `call_${idx + 1}`,
          name: '',
          argumentsRaw: '',
        };
        if (typeof tc.id === 'string' && tc.id.trim()) current.id = tc.id.trim();
        if (typeof tc.function?.name === 'string') current.name += tc.function.name;
        if (typeof tc.function?.arguments === 'string') {
          current.argumentsRaw += tc.function.arguments;
        }
        toolAcc.set(idx, current);
      }
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_UPSTREAM_BYTES) {
          await reader.cancel().catch(() => {});
          return {
            ok: false,
            status: 502,
            code: 'INVALID_AI_RESPONSE',
            error: 'External AI stream exceeded the maximum allowed size.',
          };
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const l of lines) processLine(l);
      }
    }
    if (buffer.trim()) processLine(buffer);
  } finally {
    reader.releaseLock();
  }

  const toolCalls: InternalToolCall[] = Array.from(toolAcc.entries())
    .sort(([a], [b]) => a - b)
    .map(([, tc]) => tc)
    .filter((tc) => tc.name.trim().length > 0);

  return {
    ok: true,
    text: fullText,
    toolCalls,
    streamed: true,
  };
}

function parseOpenAiJsonBody(rawText: string): ProviderTurnResult {
  let json: {
    choices?: Array<{
      message?: {
        content?: unknown;
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: string };
        }>;
      };
    }>;
  };
  try {
    json = JSON.parse(rawText) as typeof json;
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'INVALID_AI_RESPONSE',
      error: 'External AI provider response was not valid JSON.',
    };
  }
  const msg = json.choices?.[0]?.message;
  let text = '';
  if (typeof msg?.content === 'string') {
    text = msg.content;
  } else if (Array.isArray(msg?.content)) {
    text = (msg.content as Array<{ type?: string; text?: string }>)
      .filter((p) => p && typeof p.text === 'string')
      .map((p) => p.text as string)
      .join('\n');
  }
  const toolCalls: InternalToolCall[] = Array.isArray(msg?.tool_calls)
    ? msg.tool_calls
        .filter((tc) => typeof tc?.function?.name === 'string' && tc.function.name.trim())
        .map((tc, idx) => ({
          id: typeof tc.id === 'string' && tc.id.trim() ? tc.id.trim() : `call_${idx + 1}`,
          name: tc.function!.name!.trim(),
          argumentsRaw:
            typeof tc.function?.arguments === 'string'
              ? tc.function.arguments
              : JSON.stringify(tc.function?.arguments ?? {}),
        }))
    : [];

  return {
    ok: true,
    text,
    toolCalls,
    streamed: false,
  };
}

function parseAnthropicJsonBody(rawText: string): ProviderTurnResult {
  let json: {
    content?: Array<{
      type?: string;
      text?: string;
      id?: string;
      name?: string;
      input?: unknown;
    }>;
  };
  try {
    json = JSON.parse(rawText) as typeof json;
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'INVALID_AI_RESPONSE',
      error: 'External AI provider response was not valid JSON.',
    };
  }
  const blocks = Array.isArray(json.content) ? json.content : [];
  const text = blocks
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text as string)
    .join('\n');
  const toolCalls: InternalToolCall[] = blocks
    .filter((b) => b.type === 'tool_use' && typeof b.name === 'string' && b.name.trim())
    .map((b, idx) => ({
      id: typeof b.id === 'string' && b.id.trim() ? b.id.trim() : `toolu_${idx + 1}`,
      name: b.name!.trim(),
      argumentsRaw: JSON.stringify(b.input ?? {}),
      parsedArgs:
        b.input && typeof b.input === 'object' && !Array.isArray(b.input)
          ? (b.input as Record<string, unknown>)
          : {},
    }));
  return {
    ok: true,
    text,
    toolCalls,
    streamed: false,
  };
}

function emitTextInChunks(text: string, onEvent?: (ev: CopilotStreamEvent) => void): void {
  if (!onEvent || !text) return;
  const chunkSize = 48;
  for (let i = 0; i < text.length; i += chunkSize) {
    onEvent({ type: 'delta', text: text.slice(i, i + chunkSize) });
  }
}

function combineAbortSignals(
  externalSignal: AbortSignal | undefined,
  timeoutMs: number
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

/**
 * Executes a multi-turn conversational Claude Energy Copilot request against the
 * configured FreeModel / external provider using the EXACT configured `AI_MODEL_ID`
 * (no silent model substitution).
 *
 * Strategy:
 * 1. Attempt native tool calling (`tools` + `tool_choice: 'auto'`).
 * 2. If the upstream gateway rejects native tools with HTTP 400/422/501, retry the
 *    EXACT same model with a strictly validated JSON structured tool-request protocol.
 * 3. Enforce bounded iterations (`MAX_COPILOT_TOOL_ITERATIONS = 4`) and total tool calls
 *    (`MAX_COPILOT_TOTAL_TOOL_CALLS = 12`).
 * 4. Stream final tokens over SSE where supported, falling back safely to chunked emission.
 */
export async function runCopilotChat(
  params: RunCopilotChatParams
): Promise<{ status: number; body: CopilotChatApiResponse }> {
  const { config, language, messages, workspaceContext, wantStream, signal, onEvent } = params;
  const fetchFn = params.fetchImpl ?? fetch;

  if (
    !config.configured ||
    !config.providerType ||
    !config.endpoint ||
    !config.modelId ||
    !config.apiKey
  ) {
    return {
      status: 503,
      body: {
        ok: false,
        code: 'AI_NOT_CONFIGURED',
        error:
          'Energy Copilot is not configured on this server yet. All deterministic WattWise calculators, charts, anomaly checks, and recommendations remain fully available.',
      },
    };
  }

  const resolvedEndpoint =
    config.providerType === 'openai_compatible'
      ? normalizeOpenAiCompletionsEndpoint(config.endpoint)
      : config.endpoint;

  if (!isSafeAiEndpointUrl(resolvedEndpoint, config.allowedHosts)) {
    return {
      status: 503,
      body: {
        ok: false,
        code: 'AI_NOT_CONFIGURED',
        error: 'Configured AI provider endpoint did not pass security validation.',
      },
    };
  }

  if (!params.fetchImpl || params.dnsLookupImpl) {
    const targetHostname = new URL(resolvedEndpoint).hostname;
    const isPublic = await verifyResolvedHostIsPublic(targetHostname, params.dnsLookupImpl);
    if (!isPublic) {
      return {
        status: 503,
        body: { ok: false, code: 'AI_NOT_CONFIGURED', error: 'Configured AI provider host did not resolve to an approved public address.' },
      };
    }
  }

  const maxTokens = Math.min(4_000, config.maxTokens);
  const toolTraces: CopilotToolTrace[] = [];
  const toolOutputs: Array<Record<string, unknown>> = [];
  const charts: CopilotChartSpec[] = [];
  const proposals: CopilotProposal[] = [];
  let totalToolCalls = 0;
  let totalIterations = 0;
  let upstreamCalls = 0;
  const deadline = Date.now() + 40_000;
  let usedStream = false;

  const callOpenAiTurn = async (opts: {
    chatMessages: Array<Record<string, unknown>>;
    includeTools: boolean;
    stream: boolean;
    jsonObjectMode?: boolean;
    forwardDeltas?: boolean;
  }): Promise<ProviderTurnResult> => {
    const bodyPayload: Record<string, unknown> = {
      model: config.modelId,
      temperature: 0.2,
      max_tokens: maxTokens,
      messages: opts.chatMessages,
    };
    if (opts.includeTools) {
      bodyPayload.tools = buildOpenAiToolsPayload();
      bodyPayload.tool_choice = 'auto';
    }
    if (opts.stream) {
      bodyPayload.stream = true;
    }
    if (opts.jsonObjectMode) {
      bodyPayload.response_format = { type: 'json_object' };
    }

    if (++upstreamCalls > 8 || Date.now() >= deadline) return { ok: false, status: 504, code: 'PROVIDER_TIMEOUT', error: 'Copilot request budget exceeded. Please try a smaller question.' };
    const { signal: reqSignal, cleanup, didTimeout } = combineAbortSignals(
      signal,
      Math.min(config.timeoutMs, Math.max(1, deadline - Date.now()))
    );
    try {
      const response = await fetchFn(resolvedEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: opts.stream ? 'text/event-stream, application/json' : 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(bodyPayload),
        redirect: 'manual',
        signal: reqSignal,
      });

      if (!response.ok) {
        const preview = await readBoundedText(response, 8_192);
        return mapHttpError(response.status, preview.ok ? preview.text : '');
      }

      const contentType = (response.headers?.get?.('content-type') ?? '').toLowerCase();
      if (opts.stream && contentType.includes('text/event-stream')) {
        return await consumeOpenAiSse(
          response,
          opts.forwardDeltas ? (text) => onEvent?.({ type: 'delta', text }) : undefined
        );
      }

      const bounded = await readBoundedText(response);
      if (!bounded.ok) {
        return {
          ok: false,
          status: 502,
          code: 'INVALID_AI_RESPONSE',
          error: 'External AI provider response exceeded the maximum allowed size.',
        };
      }
      return parseOpenAiJsonBody(bounded.text);
    } catch (err) {
      if (signal?.aborted) {
        return {
          ok: false,
          status: 499,
          code: 'ABORTED',
          error: 'Generation stopped.',
        };
      }
      if (didTimeout() || isAbortError(err)) {
        return {
          ok: false,
          status: 504,
          code: 'PROVIDER_TIMEOUT',
          error: `External AI request timed out after ${Math.round(config.timeoutMs / 1000)}s. Deterministic calculations remain available.`,
        };
      }
      return {
        ok: false,
        status: 502,
        code: 'PROVIDER_ERROR',
        error:
          'Unable to reach the external AI provider. Deterministic calculations remain available.',
      };
    } finally {
      cleanup();
    }
  };

  const callAnthropicTurn = async (opts: {
    system: string;
    chatMessages: Array<Record<string, unknown>>;
    includeTools: boolean;
  }): Promise<ProviderTurnResult> => {
    const bodyPayload: Record<string, unknown> = {
      model: config.modelId,
      temperature: 0.2,
      max_tokens: maxTokens,
      system: opts.system,
      messages: opts.chatMessages,
    };
    if (opts.includeTools) {
      bodyPayload.tools = buildAnthropicToolsPayload();
    }

    if (++upstreamCalls > 8 || Date.now() >= deadline) return { ok: false, status: 504, code: 'PROVIDER_TIMEOUT', error: 'Copilot request budget exceeded. Please try a smaller question.' };
    const { signal: reqSignal, cleanup, didTimeout } = combineAbortSignals(
      signal,
      Math.min(config.timeoutMs, Math.max(1, deadline - Date.now()))
    );
    try {
      const response = await fetchFn(resolvedEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': config.apiKey!,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(bodyPayload),
        redirect: 'manual',
        signal: reqSignal,
      });

      if (!response.ok) {
        const preview = await readBoundedText(response, 8_192);
        return mapHttpError(response.status, preview.ok ? preview.text : '');
      }

      const bounded = await readBoundedText(response);
      if (!bounded.ok) {
        return {
          ok: false,
          status: 502,
          code: 'INVALID_AI_RESPONSE',
          error: 'External AI provider response exceeded the maximum allowed size.',
        };
      }
      return parseAnthropicJsonBody(bounded.text);
    } catch (err) {
      if (signal?.aborted) {
        return {
          ok: false,
          status: 499,
          code: 'ABORTED',
          error: 'Generation stopped.',
        };
      }
      if (didTimeout() || isAbortError(err)) {
        return {
          ok: false,
          status: 504,
          code: 'PROVIDER_TIMEOUT',
          error: `External AI request timed out after ${Math.round(config.timeoutMs / 1000)}s. Deterministic calculations remain available.`,
        };
      }
      return {
        ok: false,
        status: 502,
        code: 'PROVIDER_ERROR',
        error:
          'Unable to reach the external AI provider. Deterministic calculations remain available.',
      };
    } finally {
      cleanup();
    }
  };

  const executeAndRecordTool = (call: InternalToolCall) => {
    const safeName = call.name.trim();
    const displayLabel = isValidCopilotToolName(safeName)
      ? COPILOT_TOOL_LABELS[safeName]
      : 'Validating tool request';
    if (isValidCopilotToolName(safeName)) {
      onEvent?.({
        type: 'tool_start',
        callId: call.id,
        name: safeName,
        label: displayLabel,
      });
    }
    const args = call.parsedArgs ?? safeParseJsonObject(call.argumentsRaw);
    const outcome = executeCopilotTool(safeName, args, workspaceContext, call.id);
    toolTraces.push(outcome.trace);
    toolOutputs.push(outcome.output);
    if (outcome.chart && charts.length < 4) {
      charts.push(outcome.chart);
    }
    if (outcome.proposal && proposals.length < 6) {
      proposals.push(outcome.proposal);
      onEvent?.({ type: 'proposal', proposal: outcome.proposal });
    }
    onEvent?.({
      type: 'tool_result',
      trace: outcome.trace,
      chart: outcome.chart,
    });
    return outcome;
  };

  const finalizeSuccess = (
    rawContent: string,
    protocol: CopilotToolProtocol,
    alreadyStreamed: boolean
  ): { status: number; body: CopilotChatApiResponse } => {
    const content = rawContent.trim();
    if (!content) {
      return {
        status: 502,
        body: {
          ok: false,
          code: 'INVALID_AI_RESPONSE',
          error:
            'External AI provider returned an empty response. Deterministic calculations remain available.',
        },
      };
    }

    if (wantStream && !alreadyStreamed) {
      onEvent?.({ type: 'status', phase: 'streaming', detail: 'Writing response…' });
      emitTextInChunks(content, onEvent);
    }

    const warnings = auditCopilotNumericalClaims(content, workspaceContext, toolOutputs);
    const providerMeta: CopilotProviderMeta = {
      providerType: config.providerType!,
      modelId: config.modelId!,
      toolProtocol: protocol,
      iterations: totalIterations,
      toolCallsExecuted: totalToolCalls,
      streamed: usedStream,
      generatedAt: new Date().toISOString(),
    };

    onEvent?.({
      type: 'done',
      content,
      toolTraces,
      charts,
      proposals,
      ungroundedNumberWarnings: warnings,
      providerMeta,
    });

    return {
      status: 200,
      body: {
        ok: true,
        content,
        toolTraces,
        charts,
        proposals,
        ungroundedNumberWarnings: warnings,
        providerMeta,
      },
    };
  };

  // -------------------------------------------------------------------------
  // Structured Tool-Request Fallback Loop (EXACT same modelId, strict Zod!)
  // -------------------------------------------------------------------------
  const runStructuredFallbackLoop = async (): Promise<{
    status: number;
    body: CopilotChatApiResponse;
  }> => {
    onEvent?.({
      type: 'status',
      phase: 'retrying_structured',
      detail: 'Switching to validated structured tool protocol…',
    });

    const systemPrompt = buildCopilotSystemPrompt({
      language,
      ctx: workspaceContext,
      protocol: 'structured_fallback',
    });

    const convHistory: Array<Record<string, unknown>> =
      config.providerType === 'openai_compatible'
        ? [
            { role: 'system', content: systemPrompt },
            ...messages.map((m) => ({ role: m.role, content: m.content })),
          ]
        : messages.map((m) => ({ role: m.role, content: m.content }));

    for (let iter = 0; iter < MAX_COPILOT_TOOL_ITERATIONS; iter += 1) {
      if (signal?.aborted) {
        return { status: 499, body: { ok: false, code: 'ABORTED', error: 'Generation stopped.' } };
      }
      totalIterations += 1;

      const isLastTurn = iter === MAX_COPILOT_TOOL_ITERATIONS - 1;
      const turn =
        config.providerType === 'openai_compatible'
          ? await callOpenAiTurn({
              chatMessages: convHistory,
              includeTools: false,
              stream: false,
            })
          : await callAnthropicTurn({
              system: systemPrompt,
              chatMessages: convHistory,
              includeTools: false,
            });

      if (turn.ok === false) {
        return { status: turn.status, body: { ok: false, code: turn.code, error: turn.error } };
      }

      const jsonText = extractJsonObject(turn.text);
      if (jsonText) {
        let candidate: unknown;
        try {
          candidate = JSON.parse(jsonText);
        } catch {
          candidate = null;
        }
        const validated = candidate ? structuredToolEnvelopeSchema.safeParse(candidate) : null;
        if (validated?.success) {
          if (validated.data.type === 'final_answer') {
            return finalizeSuccess(validated.data.content, 'structured_fallback', false);
          }

          if (!isLastTurn && totalToolCalls < MAX_COPILOT_TOTAL_TOOL_CALLS) {
            onEvent?.({
              type: 'status',
              phase: 'running_tools',
              detail: 'Running WattWise deterministic calculations…',
            });
            const batchResults: Array<{ id: string; name: string; result: Record<string, unknown> }> =
              [];
            for (const reqCall of validated.data.calls) {
              if (totalToolCalls >= MAX_COPILOT_TOTAL_TOOL_CALLS) break;
              totalToolCalls += 1;
              const callId = reqCall.id ?? `sc_${totalToolCalls}`;
              const outcome = executeAndRecordTool({
                id: callId,
                name: reqCall.name,
                argumentsRaw: JSON.stringify(reqCall.arguments ?? {}),
                parsedArgs: reqCall.arguments ?? {},
              });
              batchResults.push({ id: callId, name: reqCall.name, result: outcome.output });
            }

            convHistory.push({ role: 'assistant', content: jsonText });
            convHistory.push({
              role: 'user',
              content:
                iter === MAX_COPILOT_TOOL_ITERATIONS - 2
                  ? `TOOL_RESULTS (read-only authoritative outputs — now reply with {"type":"final_answer","content":"<Markdown>"}):\n${JSON.stringify(batchResults)}`
                  : `TOOL_RESULTS (read-only authoritative outputs):\n${JSON.stringify(batchResults)}`,
            });
            continue;
          }
          break; // Tool-request envelope is not a user-facing answer.
        }
      }

      // If the model replied with plain readable Markdown directly (no JSON envelope), accept safely
      if (turn.text.trim()) {
        return finalizeSuccess(
          turn.text,
          totalToolCalls > 0 ? 'structured_fallback' : 'none',
          false
        );
      }
    }

    // Final safety synthesis without JSON constraint
    totalIterations += 1;
    convHistory.push({
      role: 'user',
      content:
        'Provide your final Markdown answer now using only the authoritative tool results already calculated above.',
    });
    const finalTurn =
      config.providerType === 'openai_compatible'
        ? await callOpenAiTurn({
            chatMessages: convHistory,
            includeTools: false,
            stream: wantStream,
            forwardDeltas: wantStream,
          })
        : await callAnthropicTurn({
            system: systemPrompt,
            chatMessages: convHistory,
            includeTools: false,
          });
    if (finalTurn.ok === false) {
      return {
        status: finalTurn.status,
        body: { ok: false, code: finalTurn.code, error: finalTurn.error },
      };
    }
    if (finalTurn.streamed) usedStream = true;
    const maybeEnvelope = extractJsonObject(finalTurn.text);
    if (maybeEnvelope) {
      try {
        const parsed = structuredToolEnvelopeSchema.safeParse(JSON.parse(maybeEnvelope));
        if (parsed.success && parsed.data.type === 'final_answer') {
          return finalizeSuccess(parsed.data.content, 'structured_fallback', finalTurn.streamed);
        }
      } catch {
        // Use raw text
      }
    }
    return finalizeSuccess(finalTurn.text, 'structured_fallback', finalTurn.streamed);
  };

  // -------------------------------------------------------------------------
  // Primary Path: Native Tool Calling Loop (with SSE streaming on final turns)
  // -------------------------------------------------------------------------
  onEvent?.({ type: 'status', phase: 'thinking', detail: 'Analyzing workspace context…' });

  const nativeSystemPrompt = buildCopilotSystemPrompt({
    language,
    ctx: workspaceContext,
    protocol: 'native',
  });

  if (config.providerType === 'openai_compatible') {
    const oaiMessages: Array<Record<string, unknown>> = [
      { role: 'system', content: nativeSystemPrompt },
      ...messages.map((m) => ({ role: m.role, content: m.content })),
    ];
    let allowStream = wantStream;

    for (let iter = 0; iter < MAX_COPILOT_TOOL_ITERATIONS; iter += 1) {
      if (signal?.aborted) {
        return { status: 499, body: { ok: false, code: 'ABORTED', error: 'Generation stopped.' } };
      }
      totalIterations += 1;

      const shouldStreamThisTurn = allowStream && iter > 0;
      let streamedTextThisTurn = false;

      let turn = await callOpenAiTurn({
        chatMessages: oaiMessages,
        includeTools: true,
        stream: shouldStreamThisTurn,
        forwardDeltas: false,
      });

      if (turn.ok === false && turn.unsupportedStream && shouldStreamThisTurn) {
        allowStream = false;
        turn = await callOpenAiTurn({
          chatMessages: oaiMessages,
          includeTools: true,
          stream: false,
        });
      }

      if (turn.ok === false && turn.unsupportedTools && iter === 0 && totalToolCalls === 0) {
        return await runStructuredFallbackLoop();
      }

      if (turn.ok === false) {
        return { status: turn.status, body: { ok: false, code: turn.code, error: turn.error } };
      }

      if (turn.toolCalls.length === 0) {
        if (turn.streamed) {
          usedStream = true;
          streamedTextThisTurn = false; // Buffer tool-enabled turns until the final answer is identified.
        }
        return finalizeSuccess(
          turn.text,
          totalToolCalls > 0 ? 'native' : 'none',
          streamedTextThisTurn
        );
      }

      // Execute each validated read-only deterministic tool call
      onEvent?.({
        type: 'status',
        phase: 'running_tools',
        detail: `Running ${turn.toolCalls.length} deterministic calculation${turn.toolCalls.length === 1 ? '' : 's'}…`,
      });

      const executableCalls = turn.toolCalls.slice(
        0,
        Math.max(0, MAX_COPILOT_TOTAL_TOOL_CALLS - totalToolCalls)
      );
      if (executableCalls.length === 0) break;

      oaiMessages.push({
        role: 'assistant',
        content: turn.text || null,
        tool_calls: executableCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: tc.argumentsRaw || '{}',
          },
        })),
      });

      for (const tc of executableCalls) {
        totalToolCalls += 1;
        const outcome = executeAndRecordTool(tc);
        oaiMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(outcome.output),
        });
      }
    }

    // Reached iteration or tool cap: synthesize final answer with real SSE streaming and no more tools
    onEvent?.({ type: 'status', phase: 'streaming', detail: 'Summarizing verified results…' });
    totalIterations += 1;
    let finalTurn = await callOpenAiTurn({
      chatMessages: oaiMessages,
      includeTools: false,
      stream: allowStream,
      forwardDeltas: allowStream,
    });
    if (finalTurn.ok === false && finalTurn.unsupportedStream && allowStream) {
      finalTurn = await callOpenAiTurn({
        chatMessages: oaiMessages,
        includeTools: false,
        stream: false,
      });
    }
    if (finalTurn.ok === false) {
      return {
        status: finalTurn.status,
        body: { ok: false, code: finalTurn.code, error: finalTurn.error },
      };
    }
    if (finalTurn.streamed) usedStream = true;
    return finalizeSuccess(
      finalTurn.text,
      totalToolCalls > 0 ? 'native' : 'none',
      finalTurn.streamed
    );
  }

  // Anthropic-compatible Messages API native tool loop
  const antMessages: Array<Record<string, unknown>> = messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));

  for (let iter = 0; iter < MAX_COPILOT_TOOL_ITERATIONS; iter += 1) {
    if (signal?.aborted) {
      return { status: 499, body: { ok: false, code: 'ABORTED', error: 'Generation stopped.' } };
    }
    totalIterations += 1;

    const turn = await callAnthropicTurn({
      system: nativeSystemPrompt,
      chatMessages: antMessages,
      includeTools: true,
    });

    if (turn.ok === false && turn.unsupportedTools && iter === 0 && totalToolCalls === 0) {
      return await runStructuredFallbackLoop();
    }

    if (turn.ok === false) {
      return { status: turn.status, body: { ok: false, code: turn.code, error: turn.error } };
    }

    if (turn.toolCalls.length === 0) {
      return finalizeSuccess(turn.text, totalToolCalls > 0 ? 'native' : 'none', false);
    }

    onEvent?.({
      type: 'status',
      phase: 'running_tools',
      detail: `Running ${turn.toolCalls.length} deterministic calculation${turn.toolCalls.length === 1 ? '' : 's'}…`,
    });

    const executableCalls = turn.toolCalls.slice(
      0,
      Math.max(0, MAX_COPILOT_TOTAL_TOOL_CALLS - totalToolCalls)
    );
    if (executableCalls.length === 0) break;

    const assistantBlocks: Array<Record<string, unknown>> = [];
    if (turn.text.trim()) {
      assistantBlocks.push({ type: 'text', text: turn.text });
    }
    for (const tc of executableCalls) {
      assistantBlocks.push({
        type: 'tool_use',
        id: tc.id,
        name: tc.name,
        input: tc.parsedArgs ?? safeParseJsonObject(tc.argumentsRaw),
      });
    }
    antMessages.push({ role: 'assistant', content: assistantBlocks });

    const toolResultBlocks: Array<Record<string, unknown>> = [];
    for (const tc of executableCalls) {
      totalToolCalls += 1;
      const outcome = executeAndRecordTool(tc);
      toolResultBlocks.push({
        type: 'tool_result',
        tool_use_id: tc.id,
        content: JSON.stringify(outcome.output),
        ...(outcome.ok ? {} : { is_error: true }),
      });
    }
    antMessages.push({ role: 'user', content: toolResultBlocks });
  }

  onEvent?.({ type: 'status', phase: 'streaming', detail: 'Summarizing verified results…' });
  totalIterations += 1;
  const finalAnt = await callAnthropicTurn({
    system: nativeSystemPrompt,
    chatMessages: antMessages,
    includeTools: false,
  });
  if (finalAnt.ok === false) {
    return {
      status: finalAnt.status,
      body: { ok: false, code: finalAnt.code, error: finalAnt.error },
    };
  }
  return finalizeSuccess(finalAnt.text, totalToolCalls > 0 ? 'native' : 'none', false);
}
