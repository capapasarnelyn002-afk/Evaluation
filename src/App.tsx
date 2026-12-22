import React, { Suspense, lazy, useEffect } from 'react';
import { offlineQueue } from './utils/offlineQueueStore';
import { warmOfflineCache } from './utils/registerServiceWorker';
import { AppProvider, useApp } from './context/AppContext';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { EvaluationReceiptModal } from './components/EvaluationReceiptModal';
import { OfflineSyncModal } from './components/OfflineSyncModal';
import { CapstoneAboutModal } from './components/CapstoneAboutModal';
import { LoginModal } from './components/LoginModal';
import { PublicEvaluationView } from './components/PublicEvaluationView';
import { ToastContainer } from './components/ui/Toast';
import { LoaderCircle } from 'lucide-react';
import { UniversityLogo } from './components/UniversityLogo';
import { startAutoLabeling } from './utils/autoLabel';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SURVEYS_ENABLED } from './features';

// Admin screens load on demand so participants opening a public form download far less code.
const AdminDashboardView = lazy(() => import('./components/dashboards/AdminDashboardView').then(m => ({ default: m.AdminDashboardView })));

const loadPublicSurveyView = () => import('./components/PublicSurveyView').then(m => ({ default: m.PublicSurveyView }));
const PublicSurveyView = lazy(loadPublicSurveyView);

const PageLoader: React.FC = () => (
  <div className="flex min-h-[40vh] items-center justify-center text-slate-500" role="status" aria-live="polite">
    <LoaderCircle className="h-6 w-6 animate-spin" aria-hidden="true" />
    <span className="sr-only">Loading</span>
  </div>
);

const normalizeContentBlocks = (blocks?: any[]) => {
  if (!Array.isArray(blocks)) return [];
  return blocks.filter(block => block && block.visible !== false);
};

const renderManagedBlock = (block: any, index: number, mode: 'footer' | 'page' = 'footer') => {
  const baseClass = mode === 'footer'
    ? 'min-w-0'
    : 'rounded-xl border border-slate-200 bg-white p-4 shadow-xs';

  if (block.type === 'heading' || block.type === 'footer-column') {
    return (
      <div key={block.id || index} className={baseClass}>
        {block.title && <p className="font-semibold text-xs mb-1 opacity-100">{block.title}</p>}
        {block.body && <p className="text-xs opacity-90">{block.body}</p>}
      </div>
    );
  }

  if (block.type === 'text' || block.type === 'paragraph' || block.type === 'announcement') {
    return (
      <div key={block.id || index} className={baseClass}>
        {block.title && <p className="font-semibold text-xs mb-1 opacity-100">{block.title}</p>}
        {block.body && <p className="text-xs opacity-90">{block.body}</p>}
      </div>
    );
  }

  if (block.type === 'button') {
    return (
      <div key={block.id || index} className={baseClass}>
        <button type="button" className="px-3 py-1.5 rounded-md bg-blue-900 text-white text-xs font-semibold">
          {block.buttonLabel || block.title || 'Action'}
        </button>
      </div>
    );
  }

  return (
    <div key={block.id || index} className={baseClass}>
      {block.title && <p className="font-semibold text-xs mb-1 opacity-100">{block.title}</p>}
      {block.body && <p className="text-xs opacity-90">{block.body}</p>}
    </div>
  );
};

