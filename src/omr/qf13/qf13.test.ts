import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import type { GrayImage } from '../engine';
import { QF_CRITERIA, QF_ROWS, QF_ROW_COUNT } from './rows';
import { decideRow, readQfPage, T_BLANK, T_MARK, type PageReading } from './read';
import { assembleSheet, rowVerdict } from './sheet';
import { photograph, withPenMarks } from './simulate';

const load = (name: string): GrayImage => {
  const png = PNG.sync.read(fs.readFileSync(fileURLToPath(new URL(`./fixtures/${name}.png`, import.meta.url))));
  const data = new Uint8Array(png.width * png.height);
  for (let i = 0; i < data.length; i++) data[i] = png.data[i * 4];
  return { width: png.width, height: png.height, data };
};
const pages = { 'answered-p1': load('answered-p1'), 'answered-p2': load('answered-p2'), 'blank-p1': load('blank-p1'), 'blank-p2': load('blank-p2'), 'bisaya-p1': load('bisaya-p1'), 'bisaya-p2': load('bisaya-p2') };
/** What is ticked on the two answered copies (English and Bisaya) of the real form, read by eye from the rendered pages: the same 22 ratings. */
const TRUTH = [5, 4, 5, 5, 4, 5, 4, 5, 4, 4, 4, 5, 4, 5, 5, 5, 5, 4, 5, 4, 4, 5];
const ratingsOf = (list: PageReading[]) => {
  const sheet = assembleSheet(list.map((reading, i) => ({ id: `p${i + 1}`, reading })));
  return { sheet, ratings: sheet.rows.filter(entry => entry.row.kind === 'criterion').map(entry => (entry.reading.status === 'marked' ? entry.reading.selected[0] : entry.reading.status === 'blank' ? null : entry.reading.status)) };
};

test('the form has 30 printed rows: 22 rated criteria and 8 headings', () => {
  assert.equal(QF_ROW_COUNT, 30);
  assert.equal(QF_CRITERIA.length, 22);
  assert.equal(QF_ROWS.filter(row => row.kind === 'heading').length, 8);
});

test('thresholds: blank is not a mark, a clear mark is, two marks and faint marks go to review', () => {
  assert.equal(decideRow([0, 0.001, 0, 0, 0]).status, 'blank');
  assert.equal(decideRow([0, 0, 0.05, 0, 0]).status, 'marked');
  assert.deepEqual(decideRow([0, 0, 0.05, 0, 0]).selected, [3]);
  assert.equal(decideRow([0.05, 0, 0, 0.045, 0]).status, 'multiple');
  assert.deepEqual(decideRow([0.05, 0, 0, 0.045, 0]).selected, [1, 4]);
  assert.equal(decideRow([0, 0.012, 0, 0, 0]).status, 'uncertain');
  assert.equal(decideRow([0, 0.05, 0.02, 0, 0]).status, 'uncertain');
  assert.ok(T_BLANK < T_MARK);
});

test('the original forms are read with no corner squares: English and Bisaya, two pages each, ratings in the right columns', () => {
  for (const [a, b] of [['answered-p1', 'answered-p2'], ['bisaya-p1', 'bisaya-p2']] as const) {
    const first = readQfPage(pages[a]), second = readQfPage(pages[b]);
    assert.ok(first.ok && second.ok, `${a} readable`);
    assert.ok(first.hasHeading && !second.hasHeading);
    const { sheet, ratings } = ratingsOf([first, second]);
    assert.equal(sheet.rowsFound, 30);
    assert.ok(sheet.aligned, JSON.stringify(sheet.issues));
    assert.deepEqual(sheet.issues, []);
    assert.deepEqual(ratings, TRUTH);
    // heading rows stay blank
    assert.ok(sheet.rows.filter(entry => entry.row.kind === 'heading').every(entry => entry.reading.status === 'blank'));
  }
});

test('blank forms stay blank: no zero, no rating, nothing flagged', () => {
  const { sheet, ratings } = ratingsOf([readQfPage(pages['blank-p1']), readQfPage(pages['blank-p2'])]);
  assert.equal(sheet.rowsFound, 30);
  assert.ok(sheet.aligned);
  assert.ok(ratings.every(value => value === null));
  for (const entry of sheet.rows) assert.deepEqual(rowVerdict(entry, sheet.aligned, undefined, false), { value: null, verdict: 'blank' });
});

