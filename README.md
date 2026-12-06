# WattWise

**Understand. Optimize. Conserve.**

WattWise is a software-only electricity awareness and optimization platform for schools and households—no smart meters, sensors, IoT devices, or live infrastructure access required.

## Implemented Scope (P0 + P1A + P1B.1 + P1B.2 + P1C + P2)

- **P0 Foundation (preserved)**: Energy Atlas 1.0 design system, editorial landing page with interactive classroom fan preview, School and Household synthetic demonstration modes, and Virtual Energy Auditor (`Quantity × Power (W) × Runtime (h) × Days / 1000`).
- **M03 — Deterministic mathematical engines** (`src/engine/`): Pure, framework-agnostic modules for electricity consumption, flat and incremental progressive slab tariffs with fixed charges, provenance-tracked carbon footprint estimation (`0.727 kg CO₂e/kWh` retained as explicitly illustrative), inclusive UTC billing-period normalization, robust median + MAD anomaly detection (strictly preceding comparable periods, documented zero-variance fallbacks), historical comparisons, and CSV validation with formula-injection neutralization.
- **P1B.1 — Firebase Authentication & Cloud Firestore**: Migrated from Supabase to Firebase using AI Studio's native Firebase integration (`firebase-applet-config.json` + named Enterprise Firestore database). Supports Google Sign-In (`signInWithPopup`), email & password sign-in/sign-up with email verification, browser session persistence, sign-out, atomic two-stage workspace onboarding, and workspace-scoped Firestore Security Rules (`firestore.rules`). Historical Supabase SQL migrations remain archived in `legacy/supabase/migrations/`.
- **M05 — Energy record management, dynamic overview, analysis & settings**: Full record CRUD with confirmation dialogs, overlap/duplicate detection (backed by deterministic `{periodStart}_{periodEnd}` document IDs), multi-step CSV import (template download, 500-row / 1 MB cap, preview, chunked batch writes, summary) and safe CSV export, dynamic Overview (two headline metrics + 6-month SVG bar chart), Energy Analysis (*Usage history*, *Records*, *Investigations* with on-demand detail panel and accessible data table), and workspace-scoped Settings.
- **P1B.2 — Complete Virtual Energy Auditor** (`src/engine/auditor.ts`, `src/features/calculator/`): Persistent workspace-scoped appliance inventory (`/sites/{siteId}/appliances`), curated household and school starter presets (`src/data/presets.ts`), custom appliances with duty cycle (`0 < d <= 1`) and standby consumption (`active + standby <= 24 h/day`), single and multi-appliance conservation simulations (runtime reduction, efficient wattage replacement, standby reduction, and multiplicative combined interventions preventing overlapping or double-counted savings), complete-bill progressive tariff comparison when a 25–35 day monthly baseline exists (or explicitly labeled simplified appliance-only estimate), and saved reproducible scenarios (`/sites/{siteId}/scenarios`) locking historical tariff, emission factor, baseline bill, and appliance snapshots with create/edit/duplicate/compare/delete controls (and isolated temporary in-memory handling in demo mode). Preserves the exact P0 40-fan baseline (`422.4 → 343.2 kWh`, `79.2 kWh` / `₹554.40` / `18.75%`).
- **P1C — Intelligence & Functional Completion (M07)**:
  - **Deterministic recommendations** (`src/engine/recommendations.ts`): Evidence-backed opportunities derived strictly from recorded bills, anomalies, upward trends, unlinked saved scenarios, standby draw, curated preset replacements, runtime optimization, and data-quality checks—never inventing readings, savings, or anomaly causes.
  - **Optional external AI explainer** (`server.ts`, `src/server/aiAdapter.ts`, `src/engine/aiValidation.ts`): Provider-independent server-side adapter (`openai_compatible` and `anthropic_compatible`) behind verified Firebase token + Firestore workspace membership checks, rate limits, non-identifying payload stripping, strict Zod validation, and numerical grounding checks. Invoked only on explicit request; disabled in anonymous demo mode; falls back cleanly to deterministic analysis when unconfigured.
  - **Action plan & reduction goals** (`src/engine/goals.ts`, `src/features/actions/`): Saved conservation actions (`planned`, `in_progress`, `completed`) and reduction goals (`kwh`, `percent`, `cost_inr`) measured strictly against actual recorded bills (kept separate from simulated scenario estimates). Persisted in workspace-scoped `/sites/{siteId}/actions`, `/sites/{siteId}/goals`, and `/sites/{siteId}/recommendation_snapshots`.
  - **Reports, Learn, Privacy & i18n** (`src/engine/reports.ts`, `src/features/reports/`, `src/features/learn/`, `src/features/settings/PrivacyAndDataSection.tsx`, `src/i18n/`): Printable report view (`window.print()`), formula-safe CSV summary export, portable JSON workspace export, bilingual educational guide (`English` & `हिन्दी`), privacy disclosure, and owner-only typed-confirmation permanent workspace deletion.
