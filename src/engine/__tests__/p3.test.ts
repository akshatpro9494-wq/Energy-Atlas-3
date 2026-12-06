import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { createInitialDemoBundle } from '../../data/demo';
import { TRANSLATIONS } from '../../i18n/translations';
import {
  getPublicAiStatus,
  isHostInAllowlist,
  isPublicIpAddress,
  isSafeAiEndpointUrl,
  parseAllowedHosts,
  readAiServerConfig,
  runProviderAiAnalysis,
  verifyResolvedHostIsPublic,
  type AiServerConfig,
} from '../../server/aiAdapter';
import { createApiApp, resolveFirebasePublicConfig } from '../../server/app';
import { createServerRateLimiter } from '../../server/rateLimit';
import {
  runVerifiedWorkspaceCleanup,
  WORKSPACE_SUBCOLLECTIONS,
  WorkspaceDeletionIncompleteError,
  type WorkspaceDeletionAdapter,
  type WorkspaceSubcollection,
} from '../../services/workspaceDeletion';
import { buildNonIdentifyingAiPayload } from '../aiValidation';
import { evaluateRecordAnomaly } from '../anomaly';
import { evaluateAllGoals } from '../goals';
import { detectDatasetOverlaps } from '../normalization';
import { generateDeterministicRecommendations } from '../recommendations';
import {
  buildWorkspaceExportJson,
  buildWorkspaceReport,
  exportReportSummaryToCsv,
} from '../reports';

function makeSampleAiPayload() {
  const bundle = createInitialDemoBundle('school');
  const anoms = bundle.records.map((r) => evaluateRecordAnomaly(r, bundle.records));
  const recs = generateDeterministicRecommendations(
    bundle,
    anoms,
    detectDatasetOverlaps(bundle.records)
  );
  const goals = evaluateAllGoals(bundle.goals, bundle.records, bundle.tariff, bundle.scenarios);
  return buildNonIdentifyingAiPayload(bundle, anoms, recs, goals);
}

