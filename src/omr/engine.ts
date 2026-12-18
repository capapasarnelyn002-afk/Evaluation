/**
 * Optical mark recognition (OMR) for the scannable questionnaires made by `template.ts`.
 *
 * Pure TypeScript with no browser APIs, so it runs in a Web Worker and in unit tests. Steps:
 *   1. threshold the scan (Otsu), 2. find the four corner marks, 3. work out the sheet's rotation, tilt and
 *   perspective (a homography from millimetres on the paper to pixels in the scan), 4. read the form/page strip,
 *   5. measure how filled each answer bubble is and decide: marked, blank, multiple, or uncertain.
 * Nothing here is a statement about accuracy on real scans: it must be checked with real scanner output.
 */
import { BARCODE, EXT_STRIP, LAYOUT_V1, MARKS, decodeBarcode, decodeExtended, isKnownLayout, type PaperItem, type PaperOption, type PaperTemplate } from './template';

export interface GrayImage { width: number; height: number; data: Uint8ClampedArray | Uint8Array }
export type Matrix = number[];
export interface Point { x: number; y: number }

export const T_MARK = 0.22;
export const T_GRAY = 0.1;

export type ItemStatus = 'marked' | 'blank' | 'multiple' | 'uncertain';
export interface ItemReading { selected: number[]; status: ItemStatus; confidence: number; ratios: number[] }
export interface PageReading {
  ok: boolean;
  reason?: 'marks_not_found' | 'orientation_unknown' | 'unknown_form' | 'layout_unreadable';
  code?: number;
  page?: number;
  total?: number;
  /** Printed layout the page was read with (1 = original small bubbles). */
  layout?: number;
  /** The sheet serial printed on the page, or null on sheets printed before serials existed. */
  serial?: string | null;
  template?: PaperTemplate;
  H?: Matrix;
  baseline: number;
  forcedByReviewer?: boolean;
  items: Record<string, ItemReading>;
}

/**
 * Evens out the lighting of a photographed page: each part of the picture is divided by the paper brightness around it
 * (a high percentile of its block, smoothed between blocks), so a shadow or a bright window no longer looks like ink.
 * A flat scan comes out almost unchanged.
 */
export function flattenLighting(img: GrayImage): GrayImage {
  const cells = 16, bw = Math.ceil(img.width / cells), bh = Math.ceil(img.height / cells);
  const background = new Float32Array(cells * cells);
  const histogram = new Uint32Array(256);
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      histogram.fill(0);
      let count = 0;
      for (let y = cy * bh; y < Math.min(img.height, (cy + 1) * bh); y += 2) {
        for (let x = cx * bw; x < Math.min(img.width, (cx + 1) * bw); x += 2) { histogram[img.data[y * img.width + x]]++; count++; }
      }
      let seen = 0, level = 255;
      for (let v = 0; v < 256; v++) { seen += histogram[v]; if (seen >= count * 0.85) { level = v; break; } }
      background[cy * cells + cx] = Math.max(60, level);
    }
  }
  const out = new Uint8ClampedArray(img.data.length);
  for (let y = 0; y < img.height; y++) {
    const fy = Math.min(cells - 1, Math.max(0, (y + 0.5) / bh - 0.5)), y0 = Math.floor(fy), y1 = Math.min(cells - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < img.width; x++) {
      const fx = Math.min(cells - 1, Math.max(0, (x + 0.5) / bw - 0.5)), x0 = Math.floor(fx), x1 = Math.min(cells - 1, x0 + 1), tx = fx - x0;
      const top = background[y0 * cells + x0] * (1 - tx) + background[y0 * cells + x1] * tx;
      const bottom = background[y1 * cells + x0] * (1 - tx) + background[y1 * cells + x1] * tx;
      const level = top * (1 - ty) + bottom * ty;
      out[y * img.width + x] = Math.min(255, (img.data[y * img.width + x] * 235) / level);
    }
  }
  return { width: img.width, height: img.height, data: out };
}

