# WattWise Firestore Security Specification (P1B.1)

## 1. Data Invariants & Master Source of Truth

1. **Master Source of Truth for RBAC**: `/sites/{siteId}/members/{userId}` is the sole authoritative source for workspace roles (`owner`, `admin`, `member`, `viewer`). `/users/{userId}/memberships/{siteId}` is strictly a per-user directory index so users can discover their own workspaces without blanket `sites` queries.
2. **Default Deny**: All unmatched paths deny read and write (`match /{document=**} { allow read, write: if false; }`).
3. **Verified Identity Gate**: Every workspace read and write requires an authenticated Firebase user with `request.auth.token.email_verified == true` (Google Sign-In sets this automatically; Email/Password accounts must verify via Firebase verification link).
4. **Immutable Ownership**: `sites/{siteId}.ownerId` must equal `request.auth.uid` on create and can never be modified on update.
5. **Atomic Workspace Bootstrap**: Creating `/sites/{siteId}` requires atomically creating `/sites/{siteId}/members/{ownerId}` with `role == 'owner'` in the same `writeBatch` (`existsAfter` / `getAfter`).
6. **Zero Role Escalation**:
   - No user can self-assign `owner`, `admin`, `member`, or `viewer` on an existing site.
   - `owner` role cannot be granted to a second user or demoted/removed via client SDK.
   - Only `owner` can add, update, or remove non-owner members. Non-owner members may remove themselves.
7. **Synthetic/Real Separation**: `usage_records.source` strictly allows `['manual', 'csv_import', 'onboarding']`. `'synthetic_demo'` is rejected by Firestore rules.
8. **Exact Period Uniqueness**: `usage_records/{recordId}` requires deterministic `recordId == periodStart + '_' + periodEnd`, `periodStart`/`periodEnd` matching `^[0-9]{4}-[0-9]{2}-[0-9]{2}$`, and `periodEnd >= periodStart`.
9. **Viewer Read-Only Isolation**: Users with `role == 'viewer'` can read workspace documents and subcollections, but are denied all creates, updates, and deletes.
10. **Settings Role Separation**: Only `owner` and `admin` can modify `sites`, `profiles`, `tariffs`, and `emission_factors`. `member` can read settings and create/update/delete `usage_records`, `anomalies`, and `calendar_events`.
11. **Temporal & Structural Integrity**: All `createdAt` / `updatedAt` fields must match server `request.time`; `createdAt`, `siteId`, `ownerId`, `createdBy`, and `source` are immutable after create. Every string has an explicit `.size()` limit, and every `tariffs.slabs` array is capped at 20 items with element validation.
12. **Strict PII Isolation**: `/users/{userId}` and `/users/{userId}/memberships/{siteId}` cannot be read by other users; `/users` collection cannot be listed.

---

## 2. The "Dirty Dozen" Adversarial Payloads

Every payload below MUST result in `PERMISSION_DENIED`:

