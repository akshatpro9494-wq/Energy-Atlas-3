import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import { createInitialDemoBundle } from '../data/demo';
import { analyzeUsageAnomalies } from '../engine/anomaly';
import { evaluateAllGoals } from '../engine/goals';
import { detectDatasetOverlaps, findDuplicateAndOverlappingRecords } from '../engine/normalization';
import { generateDeterministicRecommendations } from '../engine/recommendations';
import {
  auth,
  firebaseConfigStatus,
  googleProvider,
  isFirebaseConfigured,
} from '../lib/firebase';
import { formatFirebaseError } from '../lib/firestoreErrors';
import {
  createSiteWithOwner,
  deleteAppliance,
  deleteConservationAction,
  deleteReductionGoal,
  deleteScenario,
  deleteUsageRecord,
  deleteWorkspaceCompletely,
  ensureUserProfile,
  fetchUserSites,
  fetchWorkspaceBundle,
  insertAppliance,
  insertConservationAction,
  insertReductionGoal,
  insertScenario,
  insertUsageRecord,
  insertUsageRecordsBatch,
  saveEmissionFactorConfig,
  saveTariffConfig,
  updateAppliance,
  updateConservationAction,
  updateReductionGoal,
  updateScenario,
  updateUsageRecord,
  updateWorkspaceSettings,
  upsertAnomalyReview,
  upsertRecommendationState,
} from '../services/repository';
import type {
  ActionResult,
  AnomalyEvaluation,
  AnomalyReviewStatus,
  ApplianceItem,
  ApplianceItemInput,
  AuditorScenario,
  AuditorScenarioInput,
  ConservationAction,
  ConservationActionInput,
  DatasetOverlapAudit,
  DeterministicRecommendation,
  EmissionFactor,
  GoalProgressEvaluation,
  RecommendationReviewState,
  ReductionGoal,
  ReductionGoalInput,
  Site,
  TariffConfig,
  UsageRecord,
  UsageRecordInput,
  WorkspaceBundle,
  WorkspaceMode,
} from '../types/energy';

interface WorkspaceContextValue {
  // Firebase config & auth state
  firebaseConfigured: boolean;
  firebaseProjectId: string | null;
  missingConfigFields: string[];
  configInvalidReason: string | null;
  user: User | null;
  emailVerified: boolean;
  needsEmailVerification: boolean;
  authReady: boolean;
  authLoading: boolean;
  authError: string | null;
  clearAuthError: () => void;

  // Session mode (real Cloud Firestore workspace vs synthetic in-memory preview)
  isDemoPreview: boolean;
  demoMode: WorkspaceMode;
  hasUnsavedPreviewChanges: boolean;
  switchToDemoMode: (mode: WorkspaceMode) => void;
  resetDemoPreview: () => void;
  useRealWorkspaceMode: () => void;

  // Real workspaces list & loading/error states
  sites: Site[];
  activeSiteId: string | null;
  needsOnboarding: boolean;
  workspaceLoading: boolean;
  workspaceError: string | null;
  refreshActiveWorkspace: () => Promise<void>;
  selectSite: (siteId: string) => Promise<void>;

  // Active workspace data + deterministic derived analyses
  bundle: WorkspaceBundle;
  anomalies: AnomalyEvaluation[];
  anomaliesByRecordId: Record<string, AnomalyEvaluation>;
  overlapAudit: DatasetOverlapAudit;
  recommendations: DeterministicRecommendation[];
  goalEvaluations: GoalProgressEvaluation[];
  canWrite: boolean;
  canManageSettings: boolean;
  isSiteOwner: boolean;

  // Auth actions
  signInWithGoogle: () => Promise<ActionResult>;
  signInWithPassword: (
    email: string,
    password: string
  ) => Promise<ActionResult<{ requiresEmailVerification: boolean }>>;
  signUpWithPassword: (
    email: string,
    password: string
  ) => Promise<ActionResult<{ requiresEmailVerification: boolean; emailSent: boolean }>>;
  resendVerificationEmail: () => Promise<ActionResult>;
  refreshVerificationStatus: () => Promise<ActionResult<{ verified: boolean }>>;
  signOut: () => Promise<ActionResult>;

  // Workspace & onboarding actions
  createWorkspace: (params: {
    name: string;
    siteType: WorkspaceMode;
    defaultRatePerKwh: number;
    operatingDaysPerWeek: number | null;
    scheduleNotes: string | null;
    holidayNotes: string | null;
    initialRecord?: UsageRecordInput | null;
  }) => Promise<ActionResult<string>>;

  // Usage record CRUD
  addRecord: (input: UsageRecordInput) => Promise<ActionResult<UsageRecord>>;
  editRecord: (recordId: string, input: UsageRecordInput) => Promise<ActionResult<UsageRecord>>;
  removeRecord: (recordId: string) => Promise<ActionResult>;
  importRecordsBatch: (inputs: UsageRecordInput[]) => Promise<ActionResult<UsageRecord[]>>;

  // Settings & investigation notes
  saveWorkspaceProfile: (params: {
    name: string;
    siteType: WorkspaceMode;
    defaultRatePerKwh: number;
    operatingDaysPerWeek: number | null;
    scheduleNotes: string | null;
    holidayNotes: string | null;
  }) => Promise<ActionResult>;
  saveTariff: (
    input: Omit<TariffConfig, 'id' | 'siteId' | 'isActive' | 'updatedAt'>
  ) => Promise<ActionResult<TariffConfig>>;
  saveEmissionFactor: (
    input: Omit<EmissionFactor, 'id' | 'siteId' | 'isActive' | 'updatedAt'>
  ) => Promise<ActionResult<EmissionFactor>>;
  saveAnomalyReview: (
    evaluation: AnomalyEvaluation,
    status: AnomalyReviewStatus,
    userNote: string | null
  ) => Promise<ActionResult>;

  // Virtual Energy Auditor inventory & scenarios CRUD
  addAppliance: (input: ApplianceItemInput) => Promise<ActionResult<ApplianceItem>>;
  editAppliance: (
    applianceId: string,
    input: ApplianceItemInput
  ) => Promise<ActionResult<ApplianceItem>>;
  removeAppliance: (applianceId: string) => Promise<ActionResult>;
  saveScenario: (input: AuditorScenarioInput) => Promise<ActionResult<AuditorScenario>>;
  updateSavedScenario: (
    scenarioId: string,
    input: AuditorScenarioInput
  ) => Promise<ActionResult<AuditorScenario>>;
  duplicateScenario: (scenarioId: string) => Promise<ActionResult<AuditorScenario>>;
  removeScenario: (scenarioId: string) => Promise<ActionResult>;

