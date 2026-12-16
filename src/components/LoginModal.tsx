import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import { ArrowLeft, BarChart3, ClipboardCheck, Eye, EyeOff, LoaderCircle, Lock, ShieldCheck } from 'lucide-react';
import { DatabaseStatusIndicator } from './DatabaseStatusIndicator';
import { UniversityLogo } from './UniversityLogo';
import type { LoginPageSettings } from '../types';
import { LOGO_PIXELS, panelImageSource, sanitizeLoginPage, upgradeLoginPage } from '../utils/loginPage';

const FEATURE_ICONS = [ClipboardCheck, BarChart3, ShieldCheck];
const ALIGN_ITEMS = { left: 'items-start text-left', center: 'items-center text-center', right: 'items-end text-right' } as const;
const TEXT_ALIGN = { left: 'text-left', center: 'text-center', right: 'text-right' } as const;

export const LoginLogo: React.FC<{ settings: LoginPageSettings; className?: string }> = ({ settings, className = '' }) => {
  const size = LOGO_PIXELS[settings.logoSize];
  const shape = settings.logoShape === 'circle' ? 'rounded-full' : settings.logoShape === 'rounded' ? 'rounded-xl' : '';
  const tile = settings.logoTile ? 'bg-white p-1.5 shadow-sm' : '';
  const frame = `shrink-0 overflow-hidden ${shape} ${tile} ${className}`.trim();
  return (
    <span className={`inline-flex ${frame}`} style={{ width: size, height: size }}>
      {settings.logoSource === 'custom' && settings.logoUrl ? (
        <img src={settings.logoUrl} alt={settings.orgName || 'Logo'} className="block h-full w-full object-contain" draggable={false} />
      ) : (
        <UniversityLogo alt={settings.orgName || 'Logo'} className="h-full w-full" />
      )}
    </span>
  );
};