test('two pages are one respondent, whichever order they are given in; a missing or repeated page is reported', () => {
  const p1 = readQfPage(pages['answered-p1']), p2 = readQfPage(pages['answered-p2']);
  const swapped = assembleSheet([{ id: 'second', reading: p2 }, { id: 'first', reading: p1 }]);
  assert.deepEqual(swapped.order, ['first', 'second']);
  assert.ok(swapped.issues.some(issue => issue.code === 'page_order'));
  assert.equal(swapped.rows.length, 30);
  const only1 = assembleSheet([{ id: 'a', reading: p1 }]);
  assert.ok(!only1.aligned && only1.issues.some(issue => issue.code === 'row_count'));
  const only2 = assembleSheet([{ id: 'b', reading: p2 }]);
  assert.ok(!only2.aligned && only2.issues.some(issue => issue.code === 'missing_first_page'));
  const twice = assembleSheet([{ id: 'a', reading: p1 }, { id: 'b', reading: p2 }, { id: 'c', reading: p2 }]);
  assert.ok(twice.issues.some(issue => issue.code === 'duplicate_page' && issue.pageId === 'c'));
  assert.ok(!twice.aligned);
  const failed = assembleSheet([{ id: 'a', reading: p1 }, { id: 'x', reading: null }]);
  assert.ok(failed.issues.some(issue => issue.code === 'unreadable_page' && issue.pageId === 'x'));
});

test('a page that is not the form is reported as unreadable, never guessed', () => {
  const blankWhite: GrayImage = { width: 900, height: 1200, data: new Uint8Array(900 * 1200).fill(240) };
  const reading = readQfPage(blankWhite);
  assert.equal(reading.ok, false);
  assert.ok(reading.reason);
});

// Simulated photographs of the real rendered forms. They are NOT real photographs.
/** Wrong = a different rating was taken silently (never acceptable). Flagged = sent to review as uncertain or multiple (safe). */
const tally = (ratings: Array<number | string | null>) => ({
  right: ratings.filter((value, i) => value === TRUTH[i]).length,
  flagged: ratings.filter(value => value === 'uncertain' || value === 'multiple').length,
  wrong: ratings.filter((value, i) => value !== TRUTH[i] && value !== 'uncertain' && value !== 'multiple').length
});
const SCENES: Array<[string, Parameters<typeof photograph>[1], number]> = [
  ['clear photo, slightly crooked', { angle: 1.5, brightness: 0.95, seed: 1 }, 0],
  ['tilted 8 degrees', { angle: 8, seed: 2 }, 0],
  ['tilted -12 degrees with perspective', { angle: -12, keystone: 0.05, seed: 3 }, 0],
  ['strong perspective', { angle: 3, keystone: 0.09, seed: 4 }, 0],
  ['dark photograph', { angle: 2, brightness: 0.4, seed: 5 }, 0],
  ['shadow across the page', { angle: -3, shadow: 0.45, seed: 6 }, 0],
  ['low quality: blur and noise', { angle: 4, blur: 2, noise: 14, seed: 7 }, 2],
  ['dark, tilted, noisy', { angle: -6, brightness: 0.5, shadow: 0.3, noise: 10, blur: 1, seed: 8 }, 3]
];
for (const [name, options, allowedFlags] of SCENES) {
  test(`simulated photo (${name}): paper found without corner squares; no rating is silently wrong`, () => {
    const reads = (['answered-p1', 'answered-p2'] as const).map(key => readQfPage(photograph(pages[key], options)));
    assert.ok(reads.every(read => read.ok), reads.map(read => read.reason).join());
    const { sheet, ratings } = ratingsOf(reads);
    assert.equal(sheet.rowsFound, 30, JSON.stringify(sheet.issues));
    const result = tally(ratings);
    assert.equal(result.wrong, 0, JSON.stringify(result));
    assert.ok(result.flagged <= allowedFlags, JSON.stringify(result));
    assert.equal(result.right + result.flagged, 22);
  });
}

test('simulated photo of the Bisaya form, tilted and dark', () => {
  const reads = (['bisaya-p1', 'bisaya-p2'] as const).map(key => readQfPage(photograph(pages[key], { angle: -5, brightness: 0.55, noise: 8, seed: 9 })));
  const { sheet, ratings } = ratingsOf(reads);
  assert.equal(sheet.rowsFound, 30, JSON.stringify(sheet.issues));
  const result = tally(ratings);
  assert.equal(result.wrong, 0, JSON.stringify(result));
  assert.ok(result.flagged <= 2, JSON.stringify(result));
});

