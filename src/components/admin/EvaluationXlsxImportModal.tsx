import React, { useRef, useState } from 'react';
import type * as ExcelJSTypes from 'exceljs';
import { AlertCircle, ArrowDown, ArrowLeft, ArrowUp, Check, Eye, FileSpreadsheet, LoaderCircle, Plus, Trash2, Upload, X } from 'lucide-react';
import { ActivityType, EvaluationForm, FormQuestion, FormSection, QuestionType } from '../../types';
import { buildEvaluationDraft, buildWorkbookEvaluationDraft, detectHeaderRow, ImportColumnRole, importColumnRoles, inferColumnRole } from '../../utils/evaluationXlsx';
import { useApp } from '../../context/AppContext';

interface EvaluationXlsxImportModalProps {
  onClose: () => void;
  saveMode?: 'activity' | 'form';
  onFormSaved?: (form: EvaluationForm) => void;
  /** The form open in the builder: the imported questions can go straight into it instead of a new draft. */
  targetForm?: EvaluationForm;
  /** How many responses the target form already has, to warn before its questions are replaced. */
  targetResponses?: number;
}

const roleLabels: Record<ImportColumnRole, string> = {
  question: 'Question text',
  section: 'Section heading',
  description: 'Question help text',
  type: 'Response type',
  options: 'Answer options',
  required: 'Required setting',
  title: 'Activity / form title',
  instructions: 'Form instructions',
  skip: 'Skip this column',
};

const typeOptions: QuestionType[] = ['rating_scale', 'star_rating', 'single_choice', 'multiple_choice', 'dropdown', 'short_text', 'long_text', 'number', 'date', 'email', 'yes_no', 'likert_scale', 'rubric_table', 'instructions'];
const ALL_WORKSHEETS = '__all_worksheets__';