export function otsuThreshold(img: GrayImage): number {
  const histogram = new Array<number>(256).fill(0);
  let total = 0;
  for (let i = 0; i < img.data.length; i += 3) { histogram[img.data[i]]++; total++; }
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * histogram[t];
  let sumB = 0, weightB = 0, best = 0, first = 128, last = 128;
  for (let t = 0; t < 256; t++) {
    weightB += histogram[t];
    if (!weightB) continue;
    const weightF = total - weightB;
    if (!weightF) break;
    sumB += t * histogram[t];
    const between = weightB * weightF * (sumB / weightB - (sum - sumB) / weightF) ** 2;
    if (between > best + 1e-6) { best = between; first = t; last = t; } else if (Math.abs(between - best) <= 1e-6 && between > 0) last = t;
  }
  return Math.round((first + last) / 2);
}

/** Solves for the 3x3 matrix that maps each `from` point to its `to` point (four pairs). */
export function solveHomography(from: Point[], to: Point[]): Matrix | null {
  const a: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i];
    const { x: u, y: v } = to[i];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let col = 0; col < 8; col++) {
    let pivot = col;
    for (let row = col + 1; row < 8; row++) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    if (Math.abs(a[pivot][col]) < 1e-9) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    for (let row = 0; row < 8; row++) {
      if (row === col) continue;
      const factor = a[row][col] / a[col][col];
      for (let k = col; k < 9; k++) a[row][k] -= factor * a[col][k];
    }
  }
  return [...Array.from({ length: 8 }, (_, i) => a[i][8] / a[i][i]), 1];
}

export const applyMatrix = (H: Matrix, x: number, y: number): Point => {
  const w = H[6] * x + H[7] * y + H[8];
  return { x: (H[0] * x + H[1] * y + H[2]) / w, y: (H[3] * x + H[4] * y + H[5]) / w };
};