const MainLayout: React.FC = () => {
  const { 
    role, 
    isAuthenticated,
    isAuthLoading,
    sidebarCollapsed,
    lastSubmittedEvaluation, 
    setLastSubmittedEvaluation, 
    activities,
    toasts,
    dismissToast,
    theme
  } = useApp();

  if (!isAuthenticated && isAuthLoading) {
    return (
      <div className="min-h-screen bg-[#F5F8FC] flex flex-col items-center justify-center gap-3 text-slate-600" role="status" aria-live="polite">
        <LoaderCircle className="h-8 w-8 animate-spin" aria-hidden="true" />
        <p className="text-sm font-medium">Restoring your session…</p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-[#F5F8FC]">
        <LoginModal />
      </div>
    );
  }

  const currentActivityForReceipt = lastSubmittedEvaluation
    ? activities.find(a => a.id === lastSubmittedEvaluation.activityId) || activities[0]
    : null;

  const footerBlocks = normalizeContentBlocks(theme.footerContent);
  const pageContentSections = Object.entries(theme.pageContent || {}).filter(([, blocks]) => Array.isArray(blocks) && blocks.length > 0);

  const renderDashboardByRole = () => {
    switch (role) {
      case 'admin':
        return (
          <Suspense fallback={<PageLoader />}>
            <AdminDashboardView />
          </Suspense>
        );
      default:
        return null;
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[var(--bg-page)] text-slate-900 font-sans flex flex-col overflow-x-clip">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[120] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-slate-900 focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* Fixed Desktop Sidebar & Mobile Drawer */}
      <Sidebar />

      {/* Main Content Area Offset by Desktop Sidebar */}
      <div 
        className={`flex-1 flex flex-col transition-all duration-300 min-w-0 ${
          sidebarCollapsed ? 'lg:pl-20' : 'lg:pl-64'
        }`}
      >
        {/* Sticky Top Bar */}
        <TopBar />

        {/* Dashboard Content Container */}
        <main id="main-content" tabIndex={-1} className="flex-1 min-w-0 outline-none p-3 sm:p-5 lg:p-8 max-w-7xl w-full mx-auto pb-16">
          {pageContentSections.length > 0 && (
            <div className="space-y-4 mb-6">
              {pageContentSections.map(([pageKey, blocks]) => (
                <section key={pageKey} className="space-y-3">
                  {normalizeContentBlocks(blocks as any[]).map((block, index) => renderManagedBlock(block, index, 'page'))}
                </section>
              ))}
            </div>
          )}
          {renderDashboardByRole()}
        </main>

        {/* Database-backed footer */}
        {theme.footerEnabled !== false && (
          <footer
            className="border-t py-8 px-6 text-xs mt-auto"
            style={{
              backgroundColor: theme.footerBackgroundColor || '#003366',
              color: theme.footerTextColor || '#EAF3FC',
              borderColor: theme.footerBorderColor || '#0056A6',
              fontFamily: theme.footerFontFamily || 'Inter, system-ui, sans-serif',
              fontSize: theme.footerFontSize || '0.75rem',
              fontWeight: theme.footerFontWeight || 500,
              padding: theme.footerPadding || '2rem 1.5rem'
            }}
          >
            {footerBlocks.length > 0 ? (
              <>
                {theme.footerLogoVisible !== false && (
                  <UniversityLogo
                    alt="Southern Leyte State University"
                    className="mx-auto mb-4 rounded bg-white p-0.5"
                    style={{
                      width: theme.footerLogoSize || '48px',
                      height: theme.footerLogoSize || '43px',
                      border: `1px solid ${theme.secondaryColor || '#1976D2'}`
                    }}
                  />
                )}
                <div className="max-w-7xl mx-auto grid gap-4 md:grid-cols-2 lg:grid-cols-3 items-start">
                  {footerBlocks.map((block, index) => renderManagedBlock(block, index, 'footer'))}
                </div>
              </>
            ) : (
              <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-6">
                <div className="flex items-center gap-3">
                  {theme.footerLogoVisible !== false && (
                    <UniversityLogo
                      alt="Southern Leyte State University"
                      className="shrink-0 rounded bg-white p-0.5"
                      style={{
                        width: theme.footerLogoSize || '48px',
                        height: theme.footerLogoSize || '43px',
                        border: `1px solid ${theme.secondaryColor || '#1976D2'}`
                      }}
                    />
                  )}
                  <div>
                    <p className="font-semibold text-white text-xs">{theme.footerTitle || 'Institutional footer'}</p>
                    <p style={{ color: theme.footerTextColor || '#EAF3FC' }} className="text-xs opacity-90">
                      {theme.footerSubtitle || 'Updated via administrator content settings.'}
                    </p>
                  </div>
                </div>

                <div className="text-center md:text-right space-y-1">
                  <p className="font-medium text-slate-200">Evaluation system footer</p>
                  <p style={{ color: theme.footerTextColor || '#EAF3FC' }} className="text-xs opacity-90">
                    Content is managed from the admin appearance settings.
                  </p>
                </div>
              </div>
            )}
          </footer>
        )}
      </div>

      {/* Official Attendance & Evaluation Receipt Modal */}
      {lastSubmittedEvaluation && currentActivityForReceipt && (
        <EvaluationReceiptModal
          evaluation={lastSubmittedEvaluation}
          activity={currentActivityForReceipt}
          onClose={() => setLastSubmittedEvaluation(null)}
        />
      )}

      {/* Offline Synchronization Modal */}
      <OfflineSyncModal />

      {/* Capstone Project Information Modal */}
      <CapstoneAboutModal />

      {/* Real-time Toast Notifications */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};

const ApplicationConfigurationGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    isConfigurationLoading,
    configurationError,
    refreshConfiguration
  } = useApp();

  return (
    <>
      {children}
      {(isConfigurationLoading || (configurationError && navigator.onLine)) && (
        <aside
          aria-live="polite"
          className="fixed right-3 top-3 z-[100] flex max-w-[calc(100vw-1.5rem)] items-center gap-2 rounded-lg border border-[#D9E4F0] bg-white px-3 py-2 text-xs text-[#1F2937] shadow-lg sm:right-5 sm:top-5"
        >
          {isConfigurationLoading && <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-[#0056A6]" />}
          <span role={configurationError ? 'alert' : 'status'} className="min-w-0">
            {configurationError || 'Refreshing saved configuration…'}
          </span>
          {configurationError && (
            <button
              type="button"
              onClick={() => void refreshConfiguration()}
              className="shrink-0 rounded-md bg-[#0056A6] px-2.5 py-1.5 font-semibold text-white hover:bg-[#003366]"
            >
              Retry
            </button>
          )}
        </aside>
      )}
    </>
  );
};

const PublicSurveyRoute: React.FC<{ surveyId: string }> = ({ surveyId }) => {
  const { theme } = useApp();
  useEffect(() => {
    const timer = window.setTimeout(() => { void warmOfflineCache(); }, 2500);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <Suspense fallback={<PageLoader />}>
      <PublicSurveyView surveyId={surveyId} theme={theme} />
    </Suspense>
  );
};

const PublicEvaluationRoute: React.FC<{ formId?: string }> = ({ formId }) => {
  const { theme } = useApp();
  // Load the survey page code in the background so survey links also open without internet later.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void (SURVEYS_ENABLED ? loadPublicSurveyView() : Promise.resolve()).then(() => warmOfflineCache());
    }, 2500);
    return () => window.clearTimeout(timer);
  }, []);
  return <PublicEvaluationView formId={formId} theme={theme} />;
};

function decodeEvaluationId(encodedId: string) {
  try {
    return decodeURIComponent(encodedId);
  } catch {
    // Let the public API validate malformed IDs and return its normal JSON 400.
    return encodedId;
  }
}

export default function App() {
  useEffect(() => startAutoLabeling(), []);
  // Sends any responses that were saved on this device while the connection was down.
  useEffect(() => offlineQueue.startAutoSync(), []);
  const publicEvaluationMatch = window.location.pathname.match(/^\/evaluate(?:\/([^/]+))?\/?$/);
  // While surveys are hidden, an old survey link opens the list of evaluations instead.
  const publicSurveyMatch = SURVEYS_ENABLED ? window.location.pathname.match(/^\/survey\/([^/]+)\/?$/) : null;
  const hiddenSurveyLink = !SURVEYS_ENABLED && /^\/survey\/[^/]+\/?$/.test(window.location.pathname);
  return (
    <ErrorBoundary>
    <AppProvider>
      <ApplicationConfigurationGate>
        {publicSurveyMatch
          ? <PublicSurveyRoute surveyId={decodeEvaluationId(publicSurveyMatch[1])} />
          : hiddenSurveyLink
          ? <PublicEvaluationRoute />
          : publicEvaluationMatch
          ? <PublicEvaluationRoute formId={publicEvaluationMatch[1] ? decodeEvaluationId(publicEvaluationMatch[1]) : undefined} />
          : <MainLayout />}
      </ApplicationConfigurationGate>
    </AppProvider>
    </ErrorBoundary>
  );
}