  // P1C Action plan, goals, recommendation state & workspace deletion
  addAction: (input: ConservationActionInput) => Promise<ActionResult<ConservationAction>>;
  editAction: (
    actionId: string,
    input: ConservationActionInput
  ) => Promise<ActionResult<ConservationAction>>;
  removeAction: (actionId: string) => Promise<ActionResult>;
  addGoal: (input: ReductionGoalInput) => Promise<ActionResult<ReductionGoal>>;
  editGoal: (goalId: string, input: ReductionGoalInput) => Promise<ActionResult<ReductionGoal>>;
  removeGoal: (goalId: string) => Promise<ActionResult>;
  setRecommendationState: (
    recommendationKey: string,
    state: RecommendationReviewState
  ) => Promise<ActionResult>;
  deleteActiveWorkspace: () => Promise<ActionResult>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function makePreviewId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function sortRecordsAscending(records: UsageRecord[]): UsageRecord[] {
  return [...records].sort(
    (a, b) => a.periodStart.localeCompare(b.periodStart) || a.periodEnd.localeCompare(b.periodEnd)
  );
}

export const WorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState<boolean>(false);
  const [authReady, setAuthReady] = useState<boolean>(!isFirebaseConfigured);
  const [authLoading, setAuthLoading] = useState<boolean>(isFirebaseConfigured);
  const [authError, setAuthError] = useState<string | null>(null);

  // Interactive in-memory preview bundles (isolated per demo mode; never persisted to Firestore)
  const [demoMode, setDemoMode] = useState<WorkspaceMode>('school');
  const [demoBundles, setDemoBundles] = useState<Record<WorkspaceMode, WorkspaceBundle>>(() => ({
    school: createInitialDemoBundle('school'),
    household: createInitialDemoBundle('household'),
  }));
  const [demoDirty, setDemoDirty] = useState<Record<WorkspaceMode, boolean>>({
    school: false,
    household: false,
  });

  // When a signed-in user deliberately explores demo mode, allow switching back seamlessly
  const [forceDemoMode, setForceDemoMode] = useState<boolean>(!isFirebaseConfigured);

