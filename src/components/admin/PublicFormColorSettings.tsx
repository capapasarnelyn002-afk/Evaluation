import React from 'react';
import type { WebsiteTheme } from '../../types';
import { PUBLIC_FORM_COLOR_DEFAULTS, PublicFormColorKey, contrastRatio, parseHex, resolvePublicFormColors } from '../../utils/publicFormColors';

interface Props {
  theme: WebsiteTheme;
  onChange: (field: PublicFormColorKey, value: string) => void;
}

const FIELDS: Array<{ key: PublicFormColorKey; label: string; help: string }> = [
  { key: 'noticeBgColor', label: 'Instructions box background', help: 'The box that shows form and survey instructions.' },
  { key: 'noticeTextColor', label: 'Instructions box text', help: 'Text inside the instructions box.' },
  { key: 'noticeBorderColor', label: 'Instructions box border', help: 'Thin line around the box.' },
  { key: 'choiceSelectedBgColor', label: 'Selected answer background', help: 'A chosen rating or option, and the hover color of buttons.' },
  { key: 'choiceSelectedTextColor', label: 'Selected answer text', help: 'Text of a chosen rating or option.' }
];

const ratioText = (ratio: number | null) => (ratio === null ? '' : `${ratio.toFixed(1)}:1`);

export const PublicFormColorSettings: React.FC<Props> = ({ theme, onChange }) => {
  const value = (key: PublicFormColorKey) => theme[key] || PUBLIC_FORM_COLOR_DEFAULTS[key];
  const resolved = resolvePublicFormColors(theme);
  const noticeRatio = contrastRatio(value('noticeTextColor'), value('noticeBgColor'));
  const selectedRatio = contrastRatio(value('choiceSelectedTextColor'), value('choiceSelectedBgColor'));
  const noticeWeak = noticeRatio !== null && noticeRatio < 4.5;
  const selectedWeak = selectedRatio !== null && selectedRatio < 4.5;

  return (
    <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-xs space-y-4">
      <div className="pb-2 border-b border-slate-100">
        <h3 className="font-bold text-sm text-slate-900">Public forms: instructions box and selected answers</h3>
        <p className="text-xs text-slate-500">These colors are used on the public evaluation forms and surveys. They are separate from the sidebar colors, so a dark sidebar does not affect them.</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="grid gap-3 sm:grid-cols-2">
          {FIELDS.map(field => (
            <div key={field.key}>
              <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor={`pf-${field.key}`}>{field.label}</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label={`${field.label} color picker`}
                  value={parseHex(value(field.key)) ? String(value(field.key)).slice(0, 7) : PUBLIC_FORM_COLOR_DEFAULTS[field.key]}
                  onChange={event => onChange(field.key, event.target.value.toUpperCase())}
                  className="w-10 h-9 rounded border border-slate-300 p-0.5 cursor-pointer"
                />
                <input
                  id={`pf-${field.key}`}
                  type="text"
                  value={value(field.key)}
                  onChange={event => onChange(field.key, event.target.value)}
                  className="flex-1 min-w-0 border border-slate-300 rounded-lg p-2 text-xs font-mono uppercase"
                />
              </div>
              <p className="mt-1 text-[11px] text-slate-500">{field.help}</p>
            </div>
          ))}
        </div>

        <div className="space-y-3" aria-label="Preview">
          <p className="text-xs font-semibold text-slate-700">Preview</p>
          <p className="rounded-lg border p-3 text-sm" style={{ background: resolved.noticeBg, color: resolved.noticeText, borderColor: resolved.noticeBorder }}>
            Please answer each question honestly. Required questions are marked.
          </p>
          <div className="flex flex-wrap gap-2">
            {[1, 2, 3, 4, 5].map(score => (
              <span key={score} className="min-w-10 rounded-lg border px-3 py-2 text-center text-sm" style={score === 4 ? { background: resolved.selectedBg, color: resolved.selectedText, borderColor: 'var(--brand-primary, #0056A6)' } : { background: '#fff', color: '#334155', borderColor: '#e2e8f0' }}>{score}</span>
            ))}
          </div>
          {(noticeWeak || selectedWeak) && (
            <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
              {noticeWeak && <>Instructions text is hard to read on its background ({ratioText(noticeRatio)}; at least 4.5:1 is recommended). </>}
              {selectedWeak && <>Selected answer text is hard to read on its background ({ratioText(selectedRatio)}). </>}
              Visitors will see an automatically readable text color instead until you fix it.
            </p>
          )}
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => (Object.keys(PUBLIC_FORM_COLOR_DEFAULTS) as PublicFormColorKey[]).forEach(key => onChange(key, PUBLIC_FORM_COLOR_DEFAULTS[key]))}
          className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs cursor-pointer"
        >
          Reset these colors to readable defaults
        </button>
      </div>
    </div>
  );
};
