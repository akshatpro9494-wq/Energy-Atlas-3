# WattWise v1.2 — Deployment Guide (Cloud Run & Vercel)

WattWise uses a single codebase (React 18 + Vite 6 + TypeScript + Express 5) that deploys cleanly to both **AI Studio / Google Cloud Run** (long-running Node server via `server.ts`) and **Vercel** (static Vite frontend + Node.js serverless function via `api/index.ts` and `vercel.json`) with no source-code changes.

---

## 1. Prerequisites

- **Node.js**: `20.x` or `22.x` (`package.json` declares `>=20.0.0`).
  *(Note: `firebase@13.4.0` emits an upstream engine warning on Node 22 for unused subpackages; all builds, tests, and browser/REST integrations run cleanly on Node 22.)*
- **Reproducible installs**: No lockfile was present in this snapshot; generate and commit a reviewed lockfile before switching to npm ci.
- **Firebase project**: Public web configuration lives in `/firebase-applet-config.json` (project `nimble-groove-w5v9p`, named Enterprise Firestore database `ai-studio-projectwattwise-bbad1fbf-af14-4b29-a567-acf15d659690`). Never commit private Firebase Admin service-account JSON keys.

---

## 2. Deploying on AI Studio / Google Cloud Run

1. Open the project in AI Studio and click **Deploy / Share** (or build with Cloud Run using `npm install && npm run build`).
2. **Start command**: `npm run start` (`tsx server.ts`, listens on `0.0.0.0:${PORT:-3000}`).
   - Serves hashed assets from `/assets/*` with `Cache-Control: public, max-age=31536000, immutable`.
   - Serves API routes at `/api/health`, `/api/ai/status`, and `/api/ai/analyze`, and `/api/ai/chat`.
   - Routes all non-API paths to `dist/index.html` for SPA direct links and page refreshes.
3. Add optional **server-side** environment variables (Section 4) in Cloud Run / AI Studio **Settings → Secrets**.

---

## 3. Deploying on Vercel (Direct from GitHub)

Import `https://github.com/akshatpro9494-wq/Energy-Atlas-3` into Vercel. Settings are pre-declared in `/vercel.json`:

| Setting | Value |
| :--- | :--- |
| **Framework Preset** | Vite |
| **Install Command** | `npm install` |
| **Build Command** | `npm run build` |
| **Output Directory** | `dist` |
| **Node.js Version** | `22.x` |
| **API Function** | `api/index.ts` (`maxDuration: 60`, automatically mounted for `/api/*`) |
| **SPA Fallback** | All non-file, non-`/api/*` paths rewrite to `/index.html` |

### Required Post-Deploy Step — Firebase Authorized Domains

After deploying to Vercel (or a custom domain), add your live domain so Google Sign-In works:

1. Open **Firebase Console → Authentication → Settings → Authorized domains**.
2. Click **Add domain** and add:
   - Your production Vercel domain (e.g. `wattwise.vercel.app`)
   - Any custom domain (e.g. `app.yourdomain.org`)
   - *(Optional)* Your Cloud Run / Shared AI Studio preview domain if not already listed.
3. *(Optional)* To allow Email/Password sign-in alongside Google Sign-In, enable it under **Authentication → Sign-in method → Email/Password**. Firestore Security Rules require verified email addresses (`email_verified == true`).

---

## 4. Environment Variables Reference

All core WattWise calculations, anomaly checks, deterministic recommendations, goals, and reports work with **zero** secret environment variables configured.

### Optional External AI Adapter — FreeModel / Claude Haiku 5.5 (**Server-Side Only** — never prefix with `VITE_`)

WattWise v1.2 targets **FreeModel** (OpenAI-compatible) with exact model **`claude-haiku-5.5`**. Automatic model substitution is disabled by design. Confirm FreeModel's current Terms of Service and educational-audience suitability before setting `AI_API_KEY` in production.

