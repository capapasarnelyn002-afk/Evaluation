import type { GrayImage } from '../engine';
import type { Grid } from './grid';
import { PAGE_WIDTH, findPaperQuad, resizeToWidth } from './paper';

/**
 * Straightens a photographed page by the printed table itself, for pictures in which the paper edges are not all in view or the
 * perspective is strong. The rules of the table are found as straight lines (they may be tilted up to about 20 degrees), the point
 * where each row rule meets each column rule is a corner of a cell, and the page is redrawn so that every cell is a rectangle.
 * Nothing about the sheet's outline is needed.
 */

interface Line { k: number; rho: number; votes: number }

/** Lines v = rho + k * (u - uc) through the dark points, found with a Hough vote. Strongest first. */
function houghLines(us: Int32Array, vs: Int32Array, uc: number, vSize: number, slope: number, minVotes: number, limit: number): Line[] {
  const step = 0.005, kn = Math.round((2 * slope) / step) + 1;
  const pad = Math.ceil(slope * uc * 2) + 4, size = vSize + 2 * pad;
  const votes = new Uint16Array(kn * size);
  for (let p = 0; p < us.length; p++) {
    const du = us[p] - uc, v = vs[p];
    for (let a = 0; a < kn; a++) {
      const k = -slope + a * step;
      const rho = Math.round(v - k * du) + pad;
      if (rho >= 0 && rho < size) votes[a * size + rho]++;
    }
  }
  // Add the neighbouring bins so a rule a pixel or two thick counts once, as a whole.
  const sum = new Uint16Array(votes.length);
  for (let a = 0; a < kn; a++) for (let r = 1; r < size - 1; r++) sum[a * size + r] = votes[a * size + r - 1] + votes[a * size + r] + votes[a * size + r + 1];
  const found: Line[] = [];
  for (let n = 0; n < limit; n++) {
    let best = 0, bestIndex = -1;
    for (let i = 0; i < sum.length; i++) if (sum[i] > best) { best = sum[i]; bestIndex = i; }
    if (best < minVotes) break;
    const a = Math.floor(bestIndex / size), r = bestIndex % size;
    found.push({ k: -slope + a * step, rho: r - pad, votes: best });
    // Remove the neighbourhood: nearby offsets and slopes are the same rule.
    for (let da = -16; da <= 16; da++) {
      const aa = a + da;
      if (aa < 0 || aa >= kn) continue;
      for (let dr = -7; dr <= 7; dr++) { const rr = r + dr; if (rr >= 0 && rr < size) sum[aa * size + rr] = 0; }
    }
  }
  return found;
}

const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]; };

