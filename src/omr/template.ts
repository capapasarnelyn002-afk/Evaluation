/**
 * Paper template for scannable questionnaires.
 *
 * The layout is DERIVED from any evaluation form (no question ids are written here), so the printed sheet, the
 * answer positions and the recognition always agree. Every printed page carries four corner marks (for alignment and
 * perspective correction) and a small machine-readable strip that says which form and which page it is.
 * All positions are in millimetres on an A4 sheet (210 x 297).
 */
import type { EvaluationForm, FormQuestion } from '../types';

export const PAGE_W = 210;
export const PAGE_H = 297;
export const MARK_SIZE = 8;
/** Corner mark centres in order: top-left, top-right, bottom-right, bottom-left. */
export const MARKS = [{ x: 12, y: 12 }, { x: 198, y: 12 }, { x: 198, y: 285 }, { x: 12, y: 285 }] as const;
export const BARCODE = { x0: 45, y: 12, pitch: 4, size: 3, height: 5, bits: 32 } as const;
/** Layout 1 is the sheet printed before version numbers existed (2.5 mm bubble radius, no second strip). Layout 2 has 7.5 mm bubbles. */
export const LAYOUT_V1 = 1;
export const LAYOUT_V2 = 2;
export const LATEST_LAYOUT = LAYOUT_V2;
export const LEGACY_BUBBLE_R = 2.5;
export const BUBBLE_R = 3.75;

/**
 * Second strip, printed on layout 2 and later: layout version (4 bits), sheet serial (40 bits) and a 12-bit check.
 * Layout 1 sheets have nothing in this place, which is how the engine tells them apart.
 */
export const EXT_STRIP = { x0: 24, y: 19, pitch: 2.8, size: 2.2, height: 3.6, bits: 56 } as const;
const SERIAL_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const SERIAL_LENGTH = 8;

interface LayoutParams {
  r: number;
  scaleHeight: number; scaleCy: number; scaleLabelDy: number;
  choicePitch: number; choiceFirst: number; choiceTextX: number; choiceExtra: number;
  rubricCol: number; rubricRow: number; rubricFirst: number; rubricBase: number; rubricTail: number; rubricText: number;
  consentCy: number; consentEnsure: number; consentTextDy: number;
}
const LAYOUTS: Record<number, LayoutParams> = {
  [LAYOUT_V1]: { r: LEGACY_BUBBLE_R, scaleHeight: 13, scaleCy: 3, scaleLabelDy: 6.2, choicePitch: 6, choiceFirst: 3, choiceTextX: 12, choiceExtra: 2, rubricCol: 112, rubricRow: 7, rubricFirst: 11, rubricBase: 9, rubricTail: 2, rubricText: 55, consentCy: 3, consentEnsure: 14, consentTextDy: 1.2 },
  [LAYOUT_V2]: { r: BUBBLE_R, scaleHeight: 17, scaleCy: 5, scaleLabelDy: 7, choicePitch: 9.2, choiceFirst: 5, choiceTextX: 14, choiceExtra: 3, rubricCol: 92, rubricRow: 10, rubricFirst: 14, rubricBase: 10, rubricTail: 4, rubricText: 42, consentCy: 4.5, consentEnsure: 16, consentTextDy: 1.2 }
};
export const isKnownLayout = (version: number) => Object.prototype.hasOwnProperty.call(LAYOUTS, version);

export interface PaperOption { value: string | number; label: string; cx: number; cy: number; r: number; shape: 'circle' | 'square' }
export interface PaperItem {
  key: string;
  questionId: string;
  rowKey?: string;
  kind: 'single' | 'multi' | 'text' | 'consent';
  questionType: string;
  label: string;
  page: number;
  options?: PaperOption[];
  rect?: { x: number; y: number; w: number; h: number };
}
export type PaperDraw =
  | { page: number; type: 'text'; x: number; y: number; text: string; size: number; bold?: boolean; align?: 'left' | 'center' }
  | { page: number; type: 'box'; x: number; y: number; w: number; h: number };
