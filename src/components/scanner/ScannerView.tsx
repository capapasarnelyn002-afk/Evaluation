import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, CheckCircle2, FileUp, Loader2, Printer, ScanLine, Trash2, WifiOff } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { apiFetch } from '../../utils/api';
import { OmrClient, fileToPages, rotateBlob, type WorkerReading } from '../../omr/pipeline';
import { STATUS_LABEL, loadSheets, removeSheet, saveSheet, type ScanSheet, type ScanStatus } from '../../omr/scanStore';
import { answersFromReadings, buildApiAnswers, emptyAnswers } from '../../omr/answers';
import { groupPages } from '../../omr/group';
import { sheetSerial } from '../../omr/sheetInfo';
import { ScanReview, mergedReadings, sheetConfidence, sheetFlags, type ReviewApi } from './ScanReview';
import { PaperSheetSvg } from './PaperSheetSvg';
import { generateSerial } from '../../omr/template';
import { WordFormImport } from './WordFormImport';
import { CameraScanMode } from './CameraScanMode';
import { defaultActivityId } from '../../utils/scanActivity';
import { hasReadableText, readPdfEntries } from '../../utils/pdfText';

const STATUS_STYLE: Record<ScanStatus, string> = {
  UPLOADED: 'bg-slate-100 text-slate-700', PROCESSING: 'bg-blue-100 text-blue-800', REVIEW_REQUIRED: 'bg-amber-100 text-amber-900',
  VERIFIED: 'bg-emerald-100 text-emerald-800', PENDING_SYNC: 'bg-indigo-100 text-indigo-800', SYNCING: 'bg-blue-100 text-blue-800',
  SYNCED: 'bg-emerald-600 text-white', FAILED: 'bg-red-100 text-red-800'
};
const id = () => crypto.randomUUID();
const evaluationLink = (formId: string) => `${window.location.origin}/evaluate/${encodeURIComponent(formId)}`;

