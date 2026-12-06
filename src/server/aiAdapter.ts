import { lookup as dnsLookup } from 'node:dns/promises';
import {
  aiStructuredResponseSchema,
  auditAiNumericalClaims,
  buildAiPromptMessages,
  type NonIdentifyingAiPayload,
} from '../engine/aiValidation.js';
import type {
  AiAnalyzeApiResponse,
  AiConceptId,
  AiStatusResponse,
  AiTaskType,
  AppLanguage,
} from '../types/energy.js';
import {
  createSlidingWindowRateLimiter,
  type RateLimitResult,
} from './rateLimit.js';

export { createSlidingWindowRateLimiter, type RateLimitResult };

export type AiProviderType = 'openai_compatible' | 'anthropic_compatible';

export interface AiServerConfig {
  configured: boolean;
  providerType: AiProviderType | null;
  endpoint: string | null;
  modelId: string | null;
  apiKey: string | null;
  allowedHosts?: string[];
  timeoutMs: number;
  maxRequestsPerMinute: number;
  maxTokens: number;
  configError?: string;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RPM = 10;
const DEFAULT_MAX_TOKENS = 900;
const MAX_UPSTREAM_RESPONSE_BYTES = 262_144; // 256 KB safety cap

export type DnsLookupFn = (
  hostname: string
) => Promise<Array<{ address: string; family?: number }>>;

/**
 * Parses comma-separated administrator-approved hostnames (e.g. "api.openai.com,*.openai.azure.com").
 */
export function parseAllowedHosts(raw: string | undefined): string[] {
  if (!raw || typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0 && !entry.includes('/') && !entry.includes(' '));
}

/**
 * Checks whether a hostname matches at least one exact or leading-wildcard (*.domain) entry.
 */
export function isHostInAllowlist(hostname: string, allowedHosts: string[]): boolean {
  if (allowedHosts.length === 0) return true;
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return allowedHosts.some((pattern) => {
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(1); // ".example.com"
      return host.endsWith(suffix) && host.length > suffix.length;
    }
    return host === pattern;
  });
}

/**
 * Returns true strictly for globally routable public IPv4 / IPv6 addresses.
 * Rejects loopback, RFC1918 private, CGNAT, link-local / cloud metadata, ULA,
 * multicast, documentation, benchmarking, and IPv4-mapped private IPv6 addresses.
 */
export function isPublicIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return false;

  // IPv6 check
  if (ip.includes(':')) {
    // Strip zone index if present (e.g. fe80::1%eth0)
    const noZone = ip.split('%')[0];
    if (noZone.startsWith('::ffff:')) {
      const mapped = noZone.slice(7);
      if (mapped.includes('.')) {
        return isPublicIpAddress(mapped);
      }
      return false;
    }
    if (
      noZone === '::' ||
      noZone === '::1' ||
      noZone === '0:0:0:0:0:0:0:0' ||
      noZone === '0:0:0:0:0:0:0:1' ||
      noZone.startsWith('fc') ||
      noZone.startsWith('fd') ||
      noZone.startsWith('fe8') ||
      noZone.startsWith('fe9') ||
      noZone.startsWith('fea') ||
      noZone.startsWith('feb') ||
      noZone.startsWith('ff') ||
      noZone.startsWith('2001:db8:') ||
      noZone.startsWith('100::')
    ) {
      return false;
    }
    return true;
  }

  // IPv4 check
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!ipv4Match) return false;
  const [a, b, c, d] = ipv4Match.slice(1).map(Number);
  if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false;

  if (a === 0 || a === 10 || a === 127) return false; // Unspecified, RFC1918, loopback
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT (RFC6598)
  if (a === 169 && b === 254) return false; // Link-local & AWS/GCP/Azure metadata
  if (a === 172 && b >= 16 && b <= 31) return false; // RFC1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF / TEST-NET-1
  if (a === 192 && b === 168) return false; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return false; // Benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a >= 224) return false; // Multicast & reserved

  return true;
}