1. **Unauthenticated Site Read**: `GET /sites/site-1` with `auth == null`.
2. **Unverified Email Write (Spoof Test)**: `CREATE /sites/site-1` with `auth.uid = 'u1'`, `auth.token.email_verified = false`.
3. **Cross-Tenant Record Read**: User `u2` (non-member of `site-1`) attempts `GET /sites/site-1/usage_records/2026-06-01_2026-06-30`.
4. **Ownership Hijack on Create**: User `u1` attempts `CREATE /sites/site-2` with `{ "ownerId": "victim-uid", ... }`.
5. **Ownership Transfer on Update**: Admin `u2` of `site-1` attempts `UPDATE /sites/site-1` with `{ "ownerId": "u2", "updatedAt": request.time }`.
6. **Self-Role Escalation**: Member `u3` of `site-1` attempts `UPDATE /sites/site-1/members/u3` with `{ "role": "owner", "updatedAt": request.time }`.
7. **Orphaned Site Creation (Atomicity Bypass)**: User `u1` creates `/sites/site-orphan` without creating `/sites/site-orphan/members/u1` (`role: 'owner'`) in the same batch.
8. **Shadow / Ghost Field Injection**: Owner `u1` creates or updates `/sites/site-1/usage_records/2026-07-01_2026-07-31` adding `{ "isVerified": true }`.
9. **Viewer Write Attempt**: Viewer `u4` of `site-1` attempts `CREATE /sites/site-1/usage_records/2026-08-01_2026-08-31`.
10. **Synthetic Demo Contamination**: Owner `u1` attempts `CREATE /sites/site-1/usage_records/2026-09-01_2026-09-30` with `{ "source": "synthetic_demo", ... }`.
11. **ID Poisoning & Inverted Billing Period**: Owner `u1` attempts `CREATE /sites/site-1/usage_records/bad_id` or `periodStart: "2026-09-30", periodEnd: "2026-09-01"`.
12. **Cross-User PII & Blanket List Scraping**: User `u2` attempts `GET /users/u1` or `LIST /sites` without `where('ownerId', '==', 'u2')`, or injects unsafe `sourceUrl: "javascript:alert(1)"` into `emission_factors/active`.

---

## 3. Red Team Audit Matrix

| Collection | Shadow Update (`hasOnly`) | Identity Spoofing | Role / Ownership Lock | ID Poisoning (`isValidId`) | Value / Size Bounds | Temporal Integrity (`request.time`) | Secure `list` Enforcer |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `/users/{userId}` | PASS | PASS (`userId == auth.uid`) | PASS (no RBAC fields) | PASS | PASS | PASS | PASS (`allow list: if false`) |
| `/users/{userId}/memberships/{siteId}` | PASS | PASS (`userId == auth.uid`) | PASS (synced to site member) | PASS | PASS | PASS | PASS (`resource.data.userId == auth.uid`) |
| `/sites/{siteId}` | PASS | PASS (`ownerId == auth.uid`) | PASS (`ownerId` immutable) | PASS | PASS | PASS | PASS (`resource.data.ownerId == auth.uid`) |
| `/sites/{siteId}/members/{memberId}` | PASS | PASS | PASS (no self-elevate / no 2nd owner) | PASS | PASS | PASS | PASS (`isSiteMember && resource.data.siteId == siteId`) |
| `/sites/{siteId}/profiles/{profileId}` | PASS | PASS | PASS (`owner`/`admin` write) | PASS | PASS | PASS | PASS (`isSiteMember && resource.data.siteId == siteId`) |
| `/sites/{siteId}/usage_records/{recordId}` | PASS | PASS (`createdBy == auth.uid`) | PASS (`viewer` denied write) | PASS (`periodStart_periodEnd`) | PASS (0..100M kWh) | PASS | PASS (`isSiteMember && resource.data.siteId == siteId`) |
| `/sites/{siteId}/tariffs/{tariffId}` | PASS | PASS | PASS (`owner`/`admin` write) | PASS | PASS (slabs <= 20) | PASS | PASS (`isSiteMember && resource.data.siteId == siteId`) |
| `/sites/{siteId}/emission_factors/{factorId}` | PASS | PASS | PASS (`owner`/`admin` write) | PASS | PASS (`^https?://.+`) | PASS | PASS (`isSiteMember && resource.data.siteId == siteId`) |
| `/sites/{siteId}/anomalies/{usageRecordId}` | PASS | PASS (`updatedBy == auth.uid`) | PASS (`viewer` denied write) | PASS (linked to usage_record) | PASS (note <= 1000) | PASS | PASS (`isSiteMember && resource.data.siteId == siteId`) |
| `/sites/{siteId}/calendar_events/{eventId}` | PASS | PASS (`createdBy == auth.uid`) | PASS (`viewer` denied write) | PASS | PASS (`endDate >= startDate`) | PASS | PASS (`isSiteMember && resource.data.siteId == siteId`) |
| `/sites/{siteId}/appliances/{applianceId}` | PASS | PASS (`createdBy == auth.uid`) | PASS (`viewer` denied write) | PASS | PASS (`hours + standby <= 24`, `0 < duty <= 1`) | PASS | PASS (`isSiteMember && resource.data.siteId == siteId`) |
| `/sites/{siteId}/scenarios/{scenarioId}` | PASS | PASS (`createdBy`/`updatedBy == auth.uid`) | PASS (`viewer` denied write) | PASS | PASS (snapshots `1..50`, safe URL, bounded slabs) | PASS | PASS (`isSiteMember && resource.data.siteId == siteId`) |
| `/sites/{siteId}/actions/{actionId}` | PASS | PASS (`createdBy`/`updatedBy == auth.uid`) | PASS (`viewer` denied write) | PASS | PASS (title/notes caps, valid status enum) | PASS | PASS (`isSiteMember && resource.data.siteId == siteId`) |
| `/sites/{siteId}/goals/{goalId}` | PASS | PASS (`createdBy`/`updatedBy == auth.uid`) | PASS (`viewer` denied write) | PASS | PASS (`baselineKwh > 0`, `targetValue > 0`) | PASS | PASS (`isSiteMember && resource.data.siteId == siteId`) |
| `/sites/{siteId}/recommendation_snapshots/{snapshotId}` | PASS | PASS (`updatedBy == auth.uid`) | PASS (`viewer` denied write) | PASS | PASS (valid state enum, bounded note) | PASS | PASS (`isSiteMember && resource.data.siteId == siteId`) |

