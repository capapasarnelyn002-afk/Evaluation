import assert from 'node:assert/strict';
import test from 'node:test';
import type { EvaluationForm } from '../types';
import { readPage, solveHomography, applyMatrix, type GrayImage, type Point } from './engine.ts';
import { FLAT_HEIGHT, FLAT_WIDTH, detectSheet, hasMovedOn, isPlausibleSheet, isSteady, portraitOrder, warpToPage } from './liveScan.ts';
import { LAYOUT_V2, buildTemplate } from './template.ts';
import { renderScan } from './synthetic.ts';

const form = {
  id: 'form-live-1', title: 'Livelihood training evaluation', description: '', status: 'published', version: 1,
  sections: [{ id: 's1', title: 'Ratings', questions: [
    { id: 'q1', label: 'The training was useful', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5 },
    { id: 'q2', label: 'The trainer explained clearly', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5 },
    { id: 'q3', label: 'The venue was comfortable', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5 },
    { id: 'q4', label: 'Would you attend again?', type: 'yes_no', required: true }
  ] }]
} as unknown as EvaluationForm;

const template = buildTemplate(form, LAYOUT_V2, 'K7QXM2PD');
const lookup = (code: number, layout: number) => (code === template.code && layout === template.layout ? template : null);
const answers: Record<string, number[]> = { q1: [4], q2: [2], q3: [0], q4: [0], __consent__: [0] };

/** The printed page as a flat 100 dpi picture (the synthetic renderer adds a 20 px margin of paper). */
const page = renderScan(template, 1, { dpi: 100, marks: answers });

/**
 * A fake camera frame: the page photographed at an angle (perspective) on a darker table.
 * `corners` are where the page's four corners land in the frame, clockwise from top-left.
 */
function cameraFrame(corners: Point[], width = 720, height = 960, table = 95): GrayImage {
  const H = solveHomography(corners, [{ x: 0, y: 0 }, { x: page.width, y: 0 }, { x: page.width, y: page.height }, { x: 0, y: page.height }])!;
  const data = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = applyMatrix(H, x + 0.5, y + 0.5);
      const px = Math.floor(p.x), py = Math.floor(p.y);
      data[y * width + x] = px >= 0 && py >= 0 && px < page.width && py < page.height ? page.data[py * page.width + px] : table + ((x * 7 + y * 13) % 11);
    }
  }
  return { width, height, data };
}

const tilted = [{ x: 70, y: 60 }, { x: 660, y: 95 }, { x: 640, y: 900 }, { x: 45, y: 875 }];

const checkAnswers = (flat: GrayImage) => {
  const reading = readPage(flat, lookup);
  assert.equal(reading.ok, true, String(reading.reason));
  for (const [key, want] of Object.entries(answers)) assert.deepEqual(reading.items[key].selected, want, key);
};

test('a sheet photographed at an angle on a table is found, straightened and read correctly', () => {
  const frame = cameraFrame(tilted);
  const marks = detectSheet(frame);
  assert.ok(marks, 'the four corner squares should be found');
  const flat = warpToPage(frame, marks!, 1);
  assert.ok(flat);
  assert.equal(flat!.width, FLAT_WIDTH);
  assert.equal(flat!.height, FLAT_HEIGHT);
  checkAnswers(flat!);
});

test('a sheet lying sideways in the frame still comes out upright or upside down, and reads correctly', () => {
  // Phone held sideways: the page's top edge runs down the right side of the frame.
  const frame = cameraFrame([{ x: 900, y: 60 }, { x: 900, y: 660 }, { x: 80, y: 660 }, { x: 80, y: 60 }], 960, 720);
  const marks = detectSheet(frame);
  assert.ok(marks);
  const flat = warpToPage(frame, marks!, 1)!;
  checkAnswers(flat);
});

test('no sheet, a sheet too far away, or a sheet partly out of view is not accepted', () => {
  const empty: GrayImage = { width: 720, height: 960, data: new Uint8ClampedArray(720 * 960).fill(120) };
  assert.equal(detectSheet(empty), null);
  const far = cameraFrame([{ x: 280, y: 360 }, { x: 440, y: 360 }, { x: 440, y: 590 }, { x: 280, y: 590 }]);
  assert.equal(detectSheet(far), null);
  const cut = cameraFrame([{ x: 200, y: 60 }, { x: 900, y: 60 }, { x: 900, y: 1050 }, { x: 200, y: 1050 }]);
  assert.equal(detectSheet(cut), null);
});

test('shape checks: wrong proportions, a twisted shape or a steep angle are rejected', () => {
  assert.equal(isPlausibleSheet([{ x: 0, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 620 }, { x: 0, y: 620 }], 720, 960), false); // square, not A4
  assert.equal(isPlausibleSheet([{ x: 0, y: 0 }, { x: 600, y: 880 }, { x: 600, y: 0 }, { x: 0, y: 880 }], 720, 960), false); // crossed
  assert.equal(isPlausibleSheet([{ x: 250, y: 0 }, { x: 450, y: 0 }, { x: 700, y: 880 }, { x: 0, y: 880 }], 720, 960), false); // steep angle
  assert.equal(isPlausibleSheet([{ x: 60, y: 50 }, { x: 660, y: 50 }, { x: 660, y: 930 }, { x: 60, y: 930 }], 720, 960), true);
});

test('steadiness: small shake counts as still, a moved or new page is noticed', () => {
  const a = tilted, shaken = tilted.map(p => ({ x: p.x + 3, y: p.y - 2 })), moved = tilted.map(p => ({ x: p.x + 150, y: p.y }));
  assert.equal(isSteady(a, shaken, 720, 960), true);
  assert.equal(isSteady(a, moved, 720, 960), false);
  assert.equal(isSteady(null, a, 720, 960), false);
  assert.equal(hasMovedOn(a, shaken, 720, 960), false);
  assert.equal(hasMovedOn(a, moved, 720, 960), true);
});

test('portrait order turns a sideways sheet by one place and leaves an upright one alone', () => {
  const upright = [{ x: 0, y: 0 }, { x: 186, y: 0 }, { x: 186, y: 273 }, { x: 0, y: 273 }];
  assert.deepEqual(portraitOrder(upright), upright);
  const sideways = [{ x: 0, y: 0 }, { x: 273, y: 0 }, { x: 273, y: 186 }, { x: 0, y: 186 }];
  assert.deepEqual(portraitOrder(sideways), [sideways[3], sideways[0], sideways[1], sideways[2]]);
});

test('detection also works on the small frames used while aiming (480 px wide)', () => {
  const small = cameraFrame(tilted.map(p => ({ x: (p.x * 2) / 3, y: (p.y * 2) / 3 })), 480, 640);
  assert.ok(detectSheet(small));
  const fills = cameraFrame([{ x: 30, y: 40 }, { x: 450, y: 40 }, { x: 450, y: 620 }, { x: 30, y: 620 }], 480, 640);
  assert.ok(detectSheet(fills));
});
