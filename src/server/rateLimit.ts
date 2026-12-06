export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
  backend: 'distributed' | 'instance_memory';
}

export interface AsyncRateLimiter {
  readonly backend: 'distributed' | 'instance_memory';
  check(key: string, maxRequests: number, now?: number): Promise<RateLimitResult>;
  reset(): void;
}

/**
 * Bounded in-memory sliding-window rate limiter.
 * Used in single-instance dev/Cloud Run environments and as a resilient fallback
 * when no distributed Redis store is configured or reachable.
 */
export function createSlidingWindowRateLimiter(windowMs = 60_000) {
  const hits = new Map<string, number[]>();

  return {
    check(key: string, maxRequests: number, now = Date.now()): RateLimitResult {
      const cutoff = now - windowMs;
      const existing = (hits.get(key) ?? []).filter((ts) => ts > cutoff);

      if (existing.length >= maxRequests) {
        const oldest = existing[0] ?? now;
        const retryAfterMs = Math.max(1_000, oldest + windowMs - now);
        hits.set(key, existing);
        return {
          allowed: false,
          retryAfterSeconds: Math.ceil(retryAfterMs / 1_000),
          remaining: 0,
          backend: 'instance_memory',
        };
      }

      existing.push(now);
      hits.set(key, existing);

      // Periodic bound so memory cannot grow unbounded on long-running processes
      if (hits.size > 5_000) {
        for (const [k, list] of hits.entries()) {
          if (list.length === 0 || list[list.length - 1] <= cutoff) {
            hits.delete(k);
          }
        }
      }

      return {
        allowed: true,
        retryAfterSeconds: 0,
        remaining: Math.max(0, maxRequests - existing.length),
        backend: 'instance_memory',
      };
    },
    reset(): void {
      hits.clear();
    },
  };
}

/**
 * Validates that an Upstash Redis REST base URL uses public HTTPS with no credentials.
 */
function isSafeUpstashUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    if (/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) {
      return false;
    }
    return host.includes('.');
  } catch {
    return false;
  }
}

/**
 * Serverless-compatible rate limiter supporting optional Upstash Redis REST API
 * for distributed rate limiting across Vercel serverless instances or multi-replica
 * Google Cloud Run deployments. Falls back safely to instance-local sliding window
 * when Upstash variables are not configured or temporarily unreachable.
 */
export function createServerRateLimiter(
  env: Record<string, string | undefined> = process.env,
  windowMs = 60_000,
  fetchImpl: typeof fetch = fetch
): AsyncRateLimiter {
  const memoryLimiter = createSlidingWindowRateLimiter(windowMs);
  // Vercel's Upstash integration injects KV_REST_API_* by default.
  // Select one complete credential source; never mix credentials between databases.
  const explicitUrl = (env.UPSTASH_REDIS_REST_URL ?? '').trim();
  const explicitToken = (env.UPSTASH_REDIS_REST_TOKEN ?? '').trim();
  const useExplicit = Boolean(explicitUrl || explicitToken);
  const rawUrl = (useExplicit ? explicitUrl : (env.KV_REST_API_URL ?? '').trim()).replace(/\/+$/, '');
  const token = useExplicit ? explicitToken : (env.KV_REST_API_TOKEN ?? '').trim();
  const hasDistributed = Boolean(rawUrl && token && isSafeUpstashUrl(rawUrl));

  if (!hasDistributed) {
    return {
      backend: 'instance_memory',
      async check(key: string, maxRequests: number, now = Date.now()) {
        return memoryLimiter.check(key, maxRequests, now);
      },
      reset() {
        memoryLimiter.reset();
      },
    };
  }

  const pipelineUrl = `${rawUrl}/pipeline`;

  return {
    backend: 'distributed',
    async check(key: string, maxRequests: number, now = Date.now()): Promise<RateLimitResult> {
      const redisKey = `wattwise:rl:${key}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2_000);
      try {
        const res = await fetchImpl(pipelineUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify([
            ['INCR', redisKey],
            ['PEXPIRE', redisKey, String(windowMs), 'NX'],
            ['PTTL', redisKey],
          ]),
          redirect: 'manual',
          signal: controller.signal,
        });

        if (!res.ok) {
          return memoryLimiter.check(key, maxRequests, now);
        }

        const results = (await res.json()) as Array<{ result?: unknown }>;
        const count = Number(results?.[0]?.result);
        const ttlMs = Number(results?.[2]?.result);
        if (!Number.isFinite(count) || count < 1) {
          return memoryLimiter.check(key, maxRequests, now);
        }

        const retryAfterMs = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : windowMs;
        if (count > maxRequests) {
          return {
            allowed: false,
            retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1_000)),
            remaining: 0,
            backend: 'distributed',
          };
        }

        return {
          allowed: true,
          retryAfterSeconds: 0,
          remaining: Math.max(0, maxRequests - count),
          backend: 'distributed',
        };
      } catch {
        // Resilient fallback if distributed store is transiently unreachable
        return memoryLimiter.check(key, maxRequests, now);
      } finally {
        clearTimeout(timer);
      }
    },
    reset() {
      memoryLimiter.reset();
    },
  };
}
