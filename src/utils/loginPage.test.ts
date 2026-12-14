import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_LOGIN_PAGE, LOGIN_LIMITS, MASCOT_IMAGE_PATH, contrastRatio, isSafeLogoUrl, panelImageSource, sanitizeLoginPage, upgradeLoginPage } from './loginPage';

test('missing or invalid input gives the full default settings', () => {
  assert.deepEqual(sanitizeLoginPage(undefined), DEFAULT_LOGIN_PAGE);
  assert.deepEqual(sanitizeLoginPage('nope'), DEFAULT_LOGIN_PAGE);
  assert.deepEqual(sanitizeLoginPage([1, 2]), DEFAULT_LOGIN_PAGE);
});

test('valid choices are kept and unknown choices fall back', () => {
  const result = sanitizeLoginPage({ layout: 'centered', logoAlign: 'right', logoSize: 'huge', panelSide: 'right' });
  assert.equal(result.layout, 'centered');
  assert.equal(result.logoAlign, 'right');
  assert.equal(result.panelSide, 'right');
  assert.equal(result.logoSize, DEFAULT_LOGIN_PAGE.logoSize);
});

test('colors must be hex values', () => {
  const result = sanitizeLoginPage({ backgroundColor: 'red; background:url(x)', textColor: '#abc', backgroundColor2: '#12345678' });
  assert.equal(result.backgroundColor, DEFAULT_LOGIN_PAGE.backgroundColor);
  assert.equal(result.textColor, '#abc');
  assert.equal(result.backgroundColor2, '#12345678');
});

test('logo URLs only allow safe sources', () => {
  assert.equal(isSafeLogoUrl(''), true);
  assert.equal(isSafeLogoUrl('/images/slsu-logo.png'), true);
  assert.equal(isSafeLogoUrl('https://example.com/logo.png'), true);
  assert.equal(isSafeLogoUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isSafeLogoUrl('javascript:alert(1)'), false);
  assert.equal(isSafeLogoUrl('http://example.com/logo.png'), false);
  assert.equal(isSafeLogoUrl('//evil.example/logo.png'), false);
  assert.equal(isSafeLogoUrl('data:text/html;base64,PHNjcmlwdD4='), false);
  assert.equal(isSafeLogoUrl(`data:image/png;base64,${'A'.repeat(LOGIN_LIMITS.logoUrl)}`), false);
});

test('a custom logo without a usable image falls back to the university seal', () => {
  const result = sanitizeLoginPage({ logoSource: 'custom', logoUrl: 'javascript:alert(1)' });
  assert.equal(result.logoSource, 'university');
  assert.equal(result.logoUrl, '');
  const ok = sanitizeLoginPage({ logoSource: 'custom', logoUrl: 'data:image/png;base64,iVBORw0KGgo=' });
  assert.equal(ok.logoSource, 'custom');
});

test('text is trimmed, capped, and features are limited to three', () => {
  const result = sanitizeLoginPage({
    headline: `  ${'x'.repeat(500)}  `,
    features: ['a', '', 'b', 'c', 'd'],
    formTitle: '   ',
  });
  assert.equal(result.headline.length, LOGIN_LIMITS.headline);
  assert.deepEqual(result.features, ['a', 'b', 'c']);
  assert.equal(result.formTitle, DEFAULT_LOGIN_PAGE.formTitle);
});

test('an empty feature list is allowed so an admin can hide the bullets', () => {
  assert.deepEqual(sanitizeLoginPage({ features: [] }).features, []);
});

test('contrast ratio matches the WCAG reference values', () => {
  assert.equal(Math.round(contrastRatio('#000000', '#ffffff')), 21);
  assert.equal(contrastRatio('#ffffff', '#ffffff'), 1);
  assert.ok(contrastRatio('#ffffff', '#003366') > 10);
});

test('the SLSU mascots are the default panel picture, including for older saved settings', () => {
  assert.equal(DEFAULT_LOGIN_PAGE.panelImage, 'mascots');
  const legacy = sanitizeLoginPage({ headline: 'Saved before pictures existed' });
  assert.equal(legacy.panelImage, 'mascots');
  assert.equal(panelImageSource(legacy), MASCOT_IMAGE_PATH);
});

test('panel picture choices are validated', () => {
  assert.equal(sanitizeLoginPage({ panelImage: 'none' }).panelImage, 'none');
  assert.equal(panelImageSource(sanitizeLoginPage({ panelImage: 'none' })), '');
  assert.equal(sanitizeLoginPage({ panelImage: 'bogus' }).panelImage, 'mascots');
  const data = 'data:image/png;base64,iVBORw0KGgo=';
  const custom = sanitizeLoginPage({ panelImage: 'custom', panelImageUrl: data });
  assert.equal(custom.panelImage, 'custom');
  assert.equal(panelImageSource(custom), data);
});

test('a custom panel picture needs a safe image or it falls back to the mascots', () => {
  assert.equal(sanitizeLoginPage({ panelImage: 'custom', panelImageUrl: '' }).panelImage, 'mascots');
  const unsafe = sanitizeLoginPage({ panelImage: 'custom', panelImageUrl: 'javascript:alert(1)' });
  assert.equal(unsafe.panelImageUrl, '');
  assert.equal(unsafe.panelImage, 'mascots');
  const tooBig = sanitizeLoginPage({ panelImage: 'custom', panelImageUrl: `data:image/png;base64,${'A'.repeat(LOGIN_LIMITS.panelImageUrl)}` });
  assert.equal(tooBig.panelImageUrl, '');
});

test('older saved settings are upgraded to the navy, left-aligned design but keep their words', () => {
  const upgraded = sanitizeLoginPage(upgradeLoginPage({
    headline: 'My own headline', logoAlign: 'center', logoShape: 'circle', logoTile: false, useThemeColors: true, showGoogleButton: false,
  }));
  assert.equal(upgraded.headline, 'My own headline');
  assert.equal(upgraded.showGoogleButton, false);
  assert.equal(upgraded.useThemeColors, false);
  assert.equal(upgraded.logoAlign, 'left');
  assert.equal(upgraded.logoShape, DEFAULT_LOGIN_PAGE.logoShape);
  assert.equal(upgraded.logoTile, DEFAULT_LOGIN_PAGE.logoTile);
  assert.equal(upgraded.layoutVersion, 2);
});

test('settings already saved with the current design are never changed by the upgrade', () => {
  const mine = { layoutVersion: 2, logoAlign: 'center', useThemeColors: true, logoShape: 'circle' };
  const result = sanitizeLoginPage(upgradeLoginPage(mine));
  assert.equal(result.logoAlign, 'center');
  assert.equal(result.useThemeColors, true);
  assert.equal(result.logoShape, 'circle');
});

test('the upgrade leaves empty or invalid input alone', () => {
  assert.deepEqual(upgradeLoginPage({}), {});
  assert.equal(upgradeLoginPage(undefined), undefined);
  assert.equal(upgradeLoginPage('nope'), 'nope');
});