  // Real authenticated Cloud Firestore workspace state
  const [sites, setSites] = useState<Site[]>([]);
  const [activeSiteId, setActiveSiteId] = useState<string | null>(null);
  const [realBundle, setRealBundle] = useState<WorkspaceBundle | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState<boolean>(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [sitesLoadedOnce, setSitesLoadedOnce] = useState<boolean>(false);

  const isVerifiedSignedIn = Boolean(isFirebaseConfigured && user && emailVerified);
  const needsEmailVerification = Boolean(isFirebaseConfigured && user && !emailVerified);
  const isDemoPreview = !isVerifiedSignedIn || forceDemoMode;

  const loadSitesAndBundle = useCallback(
    async (uid: string, displayName: string | null, preferredSiteId?: string | null) => {
      if (!isFirebaseConfigured) return;
      setWorkspaceLoading(true);
      setWorkspaceError(null);
      try {
        await ensureUserProfile(uid, displayName);
        const fetchedSites = await fetchUserSites(uid);
        setSites(fetchedSites);
        setSitesLoadedOnce(true);

        if (fetchedSites.length === 0) {
          setActiveSiteId(null);
          setRealBundle(null);
          return;
        }

        const targetSite =
          (preferredSiteId && fetchedSites.find((s) => s.id === preferredSiteId)) ||
          fetchedSites[0];

        setActiveSiteId(targetSite.id);
        const loadedBundle = await fetchWorkspaceBundle(targetSite);
        setRealBundle(loadedBundle);
      } catch (err) {
        setWorkspaceError(formatFirebaseError(err, 'Failed to load workspace data.'));
      } finally {
        setWorkspaceLoading(false);
      }
    },
    []
  );

  // Restore Firebase Auth session & subscribe to auth state changes
  useEffect(() => {
    const authClient = auth;
    if (!authClient) {
      setAuthReady(true);
      setAuthLoading(false);
      return;
    }

    let cancelled = false;

    const unsubscribe = onAuthStateChanged(
      authClient,
      (nextUser) => {
        if (cancelled) return;
        setUser(nextUser);
        setEmailVerified(Boolean(nextUser?.emailVerified));
        setAuthReady(true);
        setAuthLoading(false);

        if (nextUser && nextUser.emailVerified) {
          setAuthError(null);
          setForceDemoMode(false);
          void loadSitesAndBundle(nextUser.uid, nextUser.displayName ?? null);
        } else if (nextUser && !nextUser.emailVerified) {
          // Hold off Firestore queries until email_verified claim is true
          setSites([]);
          setActiveSiteId(null);
          setRealBundle(null);
          setSitesLoadedOnce(false);
          setWorkspaceError(null);
        } else {
          setSites([]);
          setActiveSiteId(null);
          setRealBundle(null);
          setSitesLoadedOnce(false);
          setWorkspaceError(null);
        }
      },
      (err) => {
        if (cancelled) return;
        setAuthError(formatFirebaseError(err, 'Unable to verify authentication state.'));
        setAuthReady(true);
        setAuthLoading(false);
      }
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [loadSitesAndBundle]);

  const activeBundle: WorkspaceBundle = useMemo(() => {
    if (!isDemoPreview && realBundle) {
      return realBundle;
    }
    return demoBundles[demoMode];
  }, [isDemoPreview, realBundle, demoBundles, demoMode]);

  const anomalies = useMemo(
    () => analyzeUsageAnomalies(activeBundle.records, undefined, activeBundle.anomalyReviews),
    [activeBundle.records, activeBundle.anomalyReviews]
  );

  const anomaliesByRecordId = useMemo(() => {
    const map: Record<string, AnomalyEvaluation> = {};
    for (const item of anomalies) {
      map[item.usageRecordId] = item;
    }
    return map;
  }, [anomalies]);

  const overlapAudit = useMemo(
    () => detectDatasetOverlaps(activeBundle.records),
    [activeBundle.records]
  );

  const recommendations = useMemo(
    () => generateDeterministicRecommendations(activeBundle, anomalies, overlapAudit),
    [activeBundle, anomalies, overlapAudit]
  );

  const goalEvaluations = useMemo(
    () =>
      evaluateAllGoals(
        activeBundle.goals,
        activeBundle.records,
        activeBundle.tariff,
        activeBundle.scenarios
      ),
    [activeBundle.goals, activeBundle.records, activeBundle.tariff, activeBundle.scenarios]
  );

  const role = activeBundle.site.role;
  const canWrite = isDemoPreview || role === 'owner' || role === 'admin' || role === 'member';
  const canManageSettings = isDemoPreview || role === 'owner' || role === 'admin';
  const isSiteOwner = !isDemoPreview && role === 'owner';
  const needsOnboarding = Boolean(
    isVerifiedSignedIn && !forceDemoMode && sitesLoadedOnce && sites.length === 0
  );

  const switchToDemoMode = useCallback((mode: WorkspaceMode) => {
    setDemoMode(mode);
    setForceDemoMode(true);
  }, []);

  const useRealWorkspaceMode = useCallback(() => {
    if (isVerifiedSignedIn && user) {
      setForceDemoMode(false);
      if (!realBundle && !workspaceLoading) {
        void loadSitesAndBundle(user.uid, user.displayName ?? null, activeSiteId);
      }
    }
  }, [isVerifiedSignedIn, user, realBundle, workspaceLoading, loadSitesAndBundle, activeSiteId]);

  const resetDemoPreview = useCallback(() => {
    setDemoBundles((prev) => ({
      ...prev,
      [demoMode]: createInitialDemoBundle(demoMode),
    }));
    setDemoDirty((prev) => ({
      ...prev,
      [demoMode]: false,
    }));
  }, [demoMode]);

  const selectSite = useCallback(
    async (siteId: string) => {
      const target = sites.find((s) => s.id === siteId);
      if (!target) return;
      setForceDemoMode(false);
      setActiveSiteId(target.id);
      setWorkspaceLoading(true);
      setWorkspaceError(null);
      try {
        const nextBundle = await fetchWorkspaceBundle(target);
        setRealBundle(nextBundle);
      } catch (err) {
        setWorkspaceError(formatFirebaseError(err, 'Could not load selected workspace.'));
      } finally {
        setWorkspaceLoading(false);
      }
    },
    [sites]
  );

  const refreshActiveWorkspace = useCallback(async () => {
    if (isDemoPreview || !user || !emailVerified) return;
    await loadSitesAndBundle(user.uid, user.displayName ?? null, activeSiteId);
  }, [isDemoPreview, user, emailVerified, loadSitesAndBundle, activeSiteId]);

  // -------------------------------------------------------------------------
  // Authentication Actions (Firebase Auth)
  // -------------------------------------------------------------------------
  const signInWithGoogle = useCallback(async (): Promise<ActionResult> => {
    setAuthError(null);
    const authClient = auth;
    if (!authClient) {
      const msg = 'Firebase is not configured. Complete Firebase setup to enable Google Sign-In.';
      setAuthError(msg);
      return { ok: false, error: msg };
    }

    try {
      await signInWithPopup(authClient, googleProvider);
      return { ok: true };
    } catch (err) {
      const msg = formatFirebaseError(err, 'Google Sign-In could not be completed.');
      setAuthError(msg);
      return { ok: false, error: msg };
    }
  }, []);

  const signInWithPassword = useCallback(
    async (
      email: string,
      password: string
    ): Promise<ActionResult<{ requiresEmailVerification: boolean }>> => {
      setAuthError(null);
      const authClient = auth;
      if (!authClient) {
        const msg = 'Firebase is not configured. Email sign-in requires a connected project.';
        setAuthError(msg);
        return { ok: false, error: msg };
      }
      try {
        const credential = await signInWithEmailAndPassword(authClient, email.trim(), password);
        return {
          ok: true,
          data: { requiresEmailVerification: !credential.user.emailVerified },
        };
      } catch (err) {
        const msg = formatFirebaseError(err, 'Invalid email or password.');
        setAuthError(msg);
        return { ok: false, error: msg };
      }
    },
    []
  );

  const signUpWithPassword = useCallback(
    async (
      email: string,
      password: string
    ): Promise<ActionResult<{ requiresEmailVerification: boolean; emailSent: boolean }>> => {
      setAuthError(null);
      const authClient = auth;
      if (!authClient) {
        const msg = 'Firebase is not configured. Account creation requires a connected project.';
        setAuthError(msg);
        return { ok: false, error: msg };
      }
      try {
        const credential = await createUserWithEmailAndPassword(authClient, email.trim(), password);
        let emailSent = false;
        if (!credential.user.emailVerified) {
          try {
            await sendEmailVerification(credential.user);
            emailSent = true;
          } catch {
            emailSent = false;
          }
        }
        return {
          ok: true,
          data: {
            requiresEmailVerification: !credential.user.emailVerified,
            emailSent,
          },
        };
      } catch (err) {
        const msg = formatFirebaseError(err, 'Could not create account.');
        setAuthError(msg);
        return { ok: false, error: msg };
      }
    },
    []
  );

  const resendVerificationEmail = useCallback(async (): Promise<ActionResult> => {
    setAuthError(null);
    const current = auth?.currentUser;
    if (!current) {
      return { ok: false, error: 'Sign in first to request a verification email.' };
    }
    try {
      await sendEmailVerification(current);
      return { ok: true };
    } catch (err) {
      const msg = formatFirebaseError(err, 'Could not send verification email right now.');
      setAuthError(msg);
      return { ok: false, error: msg };
    }
  }, []);

  const refreshVerificationStatus = useCallback(async (): Promise<
    ActionResult<{ verified: boolean }>
  > => {
    setAuthError(null);
    const current = auth?.currentUser;
    if (!current) {
      return { ok: false, error: 'No active account session found.' };
    }
    try {
      await reload(current);
      // Force-refresh ID token so Firestore Security Rules immediately receive updated email_verified claim
      await current.getIdToken(true);
      const verified = Boolean(current.emailVerified);
      setEmailVerified(verified);
      if (verified) {
        setForceDemoMode(false);
        await loadSitesAndBundle(current.uid, current.displayName ?? null);
      }
      return { ok: true, data: { verified } };
    } catch (err) {
      const msg = formatFirebaseError(err, 'Could not refresh verification status.');
      setAuthError(msg);
      return { ok: false, error: msg };
    }
  }, [loadSitesAndBundle]);

  const signOut = useCallback(async (): Promise<ActionResult> => {
    setAuthError(null);
    const authClient = auth;
    if (!authClient) {
      setForceDemoMode(true);
      return { ok: true };
    }
    try {
      await firebaseSignOut(authClient);
      setForceDemoMode(true);
      return { ok: true };
    } catch (err) {
      const msg = formatFirebaseError(err, 'Could not sign out.');
      setAuthError(msg);
      return { ok: false, error: msg };
    }
  }, []);

  // -------------------------------------------------------------------------
  // Workspace Creation (Onboarding — Real Workspaces Only)
  // -------------------------------------------------------------------------
  const createWorkspace = useCallback(
    async (params: {
      name: string;
      siteType: WorkspaceMode;
      defaultRatePerKwh: number;
      operatingDaysPerWeek: number | null;
      scheduleNotes: string | null;
      holidayNotes: string | null;
      initialRecord?: UsageRecordInput | null;
    }): Promise<ActionResult<string>> => {
      if (!isFirebaseConfigured || !user) {
        return {
          ok: false,
          error: 'Sign in with a verified account to create a persistent workspace.',
        };
      }
      if (!emailVerified) {
        return {
          ok: false,
          error: 'Verify your email address before creating a workspace.',
        };
      }
      try {
        await ensureUserProfile(user.uid, user.displayName ?? null);
        const siteId = await createSiteWithOwner(params, user.uid);
        setForceDemoMode(false);
        await loadSitesAndBundle(user.uid, user.displayName ?? null, siteId);
        return { ok: true, data: siteId };
      } catch (err) {
        return {
          ok: false,
          error: formatFirebaseError(err, 'Could not create workspace.'),
        };
      }
    },
    [user, emailVerified, loadSitesAndBundle]
  );

  // -------------------------------------------------------------------------
  // Usage Record CRUD (Confirmed Firestore Persistence OR Unsaved In-Memory Preview)
  // -------------------------------------------------------------------------
  const addRecord = useCallback(
    async (input: UsageRecordInput): Promise<ActionResult<UsageRecord>> => {
      const dupCheck = findDuplicateAndOverlappingRecords(
        { periodStart: input.periodStart, periodEnd: input.periodEnd },
        activeBundle.records
      );
      if (dupCheck.exactDuplicates.length > 0) {
        return {
          ok: false,
          error: 'A record with this exact start and end date already exists in this workspace.',
        };
      }

      if (isDemoPreview) {
        const now = new Date().toISOString();
        const created: UsageRecord = {
          id: makePreviewId('preview-rec'),
          siteId: activeBundle.site.id,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          consumptionKwh: input.consumptionKwh,
          actualCostInr: input.actualCostInr,
          source: input.source ?? 'manual',
          notes: input.notes,
          isSynthetic: false,
          createdAt: now,
          updatedAt: now,
        };
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            records: sortRecordsAscending([...prev[demoMode].records, created]),
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, data: created, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit adding records to this workspace.' };
      }

      try {
        const persisted = await insertUsageRecord(activeBundle.site.id, input, user.uid);
        setRealBundle((prev) =>
          prev
            ? { ...prev, records: sortRecordsAscending([...prev.records, persisted]) }
            : prev
        );
        return { ok: true, data: persisted, isUnsavedPreview: false };
      } catch (err) {
        return { ok: false, error: formatFirebaseError(err, 'Could not save electricity record.') };
      }
    },
    [activeBundle.records, activeBundle.site.id, isDemoPreview, demoMode, canWrite, user]
  );

  const editRecord = useCallback(
    async (recordId: string, input: UsageRecordInput): Promise<ActionResult<UsageRecord>> => {
      const dupCheck = findDuplicateAndOverlappingRecords(
        { periodStart: input.periodStart, periodEnd: input.periodEnd },
        activeBundle.records,
        recordId
      );
      if (dupCheck.exactDuplicates.length > 0) {
        return {
          ok: false,
          error: 'Another record with this exact start and end date already exists.',
        };
      }

      const existingRecord = activeBundle.records.find((r) => r.id === recordId);
      if (!existingRecord) {
        return { ok: false, error: 'Record not found.' };
      }

      if (isDemoPreview) {
        const updated: UsageRecord = {
          ...existingRecord,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          consumptionKwh: input.consumptionKwh,
          actualCostInr: input.actualCostInr,
          notes: input.notes,
          updatedAt: new Date().toISOString(),
        };
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            records: sortRecordsAscending(
              prev[demoMode].records.map((r) => (r.id === recordId ? updated : r))
            ),
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, data: updated, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit editing records.' };
      }

      try {
        const { record: persisted, migratedReview, oldId } = await updateUsageRecord(
          activeBundle.site.id,
          existingRecord,
          input,
          user.uid
        );
        setRealBundle((prev) => {
          if (!prev) return prev;
          const nextReviews = { ...prev.anomalyReviews };
          if (oldId !== persisted.id) {
            delete nextReviews[oldId];
            if (migratedReview) {
              nextReviews[persisted.id] = migratedReview;
            }
          }
          return {
            ...prev,
            records: sortRecordsAscending(
              prev.records.map((r) => (r.id === oldId ? persisted : r))
            ),
            anomalyReviews: nextReviews,
          };
        });
        return { ok: true, data: persisted, isUnsavedPreview: false };
      } catch (err) {
        return {
          ok: false,
          error: formatFirebaseError(err, 'Could not update electricity record.'),
        };
      }
    },
    [activeBundle.records, activeBundle.site.id, isDemoPreview, demoMode, canWrite, user]
  );

  const removeRecord = useCallback(
    async (recordId: string): Promise<ActionResult> => {
      if (isDemoPreview) {
        setDemoBundles((prev) => {
          const nextReviews = { ...prev[demoMode].anomalyReviews };
          delete nextReviews[recordId];
          return {
            ...prev,
            [demoMode]: {
              ...prev[demoMode],
              records: prev[demoMode].records.filter((r) => r.id !== recordId),
              anomalyReviews: nextReviews,
            },
          };
        });
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit deleting records.' };
      }

      try {
        await deleteUsageRecord(activeBundle.site.id, recordId);
        setRealBundle((prev) => {
          if (!prev) return prev;
          const nextReviews = { ...prev.anomalyReviews };
          delete nextReviews[recordId];
          return {
            ...prev,
            records: prev.records.filter((r) => r.id !== recordId),
            anomalyReviews: nextReviews,
          };
        });
        return { ok: true, isUnsavedPreview: false };
      } catch (err) {
        return {
          ok: false,
          error: formatFirebaseError(err, 'Could not delete electricity record.'),
        };
      }
    },
    [activeBundle.site.id, isDemoPreview, demoMode, canWrite, user]
  );

  const importRecordsBatch = useCallback(
    async (inputs: UsageRecordInput[]): Promise<ActionResult<UsageRecord[]>> => {
      if (inputs.length === 0) {
        return { ok: true, data: [], isUnsavedPreview: isDemoPreview };
      }

      if (isDemoPreview) {
        const now = new Date().toISOString();
        const created: UsageRecord[] = inputs.map((input) => ({
          id: makePreviewId('preview-csv'),
          siteId: activeBundle.site.id,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          consumptionKwh: input.consumptionKwh,
          actualCostInr: input.actualCostInr,
          source: 'csv_import',
          notes: input.notes,
          isSynthetic: false,
          createdAt: now,
          updatedAt: now,
        }));
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            records: sortRecordsAscending([...prev[demoMode].records, ...created]),
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, data: created, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit importing records.' };
      }

      try {
        const persisted = await insertUsageRecordsBatch(activeBundle.site.id, inputs, user.uid);
        setRealBundle((prev) =>
          prev
            ? { ...prev, records: sortRecordsAscending([...prev.records, ...persisted]) }
            : prev
        );
        return { ok: true, data: persisted, isUnsavedPreview: false };
      } catch (err) {
        return {
          ok: false,
          error: formatFirebaseError(err, 'Could not save imported CSV records.'),
        };
      }
    },
    [activeBundle.site.id, isDemoPreview, demoMode, canWrite, user]
  );

  // -------------------------------------------------------------------------
  // Settings & Investigation Reviews
  // -------------------------------------------------------------------------
  const saveWorkspaceProfile = useCallback(
    async (params: {
      name: string;
      siteType: WorkspaceMode;
      defaultRatePerKwh: number;
      operatingDaysPerWeek: number | null;
      scheduleNotes: string | null;
      holidayNotes: string | null;
    }): Promise<ActionResult> => {
      if (isDemoPreview) {
        const now = new Date().toISOString();
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            site: {
              ...prev[demoMode].site,
              name: params.name.trim(),
              siteType: params.siteType,
              defaultRatePerKwh: params.defaultRatePerKwh,
              updatedAt: now,
            },
            profile: {
              ...prev[demoMode].profile,
              operatingDaysPerWeek: params.operatingDaysPerWeek,
              scheduleNotes: params.scheduleNotes,
              holidayNotes: params.holidayNotes,
              updatedAt: now,
            },
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, isUnsavedPreview: true };
      }

      if (!canManageSettings || !user) {
        return { ok: false, error: 'Only workspace owners or admins can update settings.' };
      }

      try {
        await updateWorkspaceSettings(
          {
            siteId: activeBundle.site.id,
            ...params,
          },
          user.uid
        );
        await loadSitesAndBundle(user.uid, user.displayName ?? null, activeBundle.site.id);
        return { ok: true, isUnsavedPreview: false };
      } catch (err) {
        return {
          ok: false,
          error: formatFirebaseError(err, 'Could not save workspace settings.'),
        };
      }
    },
    [isDemoPreview, demoMode, canManageSettings, user, activeBundle.site.id, loadSitesAndBundle]
  );

  const saveTariff = useCallback(
    async (
      input: Omit<TariffConfig, 'id' | 'siteId' | 'isActive' | 'updatedAt'>
    ): Promise<ActionResult<TariffConfig>> => {
      if (isDemoPreview) {
        const updated: TariffConfig = {
          ...activeBundle.tariff,
          ...input,
          name: input.name.trim(),
          updatedAt: new Date().toISOString(),
        };
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            tariff: updated,
            site:
              input.tariffType === 'flat'
                ? { ...prev[demoMode].site, defaultRatePerKwh: input.flatRatePerKwh }
                : prev[demoMode].site,
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, data: updated, isUnsavedPreview: true };
      }

      if (!canManageSettings || !user) {
        return { ok: false, error: 'Only workspace owners or admins can change tariffs.' };
      }

      try {
        const saved = await saveTariffConfig(activeBundle.site.id, input);
        setRealBundle((prev) => (prev ? { ...prev, tariff: saved } : prev));
        return { ok: true, data: saved, isUnsavedPreview: false };
      } catch (err) {
        return {
          ok: false,
          error: formatFirebaseError(err, 'Could not save tariff configuration.'),
        };
      }
    },
    [isDemoPreview, demoMode, activeBundle.tariff, activeBundle.site.id, canManageSettings, user]
  );

  const saveEmissionFactor = useCallback(
    async (
      input: Omit<EmissionFactor, 'id' | 'siteId' | 'isActive' | 'updatedAt'>
    ): Promise<ActionResult<EmissionFactor>> => {
      if (isDemoPreview) {
        const updated: EmissionFactor = {
          ...activeBundle.emissionFactor,
          ...input,
          updatedAt: new Date().toISOString(),
        };
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            emissionFactor: updated,
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, data: updated, isUnsavedPreview: true };
      }

      if (!canManageSettings || !user) {
        return { ok: false, error: 'Only workspace owners or admins can change emission factors.' };
      }

      try {
        const saved = await saveEmissionFactorConfig(activeBundle.site.id, input);
        setRealBundle((prev) => (prev ? { ...prev, emissionFactor: saved } : prev));
        return { ok: true, data: saved, isUnsavedPreview: false };
      } catch (err) {
        return {
          ok: false,
          error: formatFirebaseError(err, 'Could not save emission factor.'),
        };
      }
    },
    [
      isDemoPreview,
      demoMode,
      activeBundle.emissionFactor,
      activeBundle.site.id,
      canManageSettings,
      user,
    ]
  );

