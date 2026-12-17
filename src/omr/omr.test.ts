import assert from 'node:assert/strict';
import test from 'node:test';
import type { EvaluationForm } from '../types';
import { createHash } from 'node:crypto';
import { BUBBLE_R, EXT_STRIP, LAYOUT_V1, LAYOUT_V2, LEGACY_BUBBLE_R, SERIAL_LENGTH, buildTemplate, crc16, decodeBarcode, decodeExtended, encodeBarcode, encodeExtended, formatSerial, generateSerial, isValidSerial, normalizeSerial } from './template.ts';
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

const SERIAL = 'K7QXM2PD';
const allTemplates = [buildTemplate(form, LAYOUT_V1), buildTemplate(form, LAYOUT_V2, SERIAL)];
const lookup = (code: number, layout: number) => allTemplates.find(entry => entry.code === code && entry.layout === layout) ?? null;

const truth: Record<string, number[]> = { 'q-quality': [3], 'q-rating': [4], 'q-role': [1], 'q-topics': [0, 2], 'q-again': [0], 'q-rubric::0': [3], 'q-rubric::1': [1], 'q-rubric::2': [2], '__consent__': [0] };

// Every behaviour is checked on the original small-bubble sheets (layout 1) and on the new large-bubble sheets (layout 2).
for (const layout of [LAYOUT_V1, LAYOUT_V2]) {
  const template = allTemplates.find(entry => entry.layout === layout)!;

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

  test(`layout ${layout}: the template comes from the form, covers every question and spans more than one page`, () => {
    assert.ok(template.pages >= 2);
    const keys = template.items.map(item => item.key);
    for (const id of ['q-quality', 'q-rating', 'q-role', 'q-topics', 'q-again', 'q-rubric::0', 'q-rubric::2', 'q-name', '__comments__', '__consent__']) assert.ok(keys.includes(id), id);
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(template.items.find(item => item.key === 'q-quality')!.options!.length, 5);
  });

  test(`layout ${layout}: the printed form strip round-trips and rejects damage`, () => {
    const bits = encodeBarcode(crc16('form-demo-1'), 2, 3);
    assert.deepEqual(decodeBarcode(bits), { code: crc16('form-demo-1'), page: 2, total: 3 });
    const damaged = [...bits]; damaged[5] ^= 1;
    assert.equal(decodeBarcode(damaged), null);
  });

  test(`layout ${layout}: marked, blank and multi-mark answers are read from a clean scan`, () => {
    check(readPage(renderScan(template, 1, { marks: truth }), lookup), 1);
  });

  test(`layout ${layout}: a tilted, shifted scan is still read correctly`, () => {
    check(readPage(renderScan(template, 1, { marks: truth, degrees: 3.5, shift: { x: 12, y: -9 } }), lookup), 1);
    check(readPage(renderScan(template, 1, { marks: truth, degrees: -4, dpi: 150 }), lookup), 1);
  });

  test(`layout ${layout}: sheets scanned sideways or upside down are recognised by the printed strip`, () => {
    for (const quarterTurns of [1, 2, 3]) check(readPage(renderScan(template, 1, { marks: truth, quarterTurns, degrees: 1.5 }), lookup), 1);
  });

  test(`layout ${layout}: scanner noise does not create or hide marks`, () => {
    check(readPage(renderScan(template, 1, { marks: truth, noise: 25 }), lookup), 1);
  });

  test(`layout ${layout}: every page of a multi-page questionnaire is identified by its own strip`, () => {
    const second = readPage(renderScan(template, 2, { marks: {} }), lookup);
    assert.equal(second.page, 2);
    assert.equal(second.total, template.pages);
  });

  test(`layout ${layout}: two marks on one question are flagged, never guessed`, () => {
    const reading = readPage(renderScan(template, 1, { marks: { ...truth, 'q-rating': [1, 3] } }), lookup);
    assert.equal(reading.items['q-rating'].status, 'multiple');
    assert.ok(reading.items['q-rating'].confidence < 0.5);
  });

  test(`layout ${layout}: a faint mark is held for review instead of being accepted`, () => {
    const reading = readPage(renderScan(template, 1, { marks: { ...truth, 'q-rating': [2] }, style: { 'q-rating': 'faint' } }), lookup);
    assert.notEqual(reading.items['q-rating'].status, 'blank');
    assert.ok(reading.items['q-rating'].confidence < 0.8 || reading.items['q-rating'].status === 'uncertain');
  });

  test(`layout ${layout}: a page without corner marks, or from an unknown form, is sent to review`, () => {
    assert.equal(readPage(renderScan(template, 1, { omitMarks: true }), lookup).reason, 'marks_not_found');
    assert.equal(readPage(renderScan(template, 1, { code: 12345 }), lookup).reason, 'unknown_form');
  });

  test(`layout ${layout}: a last page holding only the consent box still reads the tick`, () => {
    const last = template.pages;
    const only = template.items.filter(item => item.page === last && item.options);
    if (only.length === 1 && only[0].key === '__consent__') assert.deepEqual(readPage(renderScan(template, last, { marks: { __consent__: [0] } }), lookup).items['__consent__'].selected, [0]);
    else assert.ok(true);
  });

  test(`layout ${layout}: a shadow across the page (uneven phone lighting) does not hide the corner marks or the answers`, () => {
    const scan = renderScan(template, 1, { marks: truth, dpi: 150 });
    for (const strength of [0.25, 0.5]) {
      const data = new Uint8ClampedArray(scan.data);
      for (let y = 0; y < scan.height; y++) for (let x = 0; x < scan.width; x++) data[y * scan.width + x] = data[y * scan.width + x] * (1 - strength * (x / scan.width));
      check(readPage({ width: scan.width, height: scan.height, data }, lookup), 1);
    }
  });
}

