import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, FileUp, Loader2, ScanLine, Trash2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { apiFetch } from '../../utils/api';
import { activityChoices, activityLabel, defaultActivityId } from '../../utils/scanActivity';
import { bestTitleMatch } from '../../utils/titleMatch';
import { ACCEPTED, UnsupportedFileError, fileToPages } from '../../omr/pipeline';
import { QfClient, combineHashes, hashFile } from '../../omr/qf13/client';
import { buildQfAnswers, linkCriteria, linkIsConvincing, otherQuestions, ratingQuestions } from '../../omr/qf13/formMap';
import type { PageReading } from '../../omr/qf13/read';
import { QF_ROWS, QF_ROW_COUNT, type QfRow } from '../../omr/qf13/rows';
import { assembleSheet, rowVerdict, type AlignedRow, type RowVerdict } from '../../omr/qf13/sheet';

type Language = 'english' | 'bisaya';
interface QfPage { id: string; fileName: string; blob: Blob; url: string; fileHash: string; reading: PageReading | null; state: 'ready' | 'reading' | 'done' | 'error'; error?: string }

const VERDICT_STYLE: Record<RowVerdict, string> = {
  clear: 'bg-emerald-100 text-emerald-900', review: 'bg-amber-100 text-amber-900', blank: 'bg-slate-100 text-slate-600', corrected: 'bg-blue-100 text-blue-900'
};
const VERDICT_LABEL: Record<RowVerdict, string> = { clear: 'Clear', review: 'Review', blank: 'Blank', corrected: 'Set by you' };
const CONFIDENCE_LABEL = (confidence: number) => (confidence >= 0.8 ? 'High' : confidence >= 0.5 ? 'Medium' : 'Low');

const GRAY_CANVAS = (canvas: HTMLCanvasElement, image: { width: number; height: number; data: ArrayLike<number> }, crop?: { x0: number; y0: number; x1: number; y1: number }) => {
  const x0 = Math.max(0, Math.floor(crop?.x0 ?? 0)), y0 = Math.max(0, Math.floor(crop?.y0 ?? 0));
  const x1 = Math.min(image.width, Math.ceil(crop?.x1 ?? image.width)), y1 = Math.min(image.height, Math.ceil(crop?.y1 ?? image.height));
  const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
  canvas.width = w; canvas.height = h;
  const context = canvas.getContext('2d')!;
  const out = context.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = image.data[(y0 + y) * image.width + x0 + x], o = (y * w + x) * 4;
    out.data[o] = out.data[o + 1] = out.data[o + 2] = v; out.data[o + 3] = 255;
  }
  context.putImageData(out, 0, 0);
  return context;
};

/** The straightened page with the rows the reader found; the row being looked at is outlined, and each chosen cell is ringed. */
const CorrectedView: React.FC<{ reading: PageReading; chosen: Record<number, number | null>; focusBand: number | null }> = ({ reading, chosen, focusBand }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!ref.current || !reading.corrected || !reading.grid) return;
    const context = GRAY_CANVAS(ref.current, reading.corrected);
    for (const row of reading.rows) {
      const cols = reading.grid.bandCols[row.band];
      context.strokeStyle = row.band === focusBand ? '#2563eb' : 'rgba(100,116,139,0.35)';
      context.lineWidth = row.band === focusBand ? 4 : 1;
      context.strokeRect(row.rect.x0, row.rect.y0, row.rect.x1 - row.rect.x0, row.rect.y1 - row.rect.y0);
      const value = chosen[row.band];
      const ambiguous = row.status === 'uncertain' || row.status === 'multiple';
      for (const column of value ? [value] : ambiguous ? row.selected : []) {
        const cx = (cols[column - 1] + cols[column]) / 2, cy = (row.rect.y0 + row.rect.y1) / 2;
        context.strokeStyle = value ? '#059669' : '#d97706'; context.lineWidth = 3;
        context.beginPath(); context.arc(cx, cy, Math.min(cols[column] - cols[column - 1], row.rect.y1 - row.rect.y0) * 0.5, 0, Math.PI * 2); context.stroke();
      }
    }
  }, [reading, chosen, focusBand]);
  return <canvas ref={ref} className="block h-auto w-full max-w-full rounded border border-slate-300" aria-label="Straightened page with the detected rating table" />;
};