async function withTestServer(
  app: ReturnType<typeof createApiApp>,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Failed to bind ephemeral port.');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

// ---------------------------------------------------------------------------
// 1. Official WattWise Branding & Export Metadata
// ---------------------------------------------------------------------------
describe('WattWise v1.0 branding invariants', () => {
  it('uses exact "WattWise" wordmark without trailing period in English and Hindi dictionaries', () => {
    expect(TRANSLATIONS.en.brand).toBe('WattWise');
    expect(TRANSLATIONS.hi.brand).toBe('WattWise');
    expect(TRANSLATIONS.en.brand.endsWith('.')).toBe(false);
    expect(TRANSLATIONS.hi.brand.endsWith('.')).toBe(false);
  });

  it('includes official WattWise branding in exported JSON and CSV reports while preserving schema ID', () => {
    const bundle = createInitialDemoBundle('school');
    const anoms = bundle.records.map((r) => evaluateRecordAnomaly(r, bundle.records));
    const recs = generateDeterministicRecommendations(
      bundle,
      anoms,
      detectDatasetOverlaps(bundle.records)
    );
    const goals = evaluateAllGoals(bundle.goals, bundle.records, bundle.tariff, bundle.scenarios);
    const report = buildWorkspaceReport(bundle, anoms, recs, goals, 'all');

    const csv = exportReportSummaryToCsv(report);
    expect(csv).toContain('WattWise Report');

    const json = JSON.parse(buildWorkspaceExportJson(bundle)) as {
      product: string;
      schema: string;
    };
    expect(json.product).toBe('WattWise');
    expect(json.schema).toBe('wattwise-workspace-export');
  });
});

// ---------------------------------------------------------------------------
// 2. Verified Recursive Workspace Deletion Orchestrator
// ---------------------------------------------------------------------------
describe('runVerifiedWorkspaceCleanup', () => {
  function createInMemoryAdapter(seed?: {
    isOwner?: boolean;
    docs?: Partial<Record<WorkspaceSubcollection, number>>;
    members?: string[];
    failSubcollection?: WorkspaceSubcollection;
    failMirrorUid?: string;
    leaveResidualIn?: WorkspaceSubcollection;
    failFinalBatch?: boolean;
  }) {
    const counts = new Map<WorkspaceSubcollection, number>();
    for (const sub of WORKSPACE_SUBCOLLECTIONS) {
      counts.set(sub, seed?.docs?.[sub] ?? 0);
    }
    let members = [...(seed?.members ?? [])];
    let finalBatchCommitted = false;
    const deletedMirrors: string[] = [];

    const adapter: WorkspaceDeletionAdapter = {
      async verifyOwnership() {
        return seed?.isOwner ?? true;
      },
      async deleteSubcollectionBatch(sub, batchSize) {
        if (seed?.failSubcollection === sub) {
          throw new Error(`Simulated failure on ${sub}`);
        }
        const current = counts.get(sub) ?? 0;
        if (current === 0) return { deletedCount: 0, reachedLimit: false };
        const toDelete = Math.min(current, batchSize);
        counts.set(sub, current - toDelete);
        return { deletedCount: toDelete, reachedLimit: toDelete >= batchSize };
      },
      async listNonOwnerMemberIds(batchSize) {
        return members.slice(0, batchSize);
      },
      async deleteMemberMirror(memberUid) {
        if (seed?.failMirrorUid === memberUid) {
          throw new Error(`Mirror delete failed for ${memberUid}`);
        }
        deletedMirrors.push(memberUid);
      },
      async deleteSiteMembersBatch(memberUids) {
        const set = new Set(memberUids);
        const before = members.length;
        members = members.filter((id) => !set.has(id));
        return before - members.length;
      },
      async hasRemainingInSubcollection(sub) {
        if (seed?.leaveResidualIn === sub) return true;
        return (counts.get(sub) ?? 0) > 0;
      },
      async hasRemainingNonOwnerMembers() {
        return members.length > 0;
      },
      async commitFinalAtomicDelete() {
        if (seed?.failFinalBatch) {
          throw new Error('Final batch conflict');
        }
        finalBatchCommitted = true;
      },
    };

    return {
      adapter,
      wasFinalCommitted: () => finalBatchCommitted,
      deletedMirrors,
      remainingCount: (sub: WorkspaceSubcollection) => counts.get(sub) ?? 0,
    };
  }

  it('blocks non-owners immediately without deleting any document', async () => {
    const mock = createInMemoryAdapter({
      isOwner: false,
      docs: { usage_records: 5, appliances: 2 },
    });
    await expect(runVerifiedWorkspaceCleanup(mock.adapter)).rejects.toBeInstanceOf(
      WorkspaceDeletionIncompleteError
    );
    expect(mock.remainingCount('usage_records')).toBe(5);
    expect(mock.wasFinalCommitted()).toBe(false);
  });

  it('drains paginated subcollections and members completely, then commits atomic parent delete', async () => {
    const mock = createInMemoryAdapter({
      docs: {
        usage_records: 12,
        appliances: 7,
        scenarios: 3,
        actions: 4,
        goals: 2,
        profiles: 1,
        tariffs: 1,
        emission_factors: 1,
      },
      members: ['u-2', 'u-3', 'u-4', 'u-5'],
    });
    const report = await runVerifiedWorkspaceCleanup(mock.adapter, {
      batchSize: 5,
      memberBatchSize: 2,
    });
    expect(report.completed).toBe(true);
    expect(report.deletedCounts.usage_records).toBe(12);
    expect(report.deletedCounts.appliances).toBe(7);
    expect(report.deletedMemberCount).toBe(4);
    expect(mock.deletedMirrors).toEqual(['u-2', 'u-3', 'u-4', 'u-5']);
    expect(mock.wasFinalCommitted()).toBe(true);
  });

  it('preserves parent workspace record and reports exact partial failures honestly', async () => {
    const mock = createInMemoryAdapter({
      docs: { usage_records: 3, scenarios: 4 },
      failSubcollection: 'scenarios',
    });

    let caught: WorkspaceDeletionIncompleteError | null = null;
    try {
      await runVerifiedWorkspaceCleanup(mock.adapter);
    } catch (err) {
      caught = err as WorkspaceDeletionIncompleteError;
    }

    expect(caught).toBeInstanceOf(WorkspaceDeletionIncompleteError);
    expect(mock.wasFinalCommitted()).toBe(false);
    expect(caught?.report.completed).toBe(false);
    expect(caught?.report.deletedCounts.usage_records).toBe(3);
    expect(caught?.report.failedCollections.map((f) => f.collection)).toContain('scenarios');
    expect(caught?.report.remainingCollections).toContain('scenarios');
    expect(caught?.message).toContain('scenarios');
  });

  it('withholds parent deletion if post-cleanup verification detects residual docs', async () => {
    const mock = createInMemoryAdapter({
      docs: { goals: 1 },
      leaveResidualIn: 'goals',
    });
    await expect(runVerifiedWorkspaceCleanup(mock.adapter)).rejects.toThrow(/goals/);
    expect(mock.wasFinalCommitted()).toBe(false);
  });

  it('withholds parent deletion when a non-owner member directory pointer fails to delete', async () => {
    const mock = createInMemoryAdapter({
      members: ['u-ok', 'u-fail'],
      failMirrorUid: 'u-fail',
    });
    let caught: WorkspaceDeletionIncompleteError | null = null;
    try {
      await runVerifiedWorkspaceCleanup(mock.adapter);
    } catch (err) {
      caught = err as WorkspaceDeletionIncompleteError;
    }
    expect(caught).toBeInstanceOf(WorkspaceDeletionIncompleteError);
    expect(caught?.report.failedMemberMirrors).toEqual(['u-fail']);
    expect(caught?.report.deletedMemberCount).toBe(1);
    expect(mock.wasFinalCommitted()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 3. External AI Hardening: Allowlist, Ports, IP/DNS, Redirects, Size Cap
// ---------------------------------------------------------------------------
describe('External AI production hardening', () => {
  const samplePayload = makeSampleAiPayload();
  const baseConfig: AiServerConfig = {
    configured: true,
    providerType: 'openai_compatible',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    modelId: 'gpt-4o-mini',
    apiKey: 'secret-key',
    allowedHosts: [],
    timeoutMs: 5_000,
    maxRequestsPerMinute: 10,
    maxTokens: 500,
  };

  it('enforces administrator-approved host allowlist (exact & wildcard)', () => {
    const allowlist = parseAllowedHosts('api.openai.com, *.openai.azure.com');
    expect(allowlist).toEqual(['api.openai.com', '*.openai.azure.com']);
    expect(isHostInAllowlist('api.openai.com', allowlist)).toBe(true);
    expect(isHostInAllowlist('school.openai.azure.com', allowlist)).toBe(true);
    expect(isHostInAllowlist('openai.azure.com', allowlist)).toBe(false);
    expect(isHostInAllowlist('api.evil.com', allowlist)).toBe(false);

    expect(isSafeAiEndpointUrl('https://api.openai.com/v1/chat/completions', allowlist)).toBe(true);
    expect(isSafeAiEndpointUrl('https://api.anthropic.com/v1/messages', allowlist)).toBe(false);

    const rejectedCfg = readAiServerConfig({
      AI_PROVIDER_TYPE: 'anthropic_compatible',
      AI_PROVIDER_ENDPOINT: 'https://api.anthropic.com/v1/messages',
      AI_MODEL_ID: 'claude-3-5-haiku',
      AI_API_KEY: 'key',
      AI_ALLOWED_HOSTS: 'api.openai.com',
    });
    expect(rejectedCfg.configured).toBe(false);
    expect(getPublicAiStatus(rejectedCfg, 'distributed')).toEqual({
      configured: false,
      providerType: null,
      modelConfigured: false,
      maxRequestsPerMinute: 10,
      allowlistEnforced: true,
      rateLimitBackend: 'distributed',
    });
  });

  it('blocks non-443 ports, CGNAT, TEST-NET, and IPv4-mapped IPv6 addresses', () => {
    expect(isSafeAiEndpointUrl('https://api.openai.com:443/v1/chat/completions')).toBe(true);
    expect(isSafeAiEndpointUrl('https://api.openai.com:8443/v1/chat/completions')).toBe(false);
    expect(isSafeAiEndpointUrl('https://api.openai.com:6379/')).toBe(false);
    expect(isSafeAiEndpointUrl('https://instance-data/latest')).toBe(false);

    expect(isPublicIpAddress('93.184.216.34')).toBe(true);
    expect(isPublicIpAddress('100.64.0.1')).toBe(false);
    expect(isPublicIpAddress('192.0.2.1')).toBe(false);
    expect(isPublicIpAddress('::ffff:127.0.0.1')).toBe(false);
    expect(isPublicIpAddress('::ffff:169.254.169.254')).toBe(false);
    expect(isPublicIpAddress('fe80::1%eth0')).toBe(false);
    expect(isPublicIpAddress('2001:db8::1')).toBe(false);
  });

  it('rejects hostnames that resolve to any private/loopback IP address', async () => {
    expect(
      await verifyResolvedHostIsPublic('api.openai.com', async () => [{ address: '104.18.7.192' }])
    ).toBe(true);
    expect(
      await verifyResolvedHostIsPublic('dual.example.com', async () => [
        { address: '104.18.7.192' },
        { address: '10.0.0.5' },
      ])
    ).toBe(false);
    expect(
      await verifyResolvedHostIsPublic('empty.example.com', async () => [])
    ).toBe(false);

    let fetchCalled = false;
    const res = await runProviderAiAnalysis({
      config: baseConfig,
      task: 'explain_findings',
      language: 'en',
      payload: samplePayload,
      dnsLookupImpl: async () => [{ address: '169.254.169.254' }],
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response('{}', { status: 200 });
      },
    });
    expect(fetchCalled).toBe(false);
    expect(res.status).toBe(503);
  });

  it('blocks HTTP 3xx redirects and passes redirect: "manual"', async () => {
    let seenRedirectMode: RequestRedirect | undefined;
    const res = await runProviderAiAnalysis({
      config: baseConfig,
      task: 'explain_findings',
      language: 'en',
      payload: samplePayload,
      fetchImpl: async (_input, init) => {
        seenRedirectMode = init?.redirect;
        return new Response(null, {
          status: 302,
          headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
        });
      },
    });
    expect(seenRedirectMode).toBe('manual');
    expect(res.status).toBe(502);
    if (!res.body.ok) {
      expect(res.body.code).toBe('PROVIDER_ERROR');
      expect(res.body.error?.toLowerCase()).toContain('redirect');
    }
  });

  it('rejects oversized upstream AI responses above 256 KB', async () => {
    const huge = 'x'.repeat(300_000);
    const res = await runProviderAiAnalysis({
      config: baseConfig,
      task: 'explain_findings',
      language: 'en',
      payload: samplePayload,
      fetchImpl: async () =>
        new Response(huge, {
          status: 200,
          headers: { 'content-length': String(huge.length) },
        }),
    });
    expect(res.status).toBe(502);
    if (!res.body.ok) {
      expect(res.body.code).toBe('INVALID_AI_RESPONSE');
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Serverless Distributed Rate Limiter (Upstash REST + Memory Fallback)
// ---------------------------------------------------------------------------
describe('createServerRateLimiter', () => {
  it('falls back to instance_memory when Upstash env vars are missing or unsafe', async () => {
    const local = createServerRateLimiter({});
    expect(local.backend).toBe('instance_memory');
    const unsafe = createServerRateLimiter({
      UPSTASH_REDIS_REST_URL: 'http://localhost:8079',
      UPSTASH_REDIS_REST_TOKEN: 'tok',
    });
    expect(unsafe.backend).toBe('instance_memory');
  });

  it('accepts the Vercel Upstash integration credential pair without mixing sources', async () => {
    const kv = {
      KV_REST_API_URL: 'https://example-redis.upstash.io/',
      KV_REST_API_TOKEN: 'test-write-token',
      KV_REST_API_READ_ONLY_TOKEN: 'test-read-token',
    };
    const limiter = createServerRateLimiter(kv, 60_000, async (url, init) => {
      expect(url).toBe('https://example-redis.upstash.io/pipeline');
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test-write-token');
      return new Response(JSON.stringify([{ result: 1 }, { result: 1 }, { result: 42_000 }]));
    });
    expect(limiter.backend).toBe('distributed');
    expect((await limiter.check('user:test', 3)).backend).toBe('distributed');
    expect(createServerRateLimiter({ ...kv, UPSTASH_REDIS_REST_URL: 'https://other.upstash.io' }).backend).toBe('instance_memory');
    expect(createServerRateLimiter({ KV_REST_API_URL: kv.KV_REST_API_URL, KV_REST_API_READ_ONLY_TOKEN: kv.KV_REST_API_READ_ONLY_TOKEN }).backend).toBe('instance_memory');
    const explicit = createServerRateLimiter({
      ...kv,
      UPSTASH_REDIS_REST_URL: 'https://explicit.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: 'test-explicit-token',
    }, 60_000, async (url, init) => {
      expect(url).toBe('https://explicit.upstash.io/pipeline');
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test-explicit-token');
      return new Response(JSON.stringify([{ result: 1 }, { result: 1 }, { result: 42_000 }]));
    });
    expect((await explicit.check('user:test', 3)).backend).toBe('distributed');
  });

  it('uses distributed Upstash REST pipeline and falls back gracefully on outage', async () => {
    let counter = 0;
    let redirectSeen: RequestRedirect | undefined;
    const limiter = createServerRateLimiter(
      {
        UPSTASH_REDIS_REST_URL: 'https://quiet-hawk-12345.upstash.io',
        UPSTASH_REDIS_REST_TOKEN: 'secret-token',
      },
      60_000,
      async (_url, init) => {
        redirectSeen = init?.redirect;
        counter += 1;
        return new Response(
          JSON.stringify([{ result: counter }, { result: 1 }, { result: 42_000 }]),
          { status: 200 }
        );
      }
    );

    expect(limiter.backend).toBe('distributed');
    const r1 = await limiter.check('user:1', 2);
    expect(r1.allowed).toBe(true);
    expect(r1.backend).toBe('distributed');
    expect(redirectSeen).toBe('manual');

    await limiter.check('user:1', 2);
    const r3 = await limiter.check('user:1', 2);
    expect(r3.allowed).toBe(false);
    expect(r3.retryAfterSeconds).toBe(42);

    // Outage fallback
    const resilient = createServerRateLimiter(
      {
        UPSTASH_REDIS_REST_URL: 'https://quiet-hawk-12345.upstash.io',
        UPSTASH_REDIS_REST_TOKEN: 'secret-token',
      },
      60_000,
      async () => new Response('down', { status: 503 })
    );
    const fallbackRes = await resilient.check('user:2', 2);
    expect(fallbackRes.allowed).toBe(true);
    expect(fallbackRes.backend).toBe('instance_memory');
  });
});

// ---------------------------------------------------------------------------
// 5. Shared Express API App (Cloud Run + Vercel) Security & Auth Flows
// ---------------------------------------------------------------------------
describe('createApiApp (Cloud Run & Vercel shared Express app)', () => {
  it('resolves Firebase public web config without filesystem reads and supports env overrides', () => {
    const fromBundle = resolveFirebasePublicConfig({});
    expect(fromBundle?.projectId).toBeTruthy();
    expect(fromBundle?.apiKey).toBeTruthy();

    const overridden = resolveFirebasePublicConfig({
      FIREBASE_PROJECT_ID: 'custom-proj',
      FIREBASE_API_KEY: 'custom-key',
      FIREBASE_DATABASE_ID: 'custom-db',
    });
    expect(overridden).toEqual({
      projectId: 'custom-proj',
      apiKey: 'custom-key',
      firestoreDatabaseId: 'custom-db',
    });
  });

  it('enforces security headers, auth, email verification, cross-account membership isolation, and rate limits', async () => {
    const samplePayload = makeSampleAiPayload();

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('identitytoolkit.googleapis.com')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { idToken?: string };
        if (body.idToken === 'tok-unverified') {
          return new Response(
            JSON.stringify({ users: [{ localId: 'u-unv', emailVerified: false }] }),
            { status: 200 }
          );
        }
        if (body.idToken === 'tok-outsider') {
          return new Response(
            JSON.stringify({ users: [{ localId: 'u-out', emailVerified: true }] }),
            { status: 200 }
          );
        }
        if (body.idToken === 'tok-member') {
          return new Response(
            JSON.stringify({ users: [{ localId: 'u-mem', emailVerified: true }] }),
            { status: 200 }
          );
        }
        return new Response('invalid', { status: 400 });
      }
      if (url.includes('firestore.googleapis.com')) {
        if (url.endsWith('/sites/site-a/members/u-mem')) {
          return new Response(
            JSON.stringify({ fields: { role: { stringValue: 'member' } } }),
            { status: 200 }
          );
        }
        return new Response('denied', { status: 403 });
      }
      return new Response('unexpected', { status: 500 });
    };

    const app = createApiApp({
      env: {
        FIREBASE_PROJECT_ID: 'proj-test',
        FIREBASE_API_KEY: 'public-web-key',
        FIREBASE_DATABASE_ID: 'db-test',
        AI_MAX_REQUESTS_PER_MINUTE: '1',
      },
      fetchImpl: mockFetch,
    });

    await withTestServer(app, async (baseUrl) => {
      // Health probe + security headers
      const health = await fetch(`${baseUrl}/api/health`);
      expect(health.status).toBe(200);
      expect(health.headers.get('x-powered-by')).toBeNull();
      expect(health.headers.get('x-content-type-options')).toBe('nosniff');
      expect(health.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
      expect(await health.json()).toEqual({ ok: true, service: 'WattWise', version: '1.2.0' });

      // Unknown /api/* returns JSON 404
      const notFound = await fetch(`${baseUrl}/api/nonexistent`);
      expect(notFound.status).toBe(404);
      expect((await notFound.json()).code).toBe('NOT_FOUND');

      // Missing auth -> 401
      const noAuth = await fetch(`${baseUrl}/api/ai/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(noAuth.status).toBe(401);

      const validBody = JSON.stringify({
        siteId: 'site-a',
        task: 'explain_findings',
        language: 'en',
        payload: samplePayload,
      });

      // Unverified email -> 403
      const unverified = await fetch(`${baseUrl}/api/ai/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-unverified',
        },
        body: validBody,
      });
      expect(unverified.status).toBe(403);

      // Verified non-member (cross-account isolation) -> 403
      const outsider = await fetch(`${baseUrl}/api/ai/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-outsider',
        },
        body: validBody,
      });
      expect(outsider.status).toBe(403);

      // Verified member, unconfigured AI -> 503 deterministic fallback
      const firstCall = await fetch(`${baseUrl}/api/ai/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-member',
        },
        body: validBody,
      });
      expect(firstCall.status).toBe(503);

      // Second call within same minute -> 429 rate limited
      const secondCall = await fetch(`${baseUrl}/api/ai/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-member',
        },
        body: validBody,
      });
      expect(secondCall.status).toBe(429);
      expect(Number(secondCall.headers.get('retry-after'))).toBeGreaterThan(0);
    });
  });
});
