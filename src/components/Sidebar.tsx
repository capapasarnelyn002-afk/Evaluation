import React, { useEffect, useRef } from 'react';
import { useApp } from '../context/AppContext';
import { UserRole } from '../types';
import {
  BarChart3,
  Users,
  FileSpreadsheet,
  ShieldCheck,
  Settings,
  Palette,
  LogIn,
  Calendar,
  ScanLine,
  Sparkles,
  LogOut,
  ChevronLeft,
  ChevronRight,
  X,
  UserCheck,
  HelpCircle,
  FileEdit,
  ClipboardList,
} from 'lucide-react';
import { UniversityLogo } from './UniversityLogo';

interface NavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  badge?: string | number;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const initialsOf = (name?: string) =>
  (name || 'A')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || 'A';

export const Sidebar: React.FC = () => {
  const {
    currentUser,
    role,
    currentView,
    setCurrentView,
    sidebarCollapsed,
    setSidebarCollapsed,
    mobileMenuOpen,
    setMobileMenuOpen,
    setShowAboutModal,
    logout,
    evaluations,
    activities,
    forms,
    surveys,
    theme
  } = useApp();

  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // Mobile drawer: close with Escape, lock page scroll behind it, and move focus inside.
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileMenuOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    closeButtonRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [mobileMenuOpen, setMobileMenuOpen]);

  const icon = 'h-[18px] w-[18px]';
  const navGroups: NavGroup[] = role !== 'admin' ? [] : [
    {
      label: 'Overview',
      items: [{ id: 'overview', label: 'Dashboard', icon: <BarChart3 className={icon} /> }],
    },
    {
      label: 'Manage',
      items: [
        { id: 'activities', label: 'Evaluation Activities', icon: <Calendar className={icon} />, badge: activities.length },
        { id: 'form_builder', label: 'Evaluation Form Builder', icon: <FileEdit className={icon} />, badge: forms.length },
        { id: 'surveys', label: 'Surveys', icon: <ClipboardList className={icon} />, badge: surveys.length },
        { id: 'scanner', label: 'OCR Document Scanner', icon: <ScanLine className={icon} /> },
      ],
    },
    {
      label: 'Insights',
      items: [
        { id: 'reports', label: 'Results & Reports', icon: <Sparkles className={icon} /> },
        { id: 'submissions', label: 'Submissions Feed', icon: <FileSpreadsheet className={icon} />, badge: evaluations.length },
      ],
    },
    {
      label: 'Administration',
      items: [
        { id: 'users', label: 'User Management', icon: <Users className={icon} /> },
        { id: 'audit', label: 'Activity Logs', icon: <ShieldCheck className={icon} /> },
        { id: 'settings', label: 'System Settings', icon: <Settings className={icon} /> },
        { id: 'appearance', label: 'Appearance & Typography', icon: <Palette className={icon} /> },
        { id: 'login_page', label: 'Login Page', icon: <LogIn className={icon} /> },
        { id: 'account', label: 'My Account', icon: <UserCheck className={icon} /> },
      ],
    },
  ];

  const getRoleBadgeStyle = (userRole: UserRole) => {
    return userRole === 'admin'
      ? 'bg-[#EAF3FC] text-[#003366] border-[#D9E4F0]'
      : 'bg-slate-100 text-slate-700 border-slate-300';
  };

  const logoTextColor = theme.sidebarLogoTextColor || theme.sidebarTextColor || '#1e293b';
  const sidebarBorder = theme.sidebarBorderColor || '#e2e8f0';
  const activeItemBg = theme.sidebarActiveItemBg || theme.primaryColor;
  const activeItemText = theme.sidebarActiveItemText || '#ffffff';

  // `collapsed` is only ever true for the desktop rail; the mobile drawer is always full width.
  const renderContent = (collapsed: boolean, mobile: boolean) => (
    <div
      className="h-full min-h-0 flex flex-col border-r select-none"
      style={{ backgroundColor: theme.sidebarBgColor, color: theme.sidebarTextColor, borderColor: sidebarBorder }}
    >
      {/* Brand header */}
      <div
        className={`flex h-16 shrink-0 items-center border-b ${collapsed ? 'justify-center px-2' : 'justify-between gap-2 px-4'}`}
        style={{ borderColor: sidebarBorder }}
      >
        {collapsed ? (
          <button
            onClick={() => setSidebarCollapsed(false)}
            className="no-min-tap group relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg bg-white transition-transform hover:scale-105"
            title="Expand sidebar"
            aria-label="Expand sidebar"
          >
            <UniversityLogo alt="" className="h-full w-full" />
            <span className="absolute -right-3 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-sm">
              <ChevronRight className="h-3 w-3" />
            </span>
          </button>
        ) : (
          <>
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white">
                <UniversityLogo alt="Southern Leyte State University" className="h-full w-full" />
              </div>
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-bold leading-tight tracking-tight" style={{ color: logoTextColor }}>
                  {theme.logoText || 'SLSU-Hinunangan'}
                </span>
                <span className="truncate text-xs font-semibold uppercase leading-tight tracking-wide opacity-75" style={{ color: logoTextColor }}>
                  {theme.siteTagline ? 'Evaluation System' : 'Extension Evaluation'}
                </span>
              </div>
            </div>
            {mobile ? (
              <button
                ref={closeButtonRef}
                onClick={() => setMobileMenuOpen(false)}
                className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-black/5 hover:text-slate-900"
                aria-label="Close menu"
              >
                <X className="h-5 w-5" />
              </button>
            ) : (
              <button
                onClick={() => setSidebarCollapsed(true)}
                className="no-min-tap flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-black/5 hover:text-slate-900"
                title="Collapse sidebar"
                aria-label="Collapse sidebar"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            )}
          </>
        )}
      </div>

      {/* Signed-in user card */}
      {!collapsed && (
        <div className="shrink-0 px-3 pt-3">
          <div className="flex items-center gap-3 rounded-xl border bg-black/[0.03] p-3" style={{ borderColor: sidebarBorder }}>
            <span
              aria-hidden="true"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
              style={{ backgroundColor: theme.primaryColor || '#0056A6' }}
            >
              {initialsOf(currentUser.name)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold leading-tight">{currentUser.name}</p>
              <div className="mt-1 flex min-w-0 items-center gap-1.5">
                <span className={`shrink-0 rounded-md border px-1.5 py-px text-xs font-bold uppercase tracking-wide ${getRoleBadgeStyle(role)}`}>
                  {role}
                </span>
                <span className="truncate text-xs opacity-70">{currentUser.title || currentUser.department || ''}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Navigation */}
      <nav aria-label="Main navigation" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 pt-2">
        {navGroups.map((group, groupIndex) => (
          <div key={group.label} className={groupIndex === 0 ? '' : collapsed ? 'mt-2 border-t pt-2' : 'mt-4'} style={collapsed && groupIndex > 0 ? { borderColor: sidebarBorder } : undefined}>
            {!collapsed && (
              <p className="px-3 pb-1.5 text-xs font-bold uppercase tracking-wider opacity-60">{group.label}</p>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const isActive = currentView === item.id;
                return (
                  <li key={item.id}>
                    <button
                      onClick={() => {
                        setCurrentView(item.id);
                        setMobileMenuOpen(false);
                      }}
                      aria-current={isActive ? 'page' : undefined}
                      title={item.label}
                      aria-label={collapsed ? item.label : undefined}
                      className={`relative flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition-colors lg:py-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-slate-700 lg:text-[13px] ${
                        isActive ? '' : 'hover:bg-black/5'
                      } ${collapsed ? 'justify-center px-2' : ''}`}
                      style={{
                        color: isActive ? activeItemText : theme.sidebarTextColor,
                        ...(isActive ? { backgroundColor: activeItemBg } : {}),
                      }}
                    >
                      {isActive && !collapsed && (
                        <span aria-hidden="true" className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full" style={{ backgroundColor: theme.primaryColor || activeItemText }} />
                      )}
                      <span className="shrink-0" aria-hidden="true">{item.icon}</span>
                      {!collapsed && (
                        <>
                          <span className="min-w-0 flex-1 truncate">{item.label}</span>
                          {item.badge !== undefined && (
                            <span
                              className={`min-w-[1.5rem] rounded-full px-2 py-0.5 text-center text-xs font-bold tabular-nums ${
                                isActive ? 'bg-white/70 text-slate-900' : 'bg-black/[0.06]'
                              }`}
                            >
                              {item.badge}
                            </span>
                          )}
                        </>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Footer actions */}
      <div className="shrink-0 space-y-1 border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" style={{ borderColor: sidebarBorder }}>
        <button
          onClick={() => {
            setShowAboutModal(true);
            setMobileMenuOpen(false);
          }}
          className={`flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors hover:bg-black/5 lg:text-[13px] ${collapsed ? 'justify-center px-2' : ''}`}
          title="Developer information"
          aria-label={collapsed ? 'Developer information' : undefined}
        >
          <HelpCircle className="h-[18px] w-[18px] shrink-0 opacity-70" aria-hidden="true" />
          {!collapsed && <span>Developer Info</span>}
        </button>
        <button
          onClick={logout}
          className={`flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold text-rose-700 transition-colors hover:bg-rose-50 lg:text-[13px] ${collapsed ? 'justify-center px-2' : ''}`}
          title="Sign out"
          aria-label={collapsed ? 'Sign out' : undefined}
        >
          <LogOut className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
          {!collapsed && <span>Sign Out</span>}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop fixed sidebar */}
      <aside
        className={`fixed left-0 top-0 z-30 hidden h-dvh transition-[width] duration-300 lg:block ${sidebarCollapsed ? 'w-20' : 'w-64'}`}
      >
        {renderContent(sidebarCollapsed, false)}
      </aside>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div className="anim-fade fixed inset-0 bg-slate-900/50 backdrop-blur-xs" onClick={() => setMobileMenuOpen(false)} />
          <div className="anim-drawer relative z-50 h-full w-80 max-w-[calc(100vw-3rem)] shadow-2xl">
            {renderContent(false, true)}
          </div>
        </div>
      )}
    </>
  );
};