  const saveAnomalyReview = useCallback(
    async (
      evaluation: AnomalyEvaluation,
      status: AnomalyReviewStatus,
      userNote: string | null
    ): Promise<ActionResult> => {
      if (isDemoPreview) {
        const now = new Date().toISOString();
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            anomalyReviews: {
              ...prev[demoMode].anomalyReviews,
              [evaluation.usageRecordId]: {
                id: makePreviewId('preview-anom'),
                siteId: activeBundle.site.id,
                usageRecordId: evaluation.usageRecordId,
                status,
                userNote,
                updatedAt: now,
              },
            },
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit updating investigation notes.' };
      }

      try {
        const saved = await upsertAnomalyReview(
          activeBundle.site.id,
          evaluation,
          status,
          userNote,
          user.uid
        );
        setRealBundle((prev) =>
          prev
            ? {
                ...prev,
                anomalyReviews: {
                  ...prev.anomalyReviews,
                  [evaluation.usageRecordId]: saved,
                },
              }
            : prev
        );
        return { ok: true, isUnsavedPreview: false };
      } catch (err) {
        return {
          ok: false,
          error: formatFirebaseError(err, 'Could not save investigation note.'),
        };
      }
    },
    [isDemoPreview, demoMode, activeBundle.site.id, canWrite, user]
  );

