/**
 * Live scanning helpers for Scan mode (camera): finding the answer sheet while the camera is pointed at it,
 * deciding when it is steady enough to take, and straightening ("flattening") the photo into a clean A4 page.
 *
 * Pure TypeScript with no browser APIs, so it is unit tested with synthetic camera frames. It reuses the same
 * corner-mark finder as the reader (`engine.ts`), so a page the camera screen accepts is one the reader can find.
 */
import { applyMatrix, findMarks, flattenLighting, otsuThreshold, solveHomography, type GrayImage, type Point } from './engine';
import { MARKS, PAGE_H, PAGE_W } from './template';

/** Size of the straightened page: A4 at about 150 dpi, enough for the smallest printed cell (2.2 mm ≈ 13 px). */
export const FLAT_WIDTH = 1240;
export const FLAT_HEIGHT = Math.round((FLAT_WIDTH * PAGE_H) / PAGE_W);

/** Distance between the corner-mark centres on the paper: 186 mm across, 273 mm down. */
const MARK_RATIO = (MARKS[1].x - MARKS[0].x) / (MARKS[3].y - MARKS[0].y);

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Checks that four corner points (clockwise from top-left) look like one sheet seen by a camera: a convex shape,
 * roughly the sheet's proportions (allowing for tilt), and large enough in the frame to be read.
 */
export function isPlausibleSheet(points: Point[], frameWidth: number, frameHeight: number): boolean {
  if (points.length !== 4) return false;
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = points[i], b = points[(i + 1) % 4], c = points[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) return false;
    const s = Math.sign(cross);
    if (sign && s !== sign) return false;
    sign = s;
  }
  const across = (distance(points[0], points[1]) + distance(points[3], points[2])) / 2;
  const down = (distance(points[0], points[3]) + distance(points[1], points[2])) / 2;
  const short = Math.min(across, down), long = Math.max(across, down);
  const ratio = short / long;
  if (ratio < MARK_RATIO * 0.72 || ratio > MARK_RATIO * 1.3) return false;
  // Opposite sides should be similar; a very uneven shape means the paper is held at a steep angle.
  const top = distance(points[0], points[1]), bottom = distance(points[3], points[2]);
  const left = distance(points[0], points[3]), right = distance(points[1], points[2]);
  if (Math.min(top, bottom) / Math.max(top, bottom) < 0.7 || Math.min(left, right) / Math.max(left, right) < 0.7) return false;
  return short >= Math.min(frameWidth, frameHeight) * 0.3;
}

/**
 * Finds the four printed corner squares in a (small) camera frame. Returns their centres clockwise from the
 * top-left corner of the frame, or null when the whole sheet is not in view.
 */
export function detectSheet(frame: GrayImage): Point[] | null {
  const flat = flattenLighting(frame);
  const marks = findMarks(flat, otsuThreshold(flat));
  if (!marks || !isPlausibleSheet(marks, frame.width, frame.height)) return null;
  return marks;
}

/**
 * True when the sheet has hardly moved between two looks (each corner within 1.2 % of the frame diagonal).
 */
export function isSteady(previous: Point[] | null, current: Point[] | null, frameWidth: number, frameHeight: number): boolean {
  if (!previous || !current) return false;
  const limit = Math.hypot(frameWidth, frameHeight) * 0.012;
  return current.every((point, index) => distance(point, previous[index]) <= limit);
}

/** True when the sheet in view has moved a lot since `taken` (a new page was put down, or the old one moved away). */
export function hasMovedOn(taken: Point[], current: Point[], frameWidth: number, frameHeight: number): boolean {
  const limit = Math.hypot(frameWidth, frameHeight) * 0.12;
  return current.some((point, index) => distance(point, taken[index]) > limit);
}

/**
 * Orders the corner points so the page comes out upright or upside down, never sideways: when the sheet lies
 * across the frame (its long side horizontal), the points are turned by one place. Upside-down pages are fine,
 * because the reader already handles them.
 */
export function portraitOrder(points: Point[]): Point[] {
  const across = (distance(points[0], points[1]) + distance(points[3], points[2])) / 2;
  const down = (distance(points[0], points[3]) + distance(points[1], points[2])) / 2;
  return across > down ? [points[3], points[0], points[1], points[2]] : points;
}

export interface RgbaImage { width: number; height: number; data: Uint8ClampedArray | Uint8Array }

/**
 * Straightens the sheet: maps every pixel of an upright A4 page back into the photo (perspective correction)
 * and samples it with bilinear interpolation. `points` are the corner-mark centres in the photo, clockwise from
 * top-left, at the photo's own size. Works on RGBA (4 channels) or gray (1 channel) pictures.
 */
export function warpToPage(source: RgbaImage, points: Point[], channels: 1 | 4 = 4, width = FLAT_WIDTH, height = FLAT_HEIGHT): RgbaImage | null {
  const ordered = portraitOrder(points);
  const scaleX = width / PAGE_W, scaleY = height / PAGE_H;
  const H = solveHomography(MARKS.map(mark => ({ x: mark.x * scaleX, y: mark.y * scaleY })), ordered);
  if (!H) return null;
  const out = new Uint8ClampedArray(width * height * channels);
  const { width: sw, height: sh, data } = source;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = applyMatrix(H, x + 0.5, y + 0.5);
      const fx = p.x - 0.5, fy = p.y - 0.5;
      const o = (y * width + x) * channels;
      if (!(fx >= 0 && fy >= 0 && fx < sw - 1 && fy < sh - 1)) {
        for (let c = 0; c < channels; c++) out[o + c] = c === 3 ? 255 : 245; // outside the photo: plain paper
        continue;
      }
      const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
      const i00 = (y0 * sw + x0) * channels, i10 = i00 + channels, i01 = i00 + sw * channels, i11 = i01 + channels;
      for (let c = 0; c < channels; c++) {
        const top = data[i00 + c] * (1 - tx) + data[i10 + c] * tx;
        const bottom = data[i01 + c] * (1 - tx) + data[i11 + c] * tx;
        out[o + c] = top * (1 - ty) + bottom * ty;
      }
    }
  }
  return { width, height, data: out };
}

/** Converts an RGBA picture to gray (same weights as the reader uses for files). */
export function rgbaToGray(image: RgbaImage): GrayImage {
  const data = new Uint8Array(image.width * image.height);
  for (let i = 0, j = 0; j < data.length; i += 4, j++) data[j] = (image.data[i] * 77 + image.data[i + 1] * 150 + image.data[i + 2] * 29) >> 8;
  return { width: image.width, height: image.height, data };
}
