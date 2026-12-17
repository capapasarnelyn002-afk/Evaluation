/**
 * Reads the text of a PDF that was saved from Word (a "digital" PDF, not a picture of paper) into the same entries the
 * Word reader produces: one entry per line, with table rows split into cells where the text is far apart. A PDF that
 * holds only pictures has no text, so it gives no entries and is sent to the picture scanner instead.
 */
import { normalizeMarks, type FilledEntry } from './filledDocx';

interface Piece { x: number; end: number; y: number; text: string }

const LINE_TOLERANCE = 3;
const CELL_GAP = 7;

const MARK = /^(?:☒|☑|✔|✓|✅|√|✗|✘|[xX])$/;
const ITEM_PREFIX = /^(?:[a-z]\.|[A-Z]\.\d+\.?)\s/;
const centre = (piece: Piece) => (piece.x + piece.end) / 2;

/** Column positions of a rating table, remembered from its "1 2 3 4 5" header until the next header. */
export interface RatingColumns { centres: number[]; labels: string[] }

const groupLines = (pieces: Piece[]): Piece[][] => {
  const lines: Piece[][] = [];
  for (const piece of [...pieces].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.find(entry => Math.abs(entry[0].y - piece.y) <= LINE_TOLERANCE);
    if (line) line.push(piece); else lines.push([piece]);
  }
  lines.forEach(line => line.sort((a, b) => a.x - b.x));
  return lines;
};

/** Splits one line of text into cells where the pieces are far apart. */
const lineCells = (line: Piece[]): string[] => {
  const cells: string[] = [];
  let current = '', previousEnd = Number.NEGATIVE_INFINITY;
  for (const piece of line) {
    const text = piece.text.trim();
    if (!text) { previousEnd = Math.max(previousEnd, piece.end); continue; }
    if (current && piece.x - previousEnd > CELL_GAP) { cells.push(normalizeMarks(current).trim()); current = text; }
    else current = current ? `${current} ${text}` : text;
    previousEnd = piece.end;
  }
  if (current) cells.push(normalizeMarks(current).trim());
  return cells.filter(Boolean);
};

const headerOf = (line: Piece[]): RatingColumns | null => {
  const numbers = line.filter(piece => /^[1-9]$/.test(piece.text.trim()));
  if (numbers.length < 3) return null;
  const values = numbers.map(piece => Number(piece.text.trim()));
  if (values.some((value, index) => index > 0 && value !== values[index - 1] + 1)) return null;
  return { centres: numbers.map(centre), labels: numbers.map(piece => piece.text.trim()) };
};

/**
 * One page of text pieces as entries. In a rating table, a tick has no cell of its own in a PDF: it is a piece of text
 * sitting under one of the column numbers, so it is matched to the nearest column and to the row (item) it sits in.
 * Returns the columns still in force at the end of the page, for a table that continues on the next page.
 */
