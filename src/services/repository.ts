import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { createIllustrativeEmissionFactor } from '../engine/carbon';
import {
  createIllustrativeFlatTariff,
  ILLUSTRATIVE_PROGRESSIVE_SLABS,
} from '../engine/tariff';
import { db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import {
  runVerifiedWorkspaceCleanup,
  WorkspaceDeletionIncompleteError,
  type WorkspaceDeletionReport,
} from './workspaceDeletion';
import { BLUEPRINT_LIMITS } from '../lib/validation';
import type {
  AnomalyEvaluation,
  AnomalyReviewRecord,
  AnomalyReviewStatus,
  ApplianceCategory,
  ApplianceItem,
  ApplianceItemInput,
  AuditorScenario,
  AuditorScenarioInput,
  CalendarEvent,
  ConservationAction,
  ConservationActionInput,
  ConservationActionStatus,
  EmissionFactor,
  GoalMetricType,
  MemberRole,
  RecommendationCategory,
  RecommendationDifficulty,
  RecommendationReviewState,
  RecommendationStateRecord,
  ReductionGoal,
  ReductionGoalInput,
  ScenarioApplianceSnapshot,
  ScenarioCostMethod,
  ScenarioEmissionFactorSnapshot,
  ScenarioSummarySnapshot,
  ScenarioTariffSnapshot,
  ScenarioWorkspaceBaselineSnapshot,
  Site,
  SiteProfile,
  TariffConfig,
  TariffSlab,
  UsageRecord,
  UsageRecordInput,
  WorkspaceBundle,
  WorkspaceMode,
} from '../types/energy';

const MAX_SITES_PER_QUERY = 50;
const MAX_USAGE_RECORDS_PER_QUERY = 500;
const MAX_ANOMALIES_PER_QUERY = 500;
const MAX_EVENTS_PER_QUERY = 200;
const MAX_APPLIANCES_PER_QUERY = 100;
const MAX_SCENARIOS_PER_QUERY = 100;
const MAX_ACTIONS_PER_QUERY = 100;
const MAX_GOALS_PER_QUERY = 50;
const MAX_REC_STATES_PER_QUERY = 100;
const MAX_SCENARIO_APPLIANCE_SNAPSHOTS = 50;
const CSV_WRITE_BATCH_CHUNK_SIZE = 200;

function requireDb(): Firestore {
  if (!db) {
    throw new Error(
      'Firebase is not configured. Complete Firebase setup to save workspace data.'
    );
  }
  return db;
}

function generateDocId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

function generateSiteId(): string {
  return generateDocId('site');
}

function sanitizeIdentifier(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned.length > 0 ? cleaned : generateDocId(fallbackPrefix);
}

function sanitizePresetKey(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = raw.trim();
  if (!cleaned) return null;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Deterministic usage record document ID matching firestore.rules invariant:
 * recordId == periodStart + '_' + periodEnd
 */
export function makeUsageRecordId(periodStart: string, periodEnd: string): string {
  return `${periodStart.trim()}_${periodEnd.trim()}`;
}

function timestampToIso(value: unknown, fallback?: string): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate?: unknown }).toDate === 'function'
  ) {
    try {
      return (value as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return fallback ?? new Date().toISOString();
    }
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return fallback ?? new Date().toISOString();
}

function sanitizeNullableText(value: string | null | undefined, maxLen: number): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function sanitizeRequiredText(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

function clampFinite(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    throw new Error('Numeric input must be a finite number.');
  }
  if (value < min || value > max) {
    throw new Error(`Numeric value must be between ${min} and ${max}.`);
  }
  return value;
}

function mapUsageDoc(id: string, data: Record<string, unknown>): UsageRecord {
  const nowIso = new Date().toISOString();
  return {
    id,
    siteId: String(data.siteId),
    periodStart: String(data.periodStart),
    periodEnd: String(data.periodEnd),
    consumptionKwh: Number(data.consumptionKwh),
    actualCostInr: data.actualCostInr === null || data.actualCostInr === undefined
      ? null
      : Number(data.actualCostInr),
    source: data.source as 'manual' | 'csv_import' | 'onboarding',
    notes: typeof data.notes === 'string' ? data.notes : null,
    isSynthetic: false,
    createdAt: timestampToIso(data.createdAt, nowIso),
    updatedAt: timestampToIso(data.updatedAt, nowIso),
  };
}

function normalizeSlabsForWrite(slabs: TariffSlab[]): Array<{
  slabOrder: number;
  minKwh: number;
  maxKwh: number | null;
  ratePerKwh: number;
}> {
  return slabs.slice(0, BLUEPRINT_LIMITS.maxTariffSlabs).map((slab, idx) => ({
    slabOrder: idx,
    minKwh: clampFinite(Number(slab.minKwh), 0, BLUEPRINT_LIMITS.maxConsumptionKwh),
    maxKwh:
      slab.maxKwh === null
        ? null
        : clampFinite(Number(slab.maxKwh), 0.000001, BLUEPRINT_LIMITS.maxConsumptionKwh),
    ratePerKwh: clampFinite(Number(slab.ratePerKwh), 0, BLUEPRINT_LIMITS.maxRatePerKwh),
  }));
}

/**
 * Ensures the minimal private user profile document exists under /users/{uid}.
 * Performs zero writes when the document already exists to conserve quota.
 */
export async function ensureUserProfile(uid: string, displayName: string | null): Promise<void> {
  const firestore = requireDb();
  const path = `users/${uid}`;
  const userRef = doc(firestore, 'users', uid);

  let exists = false;
  try {
    const snap = await getDoc(userRef);
    exists = snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (exists) return;

  try {
    await setDoc(userRef, {
      userId: uid,
      displayName: sanitizeNullableText(displayName, BLUEPRINT_LIMITS.displayNameMaxLength),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Discovers workspaces belonging to the authenticated user via their private
 * /users/{uid}/memberships directory index, then verifies authoritative site
 * metadata and RBAC role directly from /sites/{siteId} and /sites/{siteId}/members/{uid}.
 */
export async function fetchUserSites(uid: string): Promise<Site[]> {
  const firestore = requireDb();
  const membershipsPath = `users/${uid}/memberships`;

  let siteIds: string[] = [];
  try {
    const q = query(
      collection(firestore, 'users', uid, 'memberships'),
      where('userId', '==', uid),
      limit(MAX_SITES_PER_QUERY)
    );
    const snap = await getDocs(q);
    siteIds = snap.docs.map((d) => String(d.data().siteId ?? d.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, membershipsPath);
  }

  // Fallback discovery for owned sites if a directory pointer is missing
  if (siteIds.length === 0) {
    try {
      const ownedQuery = query(
        collection(firestore, 'sites'),
        where('ownerId', '==', uid),
        limit(MAX_SITES_PER_QUERY)
      );
      const ownedSnap = await getDocs(ownedQuery);
      siteIds = ownedSnap.docs.map((d) => d.id);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'sites');
    }
  }

  if (siteIds.length === 0) return [];

  const uniqueIds = Array.from(new Set(siteIds));
  const resolvedSites = await Promise.all(
    uniqueIds.map(async (siteId): Promise<Site | null> => {
      const sitePath = `sites/${siteId}`;
      const memberPath = `sites/${siteId}/members/${uid}`;
      try {
        const [siteSnap, memberSnap] = await Promise.all([
          getDoc(doc(firestore, 'sites', siteId)),
          getDoc(doc(firestore, 'sites', siteId, 'members', uid)),
        ]);
        if (!siteSnap.exists() || !memberSnap.exists()) {
          return null;
        }
        const rawSite = siteSnap.data();
        const rawMember = memberSnap.data();
        const nowIso = new Date().toISOString();
        return {
          id: siteSnap.id,
          ownerId: String(rawSite.ownerId),
          name: String(rawSite.name),
          siteType: rawSite.siteType as WorkspaceMode,
          currencyCode: String(rawSite.currencyCode ?? 'INR'),
          defaultRatePerKwh: Number(rawSite.defaultRatePerKwh),
          role: rawMember.role as MemberRole,
          createdAt: timestampToIso(rawSite.createdAt, nowIso),
          updatedAt: timestampToIso(rawSite.updatedAt, nowIso),
        };
      } catch (error) {
        // Ignore stale pointers whose access was revoked only if another error isn't quota/offline
        const msg = error instanceof Error ? error.message.toLowerCase() : '';
        if (msg.includes('permission') || msg.includes('insufficient')) {
          return null;
        }
        handleFirestoreError(error, OperationType.GET, `${sitePath} | ${memberPath}`);
      }
    })
  );

  return resolvedSites
    .filter((site): site is Site => site !== null)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Loads the complete active workspace bundle using bounded single-field queries
 * (no composite indexes required) and deterministic client-side sorting.
 */
export async function fetchWorkspaceBundle(site: Site): Promise<WorkspaceBundle> {
  const firestore = requireDb();

  const profilePath = `sites/${site.id}/profiles/default`;
  const recordsPath = `sites/${site.id}/usage_records`;
  const tariffPath = `sites/${site.id}/tariffs/active`;
  const efPath = `sites/${site.id}/emission_factors/active`;
  const anomaliesPath = `sites/${site.id}/anomalies`;
  const eventsPath = `sites/${site.id}/calendar_events`;
  const appliancesPath = `sites/${site.id}/appliances`;
  const scenariosPath = `sites/${site.id}/scenarios`;
  const actionsPath = `sites/${site.id}/actions`;
  const goalsPath = `sites/${site.id}/goals`;
  const recStatesPath = `sites/${site.id}/recommendation_snapshots`;

  const [
    profileSnap,
    recordsSnap,
    tariffSnap,
    efSnap,
    anomaliesSnap,
    eventsSnap,
    appliancesSnap,
    scenariosSnap,
    actionsSnap,
    goalsSnap,
    recStatesSnap,
  ] = await Promise.all([
    getDoc(doc(firestore, 'sites', site.id, 'profiles', 'default')).catch((err) =>
      handleFirestoreError(err, OperationType.GET, profilePath)
    ),
    getDocs(
      query(
        collection(firestore, 'sites', site.id, 'usage_records'),
        where('siteId', '==', site.id),
        limit(MAX_USAGE_RECORDS_PER_QUERY)
      )
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, recordsPath)),
    getDoc(doc(firestore, 'sites', site.id, 'tariffs', 'active')).catch((err) =>
      handleFirestoreError(err, OperationType.GET, tariffPath)
    ),
    getDoc(doc(firestore, 'sites', site.id, 'emission_factors', 'active')).catch((err) =>
      handleFirestoreError(err, OperationType.GET, efPath)
    ),
    getDocs(
      query(
        collection(firestore, 'sites', site.id, 'anomalies'),
        where('siteId', '==', site.id),
        limit(MAX_ANOMALIES_PER_QUERY)
      )
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, anomaliesPath)),
    getDocs(
      query(
        collection(firestore, 'sites', site.id, 'calendar_events'),
        where('siteId', '==', site.id),
        limit(MAX_EVENTS_PER_QUERY)
      )
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, eventsPath)),
    getDocs(
      query(
        collection(firestore, 'sites', site.id, 'appliances'),
        where('siteId', '==', site.id),
        limit(MAX_APPLIANCES_PER_QUERY)
      )
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, appliancesPath)),
    getDocs(
      query(
        collection(firestore, 'sites', site.id, 'scenarios'),
        where('siteId', '==', site.id),
        limit(MAX_SCENARIOS_PER_QUERY)
      )
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, scenariosPath)),
    getDocs(
      query(
        collection(firestore, 'sites', site.id, 'actions'),
        where('siteId', '==', site.id),
        limit(MAX_ACTIONS_PER_QUERY)
      )
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, actionsPath)),
    getDocs(
      query(
        collection(firestore, 'sites', site.id, 'goals'),
        where('siteId', '==', site.id),
        limit(MAX_GOALS_PER_QUERY)
      )
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, goalsPath)),
    getDocs(
      query(
        collection(firestore, 'sites', site.id, 'recommendation_snapshots'),
        where('siteId', '==', site.id),
        limit(MAX_REC_STATES_PER_QUERY)
      )
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, recStatesPath)),
  ]);

  const profile: SiteProfile = profileSnap.exists()
    ? {
        id: profileSnap.id,
        siteId: String(profileSnap.data().siteId ?? site.id),
        operatingDaysPerWeek:
          profileSnap.data().operatingDaysPerWeek === null ||
          profileSnap.data().operatingDaysPerWeek === undefined
            ? null
            : Number(profileSnap.data().operatingDaysPerWeek),
        scheduleNotes:
          typeof profileSnap.data().scheduleNotes === 'string'
            ? (profileSnap.data().scheduleNotes as string)
            : null,
        holidayNotes:
          typeof profileSnap.data().holidayNotes === 'string'
            ? (profileSnap.data().holidayNotes as string)
            : null,
        updatedAt: timestampToIso(profileSnap.data().updatedAt, site.updatedAt),
      }
    : {
        id: 'default',
        siteId: site.id,
        operatingDaysPerWeek: site.siteType === 'school' ? 5 : 7,
        scheduleNotes: null,
        holidayNotes: null,
        updatedAt: site.updatedAt,
      };

  const records = recordsSnap.docs
    .map((d) => mapUsageDoc(d.id, d.data()))
    .sort((a, b) => a.periodStart.localeCompare(b.periodStart) || a.periodEnd.localeCompare(b.periodEnd));

  let tariff: TariffConfig = createIllustrativeFlatTariff(site.id, site.defaultRatePerKwh, 0);
  if (tariffSnap.exists()) {
    const rawTariff = tariffSnap.data();
    const rawSlabs = Array.isArray(rawTariff.slabs)
      ? (rawTariff.slabs as Array<Record<string, unknown>>)
      : [];

    const mappedSlabs: TariffSlab[] =
      rawSlabs.length > 0
        ? rawSlabs
            .map((s, idx) => ({
              id: `slab-${idx}`,
              slabOrder: Number(s.slabOrder ?? idx),
              minKwh: Number(s.minKwh),
              maxKwh: s.maxKwh === null || s.maxKwh === undefined ? null : Number(s.maxKwh),
              ratePerKwh: Number(s.ratePerKwh),
            }))
            .sort((a, b) => a.slabOrder - b.slabOrder)
        : ILLUSTRATIVE_PROGRESSIVE_SLABS.map((s) => ({ ...s }));

    tariff = {
      id: tariffSnap.id,
      siteId: String(rawTariff.siteId ?? site.id),
      name: String(rawTariff.name),
      tariffType: rawTariff.tariffType as 'flat' | 'progressive_slab',
      flatRatePerKwh: Number(rawTariff.flatRatePerKwh),
      fixedChargeInr: Number(rawTariff.fixedChargeInr),
      isActive: Boolean(rawTariff.isActive),
      isIllustrative: Boolean(rawTariff.isIllustrative),
      notes: typeof rawTariff.notes === 'string' ? rawTariff.notes : null,
      slabs: mappedSlabs,
      updatedAt: timestampToIso(rawTariff.updatedAt, site.updatedAt),
    };
  }

  let emissionFactor: EmissionFactor = createIllustrativeEmissionFactor(site.id);
  if (efSnap.exists()) {
    const rawEf = efSnap.data();
    emissionFactor = {
      id: efSnap.id,
      siteId: String(rawEf.siteId ?? site.id),
      valueKgCo2ePerKwh: Number(rawEf.valueKgCo2ePerKwh),
      unit: String(rawEf.unit),
      region: String(rawEf.region),
      referenceYear: Number(rawEf.referenceYear),
      sourceName: String(rawEf.sourceName),
      sourceUrl: typeof rawEf.sourceUrl === 'string' ? rawEf.sourceUrl : null,
      provenanceStatus: rawEf.provenanceStatus as 'illustrative' | 'sourced',
      isActive: Boolean(rawEf.isActive),
      updatedAt: timestampToIso(rawEf.updatedAt, site.updatedAt),
    };
  }

  const anomalyReviews: Record<string, AnomalyReviewRecord> = {};
  for (const d of anomaliesSnap.docs) {
    const raw = d.data();
    const usageRecordId = String(raw.usageRecordId ?? d.id);
    anomalyReviews[usageRecordId] = {
      id: d.id,
      siteId: String(raw.siteId ?? site.id),
      usageRecordId,
      status: raw.status as AnomalyReviewStatus,
      userNote: typeof raw.userNote === 'string' ? raw.userNote : null,
      updatedAt: timestampToIso(raw.updatedAt, site.updatedAt),
    };
  }

  const calendarEvents: CalendarEvent[] = eventsSnap.docs
    .map((d) => {
      const raw = d.data();
      return {
        id: d.id,
        siteId: String(raw.siteId ?? site.id),
        title: String(raw.title),
        eventType: raw.eventType as CalendarEvent['eventType'],
        startDate: String(raw.startDate),
        endDate: String(raw.endDate),
        notes: typeof raw.notes === 'string' ? raw.notes : null,
      };
    })
    .sort((a, b) => b.startDate.localeCompare(a.startDate));

  const appliances: ApplianceItem[] = appliancesSnap.docs
    .map((d) => mapApplianceDoc(d.id, site.id, d.data()))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.name.localeCompare(b.name));

  const scenarios: AuditorScenario[] = scenariosSnap.docs
    .map((d) => mapScenarioDoc(d.id, site.id, d.data()))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name));

  const actions: ConservationAction[] = actionsSnap.docs
    .map((d) => mapActionDoc(d.id, site.id, d.data()))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title));

  const goals: ReductionGoal[] = goalsSnap.docs
    .map((d) => mapGoalDoc(d.id, site.id, d.data()))
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate) || a.title.localeCompare(b.title));

  const recommendationStates: Record<string, RecommendationStateRecord> = {};
  for (const d of recStatesSnap.docs) {
    const raw = d.data();
    const recKey = String(raw.recommendationKey ?? d.id);
    recommendationStates[recKey] = {
      id: d.id,
      siteId: String(raw.siteId ?? site.id),
      recommendationKey: recKey,
      state: (raw.state as RecommendationReviewState) ?? 'active',
      updatedAt: timestampToIso(raw.updatedAt, site.updatedAt),
    };
  }

  return {
    site,
    profile,
    records,
    tariff,
    emissionFactor,
    calendarEvents,
    anomalyReviews,
    appliances,
    scenarios,
    actions,
    goals,
    recommendationStates,
    isSyntheticDemo: false,
  };
}

