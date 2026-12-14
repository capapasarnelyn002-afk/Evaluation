import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import { ArrowLeft, BarChart3, ClipboardCheck, Eye, EyeOff, LoaderCircle, Lock, ShieldCheck } from 'lucide-react';
import { DatabaseStatusIndicator } from './DatabaseStatusIndicator';
import { UniversityLogo } from './UniversityLogo';

export const LoginModal: React.FC = () => {
  const { loginWithEmail, loginWithGoogle, loginError, clearLoginError } = useApp();
  const [inputEmail, setInputEmail] = useState('');
  const [inputPassword, setInputPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleSubmitting, setIsGoogleSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage('');
    clearLoginError();
    setIsSubmitting(true);
    const success = await loginWithEmail(inputEmail.trim(), inputPassword);
    if (!success) setErrorMessage('Sign-in failed. Check your email and password, then try again.');
    setIsSubmitting(false);
  };

  const handleGoogleLogin = async () => {
    setErrorMessage('');
    setIsGoogleSubmitting(true);
    const error = await loginWithGoogle();
    if (error) {
      setErrorMessage(error);
      setIsGoogleSubmitting(false);
    }
  };

  return (
    <main className="min-h-[100dvh] bg-[var(--bg-page,#F5F8FC)] lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      {/* Brand panel */}
      <aside className="relative hidden overflow-hidden bg-[var(--brand-accent,#003366)] text-white lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[var(--brand-primary,#0056A6)] opacity-40 blur-3xl" aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-32 -left-16 h-80 w-80 rounded-full bg-[var(--brand-secondary,#1976D2)] opacity-30 blur-3xl" aria-hidden="true" />
        <div className="relative flex items-center gap-3">
          <UniversityLogo className="h-14 w-14 rounded-lg bg-white p-1" />
          <p className="text-sm font-semibold tracking-wide">Southern Leyte State University</p>
        </div>
        <div className="relative max-w-lg">
          <h1 className="text-4xl font-bold leading-tight text-white xl:text-5xl">Extension Evaluation System</h1>
          <p className="mt-4 text-base text-blue-100">
            Collect feedback from every extension activity and turn it into clear, trustworthy reports.
          </p>
          <ul className="mt-8 space-y-4 text-sm text-blue-50">
            <li className="flex items-start gap-3"><ClipboardCheck className="mt-0.5 h-5 w-5 shrink-0 text-blue-200" aria-hidden="true" /><span>Build evaluation forms and share a public link with participants.</span></li>
            <li className="flex items-start gap-3"><BarChart3 className="mt-0.5 h-5 w-5 shrink-0 text-blue-200" aria-hidden="true" /><span>See results, satisfaction trends and executive reports in one place.</span></li>
            <li className="flex items-start gap-3"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-blue-200" aria-hidden="true" /><span>Participant data is masked and protected under the Data Privacy Act.</span></li>
          </ul>
        </div>
        <p className="relative text-xs text-blue-200">Authorized users only · Your session is securely verified.</p>
      </aside>

      {/* Form panel */}
      <div className="flex min-h-[100dvh] flex-col items-center justify-center px-4 py-8 sm:px-8 lg:min-h-0">
        <div className="w-full max-w-md">
          <div className="mb-8 text-center lg:text-left">
            <UniversityLogo className="mx-auto mb-4 h-20 w-20 lg:hidden" />
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--brand-primary,#0056A6)] lg:hidden">Southern Leyte State University</p>
            <h1 className="mt-2 text-2xl font-bold text-slate-900 sm:text-3xl lg:mt-0 lg:text-3xl">
              <span className="lg:hidden">Extension Evaluation System</span>
              <span className="hidden lg:inline">Welcome back</span>
            </h1>
            <p className="mt-2 text-sm text-slate-600">
              Sign in with your administrator account to manage evaluation activities and results.
            </p>
          </div>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8">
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
                  onChange={event => { setInputEmail(event.target.value); setErrorMessage(''); clearLoginError(); }}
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
                    value={inputPassword}
                    onChange={event => { setInputPassword(event.target.value); setErrorMessage(''); clearLoginError(); }}
                    className="min-h-12 w-full rounded-lg border border-slate-300 bg-white py-0 pl-3.5 pr-12 text-base text-slate-900 outline-none transition focus:border-[var(--brand-primary,#0056A6)] focus:ring-2 focus:ring-[var(--brand-primary,#0056A6)]/20"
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
              {(errorMessage || loginError) && (
                <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                  {loginError || errorMessage}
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

          <div className="mt-5 flex flex-col items-center gap-4">
            <DatabaseStatusIndicator showHint />
            <a href="/evaluate" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--sidebar-border,#D9E4F0)] bg-white px-4 text-sm font-semibold text-[var(--brand-accent,#003366)] hover:bg-[var(--sidebar-active-bg,#EAF3FC)]">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Public evaluation forms
            </a>
            <p className="text-center text-xs text-slate-500 lg:hidden">Authorized users only · Your session is securely verified.</p>
          </div>
        </div>
      </div>
    </main>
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