export const ScannerView: React.FC = () => {
  const { forms, evaluations, activities } = useApp();
  const client = useRef<OmrClient | null>(null);
  const [sheets, setSheets] = useState<ScanSheet[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState<ScanStatus | 'ALL'>('ALL');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [online, setOnline] = useState(navigator.onLine);
  const [printForm, setPrintForm] = useState('');
  const [copies, setCopies] = useState(1);
  /** One serial per printed copy, made when Print is pressed, so no two papers ever share a serial. */
  const [printSerials, setPrintSerials] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [wordQueue, setWordQueue] = useState<File[]>([]);
  const sheetsRef = useRef<ScanSheet[]>([]);
  sheetsRef.current = sheets;
  const syncing = useRef(false);
  const waiting = sheets.filter(entry => entry.status === 'VERIFIED').length;

  const usableForms = useMemo(() => forms.filter(form => (form.sections || []).length > 0), [forms]);
  const getClient = () => {
    if (!client.current) client.current = new OmrClient();
    client.current.setForms(usableForms);
    return client.current;
  };
  useEffect(() => () => { client.current?.dispose(); client.current = null; }, []);
  useEffect(() => { client.current?.setForms(usableForms); }, [usableForms]);

  const persist = useCallback(async (sheet: ScanSheet) => {
    setSheets(current => current.some(entry => entry.id === sheet.id) ? current.map(entry => entry.id === sheet.id ? sheet : entry) : [...current, sheet]);
    try { await saveSheet(sheet); } catch { setMessage('This browser could not save the scan on the device (storage may be full or blocked). Keep this page open until the answers are sent.'); }
  }, []);

  useEffect(() => { loadSheets().then(stored => setSheets(stored.map(sheet => (sheet.status === 'PROCESSING' || sheet.status === 'UPLOADED') ? { ...sheet, status: 'REVIEW_REQUIRED' } : sheet.status === 'SYNCING' ? { ...sheet, status: 'PENDING_SYNC' } : sheet))).catch(() => setMessage('Saved scans could not be loaded from this device.')); }, []);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  /** The template of a sheet: the layout it was printed with (read from its pages), or the latest for a new print. */
  const layoutOfSheet = (sheet?: ScanSheet | null) => { const read = sheet?.pages.find(page => page.reading?.ok)?.reading; return read ? read.layout ?? 1 : undefined; }; // readings saved before layouts existed are layout 1
  // Duplicate-paper protection: what the server says about each printed sheet number, asked before the admin confirms.
  const [serialChecks, setSerialChecks] = useState<Record<string, { saved: boolean; message?: string } | 'failed'>>({});
  const serialKey = (formId: string | null, serial: string | null) => (formId && serial ? `${formId}:${serial}` : '');
  const templateOf = (formId: string | null, sheet?: ScanSheet | null) => (formId ? getClient().template(formId, layoutOfSheet(sheet)) : null);

  const [scanMode, setScanMode] = useState(false);
  const importFiles = async (files: FileList | File[], autoSave = false) => {
    const all = Array.from(files);
    // Word files go to the Word import, which reads typed answers and ticked boxes directly.
    const words = all.filter(file => /\.docx$/i.test(file.name));
    // A PDF saved from Word has real text and ticked boxes in it: it is read like the Word file. A PDF of a scanned picture has none.
    const digitalPdfs: File[] = [];
    for (const file of all.filter(entry => /\.pdf$/i.test(entry.name) || entry.type === 'application/pdf')) {
      try { if (hasReadableText(await readPdfEntries(await file.arrayBuffer()))) digitalPdfs.push(file); } catch { /* read it as a picture */ }
    }
    const wordFiles = [...words, ...digitalPdfs];
    if (wordFiles.length) setWordQueue(current => [...current, ...wordFiles]);
    const list = all.filter(file => !wordFiles.includes(file));
    if (!list.length) return;
    if (!usableForms.length) { setMessage('Create an evaluation form first: the scanner recognises sheets printed from your forms.'); return; }
    setBusy(true); setMessage('');
    const omr = getClient();
    const created: ScanSheet[] = [];
    try {
      // Scan mode: every photo taken in one run belongs to the same stack, so the pages are grouped across photos
      // (sheet number + page number), not one sheet per photo.
      const units: Array<{ name: string; files: File[] }> = autoSave ? [{ name: 'Scan mode', files: list }] : list.map(file => ({ name: file.name, files: [file] }));
      for (const unit of units) {
        const blobs: Blob[] = [];
        for (const file of unit.files) {
          try { blobs.push(...await fileToPages(file, (done, total) => setProgress(`${file.name}: preparing page ${done} of ${total}`))); }
          catch (error) { setMessage(error instanceof Error ? error.message : `"${file.name}" could not be opened.`); }
        }
        if (!blobs.length) continue;
        const pages: ScanSheet['pages'] = [];
        for (let index = 0; index < blobs.length; index++) {
          setProgress(`${unit.name}: reading page ${index + 1} of ${blobs.length}`);
          let reading: WorkerReading;
          try { reading = await omr.read(blobs[index]); } catch { reading = { ok: false, reason: 'marks_not_found', baseline: 0, items: {} }; }
          pages.push({ id: id(), blob: blobs[index], reading });
        }
        const groups = groupPages(pages.map(page => ({ ok: !!page.reading?.ok, code: page.reading?.code, page: page.reading?.page, total: page.reading?.total, serial: page.reading?.serial })));
        for (const group of groups) {
          const groupPagesList = group.map(index => pages[index]);
          const first = groupPagesList.find(page => page.reading?.ok);
          const sheet: ScanSheet = {
            id: id(), createdAt: new Date().toISOString(), fileName: unit.name, formId: first?.reading?.formId ?? null, status: 'REVIEW_REQUIRED',
            pages: groupPagesList, answers: emptyAnswers(), reviewed: {}, corrected: {}, comments: ''
          };
          sheet.answers = answersFromReadings(mergedReadings(sheet));
          if (autoSave) created.push(sheet); else await persist(sheet);
        }
      }
      if (autoSave) await saveScanned(created);
    } finally { setBusy(false); setProgress(''); }
    const linked = Array.from(new Set(sheetsRef.current.filter(entry => entry.formId).map(entry => entry.formId as string))).slice(-3);
    if (linked.length) setMessage(`Imported. Evaluation link${linked.length > 1 ? 's' : ''}: ${linked.map(formId => `${forms.find(entry => entry.id === formId)?.title || formId} → ${evaluationLink(formId)}`).join('  |  ')}`);
  };

  /**
   * Scan mode (live camera): every paper that was read cleanly is saved straight away under its activity. A paper with anything doubtful
   * (an unclear or double mark, an unreadable page, an unticked consent box, a written answer that is required, a repeated sheet) is NOT
   * saved and NOT guessed: it is listed with the reason, to be scanned again.
   */
  const saveScanned = async (list: ScanSheet[]) => {
    const seen = new Set<string>();
    let savedCount = 0;
    for (const sheet of list) {
      const form = forms.find(entry => entry.id === sheet.formId), template = templateOf(sheet.formId, sheet);
      let problem = '';
      if (!form || !template) problem = 'The form of this paper was not recognised, or a page could not be read.';
      else {
        const flags = sheetFlags(sheet, form, template);
        const info = sheetSerial(sheet.pages);
        const key = info.serial ? `${form.id}:${info.serial}` : '';
        const activityId = defaultActivityId(form, activities);
        if (flags.all.some(flag => flag.reason === 'unreadable_page')) problem = 'A page of this paper could not be read.';
        else if (flags.open.length) problem = `${flags.open.length} answer(s) were unclear (faint, double or missing marks).`;
        else if (flags.missingText.length) problem = `Required written answers cannot be read from the camera: ${flags.missingText.join(', ')}.`;
        else if (!sheet.answers.consent) problem = 'The consent box is not ticked on the paper.';
        else if (info.mixed) problem = 'The pages have different sheet numbers.';
        else if (key && (seen.has(key) || sheetsRef.current.some(other => other.formId === sheet.formId && other.status !== 'FAILED' && sheetSerial(other.pages).serial === info.serial))) problem = 'This sheet was already scanned.';
        else if (activities.length && !activityId) problem = 'No activity is linked to this form.';
        if (!problem) { if (key) seen.add(key); savedCount++; await persist({ ...sheet, activityId, status: 'VERIFIED', verifiedAt: new Date().toISOString(), error: undefined }); continue; }
      }
      await persist({ ...sheet, status: 'FAILED', error: `Not saved. ${problem} Scan the paper again.` });
    }
    setMessage(`Scan mode: ${savedCount} paper(s) sent to be saved automatically${list.length > savedCount ? `, ${list.length - savedCount} not saved (the reason is in the list below)` : ''}.`);
  };

  const mutate = (sheetId: string, change: (sheet: ScanSheet) => ScanSheet) => {
    const current = sheetsRef.current.find(entry => entry.id === sheetId);
    if (current) void persist(change(current));
  };

  const rereadPage = async (sheetId: string, pageId: string, forced?: { formId: string; page: number }, blobOverride?: Blob) => {
    const sheet = sheetsRef.current.find(entry => entry.id === sheetId);
    const page = sheet?.pages.find(entry => entry.id === pageId);
    if (!sheet || !page) return;
    setBusy(true);
    try {
      const blob = blobOverride ?? page.blob;
      const reading = await getClient().read(blob, forced);
      const pages = sheet.pages.map(entry => entry.id === pageId ? { ...entry, blob, reading } : entry);
      const next: ScanSheet = { ...sheet, pages, formId: sheet.formId ?? reading.formId ?? forced?.formId ?? null };
      const incoming = reading.ok ? reading.items : {};
      const answers = { ...next.answers, choices: { ...next.answers.choices }, consent: next.answers.consent };
      for (const [key, value] of Object.entries(incoming)) { if (key === '__consent__') answers.consent = value.selected.length > 0; else answers.choices[key] = [...value.selected]; }
      const corrected = { ...next.corrected }, reviewed = { ...next.reviewed };
      for (const key of Object.keys(incoming)) { delete corrected[key]; delete reviewed[key]; }
      await persist({ ...next, answers, corrected, reviewed });
    } finally { setBusy(false); }
  };

  const syncOne = useCallback(async (sheet: ScanSheet) => {
    const form = forms.find(entry => entry.id === sheet.formId);
    const template = form ? templateOf(form.id, sheet) : null;
    if (!form || !template) { await persist({ ...sheet, status: 'FAILED', error: 'The evaluation form for this sheet no longer exists.' }); return; }
    await persist({ ...sheet, status: 'SYNCING', error: undefined });
    const readings = Object.values(sheet.pages.map(page => page.reading?.ok ? page.reading.items : {}));
    const confidenceValues = readings.flatMap(items => Object.values(items)).filter(reading => reading.status === 'marked').map(reading => reading.confidence);
    const confidence = confidenceValues.length ? confidenceValues.reduce((a, b) => a + b, 0) / confidenceValues.length : 0;
    try {
      const response = await apiFetch('/api/admin/scanned-evaluations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': sheet.id },
        body: JSON.stringify({
          formId: form.id, activityId: sheet.activityId || undefined, answers: buildApiAnswers(form, template, sheet.answers), comments: sheet.answers.texts['__comments__'] || '', consentOnPaper: sheet.answers.consent,
          scan: { serial: sheetSerial(sheet.pages).serial || undefined, fileName: sheet.fileName, pages: sheet.pages.length, scannedAt: sheet.createdAt, confidence, correctedCount: Object.values(sheet.corrected).filter(Boolean).length }
        })
      });
      if (response.ok) { await persist({ ...sheet, status: 'SYNCED', syncedAt: new Date().toISOString(), error: undefined }); return; }
      const body = await response.json().catch(() => ({})) as { error?: string; code?: string };
      if ([400, 404, 409, 413, 422].includes(response.status)) await persist({ ...sheet, status: 'FAILED', error: body.error || 'The server rejected these answers.' });
      else await persist({ ...sheet, status: 'PENDING_SYNC', error: response.status === 401 || response.status === 403 ? 'Sign in again to send this sheet. It is kept on this device.' : 'The server could not be reached. It will be sent again automatically.' });
    } catch {
      await persist({ ...sheet, status: 'PENDING_SYNC', error: 'No connection. It is kept on this device and will be sent automatically.' });
    }
  }, [forms, persist]);

  const syncAll = useCallback(async () => {
    if (syncing.current || !navigator.onLine) return;
    syncing.current = true;
    try {
      for (const sheet of sheetsRef.current.filter(entry => entry.status === 'VERIFIED' || entry.status === 'PENDING_SYNC')) {
        const latest = sheetsRef.current.find(entry => entry.id === sheet.id) || sheet;
        await syncOne(latest);
      }
    } finally { syncing.current = false; }
  }, [syncOne]);
  useEffect(() => {
    void syncAll();
    const timer = window.setInterval(() => void syncAll(), 15000);
    window.addEventListener('online', syncAll);
    return () => { window.clearInterval(timer); window.removeEventListener('online', syncAll); };
  }, [syncAll, waiting]);

  const confirmSheet = (sheetId: string) => mutate(sheetId, sheet => ({ ...sheet, status: 'VERIFIED', verifiedAt: new Date().toISOString(), error: undefined }));
  const confirmClean = () => {
    for (const sheet of sheets.filter(entry => entry.status === 'REVIEW_REQUIRED')) {
      const form = forms.find(entry => entry.id === sheet.formId), template = templateOf(sheet.formId, sheet);
      if (!form || !template) continue;
      const flags = sheetFlags(sheet, form, template);
      const info = serialInfoOf(sheet);
      if (flags.open.length === 0 && flags.missingText.length === 0 && sheet.answers.consent && !info.mixed && !info.saved && !info.sameInList) confirmSheet(sheet.id);
    }
  };
  const deleteSheet = async (sheet: ScanSheet) => {
    if (['PENDING_SYNC', 'SYNCING', 'VERIFIED'].includes(sheet.status)) { setMessage('This sheet has not reached the server yet, so it cannot be removed.'); return; }
    if (!window.confirm('Remove this scan from this device? This cannot be undone.')) return;
    setSheets(current => current.filter(entry => entry.id !== sheet.id)); setSelected(null);
    await removeSheet(sheet.id).catch(() => undefined);
  };

  /** What the review screen must show about the paper's serial. */
  const serialInfoOf = (sheet: ScanSheet) => {
    const { serial, mixed } = sheetSerial(sheet.pages);
    const key = serialKey(sheet.formId, serial);
    const check = key ? serialChecks[key] : undefined;
    const sameInList = !!serial && sheets.some(other => other.id !== sheet.id && other.formId === sheet.formId && other.status !== 'FAILED' && sheetSerial(other.pages).serial === serial);
    return { serial, mixed, saved: check && check !== 'failed' && check.saved ? check.message || 'This sheet was already saved.' : '', notChecked: !!serial && (check === 'failed' || (!check && !online)), sameInList };
  };
  const counts = useMemo(() => {
    const result: Record<string, number> = {};
    for (const sheet of sheets) result[sheet.status] = (result[sheet.status] || 0) + 1;
    return result;
  }, [sheets]);
  const scannedInSystem = useMemo(() => evaluations.filter(entry => entry.verificationMethod === 'scanned_questionnaire').length, [evaluations]);
  const shown = sheets.filter(sheet => filter === 'ALL' || sheet.status === filter);
  const current = sheets.find(sheet => sheet.id === selected) || null;
  const cleanCount = sheets.filter(sheet => {
    if (sheet.status !== 'REVIEW_REQUIRED') return false;
    const form = forms.find(entry => entry.id === sheet.formId), template = templateOf(sheet.formId, sheet);
    if (!form || !template) return false;
    const flags = sheetFlags(sheet, form, template);
    const info = serialInfoOf(sheet);
    return flags.open.length === 0 && flags.missingText.length === 0 && sheet.answers.consent && !info.mixed && !info.saved && !info.sameInList;
  }).length;

  const reviewApi: ReviewApi | null = current ? {
    busy,
    change: sheet => void persist(sheet),
    rotate: async (pageId, degrees) => { const page = current.pages.find(entry => entry.id === pageId); if (page) await rereadPage(current.id, pageId, undefined, await rotateBlob(page.blob, degrees)); },
    removePage: pageId => mutate(current.id, sheet => ({ ...sheet, pages: sheet.pages.filter(entry => entry.id !== pageId) })),
    movePage: (pageId, direction) => mutate(current.id, sheet => {
      const index = sheet.pages.findIndex(entry => entry.id === pageId), target = index + direction;
      if (index < 0 || target < 0 || target >= sheet.pages.length) return sheet;
      const pages = [...sheet.pages]; [pages[index], pages[target]] = [pages[target], pages[index]];
      return { ...sheet, pages };
    }),
    reread: (pageId, forced) => void rereadPage(current.id, pageId, forced),
    confirm: () => confirmSheet(current.id)
  } : null;

  const currentSerial = current ? sheetSerial(current.pages) : null;
  const currentKey = current && currentSerial ? serialKey(current.formId, currentSerial.serial) : '';
  useEffect(() => {
    if (!current || !currentKey || !currentSerial?.serial || serialChecks[currentKey] || !online) return;
    let live = true;
    void apiFetch(`/api/admin/scanned-evaluations/serial?formId=${encodeURIComponent(current.formId!)}&serial=${encodeURIComponent(currentSerial.serial)}`)
      .then(async response => {
        const body = await response.json().catch(() => ({})) as { saved?: boolean; message?: string };
        if (live) setSerialChecks(previous => ({ ...previous, [currentKey]: response.ok ? { saved: !!body.saved, message: body.message } : 'failed' }));
      })
      .catch(() => { if (live) setSerialChecks(previous => ({ ...previous, [currentKey]: 'failed' })); });
    return () => { live = false; };
  }, [current?.id, currentKey, online]);
  const printTemplate = printForm ? templateOf(printForm) : null;
  const startPrint = () => setPrintSerials(Array.from({ length: Math.max(1, Math.min(200, copies)) }, () => generateSerial()));
  useEffect(() => {
    if (!printSerials.length) return;
    const timer = window.setTimeout(() => window.print(), 150);
    const clear = () => setPrintSerials([]);
    window.addEventListener('afterprint', clear);
    return () => { window.clearTimeout(timer); window.removeEventListener('afterprint', clear); };
  }, [printSerials]);

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-slate-200 bg-white p-4 md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2"><ScanLine className="w-5 h-5" />OMR Scanner (Optical Mark Recognition)</h2>
            <p className="text-sm text-slate-600 mt-1 max-w-3xl">Import scans of paper questionnaires printed from this system. Marked circles and boxes are read automatically; you check every sheet before it is saved. Handwritten text is shown as a picture for you to type in.</p>
          </div>
          <span className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full ${online ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>{online ? 'Online: confirmed sheets are sent automatically' : <><WifiOff className="w-3.5 h-3.5" />Offline: scans are kept on this device</>}</span>
        </div>

        <div
          onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
          onDrop={event => { event.preventDefault(); setDragging(false); void importFiles(event.dataTransfer.files); }}
          className={`mt-4 rounded-xl border-2 border-dashed p-6 text-center ${dragging ? 'border-emerald-500 bg-emerald-50' : 'border-slate-300 bg-slate-50'}`}>
          <FileUp className="w-7 h-7 mx-auto text-slate-500" />
          <p className="mt-2 text-sm text-slate-700">Drop PDF or Word (.docx) files here, or choose the kind of file (a PDF saved from Word is read by its text):</p>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
            {([
              { key: 'pdf', label: 'PDF file', accept: 'application/pdf,.pdf', icon: <FileUp className="w-4 h-4" />, tone: 'bg-slate-900' },
              { key: 'word', label: 'Word file (.docx)', accept: '.docx', icon: <FileUp className="w-4 h-4" />, tone: 'bg-blue-900' },
              { key: 'camera', label: 'Camera (take photo)', accept: 'image/*', icon: <Camera className="w-4 h-4" />, tone: 'bg-emerald-700', capture: true },
            ] as const).map(option => (
              <label key={option.key} className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-white text-sm cursor-pointer ${option.tone} ${busy ? 'opacity-60' : ''}`}>
                {option.icon}{option.label}
                <input type="file" multiple={option.key !== 'camera'} accept={option.accept} {...('capture' in option ? { capture: 'environment' as const } : {})} className="sr-only" disabled={busy}
                  onChange={event => { if (event.target.files) void importFiles(event.target.files); event.target.value = ''; }} />
              </label>
            ))}
            <button type="button" disabled={busy} onClick={() => setScanMode(true)} className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-white text-sm cursor-pointer bg-teal-700 ${busy ? 'opacity-60' : ''}`}><ScanLine className="w-4 h-4" />Scan mode (live camera)</button>
          </div>
          {scanMode && <CameraScanMode onClose={() => setScanMode(false)} onDone={files => { setScanMode(false); if (files.length) void importFiles(files, true); }} />}
          <p className="mt-2 text-xs text-slate-500"><strong>Scanner (IRIScan):</strong> scan with the scanner software, save as PDF, then choose "PDF file".</p>
          <p className="mt-2 text-xs text-slate-500">On a phone, "Camera" opens the camera: place the paper flat in good light, keep it upright and take the whole page. Add one photo per page.</p>
          <p className="mt-2 text-xs text-slate-500">Scanner files: 300 dpi, upright, whole page.</p>
          {busy && <p className="mt-2 text-sm text-blue-700 inline-flex items-center gap-1.5"><Loader2 className="w-4 h-4 animate-spin" />{progress || 'Working…'}</p>}
        </div>
        {message && <p role="status" className="mt-3 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{message}</p>}

        <details className="mt-4 text-sm">
          <summary className="cursor-pointer font-medium text-slate-800">Print a blank scannable questionnaire</summary>
          <div className="mt-2 flex flex-wrap gap-2 items-center">
            <select value={printForm} onChange={event => setPrintForm(event.target.value)} className="border rounded px-2 py-1.5 bg-white max-w-sm">
              <option value="">Choose an evaluation form…</option>
              {usableForms.map(form => <option key={form.id} value={form.id}>{form.title}</option>)}
            </select>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">Copies<input type="number" min={1} max={200} value={copies} onChange={event => setCopies(Number(event.target.value) || 1)} className="w-16 border rounded px-2 py-1.5 bg-white" /></label>
            <button disabled={!printTemplate} onClick={startPrint} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-900 text-white disabled:opacity-40"><Printer className="w-4 h-4" />Print</button>
          </div>
          <p className="text-xs text-slate-500 mt-1">Print at 100% (actual size, no “fit to page”) on A4, with a pen or black ink. Only sheets printed here carry the corner squares and form code the reader needs. Every copy gets its own sheet number (printed at the top and bottom), so the same paper cannot be saved twice.</p>
        </details>
      </section>

      <section className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-9 gap-2">
        {([['ALL', 'All scans', sheets.length], ...(Object.keys(STATUS_LABEL) as ScanStatus[]).map(status => [status, STATUS_LABEL[status], counts[status] || 0])] as Array<[string, string, number]>).map(([key, label, count]) => (
          <button key={key} onClick={() => setFilter(key as ScanStatus | 'ALL')} className={`rounded-lg border px-2.5 py-2 text-left ${filter === key ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white'}`}>
            <span className="block text-xl font-bold leading-none">{count}</span><span className="block text-xs mt-1 opacity-80">{label}</span>
          </button>
        ))}
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-2"><span className="block text-xl font-bold leading-none text-emerald-900">{scannedInSystem}</span><span className="block text-xs mt-1 text-emerald-900">Scanned records in the system</span></div>
      </section>

      <WordFormImport queue={wordQueue} onQueueTaken={() => setWordQueue([])} />

      {cleanCount > 0 && <button onClick={confirmClean} className="px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm inline-flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" />Confirm {cleanCount} sheet(s) with no flagged items</button>}

      <section className="rounded-xl border border-slate-200 bg-white divide-y">
        {shown.length === 0 && <p className="p-5 text-sm text-slate-500">No scans here yet.</p>}
        {shown.map(sheet => {
          const form = forms.find(entry => entry.id === sheet.formId);
          return (
            <div key={sheet.id} className={`p-3 flex flex-wrap items-center gap-3 ${selected === sheet.id ? 'bg-slate-50' : ''}`}>
              <button onClick={() => setSelected(selected === sheet.id ? null : sheet.id)} className="text-left flex-1 min-w-[12rem]">
                <span className="block text-sm font-medium text-slate-900">{sheet.fileName} · {sheet.pages.length} page(s)</span>
                <span className="block text-xs text-slate-500">{form ? form.title : 'Form not recognised'} · confidence {Math.round(sheetConfidence(sheet) * 100)}% · {new Date(sheet.createdAt).toLocaleString()}</span>
                {sheet.error && <span className="block text-xs text-red-700 mt-0.5">{sheet.error}</span>}
              </button>
              {sheet.formId && (
                <span className="flex items-center gap-1.5 text-xs">
                  <a href={evaluationLink(sheet.formId)} target="_blank" rel="noreferrer" className="text-blue-700 underline">Evaluation link</a>
                  <button onClick={() => { void navigator.clipboard?.writeText(evaluationLink(sheet.formId!)).then(() => setMessage('Evaluation link copied.')).catch(() => setMessage(evaluationLink(sheet.formId!))); }} className="px-2 py-0.5 border rounded bg-white">Copy</button>
                </span>
              )}
              <span className={`text-xs px-2 py-1 rounded-full ${STATUS_STYLE[sheet.status]}`}>{STATUS_LABEL[sheet.status]}</span>
              <button onClick={() => void deleteSheet(sheet)} className="p-1.5 text-slate-500 hover:text-red-700" aria-label="Remove scan"><Trash2 className="w-4 h-4" /></button>
            </div>
          );
        })}
      </section>

      {current && reviewApi && (
        <section className="rounded-xl border border-slate-300 bg-slate-50 p-4">
          <h3 className="font-semibold text-slate-900 mb-3">Review: {current.fileName}</h3>
          <ScanReview sheet={current} forms={usableForms} activities={activities} template={templateOf(current.formId, current)} serial={serialInfoOf(current)} api={reviewApi} />
        </section>
      )}

      {printTemplate && printSerials.length > 0 && createPortal(
        <div id="omr-print-root">
          <style>{`#omr-print-root{display:none}@media print{@page{size:A4;margin:0}body>*:not(#omr-print-root){display:none!important}#omr-print-root{display:block}#omr-print-root svg{page-break-after:always}}`}</style>
          {printSerials.flatMap(serial => { const sheet = { ...printTemplate, serial }; return Array.from({ length: sheet.pages }, (_, index) => <PaperSheetSvg key={`${serial}-${index}`} template={sheet} page={index + 1} />); })}
        </div>, document.body)}
    </div>
  );
};