| Variable | Recommended v1.2 Value | Notes |
| :--- | :--- | :--- |
| `AI_PROVIDER_TYPE` | `openai_compatible` | Supports `openai_compatible` or `anthropic_compatible` |
| `AI_PROVIDER_ENDPOINT` | `https://freemodel.in/v1/chat/completions` | Public `https://` URL on port `443` (`/chat/completions` is never appended twice) |
| `AI_MODEL_ID` | `claude-haiku-5.5` | Exact model ID required; verify with `GET https://freemodel.in/v1/models` using your key |
| `AI_API_KEY` | *(secret — set in Vercel / Cloud Run)* | Private FreeModel API key (mark **Sensitive**; leave unset for 100% deterministic mode) |
| `AI_ALLOWED_HOSTS` | `freemodel.in` | Enforces administrator-approved outbound host allowlist |
| `AI_TIMEOUT_MS` | `25000` | Adapter fallback `15000`, clamped `2000–60000` |
| `AI_MAX_REQUESTS_PER_MINUTE` | `3` | Per-user RPM limit (workspace limit is `2×`; adapter fallback `10`) |
| `AI_MAX_TOKENS` | `1200` | Adapter fallback `900`, clamped `150–4000` |

### Optional Distributed Rate Limiting (Recommended for Vercel / Multi-Replica Cloud Run)

Serverless instances scale horizontally and do not share process memory. To enforce shared AI rate limits across all instances, configure an [Upstash Redis](https://upstash.com/) REST database (server-side only):

| Variable | Notes |
| :--- | :--- |
| `UPSTASH_REDIS_REST_URL` | Public `https://` Upstash REST endpoint |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash REST Bearer token (mark **Sensitive** in Vercel) |

The Vercel Upstash Marketplace integration's `KV_REST_API_URL` and `KV_REST_API_TOKEN` pair is also accepted when neither explicit `UPSTASH_REDIS_REST_*` variable is set. Use the read/write token; the read-only token is not accepted. No duplicate secrets or database are needed.

Vercel production requires distributed rate limiting and fails closed if Redis is unreachable. Protected development environments may use the bounded per-instance limiter. Set AI_REQUIRE_DISTRIBUTED_RATE_LIMIT=true for other public deployments.

### Optional Public Firebase Config Overrides

`/firebase-applet-config.json` is bundled directly (no local filesystem reads at runtime). Only set these if pointing a deployment at a different Firebase project:

- Client build overrides: `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_DATABASE_ID`
- Server verification overrides: `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY`, `FIREBASE_DATABASE_ID`

---

## 5. Post-Deployment Verification Checklist

Run these checks against your live deployment URL (`https://<your-domain>`):

1. `GET /api/health` → `HTTP 200` `{"ok":true,"service":"WattWise","version":"1.2.0"}`
2. `GET /api/ai/status` → `HTTP 200` non-secret JSON (`rateLimitBackend: "distributed"` if Upstash is set)
3. `POST /api/ai/analyze` (no `Authorization` header) → `HTTP 401`
4. Open `/auditor` directly and refresh the browser → loads Virtual Auditor cleanly without `404`
5. Confirm Google Sign-In, page-reload session persistence, workspace creation, record CRUD, appliance/scenario save, action/goal tracking, and sign-out
6. Verify cross-account isolation with a second independent Google account (unable to read/write first account's workspace)
7. Test permanent workspace deletion on a disposable workspace and verify all subcollections are removed

---

## 6. GitHub Synchronization

To push this release to `https://github.com/akshatpro9494-wq/Energy-Atlas-3` (or use AI Studio's built-in GitHub sync button):

```bash
git add -A
git status   # Verify no .env, private keys, node_modules, or dist/ are staged
git commit -m "release: finalize WattWise v1.2 Energy Copilot"
git push origin main
```

## Energy Copilot verification

- Sign in with a verified account and open a real saved workspace. Use Ask Claude or Alt+K. Try a bill comparison, a follow-up, an appliance simulation, stop/retry, and confirm a proposed action explicitly.
- Check `/api/ai/status` for `copilotSupported`, configuration and rate-limiter backend. Missing credentials or distributed quota controls must not silently enable public AI requests.
- POST `/api/ai/chat` without credentials must return 401. Test two independent workspaces and verify actual provider tool calling/streaming; status flags indicate application capability, not verified upstream compatibility.
- Chat history is local to this browser and scoped by signed-in user and workspace. Messages, bounded history and analytical context/tool results are sent to the configured provider. Do not enter private information; local clearing cannot erase provider-side retention.