test('a page photographed sideways or upside down is turned upright', () => {
  for (const angle of [90, 180, 270]) {
    const read = readQfPage(photograph(pages['answered-p1'], { angle, seed: 10 }));
    assert.ok(read.ok, `angle ${angle}`);
    assert.ok(read.hasHeading);
    const { ratings } = ratingsOf([read, readQfPage(photograph(pages['answered-p2'], { angle, seed: 11 }))]);
    assert.deepEqual(ratings, TRUTH, `angle ${angle}`);
  }
});

test('hand-drawn marks (tick, slash, cross) land in the column they are drawn in; empty rows stay blank', () => {
  const blank = pages['blank-p1'];
  // blank-p1: band 0 = CRITERIA heading, band 1 = "I. Quality" heading, bands 2.. = criteria a, b, c ...
  const marked = withPenMarks(blank, [
    { band: 2, column: 5, kind: 'check' }, { band: 3, column: 4, kind: 'slash' }, { band: 4, column: 1, kind: 'cross' },
    { band: 5, column: 3, kind: 'check' }, { band: 6, column: 2, kind: 'check' }
  ]);
  const read = readQfPage(photograph(marked, { angle: 3, brightness: 0.8, noise: 6, seed: 12 }));
  const rows = read.rows;
  assert.deepEqual([2, 3, 4, 5, 6].map(band => rows[band].selected[0]), [5, 4, 1, 3, 2]);
  assert.ok([2, 3, 4, 5, 6].every(band => rows[band].status === 'marked'), rows.slice(2, 7).map(row => `${row.status}:${row.ink}`).join(' | '));
  assert.ok(rows.slice(7).every(row => row.status === 'blank'));
});

test('double marks are MULTIPLE, faint marks and specks are never taken as an answer', () => {
  const marked = withPenMarks(pages['blank-p1'], [
    { band: 2, column: 2, kind: 'check' }, { band: 2, column: 4, kind: 'check' },
    { band: 3, column: 3, kind: 'check', strength: 0.5 },
    { band: 4, column: 5, kind: 'speck' }
  ]);
  const rows = readQfPage(marked).rows;
  assert.equal(rows[2].status, 'multiple');
  assert.deepEqual(rows[2].selected, [2, 4]);
  assert.notEqual(rows[3].status, 'marked');
  assert.notEqual(rows[4].status, 'marked');
  // and in the review table none of them becomes a value
  const sheetRow = { row: QF_ROWS[1], pageId: 'a', reading: rows[2] };
  assert.deepEqual(rowVerdict(sheetRow, true, undefined, false), { value: null, verdict: 'review' });
  assert.deepEqual(rowVerdict(sheetRow, true, 4, false), { value: 4, verdict: 'corrected' });
  assert.deepEqual(rowVerdict(sheetRow, true, null, false), { value: null, verdict: 'corrected' });
});

test('a clear mark needs a trustworthy row match: with a wrong row count it goes to review', () => {
  const read = readQfPage(pages['answered-p1']);
  const lonely = assembleSheet([{ id: 'a', reading: read }]);
  const entry = lonely.rows[2];
  assert.equal(entry.reading.status, 'marked');
  assert.equal(rowVerdict(entry, lonely.aligned, undefined, false).verdict, 'review');
  assert.equal(rowVerdict(entry, lonely.aligned, undefined, true).verdict, 'clear');
});

// A real photograph of the printed form taken with a phone (screenshot of the camera preview; the paper is cut off at the top and bottom,
// strongly tilted, thin hand-drawn ticks). Read by eye: the ticks of rows IIa..IVc are in columns 4,4,3 | 5,5 | 3,3,3.
test('real phone photo: the table is found by its own rules and the ticks fall in the right columns', async () => {
  const { PNG } = await import('pngjs');
  const png = PNG.sync.read(fs.readFileSync(fileURLToPath(new URL('./fixtures/real-photo-p1.png', import.meta.url))));
  const data = new Uint8Array(png.width * png.height);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(0.299 * png.data[i * 4] + 0.587 * png.data[i * 4 + 1] + 0.114 * png.data[i * 4 + 2]);
  const reading = readQfPage({ width: png.width, height: png.height, data });
  assert.equal(reading.ok, true);
  assert.equal(reading.paper, 'table_rules');
  assert.ok(reading.rows.length >= 19, `rows found: ${reading.rows.length}`);
  const picked = reading.rows.map(row => (row.selected.length === 1 ? row.selected[0] : 0));
  const text = picked.join(',');
  assert.ok(text.includes('4,4,3,0,5,5,0,3,3,3'), `read columns: ${text}`);
  // Thin hand-drawn ticks are never accepted as clear answers: they go to the reviewer.
  assert.ok(reading.rows.every(row => row.status !== 'marked' || row.confidence >= 0.8));
});
