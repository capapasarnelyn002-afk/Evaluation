/**
 * Test helpers: simulated photographs and pen marks. NOTHING here is a real photograph; results on these pictures say the reader
 * copes with the simulated conditions (tilt, perspective, shadow, darkness, blur, noise), not that it is accurate on real paper.
 */
import { applyMatrix, solveHomography, type GrayImage, type Point } from '../engine';
import { readQfPage } from './read';

export const makeRng = (seed: number) => {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const gauss = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  return { next, gauss };
};

export interface PhotoOptions {
  /** Rotation of the paper in degrees. */
  angle?: number;
  /** Keystone: how far the top edge is pulled in, as a share of the paper width. */
  keystone?: number;
  /** 1 = as scanned; 0.4 = a dark photograph. */
  brightness?: number;
  /** Darkening across the picture, 0..0.6. */
  shadow?: number;
  noise?: number;
  blur?: number;
  background?: number;
  outWidth?: number;
  seed?: number;
}

export function photograph(page: GrayImage, o: PhotoOptions = {}): GrayImage {
  const { angle = 0, keystone = 0, brightness = 1, shadow = 0, noise = 0, blur = 0, background = 70, seed = 1 } = o;
  // a paper turned on its side needs a wider picture to stay inside it
  const sideways = Math.abs(Math.sin((angle * Math.PI) / 180)) > 0.7;
  const outWidth = o.outWidth ?? (sideways ? 2200 : 1500);
  const rng = makeRng(seed);
  const outHeight = Math.round(outWidth * 1.4);
  const w = outWidth * 0.82, h = w * (page.height / page.width);
  const cx = outWidth / 2, cy = outHeight / 2, rad = (angle * Math.PI) / 180;
  const corner = (x: number, y: number): Point => {
    const k = keystone * w * (1 - (y + h / 2) / h);
    const px = (x < 0 ? x + k : x - k);
    return { x: cx + px * Math.cos(rad) - y * Math.sin(rad), y: cy + px * Math.sin(rad) + y * Math.cos(rad) };
  };
  const quad = [corner(-w / 2, -h / 2), corner(w / 2, -h / 2), corner(w / 2, h / 2), corner(-w / 2, h / 2)];
  const H = solveHomography(quad, [{ x: 0, y: 0 }, { x: page.width, y: 0 }, { x: page.width, y: page.height }, { x: 0, y: page.height }])!;
  let out = new Float32Array(outWidth * outHeight);
  for (let y = 0; y < outHeight; y++) for (let x = 0; x < outWidth; x++) {
    const p = applyMatrix(H, x + 0.5, y + 0.5);
    const fx = p.x - 0.5, fy = p.y - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy);
    let v = background + 12 * Math.sin(x / 37) * Math.cos(y / 53);
    if (x0 >= 0 && y0 >= 0 && x0 + 1 < page.width && y0 + 1 < page.height) {
      const tx = fx - x0, ty = fy - y0, i = y0 * page.width + x0;
      v = (page.data[i] * (1 - tx) + page.data[i + 1] * tx) * (1 - ty) + (page.data[i + page.width] * (1 - tx) + page.data[i + page.width + 1] * tx) * ty;
      v *= 0.97; // paper is never quite white
    }
    out[y * outWidth + x] = v * brightness * (1 - shadow * ((x / outWidth + y / outHeight) / 2));
  }
  for (let pass = 0; pass < Math.round(blur); pass++) {
    const next = new Float32Array(out.length);
    for (let y = 1; y < outHeight - 1; y++) for (let x = 1; x < outWidth - 1; x++) {
      const i = y * outWidth + x;
      next[i] = (out[i] * 4 + out[i - 1] + out[i + 1] + out[i - outWidth] + out[i + outWidth]) / 8;
    }
    out = next;
  }
  const data = new Uint8ClampedArray(out.length);
  for (let i = 0; i < data.length; i++) data[i] = out[i] + (noise ? rng.gauss() * noise : 0);
  return { width: outWidth, height: outHeight, data };
}

export type MarkKind = 'check' | 'slash' | 'cross' | 'speck';
export interface PenMark { band: number; column: number; kind: MarkKind; /** 0.5 = a faint, thin mark */ strength?: number }

const stroke = (img: GrayImage, a: Point, b: Point, thickness: number, value: number) => {
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2);
  for (let s = 0; s <= steps; s++) {
    const x = a.x + ((b.x - a.x) * s) / steps, y = a.y + ((b.y - a.y) * s) / steps;
    for (let dy = -thickness / 2; dy <= thickness / 2; dy++) for (let dx = -thickness / 2; dx <= thickness / 2; dx++) {
      const px = Math.round(x + dx), py = Math.round(y + dy);
      if (px >= 0 && py >= 0 && px < img.width && py < img.height) img.data[py * img.width + px] = Math.min(img.data[py * img.width + px], value);
    }
  }
};

/** Draws pen marks into the cells of a blank page of the form (the page is returned straightened, as the reader sees it). */
export function withPenMarks(blank: GrayImage, marks: PenMark[], seed = 5): GrayImage {
  const reading = readQfPage(blank);
  if (!reading.ok || !reading.grid || !reading.corrected) throw new Error('The blank page must be readable.');
  const { grid } = reading;
  const img = { width: reading.corrected.width, height: reading.corrected.height, data: new Uint8ClampedArray(reading.corrected.data) };
  const rng = makeRng(seed);
  for (const mark of marks) {
    const x0 = grid.colX[mark.column - 1], x1 = grid.colX[mark.column], y0 = grid.rowY[mark.band], y1 = grid.rowY[mark.band + 1];
    const w = x1 - x0, h = y1 - y0, j = () => (rng.next() - 0.5) * 3;
    const faint = (mark.strength ?? 1) < 1, thick = faint ? 2 : 3, value = faint ? 165 : 25;
    const cxm = (x0 + x1) / 2, cym = (y0 + y1) / 2, r = Math.min(w, h) * 0.32;
    if (mark.kind === 'check') {
      stroke(img, { x: cxm - r + j(), y: cym + j() }, { x: cxm - r * 0.3, y: cym + r }, thick, value);
      stroke(img, { x: cxm - r * 0.3, y: cym + r }, { x: cxm + r * 1.1 + j(), y: cym - r }, thick, value);
    } else if (mark.kind === 'slash') stroke(img, { x: cxm - r * 0.6 + j(), y: cym + r }, { x: cxm + r * 0.6 + j(), y: cym - r }, thick, value);
    else if (mark.kind === 'cross') {
      stroke(img, { x: cxm - r, y: cym - r }, { x: cxm + r, y: cym + r }, thick, value);
      stroke(img, { x: cxm + r, y: cym - r }, { x: cxm - r, y: cym + r }, thick, value);
    } else stroke(img, { x: cxm + j(), y: cym }, { x: cxm + 2 + j(), y: cym + 1 }, 2, 60);
  }
  return img;
}
