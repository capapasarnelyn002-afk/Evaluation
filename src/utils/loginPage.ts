import type { LoginPageSettings } from '../types';

export const DEFAULT_LOGIN_PAGE: LoginPageSettings = {
  layout: 'split',
  panelSide: 'left',
  logoSource: 'university',
  logoUrl: '',
  logoPlacement: 'panel',
  logoAlign: 'left',
  logoSize: 'md',
  logoShape: 'rounded',
  logoTile: true,
  panelImage: 'mascots',
  panelImageUrl: '',
  orgName: 'Southern Leyte State University',
  headline: 'Extension Evaluation System',
  description: 'Collect feedback from every extension activity and turn it into clear, trustworthy reports.',
  features: [
    'Build evaluation forms and share a public link with participants.',
    'See results, satisfaction trends and executive reports in one place.',
    'Participant data is masked and protected under the Data Privacy Act.',
  ],
  formTitle: 'Welcome back',
  formSubtitle: 'Sign in with your administrator account to manage evaluation activities and results.',
  useThemeColors: false,
  backgroundStyle: 'gradient',
  backgroundColor: '#003366',
  backgroundColor2: '#0056A6',
  textColor: '#ffffff',
  showGoogleButton: true,
  showPublicFormsLink: true,
  showStatus: true,
  footerNote: 'Authorized users only · Your session is securely verified.',
};

export const LOGIN_LAYOUT_VERSION = 2;

export const LOGIN_LIMITS = {
  orgName: 80,
  headline: 100,
  description: 240,
  feature: 120,
  features: 3,
  formTitle: 60,
  formSubtitle: 160,
  footerNote: 140,
  logoUrl: 600_000,
  panelImageUrl: 600_000,
} as const;

/** The bundled mascot picture shown on the login panel by default. */
export const MASCOT_IMAGE_PATH = '/images/slsu-mascots.png';

/** The picture URL to draw in the panel, or '' for none. */
export const panelImageSource = (settings: Pick<LoginPageSettings, 'panelImage' | 'panelImageUrl'>): string =>
  settings.panelImage === 'mascots' ? MASCOT_IMAGE_PATH : settings.panelImage === 'custom' ? settings.panelImageUrl : '';

export const LOGO_PIXELS: Record<LoginPageSettings['logoSize'], number> = { sm: 48, md: 64, lg: 88, xl: 112 };

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

const text = (value: unknown, max: number, fallback: string): string => {
  if (typeof value !== 'string') return fallback;
  // Drop control characters, collapse nothing else, and cap the length.
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
};

const bool = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);

export const isHexColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value.trim());

const color = (value: unknown, fallback: string): string => (isHexColor(value) ? value.trim() : fallback);