export const EvaluationXlsxImportModal: React.FC<EvaluationXlsxImportModalProps> = ({ onClose, saveMode = 'activity', onFormSaved, targetForm, targetResponses = 0 }) => {
  const { role, importEvaluation, importForm, updateForm, theme } = useApp();
  // With a form open in the builder, the questions go into that form by default, so it can be answered right away.
  const [intoTarget, setIntoTarget] = useState(saveMode === 'form' && !!targetForm);
  const replacing = saveMode === 'form' && !!targetForm && intoTarget;
  const [rowsBySheet, setRowsBySheet] = useState<Record<string, unknown[][]>>({});
  const [formulaCount, setFormulaCount] = useState(0);
  const [fileName, setFileName] = useState('');
  const [originalFileName, setOriginalFileName] = useState('');
  const [sheetName, setSheetName] = useState('');
  const [headerRow, setHeaderRow] = useState(0);
  const [mapping, setMapping] = useState<ImportColumnRole[]>([]);
  const [skipConfirmed, setSkipConfirmed] = useState(false);
  const [draft, setDraft] = useState<ReturnType<typeof buildEvaluationDraft> | null>(null);
  const [sections, setSections] = useState<FormSection[]>([]);
  const [title, setTitle] = useState('');
  const [formTitle, setFormTitle] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [newSectionTitle, setNewSectionTitle] = useState('');
  const [showRespondentPreview, setShowRespondentPreview] = useState(false);
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const requestIdRef = useRef(crypto.randomUUID());
  const [activityType, setActivityType] = useState<ActivityType>('training');

  const rows = rowsBySheet[sheetName] || [];
  const headers = (rows[headerRow] || []).map((value, index) => String(value || `Column ${index + 1}`).trim());
  const questions = sections.reduce((total, section) => total + section.questions.length, 0);
  const hasUnmappedSheets = !!draft?.warnings.some(warning => warning.includes('could not be mapped automatically'));
  const hasExcludedWorksheets = !!draft?.warnings.some(warning => warning.includes('not included from this import'));
  const fieldTypeSummary = Object.entries(sections.flatMap(section => section.questions).reduce<Record<string, number>>((counts, question) => {
    counts[question.type] = (counts[question.type] || 0) + 1;
    return counts;
  }, {})).map(([type, count]) => `${type.replace('_', ' ')}: ${count}`).join(' · ');
  const reviewErrors = sections.flatMap(section => [
    ...(!section.title.trim() ? ['Every section needs a heading.'] : []),
    ...section.questions.flatMap(question => [
      ...(!question.label.trim() ? ['Every question needs a label.'] : []),
      ...(['single_choice', 'multiple_choice', 'dropdown', 'rubric_table'].includes(question.type) && (question.options || []).length < 2 ? [`"${question.label || 'Untitled question'}" needs at least two options.`] : []),
      ...(question.type === 'rubric_table' && !(question.criteria || []).length ? [`"${question.label}" needs at least one rubric criterion.`] : []),
      ...(['rating_scale', 'star_rating', 'likert_scale', 'rubric_table'].includes(question.type) && ((question.scaleMax || 5) <= (question.scaleMin || 1) || (question.scaleMax || 5) - (question.scaleMin || 1) > 9) ? [`"${question.label}" needs a valid rating range with 2 to 10 values.`] : []),
      ...(question.type === 'likert_scale' && (question.scaleLabels || []).length !== (question.scaleMax || 5) - (question.scaleMin || 1) + 1 ? [`"${question.label}" needs one label for every Likert score.`] : []),
    ]),
  ]);
  if (saveMode === 'activity' && !title.trim()) reviewErrors.push('Enter an activity title before saving.');
  if (!replacing && !formTitle.trim()) reviewErrors.push('Enter a form title before saving.');

  const handleUpload = async (file?: File) => {
    setError('');
    setDraft(null);
    if (!file) return;
    setRowsBySheet({});
    setFormulaCount(0);
    setFileName('');
    setOriginalFileName('');
    setSheetName('');
    setMapping([]);
    setSections([]);
    setSkipConfirmed(false);
    setShowRespondentPreview(false);
    const isDocx = file.name.toLowerCase().endsWith('.docx');
    if (!isDocx && !file.name.toLowerCase().endsWith('.xlsx')) {
      setError('Choose an Excel (.xlsx) workbook or a Word (.docx) form. Older .xls and .doc files are not supported; save them as .xlsx or .docx first.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('The workbook exceeds the 5 MB import limit.');
      return;
    }
    if (isDocx) {
      try {
        const { parseDocxBlocks, buildDocxEvaluationDraft } = await import('../../utils/evaluationDocx');
        const blocks = await parseDocxBlocks(await file.arrayBuffer());
        if (!blocks.length) throw new Error('The document is empty.');
        const detectedTitle = file.name.replace(/\.docx$/i, '').replace(/^[0-9a-f]{8}-/i, '').replace(/[_-]+/g, ' ').trim();
        const generated = buildDocxEvaluationDraft(blocks, detectedTitle);
        setFileName(detectedTitle);
        setOriginalFileName(file.name);
        setSheetName(ALL_WORKSHEETS);
        setDraft(generated);
        setTitle(generated.title);
        setFormTitle(generated.title);
        setDescription(generated.description);
        setInstructions(generated.instructions);
        setSections(JSON.parse(JSON.stringify(generated.sections)) as FormSection[]);
        setShowRespondentPreview(true);
      } catch (cause) {
        setError(cause instanceof Error ? `Could not read the Word document: ${cause.message}` : 'Could not read this Word document.');
      }
      return;
    }
    try {
      const ExcelJS = (await import('exceljs')).default;
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(await file.arrayBuffer());
      if (!workbook.worksheets.length) throw new Error('This workbook has no worksheets.');
      const allRows: Record<string, unknown[][]> = {};
      let formulas = 0;
      workbook.worksheets.forEach(worksheet => {
        const parsedRows: unknown[][] = [];
        worksheet.eachRow({ includeEmpty: true }, row => {
          const values = row.values as ExcelJSTypes.CellValue[];
          parsedRows[row.number - 1] = values.slice(1).map(value => {
            if (value && typeof value === 'object' && 'formula' in value) {
              formulas += 1;
              return '';
            }
            if (value && typeof value === 'object' && 'richText' in value) return value.richText.map(part => part.text).join('');
            if (value && typeof value === 'object' && 'text' in value) return value.text;
            if (value instanceof Date) return value.toISOString().slice(0, 10);
            return value == null ? '' : String(value);
          });
        });
        allRows[worksheet.name] = parsedRows;
      });
      const firstSheet = workbook.worksheets[0].name;
      const parsedRows = allRows[firstSheet];
      const detectedHeader = detectHeaderRow(parsedRows);
      const detectedTitle = String(workbook.title || file.name.replace(/\.xlsx$/i, '').replace(/[_-]+/g, ' ').trim());
      setRowsBySheet(allRows);
      setFormulaCount(formulas);
      setFileName(detectedTitle);
      setOriginalFileName(file.name);
      setSheetName(ALL_WORKSHEETS);
      setHeaderRow(detectedHeader);
      setMapping([]);
      setSkipConfirmed(false);
      const generated = buildWorkbookEvaluationDraft(allRows, detectedTitle);
      if (formulas) generated.warnings.unshift(`${formulas} formula cell(s) were found. Formula results are not evaluated or imported.`);
      setDraft(generated);
      setTitle(generated.title);
      setFormTitle(generated.title);
      setDescription(generated.description);
      setInstructions(generated.instructions);
      setSections(JSON.parse(JSON.stringify(generated.sections)) as FormSection[]);
      setShowRespondentPreview(true);
      if (!Object.values(allRows).some(sheetRows => sheetRows.some(row => row.some(value => String(value ?? '').trim())))) setError('The workbook contains no non-empty worksheets.');
    } catch (cause) {
      setError(cause instanceof Error ? `Could not read workbook: ${cause.message}` : 'Could not read this workbook.');
    }
  };

  const changeSheet = (name: string) => {
    if (name === ALL_WORKSHEETS) {
      const generated = buildWorkbookEvaluationDraft(rowsBySheet, fileName);
      if (formulaCount) generated.warnings.unshift(`${formulaCount} formula cell(s) were found. Formula results are not evaluated or imported.`);
      setSheetName(name);
      setMapping([]);
      setSkipConfirmed(false);
      setDraft(generated);
      setTitle(generated.title);
      setFormTitle(generated.title);
      setDescription(generated.description);
      setInstructions(generated.instructions);
      setSections(JSON.parse(JSON.stringify(generated.sections)) as FormSection[]);
      setShowRespondentPreview(true);
      setError('');
      return;
    }
    const nextRows = rowsBySheet[name] || [];
    const nextHeader = detectHeaderRow(nextRows);
    setSheetName(name);
    setHeaderRow(nextHeader);
    setMapping((nextRows[nextHeader] || []).map(value => inferColumnRole(String(value ?? ''))));
    setSkipConfirmed(false);
    setDraft(null);
    setError(nextRows.some(row => row.some(value => String(value ?? '').trim())) ? '' : 'This worksheet is empty. Select a worksheet that contains evaluation questions.');
  };

  const changeHeader = (index: number) => {
    setHeaderRow(index);
    setMapping((rows[index] || []).map(value => inferColumnRole(String(value ?? ''))));
    setSkipConfirmed(false);
    setDraft(null);
  };

  const handleGenerate = () => {
    if (sheetName === ALL_WORKSHEETS) {
      const generated = buildWorkbookEvaluationDraft(rowsBySheet, fileName);
      if (formulaCount) generated.warnings.unshift(`${formulaCount} formula cell(s) were found. Formula results are not evaluated or imported.`);
      setDraft(generated);
      setTitle(generated.title);
      setFormTitle(generated.title);
      setDescription(generated.description);
      setInstructions(generated.instructions);
      setSections(JSON.parse(JSON.stringify(generated.sections)) as FormSection[]);
      setShowRespondentPreview(true);
      setError('');
      return;
    }
    const generated = buildEvaluationDraft(rows, headerRow, mapping, fileName, sheetName);
    const excludedSheets = Object.entries(rowsBySheet).filter(([name, sheetRows]) => name !== sheetName && sheetRows.some(row => row.some(value => String(value ?? '').trim()))).map(([name]) => name);
    if (excludedSheets.length) generated.warnings.unshift(`Non-empty worksheets not included from this import: ${excludedSheets.join(', ')}.`);
    if (formulaCount) generated.warnings.unshift(`${formulaCount} formula cell(s) were found. Formula values are not evaluated or imported.`);
    setDraft(generated);
    setTitle(generated.title);
    setFormTitle(generated.title);
    setDescription(generated.description);
    setInstructions(generated.instructions);
    setSections(JSON.parse(JSON.stringify(generated.sections)) as FormSection[]);
    setError('');
  };

  const updateQuestion = (sectionId: string, questionId: string, update: Partial<FormQuestion>) => {
    setSections(current => current.map(section => section.id !== sectionId ? section : {
      ...section,
      questions: section.questions.map(question => question.id === questionId ? { ...question, ...update } : question),
    }));
  };

  const moveQuestion = (sectionId: string, questionIndex: number, direction: -1 | 1) => {
    setSections(current => current.map(section => {
      if (section.id !== sectionId) return section;
      const target = questionIndex + direction;
      if (target < 0 || target >= section.questions.length) return section;
      const nextQuestions = [...section.questions];
      [nextQuestions[questionIndex], nextQuestions[target]] = [nextQuestions[target], nextQuestions[questionIndex]];
      return { ...section, questions: nextQuestions };
    }));
  };

  const duplicateQuestion = (sectionId: string, question: FormQuestion) => {
    setSections(current => current.map(section => section.id !== sectionId ? section : {
      ...section,
      questions: [...section.questions, { ...question, id: `import-q-${crypto.randomUUID()}`, label: `${question.label} (copy)` }],
    }));
  };

  const addSection = () => {
    const sectionName = newSectionTitle.trim();
    if (!sectionName) return;
    setSections(current => [...current, { id: `import-section-${crypto.randomUUID()}`, title: sectionName, questions: [] }]);
    setNewSectionTitle('');
  };

  const moveSection = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= sections.length) return;
    setSections(current => {
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const handleSave = async () => {
    if (savingRef.current) return;
    if (reviewErrors.length > 0) {
      setError(reviewErrors[0]);
      return;
    }
    if (!questions) {
      setError('Add at least one question before saving.');
      return;
    }
    savingRef.current = true;
    setIsSaving(true);
    setError('');
    try {
      if (replacing && targetForm) {
        if (targetResponses > 0 && !window.confirm(`"${targetForm.title}" already has ${targetResponses} response${targetResponses === 1 ? '' : 's'}. Replace its questions anyway? Old answers may no longer match the new questions.`)) return;
        const updated = await updateForm(targetForm.id, {
          ...targetForm,
          sections,
          instructions: instructions.trim() || targetForm.instructions,
        });
        onFormSaved?.(updated);
      } else if (saveMode === 'form') {
        const created = await importForm({
          requestId: requestIdRef.current,
          title: formTitle.trim(),
          description: description.trim(),
          instructions: instructions.trim(),
          sections,
          originalFileName,
        });
        onFormSaved?.(created);
      } else {
        await importEvaluation({
          requestId: requestIdRef.current,
          title: title.trim(),
          formTitle: formTitle.trim(),
          description: description.trim(),
          instructions: instructions.trim(),
          activityType,
          sections,
        });
      }
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The imported evaluation could not be saved.');
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleTemplateDownload = async () => {
    const ExcelJS = (await import('exceljs')).default;
    const template = new ExcelJS.Workbook();
    template.title = 'Evaluation Import Template';
    const sheet = template.addWorksheet('Evaluation Questions');
    sheet.addRows([
      ['Activity Title', 'Section', 'Question', 'Description', 'Type', 'Options', 'Required', 'Instructions'],
      ['Workshop Feedback', 'Content', 'Rate the usefulness of the workshop (1-5)', 'Consider the full session.', 'rating_scale', '', 'yes', 'Select one response for each question.'],
      ['Workshop Feedback', 'Content', 'Would you recommend this workshop?', '', 'single_choice', 'Yes|No', 'yes', 'Select one response for each question.'],
      ['Workshop Feedback', 'Comments', 'What could be improved?', '', 'long_text', '', 'no', 'Select one response for each question.'],
    ]);
    const workbook = await template.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([workbook], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'evaluation-import-template.xlsx';
    link.click();
    URL.revokeObjectURL(url);
  };

  const closeOnBackdrop = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget && !isSaving) onClose();
  };

  return (
    <div className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-3 sm:p-6" onMouseDown={closeOnBackdrop}>
      <section role="dialog" aria-modal="true" aria-labelledby="xlsx-import-title" className="w-full max-w-5xl max-h-[94vh] overflow-hidden rounded-lg bg-white shadow-2xl flex flex-col">
        <header className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200">
          <div>
            <h2 id="xlsx-import-title" className="text-base font-bold text-slate-900">Import evaluation form (Excel or Word)</h2>
            <p className="mt-1 text-xs text-slate-500">{replacing && targetForm ? <>Review the detected questions. They will become the questions of <span className="font-semibold text-slate-700">“{targetForm.title}”</span>.</> : 'Review the detected questions and save the generated form as a draft.'}</p>
          </div>
          <button type="button" aria-label="Close import" onClick={onClose} disabled={isSaving} className="p-1 text-slate-500 hover:text-slate-900"><X className="w-5 h-5" /></button>
        </header>

        <div className="overflow-y-auto p-5 space-y-5">
          {role !== 'admin' && <p className="rounded border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">Only administrators can import evaluation workbooks.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded bg-blue-900 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800">
              <Upload className="w-4 h-4" />
              <span>{fileName ? 'Choose another file' : 'Choose Excel (.xlsx) or Word (.docx)'}</span>
              <input type="file" accept=".xlsx,.docx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="sr-only" onChange={event => void handleUpload(event.target.files?.[0])} />
            </label>
            <button type="button" onClick={() => void handleTemplateDownload()} className="inline-flex items-center gap-2 rounded border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              <FileSpreadsheet className="w-4 h-4" /> Download template
            </button>
            {fileName && <span className="text-xs text-slate-600">{originalFileName || fileName}</span>}
          </div>

          {Object.keys(rowsBySheet).length > 0 && !draft && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-slate-700">Worksheet
                  <select value={sheetName} onChange={event => changeSheet(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2 font-normal">
                    <option value={ALL_WORKSHEETS}>All worksheets (automatic mapping)</option>
                    {Object.keys(rowsBySheet).map(name => <option key={name} value={name}>{name}</option>)}
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-700">Header row
                  <select value={headerRow} onChange={event => changeHeader(Number(event.target.value))} className="mt-1 block w-full rounded border border-slate-300 p-2 font-normal">
                    {rows.slice(0, 30).map((_, index) => <option key={index} value={index}>Row {index + 1}</option>)}
                  </select>
                </label>
              </div>

              {rows.length > 0 && <div className="overflow-x-auto rounded border border-slate-200">
                <table className="min-w-full text-left text-xs">
                  <thead className="bg-slate-100"><tr>{headers.map((header, index) => (
                    <th key={index} className="min-w-40 p-2 align-top font-semibold text-slate-800">
                      <span className="block truncate" title={header}>{header}</span>
                      <select aria-label={`Map ${header}`} value={mapping[index] || 'skip'} onChange={event => setMapping(current => current.map((role, column) => column === index ? event.target.value as ImportColumnRole : role))} className="mt-2 w-full rounded border border-slate-300 bg-white p-1.5 font-normal">
                        {importColumnRoles.map(roleOption => <option key={roleOption} value={roleOption}>{roleLabels[roleOption]}</option>)}
                      </select>
                    </th>
                  ))}</tr></thead>
                  <tbody>{rows.slice(headerRow + 1, headerRow + 6).map((row, rowIndex) => (
                    <tr key={rowIndex} className="border-t border-slate-100">{headers.map((_, column) => <td key={column} className="max-w-56 truncate p-2 text-slate-600" title={String(row[column] ?? '')}>{String(row[column] ?? '')}</td>)}</tr>
                  ))}</tbody>
                </table>
              </div>}
              {(mapping.includes('skip') || hasUnmappedSheets || hasExcludedWorksheets) && <label className="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <input type="checkbox" checked={skipConfirmed} onChange={event => setSkipConfirmed(event.target.checked)} className="mt-0.5" />
                <span>{hasUnmappedSheets || hasExcludedWorksheets ? 'I reviewed the non-empty worksheets flagged as unrecognized or excluded and confirm they do not contain questions to include.' : 'I reviewed the columns marked “Skip this column” and confirm that their content should not be included in this evaluation.'}</span>
              </label>}
              {formulaCount > 0 && <p className="rounded border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">{formulaCount} formula cell(s) detected. Formula results will not be imported.</p>}
              <button type="button" onClick={handleGenerate} className="rounded px-4 py-2 text-xs font-bold text-white" style={{ backgroundColor: theme.primaryColor }}>Generate review draft</button>
            </div>
          )}

          {draft && (
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-3">
                {Object.keys(rowsBySheet).length > 0 ? <button type="button" onClick={() => setDraft(null)} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700"><ArrowLeft className="w-4 h-4" /> Back to mapping</button> : <span />}
                <div className="flex items-center gap-3">
                  <span className="text-right text-xs text-slate-500">{sections.length} sections · {questions} fields · draft{fieldTypeSummary && <span className="block max-w-xl">{fieldTypeSummary}</span>}</span>
                  <button type="button" onClick={() => setShowRespondentPreview(value => !value)} className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700"><Eye className="h-3.5 w-3.5" />{showRespondentPreview ? 'Hide preview' : 'Preview as respondent'}</button>
                </div>
              </div>
              {draft.errors.length > 0 && <div role="alert" className="rounded border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900"><strong>Fix the spreadsheet before saving</strong><ul className="mt-1 list-disc pl-5">{draft.errors.map((message, index) => <li key={index}>{message}</li>)}</ul></div>}
              {draft.warnings.map((warning, index) => <p key={index} className="rounded border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">{warning}</p>)}
              {error && <p role="alert" className="rounded border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900">{error}</p>}

              {saveMode === 'form' && targetForm && (
                <fieldset className="rounded border border-blue-200 bg-blue-50 p-3 text-xs text-slate-800">
                  <legend className="px-1 font-semibold text-blue-950">Where should the questions go?</legend>
                  <label className="mt-1 flex items-start gap-2"><input type="radio" name="import-target" checked={intoTarget} onChange={() => setIntoTarget(true)} className="mt-0.5" />
                    <span><span className="font-semibold">Into “{targetForm.title}”</span>: replace its questions so participants answer these right away through its link.{targetResponses > 0 && <span className="block text-amber-800">This form already has {targetResponses} response{targetResponses === 1 ? '' : 's'}.</span>}</span></label>
                  <label className="mt-1 flex items-start gap-2"><input type="radio" name="import-target" checked={!intoTarget} onChange={() => setIntoTarget(false)} className="mt-0.5" />
                    <span>As a new draft form (not linked to an activity yet).</span></label>
                </fieldset>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {saveMode === 'activity' && <label className="text-xs font-semibold text-slate-700">Activity title
                  <input value={title} onChange={event => setTitle(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2 font-normal" />
                </label>}
                {!replacing && <label className="text-xs font-semibold text-slate-700">Form title
                  <input value={formTitle} onChange={event => setFormTitle(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2 font-normal" />
                </label>}
                <label className="text-xs font-semibold text-slate-700">{saveMode === 'activity' ? 'Activity description' : 'Form description'}
                  <input value={description} onChange={event => setDescription(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2 font-normal" />
                </label>
                {saveMode === 'activity' && <label className="text-xs font-semibold text-slate-700">Activity type
                  <select value={activityType} onChange={event => setActivityType(event.target.value as ActivityType)} className="mt-1 block w-full rounded border border-slate-300 p-2 font-normal">
                    <option value="training">Training</option><option value="livelihood">Livelihood</option><option value="seminar">Seminar</option><option value="outreach">Outreach</option><option value="community_service">Community service</option>
                  </select>
                </label>}
              </div>
              <label className="block text-xs font-semibold text-slate-700">Form instructions
                <textarea rows={2} value={instructions} onChange={event => setInstructions(event.target.value)} className="mt-1 block w-full rounded border border-slate-300 p-2 font-normal" />
              </label>

              {showRespondentPreview && <section className="mx-auto w-full max-w-3xl border border-slate-300 bg-white p-4 sm:p-8 text-slate-900">
                <header className="border-b-2 border-blue-800 pb-4 text-center">
                  <p className="text-xs font-bold uppercase text-blue-900">Evaluation Form Preview</p>
                  <h3 className="mt-2 text-lg font-bold">{formTitle || 'Untitled evaluation'}</h3>
                  {description && <p className="mt-1 text-xs text-slate-600">{description}</p>}
                  {instructions && <p className="mt-3 text-xs text-slate-700">{instructions}</p>}
                </header>
                {sections.map(section => <section key={section.id} className="mt-6">
                  <h4 className="border-b border-slate-300 pb-2 text-sm font-bold">{section.title}</h4>
                  {section.questions.map((question, index) => <div key={question.id} className="break-inside-avoid border-b border-slate-100 py-4">
                    <p className="text-xs font-semibold">{index + 1}. {question.label}{question.required && <span className="text-rose-700"> *</span>}</p>
                    {question.description && <p className="mt-1 text-xs text-slate-500">{question.description}</p>}
                    {question.type === 'dropdown' && <select aria-label={question.label} disabled className="mt-2 w-full rounded border border-slate-300 p-2 text-xs"><option>Select an answer</option>{question.options?.map(option => <option key={option}>{option}</option>)}</select>}
                    {['single_choice', 'multiple_choice', 'yes_no'].includes(question.type) && <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">{(question.type === 'yes_no' ? ['Yes', 'No'] : question.options || []).map((option, optionIndex) => <label key={optionIndex} className="flex items-center gap-2 text-xs"><input type={question.type === 'multiple_choice' ? 'checkbox' : 'radio'} disabled />{option}</label>)}</div>}
                    {(question.type === 'rating_scale' || question.type === 'star_rating' || question.type === 'likert_scale') && <div className="mt-3 flex items-center justify-between gap-2 text-xs"><span>{question.scaleMinLabel || 'Low'}</span><div className="flex flex-wrap gap-2">{Array.from({ length: Math.min(10, Math.max(2, (question.scaleMax || 5) - (question.scaleMin || 1) + 1)) }, (_, index) => (question.scaleMin || 1) + index).map(value => <label key={value} className="flex items-center gap-1 rounded-full border border-slate-300 px-2.5 py-1"><input type="radio" disabled />{question.type === 'likert_scale' ? question.scaleLabels?.[value - (question.scaleMin || 1)] || value : value}</label>)}</div><span>{question.scaleMaxLabel || 'High'}</span></div>}
                    {question.type === 'rubric_table' && <div className="mt-3 overflow-x-auto"><table className="min-w-full border-collapse text-xs"><thead><tr><th className="border p-2 text-left">Criterion</th>{question.options?.map(option => <th key={option} className="border p-2">{option}</th>)}</tr></thead><tbody>{question.criteria?.map(criterion => <tr key={criterion}><th className="border p-2 text-left">{criterion}</th>{question.options?.map(option => <td key={option} className="border p-2 text-center"><input type="radio" disabled aria-label={`${criterion}: ${option}`} /></td>)}</tr>)}</tbody></table></div>}
                    {question.type === 'instructions' && <p className="mt-2 rounded bg-blue-50 p-3 text-xs text-slate-700">{question.description || question.label}</p>}
                    {question.type === 'long_text' && <div className="mt-2 h-16 rounded border border-slate-300" />}
                    {['short_text', 'number', 'date', 'email'].includes(question.type) && <div className="mt-2 h-9 rounded border border-slate-300" />}
                  </div>)}
                </section>)}
              </section>}

              {sections.map((section, sectionIndex) => (
                <section key={section.id} className="border-t border-slate-200 pt-4">
                  <div className="flex items-center gap-2">
                    <button type="button" aria-label="Move section up" disabled={sectionIndex === 0} onClick={() => moveSection(sectionIndex, -1)} className="rounded p-1.5 text-slate-600 disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
                    <button type="button" aria-label="Move section down" disabled={sectionIndex === sections.length - 1} onClick={() => moveSection(sectionIndex, 1)} className="rounded p-1.5 text-slate-600 disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
                    <input aria-label="Section heading" value={section.title} onChange={event => setSections(current => current.map(item => item.id === section.id ? { ...item, title: event.target.value } : item))} className="min-w-0 flex-1 rounded border border-slate-300 p-2 text-sm font-bold" />
                    <button type="button" title="Remove section" onClick={() => setSections(current => current.filter(item => item.id !== section.id))} className="p-2 text-rose-700 hover:bg-rose-50"><Trash2 className="w-4 h-4" /></button>
                  </div>
                  <div className="mt-3 space-y-3">
                    {section.questions.map((question, questionIndex) => (
                      <article key={question.id} className="rounded border border-slate-200 p-3 space-y-2">
                        <input aria-label="Question label" value={question.label} onChange={event => updateQuestion(section.id, question.id, { label: event.target.value })} className="w-full rounded border border-slate-300 p-2 text-xs font-semibold" />
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <select aria-label="Field type" value={question.type} onChange={event => updateQuestion(section.id, question.id, { type: event.target.value as QuestionType, required: event.target.value === 'instructions' ? false : question.required, ...(event.target.value === 'yes_no' ? { options: ['Yes', 'No'] } : {}) })} className="rounded border border-slate-300 p-2 text-xs">
                            {typeOptions.map(type => <option key={type} value={type}>{type.replace('_', ' ')}</option>)}
                          </select>
                          <input aria-label="Question description" value={question.description || ''} placeholder="Question help text" onChange={event => updateQuestion(section.id, question.id, { description: event.target.value || undefined })} className="rounded border border-slate-300 p-2 text-xs" />
                          <label className="flex items-center gap-2 rounded border border-slate-200 px-2 text-xs"><input type="checkbox" checked={question.required} onChange={event => updateQuestion(section.id, question.id, { required: event.target.checked })} /> Required</label>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input aria-label="Criterion name" value={question.criterionName || ''} placeholder="Criterion name (optional)" onChange={event => updateQuestion(section.id, question.id, { criterionName: event.target.value || undefined })} className="rounded border border-slate-300 p-2 text-xs" />
                          <label className="flex items-center gap-2 text-xs text-slate-600">Weight (%)<input type="number" min="0" max="100" value={question.weight ?? ''} onChange={event => updateQuestion(section.id, question.id, { weight: event.target.value === '' ? undefined : Number(event.target.value) })} className="min-w-0 flex-1 rounded border border-slate-300 p-2" /></label>
                        </div>
                        {['single_choice', 'multiple_choice', 'dropdown', 'rubric_table'].includes(question.type) && <input aria-label="Answer options separated by vertical bars" value={(question.options || []).join(' | ')} onChange={event => updateQuestion(section.id, question.id, { options: event.target.value.split('|').map(option => option.trim()).filter(Boolean) })} className="w-full rounded border border-slate-300 p-2 text-xs" placeholder={question.type === 'rubric_table' ? 'Rating levels separated by |' : 'Options separated by |'} />}
                        {question.type === 'rubric_table' && <textarea aria-label="Rubric criteria, one per line" value={(question.criteria || []).join('\n')} onChange={event => updateQuestion(section.id, question.id, { criteria: event.target.value.split('\n').map(item => item.trim()).filter(Boolean) })} className="w-full rounded border border-slate-300 p-2 text-xs" placeholder="One rubric criterion per line" />}
                        {['rating_scale', 'likert_scale', 'rubric_table'].includes(question.type) && <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <label className="text-xs text-slate-600">Minimum<input type="number" value={question.scaleMin || 1} onChange={event => updateQuestion(section.id, question.id, { scaleMin: Number(event.target.value) })} className="mt-1 w-full rounded border border-slate-300 p-1.5" /></label>
                          <label className="text-xs text-slate-600">Maximum<input type="number" value={question.scaleMax || 5} onChange={event => updateQuestion(section.id, question.id, { scaleMax: Number(event.target.value) })} className="mt-1 w-full rounded border border-slate-300 p-1.5" /></label>
                          {question.type !== 'rubric_table' && <><label className="text-xs text-slate-600">Low label<input value={question.scaleMinLabel || ''} onChange={event => updateQuestion(section.id, question.id, { scaleMinLabel: event.target.value })} className="mt-1 w-full rounded border border-slate-300 p-1.5" /></label>
                          <label className="text-xs text-slate-600">High label<input value={question.scaleMaxLabel || ''} onChange={event => updateQuestion(section.id, question.id, { scaleMaxLabel: event.target.value })} className="mt-1 w-full rounded border border-slate-300 p-1.5" /></label></>}
                        </div>}
                        {question.type === 'likert_scale' && <textarea aria-label="Likert scale labels, one per line" value={(question.scaleLabels || []).join('\n')} onChange={event => updateQuestion(section.id, question.id, { scaleLabels: event.target.value.split('\n').map(label => label.trim()).filter(Boolean) })} className="w-full rounded border border-slate-300 p-2 text-xs" placeholder="One label per scale point" />}
                        <div className="flex items-center justify-end gap-1 text-xs">
                          <button type="button" disabled={questionIndex === 0} onClick={() => moveQuestion(section.id, questionIndex, -1)} className="rounded px-2 py-1 text-slate-700 disabled:opacity-30" aria-label="Move question up">↑</button>
                          <button type="button" disabled={questionIndex === section.questions.length - 1} onClick={() => moveQuestion(section.id, questionIndex, 1)} className="rounded px-2 py-1 text-slate-700 disabled:opacity-30" aria-label="Move question down">↓</button>
                          <button type="button" onClick={() => duplicateQuestion(section.id, question)} className="rounded px-2 py-1 text-slate-700">Duplicate</button>
                          <button type="button" onClick={() => setSections(current => current.map(item => item.id === section.id ? { ...item, questions: item.questions.filter(candidate => candidate.id !== question.id) } : item))} className="rounded px-2 py-1 text-rose-700">Delete</button>
                        </div>
                      </article>
                    ))}
                    <button type="button" onClick={() => setSections(current => current.map(item => item.id === section.id ? { ...item, questions: [...item.questions, { id: `import-q-${crypto.randomUUID()}`, label: 'New question', type: 'short_text', required: false }] } : item))} className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700"><Plus className="w-3.5 h-3.5" /> Add question</button>
                  </div>
                  {sectionIndex < sections.length - 1 && <span className="sr-only">Section separator</span>}
                </section>
              ))}

              <div className="flex gap-2 border-t border-slate-200 pt-4">
                <input value={newSectionTitle} onChange={event => setNewSectionTitle(event.target.value)} placeholder="New section heading" className="min-w-0 flex-1 rounded border border-slate-300 p-2 text-xs" />
                <button type="button" onClick={addSection} className="inline-flex items-center gap-1 rounded border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700"><Plus className="w-3.5 h-3.5" /> Add section</button>
              </div>
            </div>
          )}

          {error && !draft && <p role="alert" className="rounded border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900"><AlertCircle className="mr-1 inline h-4 w-4" />{error}</p>}
          {rows.length > 0 && mapping.length > 0 && !mapping.includes('question') && !draft && <p className="text-xs text-amber-800">Map one column to Question text to continue. Unmapped columns remain visible and must be explicitly mapped or skipped.</p>}
        </div>

        {draft && (
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-4">
            <span className="text-xs text-slate-500">Nothing is saved until you confirm.</span>
            <div className="flex items-center gap-2">
              <button type="button" onClick={onClose} disabled={isSaving} className="rounded border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700">Cancel</button>
              <button type="button" onClick={() => void handleSave()} disabled={isSaving || role !== 'admin' || draft.errors.length > 0 || reviewErrors.length > 0 || !questions || ((mapping.includes('skip') || hasUnmappedSheets || hasExcludedWorksheets) && !skipConfirmed)} className="inline-flex items-center gap-2 rounded px-4 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-50" style={{ backgroundColor: theme.primaryColor }}>
                {isSaving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                {replacing ? 'Put questions into this form' : saveMode === 'form' ? 'Save as draft form' : 'Save as draft activity'}
              </button>
            </div>
          </footer>
        )}
      </section>
    </div>
  );
};