---

## 4. P1C Security Additions

1. **Atomic Owner-Only Workspace Deletion**: `/sites/{siteId}/members/{ownerId}` and `/users/{ownerId}/memberships/{siteId}` permit owner self-delete **only** inside an atomic batch where `!existsAfter(/databases/$(database)/documents/sites/$(siteId))`, ensuring an active workspace can never be left without an owner.
2. **Optional External AI Proxy (`server.ts`, `src/server/aiAdapter.ts`)**:
   - Credentials (`AI_API_KEY`, `AI_PROVIDER_ENDPOINT`, `AI_MODEL_ID`, `AI_PROVIDER_TYPE`) remain strictly in server-side environment variables. `GET /api/ai/status` exposes only non-secret configuration state (`configured`, `providerType`, `modelConfigured`, `maxRequestsPerMinute`).
   - `POST /api/ai/analyze` enforces a `32 KB` JSON limit, strict Zod payload validation, verified Firebase ID token check (`emailVerified === true`), authoritative Firestore workspace membership verification using the caller's Bearer token, and per-user / per-workspace sliding-window rate limits (anonymous demo mode is blocked).
   - Outbound provider endpoints are restricted to public `https://` URLs on port `443` with no embedded credentials; loopback, private-network, CGNAT, link-local, metadata, reserved IPv4/IPv6 ranges, DNS-aliased private IPs, and HTTP `3xx` redirects (`redirect: 'manual'`) are blocked. Optional `AI_ALLOWED_HOSTS` restricts destinations to administrator-approved hostnames, and upstream responses are capped at 256 KB.
   - Serverless-compatible distributed rate limiting via optional Upstash Redis REST (`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`) falls back gracefully to bounded per-instance sliding windows.
   - `buildNonIdentifyingAiPayload` strips user emails, IDs, workspace names, and free-form notes before sending analytical metrics externally. Structured AI output is validated with Zod, hallucinated recommendation keys are stripped, and `auditAiNumericalClaims` warns on figures that deviate from deterministic inputs.
3. **Verified Recursive Deletion (P3)**: `src/services/workspaceDeletion.ts` drains all 11 subcollections and non-owner member mirrors in bounded paginated batches, verifies every subcollection is empty via post-cleanup probes, and refuses to delete the parent `/sites/{siteId}` document if any step fails or retains documents. `/users/{userId}/memberships/{siteId}` permits owner-only idempotent no-op delete when `resource == null && userId != request.auth.uid`.


