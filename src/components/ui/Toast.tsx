import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  description?: string;
}

interface ToastProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

const STYLES = {
  success: { accent: '#059669', tint: '#ECFDF5', iconColor: '#047857', Icon: CheckCircle2, duration: 4000 },
  error: { accent: '#E11D48', tint: '#FFF1F2', iconColor: '#BE123C', Icon: AlertCircle, duration: 7000 },
  info: { accent: '#0369A1', tint: '#F0F9FF', iconColor: '#0369A1', Icon: Info, duration: 4500 },
} as const;

export const ToastContainer: React.FC<ToastProps> = ({ toasts, onDismiss }) => {
  // Never show more than 3 toasts at once to prevent screen clutter
  const visibleToasts = toasts.slice(-3);

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-3 bottom-3 z-[110] flex flex-col-reverse gap-2.5 pb-[env(safe-area-inset-bottom)] sm:inset-x-auto sm:bottom-5 sm:right-5 sm:w-full sm:max-w-sm"
    >
      {visibleToasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
};

const ToastItem: React.FC<{ toast: ToastMessage; onDismiss: (id: string) => void }> = ({ toast, onDismiss }) => {
  const style = STYLES[toast.type];
  const [paused, setPaused] = useState(false);
  const remaining = useRef<number>(style.duration);
  const startedAt = useRef(0);

  // Auto-dismiss, but pause while the person hovers or focuses the toast so it can be read.
  useEffect(() => {
    if (paused) return;
    startedAt.current = Date.now();
    const timer = window.setTimeout(() => onDismiss(toast.id), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(800, remaining.current - (Date.now() - startedAt.current));
    };
  }, [paused, toast.id, onDismiss]);

  const Icon = style.Icon;

  return (
    <div
      role={toast.type === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="anim-toast pointer-events-auto relative overflow-hidden rounded-xl border border-slate-200 bg-white shadow-[0_10px_30px_-10px_rgba(15,23,42,0.35)]"
    >
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1.5" style={{ backgroundColor: style.accent }} />
      <div className="flex items-start gap-3 py-3 pl-5 pr-2">
        <span
          aria-hidden="true"
          className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
          style={{ backgroundColor: style.tint, color: style.iconColor }}
        >
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1 pt-0.5">
          <p className="text-sm font-semibold leading-snug text-slate-900 break-words">{toast.title}</p>
          {toast.description && (
            <p className="mt-0.5 text-sm leading-snug text-slate-600 break-words line-clamp-3">{toast.description}</p>
          )}
        </div>
        <button
          onClick={() => onDismiss(toast.id)}
          className="no-min-tap flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-700"
          aria-label="Dismiss notification"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {!paused && (
        <span
          aria-hidden="true"
          className="absolute bottom-0 left-0 h-0.5 w-full origin-left opacity-60"
          style={{ backgroundColor: style.accent, animation: `toast-timer ${remaining.current}ms linear forwards` }}
        />
      )}
    </div>
  );
};
