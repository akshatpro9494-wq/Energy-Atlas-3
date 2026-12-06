import { lazy, Suspense, useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { AnimatePresence, domAnimation, LazyMotion, m, MotionConfig } from 'motion/react';
import { AppShell } from './components/AppShell';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CopilotProvider } from './context/CopilotContext';
import { LanguageProvider } from './context/LanguageContext';
import { WorkspaceProvider, useWorkspace } from './context/WorkspaceContext';
import { LandingPage } from './features/landing/LandingPage';
import { CsvImportDialog } from './features/records/CsvImportDialog';
import { DeleteRecordDialog } from './features/records/DeleteRecordDialog';
import { RecordDialog } from './features/records/RecordDialog';
import type {
  ActionResult,
  AnalysisTab,
  AppRoute,
  UsageRecord,
  UsageRecordInput,
  WorkspaceMode,
} from './types/energy';

const ClaudeCopilot = lazy(() => import('./components/ClaudeCopilot').then((mod) => ({ default: mod.ClaudeCopilot })));

// Route-level code splitting for lean initial loads (P2 performance optimization)
const AuthPage = lazy(() =>
  import('./features/auth/AuthPage').then((m) => ({ default: m.AuthPage }))
);
const OnboardingFlow = lazy(() =>
  import('./features/onboarding/OnboardingFlow').then((m) => ({ default: m.OnboardingFlow }))
);
const OverviewDashboard = lazy(() =>
  import('./features/dashboard/OverviewDashboard').then((m) => ({
    default: m.OverviewDashboard,
  }))
);
const EnergyAnalysisPage = lazy(() =>
  import('./features/analysis/EnergyAnalysisPage').then((m) => ({
    default: m.EnergyAnalysisPage,
  }))
);
const VirtualAuditor = lazy(() =>
  import('./features/calculator/VirtualAuditor').then((m) => ({ default: m.VirtualAuditor }))
);
const ActionPlanPage = lazy(() =>
  import('./features/actions/ActionPlanPage').then((m) => ({ default: m.ActionPlanPage }))
);
const ReportsPage = lazy(() =>
  import('./features/reports/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const LearnPage = lazy(() =>
  import('./features/learn/LearnPage').then((m) => ({ default: m.LearnPage }))
);
const SettingsPage = lazy(() =>
  import('./features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);

const ROUTE_PATHS: Record<AppRoute, string> = {
  landing: '/',
  auth: '/auth',
  onboarding: '/onboarding',
  overview: '/overview',
  analysis: '/analysis',
  auditor: '/auditor',
  actions: '/actions',
  reports: '/reports',
  learn: '/learn',
  settings: '/settings',
};

const ROUTE_TITLES: Record<AppRoute, string> = {
  landing: 'WattWise — Understand. Optimize. Conserve.',
  auth: 'Sign in — WattWise',
  onboarding: 'Create workspace — WattWise',
  overview: 'Overview — WattWise',
  analysis: 'Energy analysis — WattWise',
  auditor: 'Virtual auditor — WattWise',
  actions: 'Action plan — WattWise',
  reports: 'Reports — WattWise',
  learn: 'Learn — WattWise',
  settings: 'Settings — WattWise',
};

function resolveRouteFromPathname(pathname: string): AppRoute {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  const match = (Object.entries(ROUTE_PATHS) as Array<[AppRoute, string]>).find(
    ([, path]) => path === normalized
  );
  return match ? match[0] : 'landing';
}

function RouteLoadingFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="py-16 flex items-center justify-center gap-2.5 text-sm text-[#586B60]"
    >
      <Loader2 className="h-4 w-4 animate-spin text-[#193C31]" aria-hidden="true" />
      <span>Loading WattWise…</span>
    </div>
  );
}

function WattWiseAppContent() {
  const {
    user,
    emailVerified,
    needsEmailVerification,
    authLoading,
    firebaseConfigured,
    isDemoPreview,
    demoMode,
    sites,
    needsOnboarding,
    bundle,
    switchToDemoMode,
    useRealWorkspaceMode,
    addRecord,
    editRecord,
    removeRecord,
    importRecordsBatch,
  } = useWorkspace();

  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window !== 'undefined' ? resolveRouteFromPathname(window.location.pathname) : 'landing'
  );

  // Sync browser URL & branded document title so direct links and refreshes work on Cloud Run & Vercel
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = ROUTE_TITLES[route];
    }
    if (typeof window !== 'undefined') {
      const targetPath = ROUTE_PATHS[route];
      const currentPath = window.location.pathname.replace(/\/+$/, '') || '/';
      if (currentPath !== targetPath) {
        try {
          window.history.pushState({ route }, '', targetPath);
        } catch {
          // Ignore pushState restrictions in sandboxed environments
        }
      }
    }
  }, [route]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      setRoute(resolveRouteFromPathname(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const [analysisTab, setAnalysisTab] = useState<AnalysisTab>('history');
  const [pendingInvestigationId, setPendingInvestigationId] = useState<string | null>(null);
  const [pendingScenarioId, setPendingScenarioId] = useState<string | null>(null);
  const [authReason, setAuthReason] = useState<string | null>(null);

  // Shared record CRUD dialogs
  const [recordDialogState, setRecordDialogState] = useState<{
    open: boolean;
    mode: 'create' | 'edit';
    record: UsageRecord | null;
  }>({ open: false, mode: 'create', record: null });
  const [deletingRecord, setDeletingRecord] = useState<UsageRecord | null>(null);
  const [csvDialogOpen, setCsvDialogOpen] = useState(false);

  // Confirmed feedback toast (only displayed after persistence resolves ok: true)
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Automatic routing for signed-in verified users needing onboarding
  useEffect(() => {
    if (authLoading) return;
    if (
      needsOnboarding &&
      (route === 'auth' ||
        route === 'overview' ||
        route === 'analysis' ||
        route === 'actions' ||
        route === 'reports' ||
        route === 'settings')
    ) {
      setRoute('onboarding');
      return;
    }
    if (user && emailVerified && !isDemoPreview && sites.length > 0 && route === 'auth') {
      setRoute('overview');
    }
  }, [authLoading, needsOnboarding, user, emailVerified, isDemoPreview, sites.length, route]);

  // Protected route guard for onboarding (requires authenticated verified user)
  useEffect(() => {
    if (
      !authLoading &&
      route === 'onboarding' &&
      (!firebaseConfigured || !user || !emailVerified)
    ) {
      setAuthReason(
        needsEmailVerification
          ? 'Verify your email address before creating a persistent WattWise workspace.'
          : 'Sign in to create and save a new WattWise workspace.'
      );
      setRoute('auth');
    }
  }, [authLoading, route, firebaseConfigured, user, emailVerified, needsEmailVerification]);

  const handleNavigate = (
    target: AppRoute,
    options?: { tab?: AnalysisTab; investigationId?: string; scenarioId?: string }
  ) => {
    if (target === 'onboarding' && (!firebaseConfigured || !user || !emailVerified)) {
      setAuthReason(
        needsEmailVerification
          ? 'Verify your email address before creating a persistent workspace.'
          : 'Sign in to create a persistent workspace.'
      );
      setRoute('auth');
      return;
    }
    if (target !== 'auth') {
      setAuthReason(null);
    }
    if (options?.tab) {
      setAnalysisTab(options.tab);
    }
    if (options?.investigationId) {
      setPendingInvestigationId(options.investigationId);
    }
    if (options?.scenarioId) {
      setPendingScenarioId(options.scenarioId);
    }
    setRoute(target);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleEnterDemo = (target: 'overview' | 'auditor', selectedMode: WorkspaceMode) => {
    switchToDemoMode(selectedMode);
    setAuthReason(null);
    setRoute(target);
  };

  const handleOpenSavedWorkspace = () => {
    if (needsEmailVerification) {
      setRoute('auth');
      return;
    }
    useRealWorkspaceMode();
    if (needsOnboarding) {
      setRoute('onboarding');
    } else {
      setRoute('overview');
    }
  };

  const handleSaveRecord = async (
    input: UsageRecordInput
  ): Promise<ActionResult<UsageRecord>> => {
    const res =
      recordDialogState.mode === 'edit' && recordDialogState.record
        ? await editRecord(recordDialogState.record.id, input)
        : await addRecord(input);

    if (res.ok) {
      if (res.isUnsavedPreview) {
        setToast(
          recordDialogState.mode === 'edit'
            ? 'Record updated in temporary demo preview (unsaved).'
            : 'Record added to temporary demo preview (unsaved).'
        );
      } else {
        setToast(
          recordDialogState.mode === 'edit'
            ? 'Electricity record updated and saved.'
            : 'Electricity record saved to your workspace.'
        );
      }
    }
    return res;
  };

  const handleDeleteRecord = async (recordId: string): Promise<ActionResult> => {
    const res = await removeRecord(recordId);
    if (res.ok) {
      setToast(
        res.isUnsavedPreview
          ? 'Record removed from temporary demo preview (unsaved).'
          : 'Electricity record deleted.'
      );
    }
    return res;
  };

  if (authLoading && (route === 'auth' || route === 'onboarding')) {
    return (
      <div className="min-h-screen bg-[#F4F3EC] text-[#193C31] flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm font-medium" role="status">
          <Loader2 className="w-5 h-5 animate-spin" />
          <span>Restoring authentication session…</span>
        </div>
      </div>
    );
  }

  if (route === 'landing') {
    return (
      <LandingPage
        mode={demoMode}
        isSignedIn={Boolean(user)}
        onEnterDemo={handleEnterDemo}
        onOpenAuth={() => handleNavigate('auth')}
        onOpenWorkspace={handleOpenSavedWorkspace}
      />
    );
  }

  if (route === 'auth') {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#F4F3EC] flex items-center justify-center">
            <RouteLoadingFallback />
          </div>
        }
      >
        <AuthPage
          reasonMessage={authReason}
          onBackToLanding={() => handleNavigate('landing')}
          onEnterDemo={(selectedMode) => handleEnterDemo('overview', selectedMode)}
          onAuthenticated={() => {
            setAuthReason(null);
            setRoute('overview');
          }}
        />
      </Suspense>
    );
  }

  if (route === 'onboarding') {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#F4F3EC] flex items-center justify-center">
            <RouteLoadingFallback />
          </div>
        }
      >
        <OnboardingFlow
          canCancel={sites.length > 0}
          onCancel={() => handleNavigate('overview')}
          onComplete={() => {
            setToast('Workspace created and saved.');
            setRoute('overview');
          }}
        />
      </Suspense>
    );
  }

  return (
    <CopilotProvider key={`${user?.uid ?? 'guest'}:${isDemoPreview ? 'demo' : bundle.site.id}`} currentRoute={route} onNotify={setToast}>
      <AppShell route={route} onNavigate={(next) => handleNavigate(next)}>
        <Suspense fallback={<RouteLoadingFallback />}>
          {route === 'overview' && (
            <OverviewDashboard
              onNavigate={handleNavigate}
              onOpenAddRecord={() =>
                setRecordDialogState({ open: true, mode: 'create', record: null })
              }
              onOpenCsvImport={() => setCsvDialogOpen(true)}
            />
          )}

          {route === 'analysis' && (
            <EnergyAnalysisPage
              activeTab={analysisTab}
              onTabChange={setAnalysisTab}
              initialInvestigationId={pendingInvestigationId}
              onConsumeInitialInvestigation={() => setPendingInvestigationId(null)}
              onOpenAddRecord={() =>
                setRecordDialogState({ open: true, mode: 'create', record: null })
              }
              onOpenEditRecord={(rec) =>
                setRecordDialogState({ open: true, mode: 'edit', record: rec })
              }
              onOpenDeleteRecord={(rec) => setDeletingRecord(rec)}
              onOpenCsvImport={() => setCsvDialogOpen(true)}
            />
          )}

          {route === 'auditor' && (
            <VirtualAuditor
              onNotify={setToast}
              onNavigate={(next) => handleNavigate(next)}
              initialScenarioId={pendingScenarioId}
              onConsumeInitialScenario={() => setPendingScenarioId(null)}
            />
          )}

          {route === 'actions' && (
            <ActionPlanPage
              onNavigate={(next) => handleNavigate(next)}
              onOpenScenario={(scenarioId) =>
                handleNavigate('auditor', { scenarioId })
              }
            />
          )}

          {route === 'reports' && <ReportsPage />}

          {route === 'learn' && <LearnPage onNavigate={(next) => handleNavigate(next)} />}

          {route === 'settings' && (
            <SettingsPage
              onOpenAuth={() => handleNavigate('auth')}
              onOpenNewWorkspace={() => handleNavigate('onboarding')}
            />
          )}
        </Suspense>
      </AppShell>
      {user && emailVerified && (
        <Suspense fallback={null}>
          <ClaudeCopilot onNavigate={handleNavigate} />
        </Suspense>
      )}

      {/* Shared validated CRUD dialogs */}
      <RecordDialog
        open={recordDialogState.open}
        mode={recordDialogState.mode}
        initialRecord={recordDialogState.record}
        existingRecords={bundle.records}
        tariff={bundle.tariff}
        isDemoPreview={isDemoPreview}
        onClose={() => setRecordDialogState({ open: false, mode: 'create', record: null })}
        onSave={handleSaveRecord}
      />

      <DeleteRecordDialog
        record={deletingRecord}
        isDemoPreview={isDemoPreview}
        onClose={() => setDeletingRecord(null)}
        onConfirm={handleDeleteRecord}
      />

      <CsvImportDialog
        open={csvDialogOpen}
        existingRecords={bundle.records}
        isDemoPreview={isDemoPreview}
        onClose={() => setCsvDialogOpen(false)}
        onImport={importRecordsBatch}
      />

      {/* Confirmed action toast (positioned above mobile bottom nav) */}
      <AnimatePresence>
        {toast && (
          <m.div
            key={toast}
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="fixed bottom-20 lg:bottom-5 right-4 z-50 max-w-sm bg-[#193C31] text-[#FFFFFF] px-4 py-3 rounded-xl border border-[#D6E7BA]/25 shadow-atlasDark text-xs font-medium flex items-center justify-between gap-3 no-print"
          >
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="p-1 rounded-lg hover:bg-[#FFFFFF]/12 shrink-0 min-h-[32px] min-w-[32px] flex items-center justify-center transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </m.div>
        )}
      </AnimatePresence>
    </CopilotProvider>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <LazyMotion features={domAnimation}>
          <LanguageProvider>
            <WorkspaceProvider>
              <WattWiseAppContent />
            </WorkspaceProvider>
          </LanguageProvider>
        </LazyMotion>
      </MotionConfig>
    </ErrorBoundary>
  );
}

export default App;
