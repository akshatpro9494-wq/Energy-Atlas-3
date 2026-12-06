import express from 'express';
import bundledFirebaseConfig from '../../firebase-applet-config.json' with { type: "json" };
import { aiAnalyzeRequestSchema } from '../engine/aiValidation.js';
import { copilotChatRequestSchema } from '../engine/copilotTools.js';
import type { CopilotStreamEvent } from '../types/energy.js';
import {
  getPublicAiStatus,
  readAiServerConfig,
  runProviderAiAnalysis,
} from './aiAdapter.js';
import { runCopilotChat } from './copilotAdapter.js';
import { createServerRateLimiter, type AsyncRateLimiter } from './rateLimit.js';

export interface FirebasePublicConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

/**
 * Loads non-secret Firebase public web configuration with zero local filesystem I/O,
 * making the Express app safe across both long-running Cloud Run servers and Vercel
 * serverless functions. Optional server env overrides take precedence over the bundled file.
 */
export function resolveFirebasePublicConfig(
  env: Record<string, string | undefined> = process.env
): FirebasePublicConfig | null {
  const raw = bundledFirebaseConfig as Partial<FirebasePublicConfig>;
  const projectId = (env.FIREBASE_PROJECT_ID || env.VITE_FIREBASE_PROJECT_ID || raw.projectId || '').trim();
  const apiKey = (env.FIREBASE_API_KEY || env.VITE_FIREBASE_API_KEY || raw.apiKey || '').trim();
  const firestoreDatabaseId = (
    env.FIREBASE_DATABASE_ID ||
    env.VITE_FIREBASE_DATABASE_ID ||
    raw.firestoreDatabaseId ||
    '(default)'
  ).trim();

  if (!projectId || !apiKey) return null;
  return { projectId, apiKey, firestoreDatabaseId };
}

