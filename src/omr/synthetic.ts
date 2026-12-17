/** Draws a fake "scan" of a template for tests: corner marks, form strip and filled bubbles. Not used by the app. */
import { BARCODE, EXT_STRIP, MARKS, MARK_SIZE, PAGE_H, PAGE_W, encodeBarcode, encodeExtended, type PaperTemplate } from './template';
import type { GrayImage } from './engine';

export interface RenderOptions {
  dpi?: number; degrees?: number; quarterTurns?: number; shift?: { x: number; y: number }; noise?: number; seed?: number;
  /** question/row key -> list of option indices to mark. */
  marks?: Record<string, number[]>;
  /** key -> 'fill' (default) | 'faint' | 'tick' */
  style?: Record<string, 'fill' | 'faint' | 'tick'>;
  /** Overrides the printed form code (to test unknown forms). */
  code?: number;
  omitMarks?: boolean;
  /** Overrides the printed sheet serial (layout 2 and later). */
  serial?: string;
  /** Leaves the second strip out or smudges it, to test damaged sheets. */
  extended?: 'omit' | 'smudge';
}

export function renderScan(template: PaperTemplate, page: number, options: RenderOptions = {}): GrayImage {
  const dpi = options.dpi ?? 100;
  const px = dpi / 25.4;
  const quarter = ((options.quarterTurns ?? 0) % 4 + 4) % 4;
  const turned = quarter % 2 === 1;
  const width = Math.round((turned ? PAGE_H : PAGE_W) * px) + 40;
  const height = Math.round((turned ? PAGE_W : PAGE_H) * px) + 40;
  const data = new Uint8ClampedArray(width * height).fill(235);
  const theta = ((options.degrees ?? 0) + quarter * 90) * Math.PI / 180;
  const cos = Math.cos(theta), sin = Math.sin(theta);
  const shift = options.shift ?? { x: 0, y: 0 };
  // mm on paper -> pixel
  const toPx = (x: number, y: number) => {
    const dx = x - PAGE_W / 2, dy = y - PAGE_H / 2;
    return { x: width / 2 + shift.x + (dx * cos - dy * sin) * px, y: height / 2 + shift.y + (dx * sin + dy * cos) * px };
  };
  const toMm = (X: number, Y: number) => {
    const dx = (X - width / 2 - shift.x) / px, dy = (Y - height / 2 - shift.y) / px;
    return { x: PAGE_W / 2 + dx * cos + dy * sin, y: PAGE_H / 2 - dx * sin + dy * cos };
  };
  const paint = (cx: number, cy: number, reach: number, inside: (mx: number, my: number) => boolean, value: number) => {
    const c = toPx(cx, cy), r = Math.ceil(reach * px * 1.5) + 2;
    for (let y = Math.max(0, Math.floor(c.y - r)); y < Math.min(height, Math.ceil(c.y + r)); y++) {
      for (let x = Math.max(0, Math.floor(c.x - r)); x < Math.min(width, Math.ceil(c.x + r)); x++) {
        const mm = toMm(x, y);
        if (inside(mm.x - cx, mm.y - cy)) data[y * width + x] = Math.min(data[y * width + x], value);
      }
    }
  };
  if (!options.omitMarks) for (const m of MARKS) paint(m.x, m.y, MARK_SIZE, (dx, dy) => Math.abs(dx) <= MARK_SIZE / 2 && Math.abs(dy) <= MARK_SIZE / 2, 20);
  const bits = encodeBarcode(options.code ?? template.code, page, template.pages);
  bits.forEach((bit, i) => {
    if (!bit) return;
    const cx = BARCODE.x0 + i * BARCODE.pitch + BARCODE.size / 2;
    paint(cx, BARCODE.y, BARCODE.height, (dx, dy) => Math.abs(dx) <= BARCODE.size / 2 && Math.abs(dy) <= BARCODE.height / 2, 20);
  });
  const serial = options.serial ?? template.serial;
  if (template.layout >= 2 && serial && options.extended !== 'omit') {
    const extBits = encodeExtended(template.layout, serial, options.code ?? template.code);
    if (options.extended === 'smudge') { extBits[10] ^= 1; extBits[30] ^= 1; }
    extBits.forEach((bit, i) => {
      if (!bit) return;
      const cx = EXT_STRIP.x0 + i * EXT_STRIP.pitch + EXT_STRIP.size / 2;
      paint(cx, EXT_STRIP.y, EXT_STRIP.height, (dx, dy) => Math.abs(dx) <= EXT_STRIP.size / 2 && Math.abs(dy) <= EXT_STRIP.height / 2, 20);
    });
  }
  for (const item of template.items.filter(entry => entry.page === page && entry.options)) {
    item.options!.forEach((option, index) => {
      const ring = option.shape === 'circle'
        ? (dx: number, dy: number) => { const d = Math.hypot(dx, dy); return d <= option.r && d >= option.r - 0.35; }
        : (dx: number, dy: number) => { const d = Math.max(Math.abs(dx), Math.abs(dy)); return d <= option.r && d >= option.r - 0.35; };
      paint(option.cx, option.cy, option.r, ring, 40);
      if (options.marks?.[item.key]?.includes(index)) {
        const style = options.style?.[item.key] ?? 'fill';
        const inside = style === 'fill' ? (dx: number, dy: number) => Math.hypot(dx, dy) <= option.r * 0.85
          : style === 'faint' ? (dx: number, dy: number) => Math.hypot(dx, dy) <= option.r * 0.85 && (Math.round(dx * 4) + Math.round(dy * 4)) % 5 === 0
          : (dx: number, dy: number) => Math.abs(dx - dy) < 0.3 && Math.abs(dx) < option.r;
        paint(option.cx, option.cy, option.r, inside, 60);
      }
    });
  }
  if (options.noise) {
    let seed = options.seed ?? 7;
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = Math.max(0, Math.min(255, data[i] + ((seed >>> 16) % (options.noise * 2 + 1)) - options.noise));
    }
  }
  return { width, height, data };
}