  // -------------------------------------------------------------------------
  // Virtual Energy Auditor — Appliances & Saved Scenarios CRUD
  // -------------------------------------------------------------------------
  const addAppliance = useCallback(
    async (input: ApplianceItemInput): Promise<ActionResult<ApplianceItem>> => {
      if (isDemoPreview) {
        const now = new Date().toISOString();
        const created: ApplianceItem = {
          id: makePreviewId('preview-app'),
          siteId: activeBundle.site.id,
          name: input.name.trim(),
          category: input.category,
          quantity: Math.trunc(input.quantity),
          powerWatts: input.powerWatts,
          hoursPerDay: input.hoursPerDay,
          daysPerMonth: Math.trunc(input.daysPerMonth),
          dutyCycle: input.dutyCycle,
          standbyWatts: input.standbyWatts,
          standbyHoursPerDay: Math.min(input.standbyHoursPerDay, Math.max(0, 24 - input.hoursPerDay)),
          notes: input.notes ? input.notes.trim() || null : null,
          sourcePresetKey: input.sourcePresetKey ?? null,
          createdAt: now,
          updatedAt: now,
        };
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            appliances: [...prev[demoMode].appliances, created],
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, data: created, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit adding appliances to this workspace.' };
      }

      try {
        const persisted = await insertAppliance(activeBundle.site.id, input, user.uid);
        setRealBundle((prev) =>
          prev ? { ...prev, appliances: [...prev.appliances, persisted] } : prev
        );
        return { ok: true, data: persisted, isUnsavedPreview: false };
      } catch (err) {
        return { ok: false, error: formatFirebaseError(err, 'Could not save appliance.') };
      }
    },
    [isDemoPreview, activeBundle.site.id, demoMode, canWrite, user]
  );