/** Dark means darker than the neighbourhood: a thin printed rule on paper that is lit unevenly still counts. */
function darkPoints(img: GrayImage, inside: (x: number, y: number) => boolean): { xs: Int32Array; ys: Int32Array; dark: Uint8Array } {
  const { width: W, height: H, data } = img;
  const integral = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) { row += data[y * W + x]; integral[(y + 1) * (W + 1) + x + 1] = integral[y * (W + 1) + x + 1] + row; }
  }
  const radius = Math.max(8, Math.round(W / 70));
  const dark = new Uint8Array(W * H), xs: number[] = [], ys: number[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = Math.max(0, x - radius), x1 = Math.min(W, x + radius + 1), y0 = Math.max(0, y - radius), y1 = Math.min(H, y + radius + 1);
    const mean = (integral[y1 * (W + 1) + x1] - integral[y0 * (W + 1) + x1] - integral[y1 * (W + 1) + x0] + integral[y0 * (W + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    if (data[y * W + x] < mean * 0.88 - 3 && data[y * W + x] < 205 && inside(x, y)) { dark[y * W + x] = 1; xs.push(x); ys.push(y); }
  }
  return { xs: Int32Array.from(xs), ys: Int32Array.from(ys), dark };
}

/** Where the horizontal rule h (y = rho + k (x - cx)) meets the vertical rule v (x = rho + k (y - cy)). */
const meet = (h: Line, v: Line, cx: number, cy: number) => {
  const y = (h.rho + h.k * (v.rho - v.k * cy - cx)) / (1 - h.k * v.k);
  return { x: v.rho + v.k * (y - cy), y };
};

const darkPointsOf = (img: GrayImage) => darkPoints(img, () => true);

export function straightenByTable(source: GrayImage): { page: GrayImage; grid: Grid } | null {
  const img = source.width > 1000 ? resizeToWidth(source, 1000) : source;
  const { width: W, height: H, data } = img;
  if (W < 300 || H < 300) return null;
  // Keep to the paper when it can be found: wood, mats and hands around it make straight edges of their own.
  const quad = findPaperQuad(img);
  const inside = (x: number, y: number) => {
    if (!quad) return true;
    const c = quad.corners, mx = c.reduce((a, p) => a + p.x, 0) / 4, my = c.reduce((a, p) => a + p.y, 0) / 4;
    let sign = 0;
    for (let n = 0; n < 4; n++) {
      const a = c[n], b = c[(n + 1) % 4];
      // Push every side outwards by 4% of the picture so the paper's own border rules stay inside.
      const nx = b.y - a.y, ny = a.x - b.x, len = Math.hypot(nx, ny) || 1;
      const side = ((x - a.x) * nx + (y - a.y) * ny) / len, ref = ((mx - a.x) * nx + (my - a.y) * ny) / len;
      const dir = ref >= 0 ? 1 : -1;
      if (side * dir < -W * 0.04) return false;
      sign++;
    }
    return sign === 4;
  };
  const { xs, ys, dark } = darkPoints(img, inside);
  if (xs.length < 500) return null;
  const cx = W / 2, cy = H / 2;
  const verticals = houghLines(ys, xs, cy, W, 0.3, Math.max(40, H * 0.14), 60);
  const horizontals = houghLines(xs, ys, cx, H, 0.3, Math.max(60, W * 0.16), 80);
  if (verticals.length < 7 || horizontals.length < 6) return null;
  const xAt = (line: Line, y: number) => line.rho + line.k * (y - cy);
  const yAt = (line: Line, x: number) => line.rho + line.k * (x - cx);
  // The five rating columns: six rules about the same width apart and about parallel, the criteria column wide to their left.
  const byX = [...verticals].sort((a, b) => xAt(a, cy) - xAt(b, cy));
  let six: Line[] | null = null, left: Line | null = null;
  for (let i = byX.length - 6; i >= 0 && !six; i--) {
    const group = byX.slice(i, i + 6), pos = group.map(line => xAt(line, cy));
    const widths = pos.slice(1).map((x, n) => x - pos[n]), m = median(widths);
    if (m < W * 0.025 || m > W * 0.16) continue;
    if (!widths.every(w => Math.abs(w - m) <= m * 0.3)) continue;
    if (Math.max(...group.map(line => line.k)) - Math.min(...group.map(line => line.k)) > 0.09) continue;
    const candidates = byX.slice(0, i).filter(line => { const gap = pos[0] - xAt(line, cy); return gap >= m * 5 && gap <= m * 16 && Math.abs(line.k - group[0].k) < 0.09; });
    if (!candidates.length) continue;
    six = group; left = candidates.sort((a, b) => b.votes - a.votes)[0];
  }
  if (!six || !left) return null;
  const vlines = [left, ...six];
  // Row rules: long horizontal lines that run the whole way from the table's left edge to its right edge.
  const slopeOfRows = median(horizontals.slice(0, 12).map(line => line.k));
  const rules: Line[] = [];
  const mid = (line: Line) => yAt(line, cx);
  for (const line of horizontals) {
    if (Math.abs(line.k - slopeOfRows) > 0.07) continue;
    const a = meet(line, vlines[0], cx, cy), b = meet(line, vlines[6], cx, cy);
    if (a.y < 0 || a.y >= H || b.y < 0 || b.y >= H) continue;
    let hit = 0, total = 0;
    const steps = Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 3);
    for (let s = 0; s <= steps; s++) {
      const x = Math.round(a.x + ((b.x - a.x) * s) / steps), y = Math.round(a.y + ((b.y - a.y) * s) / steps);
      total++;
      let any = false;
      for (let dy = -3; dy <= 3 && !any; dy++) { const yy = y + dy; if (x >= 0 && x < W && yy >= 0 && yy < H && dark[yy * W + x]) any = true; }
      if (any) hit++;
    }
      if (total > 0 && hit / total >= 0.74) rules.push(line);
  }
  rules.sort((a, b) => mid(a) - mid(b));
  const unique: Line[] = [];
  for (const line of rules) if (!unique.length || mid(line) - mid(unique[unique.length - 1]) > 9) unique.push(line);
  if (unique.length < 6) return null;
  // Corners of every cell, in the picture.
  const rows = unique.length, P = unique.map(h => vlines.map(v => meet(h, v, cx, cy)));
  // Size of the straightened table: average widths and heights as seen in the picture.
  const colW = Array.from({ length: 6 }, (_, j) => P.reduce((sum, row) => sum + Math.hypot(row[j + 1].x - row[j].x, row[j + 1].y - row[j].y), 0) / rows);
  const rowH = Array.from({ length: rows - 1 }, (_, i) => vlines.reduce((sum, _v, j) => sum + Math.hypot(P[i + 1][j].x - P[i][j].x, P[i + 1][j].y - P[i][j].y), 0) / 7);
  const scale = (PAGE_WIDTH - 120) / colW.reduce((a, b) => a + b, 0);
  const X = [60]; for (const w of colW) X.push(X[X.length - 1] + w * scale);
  const Y = [60]; for (const h of rowH) Y.push(Y[Y.length - 1] + h * scale);
  const outW = PAGE_WIDTH, outH = Math.round(Y[Y.length - 1] + 60);
  if (outH < 200 || outH > outW * 3) return null;
  const out = new Uint8ClampedArray(outW * outH).fill(255);
  const sample = (x: number, y: number) => {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 + 1 >= W || y0 + 1 >= H) return 255;
    const tx = x - x0, ty = y - y0, i = y0 * W + x0;
    return (data[i] * (1 - tx) + data[i + 1] * tx) * (1 - ty) + (data[i + W] * (1 - tx) + data[i + W + 1] * tx) * ty;
  };
  let j = 0, i = 0;
  for (let y = Math.ceil(Y[0]); y < Y[Y.length - 1]; y++) {
    while (i + 1 < rows - 1 && y >= Y[i + 1]) i++;
    const t = (y - Y[i]) / (Y[i + 1] - Y[i]);
    j = 0;
    for (let x = Math.ceil(X[0]); x < X[X.length - 1]; x++) {
      while (j + 1 < 6 && x >= X[j + 1]) j++;
      const s = (x - X[j]) / (X[j + 1] - X[j]);
      const top = { x: P[i][j].x + (P[i][j + 1].x - P[i][j].x) * s, y: P[i][j].y + (P[i][j + 1].y - P[i][j].y) * s };
      const bottom = { x: P[i + 1][j].x + (P[i + 1][j + 1].x - P[i + 1][j].x) * s, y: P[i + 1][j].y + (P[i + 1][j + 1].y - P[i + 1][j].y) * s };
      out[y * outW + x] = sample(top.x + (bottom.x - top.x) * t, top.y + (bottom.y - top.y) * t);
    }
  }
  const page: GrayImage = { width: outW, height: outH, data: out };
  // Second pass on the straightened page, where every rule is horizontal: the row rules are the rows that are dark across the rating
  // columns (a hand-drawn tick is never that long), and the table is the stretch of them that has the column rules between them.
  const { dark: darkOut } = darkPointsOf(page);
  const innerLeft = Math.ceil(X[1]) + 4, right = Math.floor(X[6]) - 4;
  const profile = new Float64Array(outH);
  for (let y = 2; y < outH - 2; y++) { let c = 0; for (let x = innerLeft; x < right; x++) if (darkOut[(y - 2) * outW + x] || darkOut[(y - 1) * outW + x] || darkOut[y * outW + x] || darkOut[(y + 1) * outW + x] || darkOut[(y + 2) * outW + x]) c++; profile[y] = c / (right - innerLeft); }
  const smooth = (y: number) => profile[y];
  const peaks: number[] = [];
  for (let y = 2; y < outH - 2; ) {
    if (smooth(y) < 0.45) { y++; continue; }
    let end = y; while (end + 1 < outH && smooth(end + 1) >= 0.45) end++;
    if (end - y <= 9) peaks.push((y + end) / 2);
    y = end + 1;
  }
  const columnRule = (x: number, y0: number, y1: number) => {
    let c = 0, n = 0;
    for (let y = Math.ceil(y0 + 3); y <= y1 - 3; y++) { n++; let any = false; for (let dx = -4; dx <= 4 && !any; dx++) if (darkOut[y * outW + Math.round(x) + dx]) any = true; if (any) c++; }
    return n > 0 ? c / n : 0;
  };
  const valid = peaks.slice(1).map((bottom, n) => {
    const top = peaks[n];
    if (bottom - top < 10) return false;
    return X.slice(1).filter(x => columnRule(x, top, bottom) >= 0.5).length >= 4;
  });
  // The table is a chain of such bands; a heading row without column rules, or one blurred band, may interrupt it for a band or two.
  let bestStart = -1, bestLength = 0, chainStart = -1, lastValid = -1;
  for (let n = 0; n < valid.length; n++) {
    if (!valid[n]) continue;
    if (chainStart < 0 || n - lastValid > 3) chainStart = n;
    lastValid = n;
    if (lastValid - chainStart + 1 > bestLength) { bestStart = chainStart; bestLength = lastValid - chainStart + 1; }
  }
  if (bestLength < 3) return null;
  const rowY = peaks.slice(bestStart, bestStart + bestLength + 1);
  const cols = X.slice(1);
  return { page, grid: { colX: cols, bandCols: rowY.slice(1).map(() => cols), rowY, left: X[0], skewDeg: 0 } };
}