/**
 * Validates that an outbound external AI endpoint uses HTTPS on standard port 443,
 * contains no embedded credentials, does not target loopback / private / link-local /
 * metadata hosts or IPs, and matches AI_ALLOWED_HOSTS when configured by the admin.
 */
export function isSafeAiEndpointUrl(rawUrl: string, allowedHosts: string[] = []): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port !== '' && parsed.port !== '443') return false;

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;

  // Reject localhost / .local / .internal / metadata hostnames
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host === 'instance-data'
  ) {
    return false;
  }

  // Reject private IPv6 / IPv4 literals
  if (host.includes(':') || /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(host)) {
    if (!isPublicIpAddress(host)) return false;
  } else if (!host.includes('.')) {
    return false;
  }

  // Enforce optional administrator-approved host allowlist
  if (allowedHosts.length > 0 && !isHostInAllowlist(host, allowedHosts)) {
    return false;
  }

  return true;
}

/**
 * Normalizes an OpenAI-compatible completions URL so `/chat/completions` is never
 * appended twice when an administrator configures the full endpoint (for example,
 * `https://freemodel.in/v1/chat/completions`), while also accepting a base `.../v1` URL.
 */
export function normalizeOpenAiCompletionsEndpoint(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(normalizedPath)) {
    parsed.pathname = normalizedPath;
    return parsed.toString();
  }
  if (/\/v\d+(?:alpha|beta)?$/i.test(normalizedPath)) {
    parsed.pathname = `${normalizedPath}/chat/completions`;
    return parsed.toString();
  }
  return parsed.toString();
}

/**
 * Derives the companion OpenAI-compatible `/models` inspection endpoint from a
 * configured completions URL (e.g. `https://freemodel.in/v1/chat/completions` ->
 * `https://freemodel.in/v1/models`).
 */
