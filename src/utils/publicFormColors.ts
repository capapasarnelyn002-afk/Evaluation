/**
 * Colors for the notices ("Instructions" boxes) and selected answer options on the public forms and surveys.
 * They are separate from the sidebar colors, so a dark sidebar never makes these unreadable.
 */
export const PUBLIC_FORM_COLOR_DEFAULTS = {
  noticeBgColor: '#EAF3FC',
  noticeTextColor: '#1E293B',
  noticeBorderColor: '#BFD7EE',
  choiceSelectedBgColor: '#EAF3FC',
  choiceSelectedTextColor: '#003366'
} as const;

export type PublicFormColorKey = keyof typeof PUBLIC_FORM_COLOR_DEFAULTS;
export const PUBLIC_FORM_COLOR_KEYS = Object.keys(PUBLIC_FORM_COLOR_DEFAULTS) as PublicFormColorKey[];

/** Reads #rgb or #rrggbb. Anything else (names, rgba) returns null so the caller falls back to a safe default. */
export const parseHex = (value: unknown): [number, number, number] | null => {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^#([\da-f]{3}|[\da-f]{6})$/i);
  if (!match) return null;
  const hex = match[1].length === 3 ? match[1].split('').map(char => char + char).join('') : match[1];
  return [0, 2, 4].map(index => parseInt(hex.slice(index, index + 2), 16)) as [number, number, number];
};

const luminance = ([r, g, b]: [number, number, number]) => {
  const channel = (value: number) => {
    const scaled = value / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};

/** WCAG contrast ratio between two colors, 1 to 21. Returns null when a color cannot be read. */
export const contrastRatio = (foreground: unknown, background: unknown): number | null => {
  const fg = parseHex(foreground);
  const bg = parseHex(background);
  if (!fg || !bg) return null;
  const [light, dark] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
};

/** The configured text color when it is readable on the background, otherwise black or white, whichever reads better. */
export const readableText = (text: unknown, background: unknown, fallbackText: string): string => {
  const configured = typeof text === 'string' ? text : fallbackText;
  const ratio = contrastRatio(configured, background);
  if (ratio !== null && ratio >= 4.5) return configured;
  if (parseHex(background) === null) return fallbackText;
  const onWhite = contrastRatio('#FFFFFF', background) ?? 0;
  const onBlack = contrastRatio('#0F172A', background) ?? 0;
  return onWhite >= onBlack ? '#FFFFFF' : '#0F172A';
};

/** The five values to apply as CSS variables for a theme, always readable. */
export const resolvePublicFormColors = (theme: Partial<Record<PublicFormColorKey, string>>) => {
  const pick = (key: PublicFormColorKey) => (parseHex(theme[key]) ? String(theme[key]) : PUBLIC_FORM_COLOR_DEFAULTS[key]);
  const noticeBg = pick('noticeBgColor');
  const selectedBg = pick('choiceSelectedBgColor');
  return {
    noticeBg,
    noticeText: readableText(theme.noticeTextColor, noticeBg, PUBLIC_FORM_COLOR_DEFAULTS.noticeTextColor),
    noticeBorder: pick('noticeBorderColor'),
    selectedBg,
    selectedText: readableText(theme.choiceSelectedTextColor, selectedBg, PUBLIC_FORM_COLOR_DEFAULTS.choiceSelectedTextColor)
  };
};
