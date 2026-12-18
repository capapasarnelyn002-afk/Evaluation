import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileText, Loader2, Trash2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { apiFetch } from '../../utils/api';
import { readFilledDocx, type FilledEntry } from '../../utils/filledDocx';
import { activityChoices, activityLabel, defaultActivityId } from '../../utils/scanActivity';
import { readPdfEntries } from '../../utils/pdfText';
import { documentTitles, extractFromDocument, formQuestions, summarize, surveyQuestions, type FillQuestion, type FillResult, type FillValue } from '../../utils/fillMatcher';
import { bestTitleMatch } from '../../utils/titleMatch';

type Target = { kind: 'survey' | 'form'; id: string };
interface Item {
  id: string;
  fileName: string;
  entries: FilledEntry[];
  titles: string[];
  target: Target | null;
  matchedBy?: 'title' | 'questions';
  edits: Record<string, FillValue | undefined>;
  /** The activity the answers are recorded under (evaluation forms only); empty means the form's own activity. */
  activityId?: string;
  consent: boolean;
  state: 'review' | 'saving' | 'saved' | 'error';
  error?: string;
}

const targetKey = (target: Target | null) => (target ? `${target.kind}:${target.id}` : '');
const valueText = (value: FillValue | undefined) => (Array.isArray(value) ? value.join(', ') : value === undefined ? '' : String(value));