/** The four corner marks in image space, clockwise from the top-left corner of the IMAGE, or null. */
export function findMarks(img: GrayImage, threshold: number): Point[] | null {
  const scale = Math.max(1, Math.floor(img.width / 700));
  const w = Math.floor(img.width / scale), h = Math.floor(img.height / scale);
  const dark = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) sum += img.data[(y * scale + dy) * img.width + x * scale + dx];
      dark[y * w + x] = sum / (scale * scale) < threshold ? 1 : 0;
    }
  }
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const candidates: Array<Point & { quadrant: number; corner: number }> = [];
  for (let start = 0; start < dark.length; start++) {
    if (!dark[start] || seen[start]) continue;
    let area = 0, minX = w, maxX = 0, minY = h, maxY = 0, sumX = 0, sumY = 0;
    stack.push(start); seen[start] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      const px = p % w, py = (p - px) / w;
      area++; sumX += px; sumY += py;
      if (px < minX) minX = px; if (px > maxX) maxX = px; if (py < minY) minY = py; if (py > maxY) maxY = py;
      if (px > 0 && dark[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
      if (px < w - 1 && dark[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
      if (py > 0 && dark[p - w] && !seen[p - w]) { seen[p - w] = 1; stack.push(p - w); }
      if (py < h - 1 && dark[p + w] && !seen[p + w]) { seen[p + w] = 1; stack.push(p + w); }
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1, longest = Math.max(bw, bh);
    const ratio = longest / Math.min(w, h); // relative to the short side, so a sideways or wide camera frame works too
    const side = Math.sqrt(area);
    if (ratio < 0.015 || ratio > 0.075) continue;
    if (Math.max(bw, bh) / Math.min(bw, bh) > 1.6) continue;
    if (area / (bw * bh) < 0.4 || longest > side * 1.6) continue;
    const cx = sumX / area, cy = sumY / area;
    const quadrant = (cy < h / 2 ? 0 : 3) + (cx < w / 2 ? 0 : 1); // 0 TL, 1 TR, 3 BL, 4 BR
    const cornerX = cx < w / 2 ? 0 : w, cornerY = cy < h / 2 ? 0 : h;
    candidates.push({ x: cx, y: cy, quadrant, corner: Math.hypot(cx - cornerX, cy - cornerY) });
  }
  const pick = (quadrant: number) => candidates.filter(c => c.quadrant === quadrant).sort((a, b) => a.corner - b.corner)[0];
  const marks = [pick(0), pick(1), pick(4), pick(3)];
  if (marks.some(mark => !mark)) return null;
  return marks.map(mark => ({ x: (mark.x + 0.5) * scale, y: (mark.y + 0.5) * scale }));
}

const grayAt = (img: GrayImage, x: number, y: number): number => {
  const ix = Math.round(x), iy = Math.round(y);
  if (ix < 0 || iy < 0 || ix >= img.width || iy >= img.height) return 255;
  return img.data[iy * img.width + ix];
};

function readBarcode(img: GrayImage, H: Matrix, threshold: number): number[] {
  const bits: number[] = [];
  for (let i = 0; i < BARCODE.bits; i++) {
    const cx = BARCODE.x0 + i * BARCODE.pitch + BARCODE.size / 2;
    let dark = 0, count = 0;
    for (const dx of [-0.7, 0, 0.7]) for (const dy of [-0.7, 0, 0.7]) {
      const p = applyMatrix(H, cx + dx, BARCODE.y + dy);
      count++; if (grayAt(img, p.x, p.y) < threshold) dark++;
    }
    bits.push(dark / count > 0.5 ? 1 : 0);
  }
  return bits;
}

/** Reads the second strip. `dark` counts the marked cells, so a damaged strip can be told from an empty one. */
function readExtended(img: GrayImage, H: Matrix, threshold: number): { bits: number[]; dark: number } {
  const bits: number[] = [];
  for (let i = 0; i < EXT_STRIP.bits; i++) {
    const cx = EXT_STRIP.x0 + i * EXT_STRIP.pitch + EXT_STRIP.size / 2;
    let dark = 0, count = 0;
    for (const dx of [-0.5, 0, 0.5]) for (const dy of [-0.8, 0, 0.8]) {
      const p = applyMatrix(H, cx + dx, EXT_STRIP.y + dy);
      count++; if (grayAt(img, p.x, p.y) < threshold) dark++;
    }
    bits.push(dark / count > 0.5 ? 1 : 0);
  }
  return { bits, dark: bits.reduce((a, b) => a + b, 0) };
}

/** Fraction of dark points inside the inner part of one answer bubble. */
export function fillRatio(img: GrayImage, H: Matrix, option: PaperOption, threshold: number): number {
  const reach = option.r * 0.6;
  let dark = 0, count = 0;
  for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) {
    const dx = (i / 5) * reach, dy = (j / 5) * reach;
    if (option.shape === 'circle' && dx * dx + dy * dy > reach * reach) continue;
    const p = applyMatrix(H, option.cx + dx, option.cy + dy);
    count++; if (grayAt(img, p.x, p.y) < threshold) dark++;
  }
  return count ? dark / count : 0;
}

const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/** Turns the bubble fill ratios of one question into a decision and a confidence from 0 to 1. */
export function decide(adjusted: number[], multi: boolean): ItemReading {
  const marked = adjusted.map((value, index) => (value >= T_MARK ? index : -1)).filter(index => index >= 0);
  const gray = adjusted.filter(value => value >= T_GRAY && value < T_MARK).length;
  if (multi) {
    if (marked.length === 0) return gray ? { selected: [], status: 'uncertain', confidence: 0.3, ratios: adjusted } : { selected: [], status: 'blank', confidence: 0.85, ratios: adjusted };
    const weakest = Math.min(...marked.map(index => adjusted[index]));
    const confidence = Math.max(0.4, Math.min(1, 0.55 + ((weakest - T_MARK) / (1 - T_MARK)) * 0.45)) - (gray ? 0.25 : 0);
    return { selected: marked, status: gray ? 'uncertain' : 'marked', confidence: Math.max(0.2, confidence), ratios: adjusted };
  }
  if (marked.length > 1) return { selected: marked, status: 'multiple', confidence: 0.2, ratios: adjusted };
  if (marked.length === 1) {
    const top = adjusted[marked[0]];
    const confidence = Math.max(0.4, Math.min(1, 0.55 + ((top - T_MARK) / (1 - T_MARK)) * 0.45)) - (gray ? 0.25 : 0);
    return { selected: marked, status: 'marked', confidence: Math.max(0.2, confidence), ratios: adjusted };
  }
  return gray ? { selected: [], status: 'uncertain', confidence: 0.3, ratios: adjusted } : { selected: [], status: 'blank', confidence: 0.85, ratios: adjusted };
}

function evaluatePage(img: GrayImage, H: Matrix, threshold: number, template: PaperTemplate, info: { code: number; page: number; total: number }, serial: string | null): PageReading {
  const pageItems = template.items.filter(item => item.page === info.page);
  const ratios = new Map<PaperItem, number[]>();
  const all: number[] = [];
  for (const item of pageItems) {
    if (!item.options) continue;
    const values = item.options.map(option => fillRatio(img, H, option, threshold));
    ratios.set(item, values); all.push(...values);
  }
  const baseline = all.length >= 8 ? median(all) : 0;
  const items: Record<string, ItemReading> = {};
  for (const [item, values] of ratios) items[item.key] = decide(values.map(value => Math.max(0, value - baseline)), item.kind === 'multi');
  return { ok: true, code: info.code, page: info.page, total: info.total, layout: template.layout, serial, H, baseline, items };
}

/**
 * Reads one scanned page. `lookup` returns the template for the form code and the layout version printed on the page.
 * The layout comes from the second strip; sheets without one (printed before version numbers) are read as layout 1.
 * A second strip that has marks but cannot be decoded is NOT treated as layout 1: the page goes to the reviewer instead. When the printed strip
 * cannot be read, `forced` (the form and page number chosen by the reviewer) is used and the sheet is assumed upright.
 */
export function readPage(img: GrayImage, lookup: (code: number, layout: number) => PaperTemplate | null, forced?: { template: PaperTemplate; page: number }): PageReading {
  const empty: PageReading = { ok: false, baseline: 0, items: {} };
  img = flattenLighting(img);
  const threshold = otsuThreshold(img);
  const found = findMarks(img, threshold);
  if (!found) return { ...empty, reason: 'marks_not_found' };

  for (let shift = 0; shift < 4; shift++) {
    const to = [0, 1, 2, 3].map(i => found[(i + shift) % 4]);
    const H = solveHomography(MARKS.map(mark => ({ x: mark.x, y: mark.y })), to);
    if (!H) continue;
    const info = decodeBarcode(readBarcode(img, H, threshold));
    if (!info) continue;
    const extended = readExtended(img, H, threshold);
    const decoded = decodeExtended(extended.bits, info.code);
    if (!decoded && extended.dark >= 3) return { ...empty, reason: 'layout_unreadable', code: info.code, page: info.page, total: info.total, H };
    const layout = decoded?.version ?? LAYOUT_V1;
    if (!isKnownLayout(layout)) return { ...empty, reason: 'layout_unreadable', code: info.code, page: info.page, total: info.total, H };
    const template = lookup(info.code, layout);
    if (!template) return { ...empty, reason: 'unknown_form', code: info.code, page: info.page, total: info.total, H };
    return { ...evaluatePage(img, H, threshold, template, info, decoded?.serial ?? null), template };
  }
  if (forced) {
    const H = solveHomography(MARKS.map(mark => ({ x: mark.x, y: mark.y })), found);
    if (H) return { ...evaluatePage(img, H, threshold, forced.template, { code: forced.template.code, page: forced.page, total: forced.template.pages }, null), template: forced.template, forcedByReviewer: true };
  }
  return { ...empty, reason: 'orientation_unknown' };
}