  const editAppliance = useCallback(
    async (
      applianceId: string,
      input: ApplianceItemInput
    ): Promise<ActionResult<ApplianceItem>> => {
      const existing = activeBundle.appliances.find((a) => a.id === applianceId);
      if (!existing) {
        return { ok: false, error: 'Appliance not found.' };
      }

      if (isDemoPreview) {
        const updated: ApplianceItem = {
          ...existing,
          name: input.name.trim(),
          category: input.category,
          quantity: Math.trunc(input.quantity),
          powerWatts: input.powerWatts,
          hoursPerDay: input.hoursPerDay,
          daysPerMonth: Math.trunc(input.daysPerMonth),
          dutyCycle: input.dutyCycle,
          standbyWatts: input.standbyWatts,
          standbyHoursPerDay: Math.min(input.standbyHoursPerDay, Math.max(0, 24 - input.hoursPerDay)),
          notes: input.notes ? input.notes.trim() || null : null,
          updatedAt: new Date().toISOString(),
        };
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            appliances: prev[demoMode].appliances.map((a) => (a.id === applianceId ? updated : a)),
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, data: updated, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit editing appliances.' };
      }

      try {
        const persisted = await updateAppliance(activeBundle.site.id, existing, input);
        setRealBundle((prev) =>
          prev
            ? {
                ...prev,
                appliances: prev.appliances.map((a) => (a.id === applianceId ? persisted : a)),
              }
            : prev
        );
        return { ok: true, data: persisted, isUnsavedPreview: false };
      } catch (err) {
        return { ok: false, error: formatFirebaseError(err, 'Could not update appliance.') };
      }
    },
    [activeBundle.appliances, activeBundle.site.id, isDemoPreview, demoMode, canWrite, user]
  );

  const removeAppliance = useCallback(
    async (applianceId: string): Promise<ActionResult> => {
      if (isDemoPreview) {
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            appliances: prev[demoMode].appliances.filter((a) => a.id !== applianceId),
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit deleting appliances.' };
      }

      try {
        await deleteAppliance(activeBundle.site.id, applianceId);
        setRealBundle((prev) =>
          prev
            ? { ...prev, appliances: prev.appliances.filter((a) => a.id !== applianceId) }
            : prev
        );
        return { ok: true, isUnsavedPreview: false };
      } catch (err) {
        return { ok: false, error: formatFirebaseError(err, 'Could not delete appliance.') };
      }
    },
    [isDemoPreview, demoMode, canWrite, user, activeBundle.site.id]
  );

  const saveScenario = useCallback(
    async (input: AuditorScenarioInput): Promise<ActionResult<AuditorScenario>> => {
      if (isDemoPreview) {
        const now = new Date().toISOString();
        const created: AuditorScenario = {
          id: makePreviewId('preview-scen'),
          siteId: activeBundle.site.id,
          name: input.name.trim(),
          description: input.description ? input.description.trim() || null : null,
          applianceSnapshots: input.applianceSnapshots.map((s) => ({ ...s })),
          tariffSnapshot: {
            ...input.tariffSnapshot,
            slabs: input.tariffSnapshot.slabs.map((s) => ({ ...s })),
          },
          emissionFactorSnapshot: { ...input.emissionFactorSnapshot },
          workspaceBaselineSnapshot: { ...input.workspaceBaselineSnapshot },
          summarySnapshot: { ...input.summarySnapshot },
          createdAt: now,
          updatedAt: now,
        };
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            scenarios: [created, ...prev[demoMode].scenarios],
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, data: created, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit saving scenarios in this workspace.' };
      }

      try {
        const persisted = await insertScenario(activeBundle.site.id, input, user.uid);
        setRealBundle((prev) =>
          prev ? { ...prev, scenarios: [persisted, ...prev.scenarios] } : prev
        );
        return { ok: true, data: persisted, isUnsavedPreview: false };
      } catch (err) {
        return { ok: false, error: formatFirebaseError(err, 'Could not save scenario.') };
      }
    },
    [isDemoPreview, activeBundle.site.id, demoMode, canWrite, user]
  );

  const updateSavedScenario = useCallback(
    async (
      scenarioId: string,
      input: AuditorScenarioInput
    ): Promise<ActionResult<AuditorScenario>> => {
      const existing = activeBundle.scenarios.find((s) => s.id === scenarioId);
      if (!existing) {
        return { ok: false, error: 'Saved scenario not found.' };
      }

      if (isDemoPreview) {
        const updated: AuditorScenario = {
          ...existing,
          name: input.name.trim(),
          description: input.description ? input.description.trim() || null : null,
          applianceSnapshots: input.applianceSnapshots.map((s) => ({ ...s })),
          tariffSnapshot: {
            ...input.tariffSnapshot,
            slabs: input.tariffSnapshot.slabs.map((s) => ({ ...s })),
          },
          emissionFactorSnapshot: { ...input.emissionFactorSnapshot },
          workspaceBaselineSnapshot: { ...input.workspaceBaselineSnapshot },
          summarySnapshot: { ...input.summarySnapshot },
          updatedAt: new Date().toISOString(),
        };
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            scenarios: [
              updated,
              ...prev[demoMode].scenarios.filter((s) => s.id !== scenarioId),
            ],
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, data: updated, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit updating saved scenarios.' };
      }

      try {
        const persisted = await updateScenario(activeBundle.site.id, existing, input, user.uid);
        setRealBundle((prev) =>
          prev
            ? {
                ...prev,
                scenarios: [persisted, ...prev.scenarios.filter((s) => s.id !== scenarioId)],
              }
            : prev
        );
        return { ok: true, data: persisted, isUnsavedPreview: false };
      } catch (err) {
        return { ok: false, error: formatFirebaseError(err, 'Could not update saved scenario.') };
      }
    },
    [activeBundle.scenarios, activeBundle.site.id, isDemoPreview, demoMode, canWrite, user]
  );

