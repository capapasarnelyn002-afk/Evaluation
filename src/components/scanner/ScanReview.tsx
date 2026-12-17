import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, RotateCw, Trash2 } from 'lucide-react';
import type { Activity, EvaluationForm } from '../../types';
import { activityChoices, activityLabel, defaultActivityId } from '../../utils/scanActivity';
import { applyMatrix } from '../../omr/engine';
import type { ItemReading } from '../../omr/engine';
import { missingRequiredText, reviewFlags, type ReviewFlag } from '../../omr/answers';
import { formatSerial, type PaperItem, type PaperTemplate } from '../../omr/template';
import type { ScanSheet } from '../../omr/scanStore';

export interface ReviewApi {
  change: (sheet: ScanSheet) => void;
  rotate: (pageId: string, degrees: 90 | 180 | 270) => void;
  removePage: (pageId: string) => void;
  movePage: (pageId: string, direction: -1 | 1) => void;
  reread: (pageId: string, forced?: { formId: string; page: number }) => void;
  confirm: () => void;
  busy: boolean;
}

const REASON: Record<ReviewFlag['reason'], string> = {
  multiple: 'More than one mark', uncertain: 'Faint or unclear mark', low_confidence: 'Low confidence',
  required_blank: 'Required, nothing marked', unreadable_page: 'Page could not be read'
};

export const mergedReadings = (sheet: ScanSheet): Record<string, ItemReading> =>
  Object.assign({}, ...sheet.pages.map(page => page.reading?.ok ? page.reading.items : {}));
export const pagesRead = (sheet: ScanSheet): number[] => sheet.pages.flatMap(page => (page.reading?.ok && page.reading.page ? [page.reading.page] : []));

export function sheetFlags(sheet: ScanSheet, form: EvaluationForm, template: PaperTemplate): { open: ReviewFlag[]; all: ReviewFlag[]; missingText: string[] } {
  const all = reviewFlags(form, template, mergedReadings(sheet), sheet.answers, pagesRead(sheet));
  const open = all.filter(flag => {
    if (flag.reason === 'unreadable_page' || flag.reason === 'required_blank') return true;
    const resolved = sheet.reviewed[flag.key] || sheet.corrected[flag.key];
    if (flag.reason === 'multiple') return !(resolved && (sheet.answers.choices[flag.key]?.length ?? 0) <= 1);
    return !resolved;
  });
  return { open, all, missingText: missingRequiredText(form, template, sheet.answers) };
}

export const sheetConfidence = (sheet: ScanSheet): number => {
  const values = Object.values(mergedReadings(sheet)).filter(reading => reading.status === 'marked').map(reading => reading.confidence);
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
};

