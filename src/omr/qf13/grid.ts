/**
 * Finds the ruled rating table of the QF-EX13 form on an upright page picture: the five equal narrow columns (1 to 5) at the
 * right and every row between two horizontal rules. Nothing here depends on printed corner marks or on fixed positions, so a
 * different print scale or a photograph that is not perfectly straight still works.
 */
import { flattenLighting, otsuThreshold, type GrayImage } from '../engine';

export interface Grid {
  /** x of the six vertical rules that bound the five rating columns, left to right, at the middle of the table. */
  colX: number[];
  /** The same six rules for each row (they drift a little in a photograph that is not perfectly straight). */
  bandCols: number[][];
  /** y of the rules that bound each table row, top to bottom (rows + 1 values). */
  rowY: number[];
  /** x of the table's left edge. */
  left: number;
  /** Skew that was removed from the page, in degrees. */
  skewDeg: number;
}
export type GridFailure = 'no_table' | 'columns_not_found' | 'too_few_rows';
/**
 * `ink`: dark enough to be a ruled line (used to find the table). `firm`: dark like pen or print. `faint`: only lightly marked (pencil, a thin or
 * light stroke). The last two are what the cells are measured with.
 */
export interface GridResult { grid?: Grid; reason?: GridFailure; page: GrayImage; ink: Uint8Array; firm: Uint8Array; faint: Uint8Array }

/** Turns a page into black ink (1) and paper (0). Uneven lighting is evened out first. */
export function inkOf(img: GrayImage): { flat: GrayImage; ink: Uint8Array; firm: Uint8Array; faint: Uint8Array } {
  const flat = flattenLighting(img);
  const threshold = Math.min(185, Math.max(110, otsuThreshold(flat)));
  const ink = new Uint8Array(flat.data.length), firm = new Uint8Array(flat.data.length), faint = new Uint8Array(flat.data.length);
  for (let i = 0; i < ink.length; i++) {
    const v = flat.data[i];
    if (v < threshold) ink[i] = 1;
    if (v < FIRM) firm[i] = 1; else if (v < FAINT) faint[i] = 1;
  }
  return { flat, ink, firm, faint };
}

/** After the lighting is evened out, paper is about 235: pen and print are below FIRM, pencil and thin light strokes between FIRM and FAINT. */
const FIRM = 135, FAINT = 200;

/** How crooked the horizontal rules are (degrees, -3..3): the angle at which ink lines up into the sharpest rows. */
export function estimateSkew(ink: Uint8Array, width: number, height: number): number {
  const step = 2;
  const score = (deg: number) => {
    const slope = Math.tan((deg * Math.PI) / 180);
    const bins = new Float64Array(height + width + 8);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += step) {
      if (ink[y * width + x]) bins[Math.max(0, Math.round(y - x * slope) + 4 + Math.ceil(width * Math.abs(slope)))]++;
    }
    let total = 0;
    for (const v of bins) total += v * v;
    return total;
  };
  let best = 0, bestScore = score(0);
  for (let deg = -3; deg <= 3.001; deg += 0.25) { const s = score(deg); if (s > bestScore * 1.0005) { bestScore = s; best = deg; } }
  for (let deg = best - 0.2; deg <= best + 0.201; deg += 0.05) { const s = score(deg); if (s > bestScore) { bestScore = s; best = deg; } }
  return Math.round(best * 100) / 100;
}

/** Rotates a picture by a small angle about its centre (white outside). */
export function deskew(img: GrayImage, deg: number): GrayImage {
  if (Math.abs(deg) < 0.08) return img;
  const rad = (deg * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const cx = img.width / 2, cy = img.height / 2;
  const out = new Uint8ClampedArray(img.data.length);
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    // Output pixel (x,y) takes its value from where a line tilted by `deg` would have been.
    const dx = x - cx, dy = y - cy;
    const sx = cx + dx * cos - dy * sin, sy = cy + dx * sin + dy * cos;
    const x0 = Math.floor(sx), y0 = Math.floor(sy);
    if (x0 < 0 || y0 < 0 || x0 + 1 >= img.width || y0 + 1 >= img.height) { out[y * img.width + x] = 255; continue; }
    const tx = sx - x0, ty = sy - y0, i = y0 * img.width + x0;
    out[y * img.width + x] = (img.data[i] * (1 - tx) + img.data[i + 1] * tx) * (1 - ty) + (img.data[i + img.width] * (1 - tx) + img.data[i + img.width + 1] * tx) * ty;
  }
  return { width: img.width, height: img.height, data: out };
}

