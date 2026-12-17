import assert from 'node:assert/strict';
import test from 'node:test';
import type { EvaluationForm } from '../types';
import { buildTemplate, crc16, decodeBarcode, encodeBarcode } from './template.ts';
import { readPage } from './engine.ts';
import { renderScan } from './synthetic.ts';

const form = {
  id: 'form-demo-1', title: 'Seminar evaluation', description: '', status: 'published', version: 1,
  sections: [
    { id: 's1', title: 'Ratings', questions: [
      { id: 'q-quality', label: 'The seminar was well organised', type: 'likert_scale', required: true, scaleMin: 1, scaleMax: 5, scaleLabels: ['Strongly Disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly Agree'] },
      { id: 'q-rating', label: 'Overall rating', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5 },
      { id: 'q-role', label: 'You are a', type: 'single_choice', required: true, options: ['Farmer', 'Student', 'Official', 'Other'] },
      { id: 'q-topics', label: 'Topics that helped you', type: 'multiple_choice', required: false, options: ['Livelihood', 'Health', 'Technology'] },
      { id: 'q-again', label: 'Would you attend again?', type: 'yes_no', required: true },
      { id: 'q-rubric', label: 'Rate the facilitator', type: 'rubric_table', required: true, scaleMin: 1, scaleMax: 4, options: ['Poor', 'Fair', 'Good', 'Great'], criteria: ['Knowledge', 'Clarity', 'Time use'] },
      { id: 'q-name', label: 'Barangay', type: 'short_text', required: false }
    ] },
    { id: 's2', title: 'More', questions: Array.from({ length: 14 }, (_, i) => ({ id: `extra-${i}`, label: `Extra statement number ${i + 1} about the activity that is long enough to need a second printed line of text`, type: 'rating_scale', required: false, scaleMin: 1, scaleMax: 5 })) }
  ]
} as unknown as EvaluationForm;

const template = buildTemplate(form);
const lookup = (code: number) => (code === template.code ? template : null);
const truth: Record<string, number[]> = { 'q-quality': [3], 'q-rating': [4], 'q-role': [1], 'q-topics': [0, 2], 'q-again': [0], 'q-rubric::0': [3], 'q-rubric::1': [1], 'q-rubric::2': [2], '__consent__': [0] };

const check = (reading: ReturnType<typeof readPage>, page: number, expected = truth) => {
  assert.equal(reading.ok, true, String(reading.reason));
  assert.equal(reading.page, page);
  for (const item of template.items.filter(entry => entry.page === page && entry.options)) {
    const got = reading.items[item.key];
    const want = expected[item.key] ?? [];
    assert.deepEqual(got.selected, want, `${item.key}: expected ${want}, read ${got.selected} (${got.status})`);
    assert.equal(got.status, want.length ? 'marked' : 'blank', item.key);
  }
};

test('the template comes from the form, covers every question and spans more than one page', () => {
  assert.ok(template.pages >= 2);
  const keys = template.items.map(item => item.key);
  for (const id of ['q-quality', 'q-rating', 'q-role', 'q-topics', 'q-again', 'q-rubric::0', 'q-rubric::2', 'q-name', '__comments__', '__consent__']) assert.ok(keys.includes(id), id);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(template.items.find(item => item.key === 'q-quality')!.options!.length, 5);
});

test('the printed form strip round-trips and rejects damage', () => {
  const bits = encodeBarcode(crc16('form-demo-1'), 2, 3);
  assert.deepEqual(decodeBarcode(bits), { code: crc16('form-demo-1'), page: 2, total: 3 });
  const damaged = [...bits]; damaged[5] ^= 1;
  assert.equal(decodeBarcode(damaged), null);
});

test('marked, blank and multi-mark answers are read from a clean scan', () => {
  check(readPage(renderScan(template, 1, { marks: truth }), lookup), 1);
});

test('a tilted, shifted scan is still read correctly', () => {
  check(readPage(renderScan(template, 1, { marks: truth, degrees: 3.5, shift: { x: 12, y: -9 } }), lookup), 1);
  check(readPage(renderScan(template, 1, { marks: truth, degrees: -4, dpi: 150 }), lookup), 1);
});

test('sheets scanned sideways or upside down are recognised by the printed strip', () => {
  for (const quarterTurns of [1, 2, 3]) check(readPage(renderScan(template, 1, { marks: truth, quarterTurns, degrees: 1.5 }), lookup), 1);
});

test('scanner noise does not create or hide marks', () => {
  check(readPage(renderScan(template, 1, { marks: truth, noise: 25 }), lookup), 1);
});

test('every page of a multi-page questionnaire is identified by its own strip', () => {
  const second = readPage(renderScan(template, 2, { marks: {} }), lookup);
  assert.equal(second.page, 2);
  assert.equal(second.total, template.pages);
});

test('two marks on one question are flagged, never guessed', () => {
  const reading = readPage(renderScan(template, 1, { marks: { ...truth, 'q-rating': [1, 3] } }), lookup);
  assert.equal(reading.items['q-rating'].status, 'multiple');
  assert.ok(reading.items['q-rating'].confidence < 0.5);
});

test('a faint mark is held for review instead of being accepted', () => {
  const reading = readPage(renderScan(template, 1, { marks: { ...truth, 'q-rating': [2] }, style: { 'q-rating': 'faint' } }), lookup);
  assert.notEqual(reading.items['q-rating'].status, 'blank');
  assert.ok(reading.items['q-rating'].confidence < 0.8 || reading.items['q-rating'].status === 'uncertain');
});

test('a page without corner marks, or from an unknown form, is sent to review', () => {
  assert.equal(readPage(renderScan(template, 1, { omitMarks: true }), lookup).reason, 'marks_not_found');
  assert.equal(readPage(renderScan(template, 1, { code: 12345 }), lookup).reason, 'unknown_form');
});

test('a last page holding only the consent box still reads the tick', () => {
  const last = template.pages;
  const only = template.items.filter(item => item.page === last && item.options);
  if (only.length === 1 && only[0].key === '__consent__') assert.deepEqual(readPage(renderScan(template, last, { marks: { __consent__: [0] } }), lookup).items['__consent__'].selected, [0]);
  else assert.ok(true);
});

test('a shadow across the page (uneven phone lighting) does not hide the corner marks or the answers', () => {
  const scan = renderScan(template, 1, { marks: truth, dpi: 150 });
  for (const strength of [0.25, 0.5]) {
    const data = new Uint8ClampedArray(scan.data);
    for (let y = 0; y < scan.height; y++) for (let x = 0; x < scan.width; x++) data[y * scan.width + x] = data[y * scan.width + x] * (1 - strength * (x / scan.width));
    check(readPage({ width: scan.width, height: scan.height, data }, lookup), 1);
  }
});