const ReviewImage: React.FC<{ blob: Blob; items: PaperItem[]; reading: ScanSheet['pages'][number]['reading']; sheet: ScanSheet; imgRef: React.RefObject<HTMLImageElement | null> }> = ({ blob, items, reading, sheet, imgRef }) => {
  const url = useMemo(() => URL.createObjectURL(blob), [blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const H = reading?.ok ? reading.H : undefined;
  return (
    <div className="relative inline-block max-w-full">
      <img ref={imgRef} src={url} alt="Scanned page" className="max-w-full h-auto block border border-slate-300" onLoad={event => setSize({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })} />
      {H && size.w > 0 && (
        <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${size.w} ${size.h}`}>
          {items.flatMap(item => (item.options || []).map((option, index) => {
            const center = applyMatrix(H, option.cx, option.cy);
            const edge = applyMatrix(H, option.cx + option.r, option.cy);
            const radius = Math.hypot(edge.x - center.x, edge.y - center.y) * 1.25;
            const chosen = (item.kind === 'consent' ? sheet.answers.consent : sheet.answers.choices[item.key]?.includes(index)) ?? false;
            const reading_ = reading?.items[item.key];
            const flagged = reading_ && reading_.status !== 'marked' && reading_.status !== 'blank';
            if (!chosen && !flagged) return null;
            return <circle key={`${item.key}-${index}`} cx={center.x} cy={center.y} r={radius} fill="none" strokeWidth={4} stroke={flagged ? '#f59e0b' : '#16a34a'} />;
          }))}
        </svg>
      )}
    </div>
  );
};

const Crop: React.FC<{ image: HTMLImageElement | null; item: PaperItem; reading: ScanSheet['pages'][number]['reading'] }> = ({ image, item, reading }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!image || !item.rect || !reading?.ok || !reading.H || !canvas.current) return;
    const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => applyMatrix(reading.H!, item.rect!.x + u * item.rect!.w, item.rect!.y + v * item.rect!.h));
    const x = Math.max(0, Math.min(...corners.map(c => c.x))), y = Math.max(0, Math.min(...corners.map(c => c.y)));
    const w = Math.min(image.naturalWidth - x, Math.max(...corners.map(c => c.x)) - x), h = Math.min(image.naturalHeight - y, Math.max(...corners.map(c => c.y)) - y);
    if (w <= 0 || h <= 0) return;
    const target = canvas.current; target.width = 560; target.height = Math.max(30, Math.round(560 * h / w));
    target.getContext('2d')?.drawImage(image, x, y, w, h, 0, 0, target.width, target.height);
  }, [image, item, reading]);
  return <canvas ref={canvas} className="w-full max-h-28 object-contain border border-slate-300 rounded bg-white" />;
};

export interface SerialInfo {
  /** The sheet number printed on the paper, or null for sheets printed before sheet numbers existed. */
  serial: string | null;
  /** The pages of this scan carry different sheet numbers. */
  mixed: boolean;
  /** Non-empty when the server says this sheet was already saved: the message to show. */
  saved: string;
  /** The server could not be asked (offline or an error); the server still refuses a duplicate when the sheet is sent. */
  notChecked: boolean;
  /** Another scan in this list has the same sheet number. */
  sameInList: boolean;
}

export const ScanReview: React.FC<{ sheet: ScanSheet; forms: EvaluationForm[]; activities?: Activity[]; template: PaperTemplate | null; serial?: SerialInfo; api: ReviewApi }> = ({ sheet, forms, activities = [], template, serial, api }) => {
  const [pageIndex, setPageIndex] = useState(0);
  const [manualForm, setManualForm] = useState(sheet.formId || '');
  const [manualPage, setManualPage] = useState(1);
  const imageRef = useRef<HTMLImageElement>(null);
  const page = sheet.pages[Math.min(pageIndex, sheet.pages.length - 1)];
  const form = forms.find(entry => entry.id === sheet.formId) || null;
  const flags = form && template ? sheetFlags(sheet, form, template) : { open: [], all: [], missingText: [] };
  const flagged = new Map(flags.open.map(flag => [flag.key, flag.reason]));
  const items = template && page?.reading?.ok && page.reading.page ? template.items.filter(item => item.page === page.reading!.page) : [];
  const editable = ['REVIEW_REQUIRED', 'FAILED'].includes(sheet.status);

  const update = (patch: Partial<ScanSheet>) => api.change({ ...sheet, ...patch });
  const choose = (item: PaperItem, index: number) => {
    if (!editable) return;
    const current = sheet.answers.choices[item.key] || [];
    const next = item.kind === 'multi' ? (current.includes(index) ? current.filter(entry => entry !== index) : [...current, index].sort()) : (current[0] === index ? [] : [index]);
    const original = (mergedReadings(sheet)[item.key]?.selected || []).join(',');
    update({ answers: { ...sheet.answers, choices: { ...sheet.answers.choices, [item.key]: next } }, corrected: { ...sheet.corrected, [item.key]: next.join(',') !== original } });
  };
  const questions: Array<{ id: string; title: string; items: PaperItem[] }> = [];
  for (const item of items) {
    const existing = questions.find(question => question.id === item.questionId);
    if (existing) existing.items.push(item); else questions.push({ id: item.questionId, title: item.questionType === 'rubric_table' ? item.label.split(' — ')[0] : item.label, items: [item] });
  }
  const activityId = sheet.activityId || defaultActivityId(form, activities);
  const serialBlocked = !!serial && (serial.mixed || !!serial.saved || serial.sameInList);
  const canConfirm = !serialBlocked && !!form && !!template && editable && (!activities.length || !!activityId) && flags.open.length === 0 && flags.missingText.length === 0 && sheet.answers.consent && !api.busy;

  const banner = !serial ? null
    : serial.mixed ? { tone: 'red', text: 'The pages of this scan have different sheet numbers, so they are not from the same paper. Remove the page that does not belong, or scan them again as separate sheets.' }
    : serial.saved ? { tone: 'red', text: `${serial.saved} It cannot be saved again.` }
    : serial.sameInList ? { tone: 'red', text: `Another scan in this list has the same sheet number (${formatSerial(serial.serial!)}). Keep only one of them.` }
    : serial.serial && serial.notChecked ? { tone: 'amber', text: `Sheet no. ${formatSerial(serial.serial)}. The system could not check whether it was saved before. The server will refuse it if it was.` }
    : serial.serial ? { tone: 'green', text: `Sheet no. ${formatSerial(serial.serial)}: not saved before.` }
    : page?.reading?.ok ? { tone: 'amber', text: 'No sheet number: this paper was printed before sheet numbers were added. Check by hand that it has not been saved already.' }
    : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0 max-w-full">
      {banner && <p role="status" className={`lg:col-span-2 rounded-lg border px-3 py-2 text-sm ${banner.tone === 'red' ? 'border-red-300 bg-red-50 text-red-900' : banner.tone === 'amber' ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-emerald-300 bg-emerald-50 text-emerald-900'}`}>{banner.text}</p>}
      <div>
        <div className="flex flex-wrap items-center gap-2 mb-2 text-sm">
          {sheet.pages.map((entry, index) => (
            <button key={entry.id} onClick={() => setPageIndex(index)} className={`px-2.5 py-1 rounded border ${index === pageIndex ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-300'}`}>
              Scan {index + 1}{entry.reading?.ok ? ` · p${entry.reading.page}/${entry.reading.total}` : ' · ?'}
            </button>
          ))}
        </div>
        {page && (
          <div className="flex flex-wrap gap-2 mb-2">
            <button disabled={!editable} onClick={() => api.rotate(page.id, 90)} className="inline-flex items-center gap-1 px-2 py-1 text-xs border rounded bg-white disabled:opacity-50"><RotateCw className="w-3.5 h-3.5" />Rotate 90°</button>
            <button disabled={!editable} onClick={() => api.rotate(page.id, 180)} className="px-2 py-1 text-xs border rounded bg-white disabled:opacity-50">Rotate 180°</button>
            <button disabled={!editable || pageIndex === 0} onClick={() => { api.movePage(page.id, -1); setPageIndex(pageIndex - 1); }} className="px-2 py-1 text-xs border rounded bg-white disabled:opacity-50" aria-label="Move page earlier"><ArrowLeft className="w-3.5 h-3.5" /></button>
            <button disabled={!editable || pageIndex >= sheet.pages.length - 1} onClick={() => { api.movePage(page.id, 1); setPageIndex(pageIndex + 1); }} className="px-2 py-1 text-xs border rounded bg-white disabled:opacity-50" aria-label="Move page later"><ArrowRight className="w-3.5 h-3.5" /></button>
            <button disabled={!editable || sheet.pages.length < 2} onClick={() => { api.removePage(page.id); setPageIndex(0); }} className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-red-300 text-red-700 rounded bg-white disabled:opacity-50"><Trash2 className="w-3.5 h-3.5" />Remove page</button>
          </div>
        )}
        {page && <ReviewImage blob={page.blob} items={items} reading={page.reading} sheet={sheet} imgRef={imageRef} />}
        <p className="text-xs text-slate-500 mt-2">Green rings: answers as they stand now. Amber rings: marks the reader was not sure about.</p>
      </div>

      <div className="space-y-3 min-w-0">
        {page && !page.reading?.ok && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm space-y-2 break-words">
            <p className="font-semibold flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" />This page could not be read automatically</p>
            <p>{page.reading?.reason === 'marks_not_found' ? 'The four black corner squares were not all found. This scanner reads sheets printed from this system. If this is a Word questionnaire, upload the Word file (.docx), or save it as a PDF from Word and upload that PDF: both are read by their text. A photo or screenshot of a Word form cannot be read. Otherwise rotate or rescan the page so that none of the corners are cut off.'
              : page.reading?.reason === 'layout_unreadable' ? 'The sheet number strip under the form code is damaged or unclear, so the layout of this paper could not be confirmed. Rescan it flat, in even light, with the whole top edge visible.'
              : page.reading?.reason === 'unknown_form' ? 'The printed code does not match any evaluation form in this system.'
              : 'The form code at the top could not be read. Choose the form and page number below, and make sure the page is upright.'}</p>
            <div className="flex flex-wrap gap-2 items-center">
              <select value={manualForm} onChange={event => setManualForm(event.target.value)} className="border rounded px-2 py-1 bg-white w-full sm:w-auto max-w-full sm:max-w-[16rem]">
                <option value="">Choose the form…</option>
                {forms.map(entry => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
              </select>
              <label className="text-xs">Page <input type="number" min={1} max={9} value={manualPage} onChange={event => setManualPage(Number(event.target.value) || 1)} className="w-14 border rounded px-1 py-0.5 ml-1" /></label>
              <button disabled={!manualForm || !editable} onClick={() => api.reread(page.id, { formId: manualForm, page: manualPage })} className="px-3 py-1 rounded bg-slate-900 text-white text-xs disabled:opacity-50">Read again</button>
            </div>
          </div>
        )}

        {flags.open.length > 0 && editable && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
            <p className="font-semibold">{flags.open.length} item(s) need your attention before this can be confirmed.</p>
          </div>
        )}

        {questions.map(question => (
          <div key={question.id} className="rounded-lg border border-slate-200 bg-white p-3">
            <p className="text-sm font-medium text-slate-900">{question.title}</p>
            {question.items.map(item => {
              const reading = mergedReadings(sheet)[item.key];
              const reason = flagged.get(item.key);
              const chosen = sheet.answers.choices[item.key] || [];
              return (
                <div key={item.key} className={`mt-2 rounded-md p-2 ${reason ? 'bg-amber-50 border border-amber-300' : 'bg-slate-50'}`}>
                  {item.rowKey && <p className="text-xs text-slate-600 mb-1">{item.rowKey}</p>}
                  {item.kind === 'text' ? (
                    <div className="space-y-1.5">
                      <Crop image={imageRef.current} item={item} reading={page.reading} />
                      <input disabled={!editable} value={sheet.answers.texts[item.key] || ''} onChange={event => update({ answers: { ...sheet.answers, texts: { ...sheet.answers.texts, [item.key]: event.target.value } } })} placeholder="Type what is written (handwriting is not read automatically)" className="w-full border rounded px-2 py-1 text-sm" />
                    </div>
                  ) : item.kind === 'consent' ? (
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!editable} checked={sheet.answers.consent} onChange={event => update({ answers: { ...sheet.answers, consent: event.target.checked } })} />Consent box is ticked on the paper</label>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {(item.options || []).map((option, index) => (
                        <button key={index} disabled={!editable} onClick={() => choose(item, index)} className={`px-2 py-1 rounded border text-xs ${chosen.includes(index) ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white border-slate-300'}`}>{String(option.label)}</button>
                      ))}
                    </div>
                  )}
                  {reading && item.kind !== 'text' && item.kind !== 'consent' && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span>Read: {reading.status} · confidence {Math.round(reading.confidence * 100)}%</span>
                      {reason && <span className="text-amber-800 font-medium">{REASON[reason]}</span>}
                      {reason && reason !== 'required_blank' && editable && !sheet.reviewed[item.key] && reason !== 'multiple' && (
                        <button onClick={() => update({ reviewed: { ...sheet.reviewed, [item.key]: true } })} className="underline">Looks right</button>
                      )}
                      {sheet.corrected[item.key] && <span className="text-blue-700">Corrected by you</span>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}

        <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
          <label className="block text-sm font-medium">Form
            <select disabled={!editable} value={sheet.formId || ''} onChange={event => update({ formId: event.target.value || null })} className="mt-1 block w-full border rounded px-2 py-1 bg-white">
              <option value="">Not recognised: choose the form…</option>
              {forms.map(entry => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
            </select>
          </label>
          {activities.length > 0 && (
            <label className="block text-sm font-medium">Activity (the ratings are recorded under this activity)
              <select disabled={!editable} value={activityId} onChange={event => update({ activityId: event.target.value || null })} className="mt-1 block w-full border rounded px-2 py-1 bg-white">
                <option value="">Choose the activity…</option>
                {activityChoices(form, activities).map(entry => <option key={entry.id} value={entry.id}>{activityLabel(entry)}</option>)}
              </select>
            </label>
          )}
          {flags.missingText.length > 0 && <p className="text-xs text-amber-800">Required written answers still empty: {flags.missingText.join(', ')}</p>}
          {!sheet.answers.consent && editable && <p className="text-xs text-amber-800">The consent box must be ticked on the paper before the answers can be saved.</p>}
          {sheet.error && <p className="text-xs text-red-700">{sheet.error}</p>}
          <button disabled={!canConfirm} onClick={api.confirm} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium disabled:opacity-40">
            <CheckCircle2 className="w-4 h-4" />Confirm and send to the system
          </button>
        </div>
      </div>
    </div>
  );
};