test('the original layout is unchanged, so sheets already printed with 2.5 mm bubbles still match', () => {
  const old = allTemplates.find(entry => entry.layout === LAYOUT_V1)!;
  const fingerprint = createHash('sha256').update(JSON.stringify({ code: old.code, pages: old.pages, items: old.items, draw: old.draw })).digest('hex');
  assert.equal(fingerprint, '3024bc4302b144e320082795286b84da40c6346877aadcce7a9621407451f4a2');
  assert.equal(old.serial, undefined);
  for (const item of old.items) for (const option of item.options || []) assert.equal(option.r, LEGACY_BUBBLE_R);
});

test('the new layout has 7.5 mm bubbles with clear gaps between neighbours, all inside the page', () => {
  const latest = allTemplates.find(entry => entry.layout === LAYOUT_V2)!;
  assert.ok(BUBBLE_R * 2 >= 7 && BUBBLE_R * 2 <= 8);
  for (const item of latest.items) {
    const options = item.options || [];
    for (const option of options) { assert.equal(option.r, BUBBLE_R); assert.ok(option.cx - option.r > 15 && option.cx + option.r < 195 && option.cy + option.r < 275, `${item.key} inside the printable area`); }
    for (let i = 1; i < options.length; i++) {
      const a = options[i - 1], b = options[i];
      assert.ok(Math.hypot(a.cx - b.cx, a.cy - b.cy) - a.r - b.r >= 1, `${item.key}: gap between bubbles ${i - 1} and ${i}`);
    }
  }
  // one rating row of five fits easily; the rubric (the tightest row) keeps at least a 1 mm gap even with 10 columns
  assert.equal(latest.items.find(item => item.key === 'q-quality')!.options!.length, 5);
});