export function resolveOpenAiModelsEndpoint(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    if (/\/chat\/completions$/i.test(cleanPath)) {
      parsed.pathname = cleanPath.replace(/\/chat\/completions$/i, '/models');
      return parsed.toString();
    }
    if (/\/models$/i.test(cleanPath)) {
      parsed.pathname = cleanPath;
      return parsed.toString();
    }
    if (/\/v\d+(?:alpha|beta)?$/i.test(cleanPath)) {
      parsed.pathname = `${cleanPath}/models`;
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export interface ModelVerificationResult {
  ok: boolean;
  configuredModelId: string | null;
  exactMatchFound: boolean;
  modelsEndpoint: string | null;
  httpStatus?: number;
  availableModelsCount?: number;
  error?: string;
}

/**
 * Verifies against an OpenAI-compatible `/models` endpoint that the exact configured
 * `AI_MODEL_ID` (e.g. `claude-haiku-5.5`) is exposed by the upstream provider.
 * Strictly forbids automatic substitution with any other model identifier.
 */
export async function verifyConfiguredAiModel(
  config: AiServerConfig,
  fetchImpl?: typeof fetch,
  dnsLookupImpl?: DnsLookupFn
): Promise<ModelVerificationResult> {
  if (!config.configured || !config.endpoint || !config.modelId || !config.apiKey) {
    return {
      ok: false,
      configuredModelId: config.modelId,
      exactMatchFound: false,
      modelsEndpoint: null,
      error: 'AI provider is not fully configured.',
    };
  }
  if (config.providerType !== 'openai_compatible') {
    return {
      ok: false,
      configuredModelId: config.modelId,
      exactMatchFound: false,
      modelsEndpoint: null,
      error: 'Model list verification is supported for openai_compatible providers.',
    };
  }

  const modelsUrl = resolveOpenAiModelsEndpoint(config.endpoint);
  if (!modelsUrl || !isSafeAiEndpointUrl(modelsUrl, config.allowedHosts)) {
    return {
      ok: false,
      configuredModelId: config.modelId,
      exactMatchFound: false,
      modelsEndpoint: modelsUrl,
      error: 'Derived models endpoint did not pass security validation.',
    };
  }

  if (!fetchImpl || dnsLookupImpl) {
    const targetHostname = new URL(modelsUrl).hostname;
    const isPublic = await verifyResolvedHostIsPublic(targetHostname, dnsLookupImpl);
    if (!isPublic) {
      return {
        ok: false,
        configuredModelId: config.modelId,
        exactMatchFound: false,
        modelsEndpoint: modelsUrl,
        error: 'Configured AI provider host did not resolve to an approved public address.',
      };
    }
  }

  const fetchFn = fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(config.timeoutMs, 15_000));
  try {
    const res = await fetchFn(modelsUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      redirect: 'manual',
      signal: controller.signal,
    });

    if (res.status >= 300 && res.status < 400) {
      return {
        ok: false,
        configuredModelId: config.modelId,
        exactMatchFound: false,
        modelsEndpoint: modelsUrl,
        httpStatus: res.status,
        error: 'Upstream models endpoint returned a redirect, which is blocked.',
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        configuredModelId: config.modelId,
        exactMatchFound: false,
        modelsEndpoint: modelsUrl,
        httpStatus: res.status,
        error: `Upstream models endpoint returned HTTP ${res.status}.`,
      };
    }

    const bounded = await readBoundedResponseText(res, MAX_UPSTREAM_RESPONSE_BYTES);
    if (!bounded.ok) {
      return {
        ok: false,
        configuredModelId: config.modelId,
        exactMatchFound: false,
        modelsEndpoint: modelsUrl,
        httpStatus: res.status,
        error: 'Upstream models response exceeded the maximum allowed size.',
      };
    }

    const parsed = JSON.parse(bounded.text) as {
      data?: Array<{ id?: unknown }>;
    };
    const ids = Array.isArray(parsed.data)
      ? parsed.data
          .map((item) => (typeof item?.id === 'string' ? item.id.trim() : ''))
          .filter(Boolean)
      : [];
    const exactMatchFound = ids.includes(config.modelId);

    return {
      ok: exactMatchFound,
      configuredModelId: config.modelId,
      exactMatchFound,
      modelsEndpoint: modelsUrl,
      httpStatus: res.status,
      availableModelsCount: ids.length,
      error: exactMatchFound
        ? undefined
        : `Exact model "${config.modelId}" was not found in provider model list. Automatic model substitution is disabled.`,
    };
  } catch {
    return {
      ok: false,
      configuredModelId: config.modelId,
      exactMatchFound: false,
      modelsEndpoint: modelsUrl,
      error: 'Could not reach the upstream models endpoint.',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Defense-in-depth DNS resolution check ensuring every resolved A/AAAA address
 * for the AI endpoint hostname is globally routable (prevents private DNS aliasing).
 */
export async function verifyResolvedHostIsPublic(
  hostname: string,
  lookupImpl?: DnsLookupFn
): Promise<boolean> {
  const cleanHost = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!cleanHost) return false;

  // Literal IPs already checked directly
  if (cleanHost.includes(':') || /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(cleanHost)) {
    return isPublicIpAddress(cleanHost);
  }

  try {
    const resolver: DnsLookupFn =
      lookupImpl ?? ((h) => dnsLookup(h, { all: true, verbatim: true }));
    const records = await resolver(cleanHost);
    if (!Array.isArray(records) || records.length === 0) return false;
    return records.every((rec) => isPublicIpAddress(rec.address));
  } catch {
    return false;
  }
}

function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (!raw || raw.trim() === '') return fallback;
  const n = Number(raw.trim());
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function readAiServerConfig(
  env: Record<string, string | undefined> = process.env
): AiServerConfig {
  const rawType = (env.AI_PROVIDER_TYPE ?? '').trim().toLowerCase();
  const endpoint = (env.AI_PROVIDER_ENDPOINT ?? '').trim();
  const modelId = (env.AI_MODEL_ID ?? '').trim();
  const apiKey = (env.AI_API_KEY ?? '').trim();
  const allowedHosts = parseAllowedHosts(env.AI_ALLOWED_HOSTS);
  const timeoutMs = parsePositiveInt(env.AI_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 2_000, 60_000);
  const maxRequestsPerMinute = parsePositiveInt(
    env.AI_MAX_REQUESTS_PER_MINUTE,
    DEFAULT_MAX_RPM,
    1,
    120
  );
  const maxTokens = parsePositiveInt(env.AI_MAX_TOKENS, DEFAULT_MAX_TOKENS, 150, 4_000);

  if (!rawType && !endpoint && !modelId && !apiKey) {
    return {
      configured: false,
      providerType: null,
      endpoint: null,
      modelId: null,
      apiKey: null,
      allowedHosts,
      timeoutMs,
      maxRequestsPerMinute,
      maxTokens,
    };
  }

  if (rawType !== 'openai_compatible' && rawType !== 'anthropic_compatible') {
    return {
      configured: false,
      providerType: null,
      endpoint: null,
      modelId: modelId || null,
      apiKey: null,
      allowedHosts,
      timeoutMs,
      maxRequestsPerMinute,
      maxTokens,
      configError: 'AI_PROVIDER_TYPE must be "openai_compatible" or "anthropic_compatible".',
    };
  }

  if (!endpoint || !isSafeAiEndpointUrl(endpoint, allowedHosts)) {
    return {
      configured: false,
      providerType: rawType,
      endpoint: null,
      modelId: modelId || null,
      apiKey: null,
      allowedHosts,
      timeoutMs,
      maxRequestsPerMinute,
      maxTokens,
      configError:
        allowedHosts.length > 0
          ? 'AI_PROVIDER_ENDPOINT must be a public https:// URL matching AI_ALLOWED_HOSTS.'
          : 'AI_PROVIDER_ENDPOINT must be a public https:// URL on port 443.',
    };
  }

  if (!modelId || !apiKey) {
    return {
      configured: false,
      providerType: rawType,
      endpoint,
      modelId: modelId || null,
      apiKey: null,
      allowedHosts,
      timeoutMs,
      maxRequestsPerMinute,
      maxTokens,
      configError: 'AI_MODEL_ID and AI_API_KEY are both required.',
    };
  }

  return {
    configured: true,
    providerType: rawType,
    endpoint,
    modelId,
    apiKey,
    allowedHosts,
    timeoutMs,
    maxRequestsPerMinute,
    maxTokens,
  };
}

export function getPublicAiStatus(
  config: AiServerConfig,
  rateLimitBackend?: 'distributed' | 'instance_memory'
): AiStatusResponse {
  const base: AiStatusResponse = {
    configured: config.configured,
    providerType: config.configured ? config.providerType : null,
    modelConfigured: Boolean(config.configured && config.modelId),
    maxRequestsPerMinute: config.maxRequestsPerMinute,
  };
  if (config.allowedHosts && config.allowedHosts.length > 0) {
    base.allowlistEnforced = true;
  }
  if (rateLimitBackend) {
    base.rateLimitBackend = rateLimitBackend;
  }
  return base;
}

function extractJsonObjectText(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }
  return candidate;
}

async function readBoundedResponseText(
  response: Response,
  maxBytes = MAX_UPSTREAM_RESPONSE_BYTES
): Promise<{ ok: true; text: string } | { ok: false }> {
  const contentLengthHeader = response.headers?.get?.('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false };
    }
  }

  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      return { ok: false };
    }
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

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(combined) };
}

