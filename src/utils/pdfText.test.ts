import assert from 'node:assert/strict';
import test from 'node:test';
import { dropRepeatedHeaders, entriesFromPage } from './pdfText.ts';

const piece = (x: number, y: number, text: string, width = text.length * 5) => ({ x, end: x + width, y, text });
const table = [
  piece(50, 700, 'CRITERIA'), piece(400, 700, '1', 5), piece(430, 700, '2', 5), piece(460, 700, '3', 5), piece(490, 700, '4', 5), piece(520, 700, '5', 5),
  piece(50, 680, 'II. Effectiveness'),
  piece(50, 660, 'a. The speakers were prepared.'), piece(520, 660, '√', 5),
  piece(50, 640, 'b. The methods were engaging and'), piece(50, 628, 'effective.'), piece(490, 634, '√', 5)
];

test('a tick under a column number becomes a rating row, even when the question runs over two lines', () => {
  const { entries, columns } = entriesFromPage(table);
  assert.equal(columns?.centres.length, 5);
  assert.deepEqual(entries[0].cells, ['CRITERIA', '1', '2', '3', '4', '5']);
  assert.deepEqual(entries[1], { text: 'Effectiveness' });
  assert.deepEqual(entries[2].cells, ['The speakers were prepared.', '', '', '', '', '☒']);
  assert.deepEqual(entries[3].cells, ['The methods were engaging and effective.', '', '', '', '☒', '']);
});

test('a table that continues on the next page keeps its columns, and a header printed on every page is dropped', () => {
  const first = entriesFromPage(table);
  const next = entriesFromPage([piece(50, 760, 'Excellence | Service'), piece(50, 700, 'c. Another question.'), piece(460, 700, '√', 5)], first.columns);
  assert.deepEqual(next.entries[1].cells, ['Another question.', '', '', '☒', '', '']);
  const header = { text: 'Excellence | Service' };
  const merged = dropRepeatedHeaders([[header, ...first.entries], [header, ...next.entries.slice(1)]]);
  assert.equal(merged.some(entry => entry.text === header.text), false);
});
