import React, { createContext, useContext, useState, useEffect } from 'react';
import { clearReportState } from '../utils/reportBuilder';
import { resolvePublicFormColors } from '../utils/publicFormColors';
import { 
  Activity, 
  EvaluationSubmission, 
  AuditLog, 
  UserRole, 
  UserAccount,
  EvaluationForm,
  FormSection,
  Survey,
  WebsiteTheme,
  TypographySettings,
  SystemMetrics
} from '../types';
import { ToastMessage } from '../components/ui/Toast';
import { apiFetch, clearRefreshToken, storeRefreshToken, takeSessionReplacedNotice } from '../utils/api';
import { supabase } from '../utils/supabase';

export interface SystemSettings {
  institutionName: string;
  campusCode: string;
  leadDepartment: string;
  minimumTurnoutTargetPct: number;
  targetSatisfactionMean: number;
  autoSyncOnReconnect: boolean;
  enableDataPrivacyMasking: boolean;
  accreditationCycle: string;
  academicYear: string;
}

export const DEFAULT_TYPOGRAPHY: TypographySettings = {
  baseFontSize: 1.0,        // 16px
  pageTitleSize: 1.5,       // 24px
  sectionHeadingSize: 1.125, // 18px
  bodyTextSize: 0.875,      // 14px
  labelSize: 0.75,          // 12px
  buttonTextSize: 0.75,     // 12px
  tableTextSize: 0.75,      // 12px
  navTextSize: 0.875,       // 14px
  metricNumberSize: 1.875,  // 30px
  smallTextSize: 0.6875,    // 11px
  pageTitleColor: '#0f172a',
  sectionHeadingColor: '#1e293b',
  bodyTextColor: '#334155',
  mutedTextColor: '#64748b',
  labelTextColor: '#475569'
};

export const DEFAULT_THEME: WebsiteTheme = {
  siteName: 'Southern Leyte State University',
  siteTagline: 'Extension Services Evaluation System & Decision Support',
  logoText: 'SLSU-Hinunangan',
  primaryColor: '#0056A6',
  secondaryColor: '#1976D2',
  accentColor: '#003366',
  pageBgColor: '#F5F8FC',
  cardBgColor: '#ffffff',
  sidebarBgColor: '#ffffff',
  sidebarTextColor: '#1F2937',
  sidebarLogoColor: '#FFFFFF',
  sidebarLogoBg: '#0056A6',
  sidebarLogoTextColor: '#1F2937',
  sidebarLogoType: 'icon',
  sidebarLogoUrl: '',
  sidebarLogoIcon: 'building',
  sidebarLogoShape: 'rounded',
  sidebarLogoHistory: [],
  sidebarActiveItemBg: '#EAF3FC',
  sidebarActiveItemText: '#003366',
  sidebarBorderColor: '#D9E4F0',
  headerEnabled: true,
  headerBackgroundColor: '#FFFFFF',
  headerBgColor: '#FFFFFF',
  headerTextColor: '#003366',
  headerFontFamily: 'Inter, system-ui, sans-serif',
  headerFontSize: '0.75rem',
  headerFontWeight: 600,
  headerHeight: '52px',
  headerPadding: '0.5rem 1.5rem',
  headerBorderColor: '#D9E4F0',
  headerBorderRadius: '0px',
  headerAlignment: 'space-between',
  headerTitle: '',
  headerSubtitle: '',
  headerLogoVisible: true,
  headerLogoSize: '18px',
  headerLogoPosition: 'left',
  footerEnabled: true,
  footerBackgroundColor: '#003366',
  footerTextColor: '#EAF3FC',
  footerFontFamily: 'Inter, system-ui, sans-serif',
  footerFontSize: '0.75rem',
  footerFontWeight: 500,
  footerHeight: 'auto',
  footerPadding: '2rem 1.5rem',
  footerBorderColor: '#0056A6',
  footerAlignment: 'space-between',
  footerTitle: '',
  footerSubtitle: '',
  footerLogoVisible: true,
  footerLogoSize: '32px',
  footerContent: [],
  pageContent: {
    dashboard: []
  },
  buttonPrimaryBg: '#0056A6',
  buttonPrimaryText: '#ffffff',
  linkTextColor: '#0056A6',
  fontColorTitle: '#0f172a',
  fontColorHeading: '#1e293b',
  fontColorBody: '#334155',
  fontColorMuted: '#64748b',
  fontColorLabel: '#475569',
  successColor: '#059669',
  warningColor: '#d97706',
  errorColor: '#dc2626',
  themeMode: 'light',
  typography: DEFAULT_TYPOGRAPHY
};

interface AppContextType {
  // Authentication & Role
  currentUser: UserAccount;
  role: UserRole;
  isAuthenticated: boolean;
  isAuthLoading: boolean;
  isConfigurationLoading: boolean;
  configurationError: string;
  refreshConfiguration: () => Promise<void>;
  loginError: string;
  clearLoginError: () => void;
  users: UserAccount[];
  loginWithEmail: (email: string, password: string) => Promise<boolean>;
  loginWithGoogle: () => Promise<string | null>;
  logout: () => Promise<void>;
  updateMyProfile: (profile: { name: string; department: string; title: string }) => Promise<boolean>;
  changeMyPassword: (currentPassword: string, newPassword: string) => Promise<boolean>;
  updateUserRole: (userId: string, newRole: UserRole, status?: 'active' | 'inactive') => Promise<void>;
  createUserAccount: (accountData: Partial<UserAccount>) => Promise<UserAccount | null>;
  deleteUserAccount: (userId: string) => Promise<boolean>;
  resetUserPassword: (userId: string) => Promise<boolean>;

  // Navigation & View Layout
  currentView: string;
  setCurrentView: (view: string) => void;
  goBack: () => void;
  canGoBack: boolean;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  mobileMenuOpen: boolean;
  setMobileMenuOpen: (open: boolean) => void;

  // Domain Data: Activities
  activities: Activity[];
  selectedActivityId: string | null;
  setSelectedActivityId: (id: string | null) => void;
  createActivity: (activityData: Partial<Activity>) => Promise<Activity>;
  importEvaluation: (payload: { requestId: string; title: string; formTitle: string; description: string; instructions: string; activityType: Activity['activityType']; sections: FormSection[] }) => Promise<void>;
  updateActivity: (id: string, activityData: Partial<Activity>) => Promise<Activity>;
  deleteActivity: (id: string, options?: { permanent?: boolean }) => Promise<boolean>;
  duplicateActivity: (id: string) => Promise<Activity>;

  // Domain Data: Forms Builder
  forms: EvaluationForm[];
  importForm: (payload: { requestId: string; title: string; description: string; instructions: string; sections: FormSection[]; originalFileName?: string }) => Promise<EvaluationForm>;
  createForm: (formData: Partial<EvaluationForm>) => Promise<EvaluationForm>;
  updateForm: (id: string, formData: Partial<EvaluationForm>) => Promise<EvaluationForm>;
  deleteForm: (id: string, options?: { permanent?: boolean }) => Promise<boolean>;
  duplicateForm: (id: string) => Promise<EvaluationForm>;

  // Domain Data: Surveys
  surveys: Survey[];
  createSurvey: (surveyData: Partial<Survey>) => Promise<Survey>;
  updateSurvey: (id: string, surveyData: Partial<Survey>) => Promise<Survey>;
  deleteSurvey: (id: string, options?: { permanent?: boolean }) => Promise<boolean>;
  submitSurveyResponse: (surveyId: string, answers: Record<string, any>, name?: string, email?: string) => Promise<boolean>;

  // Domain Data: Website Theme Customization
  theme: WebsiteTheme;
  updateTheme: (newTheme: Partial<WebsiteTheme>, showToast?: boolean) => Promise<boolean>;
  resetTheme: () => Promise<boolean>;

  // Domain Data: Evaluations & Sync
  evaluations: EvaluationSubmission[];
  offlineQueue: EvaluationSubmission[];
  isOfflineMode: boolean;
  setIsOfflineMode: (offline: boolean) => void;
  auditLogs: AuditLog[];
  maskPII: boolean;
  setMaskPII: (mask: boolean) => void;
  systemSettings: SystemSettings;
  updateSystemSettings: (settings: Partial<SystemSettings>) => Promise<boolean>;
  systemMetrics: SystemMetrics | null;
  refreshMetrics: () => Promise<void>;
  refreshAllData: (silent?: boolean) => Promise<void>;
  isLoading: boolean;
  
  // Toast notifications
  toasts: ToastMessage[];
  addToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;

