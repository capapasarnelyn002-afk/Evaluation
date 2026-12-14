import assert from 'node:assert/strict';
import test from 'node:test';
import { THEME_SCHEMA_VERSION, isLegacyTheme, migrateLegacyTheme } from './legacyTheme';

const DEFAULTS = { primaryColor: '#0056A6', sidebarActiveItemBg: '#EAF3FC', sidebarActiveItemText: '#003366', headerTextColor: '#003366', pageBgColor: '#F5F8FC', siteName: 'SLSU' };

test('white text and a light page background chosen by an administrator are kept exactly as saved', () => {
  const saved = { primaryColor: '#00035C', sidebarActiveItemText: '#ffffff', headerTextColor: '#FFFFFF', pageBgColor: '#f8fafc' };
  const result = migrateLegacyTheme(saved, DEFAULTS);
  assert.equal(result.sidebarActiveItemText, '#ffffff');
  assert.equal(result.headerTextColor, '#FFFFFF');
  assert.equal(result.pageBgColor, '#f8fafc');
  assert.equal(result.primaryColor, '#00035C');
});

test('a theme still in the old emerald palette is upgraded to the SLSU blue palette', () => {
  const legacy = { primaryColor: '#022c22', sidebarActiveItemText: '#ffffff', sidebarActiveItemBg: '#022c22', pageBgColor: '#f8fafc' };
  const result = migrateLegacyTheme(legacy, DEFAULTS);
  assert.equal(result.primaryColor, '#0056A6');
  assert.equal(result.sidebarActiveItemText, '#003366');
  assert.equal(result.sidebarActiveItemBg, '#EAF3FC');
  assert.equal(result.pageBgColor, '#F5F8FC');
});

test('a theme saved by the current editor is never migrated, even if it still has an old color', () => {
  const saved = { themeSchemaVersion: THEME_SCHEMA_VERSION, primaryColor: '#022c22', sidebarActiveItemText: '#ffffff' };
  assert.equal(isLegacyTheme(saved), false);
  assert.equal(migrateLegacyTheme(saved, DEFAULTS).primaryColor, '#022c22');
  assert.equal(migrateLegacyTheme(saved, DEFAULTS).sidebarActiveItemText, '#ffffff');
});

test('missing values come from the defaults and the migration does not change the input', () => {
  const saved = { siteName: 'Custom' };
  const result = migrateLegacyTheme(saved, DEFAULTS);
  assert.equal(result.siteName, 'Custom');
  assert.equal(result.primaryColor, '#0056A6');
  assert.deepEqual(saved, { siteName: 'Custom' });
});
