import assert from 'node:assert/strict';
import test from 'node:test';
import { contrastRatio, parseHex, readableText, resolvePublicFormColors } from './publicFormColors.ts';

test('contrast ratio matches the known WCAG values', () => {
  assert.equal(Math.round((contrastRatio('#000000', '#FFFFFF') ?? 0) * 10) / 10, 21);
  assert.equal(contrastRatio('#fff', '#ffffff'), 1);
  assert.equal(contrastRatio('red', '#fff'), null);
  assert.deepEqual(parseHex('#0af'), [0, 170, 255]);
});

test('dark navy text on a dark navy box is replaced by readable text', () => {
  const colors = resolvePublicFormColors({ noticeBgColor: '#000050', noticeTextColor: '#0F172A' });
  assert.equal(colors.noticeBg, '#000050');
  assert.ok((contrastRatio(colors.noticeText, colors.noticeBg) ?? 0) >= 4.5);
});

test('readable choices are kept, invalid colors fall back to the defaults', () => {
  assert.equal(readableText('#1E293B', '#EAF3FC', '#000000'), '#1E293B');
  const defaults = resolvePublicFormColors({});
  assert.equal(defaults.noticeBg, '#EAF3FC');
  assert.ok((contrastRatio(defaults.noticeText, defaults.noticeBg) ?? 0) >= 4.5);
  assert.ok((contrastRatio(defaults.selectedText, defaults.selectedBg) ?? 0) >= 4.5);
  const bad = resolvePublicFormColors({ noticeBgColor: 'url(javascript:alert(1))', choiceSelectedBgColor: 'blue' });
  assert.equal(bad.noticeBg, '#EAF3FC');
  assert.equal(bad.selectedBg, '#EAF3FC');
});