export async function runProviderAiAnalysis(params: {
  config: AiServerConfig;
  task: AiTaskType;
  language: AppLanguage;
  conceptId?: AiConceptId;
  payload: NonIdentifyingAiPayload;
  fetchImpl?: typeof fetch;
  dnsLookupImpl?: DnsLookupFn;
}): Promise<{ status: number; body: AiAnalyzeApiResponse }> {
  const { config, task, language, conceptId, payload } = params;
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
          'Optional external AI assistance is not configured on this server. Deterministic recommendations remain fully available.',
      },
    };
  }

  const resolvedEndpoint =
    config.providerType === 'openai_compatible'
      ? normalizeOpenAiCompletionsEndpoint(config.endpoint)
      : config.endpoint;

  // Re-validate normalized endpoint immediately prior to outbound call (including admin allowlist)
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

  // Defense-in-depth DNS resolution check on real outbound calls (or when dnsLookupImpl is injected)
  if (!params.fetchImpl || params.dnsLookupImpl) {
    const targetHostname = new URL(resolvedEndpoint).hostname;
    const isPublic = await verifyResolvedHostIsPublic(targetHostname, params.dnsLookupImpl);
    if (!isPublic) {
      return {
        status: 503,
        body: {
          ok: false,
          code: 'AI_NOT_CONFIGURED',
          error: 'Configured AI provider host did not resolve to an approved public address.',
        },
      };
    }
  }

  const { system, user } = buildAiPromptMessages(task, language, payload, conceptId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);

  try {
    const buildRequestInit = (includeResponseFormat: boolean): RequestInit => {
      if (config.providerType === 'openai_compatible') {
        const bodyPayload: Record<string, unknown> = {
          model: config.modelId,
          temperature: 0.2,
          max_tokens: config.maxTokens,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        };
        if (includeResponseFormat) {
          bodyPayload.response_format = { type: 'json_object' };
        }
        return {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.apiKey}`,
          },
          body: JSON.stringify(bodyPayload),
          redirect: 'manual',
          signal: controller.signal,
        };
      }

      return {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': config.apiKey!,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: config.modelId,
          temperature: 0.2,
          max_tokens: config.maxTokens,
          system,
          messages: [{ role: 'user', content: user }],
        }),
        redirect: 'manual',
        signal: controller.signal,
      };
    };

    // Never follow HTTP redirects automatically (prevents redirect to private/metadata targets)
    let response = await fetchFn(resolvedEndpoint, buildRequestInit(true));

    // Some OpenAI-compatible gateways wrapping Claude models reject `response_format: { type: "json_object" }`.
    // Retry once without `response_format` using the EXACT same configured modelId (never substitute models).
    if (
      config.providerType === 'openai_compatible' &&
      (response.status === 400 || response.status === 422)
    ) {
      const errPreview = await readBoundedResponseText(response, 8_192);
      if (
        errPreview.ok &&
        /response_format|json_object/i.test(errPreview.text)
      ) {
        response = await fetchFn(resolvedEndpoint, buildRequestInit(false));
      } else {
        return {
          status: 502,
          body: {
            ok: false,
            code: 'PROVIDER_ERROR',
            error: `External AI provider returned HTTP ${response.status}. Deterministic recommendations remain available.`,
          },
        };
      }
    }

    if (response.status >= 300 && response.status < 400) {
      return {
        status: 502,
        body: {
          ok: false,
          code: 'PROVIDER_ERROR',
          error:
            'External AI provider returned a redirect, which is blocked for security. Deterministic recommendations remain available.',
        },
      };
    }

    if (!response.ok) {
      const errorMessage =
        response.status === 401 || response.status === 403
          ? `External AI provider rejected credentials (HTTP ${response.status}). Deterministic recommendations remain available.`
          : response.status === 402 || response.status === 429
            ? `External AI provider quota or rate limit was reached (HTTP ${response.status}). Please try again later — deterministic recommendations remain available.`
            : response.status === 404
              ? 'Configured AI model or endpoint was not found on the provider (HTTP 404). Automatic model substitution is disabled; deterministic recommendations remain available.'
              : `External AI provider returned HTTP ${response.status}. Deterministic recommendations remain available.`;
      return {
        status: 502,
        body: {
          ok: false,
          code: 'PROVIDER_ERROR',
          error: errorMessage,
        },
      };
    }

    const bounded = await readBoundedResponseText(response, MAX_UPSTREAM_RESPONSE_BYTES);
    if (!bounded.ok) {
      return {
        status: 502,
        body: {
          ok: false,
          code: 'INVALID_AI_RESPONSE',
          error:
            'External AI provider response exceeded the maximum allowed size. Deterministic recommendations remain available.',
        },
      };
    }

    let json: Record<string, unknown>;
    try {
      json = JSON.parse(bounded.text) as Record<string, unknown>;
    } catch {
      return {
        status: 502,
        body: {
          ok: false,
          code: 'INVALID_AI_RESPONSE',
          error: 'External AI provider response was not valid JSON.',
        },
      };
    }

    let rawContent = '';

    if (config.providerType === 'openai_compatible') {
      const choices = Array.isArray(json.choices) ? json.choices : [];
      const first = choices[0] as { message?: { content?: unknown } } | undefined;
      if (typeof first?.message?.content === 'string') {
        rawContent = first.message.content;
      }
    } else {
      const contentBlocks = Array.isArray(json.content) ? json.content : [];
      rawContent = contentBlocks
        .filter((b): b is { type?: string; text?: string } => Boolean(b && typeof b === 'object'))
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text as string)
        .join('\n');
    }

    if (!rawContent.trim()) {
      return {
        status: 502,
        body: {
          ok: false,
          code: 'INVALID_AI_RESPONSE',
          error:
            'External AI provider returned an empty response. Deterministic recommendations remain available.',
        },
      };
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(extractJsonObjectText(rawContent));
    } catch {
      return {
        status: 502,
        body: {
          ok: false,
          code: 'INVALID_AI_RESPONSE',
          error: 'External AI provider response was not valid structured JSON.',
        },
      };
    }

    const validated = aiStructuredResponseSchema.safeParse(parsedJson);
    if (!validated.success) {
      return {
        status: 502,
        body: {
          ok: false,
          code: 'INVALID_AI_RESPONSE',
          error: 'External AI provider response did not match the required structured schema.',
        },
      };
    }

    // Filter out any recommendation keys hallucinated outside the deterministic input list
    const allowedKeys = new Set(payload.deterministicRecommendations.map((r) => r.key));
    const sanitizedData = {
      ...validated.data,
      prioritizedRecommendationKeys: validated.data.prioritizedRecommendationKeys.filter((item) =>
        allowedKeys.has(item.key)
      ),
      conservationPlanSteps: validated.data.conservationPlanSteps.map((step) => ({
        ...step,
        linkedRecommendationKey:
          step.linkedRecommendationKey && allowedKeys.has(step.linkedRecommendationKey)
            ? step.linkedRecommendationKey
            : null,
      })),
    };

    const ungroundedNumberWarnings = auditAiNumericalClaims(sanitizedData, payload);

    return {
      status: 200,
      body: {
        ok: true,
        data: sanitizedData,
        ungroundedNumberWarnings,
        providerMeta: {
          providerType: config.providerType,
          modelId: config.modelId,
          generatedAt: new Date().toISOString(),
        },
      },
    };
  } catch (err) {
    const isAbort =
      (err instanceof Error && err.name === 'AbortError') ||
      (typeof err === 'object' &&
        err !== null &&
        'name' in err &&
        (err as { name: string }).name === 'AbortError');
    if (isAbort) {
      return {
        status: 504,
        body: {
          ok: false,
          code: 'PROVIDER_TIMEOUT',
          error: `External AI request timed out after ${Math.round(config.timeoutMs / 1000)}s. Deterministic recommendations remain available.`,
        },
      };
    }
    return {
      status: 502,
      body: {
        ok: false,
        code: 'PROVIDER_ERROR',
        error:
          'Unable to reach the external AI provider. Deterministic recommendations remain available.',
      },
    };
  } finally {
    clearTimeout(timer);
  }
}
