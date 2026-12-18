/**
 * Finds the sheet of paper in a photograph and straightens it (perspective correction), without any printed corner marks.
 * Plain TypeScript on a grey-scale picture; no image library is needed.
 */
import { applyMatrix, solveHomography, type GrayImage, type Point } from '../engine';

export const PAGE_WIDTH = 1240;

export const resizeToWidth = (img: GrayImage, width: number): GrayImage => {
  if (img.width === width) return img;
  const height = Math.max(1, Math.round((img.height * width) / img.width));
  const out = new Uint8ClampedArray(width * height);
  const scale = img.width / width;
  for (let y = 0; y < height; y++) {
    const y0 = Math.min(img.height - 1, Math.floor(y * scale)), y1 = Math.min(img.height, Math.max(y0 + 1, Math.floor((y + 1) * scale)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.min(img.width - 1, Math.floor(x * scale)), x1 = Math.min(img.width, Math.max(x0 + 1, Math.floor((x + 1) * scale)));
      let sum = 0, count = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { sum += img.data[yy * img.width + xx]; count++; }
      out[y * width + x] = sum / count;
    }
  }
  return { width, height, data: out };
};

export function rotateGray(img: GrayImage, degrees: 0 | 90 | 180 | 270): GrayImage {
  if (degrees === 0) return img;
  const turned = degrees !== 180;
  const width = turned ? img.height : img.width, height = turned ? img.width : img.height;
  const out = new Uint8ClampedArray(width * height);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const v = img.data[y * img.width + x];
      if (degrees === 90) out[x * width + (img.height - 1 - y)] = v;
      else if (degrees === 180) out[(img.height - 1 - y) * width + (img.width - 1 - x)] = v;
      else out[(img.width - 1 - x) * width + y] = v;
    }
  }
  return { width, height, data: out };
}

/** The four corners of the paper (top-left, top-right, bottom-right, bottom-left of the picture), or null when no sheet stands out. */
export function findPaperQuad(img: GrayImage): { corners: Point[]; areaShare: number } | null {
  const scale = Math.max(1, Math.round(Math.max(img.width, img.height) / 300));
  const w = Math.floor(img.width / scale), h = Math.floor(img.height / scale);
  if (w < 20 || h < 20) return null;
  // Box-averaged small copy: text and thin lines melt away, the paper stays one bright area.
  const small = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) sum += img.data[(y * scale + dy) * img.width + x * scale + dx];
    small[y * w + x] = sum / (scale * scale);
  }
  // Otsu on the small copy.
  const histogram = new Array<number>(256).fill(0);
  for (const v of small) histogram[v]++;
  let sumAll = 0;
  for (let t = 0; t < 256; t++) sumAll += t * histogram[t];
  let weightB = 0, sumB = 0, best = -1, threshold = 128;
  for (let t = 0; t < 256; t++) {
    weightB += histogram[t];
    if (!weightB) continue;
    const weightF = w * h - weightB;
    if (!weightF) break;
    sumB += t * histogram[t];
    const between = weightB * weightF * (sumB / weightB - (sumAll - sumB) / weightF) ** 2;
    if (between > best) { best = between; threshold = t; }
  }
  const bright = new Uint8Array(w * h);
  for (let i = 0; i < bright.length; i++) bright[i] = small[i] > threshold ? 1 : 0;
  // Largest bright area (4-connected).
  const label = new Int32Array(w * h);
  let bestLabel = 0, bestSize = 0, next = 0;
  const stack: number[] = [];
  for (let start = 0; start < bright.length; start++) {
    if (!bright[start] || label[start]) continue;
    next++; let size = 0; stack.push(start); label[start] = next;
    while (stack.length) {
      const p = stack.pop()!; size++;
      const x = p % w, y = (p - x) / w;
      if (x > 0 && bright[p - 1] && !label[p - 1]) { label[p - 1] = next; stack.push(p - 1); }
      if (x < w - 1 && bright[p + 1] && !label[p + 1]) { label[p + 1] = next; stack.push(p + 1); }
      if (y > 0 && bright[p - w] && !label[p - w]) { label[p - w] = next; stack.push(p - w); }
      if (y < h - 1 && bright[p + w] && !label[p + w]) { label[p + w] = next; stack.push(p + w); }
    }
    if (size > bestSize) { bestSize = size; bestLabel = next; }
  }
  const areaShare = bestSize / (w * h);
  if (areaShare < 0.2) return null;
  let tl = { v: Infinity, x: 0, y: 0 }, br = { v: -Infinity, x: 0, y: 0 }, tr = { v: -Infinity, x: 0, y: 0 }, bl = { v: Infinity, x: 0, y: 0 };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (label[y * w + x] !== bestLabel) continue;
    if (x + y < tl.v) tl = { v: x + y, x, y };
    if (x + y > br.v) br = { v: x + y, x, y };
    if (x - y > tr.v) tr = { v: x - y, x, y };
    if (x - y < bl.v) bl = { v: x - y, x, y };
  }
  const grow = (p: { x: number; y: number }, dx: number, dy: number): Point => ({ x: Math.min(img.width - 1, Math.max(0, (p.x + 0.5 + dx * 0.5) * scale)), y: Math.min(img.height - 1, Math.max(0, (p.y + 0.5 + dy * 0.5) * scale)) });
  const corners = [grow(tl, -1, -1), grow(tr, 1, -1), grow(br, 1, 1), grow(bl, -1, 1)];
  const area = Math.abs(corners.reduce((sum, p, i) => { const q = corners[(i + 1) % 4]; return sum + (p.x * q.y - q.x * p.y); }, 0)) / 2;
  // Corners that fall on one line or a quadrilateral far smaller than the bright area mean the detection is not trustworthy.
  if (area < img.width * img.height * 0.15) return null;
  return { corners, areaShare };
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Straightens the paper inside `corners` into an upright page of the given width (height follows the paper's own proportions, never wider than A4 allows). */
export function warpPaper(img: GrayImage, corners: Point[], width = PAGE_WIDTH): GrayImage | null {
  let [a, b, c, d] = corners;
  // A paper lying on its side: turn the corner list so that the long edges become the vertical ones.
  const horizontal = (dist(a, b) + dist(d, c)) / 2, vertical = (dist(a, d) + dist(b, c)) / 2;
  if (horizontal > vertical * 1.05) [a, b, c, d] = [d, a, b, c];
  const w = (dist(a, b) + dist(d, c)) / 2, h = (dist(a, d) + dist(b, c)) / 2;
  const ratio = Math.min(1.6, Math.max(1.2, h / w));
  const height = Math.round(width * ratio);
  const H = solveHomography([{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }], [a, b, c, d]);
  if (!H) return null;
  const out = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = applyMatrix(H, x + 0.5, y + 0.5);
      const fx = p.x - 0.5, fy = p.y - 0.5;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      if (x0 < 0 || y0 < 0 || x0 + 1 >= img.width || y0 + 1 >= img.height) { out[y * width + x] = 255; continue; }
      const tx = fx - x0, ty = fy - y0, i = y0 * img.width + x0;
      out[y * width + x] = (img.data[i] * (1 - tx) + img.data[i + 1] * tx) * (1 - ty) + (img.data[i + img.width] * (1 - tx) + img.data[i + img.width + 1] * tx) * ty;
    }
  }
  return { width, height, data: out };
}