  // Actions
  submitEvaluation: (evaluationData: Partial<EvaluationSubmission>) => Promise<{ success: boolean; evaluation?: EvaluationSubmission; error?: string }>;
  syncOfflineQueue: () => Promise<{ success: boolean; count: number; error?: string }>;
  logAuditAction: (action: string, resourceId: string, reason: string, controlNumber?: string) => Promise<boolean>;
  updateFollowUpStatus: (evalId: string, status: 'none' | 'pending' | 'in_progress' | 'resolved', notes: string) => Promise<boolean>;
  
  // UI Modal states
  showAboutModal: boolean;
  setShowAboutModal: (show: boolean) => void;
  showSyncModal: boolean;
  setShowSyncModal: (show: boolean) => void;
  lastSubmittedEvaluation: EvaluationSubmission | null;
  setLastSubmittedEvaluation: (evalItem: EvaluationSubmission | null) => void;
  exportDataAsCSV: (includePII?: boolean) => Promise<void>;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const LOCAL_STORAGE_QUEUE_KEY = 'slsu_ext_offline_queue_v1';
const LOCAL_STORAGE_ACCESS_TOKEN_KEY = 'slsu_ext_access_token_v1';
const LOCAL_STORAGE_CONFIGURATION_KEY = 'slsu_ext_saved_configuration_v1';

type CachedConfiguration = {
  theme: WebsiteTheme;
  themeVersion: number;
  systemSettings?: SystemSettings;
  systemSettingsVersion?: number;
};

function readCachedConfiguration(): CachedConfiguration | null {
  try {
    const stored = localStorage.getItem(LOCAL_STORAGE_CONFIGURATION_KEY);
    if (!stored) return null;
    const cached = JSON.parse(stored) as Partial<CachedConfiguration>;
    if (
      !cached.theme ||
      typeof cached.theme.siteName !== 'string' ||
      typeof cached.theme.primaryColor !== 'string' ||
      !Number.isSafeInteger(cached.themeVersion) ||
      cached.themeVersion! < 0
    ) return null;
    return cached as CachedConfiguration;
  } catch {
    return null;
  }
}

async function getApiError(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: unknown } | null;
  return typeof body?.error === 'string' ? body.error : fallback;
}

class TemporaryAuthError extends Error {}
const clearStoredSession = () => { localStorage.removeItem(LOCAL_STORAGE_ACCESS_TOKEN_KEY); clearRefreshToken(); clearReportState(); };

