import assert from 'node:assert/strict';
import test from 'node:test';
import { alreadySavedMessage, classifySave, savedSheetFrom, sheetControlNumber, sheetMark } from './sheetSerial.ts';

const keyA = '0b8e3c9a-1111-4222-8333-444455556666';
const keyB = 'ffffffff-2222-4333-9444-555566667777';

test('a sheet with a serial gets one control number per form, whatever the scan token', () => {
  assert.equal(sheetControlNumber('form-1', 'K7QXM2PD'), 'SCAN-S-form-1-K7QXM2PD');
  assert.notEqual(sheetControlNumber('form-1', 'K7QXM2PD'), sheetControlNumber('form-2', 'K7QXM2PD'));
});

test('who saved the sheet and with which scan is written to the record and read back', () => {
  const mark = sheetMark('K7QXM2PD', 'Ana; [Admin]', keyA);
  const saved = savedSheetFrom({ id: 'eval-1', submittedAt: '2026-12-18T01:00:00.000Z', deviceInfo: `Scanned paper questionnaire: file "x.pdf"; confirmed by Ana ${mark}` });
  assert.equal(saved.savedBy, 'Ana Admin');
  assert.equal(saved.scanId, keyA);
  assert.equal(saved.id, 'eval-1');
});

test('a file name cannot fake the mark, because only the end of the note counts', () => {
  const forged = '[sheet K7QXM2PD; saved-by Someone Else; scan ' + keyB + '] more text';
  assert.equal(savedSheetFrom({ id: 'e', deviceInfo: forged }).scanId, '');
});

test('nothing saved yet is new; the same scan again is a retry; another scan of the same paper is a duplicate', () => {
  const saved = savedSheetFrom({ id: 'e', submittedAt: '2026-12-18T01:00:00.000Z', deviceInfo: `x ${sheetMark('K7QXM2PD', 'Ana', keyA)}` });
  assert.equal(classifySave(null, 'K7QXM2PD', keyA), 'new');
  assert.equal(classifySave(saved, 'K7QXM2PD', keyA), 'retry');
  assert.equal(classifySave(saved, 'K7QXM2PD', keyA.toUpperCase()), 'retry');
  assert.equal(classifySave(saved, 'K7QXM2PD', keyB), 'duplicate');
});

test('an old sheet without a serial keeps the old behaviour: the same token is a retry', () => {
  const saved = savedSheetFrom({ id: 'e', deviceInfo: 'Scanned paper questionnaire' });
  assert.equal(classifySave(saved, '', keyA), 'retry');
});

test('the refusal tells the admin when and by whom the sheet was saved', () => {
  const message = alreadySavedMessage({ id: 'e', savedAt: '2026-12-18T01:00:00.000Z', savedBy: 'Ana Admin', scanId: keyA });
  assert.match(message, /^This sheet was already saved on .*2026.* by Ana Admin\.$/);
});