/**
 * Atomically provisions a new workspace, owner RBAC membership, user directory pointer,
 * operating schedule profile, default illustrative tariff, default illustrative emission factor,
 * and optional initial onboarding usage record in a single Firestore writeBatch.
 *
 * Synthetic demonstration records are NEVER copied into real workspaces.
 */
export async function createSiteWithOwner(
  params: {
    name: string;
    siteType: WorkspaceMode;
    defaultRatePerKwh: number;
    operatingDaysPerWeek: number | null;
    scheduleNotes: string | null;
    holidayNotes: string | null;
    initialRecord?: UsageRecordInput | null;
  },
  uid: string
): Promise<string> {
  const firestore = requireDb();
  const siteId = generateSiteId();
  const cleanName = sanitizeRequiredText(params.name, BLUEPRINT_LIMITS.workspaceNameMaxLength);
  const cleanRate = clampFinite(params.defaultRatePerKwh, 0, BLUEPRINT_LIMITS.maxRatePerKwh);
  const cleanDays =
    params.operatingDaysPerWeek === null
      ? null
      : Math.trunc(clampFinite(params.operatingDaysPerWeek, 1, 7));

  const defaultTariff = createIllustrativeFlatTariff(siteId, cleanRate, 0);
  const defaultEf = createIllustrativeEmissionFactor(siteId);
  const now = serverTimestamp();

  const batch = writeBatch(firestore);

  batch.set(doc(firestore, 'sites', siteId), {
    ownerId: uid,
    name: cleanName,
    siteType: params.siteType,
    currencyCode: 'INR',
    defaultRatePerKwh: cleanRate,
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(firestore, 'sites', siteId, 'members', uid), {
    siteId,
    userId: uid,
    role: 'owner',
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(firestore, 'users', uid, 'memberships', siteId), {
    userId: uid,
    siteId,
    role: 'owner',
    siteName: cleanName,
    siteType: params.siteType,
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(firestore, 'sites', siteId, 'profiles', 'default'), {
    siteId,
    operatingDaysPerWeek: cleanDays,
    scheduleNotes: sanitizeNullableText(params.scheduleNotes, BLUEPRINT_LIMITS.notesMaxLength),
    holidayNotes: sanitizeNullableText(params.holidayNotes, BLUEPRINT_LIMITS.notesMaxLength),
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(firestore, 'sites', siteId, 'tariffs', 'active'), {
    siteId,
    name: sanitizeRequiredText(defaultTariff.name, BLUEPRINT_LIMITS.tariffNameMaxLength),
    tariffType: 'flat',
    flatRatePerKwh: cleanRate,
    fixedChargeInr: 0,
    isActive: true,
    isIllustrative: true,
    notes: sanitizeNullableText(defaultTariff.notes, BLUEPRINT_LIMITS.notesMaxLength),
    slabs: [],
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(firestore, 'sites', siteId, 'emission_factors', 'active'), {
    siteId,
    valueKgCo2ePerKwh: defaultEf.valueKgCo2ePerKwh,
    unit: sanitizeRequiredText(defaultEf.unit, BLUEPRINT_LIMITS.unitMaxLength),
    region: sanitizeRequiredText(defaultEf.region, BLUEPRINT_LIMITS.regionMaxLength),
    referenceYear: defaultEf.referenceYear,
    sourceName: sanitizeRequiredText(defaultEf.sourceName, BLUEPRINT_LIMITS.sourceNameMaxLength),
    sourceUrl: defaultEf.sourceUrl,
    provenanceStatus: 'illustrative',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });

  if (params.initialRecord) {
    const recId = makeUsageRecordId(
      params.initialRecord.periodStart,
      params.initialRecord.periodEnd
    );
    batch.set(doc(firestore, 'sites', siteId, 'usage_records', recId), {
      siteId,
      periodStart: params.initialRecord.periodStart.trim(),
      periodEnd: params.initialRecord.periodEnd.trim(),
      consumptionKwh: clampFinite(
        params.initialRecord.consumptionKwh,
        0,
        BLUEPRINT_LIMITS.maxConsumptionKwh
      ),
      actualCostInr:
        params.initialRecord.actualCostInr === null
          ? null
          : clampFinite(
              params.initialRecord.actualCostInr,
              0,
              BLUEPRINT_LIMITS.maxActualCostInr
            ),
      source: 'onboarding',
      notes: sanitizeNullableText(params.initialRecord.notes, BLUEPRINT_LIMITS.notesMaxLength),
      createdBy: uid,
      createdAt: now,
      updatedAt: now,
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `sites/${siteId}`);
  }

  return siteId;
}

/**
 * Inserts a single billing-period record atomically using a transaction
 * to guarantee no overwrite of an existing exact billing period.
 */
export async function insertUsageRecord(
  siteId: string,
  input: UsageRecordInput,
  uid: string
): Promise<UsageRecord> {
  const firestore = requireDb();
  const periodStart = input.periodStart.trim();
  const periodEnd = input.periodEnd.trim();
  const recordId = makeUsageRecordId(periodStart, periodEnd);
  const path = `sites/${siteId}/usage_records/${recordId}`;
  const recRef = doc(firestore, 'sites', siteId, 'usage_records', recordId);

  const cleanKwh = clampFinite(input.consumptionKwh, 0, BLUEPRINT_LIMITS.maxConsumptionKwh);
  const cleanCost =
    input.actualCostInr === null
      ? null
      : clampFinite(input.actualCostInr, 0, BLUEPRINT_LIMITS.maxActualCostInr);
  const cleanNotes = sanitizeNullableText(input.notes, BLUEPRINT_LIMITS.notesMaxLength);
  const source: 'manual' | 'csv_import' | 'onboarding' = input.source ?? 'manual';

  try {
    await runTransaction(firestore, async (tx) => {
      const existingSnap = await tx.get(recRef);
      if (existingSnap.exists()) {
        throw new Error('DUPLICATE_BILLING_PERIOD');
      }
      const now = serverTimestamp();
      tx.set(recRef, {
        siteId,
        periodStart,
        periodEnd,
        consumptionKwh: cleanKwh,
        actualCostInr: cleanCost,
        source,
        notes: cleanNotes,
        createdBy: uid,
        createdAt: now,
        updatedAt: now,
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'DUPLICATE_BILLING_PERIOD') {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  const nowIso = new Date().toISOString();
  return {
    id: recordId,
    siteId,
    periodStart,
    periodEnd,
    consumptionKwh: cleanKwh,
    actualCostInr: cleanCost,
    source,
    notes: cleanNotes,
    isSynthetic: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Inserts validated CSV records in chunked atomic writeBatches (<= 200 docs per batch).
 * Firestore rules independently reject overwrites if an exact period already exists
 * because createdAt == existing().createdAt fails against serverTimestamp().
 */
export async function insertUsageRecordsBatch(
  siteId: string,
  inputs: UsageRecordInput[],
  uid: string
): Promise<UsageRecord[]> {
  if (inputs.length === 0) return [];
  const firestore = requireDb();
  const basePath = `sites/${siteId}/usage_records`;

  // Defensive duplicate check within payload
  const seenIds = new Set<string>();
  const prepared = inputs.map((input) => {
    const periodStart = input.periodStart.trim();
    const periodEnd = input.periodEnd.trim();
    const id = makeUsageRecordId(periodStart, periodEnd);
    if (seenIds.has(id)) {
      throw new Error('DUPLICATE_BILLING_PERIOD');
    }
    seenIds.add(id);
    return {
      id,
      periodStart,
      periodEnd,
      consumptionKwh: clampFinite(input.consumptionKwh, 0, BLUEPRINT_LIMITS.maxConsumptionKwh),
      actualCostInr:
        input.actualCostInr === null
          ? null
          : clampFinite(input.actualCostInr, 0, BLUEPRINT_LIMITS.maxActualCostInr),
      source: (input.source ?? 'csv_import') as 'manual' | 'csv_import' | 'onboarding',
      notes: sanitizeNullableText(input.notes, BLUEPRINT_LIMITS.notesMaxLength),
    };
  });

  // Check against current server records before starting batch commits
  try {
    const existingSnap = await getDocs(
      query(
        collection(firestore, 'sites', siteId, 'usage_records'),
        where('siteId', '==', siteId),
        limit(MAX_USAGE_RECORDS_PER_QUERY)
      )
    );
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));
    for (const item of prepared) {
      if (existingIds.has(item.id)) {
        throw new Error('DUPLICATE_BILLING_PERIOD');
      }
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'DUPLICATE_BILLING_PERIOD') {
      throw error;
    }
    handleFirestoreError(error, OperationType.LIST, basePath);
  }

  for (let i = 0; i < prepared.length; i += CSV_WRITE_BATCH_CHUNK_SIZE) {
    const chunk = prepared.slice(i, i + CSV_WRITE_BATCH_CHUNK_SIZE);
    const batch = writeBatch(firestore);
    const now = serverTimestamp();

    for (const item of chunk) {
      batch.set(doc(firestore, 'sites', siteId, 'usage_records', item.id), {
        siteId,
        periodStart: item.periodStart,
        periodEnd: item.periodEnd,
        consumptionKwh: item.consumptionKwh,
        actualCostInr: item.actualCostInr,
        source: item.source,
        notes: item.notes,
        createdBy: uid,
        createdAt: now,
        updatedAt: now,
      });
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, basePath);
    }
  }

  const nowIso = new Date().toISOString();
  return prepared.map((item) => ({
    id: item.id,
    siteId,
    periodStart: item.periodStart,
    periodEnd: item.periodEnd,
    consumptionKwh: item.consumptionKwh,
    actualCostInr: item.actualCostInr,
    source: item.source,
    notes: item.notes,
    isSynthetic: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));
}

/**
 * Updates an existing usage record. When billing dates are unchanged, performs a targeted
 * updateDoc; when dates change, atomically moves the document (and any linked anomaly review)
 * to the new deterministic '{periodStart}_{periodEnd}' ID inside a transaction.
 */
export async function updateUsageRecord(
  siteId: string,
  existingRecord: UsageRecord,
  input: UsageRecordInput,
  uid: string
): Promise<{ record: UsageRecord; migratedReview: AnomalyReviewRecord | null; oldId: string }> {
  const firestore = requireDb();
  const nextStart = input.periodStart.trim();
  const nextEnd = input.periodEnd.trim();
  const oldId = existingRecord.id;
  const newId = makeUsageRecordId(nextStart, nextEnd);

  const cleanKwh = clampFinite(input.consumptionKwh, 0, BLUEPRINT_LIMITS.maxConsumptionKwh);
  const cleanCost =
    input.actualCostInr === null
      ? null
      : clampFinite(input.actualCostInr, 0, BLUEPRINT_LIMITS.maxActualCostInr);
  const cleanNotes = sanitizeNullableText(input.notes, BLUEPRINT_LIMITS.notesMaxLength);
  const nowIso = new Date().toISOString();

  if (oldId === newId) {
    const path = `sites/${siteId}/usage_records/${oldId}`;
    try {
      await updateDoc(doc(firestore, 'sites', siteId, 'usage_records', oldId), {
        consumptionKwh: cleanKwh,
        actualCostInr: cleanCost,
        notes: cleanNotes,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }

    return {
      oldId,
      migratedReview: null,
      record: {
        ...existingRecord,
        consumptionKwh: cleanKwh,
        actualCostInr: cleanCost,
        notes: cleanNotes,
        updatedAt: nowIso,
      },
    };
  }

  // Date range changed: move atomically to the new deterministic period document ID
  const oldRef = doc(firestore, 'sites', siteId, 'usage_records', oldId);
  const newRef = doc(firestore, 'sites', siteId, 'usage_records', newId);
  const oldAnomRef = doc(firestore, 'sites', siteId, 'anomalies', oldId);
  const newAnomRef = doc(firestore, 'sites', siteId, 'anomalies', newId);

  let migratedReview: AnomalyReviewRecord | null = null;
  const preservedSource: 'manual' | 'csv_import' | 'onboarding' =
    existingRecord.source === 'synthetic_demo' ? 'manual' : existingRecord.source;

  try {
    await runTransaction(firestore, async (tx) => {
      const [newSnap, oldAnomSnap] = await Promise.all([tx.get(newRef), tx.get(oldAnomRef)]);
      if (newSnap.exists()) {
        throw new Error('DUPLICATE_BILLING_PERIOD');
      }

      const now = serverTimestamp();
      tx.set(newRef, {
        siteId,
        periodStart: nextStart,
        periodEnd: nextEnd,
        consumptionKwh: cleanKwh,
        actualCostInr: cleanCost,
        source: preservedSource,
        notes: cleanNotes,
        createdBy: uid,
        createdAt: now,
        updatedAt: now,
      });
      tx.delete(oldRef);

      if (oldAnomSnap.exists()) {
        const rawAnom = oldAnomSnap.data();
        tx.set(newAnomRef, {
          siteId,
          usageRecordId: newId,
          classification: rawAnom.classification,
          baselineMedianDailyKwh: rawAnom.baselineMedianDailyKwh ?? null,
          baselineMadDailyKwh: rawAnom.baselineMadDailyKwh ?? null,
          deviationPercent: rawAnom.deviationPercent ?? null,
          modifiedZScore: rawAnom.modifiedZScore ?? null,
          comparableCount: Number(rawAnom.comparableCount ?? 0),
          status: rawAnom.status,
          userNote: typeof rawAnom.userNote === 'string' ? rawAnom.userNote : null,
          updatedBy: uid,
          createdAt: now,
          updatedAt: now,
        });
        tx.delete(oldAnomRef);
        migratedReview = {
          id: newId,
          siteId,
          usageRecordId: newId,
          status: rawAnom.status as AnomalyReviewStatus,
          userNote: typeof rawAnom.userNote === 'string' ? rawAnom.userNote : null,
          updatedAt: nowIso,
        };
      }
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'DUPLICATE_BILLING_PERIOD') {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `sites/${siteId}/usage_records/${newId}`);
  }

  return {
    oldId,
    migratedReview,
    record: {
      id: newId,
      siteId,
      periodStart: nextStart,
      periodEnd: nextEnd,
      consumptionKwh: cleanKwh,
      actualCostInr: cleanCost,
      source: preservedSource,
      notes: cleanNotes,
      isSynthetic: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  };
}

/**
 * Deletes a usage record and any linked anomaly review document atomically.
 */
export async function deleteUsageRecord(siteId: string, recordId: string): Promise<void> {
  const firestore = requireDb();
  const recRef = doc(firestore, 'sites', siteId, 'usage_records', recordId);
  const anomRef = doc(firestore, 'sites', siteId, 'anomalies', recordId);
  const path = `sites/${siteId}/usage_records/${recordId}`;

  try {
    const anomSnap = await getDoc(anomRef);
    const batch = writeBatch(firestore);
    batch.delete(recRef);
    if (anomSnap.exists()) {
      batch.delete(anomRef);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * Updates workspace profile settings, schedule profile doc, and caller's directory label atomically.
 */
export async function updateWorkspaceSettings(
  params: {
    siteId: string;
    name: string;
    siteType: WorkspaceMode;
    defaultRatePerKwh: number;
    operatingDaysPerWeek: number | null;
    scheduleNotes: string | null;
    holidayNotes: string | null;
  },
  uid: string
): Promise<void> {
  const firestore = requireDb();
  const siteRef = doc(firestore, 'sites', params.siteId);
  const profileRef = doc(firestore, 'sites', params.siteId, 'profiles', 'default');
  const membershipRef = doc(firestore, 'users', uid, 'memberships', params.siteId);

  const cleanName = sanitizeRequiredText(params.name, BLUEPRINT_LIMITS.workspaceNameMaxLength);
  const cleanRate = clampFinite(params.defaultRatePerKwh, 0, BLUEPRINT_LIMITS.maxRatePerKwh);
  const cleanDays =
    params.operatingDaysPerWeek === null
      ? null
      : Math.trunc(clampFinite(params.operatingDaysPerWeek, 1, 7));
  const cleanSchedule = sanitizeNullableText(params.scheduleNotes, BLUEPRINT_LIMITS.notesMaxLength);
  const cleanHolidays = sanitizeNullableText(params.holidayNotes, BLUEPRINT_LIMITS.notesMaxLength);

  try {
    const [profileSnap, membershipSnap] = await Promise.all([
      getDoc(profileRef),
      getDoc(membershipRef),
    ]);

    const batch = writeBatch(firestore);
    const now = serverTimestamp();

    batch.update(siteRef, {
      name: cleanName,
      siteType: params.siteType,
      defaultRatePerKwh: cleanRate,
      updatedAt: now,
    });

    if (profileSnap.exists()) {
      batch.update(profileRef, {
        operatingDaysPerWeek: cleanDays,
        scheduleNotes: cleanSchedule,
        holidayNotes: cleanHolidays,
        updatedAt: now,
      });
    } else {
      batch.set(profileRef, {
        siteId: params.siteId,
        operatingDaysPerWeek: cleanDays,
        scheduleNotes: cleanSchedule,
        holidayNotes: cleanHolidays,
        createdAt: now,
        updatedAt: now,
      });
    }

    if (membershipSnap.exists()) {
      batch.update(membershipRef, {
        siteName: cleanName,
        siteType: params.siteType,
        updatedAt: now,
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `sites/${params.siteId}`);
  }
}

/**
 * Saves the workspace's active flat or progressive-slab tariff configuration.
 */
export async function saveTariffConfig(
  siteId: string,
  input: Omit<TariffConfig, 'id' | 'siteId' | 'isActive' | 'updatedAt'>
): Promise<TariffConfig> {
  const firestore = requireDb();
  const path = `sites/${siteId}/tariffs/active`;
  const tariffRef = doc(firestore, 'sites', siteId, 'tariffs', 'active');

  const cleanName = sanitizeRequiredText(input.name, BLUEPRINT_LIMITS.tariffNameMaxLength);
  const cleanFlatRate = clampFinite(input.flatRatePerKwh, 0, BLUEPRINT_LIMITS.maxRatePerKwh);
  const cleanFixed = clampFinite(input.fixedChargeInr, 0, BLUEPRINT_LIMITS.maxFixedChargeInr);
  const cleanNotes = sanitizeNullableText(input.notes, BLUEPRINT_LIMITS.notesMaxLength);
  const cleanSlabs = normalizeSlabsForWrite(input.slabs);

  try {
    const existingSnap = await getDoc(tariffRef);
    const now = serverTimestamp();
    if (existingSnap.exists()) {
      await updateDoc(tariffRef, {
        name: cleanName,
        tariffType: input.tariffType,
        flatRatePerKwh: cleanFlatRate,
        fixedChargeInr: cleanFixed,
        isActive: true,
        isIllustrative: Boolean(input.isIllustrative),
        notes: cleanNotes,
        slabs: cleanSlabs,
        updatedAt: now,
      });
    } else {
      await setDoc(tariffRef, {
        siteId,
        name: cleanName,
        tariffType: input.tariffType,
        flatRatePerKwh: cleanFlatRate,
        fixedChargeInr: cleanFixed,
        isActive: true,
        isIllustrative: Boolean(input.isIllustrative),
        notes: cleanNotes,
        slabs: cleanSlabs,
        createdAt: now,
        updatedAt: now,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  return {
    id: 'active',
    siteId,
    name: cleanName,
    tariffType: input.tariffType,
    flatRatePerKwh: cleanFlatRate,
    fixedChargeInr: cleanFixed,
    isActive: true,
    isIllustrative: Boolean(input.isIllustrative),
    notes: cleanNotes,
    slabs: cleanSlabs.map((s, idx) => ({ id: `slab-${idx}`, ...s })),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Saves the workspace's active carbon emission factor and provenance metadata.
 */
export async function saveEmissionFactorConfig(
  siteId: string,
  input: Omit<EmissionFactor, 'id' | 'siteId' | 'isActive' | 'updatedAt'>
): Promise<EmissionFactor> {
  const firestore = requireDb();
  const path = `sites/${siteId}/emission_factors/active`;
  const efRef = doc(firestore, 'sites', siteId, 'emission_factors', 'active');

  const cleanValue = clampFinite(input.valueKgCo2ePerKwh, 0, BLUEPRINT_LIMITS.maxEmissionFactor);
  const cleanUnit = sanitizeRequiredText(input.unit, BLUEPRINT_LIMITS.unitMaxLength);
  const cleanRegion = sanitizeRequiredText(input.region, BLUEPRINT_LIMITS.regionMaxLength);
  const cleanYear = Math.trunc(
    clampFinite(
      input.referenceYear,
      BLUEPRINT_LIMITS.minReferenceYear,
      BLUEPRINT_LIMITS.maxReferenceYear
    )
  );
  const cleanSourceName = sanitizeRequiredText(
    input.sourceName,
    BLUEPRINT_LIMITS.sourceNameMaxLength
  );
  const cleanSourceUrl = sanitizeNullableText(input.sourceUrl, BLUEPRINT_LIMITS.sourceUrlMaxLength);

  try {
    const existingSnap = await getDoc(efRef);
    const now = serverTimestamp();
    if (existingSnap.exists()) {
      await updateDoc(efRef, {
        valueKgCo2ePerKwh: cleanValue,
        unit: cleanUnit,
        region: cleanRegion,
        referenceYear: cleanYear,
        sourceName: cleanSourceName,
        sourceUrl: cleanSourceUrl,
        provenanceStatus: input.provenanceStatus,
        isActive: true,
        updatedAt: now,
      });
    } else {
      await setDoc(efRef, {
        siteId,
        valueKgCo2ePerKwh: cleanValue,
        unit: cleanUnit,
        region: cleanRegion,
        referenceYear: cleanYear,
        sourceName: cleanSourceName,
        sourceUrl: cleanSourceUrl,
        provenanceStatus: input.provenanceStatus,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  return {
    id: 'active',
    siteId,
    valueKgCo2ePerKwh: cleanValue,
    unit: cleanUnit,
    region: cleanRegion,
    referenceYear: cleanYear,
    sourceName: cleanSourceName,
    sourceUrl: cleanSourceUrl,
    provenanceStatus: input.provenanceStatus,
    isActive: true,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Upserts a user's anomaly investigation status and explanation note keyed by usageRecordId.
 */
export async function upsertAnomalyReview(
  siteId: string,
  evaluation: AnomalyEvaluation,
  status: AnomalyReviewStatus,
  userNote: string | null,
  uid: string
): Promise<AnomalyReviewRecord> {
  const firestore = requireDb();
  const usageRecordId = evaluation.usageRecordId;
  const path = `sites/${siteId}/anomalies/${usageRecordId}`;
  const anomRef = doc(firestore, 'sites', siteId, 'anomalies', usageRecordId);

  const cleanNote = sanitizeNullableText(userNote, BLUEPRINT_LIMITS.anomalyNoteMaxLength);
  const boundedMedian =
    evaluation.baselineMedianDailyKwh === null || !Number.isFinite(evaluation.baselineMedianDailyKwh)
      ? null
      : Math.max(0, Math.min(BLUEPRINT_LIMITS.maxConsumptionKwh, evaluation.baselineMedianDailyKwh));
  const boundedMad =
    evaluation.baselineMadDailyKwh === null || !Number.isFinite(evaluation.baselineMadDailyKwh)
      ? null
      : Math.max(0, Math.min(BLUEPRINT_LIMITS.maxConsumptionKwh, evaluation.baselineMadDailyKwh));
  const boundedDev =
    evaluation.deviationPercent === null || !Number.isFinite(evaluation.deviationPercent)
      ? null
      : Math.max(-100, Math.min(1_000_000, evaluation.deviationPercent));
  const boundedZ =
    evaluation.modifiedZScore === null || !Number.isFinite(evaluation.modifiedZScore)
      ? null
      : Math.max(-1_000_000, Math.min(1_000_000, evaluation.modifiedZScore));
  const boundedComparable = Math.max(
    0,
    Math.min(10_000, Math.trunc(evaluation.comparableCount))
  );

  try {
    const existingSnap = await getDoc(anomRef);
    const now = serverTimestamp();
    if (existingSnap.exists()) {
      await updateDoc(anomRef, {
        classification: evaluation.classification,
        baselineMedianDailyKwh: boundedMedian,
        baselineMadDailyKwh: boundedMad,
        deviationPercent: boundedDev,
        modifiedZScore: boundedZ,
        comparableCount: boundedComparable,
        status,
        userNote: cleanNote,
        updatedBy: uid,
        updatedAt: now,
      });
    } else {
      await setDoc(anomRef, {
        siteId,
        usageRecordId,
        classification: evaluation.classification,
        baselineMedianDailyKwh: boundedMedian,
        baselineMadDailyKwh: boundedMad,
        deviationPercent: boundedDev,
        modifiedZScore: boundedZ,
        comparableCount: boundedComparable,
        status,
        userNote: cleanNote,
        updatedBy: uid,
        createdAt: now,
        updatedAt: now,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  return {
    id: usageRecordId,
    siteId,
    usageRecordId,
    status,
    userNote: cleanNote,
    updatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// P1B.2 Virtual Energy Auditor — Appliances & Saved Scenarios Persistence
// ---------------------------------------------------------------------------

function mapApplianceDoc(
  id: string,
  fallbackSiteId: string,
  data: Record<string, unknown>
): ApplianceItem {
  const nowIso = new Date().toISOString();
  return {
    id,
    siteId: String(data.siteId ?? fallbackSiteId),
    name: String(data.name ?? 'Unnamed appliance'),
    category: (data.category as ApplianceCategory) ?? 'other',
    quantity: Math.trunc(Number(data.quantity ?? 0)),
    powerWatts: Number(data.powerWatts ?? 0),
    hoursPerDay: Number(data.hoursPerDay ?? 0),
    daysPerMonth: Math.trunc(Number(data.daysPerMonth ?? 0)),
    dutyCycle: Number(data.dutyCycle ?? 1),
    standbyWatts: Number(data.standbyWatts ?? 0),
    standbyHoursPerDay: Number(data.standbyHoursPerDay ?? 0),
    notes: typeof data.notes === 'string' ? data.notes : null,
    sourcePresetKey: typeof data.sourcePresetKey === 'string' ? data.sourcePresetKey : null,
    createdAt: timestampToIso(data.createdAt, nowIso),
    updatedAt: timestampToIso(data.updatedAt, nowIso),
  };
}

function mapScenarioDoc(
  id: string,
  fallbackSiteId: string,
  data: Record<string, unknown>
): AuditorScenario {
  const nowIso = new Date().toISOString();
  const rawApps = Array.isArray(data.applianceSnapshots)
    ? (data.applianceSnapshots as Array<Record<string, unknown>>)
    : [];
  const applianceSnapshots: ScenarioApplianceSnapshot[] = rawApps.map((s) => ({
    applianceId: String(s.applianceId ?? ''),
    name: String(s.name ?? 'Appliance'),
    category: (s.category as ApplianceCategory) ?? 'other',
    quantity: Math.trunc(Number(s.quantity ?? 0)),
    powerWatts: Number(s.powerWatts ?? 0),
    hoursPerDay: Number(s.hoursPerDay ?? 0),
    daysPerMonth: Math.trunc(Number(s.daysPerMonth ?? 0)),
    dutyCycle: Number(s.dutyCycle ?? 1),
    standbyWatts: Number(s.standbyWatts ?? 0),
    standbyHoursPerDay: Number(s.standbyHoursPerDay ?? 0),
    enabled: Boolean(s.enabled),
    runtimeReductionHoursPerDay: Number(s.runtimeReductionHoursPerDay ?? 0),
    replacementWatts:
      s.replacementWatts === null || s.replacementWatts === undefined
        ? null
        : Number(s.replacementWatts),
    standbyReductionHoursPerDay: Number(s.standbyReductionHoursPerDay ?? 0),
    replacementStandbyWatts:
      s.replacementStandbyWatts === null || s.replacementStandbyWatts === undefined
        ? null
        : Number(s.replacementStandbyWatts),
  }));

  const rawTariff = (data.tariffSnapshot ?? {}) as Record<string, unknown>;
  const rawSlabs = Array.isArray(rawTariff.slabs)
    ? (rawTariff.slabs as Array<Record<string, unknown>>)
    : [];
  const tariffSnapshot: ScenarioTariffSnapshot = {
    name: String(rawTariff.name ?? 'Tariff snapshot'),
    tariffType: rawTariff.tariffType === 'progressive_slab' ? 'progressive_slab' : 'flat',
    flatRatePerKwh: Number(rawTariff.flatRatePerKwh ?? 0),
    fixedChargeInr: Number(rawTariff.fixedChargeInr ?? 0),
    isIllustrative: Boolean(rawTariff.isIllustrative),
    slabs: rawSlabs
      .map((s, idx) => ({
        slabOrder: Math.trunc(Number(s.slabOrder ?? idx)),
        minKwh: Number(s.minKwh ?? 0),
        maxKwh: s.maxKwh === null || s.maxKwh === undefined ? null : Number(s.maxKwh),
        ratePerKwh: Number(s.ratePerKwh ?? 0),
      }))
      .sort((a, b) => a.slabOrder - b.slabOrder),
  };

  const rawEf = (data.emissionFactorSnapshot ?? {}) as Record<string, unknown>;
  const emissionFactorSnapshot: ScenarioEmissionFactorSnapshot = {
    valueKgCo2ePerKwh: Number(rawEf.valueKgCo2ePerKwh ?? 0),
    unit: String(rawEf.unit ?? 'kg CO2e/kWh'),
    region: String(rawEf.region ?? 'India'),
    referenceYear: Math.trunc(Number(rawEf.referenceYear ?? 2024)),
    sourceName: String(rawEf.sourceName ?? 'Illustrative factor'),
    sourceUrl: typeof rawEf.sourceUrl === 'string' ? rawEf.sourceUrl : null,
    provenanceStatus: rawEf.provenanceStatus === 'sourced' ? 'sourced' : 'illustrative',
  };

  const rawBase = (data.workspaceBaselineSnapshot ?? {}) as Record<string, unknown>;
  const workspaceBaselineSnapshot: ScenarioWorkspaceBaselineSnapshot = {
    kwh: rawBase.kwh === null || rawBase.kwh === undefined ? null : Number(rawBase.kwh),
    sourceLabel: typeof rawBase.sourceLabel === 'string' ? rawBase.sourceLabel : null,
    periodStart: typeof rawBase.periodStart === 'string' ? rawBase.periodStart : null,
    periodEnd: typeof rawBase.periodEnd === 'string' ? rawBase.periodEnd : null,
    isSynthetic: Boolean(rawBase.isSynthetic),
  };

  const rawSum = (data.summarySnapshot ?? {}) as Record<string, unknown>;
  const summarySnapshot: ScenarioSummarySnapshot = {
    baselineKwh: Number(rawSum.baselineKwh ?? 0),
    optimizedKwh: Number(rawSum.optimizedKwh ?? 0),
    savedKwh: Number(rawSum.savedKwh ?? 0),
    reductionPercent: Number(rawSum.reductionPercent ?? 0),
    baselineCostInr: Number(rawSum.baselineCostInr ?? 0),
    optimizedCostInr: Number(rawSum.optimizedCostInr ?? 0),
    savedCostInr: Number(rawSum.savedCostInr ?? 0),
    savedEmissionsKgCo2e: Number(rawSum.savedEmissionsKgCo2e ?? 0),
    costMethod: (rawSum.costMethod as ScenarioCostMethod) ?? 'flat_rate',
    isSimplifiedEstimate: Boolean(rawSum.isSimplifiedEstimate),
  };

  return {
    id,
    siteId: String(data.siteId ?? fallbackSiteId),
    name: String(data.name ?? 'Saved scenario'),
    description: typeof data.description === 'string' ? data.description : null,
    applianceSnapshots,
    tariffSnapshot,
    emissionFactorSnapshot,
    workspaceBaselineSnapshot,
    summarySnapshot,
    createdAt: timestampToIso(data.createdAt, nowIso),
    updatedAt: timestampToIso(data.updatedAt, nowIso),
  };
}

function normalizeApplianceFields(input: ApplianceItemInput) {
  const name = sanitizeRequiredText(input.name, 120);
  if (!name) {
    throw new Error('Appliance name is required.');
  }
  const quantity = Math.trunc(clampFinite(input.quantity, 0, 100_000));
  const powerWatts = clampFinite(input.powerWatts, 0, 1_000_000);
  const hoursPerDay = clampFinite(input.hoursPerDay, 0, 24);
  const daysPerMonth = Math.trunc(clampFinite(input.daysPerMonth, 0, 31));
  if (!Number.isFinite(input.dutyCycle) || input.dutyCycle <= 0 || input.dutyCycle > 1) {
    throw new Error('Duty cycle must be greater than 0 and at most 1.');
  }
  const standbyWatts = clampFinite(input.standbyWatts, 0, 10_000);
  const rawStandbyHours = clampFinite(input.standbyHoursPerDay, 0, 24);
  if (hoursPerDay + rawStandbyHours > 24 + 1e-9) {
    throw new Error('Active hours plus standby hours cannot exceed 24 hours per day.');
  }
  // Guard floating-point drift (e.g. 24.000000000000004) against strict Firestore Rules <= 24 check
  const standbyHoursPerDay = Math.min(rawStandbyHours, Math.max(0, 24 - hoursPerDay));
  const notes = sanitizeNullableText(input.notes, BLUEPRINT_LIMITS.notesMaxLength);

  return {
    name,
    category: input.category,
    quantity,
    powerWatts,
    hoursPerDay,
    daysPerMonth,
    dutyCycle: input.dutyCycle,
    standbyWatts,
    standbyHoursPerDay,
    notes,
  };
}

function sanitizeScenarioPayload(input: AuditorScenarioInput) {
  const name = sanitizeRequiredText(input.name, 120);
  if (!name) {
    throw new Error('Scenario name is required.');
  }
  const description = sanitizeNullableText(input.description, BLUEPRINT_LIMITS.notesMaxLength);

  if (input.applianceSnapshots.length === 0) {
    throw new Error('Scenario must include at least one appliance snapshot.');
  }

  const applianceSnapshots: ScenarioApplianceSnapshot[] = input.applianceSnapshots
    .slice(0, MAX_SCENARIO_APPLIANCE_SNAPSHOTS)
    .map((snap, idx) => {
      const hoursPerDay = clampFinite(snap.hoursPerDay, 0, 24);
      const rawStandbyHours = clampFinite(snap.standbyHoursPerDay, 0, 24);
      if (hoursPerDay + rawStandbyHours > 24 + 1e-9) {
        throw new Error(`Appliance "${snap.name}" exceeds 24 daily hours.`);
      }
      const standbyHoursPerDay = Math.min(rawStandbyHours, Math.max(0, 24 - hoursPerDay));
      const powerWatts = clampFinite(snap.powerWatts, 0, 1_000_000);
      const standbyWatts = clampFinite(snap.standbyWatts, 0, 10_000);
      const dutyCycle = snap.dutyCycle;
      if (!Number.isFinite(dutyCycle) || dutyCycle <= 0 || dutyCycle > 1) {
        throw new Error(`Appliance "${snap.name}" has an invalid duty cycle.`);
      }
      const runtimeReductionHoursPerDay = Math.min(
        clampFinite(snap.runtimeReductionHoursPerDay, 0, 24),
        hoursPerDay
      );
      const replacementWatts =
        snap.replacementWatts === null
          ? null
          : Math.min(clampFinite(snap.replacementWatts, 0, 1_000_000), powerWatts);
      const standbyReductionHoursPerDay = Math.min(
        clampFinite(snap.standbyReductionHoursPerDay, 0, 24),
        standbyHoursPerDay
      );
      const replacementStandbyWatts =
        snap.replacementStandbyWatts === null
          ? null
          : Math.min(clampFinite(snap.replacementStandbyWatts, 0, 10_000), standbyWatts);

      return {
        applianceId: sanitizeIdentifier(snap.applianceId, `snap_${idx}`),
        name: sanitizeRequiredText(snap.name || 'Appliance', 120) || 'Appliance',
        category: snap.category,
        quantity: Math.trunc(clampFinite(snap.quantity, 0, 100_000)),
        powerWatts,
        hoursPerDay,
        daysPerMonth: Math.trunc(clampFinite(snap.daysPerMonth, 0, 31)),
        dutyCycle,
        standbyWatts,
        standbyHoursPerDay,
        enabled: Boolean(snap.enabled),
        runtimeReductionHoursPerDay,
        replacementWatts,
        standbyReductionHoursPerDay,
        replacementStandbyWatts,
      };
    });

  const tariffSnapshot: ScenarioTariffSnapshot = {
    name: sanitizeRequiredText(input.tariffSnapshot.name || 'Tariff', 120) || 'Tariff',
    tariffType:
      input.tariffSnapshot.tariffType === 'progressive_slab' ? 'progressive_slab' : 'flat',
    flatRatePerKwh: clampFinite(
      input.tariffSnapshot.flatRatePerKwh,
      0,
      BLUEPRINT_LIMITS.maxRatePerKwh
    ),
    fixedChargeInr: clampFinite(
      input.tariffSnapshot.fixedChargeInr,
      0,
      BLUEPRINT_LIMITS.maxFixedChargeInr
    ),
    isIllustrative: Boolean(input.tariffSnapshot.isIllustrative),
    slabs: input.tariffSnapshot.slabs
      .slice(0, BLUEPRINT_LIMITS.maxTariffSlabs)
      .map((s, idx) => ({
        slabOrder: idx,
        minKwh: clampFinite(s.minKwh, 0, BLUEPRINT_LIMITS.maxConsumptionKwh),
        maxKwh:
          s.maxKwh === null
            ? null
            : clampFinite(s.maxKwh, s.minKwh + 0.000001, BLUEPRINT_LIMITS.maxConsumptionKwh),
        ratePerKwh: clampFinite(s.ratePerKwh, 0, BLUEPRINT_LIMITS.maxRatePerKwh),
      })),
  };

  const rawUrl = sanitizeNullableText(
    input.emissionFactorSnapshot.sourceUrl,
    BLUEPRINT_LIMITS.sourceUrlMaxLength
  );
  const validSourceUrl =
    rawUrl && rawUrl.length >= 8 && /^https?:\/\/.+/.test(rawUrl) ? rawUrl : null;

  const emissionFactorSnapshot: ScenarioEmissionFactorSnapshot = {
    valueKgCo2ePerKwh: clampFinite(
      input.emissionFactorSnapshot.valueKgCo2ePerKwh,
      0,
      BLUEPRINT_LIMITS.maxEmissionFactor
    ),
    unit:
      sanitizeRequiredText(
        input.emissionFactorSnapshot.unit || 'kg CO2e/kWh',
        BLUEPRINT_LIMITS.unitMaxLength
      ) || 'kg CO2e/kWh',
    region:
      sanitizeRequiredText(
        input.emissionFactorSnapshot.region || 'India',
        BLUEPRINT_LIMITS.regionMaxLength
      ) || 'India',
    referenceYear: Math.trunc(
      clampFinite(
        input.emissionFactorSnapshot.referenceYear,
        BLUEPRINT_LIMITS.minReferenceYear,
        BLUEPRINT_LIMITS.maxReferenceYear
      )
    ),
    sourceName:
      sanitizeRequiredText(
        input.emissionFactorSnapshot.sourceName || 'Illustrative factor',
        BLUEPRINT_LIMITS.sourceNameMaxLength
      ) || 'Illustrative factor',
    sourceUrl: validSourceUrl,
    provenanceStatus:
      input.emissionFactorSnapshot.provenanceStatus === 'sourced' ? 'sourced' : 'illustrative',
  };

  const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
  const workspaceBaselineSnapshot: ScenarioWorkspaceBaselineSnapshot = {
    kwh:
      input.workspaceBaselineSnapshot.kwh === null
        ? null
        : clampFinite(input.workspaceBaselineSnapshot.kwh, 0, BLUEPRINT_LIMITS.maxConsumptionKwh),
    sourceLabel: sanitizeNullableText(input.workspaceBaselineSnapshot.sourceLabel, 200),
    periodStart:
      input.workspaceBaselineSnapshot.periodStart &&
      isoDateRegex.test(input.workspaceBaselineSnapshot.periodStart)
        ? input.workspaceBaselineSnapshot.periodStart
        : null,
    periodEnd:
      input.workspaceBaselineSnapshot.periodEnd &&
      isoDateRegex.test(input.workspaceBaselineSnapshot.periodEnd)
        ? input.workspaceBaselineSnapshot.periodEnd
        : null,
    isSynthetic: Boolean(input.workspaceBaselineSnapshot.isSynthetic),
  };

  const summarySnapshot: ScenarioSummarySnapshot = {
    baselineKwh: clampFinite(input.summarySnapshot.baselineKwh, 0, 1_000_000_000),
    optimizedKwh: clampFinite(input.summarySnapshot.optimizedKwh, 0, 1_000_000_000),
    savedKwh: clampFinite(input.summarySnapshot.savedKwh, 0, 1_000_000_000),
    reductionPercent: clampFinite(
      Math.max(0, Math.min(100, input.summarySnapshot.reductionPercent)),
      0,
      100
    ),
    baselineCostInr: clampFinite(input.summarySnapshot.baselineCostInr, 0, 10_000_000_000),
    optimizedCostInr: clampFinite(input.summarySnapshot.optimizedCostInr, 0, 10_000_000_000),
    savedCostInr: clampFinite(input.summarySnapshot.savedCostInr, 0, 10_000_000_000),
    savedEmissionsKgCo2e: clampFinite(
      input.summarySnapshot.savedEmissionsKgCo2e,
      0,
      10_000_000_000
    ),
    costMethod: input.summarySnapshot.costMethod,
    isSimplifiedEstimate: Boolean(input.summarySnapshot.isSimplifiedEstimate),
  };

  return {
    name,
    description,
    applianceSnapshots,
    tariffSnapshot,
    emissionFactorSnapshot,
    workspaceBaselineSnapshot,
    summarySnapshot,
  };
}

export async function insertAppliance(
  siteId: string,
  input: ApplianceItemInput,
  uid: string
): Promise<ApplianceItem> {
  const firestore = requireDb();
  const applianceId = generateDocId('app');
  const path = `sites/${siteId}/appliances/${applianceId}`;
  const normalized = normalizeApplianceFields(input);
  const sourcePresetKey = sanitizePresetKey(input.sourcePresetKey);
  const now = serverTimestamp();

  try {
    await setDoc(doc(firestore, 'sites', siteId, 'appliances', applianceId), {
      siteId,
      ...normalized,
      sourcePresetKey,
      createdBy: uid,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  const nowIso = new Date().toISOString();
  return {
    id: applianceId,
    siteId,
    ...normalized,
    sourcePresetKey,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function updateAppliance(
  siteId: string,
  existing: ApplianceItem,
  input: ApplianceItemInput
): Promise<ApplianceItem> {
  const firestore = requireDb();
  const path = `sites/${siteId}/appliances/${existing.id}`;
  const normalized = normalizeApplianceFields(input);

  try {
    await updateDoc(doc(firestore, 'sites', siteId, 'appliances', existing.id), {
      ...normalized,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return {
    ...existing,
    ...normalized,
    updatedAt: new Date().toISOString(),
  };
}

export async function deleteAppliance(siteId: string, applianceId: string): Promise<void> {
  const firestore = requireDb();
  const path = `sites/${siteId}/appliances/${applianceId}`;
  try {
    await deleteDoc(doc(firestore, 'sites', siteId, 'appliances', applianceId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function insertScenario(
  siteId: string,
  input: AuditorScenarioInput,
  uid: string
): Promise<AuditorScenario> {
  const firestore = requireDb();
  const scenarioId = generateDocId('scen');
  const path = `sites/${siteId}/scenarios/${scenarioId}`;
  const payload = sanitizeScenarioPayload(input);
  const now = serverTimestamp();

  try {
    await setDoc(doc(firestore, 'sites', siteId, 'scenarios', scenarioId), {
      siteId,
      ...payload,
      createdBy: uid,
      updatedBy: uid,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  const nowIso = new Date().toISOString();
  return {
    id: scenarioId,
    siteId,
    ...payload,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function updateScenario(
  siteId: string,
  existing: AuditorScenario,
  input: AuditorScenarioInput,
  uid: string
): Promise<AuditorScenario> {
  const firestore = requireDb();
  const path = `sites/${siteId}/scenarios/${existing.id}`;
  const payload = sanitizeScenarioPayload(input);

  try {
    await updateDoc(doc(firestore, 'sites', siteId, 'scenarios', existing.id), {
      ...payload,
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return {
    ...existing,
    ...payload,
    updatedAt: new Date().toISOString(),
  };
}

export async function deleteScenario(siteId: string, scenarioId: string): Promise<void> {
  const firestore = requireDb();
  const path = `sites/${siteId}/scenarios/${scenarioId}`;
  try {
    await deleteDoc(doc(firestore, 'sites', siteId, 'scenarios', scenarioId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// P1C — Conservation Actions, Reduction Goals, Recommendation States & Deletion
// ---------------------------------------------------------------------------
function sanitizeOptionalDocId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!BLUEPRINT_LIMITS.idPattern.test(trimmed)) return null;
  return trimmed.slice(0, BLUEPRINT_LIMITS.idMaxLength);
}

function sanitizeOptionalIsoDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || !BLUEPRINT_LIMITS.isoDatePattern.test(trimmed)) return null;
  return trimmed;
}

function mapActionDoc(id: string, siteId: string, data: Record<string, unknown>): ConservationAction {
  const nowIso = new Date().toISOString();
  return {
    id,
    siteId: String(data.siteId ?? siteId),
    title: String(data.title ?? ''),
    description: typeof data.description === 'string' ? data.description : null,
    category: (data.category as RecommendationCategory) ?? 'runtime_optimization',
    status: (data.status as ConservationActionStatus) ?? 'planned',
    difficulty: (data.difficulty as RecommendationDifficulty) ?? 'low',
    estimatedMonthlySavingKwh:
      data.estimatedMonthlySavingKwh === null || data.estimatedMonthlySavingKwh === undefined
        ? null
        : Number(data.estimatedMonthlySavingKwh),
    estimatedMonthlySavingInr:
      data.estimatedMonthlySavingInr === null || data.estimatedMonthlySavingInr === undefined
        ? null
        : Number(data.estimatedMonthlySavingInr),
    linkedScenarioId: typeof data.linkedScenarioId === 'string' ? data.linkedScenarioId : null,
    linkedRecommendationKey:
      typeof data.linkedRecommendationKey === 'string' ? data.linkedRecommendationKey : null,
    targetDate: typeof data.targetDate === 'string' ? data.targetDate : null,
    notes: typeof data.notes === 'string' ? data.notes : null,
    completedAt:
      data.completedAt === null || data.completedAt === undefined
        ? null
        : timestampToIso(data.completedAt, nowIso),
    createdAt: timestampToIso(data.createdAt, nowIso),
    updatedAt: timestampToIso(data.updatedAt, nowIso),
  };
}

function mapGoalDoc(id: string, siteId: string, data: Record<string, unknown>): ReductionGoal {
  const nowIso = new Date().toISOString();
  return {
    id,
    siteId: String(data.siteId ?? siteId),
    title: String(data.title ?? ''),
    metricType: (data.metricType as GoalMetricType) ?? 'percent',
    targetValue: Number(data.targetValue ?? 0),
    baselineKwh: Number(data.baselineKwh ?? 0),
    baselineCostInr:
      data.baselineCostInr === null || data.baselineCostInr === undefined
        ? null
        : Number(data.baselineCostInr),
    baselinePeriodStart:
      typeof data.baselinePeriodStart === 'string' ? data.baselinePeriodStart : null,
    baselinePeriodEnd:
      typeof data.baselinePeriodEnd === 'string' ? data.baselinePeriodEnd : null,
    baselineRecordId: typeof data.baselineRecordId === 'string' ? data.baselineRecordId : null,
    baselineLabel: String(data.baselineLabel ?? ''),
    targetDate: String(data.targetDate ?? ''),
    linkedScenarioId: typeof data.linkedScenarioId === 'string' ? data.linkedScenarioId : null,
    notes: typeof data.notes === 'string' ? data.notes : null,
    createdAt: timestampToIso(data.createdAt, nowIso),
    updatedAt: timestampToIso(data.updatedAt, nowIso),
  };
}

export async function insertConservationAction(
  siteId: string,
  input: ConservationActionInput,
  uid: string
): Promise<ConservationAction> {
  const firestore = requireDb();
  const actionId = generateDocId('act');
  const path = `sites/${siteId}/actions/${actionId}`;
  const now = serverTimestamp();
  const nowIso = new Date().toISOString();

  const clean = {
    title: sanitizeRequiredText(input.title, 140),
    description: sanitizeNullableText(input.description, BLUEPRINT_LIMITS.notesMaxLength),
    category: input.category,
    status: input.status,
    difficulty: input.difficulty,
    estimatedMonthlySavingKwh:
      input.estimatedMonthlySavingKwh === null
        ? null
        : clampFinite(input.estimatedMonthlySavingKwh, 0, BLUEPRINT_LIMITS.maxConsumptionKwh),
    estimatedMonthlySavingInr:
      input.estimatedMonthlySavingInr === null
        ? null
        : clampFinite(input.estimatedMonthlySavingInr, 0, BLUEPRINT_LIMITS.maxActualCostInr),
    linkedScenarioId: sanitizeOptionalDocId(input.linkedScenarioId),
    linkedRecommendationKey: sanitizeOptionalDocId(input.linkedRecommendationKey),
    targetDate: sanitizeOptionalIsoDate(input.targetDate),
    notes: sanitizeNullableText(input.notes, BLUEPRINT_LIMITS.notesMaxLength),
  };

  try {
    await setDoc(doc(firestore, 'sites', siteId, 'actions', actionId), {
      siteId,
      ...clean,
      completedAt: input.status === 'completed' ? now : null,
      createdBy: uid,
      updatedBy: uid,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return {
    id: actionId,
    siteId,
    ...clean,
    completedAt: input.status === 'completed' ? nowIso : null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function updateConservationAction(
  siteId: string,
  existing: ConservationAction,
  input: ConservationActionInput,
  uid: string
): Promise<ConservationAction> {
  const firestore = requireDb();
  const path = `sites/${siteId}/actions/${existing.id}`;
  const nowIso = new Date().toISOString();

  const clean = {
    title: sanitizeRequiredText(input.title, 140),
    description: sanitizeNullableText(input.description, BLUEPRINT_LIMITS.notesMaxLength),
    category: input.category,
    status: input.status,
    difficulty: input.difficulty,
    estimatedMonthlySavingKwh:
      input.estimatedMonthlySavingKwh === null
        ? null
        : clampFinite(input.estimatedMonthlySavingKwh, 0, BLUEPRINT_LIMITS.maxConsumptionKwh),
    estimatedMonthlySavingInr:
      input.estimatedMonthlySavingInr === null
        ? null
        : clampFinite(input.estimatedMonthlySavingInr, 0, BLUEPRINT_LIMITS.maxActualCostInr),
    linkedScenarioId: sanitizeOptionalDocId(input.linkedScenarioId),
    linkedRecommendationKey: sanitizeOptionalDocId(input.linkedRecommendationKey),
    targetDate: sanitizeOptionalIsoDate(input.targetDate),
    notes: sanitizeNullableText(input.notes, BLUEPRINT_LIMITS.notesMaxLength),
  };

  const completedAtField =
    input.status === 'completed'
      ? existing.completedAt
        ? Timestamp.fromDate(new Date(existing.completedAt))
        : serverTimestamp()
      : null;

  try {
    await updateDoc(doc(firestore, 'sites', siteId, 'actions', existing.id), {
      ...clean,
      completedAt: completedAtField,
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return {
    ...existing,
    ...clean,
    completedAt: input.status === 'completed' ? existing.completedAt ?? nowIso : null,
    updatedAt: nowIso,
  };
}

export async function deleteConservationAction(siteId: string, actionId: string): Promise<void> {
  const firestore = requireDb();
  const path = `sites/${siteId}/actions/${actionId}`;
  try {
    await deleteDoc(doc(firestore, 'sites', siteId, 'actions', actionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function insertReductionGoal(
  siteId: string,
  input: ReductionGoalInput,
  uid: string
): Promise<ReductionGoal> {
  const firestore = requireDb();
  const goalId = generateDocId('goal');
  const path = `sites/${siteId}/goals/${goalId}`;
  const now = serverTimestamp();
  const nowIso = new Date().toISOString();

  const clean = {
    title: sanitizeRequiredText(input.title, 140),
    metricType: input.metricType,
    targetValue: clampFinite(input.targetValue, 0.000001, BLUEPRINT_LIMITS.maxActualCostInr),
    baselineKwh: clampFinite(input.baselineKwh, 0.000001, BLUEPRINT_LIMITS.maxConsumptionKwh),
    baselineCostInr:
      input.baselineCostInr === null
        ? null
        : clampFinite(input.baselineCostInr, 0, BLUEPRINT_LIMITS.maxActualCostInr),
    baselinePeriodStart: sanitizeOptionalIsoDate(input.baselinePeriodStart),
    baselinePeriodEnd: sanitizeOptionalIsoDate(input.baselinePeriodEnd),
    baselineRecordId: sanitizeOptionalDocId(input.baselineRecordId),
    baselineLabel: sanitizeRequiredText(input.baselineLabel, 120),
    targetDate: sanitizeRequiredText(input.targetDate, 10),
    linkedScenarioId: sanitizeOptionalDocId(input.linkedScenarioId),
    notes: sanitizeNullableText(input.notes, BLUEPRINT_LIMITS.notesMaxLength),
  };

  try {
    await setDoc(doc(firestore, 'sites', siteId, 'goals', goalId), {
      siteId,
      ...clean,
      createdBy: uid,
      updatedBy: uid,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return {
    id: goalId,
    siteId,
    ...clean,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function updateReductionGoal(
  siteId: string,
  existing: ReductionGoal,
  input: ReductionGoalInput,
  uid: string
): Promise<ReductionGoal> {
  const firestore = requireDb();
  const path = `sites/${siteId}/goals/${existing.id}`;
  const nowIso = new Date().toISOString();

  const clean = {
    title: sanitizeRequiredText(input.title, 140),
    metricType: input.metricType,
    targetValue: clampFinite(input.targetValue, 0.000001, BLUEPRINT_LIMITS.maxActualCostInr),
    baselineKwh: clampFinite(input.baselineKwh, 0.000001, BLUEPRINT_LIMITS.maxConsumptionKwh),
    baselineCostInr:
      input.baselineCostInr === null
        ? null
        : clampFinite(input.baselineCostInr, 0, BLUEPRINT_LIMITS.maxActualCostInr),
    baselinePeriodStart: sanitizeOptionalIsoDate(input.baselinePeriodStart),
    baselinePeriodEnd: sanitizeOptionalIsoDate(input.baselinePeriodEnd),
    baselineRecordId: sanitizeOptionalDocId(input.baselineRecordId),
    baselineLabel: sanitizeRequiredText(input.baselineLabel, 120),
    targetDate: sanitizeRequiredText(input.targetDate, 10),
    linkedScenarioId: sanitizeOptionalDocId(input.linkedScenarioId),
    notes: sanitizeNullableText(input.notes, BLUEPRINT_LIMITS.notesMaxLength),
  };

  try {
    await updateDoc(doc(firestore, 'sites', siteId, 'goals', existing.id), {
      ...clean,
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return {
    ...existing,
    ...clean,
    updatedAt: nowIso,
  };
}

export async function deleteReductionGoal(siteId: string, goalId: string): Promise<void> {
  const firestore = requireDb();
  const path = `sites/${siteId}/goals/${goalId}`;
  try {
    await deleteDoc(doc(firestore, 'sites', siteId, 'goals', goalId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function upsertRecommendationState(
  siteId: string,
  recommendationKey: string,
  state: RecommendationReviewState,
  uid: string
): Promise<RecommendationStateRecord> {
  const firestore = requireDb();
  const safeKey = sanitizeOptionalDocId(recommendationKey);
  if (!safeKey) {
    throw new Error('Invalid recommendation identifier.');
  }
  const path = `sites/${siteId}/recommendation_snapshots/${safeKey}`;
  const ref = doc(firestore, 'sites', siteId, 'recommendation_snapshots', safeKey);
  const nowIso = new Date().toISOString();

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        state,
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        siteId,
        recommendationKey: safeKey,
        state,
        updatedBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  return {
    id: safeKey,
    siteId,
    recommendationKey: safeKey,
    state,
    updatedAt: nowIso,
  };
}

/**
 * Owner-only verified recursive workspace deletion across all 11 subcollections and
 * non-owner member directory pointers, followed by a post-cleanup verification sweep
 * and an atomic batch removing the site doc, owner member doc, and owner directory pointer.
 *
 * Refuses to delete the parent site document if any subcollection fails or retains docs,
 * throwing WorkspaceDeletionIncompleteError so callers report partial failures honestly.
 */
export async function deleteWorkspaceCompletely(
  siteId: string,
  ownerUid: string
): Promise<WorkspaceDeletionReport> {
  const firestore = requireDb();

  try {
    return await runVerifiedWorkspaceCleanup({
      async verifyOwnership() {
        const [siteSnap, memberSnap] = await Promise.all([
          getDoc(doc(firestore, 'sites', siteId)),
          getDoc(doc(firestore, 'sites', siteId, 'members', ownerUid)),
        ]);
        if (!siteSnap.exists() || !memberSnap.exists()) return false;
        const siteData = siteSnap.data() as { ownerId?: string };
        const memberData = memberSnap.data() as { role?: string };
        return siteData.ownerId === ownerUid && memberData.role === 'owner';
      },

      async deleteSubcollectionBatch(sub, batchSize) {
        const snap = await getDocs(
          query(
            collection(firestore, 'sites', siteId, sub),
            where('siteId', '==', siteId),
            limit(batchSize)
          )
        );
        if (snap.empty) {
          return { deletedCount: 0, reachedLimit: false };
        }
        const batch = writeBatch(firestore);
        for (const d of snap.docs) {
          batch.delete(d.ref);
        }
        await batch.commit();
        return {
          deletedCount: snap.size,
          reachedLimit: snap.size >= batchSize,
        };
      },

      async listNonOwnerMemberIds(batchSize) {
        const snap = await getDocs(
          query(
            collection(firestore, 'sites', siteId, 'members'),
            where('siteId', '==', siteId),
            limit(batchSize)
          )
        );
        return snap.docs.filter((d) => d.id !== ownerUid).map((d) => d.id);
      },

      async deleteMemberMirror(memberUid) {
        await deleteDoc(doc(firestore, 'users', memberUid, 'memberships', siteId));
      },

      async deleteSiteMembersBatch(memberUids) {
        if (memberUids.length === 0) return 0;
        const batch = writeBatch(firestore);
        for (const uid of memberUids) {
          batch.delete(doc(firestore, 'sites', siteId, 'members', uid));
        }
        await batch.commit();
        return memberUids.length;
      },

      async hasRemainingInSubcollection(sub) {
        const snap = await getDocs(
          query(
            collection(firestore, 'sites', siteId, sub),
            where('siteId', '==', siteId),
            limit(1)
          )
        );
        return !snap.empty;
      },

      async hasRemainingNonOwnerMembers() {
        const snap = await getDocs(
          query(
            collection(firestore, 'sites', siteId, 'members'),
            where('siteId', '==', siteId),
            limit(2)
          )
        );
        return snap.docs.some((d) => d.id !== ownerUid);
      },

      async commitFinalAtomicDelete() {
        const ownerMirrorRef = doc(firestore, 'users', ownerUid, 'memberships', siteId);
        const ownerMirrorSnap = await getDoc(ownerMirrorRef);
        const finalBatch = writeBatch(firestore);
        finalBatch.delete(doc(firestore, 'sites', siteId));
        finalBatch.delete(doc(firestore, 'sites', siteId, 'members', ownerUid));
        if (ownerMirrorSnap.exists()) {
          finalBatch.delete(ownerMirrorRef);
        }
        await finalBatch.commit();
      },
    });
  } catch (error) {
    if (error instanceof WorkspaceDeletionIncompleteError) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, `sites/${siteId}`);
  }
}

