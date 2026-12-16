import React from 'react';
import { RefreshCw, TriangleAlert } from 'lucide-react';

interface State {
  hasError: boolean;
}

/**
 * Catches rendering errors so one broken screen never leaves the user with a blank page.
 */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.error('The application hit an unexpected error:', error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-slate-100 p-4">
        <section role="alert" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-xl">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-600">
            <TriangleAlert className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">Something went wrong</h1>
          <p className="mt-2 text-sm text-slate-600">
            This page could not be displayed. Your saved data is safe. Reload to continue.
          </p>
          <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[var(--brand-primary)] px-5 text-sm font-bold text-white hover:bg-[var(--brand-accent)]"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" /> Reload page
            </button>
            <a
              href="/evaluate"
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--sidebar-border)] px-5 text-sm font-semibold text-[var(--brand-accent)] hover:bg-[var(--choice-selected-bg,#EAF3FC)]"
            >
              Public evaluation forms
            </a>
          </div>
        </section>
      </main>
    );
  }
}