interface LoginScreenProps {
  settings: LoginPageSettings;
  /** Preview mode is for the admin editor: nothing can be clicked, typed or submitted. */
  preview?: boolean;
  onEmailLogin?: (email: string, password: string) => Promise<boolean>;
  onGoogleLogin?: () => Promise<string | null | undefined | void>;
  externalError?: string | null;
  onClearError?: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ settings, preview = false, onEmailLogin, onGoogleLogin, externalError, onClearError }) => {
  const [inputEmail, setInputEmail] = useState('');
  const [inputPassword, setInputPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleSubmitting, setIsGoogleSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!onEmailLogin) return;
    setErrorMessage('');
    onClearError?.();
    setIsSubmitting(true);
    const success = await onEmailLogin(inputEmail.trim(), inputPassword);
    if (!success) setErrorMessage('Sign-in failed. Check your email and password, then try again.');
    setIsSubmitting(false);
  };

  const handleGoogleLogin = async () => {
    if (!onGoogleLogin) return;
    setErrorMessage('');
    setIsGoogleSubmitting(true);
    const error = await onGoogleLogin();
    if (error) {
      setErrorMessage(error);
      setIsGoogleSubmitting(false);
    }
  };

  const split = settings.layout === 'split';
  const useTheme = settings.useThemeColors;
  const c1 = useTheme ? 'var(--brand-accent,#003366)' : settings.backgroundColor;
  const c2 = useTheme ? 'var(--brand-primary,#0056A6)' : settings.backgroundColor2;
  const textColor = useTheme ? '#ffffff' : settings.textColor;
  const hasPicture = split && panelImageSource(settings) !== '';
  // With the mascot picture the panel stays a deep navy that only lifts a little toward the right edge.
  const surface: React.CSSProperties = {
    color: textColor,
    background: settings.backgroundStyle === 'gradient'
      ? hasPicture
        ? `linear-gradient(135deg, ${c1} 0%, color-mix(in srgb, ${c1} 62%, ${c2}) 100%)`
        : `linear-gradient(135deg, ${c1} 0%, ${c2} 100%)`
      : c1,
  };
  // Secondary words get a soft cyan tint (like the reference) instead of plain white at lower opacity.
  const tint = `color-mix(in srgb, ${textColor} 55%, #8aedff)`;
  const align = settings.logoAlign;
  const logoInPanel = split && settings.logoPlacement === 'panel';
  // Everything in the panel (logo, words, bullets, footer) shares one alignment so the left edge stays tidy.
  const panelAlign = logoInPanel ? align : 'left';
  // In the split layout the logo is shown above the form on small screens when it lives in the brand panel.
  const formLogoClass = logoInPanel ? '@5xl:hidden' : '';
  const panelOnRight = settings.panelSide === 'right';
  const hasPanelText = Boolean(settings.headline || settings.description || settings.features.length);
  const panelPicture = split ? panelImageSource(settings) : '';

  const brandBlock = (
    <div className={`flex flex-col gap-3 ${ALIGN_ITEMS[align]}`}>
      <LoginLogo settings={settings} />
      {settings.orgName && <p className="text-[0.8125rem] font-semibold uppercase leading-snug tracking-[0.1em]" style={{ color: tint }}>{settings.orgName}</p>}
    </div>
  );

  const card = (
    <section className="w-full rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl sm:p-8">
      {settings.showGoogleButton && (
        <>
          <button
            type="button"
            onClick={() => void handleGoogleLogin()}
            disabled={isSubmitting || isGoogleSubmitting}
            className="flex min-h-12 w-full items-center justify-center gap-3 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary,#0056A6)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <GoogleMark />
            {isGoogleSubmitting ? 'Connecting to Google...' : 'Continue with Google'}
          </button>
          <div className="my-5 flex items-center gap-3 text-xs text-slate-500" aria-hidden="true">
            <span className="h-px flex-1 bg-slate-200" />
            <span>or sign in with email</span>
            <span className="h-px flex-1 bg-slate-200" />
          </div>
        </>
      )}

      <form onSubmit={handleLogin} className="space-y-5">
        <div>
          <label htmlFor="login-email" className="mb-1.5 block text-sm font-semibold text-slate-700">Email</label>
          <input
            id="login-email"
            type="email"
            required
            autoComplete="username"
            placeholder="name@example.com"
            value={inputEmail}
            onChange={event => { setInputEmail(event.target.value); setErrorMessage(''); onClearError?.(); }}
            className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-base text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-[var(--brand-primary,#0056A6)] focus:ring-2 focus:ring-[var(--brand-primary,#0056A6)]/20"
          />
        </div>
        <div>
          <label htmlFor="login-password" className="mb-1.5 block text-sm font-semibold text-slate-700">Password</label>
          <div className="relative">
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              required
              autoComplete="current-password"
              placeholder="Enter your password"
              value={inputPassword}
              onChange={event => { setInputPassword(event.target.value); setErrorMessage(''); onClearError?.(); }}
              className="min-h-12 w-full rounded-lg border border-slate-300 bg-white py-0 pl-3.5 pr-12 text-base text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-[var(--brand-primary,#0056A6)] focus:ring-2 focus:ring-[var(--brand-primary,#0056A6)]/20"
            />
            <button
              type="button"
              onClick={() => setShowPassword(value => !value)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              className="no-min-tap absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary,#0056A6)]"
            >
              {showPassword ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
            </button>
          </div>
        </div>
        {(errorMessage || externalError) && (
          <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {externalError || errorMessage}
          </p>
        )}
        <button
          type="submit"
          disabled={isSubmitting}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-[var(--brand-primary,#0056A6)] px-4 text-sm font-bold text-white transition-colors hover:bg-[var(--brand-accent,#003366)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary,#0056A6)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Lock className="h-4 w-4" aria-hidden="true" />}
          {isSubmitting ? 'Signing in...' : 'Sign in'}
        </button>
      </form>
    </section>
  );

  const extras = (tone: 'dark' | 'light') => (
    <div className="mt-5 flex flex-col items-center gap-4">
      {settings.showStatus && (preview ? (
        <span className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">Database connected</span>
      ) : (
        <DatabaseStatusIndicator showHint />
      ))}
      {settings.showPublicFormsLink && (
        <a href="/evaluate" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--sidebar-border,#D9E4F0)] bg-white px-4 text-sm font-semibold text-[var(--brand-accent,#003366)] hover:bg-[var(--choice-selected-bg,#EAF3FC)]">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Public evaluation forms
        </a>
      )}
      {settings.footerNote && (
        <p className={`text-center text-xs ${tone === 'dark' ? 'text-slate-500' : ''} ${tone === 'light' ? 'opacity-90' : ''} ${split ? '@5xl:hidden' : ''}`} style={tone === 'light' ? { color: textColor } : undefined}>
          {settings.footerNote}
        </p>
      )}
    </div>
  );

  // The title follows the logo position only when the logo sits above the form; otherwise it keeps its normal alignment.
  const headerAlign = split ? (logoInPanel ? 'items-center text-center @5xl:items-start @5xl:text-left' : ALIGN_ITEMS[align]) : 'items-center text-center';
  const formHeader = (
    <div className={`mb-8 flex flex-col gap-2 ${headerAlign}`} style={split ? undefined : { color: textColor }}>
      {split && <div className={`w-full ${formLogoClass}`}>{brandBlock}</div>}
      {split && settings.headline && <p className="mt-1 text-lg font-bold text-[var(--brand-accent,#003366)] @5xl:hidden">{settings.headline}</p>}
      <h1 className="text-2xl font-bold sm:text-3xl" style={{ color: split ? '#0f172a' : textColor }}>{settings.formTitle}</h1>
      {settings.formSubtitle && <p className={`text-sm ${split ? 'text-slate-600' : 'opacity-90'}`}>{settings.formSubtitle}</p>}
    </div>
  );

  return (
    <div
      className="@container w-full min-h-[var(--login-min-h,100dvh)] bg-[var(--bg-page,#F5F8FC)]"
      // With its own colors, the whole page (panel, buttons, links, focus rings) follows them, not the website theme.
      style={useTheme ? undefined : ({ '--brand-primary': c2, '--brand-accent': c1 } as React.CSSProperties)}
      {...(preview ? { inert: true, 'aria-hidden': true } : {})}
    >
      {split ? (
        <main className="min-h-[var(--login-min-h,100dvh)] @5xl:grid @5xl:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
          <aside
            className={`relative hidden overflow-hidden @5xl:flex @5xl:min-h-[var(--login-min-h,100dvh)] @5xl:flex-col @5xl:p-12 ${panelPicture ? '@5xl:justify-start @5xl:gap-8' : '@5xl:justify-between'} ${panelOnRight ? '@5xl:order-2' : ''}`}
            style={surface}
          >
            {panelPicture && (
              <>
                {/* The picture spans the full width of the panel along the bottom; the top of it melts into the panel color and a wash keeps the words easy to read. */}
                <img
                  src={panelPicture}
                  alt=""
                  draggable={false}
                  className="pointer-events-none absolute bottom-0 left-0 h-auto max-h-[50%] w-full select-none object-cover object-top"
                  style={{ WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, #000 24%)', maskImage: 'linear-gradient(to bottom, transparent 0%, #000 24%)' }}
                />
                <div
                  className="pointer-events-none absolute inset-0"
                  aria-hidden="true"
                  style={{ background: `linear-gradient(180deg, color-mix(in srgb, ${c1} 78%, transparent) 0%, color-mix(in srgb, ${c1} 40%, transparent) 42%, transparent 68%), linear-gradient(90deg, color-mix(in srgb, ${c1} 30%, transparent) 0%, transparent 60%), linear-gradient(0deg, rgba(0,18,40,0.55) 0%, transparent 22%)` }}
                />
              </>
            )}
            <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-white/10 blur-3xl" aria-hidden="true" />
            <div className="pointer-events-none absolute -bottom-32 -left-16 h-80 w-80 rounded-full bg-white/10 blur-3xl" aria-hidden="true" />
            <div className="relative">{logoInPanel ? brandBlock : <span aria-hidden="true" />}</div>
            <div className={`relative flex w-full max-w-lg flex-col ${ALIGN_ITEMS[panelAlign]} ${panelAlign === 'right' ? 'ml-auto' : panelAlign === 'center' ? 'mx-auto' : ''} ${panelPicture ? '[text-shadow:0_1px_3px_rgba(0,20,50,0.55),0_2px_14px_rgba(0,25,70,0.85)]' : ''}`}>
              {settings.headline && <p className="text-balance text-4xl font-bold leading-[1.1] tracking-tight xl:text-5xl" role="presentation">{settings.headline}</p>}
              {settings.description && <p className="mt-5 max-w-[30rem] text-pretty text-[1.0625rem] leading-relaxed" style={{ color: tint }}>{settings.description}</p>}
              {settings.features.length > 0 && (
                <ul className="mt-9 w-fit max-w-full space-y-3.5 text-left text-[0.9375rem] leading-snug" style={{ color: tint }}>
                  {settings.features.map((feature, index) => {
                    const Icon = FEATURE_ICONS[index % FEATURE_ICONS.length];
                    return (
                      <li key={`${index}-${feature}`} className="flex items-start gap-3">
                        <Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                        <span>{feature}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {!hasPanelText && <span aria-hidden="true" />}
            </div>
            <p className={`relative text-xs ${TEXT_ALIGN[panelAlign]} ${panelPicture ? 'mt-auto' : ''}`} style={{ color: tint }}>{settings.footerNote}</p>
          </aside>

          <div className="flex min-h-[var(--login-min-h,100dvh)] flex-col items-center justify-center px-4 py-8 sm:px-8 @5xl:min-h-0">
            <div className="w-full max-w-md">
              {formHeader}
              {card}
              {extras('dark')}
            </div>
          </div>
        </main>
      ) : (
        <main className="flex min-h-[var(--login-min-h,100dvh)] flex-col items-center justify-center px-4 py-10 sm:px-8" style={surface}>
          <div className="w-full max-w-md">
            <div className={`mb-6 flex flex-col gap-2 ${ALIGN_ITEMS[align]}`}>
              {brandBlock}
              {settings.headline && <p className="mt-1 text-lg font-bold">{settings.headline}</p>}
            </div>
            {formHeader}
            {card}
            {extras('light')}
          </div>
        </main>
      )}
    </div>
  );
};

export const LoginModal: React.FC = () => {
  const { loginWithEmail, loginWithGoogle, loginError, clearLoginError, theme } = useApp();
  const settings = React.useMemo(() => sanitizeLoginPage(upgradeLoginPage(theme.loginPage)), [theme.loginPage]);
  return (
    <LoginScreen
      settings={settings}
      onEmailLogin={loginWithEmail}
      onGoogleLogin={loginWithGoogle}
      externalError={loginError}
      onClearError={clearLoginError}
    />
  );
};

const GoogleMark: React.FC = () => (
  <svg aria-hidden="true" viewBox="0 0 48 48" className="h-5 w-5">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z" transform="translate(0 4)" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.76 7.18l7.73 6C44.42 38.05 46.98 31.9 46.98 24.55Z" />
    <path fill="#FBBC05" d="M10.53 28.59A14.4 14.4 0 0 1 9.75 24c0-1.59.27-3.13.76-4.59l-7.98-6.19A23.9 23.9 0 0 0 0 24c0 3.87.93 7.53 2.56 10.78l7.97-6.19Z" transform="translate(1 0)" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.73-6c-2.14 1.45-4.89 2.3-8.18 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z" />
  </svg>
);