  const duplicateScenario = useCallback(
    async (scenarioId: string): Promise<ActionResult<AuditorScenario>> => {
      const source = activeBundle.scenarios.find((s) => s.id === scenarioId);
      if (!source) {
        return { ok: false, error: 'Scenario to duplicate was not found.' };
      }
      const copyBase = source.name.endsWith(' (Copy)') ? source.name : `${source.name} (Copy)`;
      const copyName = copyBase.slice(0, 120);
      return saveScenario({
        name: copyName,
        description: source.description,
        applianceSnapshots: source.applianceSnapshots.map((s) => ({ ...s })),
        tariffSnapshot: {
          ...source.tariffSnapshot,
          slabs: source.tariffSnapshot.slabs.map((s) => ({ ...s })),
        },
        emissionFactorSnapshot: { ...source.emissionFactorSnapshot },
        workspaceBaselineSnapshot: { ...source.workspaceBaselineSnapshot },
        summarySnapshot: { ...source.summarySnapshot },
      });
    },
    [activeBundle.scenarios, saveScenario]
  );

  const removeScenario = useCallback(
    async (scenarioId: string): Promise<ActionResult> => {
      if (isDemoPreview) {
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            scenarios: prev[demoMode].scenarios.filter((s) => s.id !== scenarioId),
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit deleting scenarios.' };
      }

      try {
        await deleteScenario(activeBundle.site.id, scenarioId);
        setRealBundle((prev) =>
          prev
            ? { ...prev, scenarios: prev.scenarios.filter((s) => s.id !== scenarioId) }
            : prev
        );
        return { ok: true, isUnsavedPreview: false };
      } catch (err) {
        return { ok: false, error: formatFirebaseError(err, 'Could not delete saved scenario.') };
      }
    },
    [isDemoPreview, demoMode, canWrite, user, activeBundle.site.id]
  );

  // -------------------------------------------------------------------------
  // P1C — Conservation Actions, Reduction Goals, Recommendation States & Deletion
  // -------------------------------------------------------------------------
  const addAction = useCallback(
    async (input: ConservationActionInput): Promise<ActionResult<ConservationAction>> => {
      if (isDemoPreview) {
        const now = new Date().toISOString();
        const created: ConservationAction = {
          id: makePreviewId('preview-act'),
          siteId: activeBundle.site.id,
          ...input,
          title: input.title.trim(),
          completedAt: input.status === 'completed' ? now : null,
          createdAt: now,
          updatedAt: now,
        };
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            actions: [created, ...prev[demoMode].actions],
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, data: created, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit adding actions.' };
      }

      try {
        const persisted = await insertConservationAction(activeBundle.site.id, input, user.uid);
        setRealBundle((prev) =>
          prev ? { ...prev, actions: [persisted, ...prev.actions] } : prev
        );
        return { ok: true, data: persisted, isUnsavedPreview: false };
      } catch (err) {
        return { ok: false, error: formatFirebaseError(err, 'Could not save action.') };
      }
    },
    [isDemoPreview, activeBundle.site.id, demoMode, canWrite, user]
  );

  const editAction = useCallback(
    async (
      actionId: string,
      input: ConservationActionInput
    ): Promise<ActionResult<ConservationAction>> => {
      const existing = activeBundle.actions.find((a) => a.id === actionId);
      if (!existing) return { ok: false, error: 'Action not found.' };

      if (isDemoPreview) {
        const now = new Date().toISOString();
        const updated: ConservationAction = {
          ...existing,
          ...input,
          title: input.title.trim(),
          completedAt: input.status === 'completed' ? existing.completedAt ?? now : null,
          updatedAt: now,
        };
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            actions: prev[demoMode].actions.map((a) => (a.id === actionId ? updated : a)),
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, data: updated, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit updating actions.' };
      }

      try {
        const persisted = await updateConservationAction(
          activeBundle.site.id,
          existing,
          input,
          user.uid
        );
        setRealBundle((prev) =>
          prev
            ? {
                ...prev,
                actions: prev.actions.map((a) => (a.id === actionId ? persisted : a)),
              }
            : prev
        );
        return { ok: true, data: persisted, isUnsavedPreview: false };
      } catch (err) {
        return { ok: false, error: formatFirebaseError(err, 'Could not update action.') };
      }
    },
    [activeBundle.actions, activeBundle.site.id, isDemoPreview, demoMode, canWrite, user]
  );

  const removeAction = useCallback(
    async (actionId: string): Promise<ActionResult> => {
      if (isDemoPreview) {
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            actions: prev[demoMode].actions.filter((a) => a.id !== actionId),
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit deleting actions.' };
      }

      try {
        await deleteConservationAction(activeBundle.site.id, actionId);
        setRealBundle((prev) =>
          prev ? { ...prev, actions: prev.actions.filter((a) => a.id !== actionId) } : prev
        );
        return { ok: true, isUnsavedPreview: false };
      } catch (err) {
        return { ok: false, error: formatFirebaseError(err, 'Could not delete action.') };
      }
    },
    [isDemoPreview, demoMode, canWrite, user, activeBundle.site.id]
  );

  const addGoal = useCallback(
    async (input: ReductionGoalInput): Promise<ActionResult<ReductionGoal>> => {
      if (isDemoPreview) {
        const now = new Date().toISOString();
        const created: ReductionGoal = {
          id: makePreviewId('preview-goal'),
          siteId: activeBundle.site.id,
          ...input,
          title: input.title.trim(),
          createdAt: now,
          updatedAt: now,
        };
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            goals: [...prev[demoMode].goals, created],
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, data: created, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit adding goals.' };
      }

      try {
        const persisted = await insertReductionGoal(activeBundle.site.id, input, user.uid);
        setRealBundle((prev) =>
          prev ? { ...prev, goals: [...prev.goals, persisted] } : prev
        );
        return { ok: true, data: persisted, isUnsavedPreview: false };
      } catch (err) {
        return { ok: false, error: formatFirebaseError(err, 'Could not save goal.') };
      }
    },
    [isDemoPreview, activeBundle.site.id, demoMode, canWrite, user]
  );

