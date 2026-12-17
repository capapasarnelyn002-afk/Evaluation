import React from 'react';

const BAR = 'var(--brand-primary, #003366)';
const TARGET = '#b45309';
const SOFT = '#e2e8f0';

export interface BarItem { label: string; value: number; note?: string }

/** Horizontal bars on a fixed scale, with an optional dashed target line. Every bar has its value written beside it. */
export const BarChart: React.FC<{ items: BarItem[]; max: number; target?: number; unit?: string; digits?: number; title: string }> = ({ items, max, target, unit = '', digits = 2, title }) => (
  <div role="img" aria-label={`${title}: ${items.map(item => `${item.label} ${item.value.toFixed(digits)}${unit}`).join('; ')}`} className="space-y-2">
    {items.map(item => (
      <div key={item.label} className="grid grid-cols-[minmax(0,13rem)_1fr_4.5rem] items-center gap-3 text-xs sm:grid-cols-[minmax(0,18rem)_1fr_5rem]">
        <span className="truncate text-slate-700" title={item.label}>{item.label}</span>
        <div className="relative h-4 rounded-sm" style={{ background: SOFT }}>
          <div className="h-full rounded-sm" style={{ width: `${Math.max(0, Math.min(100, (item.value / max) * 100))}%`, background: BAR }} />
          {target !== undefined && <div className="absolute -top-1 -bottom-1 w-0 border-l-2 border-dashed" style={{ left: `${(target / max) * 100}%`, borderColor: TARGET }} />}
        </div>
        <span className="text-right font-semibold tabular-nums text-slate-900">{item.value.toFixed(digits)}{unit}</span>
      </div>
    ))}
    {target !== undefined && <p className="flex items-center gap-2 pt-1 text-[11px] text-slate-500"><span className="inline-block h-0 w-5 border-t-2 border-dashed" style={{ borderColor: TARGET }} />Target {target}</p>}
  </div>
);

export interface ColumnItem { label: string; value: number; note?: string }

/** Vertical columns with the value above each one. */
export const ColumnChart: React.FC<{ items: ColumnItem[]; title: string; height?: number; digits?: number; max?: number }> = ({ items, title, height = 150, digits = 0, max: fixedMax }) => {
  const max = fixedMax ?? Math.max(1, ...items.map(item => item.value));
  return (
    <div role="img" aria-label={`${title}: ${items.map(item => `${item.label} ${item.value.toFixed(digits)}`).join('; ')}`} className="flex items-end gap-2 overflow-x-auto pb-1" style={{ minHeight: height + 40 }}>
      {items.map(item => (
        <div key={item.label} className="flex min-w-[3rem] flex-1 flex-col items-center justify-end text-xs" style={{ height: height + 40 }}>
          <span className="mb-1 font-semibold tabular-nums text-slate-900">{item.value.toFixed(digits)}</span>
          <div className="w-full max-w-14 rounded-t-sm" style={{ height: Math.max(2, (item.value / max) * height), background: BAR }} />
          <span className="mt-1 text-center text-[11px] leading-tight text-slate-600">{item.label}</span>
          {item.note && <span className="text-[10px] text-slate-500">{item.note}</span>}
        </div>
      ))}
    </div>
  );
};

/** One stacked bar split into parts, with a legend that states each count and share. */
export const StackedBar: React.FC<{ parts: Array<{ label: string; value: number; colour: string }>; title: string }> = ({ parts, title }) => {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  if (!total) return <p className="text-xs text-slate-500">Nothing recorded yet.</p>;
  return (
    <div role="img" aria-label={`${title}: ${parts.map(part => `${part.label} ${part.value}`).join('; ')}`}>
      <div className="flex h-5 overflow-hidden rounded-sm" style={{ background: SOFT }}>
        {parts.filter(part => part.value > 0).map(part => <div key={part.label} style={{ width: `${(part.value / total) * 100}%`, background: part.colour }} />)}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-700">
        {parts.map(part => (
          <li key={part.label} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: part.colour }} />{part.label}: <span className="font-semibold tabular-nums">{part.value}</span> ({Math.round((part.value / total) * 100)}%)</li>
        ))}
      </ul>
    </div>
  );
};

export const ChartCard: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({ title, hint, children }) => (
  <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
    <h3 className="text-sm font-bold text-slate-900">{title}</h3>
    {hint && <p className="mt-0.5 mb-3 text-xs text-slate-500">{hint}</p>}
    {!hint && <div className="mb-3" />}
    {children}
  </section>
);