- **P2 — Energy Atlas 1.0 UI/UX Refinement (M08)**: Strict Energy Atlas palette discipline, zero static pill badges, restrained compositor-only motion respecting `prefers-reduced-motion: reduce`, WCAG 2.2 AA semantics (skip link, landmarks, `>=44 px` primary touch targets), 5-destination primary sidebar + secondary links (`Learn`, `Settings`), compact fixed mobile bottom nav with `More` sheet, route-level `React.lazy()` splitting, and Vite manual chunking (`firebase`, `vendor`).
- **P3 — Production Hardening & Dual Deployment (WattWise v1.0 — M09, M10)**: Standardized `WattWise` branding across all screens and exports, SPA URL routing for direct links and refreshes, verified recursive workspace deletion with post-cleanup sweeps and honest partial-failure handling, hardened AI adapter (admin `AI_ALLOWED_HOSTS` allowlist, port-443 enforcement, DNS public-IP verification, manual redirect blocking, 256 KB upstream cap, optional distributed Upstash Redis rate limiting), restored `package-lock.json` (`0` audit vulnerabilities), and dual **Google Cloud Run** (`server.ts`) + **Vercel Serverless** (`api/index.ts`, `vercel.json`) compatibility. See [DEPLOYMENT.md](./DEPLOYMENT.md).
- **WattWise v1.1 — Energy Atlas 2.0**: Upgraded typography (`Fraunces` display, `Plus Jakarta Sans` UI, `IBM Plex Mono` data), refined translucent glass navigation (`Motion` for React with strict `prefers-reduced-motion` compliance), interactive Virtual Energy Laboratory schematics (`ApplianceVisualStage` + 24-hour operating cycle ring + `MultiApplianceFlowDiagram`), interactive bilingual Learn playgrounds (`Watts vs kWh` utility meter, billing-length normalization, progressive slab stack, grid carbon mix), Bars/Trend-line toggle & floating tooltips on usage charts, and hardened FreeModel OpenAI-compatible adapter configured for `claude-haiku-5.5` (idempotent `/chat/completions` normalization, strict exact-model verification without auto-substitution, `response_format` compatibility retry, and contextual `explain_audit` / `educational_concept` tasks).

## Firebase Setup & Console Configuration

1. Provision Firebase via AI Studio's native integration (generates public web config in `firebase-applet-config.json`).
2. **Google Sign-In** is enabled automatically by provisioning and uses `signInWithPopup`.
3. **Email/Password Sign-In**: Enable manually in **Firebase Console → Authentication → Sign-in method → Email/Password → Enable**. Because `firestore.rules` requires `request.auth.token.email_verified == true`, new email/password accounts receive a verification link before accessing Cloud Firestore workspaces.
4. **Authorized Domains**: Verify your development and shared preview hosts are listed under **Firebase Console → Authentication → Settings → Authorized domains**.
5. **Security Rules & Blueprint**:
   - `firebase-blueprint.json` — Entity schema intermediate representation synchronized with Zod (`src/lib/validation.ts`).
   - `firestore.rules` — Workspace-scoped RBAC rules (`owner`, `admin`, `member`, `viewer`) preventing unauthorized reads, ownership transfer, role escalation, synthetic demo writes, and un-atomic owner deletion.
   - `firestore.indexes.json` — Optional composite index reference (active queries use single-field equality + bounded `limit()` + client sorting so no manual index build is required to start).
   - `security_spec.md` — Security invariants, adversarial checklist, and server-side AI safeguards.
6. **Anonymous Demo Mode**: Always available without an account. Runs strictly as an **ephemeral in-memory preview** labeled as unsaved (resets on reload; never writes to Firestore or calls external AI).

## Optional Server-Side AI Configuration

All core calculations, anomaly detection, recommendations, goals, and reports work without an AI provider. To enable optional on-demand AI explanations for signed-in verified workspaces, configure these **server-side** environment variables (see `.env.example` — never expose keys in `VITE_*` variables):

- `AI_PROVIDER_TYPE`: `openai_compatible` or `anthropic_compatible`
- `AI_PROVIDER_ENDPOINT`: Public `https://` endpoint URL
- `AI_MODEL_ID`: Provider model identifier
- `AI_API_KEY`: Server-side provider API key
- `AI_TIMEOUT_MS`: Request timeout in ms (default `15000`, clamped `2000–60000`)
- `AI_MAX_REQUESTS_PER_MINUTE`: Per-user requests per minute (default `10`; workspace limit is `2×`)
- `AI_MAX_TOKENS`: Maximum response tokens (default `900`)

## Tech Stack

- React 18 + TypeScript + Vite 6 + Tailwind CSS
- Express 5 (`server.ts`) serving API routes + Vite middleware in dev / `dist/` in production
- Lucide React + lightweight responsive SVG charts
- Firebase Web SDK (`firebase` — Auth + Cloud Firestore)
- Zod + Papa Parse
- Vitest + ESLint (`@firebase/eslint-plugin-security-rules`)

## Scripts

```bash
npm run dev         # Start Express + Vite dev server on 0.0.0.0:3000 (via tsx)
npm run start       # Start production server on 0.0.0.0:3000
npm run test        # Run deterministic Vitest engine & adapter suite
npm run typecheck   # Run TypeScript strict checks
npm run lint        # Run TypeScript lint/check
npm run lint:rules  # Lint firestore.rules with @firebase/eslint-plugin-security-rules
npm run build       # Typecheck and build production bundle
npm run preview     # Preview production bundle on 0.0.0.0:3000
```