export interface PaperTemplate {
  formId: string;
  formTitle: string;
  code: number;
  /** Which printed layout this is (1 = original small bubbles, 2 = large bubbles with a sheet serial). */
  layout: number;
  /** The serial printed on this sheet (layout 2 and later); empty for a generic template. */
  serial?: string;
  pages: number;
  items: PaperItem[];
  draw: PaperDraw[];
}

export function crc16(text: string): number {
  let crc = 0xffff;
  for (let i = 0; i < text.length; i++) {
    crc ^= text.charCodeAt(i) & 0xff;
    for (let b = 0; b < 8; b++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
    crc ^= (text.charCodeAt(i) >> 8) & 0xff;
  }
  return crc & 0xffff;
}

const checksum = (code: number, pageByte: number) => ((code >> 8) ^ (code & 0xff) ^ pageByte ^ 0xa5) & 0xff;

/** 32 cells: 16 form code, 4 page-1, 4 pages-1, 8 check. */
export function encodeBarcode(code: number, page: number, total: number): number[] {
  const pageByte = (((page - 1) & 15) << 4) | ((total - 1) & 15);
  const value = [code & 0xffff, pageByte, checksum(code, pageByte)];
  const bits: number[] = [];
  for (let i = 15; i >= 0; i--) bits.push((value[0] >> i) & 1);
  for (let i = 7; i >= 0; i--) bits.push((value[1] >> i) & 1);
  for (let i = 7; i >= 0; i--) bits.push((value[2] >> i) & 1);
  return bits;
}

export function decodeBarcode(bits: number[]): { code: number; page: number; total: number } | null {
  if (bits.length !== 32) return null;
  const read = (from: number, count: number) => bits.slice(from, from + count).reduce((value, bit) => (value << 1) | bit, 0);
  const code = read(0, 16);
  const pageByte = read(16, 8);
  if (read(24, 8) !== checksum(code, pageByte)) return null;
  return { code, page: (pageByte >> 4) + 1, total: (pageByte & 15) + 1 };
}

const extChecksum = (version: number, serial: string, code: number) => crc16(`${version}:${serial}:${code}`) & 0xfff;

/** A random sheet serial of 40 bits, written as 8 characters (no 0/O or 1/I confusion is possible inside the alphabet's own set). */
export function generateSerial(random: (count: number) => Uint8Array = count => globalThis.crypto.getRandomValues(new Uint8Array(count))): string {
  const bytes = random(SERIAL_LENGTH);
  return Array.from({ length: SERIAL_LENGTH }, (_, i) => SERIAL_ALPHABET[bytes[i] & 31]).join('');
}
export const isValidSerial = (serial: string) => new RegExp(`^[${SERIAL_ALPHABET}]{${SERIAL_LENGTH}}$`).test(serial);
/** "K7QXM2PD" -> "K7QX-M2PD", the form shown to people. */
export const formatSerial = (serial: string) => `${serial.slice(0, 4)}-${serial.slice(4)}`;
export const normalizeSerial = (text: string) => text.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');

export function encodeExtended(version: number, serial: string, code: number): number[] {
  const bits: number[] = [];
  for (let i = 3; i >= 0; i--) bits.push((version >> i) & 1);
  for (const ch of serial) { const v = SERIAL_ALPHABET.indexOf(ch); for (let i = 4; i >= 0; i--) bits.push((v >> i) & 1); }
  const check = extChecksum(version, serial, code);
  for (let i = 11; i >= 0; i--) bits.push((check >> i) & 1);
  return bits;
}

export function decodeExtended(bits: number[], code: number): { version: number; serial: string } | null {
  if (bits.length !== EXT_STRIP.bits) return null;
  const read = (from: number, count: number) => bits.slice(from, from + count).reduce((value, bit) => (value << 1) | bit, 0);
  const version = read(0, 4);
  if (!isKnownLayout(version) || version < LAYOUT_V2) return null;
  let serial = '';
  for (let i = 0; i < SERIAL_LENGTH; i++) serial += SERIAL_ALPHABET[read(4 + i * 5, 5)];
  if (read(44, 12) !== extChecksum(version, serial, code)) return null;
  return { version, serial };
}

const LEFT = 20;
const RIGHT = 190;
const TOP = 40;
const BOTTOM = 270;

const wrap = (text: string, max: number): string[] => {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if ((line + ' ' + word).trim().length > max && line) { lines.push(line); line = word; } else line = (line + ' ' + word).trim();
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
};

const SCALE_TYPES = ['rating_scale', 'star_rating', 'likert_scale', 'linear_scale'];
const TEXT_TYPES = ['short_text', 'paragraph', 'long_text', 'email', 'number', 'date', 'time'];

export function scaleValues(question: FormQuestion): number[] {
  const min = question.scaleMin ?? 1;
  const max = question.scaleMax ?? 5;
  return Array.from({ length: Math.max(0, max - min + 1) }, (_, index) => min + index);
}

export function isSupportedOnPaper(question: FormQuestion): boolean {
  return [...SCALE_TYPES, ...TEXT_TYPES, 'single_choice', 'dropdown', 'yes_no', 'multiple_choice', 'rubric_table', 'section_title', 'instructions'].includes(question.type);
}

export function buildTemplate(form: EvaluationForm, layout: number = LATEST_LAYOUT, serial?: string): PaperTemplate {
  const L = LAYOUTS[layout];
  if (!L) throw new Error(`Unknown sheet layout ${layout}.`);
  const items: PaperItem[] = [];
  const draw: PaperDraw[] = [];
  let page = 1;
  let y = TOP;
  const ensure = (height: number) => { if (y + height > BOTTOM) { page += 1; y = TOP; } };

  for (const section of form.sections || []) {
    ensure(14);
    draw.push({ page, type: 'text', x: LEFT, y: y + 4, text: section.title || '', size: 12, bold: true });
    y += 8;
    for (const question of section.questions || []) {
      if (!isSupportedOnPaper(question)) continue;
      const lines = wrap(`${question.label}${question.required ? ' *' : ''}`, 88);
      const labelHeight = lines.length * 4.6 + 1.5;
      if (question.type === 'section_title' || question.type === 'instructions') {
        ensure(labelHeight + 2);
        lines.forEach((text, index) => draw.push({ page, type: 'text', x: LEFT, y: y + 3.6 + index * 4.6, text, size: 9, bold: question.type === 'section_title' }));
        y += labelHeight + 2;
        continue;
      }
      const drawLabel = () => lines.forEach((text, index) => draw.push({ page, type: 'text', x: LEFT, y: y + 3.6 + index * 4.6, text, size: 10 }));

      if (SCALE_TYPES.includes(question.type)) {
        const values = scaleValues(question);
        const height = labelHeight + L.scaleHeight;
        ensure(height); drawLabel();
        const pitch = Math.min(34, (RIGHT - LEFT) / Math.max(values.length, 1));
        const options: PaperOption[] = values.map((value, index) => {
          const cx = LEFT + 8 + index * pitch;
          const cy = y + labelHeight + L.scaleCy;
          const label = question.type === 'likert_scale' && question.scaleLabels?.[index] ? question.scaleLabels[index] : String(value);
          draw.push({ page, type: 'text', x: cx, y: cy + L.scaleLabelDy, text: label.slice(0, Math.floor(pitch / 1.4)), size: 7, align: 'center' });
          return { value, label, cx, cy, r: L.r, shape: 'circle' };
        });
        items.push({ key: question.id, questionId: question.id, kind: 'single', questionType: question.type, label: question.label, page, options });
        y += height;
      } else if (['single_choice', 'dropdown', 'yes_no', 'multiple_choice'].includes(question.type)) {
        const labels = question.type === 'yes_no' ? ['Yes', 'No'] : (question.options || []);
        const multi = question.type === 'multiple_choice';
        const height = labelHeight + labels.length * L.choicePitch + L.choiceExtra;
        ensure(height); drawLabel();
        const options: PaperOption[] = labels.map((label, index) => {
          const cx = LEFT + 6;
          const cy = y + labelHeight + L.choiceFirst + index * L.choicePitch;
          draw.push({ page, type: 'text', x: LEFT + L.choiceTextX, y: cy + 1.2, text: String(label).slice(0, 80), size: 9 });
          return { value: label, label, cx, cy, r: L.r, shape: multi ? 'square' : 'circle' };
        });
        items.push({ key: question.id, questionId: question.id, kind: multi ? 'multi' : 'single', questionType: question.type, label: question.label, page, options });
        y += height;
      } else if (question.type === 'rubric_table') {
        const values = scaleValues(question);
        const criteria = question.criteria || [];
        const height = labelHeight + L.rubricBase + criteria.length * L.rubricRow + L.rubricTail;
        ensure(height); drawLabel();
        const colStart = L.rubricCol;
        const pitch = (RIGHT - colStart - 4) / Math.max(values.length, 1);
        values.forEach((value, index) => {
          const label = (question.options || [])[index] || String(value);
          draw.push({ page, type: 'text', x: colStart + 2 + index * pitch, y: y + labelHeight + 4, text: label.slice(0, Math.max(3, Math.floor(pitch / 1.3))), size: 6.5, align: 'center' });
        });
        criteria.forEach((criterion, row) => {
          const cy = y + labelHeight + L.rubricFirst + row * L.rubricRow;
          draw.push({ page, type: 'text', x: LEFT + 2, y: cy + 1.2, text: criterion.slice(0, L.rubricText), size: 8.5 });
          const options: PaperOption[] = values.map((value, index) => ({ value, label: String(value), cx: colStart + 2 + index * pitch, cy, r: L.r, shape: 'circle' }));
          items.push({ key: `${question.id}::${row}`, questionId: question.id, rowKey: criterion, kind: 'single', questionType: question.type, label: `${question.label} — ${criterion}`, page, options });
        });
        y += height;
      } else if (TEXT_TYPES.includes(question.type)) {
        const boxHeight = ['paragraph', 'long_text'].includes(question.type) ? 24 : 9;
        const height = labelHeight + boxHeight + 3;
        ensure(height); drawLabel();
        const rect = { x: LEFT, y: y + labelHeight + 1, w: RIGHT - LEFT, h: boxHeight };
        draw.push({ page, type: 'box', ...rect });
        items.push({ key: question.id, questionId: question.id, kind: 'text', questionType: question.type, label: question.label, page, rect });
        y += height;
      }
    }
    y += 2;
  }

  // General comments (the public form's free-text comment) and the consent tick.
  ensure(30);
  draw.push({ page, type: 'text', x: LEFT, y: y + 3.6, text: 'Comments and suggestions (optional)', size: 10 });
  const commentRect = { x: LEFT, y: y + 5, w: RIGHT - LEFT, h: 24 };
  draw.push({ page, type: 'box', ...commentRect });
  items.push({ key: '__comments__', questionId: '__comments__', kind: 'text', questionType: 'paragraph', label: 'Comments and suggestions', page, rect: commentRect });
  y += 33;
  ensure(L.consentEnsure);
  const consent: PaperOption = { value: 'yes', label: 'consent', cx: LEFT + 6, cy: y + L.consentCy, r: L.r, shape: 'square' };
  draw.push({ page, type: 'text', x: LEFT + L.choiceTextX, y: y + L.consentCy + L.consentTextDy - 3, text: 'I agree that my answers may be used to evaluate extension activities (Data Privacy Act of 2012, RA 10173).', size: 8 });
  items.push({ key: '__consent__', questionId: '__consent__', kind: 'consent', questionType: 'consent', label: 'Consent', page, options: [consent] });

  return { formId: form.id, formTitle: form.title, code: crc16(form.id), layout, serial: layout >= LAYOUT_V2 ? serial : undefined, pages: page, items, draw };
}
