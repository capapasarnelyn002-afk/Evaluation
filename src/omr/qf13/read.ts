/**
 * Reads one photographed or scanned page of the original QF-EX13 form: finds the paper, straightens it, finds the rating table
 * and decides, for every table row, which of the columns 1 to 5 holds the respondent's mark.
 *
 * A mark is never guessed: a row with no clear ink is BLANK (not 0, not an error), a row with two inked columns is MULTIPLE, and a
 * faint or doubtful mark is UNCERTAIN. Only a clear single mark is MARKED, and even that needs the reviewer's confirmation.
 * The thresholds below were chosen on rendered copies of the form and simulated photographs. They have NOT been calibrated on a
 * real batch of filled papers; see docs/OCR_OMR.md.
 */
import type { GrayImage } from '../engine';
import { findGrid, inkOf, type Grid, type GridFailure } from './grid';
import { straightenByTable } from './mesh';
import { PAGE_WIDTH, findPaperQuad, resizeToWidth, rotateGray, warpPaper } from './paper';

/** Ink share of a cell at or above which a mark is clear / below which the cell is clean paper. */
export const T_MARK = 0.02;
export const T_BLANK = 0.008;

export type RowStatus = 'marked' | 'blank' | 'multiple' | 'uncertain';
export interface RowReading {
  /** Position of the row in the table on this page (top row = 0). */
  band: number;
  /** Ink share (0..1) of each of the five cells after the page's noise floor is removed. */
  ink: number[];
  status: RowStatus;
  /** 1..5 for a clear mark; for MULTIPLE all inked columns. */
  selected: number[];
  confidence: number;
  /** Only light strokes were found (pencil, a thin pen): shown to the reviewer, never taken as clear. */
  light?: boolean;
  rect: { x0: number; x1: number; y0: number; y1: number };
}
export interface PageReading {
  ok: boolean;
  reason?: GridFailure | 'empty_image';
  /** The straightened page the table was read on (shown to the reviewer). */
  corrected?: GrayImage;
  grid?: Grid;
  /** How the paper was found: by its edges, or the whole picture was taken as the page. */
  paper?: 'edges' | 'whole_picture' | 'table_rules';
  /** The first table row is the "CRITERIA 1 2 3 4 5" heading, i.e. this is the first page of the form. */
  hasHeading: boolean;
  rows: RowReading[];
  noiseFloor: number;
}

/** Share of a cell's inner area covered by firm ink (pen, print) and by light ink (pencil, a thin or light stroke). */
export function cellInk(firm: Uint8Array, faint: Uint8Array, width: number, x0: number, x1: number, y0: number, y1: number): { firm: number; faint: number } {
  const w = x1 - x0, h = y1 - y0;
  const mx = Math.round(w * 0.1) + 2, my = Math.round(h * 0.14) + 2;
  let a = 0, b = 0, area = 0;
  for (let y = Math.ceil(y0 + my); y < Math.floor(y1 - my); y++) {
    for (let x = Math.ceil(x0 + mx); x < Math.floor(x1 - mx); x++) { a += firm[y * width + x]; b += faint[y * width + x]; area++; }
  }
  return area > 0 ? { firm: a / area, faint: b / area } : { firm: 0, faint: 0 };
}

export function decideRow(inks: number[]): { status: RowStatus; selected: number[]; confidence: number } {
  const order = inks.map((value, i) => ({ value, column: i + 1 })).sort((a, b) => b.value - a.value);
  const first = order[0], second = order[1];
  if (first.value < T_BLANK) return { status: 'blank', selected: [], confidence: Math.min(1, 0.7 + 0.3 * (1 - first.value / T_BLANK)) };
  if (first.value < T_MARK) return { status: 'uncertain', selected: [first.column], confidence: 0.3 };
  if (second.value >= T_BLANK && second.value >= first.value * 0.5) return { status: 'multiple', selected: order.filter(entry => entry.value >= Math.max(T_BLANK, first.value * 0.5)).map(entry => entry.column).sort(), confidence: 0.2 };
  // Other ink in the row that is smaller but not negligible makes the choice less certain.
  const rival = second.value / first.value;
  if (second.value >= T_BLANK && rival >= 0.35) return { status: 'uncertain', selected: [first.column], confidence: 0.4 };
  // Confidence grows with how firm the mark is and how empty the rest of the row is; a thin or light mark stays below the 0.8 that the review needs.
  const strength = Math.min(1, Math.max(0, (first.value - T_MARK) / 0.025));
  const emptiness = second.value >= T_BLANK ? 1 - rival / 0.35 : 1;
  return { status: 'marked', selected: [first.column], confidence: Math.round((0.55 + 0.3 * strength + 0.15 * emptiness) * 100) / 100 };
}