/** Only images that are safe to show in an <img>: bundled paths, https URLs, or small base64 image data. */
export const isSafeLogoUrl = (value: unknown, maxLength: number = LOGIN_LIMITS.logoUrl): value is string => {
  if (typeof value !== 'string') return false;
  if (value === '') return true;
  if (value.length > maxLength) return false;
  if (/^\/(?!\/)[\w\-./]+$/.test(value)) return true;
  if (/^https:\/\/[^\s"'<>]+$/i.test(value) && value.length <= 2000) return true;
  return /^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(value);
};

/**
 * Settings saved before the current design (no layoutVersion) get the new look: the page's own navy colors, a left-aligned
 * panel and the standard logo frame. Words, uploaded logos, layout and show/hide choices are kept. Saving from the editor stamps version 2,
 * after which an administrator's own choices are never touched again.
 */
export const upgradeLoginPage = (input: unknown): unknown => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
  const src = input as Record<string, unknown>;
  if (Object.keys(src).length === 0 || src.layoutVersion === LOGIN_LAYOUT_VERSION) return input;
  return {
    ...src,
    layoutVersion: LOGIN_LAYOUT_VERSION,
    useThemeColors: false,
    logoAlign: 'left',
    logoShape: DEFAULT_LOGIN_PAGE.logoShape,
    logoTile: DEFAULT_LOGIN_PAGE.logoTile,
  };
};

/** Turns anything (saved data, a request body, a draft) into a complete, safe settings object. */
export const sanitizeLoginPage = (input: unknown): LoginPageSettings => {
  const d = DEFAULT_LOGIN_PAGE;
  const src = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};

  const rawFeatures = Array.isArray(src.features) ? src.features : d.features;
  const features = rawFeatures
    .map(item => text(item, LOGIN_LIMITS.feature, ''))
    .filter(Boolean)
    .slice(0, LOGIN_LIMITS.features);

  const logoUrl = isSafeLogoUrl(src.logoUrl) ? src.logoUrl : '';
  const panelImageUrl = isSafeLogoUrl(src.panelImageUrl, LOGIN_LIMITS.panelImageUrl) ? src.panelImageUrl : '';
  // A custom picture without an image falls back to the mascots instead of an empty panel.
  const requestedPanelImage = oneOf(src.panelImage, ['mascots', 'custom', 'none'] as const, d.panelImage);
  const panelImage = requestedPanelImage === 'custom' && !panelImageUrl ? 'mascots' : requestedPanelImage;
  // A custom logo without an image falls back to the university seal instead of a broken picture.
  const logoSource = logoUrl ? oneOf(src.logoSource, ['university', 'custom'] as const, d.logoSource) : 'university';

  return {
    layout: oneOf(src.layout, ['split', 'centered'] as const, d.layout),
    panelSide: oneOf(src.panelSide, ['left', 'right'] as const, d.panelSide),
    logoSource,
    logoUrl,
    logoPlacement: oneOf(src.logoPlacement, ['panel', 'form'] as const, d.logoPlacement),
    logoAlign: oneOf(src.logoAlign, ['left', 'center', 'right'] as const, d.logoAlign),
    logoSize: oneOf(src.logoSize, ['sm', 'md', 'lg', 'xl'] as const, d.logoSize),
    logoShape: oneOf(src.logoShape, ['none', 'rounded', 'circle'] as const, d.logoShape),
    logoTile: bool(src.logoTile, d.logoTile),
    panelImage,
    panelImageUrl,
    ...(src.layoutVersion === LOGIN_LAYOUT_VERSION ? { layoutVersion: LOGIN_LAYOUT_VERSION } : {}),
    orgName: text(src.orgName, LOGIN_LIMITS.orgName, d.orgName),
    headline: text(src.headline, LOGIN_LIMITS.headline, d.headline) || d.headline,
    description: text(src.description, LOGIN_LIMITS.description, d.description),
    features: Array.isArray(src.features) ? features : [...d.features],
    formTitle: text(src.formTitle, LOGIN_LIMITS.formTitle, d.formTitle) || d.formTitle,
    formSubtitle: text(src.formSubtitle, LOGIN_LIMITS.formSubtitle, d.formSubtitle),
    useThemeColors: bool(src.useThemeColors, d.useThemeColors),
    backgroundStyle: oneOf(src.backgroundStyle, ['gradient', 'solid'] as const, d.backgroundStyle),
    backgroundColor: color(src.backgroundColor, d.backgroundColor),
    backgroundColor2: color(src.backgroundColor2, d.backgroundColor2),
    textColor: color(src.textColor, d.textColor),
    showGoogleButton: bool(src.showGoogleButton, d.showGoogleButton),
    showPublicFormsLink: bool(src.showPublicFormsLink, d.showPublicFormsLink),
    showStatus: bool(src.showStatus, d.showStatus),
    footerNote: text(src.footerNote, LOGIN_LIMITS.footerNote, d.footerNote),
  };
};

const expandHex = (hex: string): [number, number, number] => {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map(ch => ch + ch).join('');
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};

const luminance = (hex: string): number => {
  const [r, g, b] = expandHex(hex).map(v => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast ratio between two hex colors (1 to 21). */
export const contrastRatio = (a: string, b: string): number => {
  if (!isHexColor(a) || !isHexColor(b)) return 1;
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