/** Filled-in Word questionnaires: the title picks the survey or form, the answers are read from the document and checked by the person before saving. */
export const WordFormImport: React.FC<{ queue: File[]; onQueueTaken: () => void }> = ({ queue, onQueueTaken }) => {
  const { surveys, forms, activities, refreshAllData, addToast } = useApp();
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const targets = useMemo(() => [
    ...surveys.map(survey => ({ kind: 'survey' as const, id: survey.id, title: survey.title })),
    ...forms.map(form => ({ kind: 'form' as const, id: form.id, title: form.title }))
  ], [surveys, forms]);

  const questionsFor = (target: Target | null): FillQuestion[] => {
    if (!target) return [];
    if (target.kind === 'survey') { const survey = surveys.find(entry => entry.id === target.id); return survey ? surveyQuestions(survey) : []; }
    const form = forms.find(entry => entry.id === target.id);
    return form ? formQuestions(form) : [];
  };
  const readingOf = (item: Item) => extractFromDocument(item.entries, questionsFor(item.target));
  const resultsOf = (item: Item): FillResult[] => readingOf(item).results;
  const formOf = (item: Item) => (item.target?.kind === 'form' ? forms.find(entry => entry.id === item.target!.id) : undefined);
  const [autoSave, setAutoSave] = useState(() => { try { return localStorage.getItem('wordImportAutoSave') === '1'; } catch { return false; } });
  const chooseAutoSave = (value: boolean) => { setAutoSave(value); try { localStorage.setItem('wordImportAutoSave', value ? '1' : '0'); } catch { /* not saved */ } };
  // The activity of the form; failing that, the activity whose title matches a title written in the file.
  const activityOf = (item: Item) => item.activityId || defaultActivityId(formOf(item), activities)
    || (bestTitleMatch(item.titles, activities, activity => activity.title)?.item.id ?? '');
  const valueOf = (item: Item, result: FillResult) => (result.questionId in item.edits ? item.edits[result.questionId] : result.value);

  const addFiles = async (files: File[]) => {
    setBusy(true); setMessage('');
    const added: Item[] = [];
    for (const file of files) {
      try {
        const entries = /\.pdf$/i.test(file.name) ? await readPdfEntries(await file.arrayBuffer()) : await readFilledDocx(await file.arrayBuffer());
        if (!entries.length) { setMessage(`"${file.name}" has no text to read.`); continue; }
        const titles = documentTitles(entries, file.name);
        const match = bestTitleMatch(titles, targets, entry => entry.title);
        // No clear title (for example a Bisaya version with another title): use the form whose questions are found in the document.
        let target: Target | null = match ? { kind: match.item.kind, id: match.item.id } : null;
        let how: Item['matchedBy'] = match ? 'title' : undefined;
        if (!target) {
          const scored = targets.map(entry => {
            const found = extractFromDocument(entries, questionsFor(entry)).results.filter(result => result.status !== 'not_found').length;
            const total = questionsFor(entry).length;
            return { entry, ratio: total ? found / total : 0, total };
          }).sort((a, b) => b.ratio - a.ratio);
          if (scored[0] && scored[0].ratio >= 0.7 && (!scored[1] || scored[0].ratio - scored[1].ratio >= 0.15)) { target = { kind: scored[0].entry.kind, id: scored[0].entry.id }; how = 'questions'; }
        }
        added.push({ id: crypto.randomUUID(), fileName: file.name, entries, titles, target, matchedBy: how, edits: {}, consent: false, state: 'review' });
      } catch (error) {
        setMessage(error instanceof Error ? `"${file.name}": ${error.message}` : `"${file.name}" could not be read.`);
      }
    }
    setItems(current => [...current, ...added]);
    setBusy(false);
    if (autoSave) {
      // Every file that is clear is saved to its activity by itself; anything doubtful stays in the list with the reason.
      const waiting: Item[] = [];
      for (const item of added) {
        const questions = questionsFor(item.target), results = resultsOf(item);
        const isForm = item.target?.kind === 'form';
        const read = summarize(results, questions, result => result.value);
        const problem = !item.target ? 'The title of this file does not match any form or survey.'
          : results.some(result => result.status === 'unclear') ? 'Some answers are unclear (double or unexpected marks).'
          : results.some((result, index) => questions[index]?.required && (result.value === undefined || result.value === '')) ? 'A required answer is missing.'
          : read.ratingsTotal > 0 && read.ratingsRead === 0 ? 'No ratings could be read from this file.'
          : isForm && activities.length && !activityOf(item) ? 'No activity matches this file.' : '';
        if (problem) { update(item.id, { state: 'error', error: `Not saved automatically. ${problem} Check it below.` }); continue; }
        waiting.push({ ...item, consent: true });
      }
      for (const item of waiting) { update(item.id, { consent: true }); await save(item); }
    }
  };
  useEffect(() => {
    if (!queue.length) return;
    onQueueTaken();
    void addFiles(queue);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue]);

  const update = (id: string, change: Partial<Item>) => setItems(current => current.map(item => item.id === id ? { ...item, ...change } : item));

  const save = async (item: Item) => {
    if (!item.target) return;
    const results = resultsOf(item);
    const answers: Record<string, unknown> = {};
    for (const result of results) {
      const value = valueOf(item, result);
      if (value === undefined || value === '' || (Array.isArray(value) && !value.length)) continue;
      answers[result.questionId] = value;
    }
    update(item.id, { state: 'saving', error: undefined });
    try {
      const response = item.target.kind === 'survey'
        ? await apiFetch(`/api/surveys/${encodeURIComponent(item.target.id)}/responses`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answers }) })
        : await apiFetch('/api/admin/scanned-evaluations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': item.id },
          body: JSON.stringify({
            formId: item.target.id, activityId: activityOf(item) || undefined, answers, comments: '', consentOnPaper: item.consent,
            scan: { source: 'word', fileName: item.fileName, pages: 1, scannedAt: new Date().toISOString(), correctedCount: Object.keys(item.edits).length }
          })
        });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string };
        update(item.id, { state: 'error', error: body.error || `The server did not accept these answers (HTTP ${response.status}).` });
        return;
      }
      update(item.id, { state: 'saved' });
      addToast({ type: 'success', title: 'Answers saved', description: `${item.fileName} was added to "${targets.find(entry => entry.kind === item.target!.kind && entry.id === item.target!.id)?.title}".` });
      void refreshAllData(true);
    } catch {
      update(item.id, { state: 'error', error: 'No connection. Nothing was saved; try again when you are online.' });
    }
  };

  const editor = (item: Item, question: FillQuestion, result: FillResult) => {
    const value = valueOf(item, result);
    const set = (next: FillValue | undefined) => update(item.id, { edits: { ...item.edits, [question.id]: next } });
    const cls = 'w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs';
    if (question.kind === 'rating') {
      const min = question.min ?? 1, max = question.max ?? 5;
      return <select aria-label={question.label} className={cls} value={value === undefined ? '' : String(value)} onChange={event => set(event.target.value ? Number(event.target.value) : undefined)}>
        <option value="">(no answer)</option>{Array.from({ length: max - min + 1 }, (_, index) => min + index).map(number => <option key={number} value={number}>{number}</option>)}
      </select>;
    }
    if (question.kind === 'single') {
      return <select aria-label={question.label} className={cls} value={typeof value === 'string' ? value : ''} onChange={event => set(event.target.value || undefined)}>
        <option value="">(no answer)</option>{(question.options || []).map(option => <option key={option} value={option}>{option}</option>)}
      </select>;
    }
    if (question.kind === 'multiple') {
      const picked = Array.isArray(value) ? value : [];
      return <div className="flex flex-wrap gap-x-3 gap-y-1">{(question.options || []).map(option => (
        <label key={option} className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={picked.includes(option)} onChange={event => set(event.target.checked ? [...picked, option] : picked.filter(entry => entry !== option))} />{option}</label>
      ))}</div>;
    }
    return <textarea aria-label={question.label} rows={1} className={cls} value={valueText(value)} onChange={event => set(question.kind === 'number' ? (event.target.value === '' ? undefined : Number(event.target.value)) : event.target.value)} />;
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 md:p-5">
      <h3 className="flex items-center gap-2 text-base font-bold text-slate-900"><FileText className="h-5 w-5" aria-hidden="true" />Filled Word forms (.docx)</h3>
      <p className="mt-1 max-w-3xl text-sm text-slate-600">Upload questionnaires that were filled in on a computer. The title of each file picks the survey or evaluation form, the answers are read from the document, and you check them before they are saved.</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="inline-flex min-h-10 cursor-pointer items-center rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white">
          Choose Word files
          <input ref={input} type="file" multiple accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="sr-only" disabled={busy}
            onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; if (files.length) void addFiles(files); }} />
        </label>
        <label className="inline-flex max-w-md items-start gap-2 text-xs text-slate-700"><input type="checkbox" className="mt-0.5" checked={autoSave} onChange={event => chooseAutoSave(event.target.checked)} />Save automatically to the matching activity after reading. I confirm the respondents gave their consent on these forms.</label>
        {busy && <span className="inline-flex items-center gap-1.5 text-sm text-blue-700"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Reading…</span>}
        <span className="text-xs text-slate-500">Ticked boxes (Word check boxes, ☒ ☑ ✔, [x]), an X or ✓ under a rating number, and typed answers are recognised. Scanned pictures of paper still use the scanner below.</span>
      </div>
      {message && <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{message}</p>}

      <div className="mt-4 space-y-4">
        {items.map(item => {
          const questions = questionsFor(item.target);
          const results = resultsOf(item);
          const missingRequired = results.filter((result, index) => questions[index]?.required && (valueOf(item, result) === undefined || valueOf(item, result) === '' || (Array.isArray(valueOf(item, result)) && !(valueOf(item, result) as string[]).length)));
          const isForm = item.target?.kind === 'form';
          const readSummary = summarize(results, questions, result => valueOf(item, result));
          // A file whose ratings could not be read at all would be saved as an evaluation with no ratings in it.
          const noRatingsRead = readSummary.ratingsTotal > 0 && readSummary.ratingsRead === 0;
          const canSave = !!item.target && item.state !== 'saving' && item.state !== 'saved' && missingRequired.length === 0 && !noRatingsRead && (!isForm || (item.consent && (!activities.length || !!activityOf(item))));
          return (
            <div key={item.id} className="rounded-lg border border-slate-200">
              <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-slate-50 p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900">{item.fileName}</p>
                  <p className="truncate text-xs text-slate-500">Title read: {item.titles[0]}</p>
                </div>
                <select aria-label={`Place ${item.fileName} into`} disabled={item.state === 'saved'} value={targetKey(item.target)} className="max-w-xs rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  onChange={event => { const [kind, ...rest] = event.target.value.split(':'); update(item.id, { target: event.target.value ? { kind: kind as Target['kind'], id: rest.join(':') } : null, matchedBy: undefined, edits: {} }); }}>
                  <option value="">Choose where this goes…</option>
                  <optgroup label="Surveys">{targets.filter(entry => entry.kind === 'survey').map(entry => <option key={entry.id} value={`survey:${entry.id}`}>{entry.title}</option>)}</optgroup>
                  <optgroup label="Evaluation forms">{targets.filter(entry => entry.kind === 'form').map(entry => <option key={entry.id} value={`form:${entry.id}`}>{entry.title}</option>)}</optgroup>
                </select>
                {item.state !== 'saving' && <button type="button" aria-label={`Remove ${item.fileName}`} onClick={() => setItems(current => current.filter(entry => entry.id !== item.id))} className="rounded p-1.5 text-slate-500 hover:text-red-700"><Trash2 className="h-4 w-4" aria-hidden="true" /></button>}
              </div>
              {!item.target && <p className="flex items-start gap-2 p-3 text-xs text-amber-900"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />No survey or form has a clear matching title. Choose where this file goes.</p>}
              {item.target && (
                <div className="p-3">
                  <p className="mb-2 text-xs text-slate-600">{item.matchedBy === 'title' ? 'Matched by title to' : item.matchedBy === 'questions' ? 'Matched by its questions to' : 'Placed in'} <span className="font-semibold text-slate-900">{targets.find(entry => targetKey({ kind: entry.kind, id: entry.id }) === targetKey(item.target))?.title}</span>. Check every answer.</p>
                  {(() => {
                    const reading = readingOf(item);
                    if (reading.copies < 2) return null;
                    return (
                      <p className="mb-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
                        This file holds {reading.copies} copies of the form (for example English and Bisaya). They are read as <b>one respondent</b>, so nothing is counted twice. The copies agree on {reading.agree} of {reading.compared} ratings and choices{reading.agree < reading.compared ? '; the differences are marked "Unclear" below' : ''}.
                      </p>
                    );
                  })()}
                  {(() => {
                    const sum = summarize(results, questions, result => valueOf(item, result));
                    return (
                      <p className="mb-2 rounded-lg bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-900">
                        Ratings read: {sum.ratingsRead} of {sum.ratingsTotal}{sum.meanRating !== null ? ` (mean ${sum.meanRating.toFixed(2)})` : ''} · Other answers read: {sum.answersRead} of {sum.answersTotal}{sum.needsCheck ? ` · Needs checking: ${sum.needsCheck}` : ''}
                      </p>
                    );
                  })()}
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[520px] border-collapse text-xs">
                      <thead><tr className="bg-slate-50 text-left text-slate-600"><th className="border border-slate-200 p-1.5">Question</th><th className="w-56 border border-slate-200 p-1.5">Answer read</th><th className="w-28 border border-slate-200 p-1.5">Result</th></tr></thead>
                      <tbody>
                        {questions.map((question, index) => {
                          const result = results[index];
                          const edited = question.id in item.edits;
                          const label = edited ? 'Edited' : result.status === 'filled' ? 'Read' : result.status === 'blank' ? 'Blank' : result.status === 'unclear' ? 'Unclear' : 'Not found';
                          const tone = edited || result.status === 'filled' ? 'text-emerald-700' : result.status === 'blank' ? 'text-slate-500' : 'text-amber-800';
                          return (
                            <tr key={question.id}>
                              <td className="border border-slate-200 p-1.5 align-top">{question.label}{question.required && <span className="text-rose-600"> *</span>}</td>
                              <td className="border border-slate-200 p-1.5 align-top">{item.state === 'saved' ? valueText(valueOf(item, result)) : editor(item, question, result)}</td>
                              <td className={`border border-slate-200 p-1.5 align-top font-semibold ${tone}`}>{label}{result.note && !edited && <span className="block font-normal">{result.note}</span>}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {isForm && activities.length > 0 && (
                    <label className="mt-3 block text-xs font-semibold text-slate-700">Activity (the ratings are recorded under this activity)
                      <select aria-label="Activity for these answers" disabled={item.state === 'saved'} value={activityOf(item)} onChange={event => update(item.id, { activityId: event.target.value })} className="mt-1 block w-full max-w-md rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-normal">
                        <option value="">Choose the activity…</option>
                        {activityChoices(formOf(item), activities).map(entry => <option key={entry.id} value={entry.id}>{activityLabel(entry)}</option>)}
                      </select>
                    </label>
                  )}
                  {isForm && item.state !== 'saved' && (
                    <label className="mt-3 flex items-start gap-2 text-xs text-slate-700"><input type="checkbox" checked={item.consent} onChange={event => update(item.id, { consent: event.target.checked })} className="mt-0.5" />The respondent's consent is ticked or stated in this document.</label>
                  )}
                  {noRatingsRead && item.state !== 'saved' && <p role="alert" className="mt-2 text-xs font-semibold text-red-700">No ratings were read from this file, so it cannot be saved yet. Choose the right form or survey above, or type the ratings in the table.</p>}
                  {missingRequired.length > 0 && item.state !== 'saved' && <p className="mt-2 text-xs text-amber-900">Required and still empty: {missingRequired.map(result => questions.find(question => question.id === result.questionId)?.label).join('; ')}. Fill them in above before saving.</p>}
                  <details className="mt-3 text-xs text-slate-600">
                    <summary className="cursor-pointer font-medium">What the reader sees in this file (for checking)</summary>
                    <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 text-[11px]">{item.entries.map((entry, index) => `${index + 1}. ${entry.cells ? entry.cells.join(' | ') : entry.text}`).join('\n')}</pre>
                  </details>
                  {item.error && <p role="alert" className="mt-2 text-xs font-semibold text-red-700">{item.error}</p>}
                  <div className="mt-3 flex items-center gap-3">
                    {item.state === 'saved'
                      ? <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />Saved</span>
                      : <button type="button" disabled={!canSave} onClick={() => void save(item)} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-emerald-700 px-4 text-sm font-semibold text-white disabled:opacity-40">{item.state === 'saving' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}Save these answers</button>}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
