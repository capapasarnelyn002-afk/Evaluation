/**
 * Very old installs used an emerald palette. Those saved themes are upgraded to the SLSU blue palette once.
 * A theme that is not in that old palette is never touched: an administrator who picks white text or a light page
 * background has chosen a value that merely looks like an old default, and it must stay exactly as saved.
 */
export const LEGACY_THEME_REPLACEMENTS: Record<string, [string, string]> = {
  primaryColor: ['#022c22', '#0056A6'],
  secondaryColor: ['#065f46', '#1976D2'],
  accentColor: ['#d97706', '#003366'],
  pageBgColor: ['#f8fafc', '#F5F8FC'],
  sidebarLogoColor: ['#d97706', '#FFFFFF'],
  sidebarLogoBg: ['#022c22', '#0056A6'],
  sidebarActiveItemBg: ['#022c22', '#EAF3FC'],
  sidebarActiveItemText: ['#ffffff', '#003366'],
  headerBgColor: ['#022c22', '#FFFFFF'],
  headerBackgroundColor: ['#022c22', '#FFFFFF'],
  headerTextColor: ['#ffffff', '#003366'],
  buttonPrimaryBg: ['#064e3b', '#0056A6'],
  linkTextColor: ['#065f46', '#0056A6'],
  footerBackgroundColor: ['#0f172a', '#003366'],
  footerTextColor: ['#cbd5e1', '#EAF3FC'],
  footerBorderColor: ['#1e293b', '#0056A6'],
};

/** Saved with the current save button: the administrator's colors are final and are never migrated. */
export const THEME_SCHEMA_VERSION = 2;

const lower = (value: unknown) => (typeof value === 'string' ? value.toLowerCase() : value);

/** True only for a theme that still carries the old emerald brand colors and was never saved by the current editor. */
export const isLegacyTheme = (theme: Record<string, unknown>): boolean =>
  theme.themeSchemaVersion !== THEME_SCHEMA_VERSION &&
  (lower(theme.primaryColor) === '#022c22' || lower(theme.secondaryColor) === '#065f46' || lower(theme.sidebarActiveItemBg) === '#022c22');

export const migrateLegacyTheme = <T extends Record<string, unknown>>(theme: Record<string, unknown>, defaults: T): T => {
  const updated = { ...defaults, ...theme } as Record<string, unknown>;
  if (!isLegacyTheme(updated)) return updated as T;
  for (const [key, [legacy, replacement]] of Object.entries(LEGACY_THEME_REPLACEMENTS)) {
    if (lower(updated[key]) === legacy) updated[key] = replacement;
  }
  return updated as T;
};