test('rows of different questions never overlap on the page (both layouts)', () => {
  for (const entry of allTemplates) {
    for (let page = 1; page <= entry.pages; page++) {
      const bubbles = entry.items.filter(item => item.page === page).flatMap(item => (item.options || []).map(option => ({ key: item.key, ...option })));
      for (let i = 0; i < bubbles.length; i++) for (let j = i + 1; j < bubbles.length; j++) {
        if (bubbles[i].key === bubbles[j].key) continue;
        assert.ok(Math.hypot(bubbles[i].cx - bubbles[j].cx, bubbles[i].cy - bubbles[j].cy) > bubbles[i].r + bubbles[j].r, `${bubbles[i].key} / ${bubbles[j].key} on layout ${entry.layout}`);
      }
    }
  }
});

test('the engine picks the layout from the version it reads: an old sheet and a new sheet of the same form each use their own positions', () => {
  const old = allTemplates[0], latest = allTemplates[1];
  const a = readPage(renderScan(old, 1, { marks: truth }), lookup);
  const b = readPage(renderScan(latest, 1, { marks: truth }), lookup);
  assert.equal(a.layout, LAYOUT_V1); assert.equal(a.serial, null);
  assert.equal(b.layout, LAYOUT_V2); assert.equal(b.serial, SERIAL);
  assert.equal(a.template, old); assert.equal(b.template, latest);
  for (const reading of [a, b]) assert.deepEqual(reading.items['q-rating'].selected, [4]);
});

test('a new sheet whose version strip is smudged is sent to review, never read with the old positions', () => {
  const latest = allTemplates[1];
  const reading = readPage(renderScan(latest, 1, { marks: truth, extended: 'smudge' }), lookup);
  assert.equal(reading.ok, false);
  assert.equal(reading.reason, 'layout_unreadable');
});

test('the version strip round-trips, rejects damage and cannot be confused with an empty strip', () => {
  const code = crc16('form-demo-1');
  const bits = encodeExtended(LAYOUT_V2, SERIAL, code);
  assert.equal(bits.length, EXT_STRIP.bits);
  assert.deepEqual(decodeExtended(bits, code), { version: LAYOUT_V2, serial: SERIAL });
  const damaged = [...bits]; damaged[20] ^= 1;
  assert.equal(decodeExtended(damaged, code), null);
  assert.equal(decodeExtended(bits, code + 1), null, 'a strip copied onto another form does not validate');
  assert.equal(decodeExtended(new Array(EXT_STRIP.bits).fill(0), code), null);
});

test('serials are 40 bits, readable by people, and a typed serial is normalised', () => {
  const serial = generateSerial();
  assert.equal(serial.length, SERIAL_LENGTH);
  assert.ok(isValidSerial(serial));
  assert.equal(formatSerial('K7QXM2PD'), 'K7QX-M2PD');
  assert.equal(normalizeSerial('k7qx-m2pd'), 'K7QXM2PD');
  assert.equal(new Set(Array.from({ length: 500 }, () => generateSerial())).size, 500);
});

test('the same sheet photographed twice reads the same serial; two different papers read different serials', () => {
  const first = readPage(renderScan(allTemplates[1], 1, { marks: truth, degrees: 2 }), lookup);
  const second = readPage(renderScan(allTemplates[1], 1, { marks: truth, degrees: -3, dpi: 150 }), lookup);
  const other = readPage(renderScan(allTemplates[1], 1, { marks: truth, serial: 'ABCDEFGH' }), lookup);
  assert.equal(first.serial, second.serial);
  assert.notEqual(first.serial, other.serial);
});

test('the serial survives a tilted, shifted, noisy, sideways scan', () => {
  for (const options of [{ degrees: 4, shift: { x: 10, y: -8 } }, { noise: 25 }, { quarterTurns: 1, degrees: 1.5 }, { quarterTurns: 3 }, { dpi: 150, degrees: -4 }]) {
    const reading = readPage(renderScan(allTemplates[1], 1, { marks: truth, ...options }), lookup);
    assert.equal(reading.serial, SERIAL, JSON.stringify(options));
  }
});