const KNOWN_VIEWS = ['overview', 'activities', 'form_builder', 'surveys', 'scanner', 'reports', 'submissions', 'users', 'audit', 'settings', 'appearance', 'login_page', 'account'];
const isKnownView = (view: string) => KNOWN_VIEWS.includes(view);
/** The page the address points to, for example /#/activities. Unknown or empty addresses mean the dashboard. */
const viewFromLocation = (): string => {
  const name = decodeURIComponent(window.location.hash.replace(/^#\/?/, '').split(/[/?]/)[0] || '');
  return isKnownView(name) ? name : 'overview';
};
const TRAIL_KEY = 'slsu_ext_view_trail_v1';
/** The pages visited before this one are remembered on the device, so Back still works after a reload or a restart. */
const loadTrail = (): string[] => {
  try {
    const saved = JSON.parse(localStorage.getItem(TRAIL_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter((view): view is string => typeof view === 'string' && isKnownView(view)).slice(-20) : [];
  } catch { return []; }
};
const saveTrail = (trail: string[]) => { try { localStorage.setItem(TRAIL_KEY, JSON.stringify(trail.slice(-20))); } catch { /* storage unavailable */ } };
const historyIndex = (): number => (typeof window.history.state?.slsuIdx === 'number' ? window.history.state.slsuIdx : 0);
const viewToUrl = (view: string) => `${window.location.pathname}${window.location.search}#/${view}`;

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const cachedConfiguration = React.useMemo(readCachedConfiguration, []);
  const [currentUser, setCurrentUser] = useState<UserAccount>({
    id: '',
    name: '',
    email: '',
    role: 'participant',
    status: 'inactive'
  });
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  // A saved sign-in is being checked on start-up: show a loading screen, never the login page, until it is known.
  const [isAuthLoading, setIsAuthLoading] = useState(() => {
    try { return Boolean(localStorage.getItem(LOCAL_STORAGE_ACCESS_TOKEN_KEY) || sessionStorage.getItem('slsu_google_oauth_pending')); } catch { return false; }
  });
  const [isConfigurationLoading, setIsConfigurationLoading] = useState(false);
  const [configurationError, setConfigurationError] = useState('');
  const configurationLoaded = React.useRef(Boolean(cachedConfiguration));
  const configurationRequestId = React.useRef(0);
  const configurationRequest = React.useRef<{ includesSettings: boolean; promise: Promise<void> } | null>(null);
  const configurationCache = React.useRef<CachedConfiguration | null>(cachedConfiguration);
  const themeVersion = React.useRef(cachedConfiguration?.themeVersion || 0);
  const systemSettingsVersion = React.useRef(cachedConfiguration?.systemSettingsVersion || 0);
  const themeLoadedFromServer = React.useRef(false);
  const systemSettingsLoadedFromServer = React.useRef(false);
  const [loginError, setLoginError] = useState('');

  const role = currentUser.role;
  const authAttempt = React.useRef(0);
  const isAuthenticatedRef = React.useRef(isAuthenticated);
  isAuthenticatedRef.current = isAuthenticated;

  // Navigation layout state
  const [currentView, setCurrentViewState] = useState<string>(() => viewFromLocation());
  const currentViewRef = React.useRef(currentView);
  const viewHistory = React.useRef<string[]>(loadTrail());
  const [trailLength, setTrailLength] = useState<number>(() => viewHistory.current.length);
  const syncTrail = () => { saveTrail(viewHistory.current); setTrailLength(viewHistory.current.length); };
  // Position of this page in the browser history of the visit; it survives a refresh, unlike memory.
  const [historyPosition, setHistoryPosition] = useState<number>(() => historyIndex());
  const setCurrentView = (view: string) => {
    if (currentViewRef.current !== view) {
      viewHistory.current.push(currentViewRef.current);
      viewHistory.current = viewHistory.current.slice(-20);
      syncTrail();
      // The page is kept in the address (#/activities), so a refresh stays on the same page.
      const position = historyIndex() + 1;
      window.history.pushState({ slsuView: view, slsuIdx: position }, '', viewToUrl(view));
      setHistoryPosition(position);
    }
    currentViewRef.current = view;
    setCurrentViewState(view);
  };
  const canGoBack = historyPosition > 0 || trailLength > 0 || currentView !== 'overview';
  const goBack = () => {
    // Earlier page in this visit (also after a refresh): go to exactly that page.
    if (historyIndex() > 0) {
      window.history.back();
      return;
    }
    // After a reload or restart the browser history is gone, but the pages visited before are remembered on the device.
    const previous = viewHistory.current.pop();
    if (previous && previous !== currentViewRef.current) {
      syncTrail();
      window.history.replaceState({ slsuView: previous, slsuIdx: 0 }, '', viewToUrl(previous));
      currentViewRef.current = previous;
      setCurrentViewState(previous);
      setHistoryPosition(0);
      return;
    }
    syncTrail();
    // Nothing earlier (for example the page was opened from a link): go to the dashboard and keep the address in step.
    window.history.replaceState({ slsuView: 'overview', slsuIdx: 0 }, '', viewToUrl('overview'));
    currentViewRef.current = 'overview';
    setCurrentViewState('overview');
    setHistoryPosition(0);
  };
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  // Users roster for Admin role management
  const [users, setUsers] = useState<UserAccount[]>([]);

  // System Settings
  const [systemSettings, setSystemSettings] = useState<SystemSettings>(cachedConfiguration?.systemSettings || {
    institutionName: 'Southern Leyte State University - Hinunangan Campus',
    campusCode: 'SLSU-HIN',
    leadDepartment: 'Faculty of Computer Studies and Information Technology (FCSIT)',
    minimumTurnoutTargetPct: 80,
    targetSatisfactionMean: 4.00,
    autoSyncOnReconnect: true,
    enableDataPrivacyMasking: true,
    accreditationCycle: 'AACCUP Level III Re-Accreditation (May 2026)',
    academicYear: '2025-2026'
  });

  // Website Theme Customization
  const [theme, setTheme] = useState<WebsiteTheme>(cachedConfiguration?.theme || DEFAULT_THEME);

  // Data collections
  const [activities, setActivities] = useState<Activity[]>([]);
  const [selectedActivityId, setSelectedActivityId] = useState<string | null>(null);
  const [forms, setForms] = useState<EvaluationForm[]>([]);
  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [evaluations, setEvaluations] = useState<EvaluationSubmission[]>([]);
  const [offlineQueue, setOfflineQueue] = useState<EvaluationSubmission[]>([]);
  const [isOfflineMode, setIsOfflineMode] = useState<boolean>(false);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [systemMetrics, setSystemMetrics] = useState<SystemMetrics | null>(null);
  const [maskPII, setMaskPII] = useState<boolean>(true);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Modal triggers
  const [showAboutModal, setShowAboutModal] = useState<boolean>(false);
  const [showSyncModal, setShowSyncModal] = useState<boolean>(false);
  const [lastSubmittedEvaluation, setLastSubmittedEvaluation] = useState<EvaluationSubmission | null>(null);

  // Apply theme and typography design tokens to CSS variables on DOM
  const applyThemeToDOM = (t: WebsiteTheme) => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.style.setProperty('--brand-primary', t.primaryColor);
    root.style.setProperty('--brand-secondary', t.secondaryColor);
    root.style.setProperty('--brand-accent', t.accentColor);
    root.style.setProperty('--bg-page', t.pageBgColor);
    root.style.setProperty('--bg-card', t.cardBgColor);
    root.style.setProperty('--bg-sidebar', t.sidebarBgColor);
    root.style.setProperty('--text-sidebar', t.sidebarTextColor);
    root.style.setProperty('--sidebar-logo-color', t.sidebarLogoColor || t.accentColor);
    root.style.setProperty('--sidebar-logo-bg', t.sidebarLogoBg || t.primaryColor);
    root.style.setProperty('--sidebar-logo-text', t.sidebarLogoTextColor || t.sidebarTextColor);
    root.style.setProperty('--sidebar-active-bg', t.sidebarActiveItemBg || t.primaryColor);
    root.style.setProperty('--sidebar-active-text', t.sidebarActiveItemText || '#ffffff');
    root.style.setProperty('--sidebar-border', t.sidebarBorderColor || '#D9E4F0');
    const publicColors = resolvePublicFormColors(t);
    root.style.setProperty('--notice-bg', publicColors.noticeBg);
    root.style.setProperty('--notice-text', publicColors.noticeText);
    root.style.setProperty('--notice-border', publicColors.noticeBorder);
    root.style.setProperty('--choice-selected-bg', publicColors.selectedBg);
    root.style.setProperty('--choice-selected-text', publicColors.selectedText);
    root.style.setProperty('--bg-header', t.headerBackgroundColor || t.headerBgColor || '#FFFFFF');
    root.style.setProperty('--text-header', t.headerTextColor || '#ffffff');
    root.style.setProperty('--header-bg', t.headerBackgroundColor || t.headerBgColor || '#FFFFFF');
    root.style.setProperty('--header-text', t.headerTextColor || '#ffffff');
    root.style.setProperty('--header-font', t.headerFontFamily || 'Inter, system-ui, sans-serif');
    root.style.setProperty('--header-font-size', t.headerFontSize || '0.75rem');
    root.style.setProperty('--header-height', t.headerHeight || '52px');
    root.style.setProperty('--header-padding', t.headerPadding || '0.5rem 1.5rem');
    root.style.setProperty('--header-border', t.headerBorderColor || '#D9E4F0');
    root.style.setProperty('--footer-bg', t.footerBackgroundColor || '#003366');
    root.style.setProperty('--footer-text', t.footerTextColor || '#EAF3FC');
    root.style.setProperty('--footer-font', t.footerFontFamily || 'Inter, system-ui, sans-serif');
    root.style.setProperty('--footer-font-size', t.footerFontSize || '0.75rem');
    root.style.setProperty('--footer-height', t.footerHeight || 'auto');
    root.style.setProperty('--footer-padding', t.footerPadding || '2rem 1.5rem');
    root.style.setProperty('--footer-border', t.footerBorderColor || '#0056A6');
    root.style.setProperty('--btn-primary-bg', t.buttonPrimaryBg);
    root.style.setProperty('--btn-primary-text', t.buttonPrimaryText);
    root.style.setProperty('--color-link', t.linkTextColor);

    // Typography variables
    const typo = t.typography || DEFAULT_TYPOGRAPHY;
    root.style.setProperty('--font-size-base', `${typo.baseFontSize}rem`);
    root.style.setProperty('--font-size-title', `${typo.pageTitleSize}rem`);
    root.style.setProperty('--font-size-heading', `${typo.sectionHeadingSize}rem`);
    root.style.setProperty('--font-size-body', `${typo.bodyTextSize}rem`);
    root.style.setProperty('--font-size-label', `${typo.labelSize}rem`);
    root.style.setProperty('--font-size-button', `${typo.buttonTextSize}rem`);
    root.style.setProperty('--font-size-table', `${typo.tableTextSize}rem`);
    root.style.setProperty('--font-size-nav', `${typo.navTextSize}rem`);
    root.style.setProperty('--font-size-stat', `${typo.metricNumberSize}rem`);
    root.style.setProperty('--font-size-small', `${typo.smallTextSize}rem`);

    // Font color tokens
    const titleColor = typo.pageTitleColor || t.fontColorTitle || '#0f172a';
    const headingColor = typo.sectionHeadingColor || t.fontColorHeading || '#1e293b';
    const bodyColor = typo.bodyTextColor || t.fontColorBody || '#334155';
    const mutedColor = typo.mutedTextColor || t.fontColorMuted || '#64748b';
    const labelColor = typo.labelTextColor || t.fontColorLabel || '#475569';
    root.style.setProperty('--font-color-title', titleColor);
    root.style.setProperty('--font-color-heading', headingColor);
    root.style.setProperty('--font-color-body', bodyColor);
    root.style.setProperty('--font-color-muted', mutedColor);
    root.style.setProperty('--font-color-label', labelColor);

    // Proportional root scale: adjusts all Tailwind rem values across entire app safely
    const clampedBasePx = Math.max(12, Math.min(22, typo.baseFontSize * 16));
    root.style.fontSize = `${clampedBasePx}px`;
  };

  useEffect(() => {
    if (configurationLoaded.current) applyThemeToDOM(theme);
  }, [theme]);

  useEffect(() => {
    if (!window.history.state?.slsuView) {
      window.history.replaceState({ ...(window.history.state || {}), slsuView: currentViewRef.current, slsuIdx: historyIndex() }, '', viewToUrl(currentViewRef.current));
    }
    const handlePopState = (event: PopStateEvent) => {
      setHistoryPosition(typeof event.state?.slsuIdx === 'number' ? event.state.slsuIdx : 0);
      const previousView = event.state?.slsuView;
      if (typeof previousView === 'string' && isKnownView(previousView)) {
        currentViewRef.current = previousView;
        setCurrentViewState(previousView);
        viewHistory.current.pop();
        syncTrail();
      } else {
        const fromAddress = viewFromLocation();
        currentViewRef.current = fromAddress;
        setCurrentViewState(fromAddress);
        viewHistory.current = [];
        syncTrail();
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const addToast = (toast: Omit<ToastMessage, 'id'>) => {
    setToasts(prev => {
      const isDuplicate = prev.some(
        t => t.title === toast.title && t.description === toast.description
      );
      if (isDuplicate) return prev;
      const id = `toast-${Date.now()}-${Math.random()}`;
      return [...prev.slice(-2), { ...toast, id }];
    });
  };

  const dismissToast = (id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  const loginWithEmail = async (email: string, password: string): Promise<boolean> => {
    const attemptId = ++authAttempt.current;
    setIsAuthLoading(false);
    setLoginError('');
    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
        signal: AbortSignal.timeout(25_000)
      });
      if (res.ok) {
        const data = await res.json();
        if (attemptId !== authAttempt.current) return false;
        setCurrentUser(data.user);
        localStorage.setItem(LOCAL_STORAGE_ACCESS_TOKEN_KEY, data.token);
        if (data.refreshToken) storeRefreshToken(data.refreshToken);
        setIsAuthenticated(true);
        if (!isKnownView(currentViewRef.current)) setCurrentView('overview');
        addToast({
          type: 'success',
          title: 'Sign In Successful',
          description: `Welcome, ${data.user.name}`
        });
        return true;
      } else {
        const err = await res.json();
        if (attemptId !== authAttempt.current) return false;
        setLoginError(err.error || 'Invalid email or password.');
        addToast({
          type: 'error',
          title: 'Sign In Failed',
          description: err.error || 'Invalid email or password.'
        });
        return false;
      }
    } catch (error) {
      if (attemptId !== authAttempt.current) return false;
      const timedOut = error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError');
      const message = timedOut ? 'Sign-in took too long (the server may be waking up). Please press Sign in again.' : 'The authentication service is unavailable.';
      setLoginError(message);
      addToast({ type: 'error', title: 'Sign In Failed', description: message });
      return false;
    }
  };

  const loginWithGoogle = async (): Promise<string | null> => {
    authAttempt.current += 1;
    setIsAuthLoading(false);
    setLoginError('');
    if (!supabase) {
      const message = 'Google sign-in is not configured. Set the public Supabase URL and publishable key.';
      setLoginError(message);
      return message;
    }

    clearStoredSession();
    sessionStorage.setItem('slsu_google_oauth_pending', 'true');
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
          queryParams: { prompt: 'select_account' }
        }
      });
      if (!error) return null;
      sessionStorage.removeItem('slsu_google_oauth_pending');
      setLoginError(error.message);
      return error.message;
    } catch (error) {
      sessionStorage.removeItem('slsu_google_oauth_pending');
      const message = error instanceof Error ? error.message : 'Could not start Google sign-in.';
      setLoginError(message);
      return message;
    }
  };

  const logout = async () => {
    authAttempt.current += 1;
    const token = localStorage.getItem(LOCAL_STORAGE_ACCESS_TOKEN_KEY);
    clearStoredSession();
    sessionStorage.removeItem('slsu_google_oauth_pending');
    setCurrentUser({ id: '', name: '', email: '', role: 'participant', status: 'inactive' });
    setIsAuthenticated(false);
    let hasOAuthSession = false;
    if (supabase) {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        hasOAuthSession = Boolean(session);
        if (session) {
          const { error } = await supabase.auth.signOut();
          if (error) addToast({ type: 'error', title: 'Sign Out Failed', description: error.message });
        }
      } catch {
        addToast({ type: 'error', title: 'Sign Out Failed', description: 'Could not clear the Google sign-in session.' });
      }
    }
    if (token && !hasOAuthSession) {
      try {
        await apiFetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` }
        });
      } catch {
        addToast({ type: 'error', title: 'Sign Out Failed', description: 'Could not contact the authentication service.' });
      }
    }
    clearStoredSession();
    setCurrentUser({ id: '', name: '', email: '', role: 'participant', status: 'inactive' });
    setIsAuthenticated(false);
    setUsers([]);
    setActivities([]);
    setEvaluations([]);
    setForms([]);
    setSurveys([]);
    setAuditLogs([]);
    setSystemMetrics(null);
    viewHistory.current = [];
    syncTrail();
    currentViewRef.current = 'overview';
    setCurrentViewState('overview');
    window.history.replaceState({ slsuView: 'overview', slsuIdx: 0 }, '', viewToUrl('overview'));
    setHistoryPosition(0);
    addToast({ type: 'info', title: 'Signed Out', description: 'Your session has ended.' });
  };

  const updateMyProfile = async (profile: { name: string; department: string; title: string }): Promise<boolean> => {
    try {
      const res = await apiFetch(`/api/users/${encodeURIComponent(currentUser.id)}/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile)
      });
      if (!res.ok) throw new Error(await getApiError(res, 'Could not save your profile.'));

      const updated = await res.json() as UserAccount;
      setCurrentUser(updated);
      setUsers(previous => previous.map(user => user.id === updated.id ? updated : user));
      addToast({ type: 'success', title: 'Profile Updated', description: 'Your profile changes were saved.' });
      return true;
    } catch (error) {
      addToast({
        type: 'error',
        title: 'Profile Not Saved',
        description: error instanceof Error ? error.message : 'Could not save your profile.'
      });
      return false;
    }
  };

  const changeMyPassword = async (currentPassword: string, newPassword: string): Promise<boolean> => {
    try {
      const res = await apiFetch('/api/account/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword })
      });
      if (!res.ok) throw new Error(await getApiError(res, 'Could not update your password.'));

      addToast({ type: 'success', title: 'Password Changed', description: 'Your Supabase account password was updated.' });
      return true;
    } catch (error) {
      addToast({
        type: 'error',
        title: 'Password Not Changed',
        description: error instanceof Error ? error.message : 'Could not update your password.'
      });
      return false;
    }
  };

  // User management
  const updateUserRole = async (userId: string, newRole: UserRole, status: 'active' | 'inactive' = 'active') => {
    try {
      const res = await apiFetch(`/api/users/${userId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: newRole, status })
      });
      if (res.ok) {
        const updated = await res.json();
        setUsers(prev => prev.map(u => u.id === userId ? updated : u));
        addToast({
          type: 'success',
          title: 'User Updated',
          description: `${updated.name} updated successfully.`
        });
      } else {
        addToast({ type: 'error', title: 'User Update Failed', description: await getApiError(res, 'Could not update this account.') });
      }
    } catch (error) {
      addToast({
        type: 'error',
        title: 'User Update Failed',
        description: error instanceof Error ? error.message : 'Could not update this account.'
      });
    }
  };

  const createUserAccount = async (accountData: Partial<UserAccount>): Promise<UserAccount | null> => {
    try {
      const res = await apiFetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(accountData)
      });
      if (!res.ok) throw new Error(await getApiError(res, 'Could not create this account.'));

      const created = await res.json();
      setUsers(prev => [...prev, created]);
      addToast({
        type: 'success',
        title: 'Account Created',
        description: `${created.name} (${created.role})`
      });
      return created;
    } catch (error) {
      addToast({
        type: 'error',
        title: 'Account Creation Failed',
        description: error instanceof Error ? error.message : 'Could not create this account.'
      });
      return null;
    }
  };

  const deleteUserAccount = async (userId: string): Promise<boolean> => {
    try {
      const res = await apiFetch(`/api/users/${userId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await getApiError(res, 'Could not delete this account.'));

      setUsers(prev => prev.map(user => user.id === userId ? { ...user, status: 'inactive' } : user));
      addToast({ type: 'info', title: 'User Deactivated', description: 'Account access has been disabled.' });
      return true;
    } catch (error) {
      addToast({
        type: 'error',
        title: 'Account Deletion Failed',
        description: error instanceof Error ? error.message : 'Could not delete this account.'
      });
      return false;
    }
  };

  const resetUserPassword = async (userId: string): Promise<boolean> => {
    try {
      const res = await apiFetch(`/api/users/${userId}/reset`, { method: 'POST' });
      if (!res.ok) throw new Error(await getApiError(res, 'Could not start the password reset.'));
      addToast({ type: 'success', title: 'Reset Link Dispatched', description: 'Temporary credential reset token issued.' });
      return true;
    } catch (error) {
      addToast({
        type: 'error',
        title: 'Password Reset Failed',
        description: error instanceof Error ? error.message : 'Could not start the password reset.'
      });
      return false;
    }
  };

  // Activity management
  const createActivity = async (activityData: Partial<Activity>): Promise<Activity> => {
    const requestId = activityData.id || `act-${crypto.randomUUID()}`;
    const res = await apiFetch('/api/activities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...activityData, id: requestId })
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(result.error || 'The activity could not be created.');

    const created = result.activity as Activity;
    const generatedForm = result.form as EvaluationForm;
    if (!created?.id || !generatedForm?.id) throw new Error('The server returned an incomplete response. Please refresh and check whether the activity was created.');
    setActivities(prev => [created, ...prev.filter(activity => activity.id !== created.id)]);
    setForms(prev => [generatedForm, ...prev.filter(form => form.id !== generatedForm.id)]);
    addToast({
      type: 'success',
      title: 'Activity and Form Created',
      description: `Created "${created.title}" and its evaluation form.`
    });
    return created;
  };

  const importEvaluation = async (payload: { requestId: string; title: string; formTitle: string; description: string; instructions: string; activityType: Activity['activityType']; sections: FormSection[] }): Promise<void> => {
    const res = await apiFetch('/api/imports/evaluation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'The evaluation import failed.');
    setForms(previous => previous.some(form => form.id === result.form.id) ? previous : [result.form, ...previous]);
    setActivities(previous => previous.some(activity => activity.id === result.activity.id) ? previous : [result.activity, ...previous]);
    addToast({ type: 'success', title: 'Evaluation Imported', description: `Draft activity "${result.activity.title}" and its form were created.` });
  };

  const updateActivity = async (id: string, activityData: Partial<Activity>): Promise<Activity> => {
    const res = await apiFetch(`/api/activities/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(activityData)
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(result.error || 'The activity could not be updated.');

    const updated = result.activity as Activity;
    const generatedForm = result.form as EvaluationForm;
    setActivities(prev => prev.map(a => a.id === id ? updated : a));
    setForms(prev => [generatedForm, ...prev.filter(form => form.id !== generatedForm.id)]);
    addToast({ type: 'success', title: 'Activity Updated', description: `Saved changes to "${updated.title}".` });
    return updated;
  };

  const deleteActivity = async (id: string, options: { permanent?: boolean } = {}): Promise<boolean> => {
    const permanent = options.permanent === true;
    try {
      const res = await apiFetch(`/api/activities/${encodeURIComponent(id)}${permanent ? '?permanent=true' : ''}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await getApiError(res, 'The activity could not be deleted.'));
      const result = await res.json().catch(() => ({})) as { responsesDeleted?: number; formsDeleted?: number };

      setActivities(prev => prev.filter(a => a.id !== id));
      if (permanent) {
        setForms(prev => prev.filter(form => form.activityId !== id));
        setEvaluations(prev => prev.filter(item => item.activityId !== id));
        const count = Number(result.responsesDeleted) || 0;
        addToast({ type: 'success', title: 'Activity Deleted', description: `The activity${count > 0 ? ` and its ${count} response${count === 1 ? '' : 's'}` : ''} were permanently removed.` });
      } else {
        addToast({ type: 'info', title: 'Activity Archived', description: 'Activity moved to archives.' });
      }
      return true;
    } catch (error) {
      addToast({
        type: 'error',
        title: 'Activity Delete Failed',
        description: error instanceof Error ? error.message : 'The activity could not be deleted.'
      });
      return false;
    }
  };

  const duplicateActivity = async (id: string): Promise<Activity> => {
    const res = await apiFetch(`/api/activities/${id}/duplicate`, { method: 'POST' });
    if (!res.ok) throw new Error(await getApiError(res, 'The activity could not be duplicated.'));
    const result = await res.json();
    const cloned = result.activity as Activity;
    const generatedForm = result.form as EvaluationForm;
    setActivities(prev => [cloned, ...prev.filter(activity => activity.id !== cloned.id)]);
    setForms(prev => [generatedForm, ...prev.filter(form => form.id !== generatedForm.id)]);
    addToast({ type: 'success', title: 'Activity Duplicated', description: `Created cohort clone "${cloned.title}".` });
    return cloned;
  };

  // Evaluation Form Builder
  const importForm = async (payload: { requestId: string; title: string; description: string; instructions: string; sections: FormSection[]; originalFileName?: string }): Promise<EvaluationForm> => {
    const res = await apiFetch('/api/imports/form', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'The imported form could not be saved.');
    setForms(previous => previous.some(form => form.id === result.form.id) ? previous : [result.form, ...previous]);
    addToast({ type: 'success', title: 'Form Imported', description: `Draft form "${result.form.title}" is ready to edit.` });
    return result.form;
  };

  const createForm = async (formData: Partial<EvaluationForm>): Promise<EvaluationForm> => {
    const res = await apiFetch('/api/forms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(formData)
    });
    const created = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(created.error || 'The evaluation form could not be created.');
    setForms(prev => [created, ...prev]);
    if (created.activityId) setActivities(prev => prev.map(activity => activity.id === created.activityId ? { ...activity, assignedFormId: created.id } : activity));
    addToast({ type: 'success', title: 'Evaluation Form Created', description: `Rubric "${created.title}" ready.` });
    return created;
  };

  const updateForm = async (id: string, formData: Partial<EvaluationForm>): Promise<EvaluationForm> => {
    const previousForm = forms.find(form => form.id === id);
    const res = await apiFetch(`/api/forms/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(formData)
    });
    const updated = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(updated.error || 'The evaluation form could not be updated.');
    setForms(prev => prev.map(f => f.id === id ? updated : f));
    if (previousForm?.activityId && previousForm.activityId !== updated.activityId) {
      setActivities(prev => prev.map(activity => activity.id === previousForm.activityId && activity.assignedFormId === id ? { ...activity, assignedFormId: undefined } : activity));
    }
    if (updated.activityId) setActivities(prev => prev.map(activity => activity.id === updated.activityId ? { ...activity, assignedFormId: id } : activity));
    addToast({ type: 'success', title: 'Form Rubric Updated', description: `Updated questions in "${updated.title}".` });
    return updated;
  };

  const deleteForm = async (id: string, options: { permanent?: boolean } = {}): Promise<boolean> => {
    const permanent = options.permanent === true;
    try {
      const res = await apiFetch(`/api/forms/${encodeURIComponent(id)}${permanent ? '?permanent=true' : ''}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await getApiError(res, 'The evaluation form could not be deleted.'));
      const result = await res.json().catch(() => ({})) as { responsesDeleted?: number };

      setForms(prev => prev.filter(f => f.id !== id));
      if (permanent) {
        setEvaluations(prev => prev.filter(item => item.formId !== id));
        setActivities(prev => prev.map(activity => activity.assignedFormId === id ? { ...activity, assignedFormId: undefined } : activity));
        const count = Number(result.responsesDeleted) || 0;
        addToast({ type: 'success', title: 'Form Deleted', description: `The form${count > 0 ? ` and its ${count} response${count === 1 ? '' : 's'}` : ''} were permanently removed.` });
      } else {
        addToast({ type: 'info', title: 'Form Archived', description: 'Evaluation form archived.' });
      }
      return true;
    } catch (error) {
      addToast({
        type: 'error',
        title: 'Form Delete Failed',
        description: error instanceof Error ? error.message : 'The evaluation form could not be deleted.'
      });
      return false;
    }
  };

  const duplicateForm = async (id: string): Promise<EvaluationForm> => {
    const res = await apiFetch(`/api/forms/${id}/duplicate`, { method: 'POST' });
    const cloned = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(cloned.error || 'The evaluation form could not be duplicated.');
    setForms(prev => [cloned, ...prev]);
    addToast({ type: 'success', title: 'Form Cloned', description: `Created new draft template "${cloned.title}".` });
    return cloned;
  };

  // Survey Management
  const createSurvey = async (surveyData: Partial<Survey>): Promise<Survey> => {
    const res = await apiFetch('/api/surveys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(surveyData)
    });
    const created = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(created.error || 'The survey could not be created.');
    setSurveys(prev => [created, ...prev]);
    addToast({ type: 'success', title: 'Survey Created', description: `Stakeholder survey "${created.title}" registered.` });
    return created;
  };

  const updateSurvey = async (id: string, surveyData: Partial<Survey>): Promise<Survey> => {
    const res = await apiFetch(`/api/surveys/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(surveyData)
    });
    const updated = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(updated.error || 'The survey could not be updated.');
    setSurveys(prev => prev.map(s => s.id === id ? updated : s));
    addToast({ type: 'success', title: 'Survey Updated', description: `Saved changes to "${updated.title}".` });
    return updated;
  };

  const deleteSurvey = async (id: string, options: { permanent?: boolean } = {}): Promise<boolean> => {
    const permanent = options.permanent === true;
    try {
      const res = await apiFetch(`/api/surveys/${encodeURIComponent(id)}${permanent ? '?permanent=true' : ''}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await getApiError(res, permanent ? 'The survey could not be deleted.' : 'The survey could not be archived.'));

      if (permanent) {
        const result = await res.json().catch(() => ({})) as { responsesDeleted?: number };
        const count = Number(result.responsesDeleted) || 0;
        setSurveys(prev => prev.filter(survey => survey.id !== id));
        addToast({
          type: 'success',
          title: 'Survey Deleted',
          description: count > 0 ? `The survey and its ${count} response${count === 1 ? '' : 's'} were permanently removed.` : 'The survey was permanently removed.'
        });
      } else {
        setSurveys(prev => prev.map(survey => survey.id === id ? { ...survey, status: 'closed' } : survey));
        addToast({ type: 'info', title: 'Survey Archived', description: 'The survey was closed and its responses were retained.' });
      }
      return true;
    } catch (error) {
      addToast({
        type: 'error',
        title: permanent ? 'Survey Not Deleted' : 'Survey Not Archived',
        description: error instanceof Error ? error.message : 'The survey could not be deleted.'
      });
      return false;
    }
  };

  const submitSurveyResponse = async (surveyId: string, answers: Record<string, any>, name?: string, email?: string): Promise<boolean> => {
    const res = await apiFetch(`/api/surveys/${surveyId}/responses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers, respondentName: name, respondentEmail: email })
    });
    if (res.ok) {
      addToast({ type: 'success', title: 'Survey Submitted', description: 'Thank you for your valuable feedback.' });
      refreshMetrics();
      return true;
    }
    addToast({ type: 'error', title: 'Survey Not Submitted', description: await getApiError(res, 'Your survey response could not be submitted.') });
    return false;
  };

  const refreshConfiguration = (): Promise<void> => {
    const includeSettings = isAuthenticated;
    const activeRequest = configurationRequest.current;
    if (activeRequest) {
      if (includeSettings && !activeRequest.includesSettings) {
        return activeRequest.promise.then(() =>
          isAuthenticatedRef.current ? refreshConfiguration() : undefined
        );
      }
      return activeRequest.promise;
    }

    const requestId = ++configurationRequestId.current;
    setIsConfigurationLoading(true);
    setConfigurationError('');

    let request: Promise<void> = Promise.resolve();
    request = (async () => {
      try {
        const signal = AbortSignal.timeout(10_000);
        const [themeResponse, settingsResponse] = await Promise.all([
          apiFetch('/api/public/config', { cache: 'no-store', signal }),
          includeSettings
            ? apiFetch('/api/settings', { cache: 'no-store', signal })
            : Promise.resolve(null)
        ]);
        if (!themeResponse.ok) throw new Error(await getApiError(themeResponse, 'The saved website configuration could not be loaded.'));

        const result = await themeResponse.json() as { theme?: unknown; version?: unknown };
        if (
          !result.theme ||
          typeof result.theme !== 'object' ||
          typeof (result.theme as WebsiteTheme).siteName !== 'string' ||
          typeof (result.theme as WebsiteTheme).primaryColor !== 'string' ||
          !Number.isSafeInteger(result.version)
        ) {
          throw new Error('The saved website configuration is invalid.');
        }
        const receivedThemeVersion = result.version as number;
        if (!themeLoadedFromServer.current || receivedThemeVersion >= themeVersion.current) {
          const loadedTheme = result.theme as WebsiteTheme;
          themeVersion.current = receivedThemeVersion;
          setTheme(loadedTheme);
          applyThemeToDOM(loadedTheme);
          configurationCache.current = {
            ...configurationCache.current,
            theme: loadedTheme,
            themeVersion: receivedThemeVersion
          };
        }
        themeLoadedFromServer.current = true;

        if (settingsResponse) {
          if (!settingsResponse.ok) throw new Error(await getApiError(settingsResponse, 'Institutional settings could not be loaded.'));
          const receivedSettingsVersion = Number(settingsResponse.headers.get('X-Configuration-Version'));
          const loadedSettings = await settingsResponse.json() as SystemSettings;
          if (!Number.isSafeInteger(receivedSettingsVersion) || !loadedSettings || typeof loadedSettings !== 'object') {
            throw new Error('The saved institutional settings are invalid.');
          }
          if (!systemSettingsLoadedFromServer.current || receivedSettingsVersion >= systemSettingsVersion.current) {
            systemSettingsVersion.current = receivedSettingsVersion;
            setSystemSettings(loadedSettings);
            configurationCache.current = {
              ...(configurationCache.current || {
                theme: theme,
                themeVersion: themeVersion.current
              }),
              systemSettings: loadedSettings,
              systemSettingsVersion: receivedSettingsVersion
            };
          }
          systemSettingsLoadedFromServer.current = true;
        }

        if (configurationCache.current) {
          try {
            localStorage.setItem(LOCAL_STORAGE_CONFIGURATION_KEY, JSON.stringify(configurationCache.current));
          } catch (error) {
            console.warn('Could not cache the saved configuration in this browser.', error);
          }
        }
        configurationLoaded.current = true;
        if (requestId === configurationRequestId.current) setConfigurationError('');
      } catch (error) {
        const message = error instanceof Error && error.name === 'TimeoutError'
          ? 'Configuration refresh timed out. Your current settings are still available.'
          : error instanceof Error
            ? error.message
            : 'The saved configuration could not be loaded.';
        console.error('Failed to load the latest saved configuration:', error);
        if (requestId === configurationRequestId.current) setConfigurationError(message);
      } finally {
        if (requestId === configurationRequestId.current) setIsConfigurationLoading(false);
        if (configurationRequest.current?.promise === request) configurationRequest.current = null;
      }
    })();
    configurationRequest.current = { includesSettings: includeSettings, promise: request };
    return request;
  };

  const persistConfigurationCache = () => {
    if (!configurationCache.current) return;
    try {
      localStorage.setItem(LOCAL_STORAGE_CONFIGURATION_KEY, JSON.stringify(configurationCache.current));
    } catch (error) {
      console.warn('Could not cache the saved configuration in this browser.', error);
    }
  };

  // Website Theme Customization
  const updateTheme = async (newTheme: Partial<WebsiteTheme>, showToast = false): Promise<boolean> => {
    try {
      const merged = { ...theme, ...newTheme };
      const res = await apiFetch('/api/theme', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'If-Match': `"${themeVersion.current}"` },
        body: JSON.stringify(merged)
      });
      if (!res.ok) {
        const errorBody = await res.json().catch(() => null);
        throw new Error(errorBody?.error || 'The appearance settings could not be saved.');
      }

      const savedTheme = await res.json() as WebsiteTheme;
      const savedVersion = Number(res.headers.get('X-Configuration-Version'));
      if (!Number.isSafeInteger(savedVersion)) throw new Error('The database saved the appearance but returned an invalid version.');
      themeLoadedFromServer.current = true;
      if (savedVersion > themeVersion.current) {
        themeVersion.current = savedVersion;
        setTheme(savedTheme);
        applyThemeToDOM(savedTheme);
        configurationCache.current = {
          ...(configurationCache.current || { theme: savedTheme, themeVersion: savedVersion }),
          theme: savedTheme,
          themeVersion: savedVersion
        };
        persistConfigurationCache();
      }
      if (showToast) {
        addToast({
          type: 'success',
          title: 'Theme Customization Published',
          description: 'The saved appearance is now applied across the website.'
        });
      }
      return true;
    } catch (error) {
      console.error('Failed to save website appearance:', error);
      addToast({
        type: 'error',
        title: 'Appearance Not Saved',
        description: error instanceof Error ? error.message : 'The appearance settings could not be saved.'
      });
      return false;
    }
  };

  const resetTheme = async (): Promise<boolean> => {
    try {
      const res = await apiFetch('/api/theme/reset', {
        method: 'POST',
        headers: { 'If-Match': `"${themeVersion.current}"` }
      });
      if (!res.ok) {
        const errorBody = await res.json().catch(() => null);
        throw new Error(errorBody?.error || 'The default appearance could not be saved.');
      }

      const savedTheme = await res.json() as WebsiteTheme;
      const savedVersion = Number(res.headers.get('X-Configuration-Version'));
      if (!Number.isSafeInteger(savedVersion)) throw new Error('The database saved the appearance but returned an invalid version.');
      themeLoadedFromServer.current = true;
      if (savedVersion > themeVersion.current) {
        themeVersion.current = savedVersion;
        setTheme(savedTheme);
        applyThemeToDOM(savedTheme);
        configurationCache.current = {
          ...(configurationCache.current || { theme: savedTheme, themeVersion: savedVersion }),
          theme: savedTheme,
          themeVersion: savedVersion
        };
        persistConfigurationCache();
      }
      addToast({
        type: 'success',
        title: 'Theme Reset to Default',
        description: 'Restored and saved the official SLSU appearance defaults.'
      });
      return true;
    } catch (error) {
      console.error('Failed to reset website appearance:', error);
      addToast({
        type: 'error',
        title: 'Appearance Not Reset',
        description: error instanceof Error ? error.message : 'The default appearance could not be saved.'
      });
      return false;
    }
  };

  // System Settings
  const updateSystemSettings = async (newSettings: Partial<SystemSettings>): Promise<boolean> => {
    try {
      const res = await apiFetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'If-Match': `"${systemSettingsVersion.current}"` },
        body: JSON.stringify(newSettings)
      });
      if (!res.ok) throw new Error(await getApiError(res, 'Could not save institutional settings.'));

      const data = await res.json();
      const savedVersion = Number(res.headers.get('X-Configuration-Version'));
      if (!Number.isSafeInteger(savedVersion)) throw new Error('The database saved the settings but returned an invalid version.');
      systemSettingsLoadedFromServer.current = true;
      if (savedVersion > systemSettingsVersion.current) {
        systemSettingsVersion.current = savedVersion;
        setSystemSettings(data);
        configurationCache.current = {
          ...(configurationCache.current || { theme, themeVersion: themeVersion.current }),
          systemSettings: data,
          systemSettingsVersion: savedVersion
        };
        persistConfigurationCache();
      }
      addToast({
        type: 'success',
        title: 'Settings Saved',
        description: 'Institutional accreditation configurations updated.'
      });
      return true;
    } catch (error) {
      addToast({
        type: 'error',
        title: 'Settings Not Saved',
        description: error instanceof Error ? error.message : 'Could not save institutional settings.'
      });
      return false;
    }
  };

  // Refresh metrics
  const refreshMetrics = async () => {
    if (role !== 'admin') return;
    try {
      const res = await apiFetch('/api/admin/metrics');
      if (res.ok) {
        const data = await res.json();
        setSystemMetrics(data);
      }
    } catch {}
  };

  // Load all initial data from backend API
  const refreshAllData = async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const [commonResults, adminResults] = await Promise.all([
        Promise.allSettled([
          apiFetch('/api/activities'),
          apiFetch('/api/evaluations'),
          apiFetch('/api/forms'),
          apiFetch('/api/surveys'),
          refreshConfiguration()
        ]),
        role === 'admin'
          ? Promise.allSettled([
              apiFetch('/api/admin/metrics'),
              apiFetch('/api/users'),
              apiFetch('/api/audit-logs')
            ])
          : Promise.resolve([])
      ]);
      const [actRes, evalRes, formsRes, surveysRes] = commonResults;
      const [metricsRes, usersRes, logsRes] = adminResults;

      // The server rejected the sign-in even after it was renewed: the session is over. Go to the sign-in page
      // (the current page stays in the address, so signing in again returns here) instead of showing empty data.
      if ([actRes, evalRes, formsRes, surveysRes].some(result => result.status === 'fulfilled' && result.value.status === 401)) {
        clearStoredSession();
        setIsAuthenticated(false);
        const replaced = takeSessionReplacedNotice();
        addToast({ type: 'info', title: replaced ? 'Signed in on another device' : 'Sign In Required', description: replaced || 'Your session has expired. Sign in again to continue where you left off.' });
        return;
      }

      if (actRes.status === 'fulfilled' && actRes.value.ok) {
        setActivities(await actRes.value.json());
      }
      if (evalRes.status === 'fulfilled' && evalRes.value.ok) {
        const evalData = await evalRes.value.json();
        setEvaluations(evalData);
      }
      if (formsRes.status === 'fulfilled' && formsRes.value.ok) {
        setForms(await formsRes.value.json());
      }
      if (surveysRes.status === 'fulfilled' && surveysRes.value.ok) {
        setSurveys(await surveysRes.value.json());
      }
      if (metricsRes?.status === 'fulfilled' && metricsRes.value.ok) {
        setSystemMetrics(await metricsRes.value.json());
      }
      if (usersRes?.status === 'fulfilled' && usersRes.value.ok) {
        setUsers(await usersRes.value.json());
      }
      if (logsRes?.status === 'fulfilled' && logsRes.value.ok) {
        setAuditLogs(await logsRes.value.json());
      }
    } catch (err) {
      console.error('Failed to load application data from the database:', err);
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  useEffect(() => {
    localStorage.removeItem('slsu_ext_current_user_v1');
    localStorage.removeItem('slsu_ext_evals_cache_v1');
    localStorage.removeItem('slsu_ext_theme_v1');
    const savedQueue = localStorage.getItem(LOCAL_STORAGE_QUEUE_KEY);
    if (savedQueue) {
      try { setOfflineQueue(JSON.parse(savedQueue)); } catch {}
    }
    if (sessionStorage.getItem('slsu_google_oauth_pending') === 'true' && supabase) return;
    sessionStorage.removeItem('slsu_google_oauth_pending');
    const token = localStorage.getItem(LOCAL_STORAGE_ACCESS_TOKEN_KEY);
    if (token) {
      const attemptId = authAttempt.current;
      apiFetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000)
      })
        .then(async res => {
          if (attemptId !== authAttempt.current) return;
          if (res.status >= 500 || res.status === 429) throw new TemporaryAuthError('The server is busy. Your session is kept; reload the page to try again.');
          if (!res.ok) throw new Error('Stored sign-in session is no longer valid.');
          const data = await res.json();
          if (attemptId !== authAttempt.current) return;
          setCurrentUser(data.user);
          setIsAuthenticated(true);
        })
        .catch((error: unknown) => {
          if (attemptId !== authAttempt.current) return;
          // A slow network or a busy server must not sign the user out: only a rejected session does.
          if (error instanceof TemporaryAuthError || (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError' || error instanceof TypeError))) {
            addToast({ type: 'info', title: 'Connection Problem', description: 'Could not reach the server. Your sign-in is kept; reload the page to try again.' });
            return;
          }
          clearStoredSession();
          if (error instanceof Error) {
            addToast({ type: 'info', title: 'Sign In Required', description: error.message });
          }
        })
        .finally(() => {
          if (attemptId === authAttempt.current) setIsAuthLoading(false);
        });
    } else {
      setIsAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!supabase) return;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.access_token) {
        localStorage.setItem(LOCAL_STORAGE_ACCESS_TOKEN_KEY, session.access_token);
      } else if (event === 'SIGNED_OUT') {
        clearStoredSession();
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const authClient = supabase;
    if (!authClient || sessionStorage.getItem('slsu_google_oauth_pending') !== 'true') return;
    sessionStorage.removeItem('slsu_google_oauth_pending');
    const attemptId = authAttempt.current;
    let active = true;

    const finishGoogleSignIn = async () => {
      try {
        const { data: { session }, error } = await authClient.auth.getSession();
        if (error) throw error;
        if (!session) throw new Error('Google did not return a valid sign-in session. Please try again.');

        localStorage.setItem(LOCAL_STORAGE_ACCESS_TOKEN_KEY, session.access_token);
        const authorizationHeaders = new Headers();
        authorizationHeaders.set('Authorization', ['Bearer', session.access_token].join(' '));
        const response = await apiFetch('/api/auth/me', {
          headers: authorizationHeaders,
          signal: AbortSignal.timeout(10_000)
        });
        const result = await response.json() as { user?: UserAccount; error?: string };
        if (attemptId !== authAttempt.current) return;
        if (!response.ok || !result.user) {
          clearStoredSession();
          await authClient.auth.signOut();
          throw new Error(result.error || 'This Google account is not authorized for the application.');
        }

        if (!active || attemptId !== authAttempt.current) return;
        // One laptop and one cellphone may stay signed in: this sign-in takes the place of the same kind of device.
        try { await apiFetch('/api/auth/claim-session', { method: 'POST', headers: authorizationHeaders, signal: AbortSignal.timeout(10_000) }); } catch { /* best effort */ }
        setCurrentUser(result.user);
        setIsAuthenticated(true);
        setCurrentView('overview');
        setLoginError('');
      } catch (error) {
        if (active && attemptId === authAttempt.current) {
          clearStoredSession();
          setLoginError(error instanceof Error ? error.message : 'Google sign-in failed. Please try again.');
        }
      } finally {
        if (active && attemptId === authAttempt.current) setIsAuthLoading(false);
      }
    };

    void finishGoogleSignIn();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    void refreshConfiguration();
  }, []);

  useEffect(() => {
    if (isAuthenticated) void refreshConfiguration();
  }, [isAuthenticated]);

  useEffect(() => {
    if (isAuthenticated) void refreshAllData();
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated || role !== 'admin') return;
    // Live data: refresh every 10 seconds while the tab is open, and right away when the tab is shown again,
    // focused, or the internet returns. A refresh that is still running is never started twice.
    let running = false;
    const refreshWhenVisible = () => {
      if (running || document.visibilityState !== 'visible' || !navigator.onLine) return;
      running = true;
      void refreshAllData(true).finally(() => { running = false; });
    };
    const timer = window.setInterval(refreshWhenVisible, 10_000);
    window.addEventListener('focus', refreshWhenVisible);
    window.addEventListener('online', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshWhenVisible);
      window.removeEventListener('online', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [isAuthenticated, role]);

  useEffect(() => {
    localStorage.setItem(LOCAL_STORAGE_QUEUE_KEY, JSON.stringify(offlineQueue));
  }, [offlineQueue]);

  // Submit evaluation
  const submitEvaluation = async (evaluationData: Partial<EvaluationSubmission>): Promise<{ success: boolean; evaluation?: EvaluationSubmission; error?: string }> => {
    if (!evaluationData.activityId || !activities.some(activity => activity.id === evaluationData.activityId)) {
      return { success: false, error: 'Select an available activity before submitting an evaluation.' };
    }

    if (isOfflineMode) {
      const offlineRecord: EvaluationSubmission = {
        id: `offline-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        activityId: evaluationData.activityId,
        formId: evaluationData.formId,
        customAnswers: evaluationData.customAnswers,
        participantName: evaluationData.participantName || 'Anonymous Participant',
        participantEmail: evaluationData.participantEmail || '',
        participantPhone: evaluationData.participantPhone,
        participantCategory: evaluationData.participantCategory || 'community_member',
        controlNumber: evaluationData.controlNumber || `SLSU-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
        verificationMethod: evaluationData.verificationMethod || 'student_id',
        coreRatings: evaluationData.coreRatings || {
          satisfaction: 0,
          objectives: 0,
          relevance: 0,
          facilities: 0,
          timeManagement: 0,
          organization: 0
        },
        specificRatings: evaluationData.specificRatings || {},
        meanRating: evaluationData.meanRating ?? 0,
        comments: evaluationData.comments || { strengths: '', improvements: '', suggestions: '' },
        sentiment: evaluationData.sentiment || {
          overall: 'neutral',
          score: 0,
          topics: [],
          concernUrgency: 'low'
        },
        submissionSource: 'offline_synced',
        submittedAt: new Date().toISOString(),
        deviceInfo: typeof navigator !== 'undefined' ? navigator.userAgent : 'Offline Terminal',
        verified: true,
        consentAccepted: evaluationData.consentAccepted ?? true
      };

      setOfflineQueue(prev => [...prev, offlineRecord]);
      setEvaluations(prev => [offlineRecord, ...prev]);
      setLastSubmittedEvaluation(offlineRecord);
      addToast({
        type: 'info',
        title: 'Stored in Offline Field Queue',
        description: `Control No: ${offlineRecord.controlNumber}. Ready for local reconciliation.`
      });
      return { success: true, evaluation: offlineRecord };
    }

    try {
      const res = await apiFetch('/api/evaluations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(evaluationData)
      });

      if (!res.ok) {
        const errorData = await res.json();
        return { success: false, error: errorData.message || errorData.error || 'Submission failed' };
      }

      const createdEvaluation: EvaluationSubmission = await res.json();
      setEvaluations(prev => [createdEvaluation, ...prev]);
      setLastSubmittedEvaluation(createdEvaluation);
      refreshMetrics();
      addToast({
        type: 'success',
        title: 'Evaluation Successfully Recorded',
        description: `Control No: ${createdEvaluation.controlNumber}. Verified under RA 10173.`
      });
      return { success: true, evaluation: createdEvaluation };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Network error submitting evaluation' };
    }
  };

  const syncOfflineQueue = async (): Promise<{ success: boolean; count: number; error?: string }> => {
    if (offlineQueue.length === 0) {
      return { success: true, count: 0 };
    }

    try {
      const res = await apiFetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batch: offlineQueue })
      });

      if (res.ok) {
        const data = await res.json();
        setOfflineQueue([]);
        localStorage.removeItem(LOCAL_STORAGE_QUEUE_KEY);
        refreshAllData();
        addToast({
          type: 'success',
          title: 'Reconciliation Complete',
          description: `Successfully synced ${data.syncedCount} field evaluation records.`
        });
        return { success: true, count: data.syncedCount };
      }
      return { success: false, count: 0, error: await getApiError(res, 'The server could not synchronize these records.') };
    } catch (err: any) {
      return { success: false, count: 0, error: err.message };
    }
  };

  const logAuditAction = async (action: string, resourceId: string, reason: string, controlNumber?: string): Promise<boolean> => {
    try {
      const res = await apiFetch('/api/audit-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          resourceId,
          reason,
          participantControlNumber: controlNumber,
          adminName: currentUser.name
        })
      });
      if (!res.ok) throw new Error(await getApiError(res, 'The audit event could not be recorded.'));
      const newLog = await res.json();
      setAuditLogs(prev => [newLog, ...prev]);
      return true;
    } catch (error) {
      addToast({
        type: 'error',
        title: 'Audit Event Not Recorded',
        description: error instanceof Error ? error.message : 'The audit event could not be recorded.'
      });
      return false;
    }
  };

  const updateFollowUpStatus = async (evalId: string, status: 'none' | 'pending' | 'in_progress' | 'resolved', notes: string): Promise<boolean> => {
    try {
      const res = await apiFetch(`/api/evaluations/${evalId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, notes })
      });
      if (!res.ok) throw new Error(await getApiError(res, 'Could not update the evaluation follow-up status.'));

      setEvaluations(prev => prev.map(e => e.id === evalId ? { ...e, adminFollowUpStatus: status, adminNotes: notes } : e));
      addToast({ type: 'success', title: 'Follow-up Status Updated', description: `Status changed to ${status}.` });
      return true;
    } catch (error) {
      addToast({
        type: 'error',
        title: 'Follow-up Status Not Saved',
        description: error instanceof Error ? error.message : 'Could not update the evaluation follow-up status.'
      });
      return false;
    }
  };

  const exportDataAsCSV = async (includePII: boolean = false): Promise<void> => {
    if (includePII) {
      const logged = await logAuditAction(
        'FULL_PII_CSV_EXPORT',
        'evaluations_dataset',
        'Authorized administrative bulk export for AACCUP Level III accreditation review.'
      );
      if (!logged) return;
    }

    const headers = [
      'Control Number',
      'Activity ID',
      'Date Submitted',
      'Sector',
      'Participant Name',
      'Email',
      'Phone',
      'Overall Mean Score',
      'Sentiment',
      'Key Strengths',
      'Improvements Needed',
      'Verification Method',
      'Submission Source'
    ];

    const rows = evaluations.map(e => {
      const name = includePII ? e.participantName : `${e.participantName.charAt(0)}***`;
      const email = includePII ? e.participantEmail : `${e.participantEmail.charAt(0)}***@slsu.edu.ph`;
      const phone = includePII ? (e.participantPhone || '') : '***-***-****';

      return [
        `"${e.controlNumber}"`,
        `"${e.activityId}"`,
        `"${e.submittedAt}"`,
        `"${e.participantCategory}"`,
        `"${name}"`,
        `"${email}"`,
        `"${phone}"`,
        `"${e.meanRating}"`,
        `"${e.sentiment.overall}"`,
        `"${(e.comments.strengths || '').replace(/"/g, '""')}"`,
        `"${(e.comments.improvements || '').replace(/"/g, '""')}"`,
        `"${e.verificationMethod}"`,
        `"${e.submissionSource}"`
      ];
    });

    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `SLSU_Evaluations_${includePII ? 'AUTHORIZED_FULL' : 'ANONYMIZED'}_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    addToast({
      type: 'info',
      title: 'Dataset Exported',
      description: `Downloaded ${evaluations.length} evaluation records.`
    });
  };

  return (
    <AppContext.Provider
      value={{
        currentUser,
        role,
        isAuthenticated,
        isAuthLoading,
        isConfigurationLoading,
        configurationError,
        refreshConfiguration,
        loginError,
        clearLoginError: () => setLoginError(''),
        users,
        loginWithEmail,
        loginWithGoogle,
        logout,
        updateMyProfile,
        changeMyPassword,
        updateUserRole,
        createUserAccount,
        deleteUserAccount,
        resetUserPassword,

        currentView,
        setCurrentView,
        goBack,
        canGoBack,
        sidebarCollapsed,
        setSidebarCollapsed,
        mobileMenuOpen,
        setMobileMenuOpen,

        activities,
        selectedActivityId,
        setSelectedActivityId,
        createActivity,
        importEvaluation,
        updateActivity,
        deleteActivity,
        duplicateActivity,

        forms,
        importForm,
        createForm,
        updateForm,
        deleteForm,
        duplicateForm,

        surveys,
        createSurvey,
        updateSurvey,
        deleteSurvey,
        submitSurveyResponse,

        theme,
        updateTheme,
        resetTheme,

        evaluations,
        offlineQueue,
        isOfflineMode,
        setIsOfflineMode,
        auditLogs,
        maskPII,
        setMaskPII,
        systemSettings,
        updateSystemSettings,
        systemMetrics,
        refreshMetrics,
        refreshAllData,
        isLoading,

        toasts,
        addToast,
        dismissToast,

        submitEvaluation,
        syncOfflineQueue,
        logAuditAction,
        updateFollowUpStatus,

        showAboutModal,
        setShowAboutModal,
        showSyncModal,
        setShowSyncModal,
        lastSubmittedEvaluation,
        setLastSubmittedEvaluation,
        exportDataAsCSV
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