export function entriesFromPage(pieces: Piece[], carried: RatingColumns | null = null): { entries: FilledEntry[]; columns: RatingColumns | null } {
  const lines = groupLines(pieces);
  let columns = carried;
  type Item = { label: string; y: number; marks: Set<number> };
  type Row = { entry?: FilledEntry; item?: Item };
  const rows: Row[] = [];
  const marks: Array<{ y: number; column: number }> = [];
  let last: Item | undefined;

  for (const line of lines) {
    const header = headerOf(line);
    if (header) {
      columns = header; last = undefined;
      const numbers = new Set(line.filter(piece => /^[1-9]$/.test(piece.text.trim())));
      const cells = [lineCells(line.filter(piece => !numbers.has(piece))).join(' '), ...line.filter(piece => numbers.has(piece)).map(piece => piece.text.trim())];
      rows.push({ entry: { text: cells.join(' | '), cells } });
      continue;
    }
    if (!columns) {
      const cells = lineCells(line);
      if (cells.length) rows.push({ entry: cells.length >= 4 ? { text: cells.join(' | '), cells } : { text: cells.join(' ') } });
      continue;
    }
    const spacing = columns.centres.length > 1 ? (columns.centres[columns.centres.length - 1] - columns.centres[0]) / (columns.centres.length - 1) : 20;
    const labelPieces: Piece[] = [];
    for (const piece of line) {
      const text = piece.text.trim();
      const near = columns.centres.map((x, index) => ({ index, distance: Math.abs(centre(piece) - x) })).sort((a, b) => a.distance - b.distance)[0];
      if (text && MARK.test(normalizeMarks(text).trim()) && near.distance <= spacing * 0.6) marks.push({ y: piece.y, column: near.index });
      else labelPieces.push(piece);
    }
    const label = lineCells(labelPieces).join(' ');
    if (!label) continue;
    const continuation = last && /^[a-z]/.test(label) && !ITEM_PREFIX.test(label);
    if (continuation && last) { last.label = `${last.label} ${label}`; continue; }
    if (ITEM_PREFIX.test(label)) { last = { label, y: line[0].y, marks: new Set() }; rows.push({ item: last }); }
    else { last = undefined; rows.push({ entry: { text: label.replace(/^(?:[IVX]+)\.\s+/, '') } }); }
  }

  const items = rows.filter((row): row is { item: Item } => !!row.item).map(row => row.item);
  for (const mark of marks) {
    // the nearest item at or above the tick; a tick centred between two printed lines belongs to the item that starts above it
    const owner = items.filter(item => item.y + 5 >= mark.y).sort((a, b) => a.y - b.y)[0];
    owner?.marks.add(mark.column);
  }
  const count = columns?.centres.length || 0;
  const entries = rows.map((row): FilledEntry => {
    if (row.entry) return row.entry;
    const item = row.item!;
    // Word prints the list number ("a.") outside the cell text, so it is not part of the question.
    const cells = [item.label.replace(/^[a-z]\.\s+/, ''), ...Array.from({ length: count }, (_, index) => (item.marks.has(index) ? '☒' : ''))];
    return { text: [cells[0], ...cells.slice(1).filter(Boolean)].join(' | '), cells };
  });
  return { entries, columns };
}

/** A page header or footer is printed on every page; left in, it would look like the start of another copy of the form. */
export function dropRepeatedHeaders(pages: FilledEntry[][]): FilledEntry[] {
  const repeated = new Set<string>();
  if (pages.length >= 2) {
    const first = new Set(pages[0].map(entry => entry.text));
    first.forEach(text => { if (pages.every(page => page.some(entry => entry.text === text))) repeated.add(text); });
  }
  return pages.flat().filter(entry => !repeated.has(entry.text));
}

export const entriesFromPieces = (pieces: Piece[]): FilledEntry[] => entriesFromPage(pieces).entries;

export async function readPdfEntries(data: ArrayBuffer): Promise<FilledEntry[]> {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const document_ = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
  const pagesRead: FilledEntry[][] = [];
  let columns: RatingColumns | null = null;
  try {
    for (let number = 1; number <= document_.numPages; number++) {
      const page = await document_.getPage(number);
      const content = await page.getTextContent();
      const pieces: Piece[] = [];
      for (const item of content.items as Array<{ str?: string; transform?: number[]; width?: number }>) {
        if (typeof item.str !== 'string' || !item.transform) continue;
        pieces.push({ x: item.transform[4], end: item.transform[4] + (item.width || 0), y: item.transform[5], text: item.str });
      }
      const read = entriesFromPage(pieces, columns);
      columns = read.columns;
      pagesRead.push(read.entries);
      page.cleanup();
    }
  } finally { await document_.destroy(); }
  return dropRepeatedHeaders(pagesRead);
}

/** True when the entries hold real text, as a PDF saved from Word does and a scanned picture does not. */
export const hasReadableText = (entries: FilledEntry[]): boolean => entries.reduce((sum, entry) => sum + entry.text.length, 0) >= 200;