async function verifyFirebaseIdToken(
  idToken: string,
  fbConfig: FirebasePublicConfig,
  fetchImpl: typeof fetch = fetch
): Promise<{ uid: string; emailVerified: boolean } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetchImpl(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(fbConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        redirect: 'manual',
        signal: controller.signal,
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: Array<{ localId?: string; emailVerified?: boolean; disabled?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || user.disabled) return null;
    return { uid: user.localId, emailVerified: user.emailVerified === true };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function verifyWorkspaceMembership(
  idToken: string,
  siteId: string,
  uid: string,
  fbConfig: FirebasePublicConfig,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  const dbId = encodeURIComponent(fbConfig.firestoreDatabaseId || '(default)');
  const safeSiteId = encodeURIComponent(siteId);
  const safeUid = encodeURIComponent(uid);
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(fbConfig.projectId)}/databases/${dbId}/documents/sites/${safeSiteId}/members/${safeUid}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
      redirect: 'manual',
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const doc = (await res.json()) as {
      fields?: { role?: { stringValue?: string } };
    };
    const role = doc.fields?.role?.stringValue;
    return role === 'owner' || role === 'admin' || role === 'member' || role === 'viewer';
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export interface CreateApiAppOptions {
  env?: Record<string, string | undefined>;
  rateLimiter?: AsyncRateLimiter;
  fetchImpl?: typeof fetch;
}

/**
 * Shared Express application factory used by:
 * - /server.ts (AI Studio dev & Google Cloud Run production server)
 * - /api/index.ts (Vercel Node.js serverless function)
 */
export function createApiApp(options: CreateApiAppOptions = {}): express.Express {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const rateLimiter = options.rateLimiter ?? createServerRateLimiter(env, 60_000, fetchImpl);
  const fbConfig = resolveFirebasePublicConfig(env);
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline security headers (intentionally omits X-Frame-Options: DENY for AI Studio iframe preview)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (
      env.NODE_ENV === 'production' &&
      (req.secure || req.headers['x-forwarded-proto'] === 'https')
    ) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  const requireDistributedRateLimit =
    env.VERCEL_ENV === 'production' || (env.AI_REQUIRE_DISTRIBUTED_RATE_LIMIT ?? '').trim().toLowerCase() === 'true';

  // Scoped JSON parsers: 96 KB max for multi-turn conversational copilot; 32 KB max for all other routes
  app.use('/api/ai/chat', express.json({ limit: '96kb' }));
  app.use((req, res, next) => {
    if (req.path === '/api/ai/chat') {
      next();
      return;
    }
    express.json({ limit: '32kb' })(req, res, next);
  });

  // Handle oversized / malformed JSON safely without leaking stack traces
  app.use(
    (
      err: { status?: number; type?: string },
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err && (err.status === 400 || err.status === 413 || err.type === 'entity.too.large')) {
        const limitLabel = req.path === '/api/ai/chat' ? '96 KB' : '32 KB';
        res.status(err.status ?? 400).json({
          ok: false,
          code: 'INVALID_REQUEST',
          error:
            err.status === 413
              ? `Request payload exceeds the ${limitLabel} limit.`
              : 'Request body must be valid JSON.',
        });
        return;
      }
      next(err);
    }
  );

  // Shared helper: verify Firebase Bearer token, emailVerified, workspace membership, and rate limits
  async function authorizeAndRateLimit(
    req: express.Request,
    res: express.Response,
    siteId: string
  ): Promise<{ uid: string; config: ReturnType<typeof readAiServerConfig> } | null> {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        ok: false,
        code: 'UNAUTHENTICATED',
        error:
          'Sign in with a verified account and open a saved workspace to use optional AI assistance. Anonymous demo mode uses deterministic analysis only.',
      });
      return null;
    }
    const idToken = authHeader.slice(7).trim();
    if (!idToken || idToken.length > 8192) {
      res.status(401).json({
        ok: false,
        code: 'UNAUTHENTICATED',
        error: 'Invalid authentication token.',
      });
      return null;
    }
    if (!fbConfig) {
      res.status(503).json({
        ok: false,
        code: 'AI_NOT_CONFIGURED',
        error: 'Firebase authentication configuration is unavailable on this server.',
      });
      return null;
    }

    const identity = await verifyFirebaseIdToken(idToken, fbConfig, fetchImpl);
    if (!identity) {
      res.status(401).json({
        ok: false,
        code: 'UNAUTHENTICATED',
        error: 'Your session token could not be verified. Please sign in again.',
      });
      return null;
    }
    if (!identity.emailVerified) {
      res.status(403).json({
        ok: false,
        code: 'FORBIDDEN',
        error: 'Verify your email address before requesting external AI assistance.',
      });
      return null;
    }

    const isMember = await verifyWorkspaceMembership(
      idToken,
      siteId,
      identity.uid,
      fbConfig,
      fetchImpl
    );
    if (!isMember) {
      res.status(403).json({
        ok: false,
        code: 'FORBIDDEN',
        error: 'You do not have access to this workspace.',
      });
      return null;
    }

    if (requireDistributedRateLimit && rateLimiter.backend !== 'distributed') {
      res.status(503).json({
        ok: false,
        code: 'RATE_LIMIT_UNAVAILABLE',
        error:
          'Distributed rate limiting (Upstash Redis) is required before public AI access is permitted on this deployment. Deterministic calculations remain available.',
      });
      return null;
    }

    const config = readAiServerConfig(env);
    const userLimit = await rateLimiter.check(`user:${identity.uid}`, config.maxRequestsPerMinute);
    if (requireDistributedRateLimit && userLimit.backend !== 'distributed') {
      res.status(503).json({ ok: false, code: 'RATE_LIMIT_UNAVAILABLE', error: 'Distributed rate limiter is temporarily unavailable. Please retry later.' });
      return null;
    }
    if (!userLimit.allowed) {
      res.setHeader('Retry-After', String(userLimit.retryAfterSeconds));
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSeconds: userLimit.retryAfterSeconds,
        error: `Rate limit reached. Please wait ${userLimit.retryAfterSeconds}s before sending another AI request.`,
      });
      return null;
    }

    const siteLimit = await rateLimiter.check(
      `site:${siteId}`,
      config.maxRequestsPerMinute * 2
    );
    if (requireDistributedRateLimit && siteLimit.backend !== 'distributed') {
      res.status(503).json({ ok: false, code: 'RATE_LIMIT_UNAVAILABLE', error: 'Distributed rate limiter is temporarily unavailable. Please retry later.' });
      return null;
    }
    if (!siteLimit.allowed) {
      res.setHeader('Retry-After', String(siteLimit.retryAfterSeconds));
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSeconds: siteLimit.retryAfterSeconds,
        error: `Workspace AI request limit reached. Please wait ${siteLimit.retryAfterSeconds}s.`,
      });
      return null;
    }

    return { uid: identity.uid, config };
  }

  // Lightweight non-secret health probe for Cloud Run & Vercel monitoring
  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, service: 'WattWise', version: '1.2.0' });
  });

  // Public non-secret AI status endpoint (never exposes keys, endpoints, or internal errors)
  app.get('/api/ai/status', (_req, res) => {
    const config = readAiServerConfig(env);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ...getPublicAiStatus(config, rateLimiter.backend),
      ...(requireDistributedRateLimit ? { distributedRateLimitRequired: true } : {}),
      copilotSupported: true,
      streamingSupported: true,
      toolCallingProtocol: 'native_with_structured_fallback',
    });
  });

  // Preserved task-based authenticated endpoint (backward compatibility)
  app.post('/api/ai/analyze', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');

    // Quick header check first so unauthenticated probes fail fast before schema validation
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        ok: false,
        code: 'UNAUTHENTICATED',
        error:
          'Sign in with a verified account and open a saved workspace to use optional AI explanations. Anonymous demo mode uses deterministic analysis only.',
      });
      return;
    }

    const parsedReq = aiAnalyzeRequestSchema.safeParse(req.body);
    if (!parsedReq.success) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_REQUEST',
        error: 'Invalid analysis request payload.',
      });
      return;
    }
    const { siteId, task, language, conceptId, payload } = parsedReq.data;

    const authz = await authorizeAndRateLimit(req, res, siteId);
    if (!authz) return;

    const outcome = await runProviderAiAnalysis({
      config: authz.config,
      task,
      language,
      conceptId,
      payload,
      fetchImpl: options.fetchImpl,
    });
    res.status(outcome.status).json(outcome.body);
  });

  // Dedicated authenticated, workspace-authorized, tool-enabled conversational Energy Copilot endpoint
  app.post('/api/ai/chat', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        ok: false,
        code: 'UNAUTHENTICATED',
        error:
          'Sign in with a verified account and open a saved workspace to use Energy Copilot. Anonymous demo mode uses deterministic analysis only.',
      });
      return;
    }

    const parsedReq = copilotChatRequestSchema.safeParse(req.body);
    if (!parsedReq.success) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_REQUEST',
        error: parsedReq.error.issues[0]?.message ?? 'Invalid copilot chat request payload.',
      });
      return;
    }

    const { siteId, language, stream, messages, workspaceContext } = parsedReq.data;

    const authz = await authorizeAndRateLimit(req, res, siteId);
    if (!authz) return;

    if (!authz.config.configured) {
      res.status(503).json({
        ok: false,
        code: 'AI_NOT_CONFIGURED',
        error:
          'Energy Copilot is not configured on this server yet. All deterministic WattWise calculators, charts, anomaly checks, and recommendations remain fully available.',
      });
      return;
    }

    const acceptHeader = String(req.headers.accept ?? '').toLowerCase();
    const useSse = stream && acceptHeader.includes('text/event-stream');

    const disconnectController = new AbortController();
    const onClientClose = () => {
      if (!res.writableEnded) {
        disconnectController.abort();
      }
    };
    res.on('close', onClientClose);

    try {
      if (useSse) {
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();

        const writeEvent = (event: CopilotStreamEvent) => {
          if (res.writableEnded || disconnectController.signal.aborted) return;
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        };

        const outcome = await runCopilotChat({
          config: authz.config,
          language,
          messages,
          workspaceContext,
          wantStream: true,
          signal: disconnectController.signal,
          onEvent: writeEvent,
          fetchImpl: options.fetchImpl,
        });

        if (!outcome.body.ok && !disconnectController.signal.aborted && !res.writableEnded) {
          writeEvent({
            type: 'error',
            code: outcome.body.code ?? 'PROVIDER_ERROR',
            error:
              outcome.body.error ??
              'Energy Copilot could not complete this request. Deterministic tools remain available.',
            retryAfterSeconds: outcome.body.retryAfterSeconds,
          });
        }

        if (!res.writableEnded) {
          res.end();
        }
        return;
      }

      const outcome = await runCopilotChat({
        config: authz.config,
        language,
        messages,
        workspaceContext,
        wantStream: false,
        signal: disconnectController.signal,
        fetchImpl: options.fetchImpl,
      });

      if (!res.writableEnded) {
        res.status(outcome.status).json(outcome.body);
      }
    } catch {
      if (!res.writableEnded && !res.destroyed) {
        const failure = { ok: false, code: 'PROVIDER_ERROR', error: 'Copilot could not complete the request. Please retry.' };
        if (res.headersSent) { res.write(`data: ${JSON.stringify({ type: 'error', code: failure.code, error: failure.error })}\n\n`); res.end(); }
        else res.status(502).json(failure);
      }
    } finally {
      res.off('close', onClientClose);
    }
  });

  // Consistent JSON 404 for unknown API paths (never falls through to SPA HTML)
  app.use('/api', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({
      ok: false,
      code: 'NOT_FOUND',
      error: 'API endpoint not found.',
    });
  });

  return app;
}