/** Longest run of ink in a line of pixels, bridging gaps of up to `gap` pixels. */
const longestRun = (get: (i: number) => number, length: number, gap: number): number => {
  let best = 0, start = -1, last = -1;
  for (let i = 0; i < length; i++) {
    if (!get(i)) continue;
    if (start < 0 || i - last > gap + 1) start = i;
    last = i;
    if (last - start + 1 > best) best = last - start + 1;
  }
  return best;
};

const centres = (flags: boolean[], maxThickness: number): number[] => {
  const out: number[] = [];
  for (let i = 0; i < flags.length; i++) {
    if (!flags[i]) continue;
    let j = i;
    while (j + 1 < flags.length && flags[j + 1]) j++;
    if (j - i + 1 <= maxThickness) out.push((i + j) / 2);
    i = j;
  }
  return out;
};

const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]; };

/** Looks for the table in this orientation. */
function locate(page: GrayImage, ink: Uint8Array): { grid?: Grid; reason?: GridFailure } {
  const { width: W, height: H } = page;
  // Horizontal rules: a long unbroken stretch of ink.
  const hRule = new Array<boolean>(H).fill(false);
  for (let y = 0; y < H; y++) hRule[y] = longestRun(x => ink[y * W + x], W, 4) >= W * 0.4;
  const lines = centres(hRule, 14);
  if (lines.length < 5) return { reason: 'no_table' };
  // Vertical rules inside every band between two neighbouring horizontal rules.
  type Band = { top: number; bottom: number; xs: number[] };
  const bands: Band[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    const top = lines[i], bottom = lines[i + 1], height = bottom - top;
    if (height < 14 || height > H * 0.12) { bands.push({ top, bottom, xs: [] }); continue; }
    const y0 = Math.ceil(top + 3), y1 = Math.floor(bottom - 3);
    const votes = new Array<boolean>(W).fill(false);
    const count = new Array<number>(W).fill(0);
    for (let x = 0; x < W; x++) { let c = 0; for (let y = y0; y <= y1; y++) c += ink[y * W + x]; count[x] = c; }
    const need = (y1 - y0 + 1) * 0.86;
    for (let x = 0; x < W; x++) votes[x] = Math.max(count[x], count[Math.max(0, x - 1)], count[Math.min(W - 1, x + 1)], count[Math.max(0, x - 2)], count[Math.min(W - 1, x + 2)]) >= need;
    // Rules hugging the very edge of the picture are the border of the straightened page, not the table.
    bands.push({ top, bottom, xs: centres(votes, 12).filter(x => x > W * 0.012 && x < W * 0.988) });
  }
  // The five rating columns: the last six vertical rules of the rows that show all their dividers, when they are equally spaced.
  // The six rules are searched from the right: five equal widths, with the much wider criteria column to their left.
  const sixOf = (xs: number[]): number[] | null => {
    for (let i = xs.length - 6; i >= 1; i--) {
      const six = xs.slice(i, i + 6), widths = six.slice(1).map((x, k) => x - six[k]), m = median(widths);
      if (m >= W * 0.02 && m <= W * 0.12 && m * 5 <= (six[5] - xs[0]) * 0.5 && widths.every(w => Math.abs(w - m) <= Math.max(4, m * 0.25))) return six;
    }
    return null;
  };
  const sixes = bands.map(band => (band.xs.length >= 7 ? sixOf(band.xs) : null));
  const good = sixes.map(six => !!six);
  const goodBands = bands.filter((_, i) => good[i]);
  if (goodBands.length < 3) return { reason: bands.some(band => band.xs.length >= 6) ? 'columns_not_found' : 'no_table' };
  // A photograph that is not perfectly straight shifts the rules a little from top to bottom; fit each of them as a straight line of y.
  const mid = (band: Band) => (band.top + band.bottom) / 2;
  const fit = (get: (band: Band) => number) => {
    const n = goodBands.length, ys = goodBands.map(mid), vs = goodBands.map(get);
    const my = ys.reduce((a, b) => a + b, 0) / n, mv = vs.reduce((a, b) => a + b, 0) / n;
    const sxx = ys.reduce((a, y) => a + (y - my) ** 2, 0), sxy = ys.reduce((a, y, i) => a + (y - my) * (vs[i] - mv), 0);
    const slope = sxx > 1e-6 ? sxy / sxx : 0;
    return (y: number) => mv + slope * (y - my);
  };
  const sixOfBand = new Map(bands.map((band, i) => [band, sixes[i]] as const));
  const lineOf = Array.from({ length: 6 }, (_, k) => fit(band => sixOfBand.get(band)![k]));
  const leftLine = fit(band => band.xs[0]);
  const tolerance = Math.max(6, W * 0.008);
  const near = (xs: number[], target: number) => xs.some(x => Math.abs(x - target) <= tolerance);
  // A table row is any band between two rules that has the table's own left and right edge. A heading row whose cells are merged shows only
  // those two edges; the page footer, the header rule and stray lines have neither.
  const inTable = bands.map(band => near(band.xs, leftLine(mid(band))) && near(band.xs, lineOf[5](mid(band))));
  // The table is a chain of such rows; a row or two whose rules are blurred in the middle of the chain still belongs to it.
  let bestStart = -1, bestEnd = -1, chainStart = -1, lastIn = -1;
  for (let i = 0; i < inTable.length; i++) {
    if (!inTable[i]) continue;
    if (chainStart < 0 || i - lastIn > 3) chainStart = i;
    lastIn = i;
    if (bestStart < 0 || lastIn - chainStart > bestEnd - bestStart) { bestStart = chainStart; bestEnd = lastIn; }
  }
  const bestLength = bestStart < 0 ? 0 : bestEnd - bestStart + 1;
  if (bestLength < 3) return { reason: 'too_few_rows' };
  const tableBands = bands.slice(bestStart, bestStart + bestLength);
  const bandCols = tableBands.map((band, i) => (good[bestStart + i] ? sixes[bestStart + i]! : lineOf.map(line => line(mid(band)))));
  const centre = (tableBands[0].top + tableBands[tableBands.length - 1].bottom) / 2;
  const rowY = [tableBands[0].top, ...tableBands.map(band => band.bottom)];
  return { grid: { colX: lineOf.map(line => line(centre)), bandCols, rowY, left: leftLine(centre), skewDeg: 0 } };
}

/** Finds the table on an upright page. The picture is tried as it is and turned half a turn. */
export function findGrid(page: GrayImage): GridResult & { turned: 0 | 180 } {
  let last: GridResult & { turned: 0 | 180 } = { reason: 'no_table', page, ink: new Uint8Array(0), faint: new Uint8Array(0), firm: new Uint8Array(0), turned: 0 };
  for (const turned of [0, 180] as const) {
    let candidate = page;
    if (turned === 180) {
      const data = new Uint8ClampedArray(page.data.length);
      for (let i = 0; i < data.length; i++) data[i] = page.data[data.length - 1 - i];
      candidate = { width: page.width, height: page.height, data };
    }
    const first = inkOf(candidate);
    const skew = estimateSkew(first.ink, candidate.width, candidate.height);
    const straight = Math.abs(skew) >= 0.08 ? deskew(candidate, skew) : candidate;
    const { ink, firm, faint } = Math.abs(skew) >= 0.08 ? inkOf(straight) : first;
    const found = locate(straight, ink);
    if (found.grid) return { grid: { ...found.grid, skewDeg: skew }, page: straight, ink, firm, faint, turned };
    last = { reason: found.reason, page: straight, ink, firm, faint, turned };
  }
  return last;
}