  const editGoal = useCallback(
    async (goalId: string, input: ReductionGoalInput): Promise<ActionResult<ReductionGoal>> => {
      const existing = activeBundle.goals.find((g) => g.id === goalId);
      if (!existing) return { ok: false, error: 'Goal not found.' };

      if (isDemoPreview) {
        const updated: ReductionGoal = {
          ...existing,
          ...input,
          title: input.title.trim(),
          updatedAt: new Date().toISOString(),
        };
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            goals: prev[demoMode].goals.map((g) => (g.id === goalId ? updated : g)),
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, data: updated, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit editing goals.' };
      }

      try {
        const persisted = await updateReductionGoal(activeBundle.site.id, existing, input, user.uid);
        setRealBundle((prev) =>
          prev
            ? {
                ...prev,
                goals: prev.goals.map((g) => (g.id === goalId ? persisted : g)),
              }
            : prev
        );
        return { ok: true, data: persisted, isUnsavedPreview: false };
      } catch (err) {
        return { ok: false, error: formatFirebaseError(err, 'Could not update goal.') };
      }
    },
    [activeBundle.goals, activeBundle.site.id, isDemoPreview, demoMode, canWrite, user]
  );

  const removeGoal = useCallback(
    async (goalId: string): Promise<ActionResult> => {
      if (isDemoPreview) {
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            goals: prev[demoMode].goals.filter((g) => g.id !== goalId),
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit deleting goals.' };
      }

      try {
        await deleteReductionGoal(activeBundle.site.id, goalId);
        setRealBundle((prev) =>
          prev ? { ...prev, goals: prev.goals.filter((g) => g.id !== goalId) } : prev
        );
        return { ok: true, isUnsavedPreview: false };
      } catch (err) {
        return { ok: false, error: formatFirebaseError(err, 'Could not delete goal.') };
      }
    },
    [isDemoPreview, demoMode, canWrite, user, activeBundle.site.id]
  );

  const setRecommendationState = useCallback(
    async (
      recommendationKey: string,
      state: RecommendationReviewState
    ): Promise<ActionResult> => {
      if (isDemoPreview) {
        const now = new Date().toISOString();
        setDemoBundles((prev) => ({
          ...prev,
          [demoMode]: {
            ...prev[demoMode],
            recommendationStates: {
              ...prev[demoMode].recommendationStates,
              [recommendationKey]: {
                id: recommendationKey,
                siteId: activeBundle.site.id,
                recommendationKey,
                state,
                updatedAt: now,
              },
            },
          },
        }));
        setDemoDirty((prev) => ({ ...prev, [demoMode]: true }));
        return { ok: true, isUnsavedPreview: true };
      }

      if (!canWrite || !user) {
        return { ok: false, error: 'Your role does not permit updating recommendations.' };
      }

      try {
        const saved = await upsertRecommendationState(
          activeBundle.site.id,
          recommendationKey,
          state,
          user.uid
        );
        setRealBundle((prev) =>
          prev
            ? {
                ...prev,
                recommendationStates: {
                  ...prev.recommendationStates,
                  [recommendationKey]: saved,
                },
              }
            : prev
        );
        return { ok: true, isUnsavedPreview: false };
      } catch (err) {
        return { ok: false, error: formatFirebaseError(err, 'Could not update recommendation.') };
      }
    },
    [isDemoPreview, demoMode, activeBundle.site.id, canWrite, user]
  );

  const deleteActiveWorkspace = useCallback(async (): Promise<ActionResult> => {
    if (isDemoPreview) {
      resetDemoPreview();
      return { ok: true, isUnsavedPreview: true };
    }
    if (!user || !isSiteOwner || !activeSiteId) {
      return { ok: false, error: 'Only the workspace owner can permanently delete this workspace.' };
    }
    try {
      const report = await deleteWorkspaceCompletely(activeSiteId, user.uid);
      if (!report.completed) {
        await loadSitesAndBundle(user.uid, user.displayName ?? null, activeSiteId);
        return {
          ok: false,
          error:
            'Workspace deletion did not complete cleanly. The workspace record was kept so you can retry.',
        };
      }
      await loadSitesAndBundle(user.uid, user.displayName ?? null, null);
      return { ok: true, isUnsavedPreview: false };
    } catch (err) {
      // Always resync live state after a partial failure so removed items don't look still present
      await loadSitesAndBundle(user.uid, user.displayName ?? null, activeSiteId).catch(() => {
        // Ignore follow-up refresh error; preserve the primary deletion error message
      });
      if (err instanceof Error && err.name === 'WorkspaceDeletionIncompleteError') {
        return { ok: false, error: err.message };
      }
      return {
        ok: false,
        error: formatFirebaseError(err, 'Could not permanently delete workspace.'),
      };
    }
  }, [isDemoPreview, resetDemoPreview, user, isSiteOwner, activeSiteId, loadSitesAndBundle]);

  const value: WorkspaceContextValue = {
    firebaseConfigured: isFirebaseConfigured,
    firebaseProjectId: firebaseConfigStatus.projectId,
    missingConfigFields: firebaseConfigStatus.missingFields,
    configInvalidReason: firebaseConfigStatus.invalidReason,
    user,
    emailVerified,
    needsEmailVerification,
    authReady,
    authLoading,
    authError,
    clearAuthError: () => setAuthError(null),
    isDemoPreview,
    demoMode,
    hasUnsavedPreviewChanges: demoDirty[demoMode],
    switchToDemoMode,
    resetDemoPreview,
    useRealWorkspaceMode,
    sites,
    activeSiteId,
    needsOnboarding,
    workspaceLoading,
    workspaceError,
    refreshActiveWorkspace,
    selectSite,
    bundle: activeBundle,
    anomalies,
    anomaliesByRecordId,
    overlapAudit,
    recommendations,
    goalEvaluations,
    canWrite,
    canManageSettings,
    isSiteOwner,
    signInWithGoogle,
    signInWithPassword,
    signUpWithPassword,
    resendVerificationEmail,
    refreshVerificationStatus,
    signOut,
    createWorkspace,
    addRecord,
    editRecord,
    removeRecord,
    importRecordsBatch,
    saveWorkspaceProfile,
    saveTariff,
    saveEmissionFactor,
    saveAnomalyReview,
    addAppliance,
    editAppliance,
    removeAppliance,
    saveScenario,
    updateSavedScenario,
    duplicateScenario,
    removeScenario,
    addAction,
    editAction,
    removeAction,
    addGoal,
    editGoal,
    removeGoal,
    setRecommendationState,
    deleteActiveWorkspace,
  };

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
};

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used inside a WorkspaceProvider.');
  }
  return ctx;
}