/** A small picture of one table row (all five rating cells), to check a reading against the paper. */
const RowCrop: React.FC<{ reading: PageReading; band: number }> = ({ reading, band }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!ref.current || !reading.corrected || !reading.grid) return;
    const row = reading.rows[band];
    GRAY_CANVAS(ref.current, reading.corrected, { x0: row.rect.x0, x1: row.rect.x1, y0: row.rect.y0, y1: row.rect.y1 });
  }, [reading, band]);
  return <canvas ref={ref} className="h-8 w-auto max-w-full rounded border border-slate-300" aria-label="This row on the paper" />;
};

const REASON_TEXT: Record<string, string> = {
  no_table: 'The rating table was not found. Take the photo again with the whole table in view, flat and in even light.',
  columns_not_found: 'The five rating columns (1 to 5) were not found. Make sure the table is fully visible and not folded or cut off.',
  too_few_rows: 'Only a few table rows were found. Part of the table may be cut off or too blurred.',
  empty_image: 'The picture is too small to read.'
};

/** Reading the original SLSU QF-EX13 form (no printed corner marks): upload, check the pages, review every rating, verify consent, save. */
export const QfScanner: React.FC = () => {
  const { forms, activities, currentUser, refreshAllData, addToast } = useApp();
  const client = useRef<QfClient | null>(null);
  const [open, setOpen] = useState(false);
  const [language, setLanguage] = useState<Language>('english');
  const [formId, setFormId] = useState('');
  const [activityId, setActivityId] = useState('');
  const [pages, setPages] = useState<QfPage[]>([]);
  const [fingerprint, setFingerprint] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [processed, setProcessed] = useState(false);
  const [edits, setEdits] = useState<Record<string, number | null>>({});
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [others, setOthers] = useState<Record<string, string | string[]>>({});
  const [rowsChecked, setRowsChecked] = useState(false);
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [view, setView] = useState<{ pageId: string; mode: 'original' | 'corrected' }>({ pageId: '', mode: 'corrected' });
  const [focus, setFocus] = useState<{ pageId: string; band: number } | null>(null);
  const [duplicate, setDuplicate] = useState<{ saved: boolean; message?: string } | 'failed' | null>(null);
  const attempt = useRef(crypto.randomUUID());
  const pagesRef = useRef<QfPage[]>([]);
  pagesRef.current = pages;
  useEffect(() => () => { client.current?.dispose(); pagesRef.current.forEach(page => URL.revokeObjectURL(page.url)); }, []);

  const usableForms = useMemo(() => forms.filter(form => (form.sections || []).length > 0), [forms]);
  // The form imported from the QF-EX13 Word file has exactly the 22 rating questions of the paper.
  const suggestedForm = useMemo(() => {
    const exact = usableForms.filter(form => ratingQuestions(form).length === 22);
    if (exact.length === 1) return exact[0];
    const byTitle = bestTitleMatch(['Extension Activity Evaluation Form'], exact.length ? exact : usableForms, form => form.title, 0.6);
    return byTitle?.item ?? exact[0] ?? null;
  }, [usableForms]);
  useEffect(() => { if (!formId && suggestedForm) setFormId(suggestedForm.id); }, [formId, suggestedForm]);
  const form = usableForms.find(entry => entry.id === formId) ?? null;
  useEffect(() => { if (form) setActivityId(defaultActivityId(form, activities)); }, [form?.id, activities.length]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let alive = true;
    if (!pages.length) { setFingerprint(''); return; }
    void combineHashes(pages.map(page => page.fileHash)).then(value => { if (alive) setFingerprint(value); });
    return () => { alive = false; };
  }, [pages]);

  const links = useMemo(() => (form ? linkCriteria(form) : []), [form]);
  const linkByCode = useMemo(() => new Map(links.map(link => [link.criterion.code, link])), [links]);
  const extraQuestions = useMemo(() => (form ? otherQuestions(form) : []), [form]);
  const sheet = useMemo(() => assembleSheet(pages.filter(page => page.state === 'done' || page.state === 'error').map(page => ({ id: page.id, reading: page.reading }))), [pages]);
  const entryByIndex = useMemo(() => new Map<number, AlignedRow>(sheet.rows.map(entry => [entry.row.index, entry])), [sheet]);
  const pageById = (id: string) => pages.find(page => page.id === id);
  const orderedPages = useMemo(() => sheet.order.map(id => pages.find(page => page.id === id)!).filter(Boolean), [sheet, pages]);
  const viewPage = pageById(view.pageId) ?? orderedPages[0] ?? null;

  // ratings as the reviewer currently sees them, by criterion code
  const verdicts = useMemo(() => {
    const out = new Map<string, { value: number | null; verdict: RowVerdict }>();
    for (const row of QF_ROWS) {
      if (row.kind !== 'criterion') continue;
      const entry = entryByIndex.get(row.index);
      if (!entry) { out.set(row.code, { value: edits[row.code] ?? null, verdict: row.code in edits ? 'corrected' : 'blank' }); continue; }
      out.set(row.code, rowVerdict(entry, sheet.aligned || rowsChecked, row.code in edits ? edits[row.code] : undefined, !!confirmed[row.code]));
    }
    return out;
  }, [entryByIndex, sheet.aligned, rowsChecked, edits, confirmed]);
  const reviewLeft = [...verdicts.values()].filter(item => item.verdict === 'review').length;
  const ratingsRead = [...verdicts.values()].filter(item => item.value !== null).length;
  const hasPage = processed && orderedPages.some(page => page.reading?.ok);

  // Has this very paper been saved before? Asked as soon as the pages are read.
  useEffect(() => {
    setDuplicate(null);
    if (!processed || !fingerprint || !formId) return;
    let alive = true;
    apiFetch(`/api/admin/scanned-evaluations/serial?formId=${encodeURIComponent(formId)}&fingerprint=${fingerprint}`)
      .then(async response => { const body = await response.json().catch(() => ({})); if (alive) setDuplicate(response.ok ? body : 'failed'); })
      .catch(() => { if (alive) setDuplicate('failed'); });
    return () => { alive = false; };
  }, [processed, fingerprint, formId]);

  const reset = () => {
    pages.forEach(page => URL.revokeObjectURL(page.url));
    setPages([]); setProcessed(false); setEdits({}); setConfirmed({}); setOthers({}); setRowsChecked(false); setConsent(false);
    setSaveError(''); setMessage(''); setDuplicate(null); setFocus(null); attempt.current = crypto.randomUUID();
  };

  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true); setMessage('');
    const added: QfPage[] = [];
    try {
      for (const file of files) {
        const blobs = await fileToPages(file);
        const fileHash = await hashFile(file);
        blobs.forEach((blob, index) => added.push({ id: crypto.randomUUID(), fileName: blobs.length > 1 ? `${file.name} (page ${index + 1})` : file.name, blob, url: URL.createObjectURL(blob), fileHash: blobs.length > 1 ? `${fileHash}:${index}` : fileHash, reading: null, state: 'ready' }));
      }
      const all = [...pagesRef.current, ...added];
      setPages(all); setProcessed(false); setEdits({}); setConfirmed({}); setRowsChecked(false); setConsent(false);
    } catch (error) {
      added.forEach(page => URL.revokeObjectURL(page.url));
      setMessage(error instanceof UnsupportedFileError ? error.message : 'That file could not be opened. Use a JPG, PNG or PDF.');
    } finally { setBusy(false); }
  };

  const move = (index: number, delta: number) => setPages(current => { const next = [...current], target = index + delta; if (target < 0 || target >= next.length) return current; [next[index], next[target]] = [next[target], next[index]]; return next; });
  const remove = (id: string) => setPages(current => { const gone = current.find(page => page.id === id); if (gone) URL.revokeObjectURL(gone.url); return current.filter(page => page.id !== id); });

  const process = async () => {
    if (!client.current) client.current = new QfClient();
    setBusy(true); setMessage(''); setEdits({}); setConfirmed({}); setRowsChecked(false);
    for (const page of pagesRef.current) {
      setPages(current => current.map(entry => entry.id === page.id ? { ...entry, state: 'reading', error: undefined } : entry));
      try {
        const reading = await client.current.read(page.blob);
        setPages(current => current.map(entry => entry.id === page.id ? { ...entry, reading, state: 'done' } : entry));
      } catch (error) {
        setPages(current => current.map(entry => entry.id === page.id ? { ...entry, reading: null, state: 'error', error: error instanceof Error ? error.message : 'This page could not be read.' } : entry));
      }
    }
    setProcessed(true); setBusy(false);
    setView({ pageId: '', mode: 'corrected' });
  };

  const needsRowCheck = !sheet.aligned;
  const needsLink = links.some(link => !link.questionId);
  const canSave = hasPage && !!form && !!formId && reviewLeft === 0 && ratingsRead > 0 && consent && (!needsRowCheck || rowsChecked) && (!activities.length || !!activityId)
    && !(duplicate && duplicate !== 'failed' && duplicate.saved) && !saving;

  const save = async () => {
    if (!form) return;
    setSaving(true); setSaveError('');
    const ratings: Record<string, number | null> = {};
    for (const [code, item] of verdicts) ratings[code] = item.value;
    const answers = buildQfAnswers(form, links, ratings, others);
    const corrected = Object.keys(edits).length;
    const readable = orderedPages.filter(page => page.reading?.ok);
    const clear = [...verdicts.values()].filter(item => item.value !== null).length;
    try {
      const response = await apiFetch('/api/admin/scanned-evaluations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.current },
        body: JSON.stringify({
          formId: form.id, activityId: activityId || undefined, answers, comments: '',
          legacyConsent: { verified: true },
          scan: { source: 'qf_ex13', language, fingerprint, fileName: orderedPages.map(page => page.fileName).join(', ').slice(0, 120), pages: String(readable.length), correctedCount: corrected, confidence: clear ? 0.9 : 0, scannedAt: new Date().toISOString() }
        })
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) { setSaveError(body.error || `The server did not accept these answers (HTTP ${response.status}).`); return; }
      addToast({ type: 'success', title: 'Questionnaire saved', description: `${ratingsRead} rating(s) from ${readable.length} page(s) were saved as one respondent.` });
      void refreshAllData(true);
      reset();
    } catch { setSaveError('No connection. Nothing was saved; try again when you are online.'); }
    finally { setSaving(false); }
  };

  const labelOf = (row: QfRow) => {
    const link = linkByCode.get(row.code);
    return language === 'bisaya' && link?.questionLabel ? link.questionLabel : row.label;
  };

  const pageIssues = sheet.issues;
  const choose = (row: QfRow, value: string) => setEdits(current => ({ ...current, [row.code]: value === '' ? null : Number(value) }));

  return (
    <section className="rounded-xl border border-slate-300 bg-white p-4" aria-labelledby="qf-scanner-title">
      <button type="button" onClick={() => setOpen(value => !value)} className="flex w-full min-w-0 items-center gap-2 text-left" aria-expanded={open}>
        <ScanLine className="h-5 w-5 shrink-0 text-teal-700" aria-hidden="true" />
        <span className="min-w-0">
          <span id="qf-scanner-title" className="block font-semibold text-slate-900">SLSU QF-EX13 Paper Scanner</span>
          <span className="block text-xs text-slate-600">For the original Extension Activity Evaluation Form: no black corner squares needed, no reprinting.</span>
        </span>
        <span className="ml-auto shrink-0 text-xs font-medium text-teal-800">{open ? 'Hide' : 'Open'}</span>
      </button>

      {open && (
        <div className="mt-4 min-w-0 space-y-4 text-sm">
          <p className="text-xs text-slate-600">Upload both pages of one questionnaire (photos or scans, JPG, PNG or PDF). The reader finds the paper and its rating table, reads the ticks in columns 1 to 5, and shows you every answer. Nothing is saved until you confirm. Photos taken at an angle or in poor light are harder to read: anything doubtful is sent to you for review, never guessed.</p>

          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <label className="block min-w-0 text-xs font-semibold text-slate-700">Questionnaire language
              <select value={language} onChange={event => setLanguage(event.target.value as Language)} className="mt-1 block w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1.5 text-sm">
                <option value="english">English</option>
                <option value="bisaya">Bisaya</option>
              </select>
            </label>
            <label className="block min-w-0 text-xs font-semibold text-slate-700">Evaluation form in the system
              <select value={formId} onChange={event => { setFormId(event.target.value); setProcessed(false); }} className="mt-1 block w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1.5 text-sm">
                <option value="">Choose the form…</option>
                {usableForms.map(entry => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
              </select>
            </label>
          </div>
          {form && ratingQuestions(form).length !== 22 && (
            <p role="alert" className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">This form has {ratingQuestions(form).length} rating questions, but the paper has 22. Choose the form that was imported from the QF-EX13 Word file, or check the "Saved as" lines below.</p>
          )}
          {form && language === 'english' && ratingQuestions(form).length === 22 && !linkIsConvincing(links) && (
            <p role="alert" className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">The wording of this form's questions differs from the printed criteria. Ratings are matched in order; check the "Saved as" lines in the table.</p>
          )}
          {language === 'bisaya' && <p className="text-xs text-slate-600">Bisaya paper: the table has the same rows as the English one. The rows are matched to the system form's questions in order, and the form's own wording is shown. This has been tried on a rendered copy of the Bisaya form, not on real photographed papers.</p>}

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg bg-teal-700 px-3 text-sm font-medium text-white">
              <FileUp className="h-4 w-4" aria-hidden="true" />Upload pages
              <input type="file" multiple accept={ACCEPTED} className="sr-only" onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void addFiles(files); }} />
            </label>
            <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-teal-700 px-3 text-sm font-medium text-teal-800">
              Take a photo
              <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void addFiles(files); }} />
            </label>
            {pages.length > 0 && <button type="button" onClick={reset} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm text-slate-700">Start over</button>}
            {busy && <Loader2 className="h-4 w-4 animate-spin text-slate-500" aria-label="Working" />}
          </div>
          {message && <p role="alert" className="text-xs font-semibold text-red-700">{message}</p>}

          {pages.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700">Pages of this one respondent ({pages.length})</p>
              <ul className="grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {pages.map((page, index) => (
                  <li key={page.id} className="min-w-0 rounded-lg border border-slate-200 p-2">
                    <img src={page.url} alt={`Preview of ${page.fileName}`} className="mx-auto max-h-48 w-auto max-w-full rounded border border-slate-200" />
                    <p className="mt-1 truncate text-xs text-slate-700" title={page.fileName}>{index + 1}. {page.fileName}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <button type="button" aria-label="Move page earlier" disabled={index === 0 || busy} onClick={() => move(index, -1)} className="rounded border p-1 disabled:opacity-40"><ArrowUp className="h-3.5 w-3.5" /></button>
                      <button type="button" aria-label="Move page later" disabled={index === pages.length - 1 || busy} onClick={() => move(index, 1)} className="rounded border p-1 disabled:opacity-40"><ArrowDown className="h-3.5 w-3.5" /></button>
                      <button type="button" aria-label="Remove page" disabled={busy} onClick={() => remove(page.id)} className="rounded border border-red-300 p-1 text-red-700 disabled:opacity-40"><Trash2 className="h-3.5 w-3.5" /></button>
                      {page.state === 'reading' && <span className="text-xs text-slate-500">Reading…</span>}
                      {page.state === 'done' && page.reading?.ok && <span className="text-xs text-emerald-700">{page.reading.rows.length} rows found</span>}
                      {page.state === 'done' && page.reading && !page.reading.ok && <span className="text-xs text-amber-800">Table not found</span>}
                      {page.state === 'error' && <span className="text-xs text-red-700">{page.error}</span>}
                    </div>
                  </li>
                ))}
              </ul>
              <button type="button" disabled={busy || !formId} onClick={() => void process()} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white disabled:opacity-50">
                <ScanLine className="h-4 w-4" aria-hidden="true" />{processed ? 'Read the pages again' : 'Process the pages'}
              </button>
              {!formId && <p className="text-xs text-amber-900">Choose the evaluation form first.</p>}
            </div>
          )}

          {processed && (
            <div className="min-w-0 space-y-4">
              {duplicate && duplicate !== 'failed' && duplicate.saved && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">{duplicate.message} It cannot be saved again.</p>}
              {duplicate === 'failed' && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">The system could not check whether these files were saved before. The server will refuse the very same files if they were.</p>}
              <p className="text-xs text-slate-500">The original form has no printed sheet number, so only these exact files are recognised as saved before. A second photograph of the same paper cannot be recognised: check by hand that this paper was not entered already.</p>

              {pageIssues.map((issue, index) => (
                <p key={index} role="alert" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span className="min-w-0">{issue.pageId && pageById(issue.pageId) ? `${pageById(issue.pageId)!.fileName}: ` : ''}{issue.message}</span></p>
              ))}
              {pages.filter(page => page.reading && !page.reading.ok).map(page => (
                <p key={page.id} className="text-xs text-amber-900">{page.fileName}: {REASON_TEXT[page.reading!.reason || 'no_table']}</p>
              ))}
              {sheet.order.length > 0 && <p className="text-xs text-slate-600">{sheet.order.length} page(s) joined as one respondent. {sheet.rowsFound} of {QF_ROW_COUNT} table rows found.</p>}

              {viewPage && viewPage.reading?.ok && (
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {orderedPages.map((page, index) => (
                      <button key={page.id} type="button" onClick={() => setView({ pageId: page.id, mode: view.mode })} className={`rounded border px-2.5 py-1 ${page.id === viewPage.id ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white'}`}>Page {index + 1}</button>
                    ))}
                    <span className="mx-1 text-slate-400">|</span>
                    {(['corrected', 'original'] as const).map(mode => (
                      <button key={mode} type="button" onClick={() => setView({ pageId: viewPage.id, mode })} className={`rounded border px-2.5 py-1 ${view.mode === mode ? 'border-teal-700 bg-teal-700 text-white' : 'border-slate-300 bg-white'}`}>{mode === 'corrected' ? 'Straightened' : 'Original'}</button>
                    ))}
                  </div>
                  <div className="max-h-[70vh] overflow-auto rounded border border-slate-200 p-1">
                    {view.mode === 'original'
                      ? <img src={viewPage.url} alt="Original upload" className="block h-auto max-w-full" />
                      : <CorrectedView reading={viewPage.reading} chosen={Object.fromEntries(viewPage.reading.rows.map(row => {
                        const entry = sheet.rows.find(item => item.pageId === viewPage.id && item.reading.band === row.band);
                        return [row.band, entry && entry.row.kind === 'criterion' ? verdicts.get(entry.row.code)?.value ?? null : null];
                      }))} focusBand={focus && focus.pageId === viewPage.id ? focus.band : null} />}
                  </div>
                  <p className="text-xs text-slate-500">Green ring: the rating you will save. Amber ring: a mark the reader was not sure about. The blue outline follows the row you click in the table.</p>
                </div>
              )}

              <div className="min-w-0 overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[34rem] text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600"><tr><th className="p-2 font-semibold">Criteria</th><th className="p-2 font-semibold">On the paper</th><th className="p-2 font-semibold">Detected rating</th><th className="p-2 font-semibold">Confidence</th><th className="p-2 font-semibold">Status</th></tr></thead>
                  <tbody>
                    {QF_ROWS.map(row => {
                      const entry = entryByIndex.get(row.index);
                      if (row.kind === 'heading') {
                        const inked = entry && entry.reading.status !== 'blank';
                        return <tr key={row.index} className="bg-slate-100"><td colSpan={5} className="p-2 font-semibold text-slate-800">{row.code}. {row.label}{inked && <span className="ml-2 font-normal text-amber-800">(ink found in this heading row: check the rows around it)</span>}</td></tr>;
                      }
                      const verdict = verdicts.get(row.code)!;
                      const link = linkByCode.get(row.code);
                      const page = entry ? pageById(entry.pageId) : null;
                      const focused = !!entry && focus?.pageId === entry.pageId && focus.band === entry.reading.band;
                      return (
                        <tr key={row.index} className={`border-t border-slate-100 ${verdict.verdict === 'review' ? 'bg-amber-50' : ''} ${focused ? 'outline outline-2 outline-blue-500' : ''}`} onClick={() => entry && setFocus({ pageId: entry.pageId, band: entry.reading.band })}>
                          <td className="min-w-[10rem] p-2 align-top text-slate-800">
                            <span className="font-medium">{row.code}</span> {labelOf(row)}
                            {link && !link.questionId && <span className="block text-amber-800">Not linked to a question in the form: this rating will not be saved.</span>}
                            {link?.questionId && link.similarity < 0.5 && language === 'english' && <span className="block text-slate-500">Saved as: {link.questionLabel}</span>}
                          </td>
                          <td className="p-2 align-top">{entry && page?.reading?.ok ? <RowCrop reading={page.reading} band={entry.reading.band} /> : <span className="text-slate-400">not on a scanned page</span>}</td>
                          <td className="p-2 align-top">
                            <select aria-label={`Rating for ${row.code}`} value={verdict.value === null ? '' : String(verdict.value)} onChange={event => choose(row, event.target.value)} className="w-24 rounded border border-slate-300 bg-white px-1 py-1">
                              <option value="">{verdict.verdict === 'review' ? 'Choose…' : '— blank —'}</option>
                              {[1, 2, 3, 4, 5].map(number => <option key={number} value={number}>{number}</option>)}
                            </select>
                            {entry && (entry.reading.status === 'multiple' || entry.reading.status === 'uncertain') && <span className="mt-1 block text-amber-800">{entry.reading.status === 'multiple' ? `Marks in columns ${entry.reading.selected.join(' and ')}` : entry.reading.light ? 'Only a light mark' : `Unclear mark near ${entry.reading.selected[0]}`}</span>}
                          </td>
                          <td className="p-2 align-top">{entry ? (entry.reading.status === 'blank' ? 'High' : CONFIDENCE_LABEL(entry.reading.confidence)) : '—'}</td>
                          <td className="p-2 align-top">
                            <span className={`inline-block rounded-full px-2 py-0.5 ${VERDICT_STYLE[verdict.verdict]}`}>{VERDICT_LABEL[verdict.verdict]}</span>
                            {verdict.verdict === 'review' && entry && entry.reading.status === 'marked' && (
                              <button type="button" onClick={event => { event.stopPropagation(); setConfirmed(current => ({ ...current, [row.code]: true })); }} className="mt-1 block underline">Looks right</button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-slate-600">A blank row stays blank: it is saved as no answer, never as 0. A row with two marks, or a doubtful mark, stays empty until you choose its rating.</p>

              {extraQuestions.length > 0 && (
                <div className="min-w-0 space-y-2 rounded-lg border border-slate-200 p-3">
                  <p className="text-xs font-semibold text-slate-800">Participant information and written feedback</p>
                  <p className="text-xs text-slate-600">Handwriting and printed details are not read automatically. Type what is written on the paper; leave a question empty if it was not answered.</p>
                  {extraQuestions.map(question => (
                    <label key={question.id} className="block min-w-0 text-xs font-medium text-slate-700">{question.label}
                      {question.kind === 'single' && question.options?.length
                        ? <select value={(others[question.id] as string) || ''} onChange={event => setOthers(current => ({ ...current, [question.id]: event.target.value }))} className="mt-1 block w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1 text-sm"><option value="">(not answered)</option>{question.options.map(option => <option key={option} value={option}>{option}</option>)}</select>
                        : <textarea rows={question.kind === 'text' && /comment|suggest|improve|intend|skill|perspective|topic/i.test(question.label) ? 3 : 1} value={(others[question.id] as string) || ''} onChange={event => setOthers(current => ({ ...current, [question.id]: event.target.value }))} className="mt-1 block w-full min-w-0 rounded border border-slate-300 px-2 py-1 text-sm" />}
                    </label>
                  ))}
                </div>
              )}

              {activities.length > 0 && form && (
                <label className="block min-w-0 text-xs font-semibold text-slate-700">Activity (the ratings are recorded under this activity)
                  <select value={activityId} onChange={event => setActivityId(event.target.value)} className="mt-1 block w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1.5 text-sm">
                    <option value="">Choose the activity…</option>
                    {activityChoices(form, activities).map(entry => <option key={entry.id} value={entry.id}>{activityLabel(entry)}</option>)}
                  </select>
                </label>
              )}

              {needsLink && <p className="text-xs text-amber-900">Some printed rows are not linked to a question of the chosen form, so their ratings cannot be saved. Choose the form that was imported from the QF-EX13 Word file.</p>}
              {needsRowCheck && (
                <label className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                  <input type="checkbox" checked={rowsChecked} onChange={event => setRowsChecked(event.target.checked)} className="mt-0.5" />
                  <span>The rows could not be matched to the 30 printed rows with certainty. I have compared every row in the table with the paper and the criteria are correct.</span>
                </label>
              )}
              <div className="min-w-0 space-y-2 rounded-lg border border-slate-300 bg-slate-50 p-3">
                <p className="text-xs font-semibold text-slate-800">Consent verification (administrator)</p>
                <label className="flex items-start gap-2 text-xs text-slate-800">
                  <input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} className="mt-0.5" />
                  <span>The original QF-EX13 form has no consent box. I confirm that this respondent's consent was obtained separately (for example on the activity's attendance or consent sheet).</span>
                </label>
                <p className="text-xs text-slate-500">Recorded separately from the answers, with your name ({currentUser?.name}) and the time you save it.</p>
              </div>
              {reviewLeft > 0 && <p className="text-xs font-semibold text-amber-900">{reviewLeft} item(s) need your attention before this can be confirmed.</p>}
              {saveError && <p role="alert" className="text-xs font-semibold text-red-700">{saveError}</p>}
              <button type="button" disabled={!canSave} onClick={() => void save()} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-emerald-700 px-4 text-sm font-semibold text-white disabled:opacity-40">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}Confirm and send to the system
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