/** Reads the table of an upright page picture. */
function readTable(page: GrayImage, known?: Grid): { ok: boolean; reason?: GridFailure; corrected: GrayImage; grid?: Grid; rows: RowReading[]; hasHeading: boolean; noiseFloor: number } {
  const found = known ? { grid: known, page, ...inkOf(page), turned: 0 as const } : findGrid(page);
  if (!found.grid) return { ok: false, reason: found.reason, corrected: found.page, rows: [], hasHeading: false, noiseFloor: 0 };
  const { grid, firm, faint } = found;
  const width = found.page.width;
  const bands = grid.rowY.length - 1;
  const raw: number[][] = [], firmOnly: number[][] = [];
  for (let band = 0; band < bands; band++) {
    const cols = grid.bandCols[band];
    const cells = Array.from({ length: 5 }, (_, c) => cellInk(firm, faint, width, cols[c], cols[c + 1], grid.rowY[band], grid.rowY[band + 1]));
    // Light ink counts half: a pencil tick is seen, but it never looks as firm as a pen mark.
    raw.push(cells.map(cell => cell.firm + 0.5 * cell.faint));
    firmOnly.push(cells.map(cell => cell.firm));
  }
  // Paper that is a little dirty or noisy lifts every cell; the typical cell is blank, so its level is taken away.
  const sorted = raw.flat().sort((a, b) => a - b);
  const noiseFloor = sorted[Math.floor(sorted.length * 0.4)] ?? 0;
  const net = raw.map(cells => cells.map(value => Math.max(0, value - noiseFloor)));
  // "CRITERIA 1 2 3 4 5": all five cells hold a printed digit, about equally inked.
  const top = net[0];
  const hasHeading = top.every(value => value >= T_MARK * 0.6) && Math.max(...top) <= Math.min(...top) * 4;
  const rows: RowReading[] = net.map((inks, band) => {
    const decision = decideRow(inks);
    // A mark made only of light strokes is shown to the reviewer, never taken as a clear answer.
    const light = decision.status === 'marked' && firmOnly[band][decision.selected[0] - 1] < T_MARK * 0.5;
    return { band, ink: inks.map(value => Math.round(value * 10000) / 10000), ...(light ? { status: 'uncertain' as const, selected: decision.selected, confidence: 0.4 } : decision), light, rect: { x0: grid.bandCols[band][0], x1: grid.bandCols[band][5], y0: grid.rowY[band], y1: grid.rowY[band + 1] } };
  });
  return { ok: true, corrected: found.page, grid, rows, hasHeading, noiseFloor: Math.round(noiseFloor * 10000) / 10000 };
}

/** Reads one page picture (photograph, scan or PDF page) of the QF-EX13 form, whatever its orientation. */
export function readQfPage(img: GrayImage): PageReading {
  if (img.width < 200 || img.height < 200) return { ok: false, reason: 'empty_image', hasHeading: false, rows: [], noiseFloor: 0 };
  const attempts: Array<{ page: GrayImage; paper: 'edges' | 'whole_picture' | 'table_rules'; grid?: Grid }> = [];
  const quad = findPaperQuad(img);
  if (quad) {
    const page = warpPaper(img, quad.corners);
    // The corners found may be numbered from another corner of the sheet, which lays the straightened page on its side.
    if (page) for (const turn of [0, 270, 90] as const) attempts.push({ page: turn ? rotateGray(page, turn) : page, paper: 'edges' });
  }
  // Whole picture as the page: a flat scan, or a close-up in which the paper fills the frame. Tried in every quarter turn.
  for (const turn of (img.width > img.height ? [90, 270, 0, 180] : [0, 180, 90, 270]) as Array<0 | 90 | 180 | 270>) {
    attempts.push({ page: resizeToWidth(rotateGray(img, turn), PAGE_WIDTH), paper: 'whole_picture' });
  }
  let failure: GridFailure = 'no_table';
  const tryAll = (list: typeof attempts): PageReading | null => {
    for (const attempt of list) {
      const result = readTable(attempt.page, attempt.grid);
      if (result.ok) return { ...result, paper: attempt.paper };
      failure = result.reason ?? failure;
    }
    return null;
  };
  const first = tryAll(attempts);
  if (first) return first;
  // Last resort, tried only when the ways above found no table: the page redrawn from the printed table's own rules.
  const byRules: typeof attempts = [];
  for (const turn of (img.width > img.height ? [90, 270, 0, 180] : [0, 180, 90, 270]) as Array<0 | 90 | 180 | 270>) {
    const straightened = straightenByTable(turn ? rotateGray(img, turn) : img);
    if (straightened) byRules.push({ page: straightened.page, grid: straightened.grid, paper: 'table_rules' });
  }
  const second = tryAll(byRules);
  if (second) return second;
  return { ok: false, reason: failure, hasHeading: false, rows: [], noiseFloor: 0 };
}
