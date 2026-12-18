/**
 * Puts the pages of ONE respondent together. The table rows of all pages are counted in order and matched to the 30 printed rows
 * of the form, so page 1 and page 2 are one respondent, wherever the printer started the second page.
 */
import { QF_ROWS, QF_ROW_COUNT, type QfRow } from './rows';
import type { PageReading, RowReading } from './read';

export interface PageInput { id: string; reading: PageReading | null }
export interface AlignedRow { row: QfRow; pageId: string; reading: RowReading }
export type IssueCode = 'unreadable_page' | 'missing_first_page' | 'two_first_pages' | 'page_order' | 'duplicate_page' | 'row_count' | 'mark_in_heading' | 'no_pages';
export interface SheetIssue { code: IssueCode; message: string; pageId?: string; rowIndex?: number }
export interface QfSheet {
  /** Page ids in the order they were joined (the page with the CRITERIA heading first). */
  order: string[];
  rows: AlignedRow[];
  issues: SheetIssue[];
  /** True only when the rows found are exactly the 30 printed rows, so each row can be trusted to belong to its criterion. */
  aligned: boolean;
  rowsFound: number;
}

const sameInk = (a: PageReading, b: PageReading) =>
  a.rows.length === b.rows.length && a.rows.length >= 5 && a.rows.every((row, i) => row.ink.every((v, c) => Math.abs(v - b.rows[i].ink[c]) <= 0.002));

export function assembleSheet(pages: PageInput[]): QfSheet {
  const issues: SheetIssue[] = [];
  if (!pages.length) return { order: [], rows: [], issues: [{ code: 'no_pages', message: 'No pages have been added yet.' }], aligned: false, rowsFound: 0 };
  for (const page of pages) {
    if (!page.reading?.ok) issues.push({ code: 'unreadable_page', pageId: page.id, message: 'The rating table could not be found on this page. Retake the photo so the whole table is in view, flat and in even light.' });
  }
  const readable = pages.filter((page): page is PageInput & { reading: PageReading } => !!page.reading?.ok);
  const firsts = readable.filter(page => page.reading.hasHeading);
  let ordered = readable;
  if (firsts.length > 1) issues.push({ code: 'two_first_pages', message: 'Two pages start with the CRITERIA heading, so they are probably two copies of page 1 (or two different papers). Remove the extra page.' });
  else if (firsts.length === 0 && readable.length) issues.push({ code: 'missing_first_page', message: 'None of the pages shows the CRITERIA heading row, so the first page of the form is missing (or its table heading is cut off).' });
  else if (firsts.length === 1) {
    ordered = [firsts[0], ...readable.filter(page => page !== firsts[0])];
    if (readable[0] !== firsts[0]) issues.push({ code: 'page_order', pageId: firsts[0].id, message: 'The page with the CRITERIA heading was not first; the pages were put in the right order.' });
  }
  for (let i = 0; i < ordered.length; i++) for (let j = i + 1; j < ordered.length; j++) {
    if (sameInk(ordered[i].reading, ordered[j].reading)) issues.push({ code: 'duplicate_page', pageId: ordered[j].id, message: 'This page has exactly the same marks as another page: it may have been added twice.' });
  }
  const rows: AlignedRow[] = [];
  for (const page of ordered) {
    const skip = page.reading.hasHeading ? 1 : 0;
    for (const reading of page.reading.rows.slice(skip)) {
      if (rows.length < QF_ROW_COUNT) rows.push({ row: QF_ROWS[rows.length], pageId: page.id, reading });
    }
  }
  const found = ordered.reduce((sum, page) => sum + page.reading.rows.length - (page.reading.hasHeading ? 1 : 0), 0);
  if (readable.length && found !== QF_ROW_COUNT) {
    issues.push({ code: 'row_count', message: `${found} table rows were found but the form has ${QF_ROW_COUNT}. A page may be missing, or part of the table is cut off or unclear, so the rows may not be matched to the right criteria. Check every row against the picture.` });
  }
  for (const entry of rows) {
    if (entry.row.kind === 'heading' && entry.reading.status !== 'blank') {
      issues.push({ code: 'mark_in_heading', pageId: entry.pageId, rowIndex: entry.row.index, message: `Ink was found in the heading row "${entry.row.code}. ${entry.row.label}", which has no rating. The rows may be out of step with the form: check the rows around it.` });
    }
  }
  const aligned = found === QF_ROW_COUNT && firsts.length === 1 && !issues.some(issue => issue.code === 'mark_in_heading' || issue.code === 'unreadable_page');
  return { order: ordered.map(page => page.id), rows, issues, aligned, rowsFound: found };
}

export type RowVerdict = 'clear' | 'review' | 'blank' | 'corrected';

/** What the review table shows for a row, given the reader's result and what the reviewer did. */
export function rowVerdict(entry: AlignedRow, aligned: boolean, edit: number | null | undefined, confirmed: boolean): { value: number | null; verdict: RowVerdict } {
  if (edit !== undefined) return { value: edit, verdict: 'corrected' };
  const { status, selected } = entry.reading;
  if (status === 'blank') return { value: null, verdict: 'blank' };
  if (status === 'marked' && selected.length === 1) {
    const clear = aligned && entry.reading.confidence >= 0.8;
    return { value: selected[0], verdict: clear || confirmed ? 'clear' : 'review' };
  }
  // Doubtful or double marks are never taken: the value stays empty until the reviewer chooses one.
  return { value: null, verdict: 'review' };
}
