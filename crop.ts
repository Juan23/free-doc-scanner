import { AlphaType, ColorType, ImageFormat, Skia, TileMode, type SkCanvas, type SkImage, type SkSurface } from '@shopify/react-native-skia';
import { File } from 'expo-file-system';

import { shrunkCopy } from './clean';
import { decodePage, readPage } from './scans';
import { readUpright, turnedImage } from './upright';

export type Point = { x: number; y: number };
/** Page corners in photo pixels: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Point, Point, Point, Point];
/** A photo's size and the corners of the page in it. */
export type FoundPage = { width: number; height: number; corners: Quad };

const whole = (w: number, h: number): Quad => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: h },
  { x: 0, y: h },
];

/** True when the corners go round the outline in order without crossing or folding in. */
export function isConvex(q: Quad): boolean {
  const turns = q.map((p, i) => {
    const a = q[(i + 1) % 4];
    const b = q[(i + 2) % 4];
    return (a.x - p.x) * (b.y - a.y) - (a.y - p.y) * (b.x - a.x);
  });
  return turns.every((t) => t > 0) || turns.every((t) => t < 0);
}

const SEARCH_LONG_SIDE = 300;
const MIN_EDGE = 24;
const THETA_BINS = 180;
const COS = new Float32Array(THETA_BINS);
const SIN = new Float32Array(THETA_BINS);
for (let t = 0; t < THETA_BINS; t++) {
  const rad = (t * Math.PI) / THETA_BINS;
  COS[t] = Math.cos(rad);
  SIN[t] = Math.sin(rad);
}

type Line = { theta: number; rho: number };

const area = (q: Quad) =>
  Math.abs(q.reduce((s, p, i) => s + p.x * q[(i + 1) % 4].y - q[(i + 1) % 4].x * p.y, 0)) / 2;

/** Sobel gradients of a 3x3-blurred luma copy, plus the gradient magnitude thinned to 1-px ridges. */
function edgeMap(rgba: Uint8Array, w: number, h: number) {
  const n = w * h;
  const luma = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    luma[i] = (rgba[i * 4] * 77 + rgba[i * 4 + 1] * 150 + rgba[i * 4 + 2] * 29) >> 8;
  }
  const blur = new Uint8Array(luma);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      blur[p] =
        (luma[p - w - 1] + 2 * luma[p - w] + luma[p - w + 1] +
          2 * luma[p - 1] + 4 * luma[p] + 2 * luma[p + 1] +
          luma[p + w - 1] + 2 * luma[p + w] + luma[p + w + 1]) >> 4;
    }
  }
  const gx = new Int16Array(n);
  const gy = new Int16Array(n);
  const mag = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      const dx =
        blur[p - w + 1] + 2 * blur[p + 1] + blur[p + w + 1] -
        (blur[p - w - 1] + 2 * blur[p - 1] + blur[p + w - 1]);
      const dy =
        blur[p + w - 1] + 2 * blur[p + w] + blur[p + w + 1] -
        (blur[p - w - 1] + 2 * blur[p - w] + blur[p - w + 1]);
      gx[p] = dx;
      gy[p] = dy;
      mag[p] = Math.hypot(dx, dy);
    }
  }
  // tan(67.5°): splits gradient directions into horizontal, vertical, and the two diagonals.
  const TAN_67_5 = 2.414;
  // Thin edges to 1-px ridges so broad glare gradients do not accumulate votes.
  const nms = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      const m = mag[p];
      if (m < MIN_EDGE) continue;
      const ax = Math.abs(gx[p]);
      const ay = Math.abs(gy[p]);
      let m1: number;
      let m2: number;
      if (ax > TAN_67_5 * ay) {
        m1 = mag[p - 1];
        m2 = mag[p + 1];
      } else if (ay > TAN_67_5 * ax) {
        m1 = mag[p - w];
        m2 = mag[p + w];
      } else if ((gx[p] > 0) === (gy[p] > 0)) {
        m1 = mag[p - w - 1];
        m2 = mag[p + w + 1];
      } else {
        m1 = mag[p - w + 1];
        m2 = mag[p + w - 1];
      }
      if (m >= m1 && m >= m2) nms[p] = m;
    }
  }
  return { gx, gy, nms };
}

const SECTOR_DEG = 6;
// Cap peaks per sector so dense text or ruled lines cannot crowd out perpendicular edges.
const MAX_LINES_PER_SECTOR = 2;
// Cap total Hough lines kept so the 4-line search stays bounded.
const MAX_HOUGH_LINES = 24;

/** Top straight lines found by oriented Hough voting on thinned edges, and every peak, strongest first. */
function houghLines(gx: Int16Array, gy: Int16Array, nms: Float32Array, w: number, h: number): { lines: Line[]; peaks: Line[] } {
  const maxRho = Math.ceil(Math.hypot(w, h));
  const numRho = maxRho * 2 + 1;
  const acc = new Float32Array(THETA_BINS * numRho);

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      if (nms[p] < MIN_EDGE) continue;
      let deg = Math.round((Math.atan2(gy[p], gx[p]) * 180) / Math.PI);
      if (deg < 0) deg += 180;
      if (deg >= 180) deg -= 180;
      for (let dt = -2; dt <= 2; dt++) {
        let t = deg + dt;
        if (t < 0) t += 180;
        else if (t >= 180) t -= 180;
        const r = Math.round((x + 0.5) * COS[t] + (y + 0.5) * SIN[t]) + maxRho;
        if (r >= 0 && r < numRho) acc[t * numRho + r] += Math.min(1, nms[p] / 80);
      }
    }
  }

  const minVotes = Math.max(14, Math.round(0.10 * Math.min(w, h)));
  const peaks: (Line & { votes: number })[] = [];
  for (let t = 0; t < THETA_BINS; t++) {
    for (let r = 0; r < numRho; r++) {
      const v = acc[t * numRho + r];
      if (v < minVotes) continue;
      let best = true;
      for (let dt = -5; dt <= 5 && best; dt++) {
        let tt = t + dt;
        let mirror = false;
        if (tt < 0) {
          tt += 180;
          mirror = true;
        } else if (tt >= 180) {
          tt -= 180;
          mirror = true;
        }
        const rrCenter = mirror ? numRho - 1 - r : r;
        for (let dr = -8; dr <= 8; dr++) {
          if (dt === 0 && dr === 0) continue;
          const rr = rrCenter + dr;
          if (rr < 0 || rr >= numRho) continue;
          const nv = acc[tt * numRho + rr];
          if (nv > v || (nv === v && (tt < t || (tt === t && rr < r)))) {
            best = false;
            break;
          }
        }
      }
      if (best) peaks.push({ theta: (t * Math.PI) / THETA_BINS, rho: r - maxRho, votes: v });
    }
  }
  peaks.sort((a, b) => b.votes - a.votes);
  const sectorCount = new Uint8Array(30);
  const selected: Line[] = [];
  for (const { theta, rho } of peaks) {
    const sector = Math.min(29, Math.floor(((theta * 180) / Math.PI) / SECTOR_DEG));
    if (sectorCount[sector] >= MAX_LINES_PER_SECTOR) continue;
    sectorCount[sector]++;
    selected.push({ theta, rho });
    if (selected.length >= MAX_HOUGH_LINES) break;
  }
  return { lines: selected, peaks };
}

/** The line through a and b, its angle in [0, 180) degrees as Hough gives it. */
function lineThrough(a: Point, b: Point): Line {
  const theta = Math.atan2(b.x - a.x, -(b.y - a.y));
  const rho = a.x * Math.cos(theta) + a.y * Math.sin(theta);
  return theta < 0 ? { theta: theta + Math.PI, rho: -rho } : theta >= Math.PI ? { theta: theta - Math.PI, rho: -rho } : { theta, rho };
}

// sin(~14.5°): rejects nearly parallel lines whose intersection is unstable.
const MIN_INTERSECT_DET = 0.25;

function intersect(a: Line, b: Line): Point | null {
  const ca = Math.cos(a.theta);
  const sa = Math.sin(a.theta);
  const cb = Math.cos(b.theta);
  const sb = Math.sin(b.theta);
  const det = ca * sb - sa * cb;
  if (Math.abs(det) < MIN_INTERSECT_DET) return null;
  return {
    x: (a.rho * sb - b.rho * sa) / det,
    y: (ca * b.rho - cb * a.rho) / det,
  };
}

function angleDiffDeg(a: number, b: number): number {
  let d = (Math.abs(a - b) * 180) / Math.PI;
  if (d > 90) d = 180 - d;
  return d;
}

// Rejects diamond-shaped quads (~45° rotated) where top-left vs adjacent corners are ambiguous.
const MIN_CORNER_SUM_GAP = 0.05;

/** Order 4 points clockwise from top-left; null when they are not convex or the corners are ~45° ambiguous. */
function orderCorners(pts: Quad): Quad | null {
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;
  const sorted = [...pts].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)) as Quad;
  if (!isConvex(sorted)) return null;
  const sums = sorted.map((p) => p.x + p.y);
  let tlIdx = 0;
  for (let i = 1; i < 4; i++) {
    if (sums[i] < sums[tlIdx]) tlIdx = i;
  }
  const ordered = [0, 1, 2, 3].map((i) => sorted[(tlIdx + i) % 4]) as Quad;
  const minSide = Math.min(
    ...[0, 1, 2, 3].map((i) => Math.hypot(ordered[(i + 1) % 4].x - ordered[i].x, ordered[(i + 1) % 4].y - ordered[i].y)),
  );
  const tlSum = ordered[0].x + ordered[0].y;
  const trSum = ordered[1].x + ordered[1].y;
  const blSum = ordered[3].x + ordered[3].y;
  if (Math.min(trSum - tlSum, blSum - tlSum) < MIN_CORNER_SUM_GAP * minSide) return null;
  return ordered;
}

type EdgeSample = { x: number; y: number; weight: number };

/** Strongest perpendicular-gradient pixels within +-2 px of segment AB, sampled at `steps` points. */
function sampleSide(
  a: Point,
  b: Point,
  gx: Int16Array,
  gy: Int16Array,
  w: number,
  h: number,
  steps: number,
): EdgeSample[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 10) return [];
  const nx = -dy / len;
  const ny = dx / len;
  const samples: EdgeSample[] = [];
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const sx = a.x + dx * t;
    const sy = a.y + dy * t;
    let bestG = 0;
    let bx = 0;
    let by = 0;
    for (let d = -2; d <= 2; d++) {
      const ix = Math.max(1, Math.min(w - 2, Math.floor(sx + nx * d)));
      const iy = Math.max(1, Math.min(h - 2, Math.floor(sy + ny * d)));
      const p = iy * w + ix;
      const g = Math.abs(gx[p] * nx + gy[p] * ny);
      if (g > bestG) {
        bestG = g;
        bx = ix + 0.5;
        by = iy + 0.5;
      }
    }
    if (bestG >= MIN_EDGE) samples.push({ x: bx, y: by, weight: bestG });
  }
  return samples;
}

/** Fraction of sample points along segment AB that have a perpendicular gradient edge within +-2 px. */
function sideSupport(a: Point, b: Point, gx: Int16Array, gy: Int16Array, w: number, h: number): number {
  const steps = 32;
  return sampleSide(a, b, gx, gy, w, h, steps).length / (steps - 1);
}

/** Fit a sub-pixel line to the strongest perpendicular-gradient pixels near segment AB. */
function refineLine(a: Point, b: Point, gx: Int16Array, gy: Int16Array, w: number, h: number): Line | null {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const pts = sampleSide(a, b, gx, gy, w, h, Math.max(16, Math.round(len)));
  let sumW = 0;
  let mx = 0;
  let my = 0;
  for (const pt of pts) {
    sumW += pt.weight;
    mx += pt.weight * pt.x;
    my += pt.weight * pt.y;
  }
  if (pts.length < 8 || sumW === 0) return null;
  mx /= sumW;
  my /= sumW;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const pt of pts) {
    const px = pt.x - mx;
    const py = pt.y - my;
    sxx += pt.weight * px * px;
    syy += pt.weight * py * py;
    sxy += pt.weight * px * py;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy) + Math.PI / 2;
  return { theta, rho: mx * Math.cos(theta) + my * Math.sin(theta) };
}

// Rejects pages longer than 3.5:1, e.g. receipts or thin strips.
const MAX_SIDE_RATIO = 3.5;
// Minimum fraction of a candidate side that must sit on a real edge.
const MIN_SIDE_SUPPORT = 0.45;

// Search-copy px past a side to look for paper: past a dark band 12% of a page that fills the copy, and its blur.
const BAND_REACH = 40;
// Search-copy px past a side that must not be paper: a band, not the blur of the side's own edge.
const MIN_BAND = 6;
// A band's far edge runs along the side, so the paper past it starts within this many px of the typical distance.
const BAND_EVEN = 2;
// Two colours are the same when their red, green and blue differences add up to less than this.
const SAME_COLOUR = 40;
// Share of a side's points with paper past a band that makes the side a band's edge, not the page's.
const MIN_PAPER_BEYOND = 0.6;
// A band is at most this share of the paper's brightness: black print is under it, a shadow on a pale table above it.
const BAND_DARK = 0.4;
// Search-copy px either side of a neighbouring side's line where paper is looked for, past its edge's blur.
const BESIDE = [3, 4, 5];
// Search-copy px into the paper past a band that are read, within the thinnest strip a band leaves (3% of a page that fills the copy).
const PAST_BAND = [0, 1, 2];

// Search-copy px past a side where paper means a line of text: past its edge's blur, closer than a band's MIN_BAND.
const CUT_REACH = [3, 4, 5];
// Search-copy px across a side where a line of text has ink; a page edge on a pale table has none.
const INK_REACH = [-2, -1, 0, 1, 2];

// Search-copy px either side of a side whose brightness is compared, past its edge's blur.
const STRIP = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
// Times brighter outside a side than inside that a pale table past a page's edge does not reach; paper past a fold, a line of text or a picture does.
const BRIGHTER = 1.1;
// Share of the paper's brightness under which what lies just inside a side is a gap of table or shadow, not page.
const GAP_DARK = 0.5;
// Share of a side's points brighter outside that makes the side cut the page.
const MIN_BRIGHTER_PAST = 0.6;

// Share of the way up the frame's colours where its paper is read.
const PAPER_SHARE = 0.75;
// Shares of the way from the frame's middle to a corner where its paper is read, close together so evenly spaced lines of text cannot fill every one.
const PAPER_PATH = Array.from({ length: 71 }, (_, i) => 0.1 + i / 100);

const brightness = (c: number[]) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const sameColour = (c: number[], d: number[]) => Math.abs(c[0] - d[0]) + Math.abs(c[1] - d[1]) + Math.abs(c[2] - d[2]) < SAME_COLOUR;
const colourOf = (rgba: Uint8Array, o: number) => [rgba[o], rgba[o + 1], rgba[o + 2]];

/** The frame's paper colour and its sides, each with its outward normal and points along it, in a small RGBA copy. */
function framePaper(q: Quad, rgba: Uint8Array, w: number, h: number) {
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  const at = (x: number, y: number) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    return ix < 0 || iy < 0 || ix >= w || iy >= h ? -1 : (iy * w + ix) * 4;
  };
  // Per-channel value this share of the way up the pixels at these offsets, null when none is in the photo.
  const colourAt = (offsets: number[], share: number) => {
    const inPhoto = offsets.filter((o) => o >= 0);
    if (!inPhoto.length) return null;
    return [0, 1, 2].map((c) => inPhoto.map((o) => rgba[o + c]).sort((m, n) => m - n)[Math.floor(inPhoto.length * share)]);
  };
  const medianColour = (offsets: number[]) => colourAt(offsets, 0.5);
  // The frame's paper, on the lines from its middle to its corners; past the median, so text and a band crossing them do not darken it.
  const paper = colourAt(q.flatMap((p) => PAPER_PATH.map((k) => at(cx + (p.x - cx) * k, cy + (p.y - cy) * k))), PAPER_SHARE)!;
  const isPaper = (o: number) => o >= 0 && sameColour(colourOf(rgba, o), paper);

  const steps = 32;
  const along = Array.from({ length: steps - 7 }, (_, j) => (j + 4) / steps);
  const sides = [0, 1, 2, 3].map((s) => {
    const a = q[s];
    const b = q[(s + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    let nx = (b.y - a.y) / len;
    let ny = -(b.x - a.x) / len;
    if (nx * ((a.x + b.x) / 2 - cx) + ny * ((a.y + b.y) / 2 - cy) < 0) [nx, ny] = [-nx, -ny];
    // Points along the side; the ends are skipped, as they sit at corners.
    return { nx, ny, points: along.map((t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })) };
  });
  // Offsets e px outside (inside when e < 0) each neighbouring side's line, carried on `past` px beyond side s.
  const besideNeighbours = (s: number, past: number, e: number) =>
    [
      { k: (s + 3) % 4, corner: q[s], far: q[(s + 3) % 4] },
      { k: (s + 1) % 4, corner: q[(s + 1) % 4], far: q[(s + 2) % 4] },
    ].map(({ k, corner, far }) => {
      const len = Math.hypot(corner.x - far.x, corner.y - far.y);
      const ux = (corner.x - far.x) / len;
      const uy = (corner.y - far.y) / len;
      // Px along the neighbouring side's line for each px away from side s.
      const stretch = 1 / (ux * sides[s].nx + uy * sides[s].ny);
      return at(corner.x + ux * past * stretch + sides[k].nx * e, corner.y + uy * past * stretch + sides[k].ny * e);
    });
  return { at, medianColour, paper, isPaper, sides, besideNeighbours };
}

/** True when most of side s has ink across it and paper closer past it than a band leaves: the side is a line of text on the page, not its edge. */
function cutsPaper(q: Quad, s: number, rgba: Uint8Array, w: number, h: number): boolean {
  const { at, paper, isPaper, sides } = framePaper(q, rgba, w, h);
  const { nx, ny, points } = sides[s];
  const isInk = (o: number) => o >= 0 && !isPaper(o) && brightness(colourOf(rgba, o)) < brightness(paper);
  const cut = points.filter(
    ({ x, y }) => CUT_REACH.some((d) => isPaper(at(x + nx * d, y + ny * d))) && INK_REACH.some((d) => isInk(at(x + nx * d, y + ny * d))),
  );
  return cut.length >= MIN_PAPER_BEYOND * points.length;
}

/** True when most of some side, but not of every side, is brighter just outside it than just inside, and what lies past it is not the table beside the neighbouring sides: that side lies across the page, where a page on a paler table is brighter past every side. */
function liesAcrossPage(q: Quad, rgba: Uint8Array, w: number, h: number): boolean {
  const { at, medianColour, paper, sides, besideNeighbours } = framePaper(q, rgba, w, h);
  const brighterPast = (s: number) => {
    const { nx, ny, points } = sides[s];
    // NaN when none is in the photo, so a side along the photo's edge is never brighter past.
    const meanBrightness = (x: number, y: number, offsets: number[]) => {
      const inPhoto = offsets.map((d) => at(x + nx * d, y + ny * d)).filter((o) => o >= 0);
      return inPhoto.reduce((sum, o) => sum + brightness(colourOf(rgba, o)), 0) / inPhoto.length;
    };
    const brighter = points.filter(
      ({ x, y }) =>
        meanBrightness(x, y, STRIP) > BRIGHTER * meanBrightness(x, y, STRIP.map((d) => -d)) &&
        meanBrightness(x, y, CUT_REACH.map((d) => -d)) >= GAP_DARK * brightness(paper),
    );
    if (brighter.length < MIN_BRIGHTER_PAST * points.length) return false;
    // A table paler than a header band or a shaded part of the page runs on past the neighbouring sides too; paper past a shadow or a fold stops at them.
    const past = medianColour(points.flatMap(({ x, y }) => STRIP.map((d) => at(x + nx * d, y + ny * d))));
    return (
      !past ||
      ![0, 1].some((j) => {
        const beside = medianColour(STRIP.flatMap((t) => BESIDE.map((e) => besideNeighbours(s, t, e)[j])));
        return beside && sameColour(beside, past);
      })
    );
  };
  const brighterSides = [0, 1, 2, 3].filter(brighterPast).length;
  return brighterSides > 0 && brighterSides < 4;
}

/** True when most of a side runs along a dark band of even depth with paper past it that shows just inside its neighbouring sides' lines carried on, not just outside, where another sheet would spill past them or stop short. */
function endsAtBand(q: Quad, rgba: Uint8Array, w: number, h: number): boolean {
  const { at, medianColour, paper, isPaper, sides, besideNeighbours } = framePaper(q, rgba, w, h);

  // shortcut: a second sheet in line with both neighbouring sides, or past which they leave the photo (a page cut by three photo edges), gives the whole photo, upgrade when a real photo shows one.
  const carriesOnPage = (s: number, from: number) =>
    [0, 1].every((j) => {
      let inside = 0;
      let outside = 0;
      for (const t of PAST_BAND) {
        for (const e of BESIDE) {
          if (isPaper(besideNeighbours(s, from + t, -e)[j])) inside++;
          if (isPaper(besideNeighbours(s, from + t, e)[j])) outside++;
        }
      }
      const probes = PAST_BAND.length * BESIDE.length;
      return 2 * inside > probes && 2 * outside < probes;
    });

  return sides.some(({ nx, ny, points }, s) => {
    // Px from (x, y) to the first paper outward (dir 1) or inward (dir -1), 0 when none is within reach.
    const paperFrom = (x: number, y: number, dir: number) => {
      for (let d = 3; d <= BAND_REACH; d++) if (isPaper(at(x + dir * nx * d, y + dir * ny * d))) return d;
      return 0;
    };
    // Paper past a band outside the side, or, when the side is the band's far edge, a band inside it and paper right outside; `past` is where that paper starts.
    type Mark = { x: number; y: number; d: number; dir: number; past: number };
    const outside: Mark[] = [];
    const inside: Mark[] = [];
    for (const { x, y } of points) {
      const out = paperFrom(x, y, 1);
      if (out >= MIN_BAND) outside.push({ x, y, d: out, dir: 1, past: out });
      else if (out > 0) inside.push({ x, y, d: paperFrom(x, y, -1), dir: -1, past: out });
    }
    const isBand = (marks: Mark[]) => {
      const band = marks.filter((m) => m.d >= MIN_BAND).sort((m, n) => m.d - n.d);
      const typical = band[band.length >> 1]?.d;
      const even = band.filter((m) => Math.abs(m.d - typical) <= BAND_EVEN);
      if (even.length < MIN_PAPER_BEYOND * points.length) return false;
      const colour = medianColour(even.map((m) => at(m.x + (m.dir * nx * m.d) / 2, m.y + (m.dir * ny * m.d) / 2)))!;
      const past = even.map((m) => m.past).sort((m, n) => m - n)[even.length >> 1];
      return brightness(colour) < BAND_DARK * brightness(paper) && carriesOnPage(s, past);
    };
    return isBand(outside) || isBand(inside);
  });
}

// Px past a band's far edge where what lies beyond the band is read.
const PAST_EDGE = 4;

/** True when past some side, at an even depth, an edge runs along it from just inside one neighbouring side's line carried on to just inside the other, and not past them: the far edge of a band flush with the page's end, where the side is the band's near edge. With `deskPast`, what lies past that edge must also be the desk beside the band, so a cable on a pale desk along a line-search frame's foot is none; the patch's frame does without, as a band near its end has paper there. */
function endsAtBandEdge(q: Quad, gx: Int16Array, gy: Int16Array, rgba: Uint8Array, w: number, h: number, deskPast = false): boolean {
  const { at, medianColour, sides, besideNeighbours } = framePaper(q, rgba, w, h);
  return sides.some(({ nx, ny, points }, s) => {
    const across = (o: number) => (o < 0 ? 0 : abs(gx[o / 4] * nx + gy[o / 4] * ny));
    const depths: number[] = [];
    for (const { x, y } of points) {
      for (let d = MIN_BAND; d <= BAND_REACH; d++) {
        if (across(at(x + nx * d, y + ny * d)) < MIN_EDGE) continue;
        depths.push(d);
        break;
      }
    }
    const typical = depths.sort((a, b) => a - b)[depths.length >> 1];
    // The whole even span lies past MIN_BAND, so a page's soft or curled edge right past the side is no band.
    if (typical < MIN_BAND + BAND_EVEN || depths.filter((d) => abs(d - typical) <= BAND_EVEN).length < MIN_PAPER_BEYOND * points.length) return false;
    if (deskPast) {
      const past = medianColour(points.map(({ x, y }) => at(x + nx * (typical + PAST_EDGE), y + ny * (typical + PAST_EDGE))));
      const beside = medianColour(STRIP.flatMap((e) => [0, 1].map((j) => besideNeighbours(s, typical >> 1, e)[j])));
      if (!past || !beside || !sameColour(past, beside)) return false;
    }
    const even = Array.from({ length: 2 * BAND_EVEN + 1 }, (_, i) => typical - BAND_EVEN + i);
    const edgeBeside = (j: number, e: number) => even.some((d) => across(besideNeighbours(s, d, e)[j]) >= MIN_EDGE);
    // A band's far edge runs from one of the page's sides to the other; a cable or ruler on the desk stops short of them, and a wood grain or a table's edge runs on past them (DocUNet 47_2).
    return [0, 1].every((j) => BESIDE.every((e) => edgeBeside(j, -e)) && STRIP.every((e) => !edgeBeside(j, e)));
  });
}

// Sum of red, green and blue differences between neighbouring pixels that the surface round the page spreads across.
const SURFACE_STEP = 30;
// The same sum from the colour the surface brought along: it stops at a soft page edge, whose steps are small, while light falling off across a table carries that colour with it.
const SURFACE_DRIFT = 60;
// Share of the way the colour the surface brings along moves to each pixel it takes.
const SURFACE_FOLLOW = 0.1;
// Share of the patch a frame may leave out, as a curled corner does, and share of the frame the patch must fill.
const PATCH_LEFT_OUT = 0.03;
const PATCH_FILL = 0.9;
// Share of a bounded patch a line frame must cover; a centre crease frames only one half (DocUNet 14_1).
const MIN_LINE_PATCH_COVERAGE = 2 / 3;
// Share of the largest patch from which a second one, as a sheet beside the page, may be the page instead.
const RUNNER_UP = 0.5;
// Search-copy px inside and outside a frame side where the page's edge and the surface are read.
const RING = [2, 3, 4, 5, 6];
// Share of a side's points that must have the page's edge inside and the surface outside.
const RING_SHARE = 0.7;
// Share of the paper's brightness a page's edge keeps; a dark box or clipboard round the page fails it and goes to the line search, though a grey folder on a darker desk can pass the contrast fallback.
const EDGE_BRIGHT = 0.5;
// Sides that must keep that brightness inside; a printed footer darkens one (DocUNet 37_2).
const PALE_INSIDE_SIDES = 3;
// Share of the darkened side's points that still keep it: a header or footer inside thins or breaks somewhere (0.2 at least on DocUNet), a header the frame cuts across does not (0.04 on 26_1).
const MIN_PALE_INSIDE = 0.1;
// Factor by which a shaded page edge must be brighter than a dark surface opposite it (DocUNet 26_2).
const SHADED_EDGE_CONTRAST = 1.3;
// Share of the fourth side that must stay pale when the contrast fallback is used, so a dark cut edge does not slip through.
const SHADED_PALE_SHARE = 0.5;
// Share of the paper's brightness from which what lies outside a side counts as more paper.
const PAPER_BRIGHT = 0.9;
// Search-copy px past a side where the neighbouring sides' edges are looked for, within the thinnest band a page holds.
const CARRY = [3, 4, 5, 6];
// A band differs from the surface beside it in hue, or is this share of its brightness or darker; shade by a page's corner keeps the hue and dims less (0.77 on DocUNet 11_1).
const BAND_HUE = 0.15;
const BAND_SHADE = 2 / 3;

// Math.abs is a slow call under Skia's Jest environment, where SmartDoc's timing is measured.
const abs = (v: number) => (v < 0 ? -v : v);

/** The surface that spreads in from the photo's edge, and the largest patch it does not reach, in a small RGBA copy. */
function unreachedPatch(rgba: Uint8Array, w: number, h: number) {
  const n = w * h;
  const surface = new Uint8Array(n);
  const brought = new Float32Array(n * 3);
  const queue = new Int32Array(n);
  let tail = 0;
  for (let p = 0; p < n; p++) {
    const x = p % w;
    if (x > 0 && x < w - 1 && p >= w && p < n - w) continue;
    surface[p] = 1;
    queue[tail++] = p;
    brought[p * 3] = rgba[p * 4];
    brought[p * 3 + 1] = rgba[p * 4 + 1];
    brought[p * 3 + 2] = rgba[p * 4 + 2];
  }
  for (let head = 0; head < tail; head++) {
    const p = queue[head];
    const x = p % w;
    const r = rgba[p * 4];
    const g = rgba[p * 4 + 1];
    const b = rgba[p * 4 + 2];
    const br = brought[p * 3];
    const bg = brought[p * 3 + 1];
    const bb = brought[p * 3 + 2];
    for (let k = 0; k < 4; k++) {
      const q = k === 0 ? (x > 0 ? p - 1 : -1) : k === 1 ? (x < w - 1 ? p + 1 : -1) : k === 2 ? p - w : p + w;
      if (q < 0 || q >= n || surface[q]) continue;
      const qr = rgba[q * 4];
      const qg = rgba[q * 4 + 1];
      const qb = rgba[q * 4 + 2];
      if (abs(qr - r) + abs(qg - g) + abs(qb - b) > SURFACE_STEP) continue;
      if (abs(qr - br) + abs(qg - bg) + abs(qb - bb) > SURFACE_DRIFT) continue;
      brought[q * 3] = br + SURFACE_FOLLOW * (qr - br);
      brought[q * 3 + 1] = bg + SURFACE_FOLLOW * (qg - bg);
      brought[q * 3 + 2] = bb + SURFACE_FOLLOW * (qb - bb);
      surface[q] = 1;
      queue[tail++] = q;
    }
  }

  const patch = new Int32Array(n);
  let best = 0;
  let size = 0;
  let runnerUp = 0;
  for (let s = 0; s < n; s++) {
    if (surface[s] || patch[s]) continue;
    const id = s + 1;
    tail = 0;
    queue[tail++] = s;
    patch[s] = id;
    for (let head = 0; head < tail; head++) {
      const p = queue[head];
      const x = p % w;
      for (let k = 0; k < 4; k++) {
        const q = k === 0 ? (x > 0 ? p - 1 : -1) : k === 1 ? (x < w - 1 ? p + 1 : -1) : k === 2 ? p - w : p + w;
        if (q < 0 || q >= n || surface[q] || patch[q]) continue;
        patch[q] = id;
        queue[tail++] = q;
      }
    }
    if (tail > size) {
      runnerUp = size;
      best = id;
      size = tail;
    } else if (tail > runnerUp) runnerUp = tail;
  }
  return { inPatch: (p: number) => p >= 0 && best > 0 && patch[p] === best, size, runnerUp, surface };
}

type Patch = Pick<ReturnType<typeof unreachedPatch>, 'inPatch' | 'size' | 'runnerUp'>;

/** The convex hull of the patch's pixels, going round in order. */
function patchHull(inPatch: (p: number) => boolean, w: number, h: number): Point[] {
  const ends: Point[] = [];
  for (let y = 0; y < h; y++) {
    let lo = -1;
    let hi = -1;
    for (let x = 0; x < w; x++) {
      if (!inPatch(y * w + x)) continue;
      if (lo < 0) lo = x;
      hi = x;
    }
    if (lo >= 0) ends.push({ x: lo, y }, { x: lo, y: y + 1 }, { x: hi + 1, y }, { x: hi + 1, y: y + 1 });
  }
  ends.sort((a, b) => a.x - b.x || a.y - b.y);
  const turn = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const chain = (points: Point[]) => {
    const out: Point[] = [];
    for (const p of points) {
      while (out.length >= 2 && turn(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...chain(ends), ...chain([...ends].reverse())];
}

function largestQuad(hull: Point[]): Quad | null {
  const n = hull.length;
  if (n < 4) return null;
  const at = (i: number) => hull[i % n];
  const tri = (i: number, j: number, k: number) => {
    const [a, b, c] = [at(i), at(j), at(k)];
    return Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  };
  let best = 0;
  let quad: Quad | null = null;
  for (let i = 0; i < n; i++) {
    // Round a convex hull, the best third point between two others moves on only as the second does.
    let j = i + 1;
    let l = i + 3;
    for (let k = i + 2; k < i + n - 1; k++) {
      while (j + 1 < k && tri(i, j + 1, k) >= tri(i, j, k)) j++;
      if (l <= k) l = k + 1;
      while (l + 1 < i + n && tri(i, k, l + 1) >= tri(i, k, l)) l++;
      const a = tri(i, j, k) + tri(i, k, l);
      if (a > best) [best, quad] = [a, [at(i), at(j), at(k), at(l)]];
    }
  }
  return quad;
}

/** Sum of the differences in each channel's share of the colour: 0 for the same hue at any brightness. */
function hueGap(c: number[], d: number[]): number {
  const [sc, sd] = [c[0] + c[1] + c[2] || 1, d[0] + d[1] + d[2] || 1];
  return [0, 1, 2].reduce((sum, i) => sum + Math.abs(c[i] / sc - d[i] / sd), 0);
}

function unlikeSurface(c: number[], d: number[]): boolean {
  const [bc, bd] = [brightness(c), brightness(d)];
  return Math.min(bc, bd) < BAND_SHADE * Math.max(bc, bd) || hueGap(c, d) > BAND_HUE;
}

// Share of the paper's brightness of the page's patch past a side that counts as its paper running on; darker print in the patch would tint the paper's hue either side (DocUNet 63_1).
const RUNS_ON_BRIGHT = 0.8;
// Share of a side's points with paper on both sides that makes it run across the page: a page's edge never has.
const MIN_ACROSS = 0.3;
// Most hue gap between the paper either side of a side across the page; a second sheet of another white past the page's edge differs more (0.027 against 0.014 at most on DocUNet).
const SAME_PAPER_HUE = 0.02;

/** True when the page's patch runs on past some side in the paper's colour, along most of it, or along part of it with paper inside too, and in the same hue as inside: that side runs across the page. */
function runsOnPast(q: Quad, inPatch: Patch['inPatch'], rgba: Uint8Array, w: number, h: number): boolean {
  const { at, medianColour, paper, sides } = framePaper(q, rgba, w, h);
  const isPagePaper = (o: number) => inPatch(o / 4) && brightness(colourOf(rgba, o)) >= RUNS_ON_BRIGHT * brightness(paper);
  return sides.some(({ nx, ny, points }) => {
    const paperBeside = (x: number, y: number, dir: number) => RING.map((d) => at(x + dir * nx * d, y + dir * ny * d)).filter(isPagePaper);
    const paperAt = (x: number, y: number, dir: number) => paperBeside(x, y, dir).length > RING.length / 2;
    const past = points.filter(({ x, y }) => paperAt(x, y, 1));
    if (past.length < MIN_PAPER_BEYOND * points.length && past.filter(({ x, y }) => paperAt(x, y, -1)).length < MIN_ACROSS * points.length) return false;
    const [inside, outside] = [-1, 1].map((dir) => medianColour(past.flatMap(({ x, y }) => paperBeside(x, y, dir))));
    return !inside || !outside || hueGap(inside, outside) <= SAME_PAPER_HUE;
  });
}

// Share of the way up the brightness inside a frame where its brightest paper is read.
const BRIGHT_SHARE = 0.9;
// Share of that brightness, and most hue gap from its colour, that a pixel keeps to count as that paper; print and shade fall out.
const BRIGHT_KEPT = 0.8;
const BRIGHT_HUE = 0.05;
// Share of the area inside the brightest paper's outline lying past the frame that makes the frame cut the page; a frame round the page leaves at most 3% out on DocUNet, one across a page 8% or more.
const MAX_PAGE_OUTSIDE = 0.05;
// Share of that area past a side under which the side counts as clear of it.
const NONE_PAST = 0.01;
// Search-copy px a side's own edge blurs across, kept out of what lies inside or past the frame.
const SIDE_BLUR = 3;
// Steps of 1 and 2 px, so a stroke of print 1 px wide does not split the paper.
const PAPER_STEPS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-2, 0], [2, 0], [0, -2], [0, 2]];
// Share of a side's points with a change of colour across it, under which the side runs over paper along part of it; glare can join a page to a pale table, but each side keeps its edge (SmartDoc).
const MIN_STEP_ACROSS = 2 / 3;

/** Whether a pixel is the brightest paper among the `among` pixels: at `kept` of their 90th percentile of brightness or more, and near the hue of the pixels at or above it. */
function brightestPaper(rgba: Uint8Array, among: Uint8Array, kept: number): (p: number) => boolean {
  const n = among.length;
  const luma = new Uint8Array(n);
  const counts = new Uint32Array(256);
  let count = 0;
  for (let p = 0; p < n; p++) {
    luma[p] = (rgba[p * 4] * 77 + rgba[p * 4 + 1] * 150 + rgba[p * 4 + 2] * 29) >> 8;
    if (!among[p]) continue;
    counts[luma[p]]++;
    count++;
  }
  let top = 255;
  for (let below = count; top > 0 && below - counts[top] >= BRIGHT_SHARE * count; top--) below -= counts[top];
  // Summed, as hueGap reads only each channel's share.
  const brightestSum = [0, 0, 0];
  for (let p = 0; p < n; p++) {
    if (!among[p] || luma[p] < top) continue;
    for (let c = 0; c < 3; c++) brightestSum[c] += rgba[p * 4 + c];
  }
  return (p) => luma[p] >= kept * top && hueGap(colourOf(rgba, p * 4), brightestSum) <= BRIGHT_HUE;
}

/** The largest piece of paper, joined by PAPER_STEPS, that reaches a pixel inside the frame, as its id in `piece` (0 when none). */
function largestPaperPiece(inside: Uint8Array, isPaper: (p: number) => boolean, w: number, h: number): { piece: Int32Array; best: number } {
  const n = w * h;
  const piece = new Int32Array(n);
  const queue = new Int32Array(n);
  let best = 0;
  let bestSize = 0;
  for (let s = 0; s < n; s++) {
    if (!inside[s] || piece[s] || !isPaper(s)) continue;
    const id = s + 1;
    let tail = 0;
    queue[tail++] = s;
    piece[s] = id;
    for (let head = 0; head < tail; head++) {
      const p = queue[head];
      const [x, y] = [p % w, Math.floor(p / w)];
      for (const [dx, dy] of PAPER_STEPS) {
        if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) continue;
        const o = p + dx + dy * w;
        if (piece[o] || !isPaper(o)) continue;
        piece[o] = id;
        queue[tail++] = o;
      }
    }
    if (tail > bestSize) [best, bestSize] = [id, tail];
  }
  return { piece, best };
}

/** Calls `visit` on each pixel of the photo whose middle lies inside the convex hull. */
function forEachHullPixel(hull: Point[], w: number, h: number, visit: (x: number, y: number) => void) {
  for (let y = 0; y < h; y++) {
    const cy = y + 0.5;
    let lo = Infinity;
    let hi = -Infinity;
    hull.forEach((a, i) => {
      const b = hull[(i + 1) % hull.length];
      if ((a.y <= cy) === (b.y <= cy)) return;
      const x = a.x + ((cy - a.y) * (b.x - a.x)) / (b.y - a.y);
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    });
    for (let x = Math.max(0, Math.ceil(lo - 0.5)); x <= Math.min(w - 1, Math.floor(hi - 0.5)); x++) visit(x, y);
  }
}

/** True when a side inside the photo has no change of colour across over a third of it, and the hull of the frame's brightest paper (its largest joined piece reaching inside) runs on past the frame but stays clear of some side inside the photo: the frame lies across the page, where a pale table runs on past every side. */
function crossesPage(q: Quad, rgba: Uint8Array, w: number, h: number): boolean {
  const { at, medianColour, sides } = framePaper(q, rgba, w, h);
  // A side along the photo's edge has nothing past it to differ from.
  const ringEnd = RING[RING.length - 1];
  const alongPhotoEdge = sides.map(({ nx, ny, points }) => points.filter(({ x, y }) => at(x + nx * ringEnd, y + ny * ringEnd) < 0).length > points.length / 2);
  const edgeless = sides.map(
    ({ nx, ny, points }, s) =>
      !alongPhotoEdge[s] &&
      points.filter(({ x, y }) => {
        const [inside, outside] = [-1, 1].map((dir) => medianColour(RING.map((d) => at(x + dir * nx * d, y + dir * ny * d))));
        return !inside || !outside || !sameColour(inside, outside);
      }).length <
        MIN_STEP_ACROSS * points.length,
  );
  if (!edgeless.some(Boolean)) return false;
  const spill = paperPast(q, rgba, w, h, BRIGHT_KEPT);
  if (!spill) return false;
  const { past, all } = spill;
  const clearSide = past.some((v, s) => v <= NONE_PAST * all && !alongPhotoEdge[s]);
  return clearSide && past.reduce((a, b) => a + b) > MAX_PAGE_OUTSIDE * all;
}

/** Px of the hull of the frame's brightest paper (its largest piece joined to inside the frame, at `kept` of the brightness) past each side, and in all; null when there is none. */
function paperPast(q: Quad, rgba: Uint8Array, w: number, h: number, kept: number): { past: number[]; all: number } | null {
  const n = w * h;
  const { sides } = framePaper(q, rgba, w, h);
  const distancePast = (x: number, y: number, s: number) => (x + 0.5 - q[s].x) * sides[s].nx + (y + 0.5 - q[s].y) * sides[s].ny;
  const farthestPast = (x: number, y: number) => [1, 2, 3].reduce((best, s) => (distancePast(x, y, s) > distancePast(x, y, best) ? s : best), 0);
  const inside = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const [x, y] = [p % w, Math.floor(p / w)];
    if (distancePast(x, y, farthestPast(x, y)) < -SIDE_BLUR) inside[p] = 1;
  }
  const { piece, best } = largestPaperPiece(inside, brightestPaper(rgba, inside, kept), w, h);
  if (!best) return null;

  const past = [0, 0, 0, 0];
  let all = 0;
  forEachHullPixel(patchHull((p) => piece[p] === best, w, h), w, h, (x, y) => {
    all++;
    const s = farthestPast(x, y);
    if (distancePast(x, y, s) > SIDE_BLUR) past[s]++;
  });
  return { past, all };
}

// A crumpled page or receipt fills this share of the quad round its hull; a page with a white patch of table joined to it fills less (DocUNet 4_2).
const ENCLOSED_FILL = 0.85;
// A receipt's frame.
const ENCLOSED_MAX_SIDE_RATIO = 6;
// Share of the brightest paper's brightness kept by paper in shade or past a fold, which a frame round the page has under MAX_LOOSE_PAST of past it (0.003 on DocUNet, 0.02 or more where it cuts the page).
const LOOSE_KEPT = 0.6;
const MAX_LOOSE_PAST = 0.02;
// Search-copy px just past a side, and farther out, whose colours a page's edge with the surface right past it keeps alike; a thin printed band past the side, as a leaflet's coloured end, does not (DocUNet 7_1).
const JUST_PAST = [1, 2, 3];
const FARTHER_PAST = [8, 9, 10, 11, 12];
// Share of a side's points where they are alike.
const MIN_ALIKE_PAST = 0.7;
// After a turned-away line frame: 0.8 keeps 19_1's footer out of a frame, while folded 54_1, 56_2 and 60_1 pass.
const MIN_ALIKE_AFTER_REJECTION = 0.8;
// Search-copy px round that frame for the paper's soft edge.
const PAPER_EDGE_MARGIN = 1;

/** The convex hull of the brightest paper joined to the photo's middle third, as a patch, or an empty one when that paper reaches the photo's edge. */
function paperPatch(rgba: Uint8Array, w: number, h: number): Patch {
  const n = w * h;
  const middle = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const [x, y] = [p % w, Math.floor(p / w)];
    if (3 * x >= w && 3 * x < 2 * w && 3 * y >= h && 3 * y < 2 * h) middle[p] = 1;
  }
  const { piece, best } = largestPaperPiece(middle, brightestPaper(rgba, middle, BRIGHT_KEPT), w, h);
  const filled = new Uint8Array(n);
  let size = 0;
  const onPhotoEdge = (p: number) => p % w === 0 || p % w === w - 1 || p < w || p >= n - w;
  let reachesPhotoEdge = false;
  for (let p = 0; p < n && !reachesPhotoEdge; p++) reachesPhotoEdge = piece[p] === best && onPhotoEdge(p);
  if (best && !reachesPhotoEdge) {
    forEachHullPixel(patchHull((p) => piece[p] === best, w, h), w, h, (x, y) => {
      filled[y * w + x] = 1;
      size++;
    });
  }
  return { inPatch: (p: number) => p >= 0 && filled[p] === 1, size, runnerUp: 0 };
}

// shortcut: a band flush with the page's end in exactly the surface's colour, with no edge where the page ends, is left outside the frame, and so is one 15 per channel darker than a brown desk on a tilted page in 5 of 16 tries (#116), upgrade when a real photo shows one.
/** Returns `{ q, hasPaperEdge }` framing the patch by the largest quad on its hull (with `enclose`, moved out round the whole hull), or null when it leaves part of the patch out, is not filled by it, or fails a non-edge check (or with `enclose`, the inside-brightness check); `hasPaperEdge` is false only when a non-`enclose` frame passes every other check, so the line search can still gate coverage against it. */
function patchCorners({ inPatch, size, runnerUp }: Patch, gx: Int16Array, gy: Int16Array, rgba: Uint8Array, w: number, h: number, enclose = false): { q: Quad; hasPaperEdge: boolean } | null {
  const minArea = 0.04 * w * h;
  if (size < minArea || runnerUp > RUNNER_UP * size) return null;
  const hull = patchHull(inPatch, w, h);
  const raw = largestQuad(hull);
  const ordered = raw && orderCorners(raw);
  const q = ordered && enclose ? enclosing(ordered, hull) : ordered;
  if (!q || area(q) < minArea) return null;
  const lengths = [0, 1, 2, 3].map((s) => Math.hypot(q[(s + 1) % 4].x - q[s].x, q[(s + 1) % 4].y - q[s].y));
  if (Math.max(...lengths) > (enclose ? ENCLOSED_MAX_SIDE_RATIO : MAX_SIDE_RATIO) * Math.min(...lengths)) return null;

  const { at, medianColour, paper, isPaper, sides, besideNeighbours } = framePaper(q, rgba, w, h);
  let leftOut = 0;
  let filled = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!inPatch(y * w + x)) continue;
      let out = -Infinity;
      for (let s = 0; s < 4; s++) {
        const d = (x + 0.5 - q[s].x) * sides[s].nx + (y + 0.5 - q[s].y) * sides[s].ny;
        if (d > out) out = d;
      }
      if (out > 1.5) leftOut++;
      else if (out < 0) filled++;
    }
  }
  if (leftOut > PATCH_LEFT_OUT * size || filled < (enclose ? ENCLOSED_FILL : PATCH_FILL) * area(q)) return null;

  const paperBrightness = brightness(paper);
  const pageEdge = (x: number, y: number, nx: number, ny: number) => {
    const inPhoto = RING.map((d) => at(x - nx * d, y - ny * d)).filter((o) => o >= 0);
    return inPhoto.reduce((sum, o) => sum + brightness(colourOf(rgba, o)), 0) >= EDGE_BRIGHT * paperBrightness * inPhoto.length;
  };
  // Paper past a side, as a fold the surface took in, means the frame cuts the page.
  const surfacePast = (x: number, y: number, nx: number, ny: number) =>
    RING.filter((d) => {
      const o = at(x + nx * d, y + ny * d);
      return o < 0 || (!inPatch(o / 4) && !isPaper(o) && brightness(colourOf(rgba, o)) < PAPER_BRIGHT * paperBrightness);
    }).length > RING.length / 2;
  const shareOf = (test: typeof pageEdge) => sides.map(({ nx, ny, points }) => points.filter(({ x, y }) => test(x, y, nx, ny)).length / points.length);
  const paleInside = shareOf(pageEdge);
  let hasPaperEdge =
    paleInside.filter((v) => v >= RING_SHARE).length >= PALE_INSIDE_SIDES &&
    paleInside.every((v) => v >= MIN_PALE_INSIDE);
  if (enclose && !hasPaperEdge) return null;
  // A band the surface took in, in a colour near its own, carries both neighbouring sides' edges on past the side; past a page's end there is surface on both sides of their lines.
  const outlineCarriesOn = (s: number) =>
    [0, 1].every((j) => {
      const beside = (e: number) => medianColour(CARRY.flatMap((t) => BESIDE.map((d) => besideNeighbours(s, t, e * d)[j])));
      const [inside, outside] = [beside(-1), beside(1)];
      return inside && outside && unlikeSurface(inside, outside);
    });
  if (!shareOf(surfacePast).every((v) => v >= RING_SHARE) || [0, 1, 2, 3].some(outlineCarriesOn) || endsAtBandEdge(q, gx, gy, rgba, w, h) || endsAtBand(q, rgba, w, h) || liesAcrossPage(q, rgba, w, h)) return null;
  if ([0, 1, 2, 3].some((s) => cutsPaper(q, s, rgba, w, h))) return null;
  if (!hasPaperEdge) {
    // A shaded header can be dark all along and still stand out from the surface.
    const litInside = shareOf((x, y, nx, ny) => {
      if (pageEdge(x, y, nx, ny)) return true;
      const inner = medianColour(RING.map((d) => at(x - nx * d, y - ny * d)));
      const outer = medianColour(RING.map((d) => at(x + nx * d, y + ny * d)));
      if (!inner || !outer) return false;
      const outsideBrightness = brightness(outer);
      return outsideBrightness < EDGE_BRIGHT * paperBrightness && brightness(inner) > SHADED_EDGE_CONTRAST * outsideBrightness;
    });
    hasPaperEdge =
      litInside.filter((v) => v >= RING_SHARE).length >= PALE_INSIDE_SIDES &&
      litInside.every((v, i) => v >= RING_SHARE || paleInside[i] > SHADED_PALE_SHARE);
  }
  return { q, hasPaperEdge };
}

/** The quad with each side moved out in parallel to cover the hull and margin, or null when that makes no page. */
function enclosing(q: Quad, hull: Point[], margin = 0): Quad | null {
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  const lines = [0, 1, 2, 3].map((s) => {
    const l = lineThrough(q[s], q[(s + 1) % 4]);
    const outward = cx * Math.cos(l.theta) + cy * Math.sin(l.theta) < l.rho ? 1 : -1;
    const reach = Math.max(...hull.map((p) => outward * (p.x * Math.cos(l.theta) + p.y * Math.sin(l.theta))));
    return { theta: l.theta, rho: (Math.max(outward * l.rho, reach) + margin) * outward };
  });
  const corners = [intersect(lines[3], lines[0]), intersect(lines[0], lines[1]), intersect(lines[1], lines[2]), intersect(lines[2], lines[3])];
  return corners.some((p) => !p) ? null : orderCorners(corners as Quad);
}

/** The frame with each side fitted to the edge under it, or as it is when a side has too little edge or the fit makes no page. */
function refineFrame(q: Quad, gx: Int16Array, gy: Int16Array, w: number, h: number): Quad {
  const refined = [0, 1, 2, 3].map((s) => refineLine(q[s], q[(s + 1) % 4], gx, gy, w, h));
  if (refined.some((l) => !l)) return q;
  const [l0, l1, l2, l3] = refined as Line[];
  const corners = [intersect(l3, l0), intersect(l0, l1), intersect(l1, l2), intersect(l2, l3)];
  if (corners.some((p) => !p)) return q;
  const rq = orderCorners(corners as Quad);
  return rq && area(rq) >= 0.04 * w * h ? rq : q;
}

/** The page's corners in a small RGBA copy, or null when no page stands out from what is around it. */
function pageCorners(rgba: Uint8Array, w: number, h: number): Quad | null {
  const { gx, gy, nms } = edgeMap(rgba, w, h);
  // A page set apart from what is round it all the way along is found whatever its edges' shape; straight lines frame the rest.
  const unreached = unreachedPatch(rgba, w, h);
  const patchFrame = patchCorners(unreached, gx, gy, rgba, w, h);
  if (patchFrame?.hasPaperEdge) return refineFrame(patchFrame.q, gx, gy, w, h);
  const { lines, peaks } = houghLines(gx, gy, nms, w, h);
  if (lines.length < 4) return paperCorners(unreached.surface, gx, gy, rgba, w, h);

  const minGap = 0.15 * Math.min(w, h);
  const margin = 8;
  const minArea = 0.04 * w * h;
  const cx = w / 2;
  const cy = h / 2;
  const distFromCenter = (l: Line) => cx * Math.cos(l.theta) + cy * Math.sin(l.theta) - l.rho;
  const pairGap = (a: Line, b: Line) => {
    const sameDir = Math.cos(a.theta) * Math.cos(b.theta) + Math.sin(a.theta) * Math.sin(b.theta) >= 0;
    return Math.abs(distFromCenter(a) - (sameDir ? 1 : -1) * distFromCenter(b));
  };
  // The corners in clockwise order and their score (side length weighted by edge support), or null when they make no page.
  const frame = (raw: Quad): { q: Quad; score: number } | null => {
    if (raw.some((p) => p.x < -margin || p.x > w + margin || p.y < -margin || p.y > h + margin)) return null;
    const q = orderCorners(raw);
    if (!q || area(q) < minArea) return null;
    const sides = [0, 1, 2, 3].map((s) => Math.hypot(q[(s + 1) % 4].x - q[s].x, q[(s + 1) % 4].y - q[s].y));
    if (Math.max(...sides) > MAX_SIDE_RATIO * Math.min(...sides)) return null;
    let score = 0;
    for (let s = 0; s < 4; s++) {
      const sup = sideSupport(q[s], q[(s + 1) % 4], gx, gy, w, h);
      if (sup < MIN_SIDE_SUPPORT) return null;
      score += sup * sides[s];
    }
    return { q, score };
  };
  let bestQuad: Quad | null = null;
  let bestScore = 0;

  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      if (angleDiffDeg(lines[i].theta, lines[j].theta) > 30) continue;
      if (pairGap(lines[i], lines[j]) < minGap) continue;

      for (let k = i + 1; k < lines.length; k++) {
        if (k === j) continue;
        if (angleDiffDeg(lines[i].theta, lines[k].theta) < 40) continue;
        for (let l = k + 1; l < lines.length; l++) {
          if (l === j) continue;
          if (angleDiffDeg(lines[k].theta, lines[l].theta) > 30) continue;
          if (pairGap(lines[k], lines[l]) < minGap) continue;

          const p0 = intersect(lines[i], lines[k]);
          const p1 = intersect(lines[i], lines[l]);
          const p2 = intersect(lines[j], lines[l]);
          const p3 = intersect(lines[j], lines[k]);
          if (!p0 || !p1 || !p2 || !p3) continue;

          const found = frame([p0, p1, p2, p3]);
          if (found && found.score > bestScore) {
            bestScore = found.score;
            bestQuad = found.q;
          }
        }
      }
    }
  }
  if (!bestQuad) return paperCorners(unreached.surface, gx, gy, rgba, w, h);

  // Lines of text parallel to a side can crowd the page's own edge out of the kept lines, so a side on one moves out to the first line past it that does not cut the paper.
  for (let s = 0; s < 4; s++) {
    if (!cutsPaper(bestQuad, s, rgba, w, h)) continue;
    const q: Quad = bestQuad;
    const side = lineThrough(q[s], q[(s + 1) % 4]);
    const before = lineThrough(q[(s + 3) % 4], q[s]);
    const after = lineThrough(q[(s + 1) % 4], q[(s + 2) % 4]);
    const mx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
    const my = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
    const { nx, ny } = framePaper(q, rgba, w, h).sides[s];
    // Distance from the frame's middle to where the line crosses the side's outward normal.
    const reach = (l: Line) => (l.rho - mx * Math.cos(l.theta) - my * Math.sin(l.theta)) / (nx * Math.cos(l.theta) + ny * Math.sin(l.theta));
    const past = peaks
      .filter((l) => angleDiffDeg(l.theta, side.theta) <= SECTOR_DEG && reach(l) > reach(side))
      .sort((a, b) => reach(a) - reach(b));
    for (const l of past) {
      const a = intersect(before, l);
      const b = intersect(l, after);
      if (!a || !b) continue;
      const moved = [...q] as Quad;
      moved[s] = a;
      moved[(s + 1) % 4] = b;
      const found = frame(moved);
      if (!found || cutsPaper(moved, s, rgba, w, h)) continue;
      // Keeps the corner order the later sides' indices rely on.
      bestQuad = moved;
      break;
    }
  }

  let cutsPatch = false;
  if (patchFrame) {
    let covered = 0;
    forEachHullPixel(bestQuad, w, h, (x, y) => {
      if (unreached.inPatch(y * w + x)) covered++;
    });
    cutsPatch = covered < MIN_LINE_PATCH_COVERAGE * unreached.size;
  }

  // A fold gives the line search an inner edge, so a turned-away frame may still have a page round it.
  if (
    cutsPatch ||
    endsAtBand(bestQuad, rgba, w, h) ||
    liesAcrossPage(bestQuad, rgba, w, h) ||
    runsOnPast(bestQuad, unreached.inPatch, rgba, w, h) ||
    endsAtBandEdge(bestQuad, gx, gy, rgba, w, h, true) ||
    crossesPage(bestQuad, rgba, w, h)
  )
    return paperCorners(unreached.surface, gx, gy, rgba, w, h, true);
  return refineFrame(bestQuad, gx, gy, w, h);
}

/** The frame round the brightest paper joined to the photo's middle, or null when paper spills past it or the surface beyond it is uneven; stricter, and with a margin, after `lineFrameRejected`. It is not fitted to the edges, which would pull a side moved out round a curl back in. */
function paperCorners(
  surface: Uint8Array,
  gx: Int16Array,
  gy: Int16Array,
  rgba: Uint8Array,
  w: number,
  h: number,
  lineFrameRejected = false,
): Quad | null {
  const patchFrame = patchCorners(paperPatch(rgba, w, h), gx, gy, rgba, w, h, true);
  if (!patchFrame) return null;
  const { q } = patchFrame;
  const spill = paperPast(q, rgba, w, h, LOOSE_KEPT);
  if (spill && spill.past.reduce((a, b) => a + b) >= MAX_LOOSE_PAST * spill.all) return null;
  const { at, medianColour, sides } = framePaper(q, rgba, w, h);
  const shareOfPoints = (test: (x: number, y: number, nx: number, ny: number) => boolean) =>
    sides.map(({ nx, ny, points }) => points.filter(({ x, y }) => test(x, y, nx, ny)).length / points.length);
  const reached = shareOfPoints(
    (x, y, nx, ny) =>
      RING.filter((d) => {
        const o = at(x + nx * d, y + ny * d);
        return o < 0 || surface[o / 4] === 1;
      }).length >
      RING.length / 2,
  );
  const alike = shareOfPoints((x, y, nx, ny) => {
    const [near, far] = [JUST_PAST, FARTHER_PAST].map((ds) => medianColour(ds.map((d) => at(x + nx * d, y + ny * d))));
    return !near || !far || !unlikeSurface(near, far);
  });
  const minAlikePast = lineFrameRejected ? MIN_ALIKE_AFTER_REJECTION : MIN_ALIKE_PAST;
  if (!reached.every((v) => v >= RING_SHARE) || !alike.every((v) => v >= minAlikePast)) return null;
  return lineFrameRejected ? enclosing(q, q, PAPER_EDGE_MARGIN) : q;
}

/** When no page stands out, the corners are the whole photo's. */
export async function findPage(uri: string): Promise<FoundPage> {
  const image = await readPage(uri);
  try {
    return findPageInImage(image);
  } finally {
    image.dispose();
  }
}

/** Holds the captured image between finding the corners and saving the adjusted crop. */
export async function reviewPhoto(uri: string) {
  const bytes = await new File(uri).bytes();
  const image = decodePage(bytes);
  let source: { image: SkImage; bytes: Uint8Array } | undefined = { image, bytes };
  try {
    return {
      ...findPageInImage(image),
      crop(corners: Quad, dest: string) {
        const captured = source;
        source = undefined;
        // The camera file is still available if a previous save failed.
        return captured
          ? writeCrop(captured.image, captured.bytes, corners, dest)
          : cropPage(uri, corners, dest);
      },
      dispose() {
        source?.image.dispose();
        source = undefined;
      },
    };
  } catch (error) {
    image.dispose();
    throw error;
  }
}

function findPageInImage(image: SkImage): FoundPage {
  const width = image.width();
  const height = image.height();
  const scale = Math.min(1, SEARCH_LONG_SIDE / Math.max(width, height));
  const sw = Math.round(width * scale);
  const sh = Math.round(height * scale);
  const small = shrunkCopy(image, sw, sh);
  let rgba: Uint8Array | null;
  try {
    rgba = small.readPixels(0, 0, { width: sw, height: sh, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul }) as Uint8Array | null;
  } finally {
    small.dispose();
  }
  if (!rgba) throw new Error('unreadable page');

  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
  const found = pageCorners(rgba, sw, sh);
  const corners = found
    ? (found.map((p) => ({
        x: clamp((p.x * width) / sw, width),
        y: clamp((p.y * height) / sh, height),
      })) as Quad)
    : whole(width, height);
  return { width, height, corners };
}

/** The 3x3 matrix, row by row, that moves each `from` point onto the matching `to` point. */
function perspective(from: Quad, to: Quad): number[] {
  // Eight equations in the matrix's eight unknowns (the ninth is 1), solved by elimination.
  const rows: number[][] = [];
  from.forEach(({ x, y }, i) => {
    const { x: u, y: v } = to[i];
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  for (let c = 0; c < 8; c++) {
    const pivot = rows.slice(c).reduce((b, r, i) => (Math.abs(r[c]) > Math.abs(rows[b][c]) ? c + i : b), c);
    [rows[c], rows[pivot]] = [rows[pivot], rows[c]];
    if (Math.abs(rows[c][c]) < 1e-12) throw new Error('corners are in a line');
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = rows[r][c] / rows[c][c];
      for (let k = c; k < 9; k++) rows[r][k] -= f * rows[c][k];
    }
  }
  return [...rows.map((r, i) => r[8] / r[i]), 1];
}

// A phone's main camera has a focal length of about 0.72 of the photo's long side (24 to 28 mm equivalent);
// a cropped photo keeps that side.
const FOCAL_PER_LONG_SIDE = 0.72;
// How far the focal length read from the corners may stray from that: it is noisy on a page seen nearly flat.
const FOCAL_SPREAD = 1.25;

type Vec = [number, number, number];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Width over height of the rectangle whose photo is `corners`, from the camera's perspective
 * (Zhang and He, "Whiteboard scanning and image enhancement", 2007). NaN when the corners are in a line.
 */
export function pageAspect([tl, tr, br, bl]: Quad, width: number, height: number): number {
  const [m1, m2, m3, m4] = [tl, tr, bl, br].map(({ x, y }): Vec => [x - width / 2, y - height / 2, 1]);
  const k2 = dot(cross(m1, m4), m3) / dot(cross(m2, m4), m3);
  const k3 = dot(cross(m1, m4), m2) / dot(cross(m3, m4), m2);
  const n2 = m2.map((v, i) => k2 * v - m1[i]);
  const n3 = m3.map((v, i) => k3 * v - m1[i]);
  const prior = FOCAL_PER_LONG_SIDE * Math.max(width, height);
  // Two sides that are parallel, or within 1% of it, leave the focal length unknown.
  const parallel = Math.abs(k2 - 1) < 0.01 || Math.abs(k3 - 1) < 0.01;
  const f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
  const f = !parallel && f2 > 0 ? Math.min(prior * FOCAL_SPREAD, Math.max(prior / FOCAL_SPREAD, Math.sqrt(f2))) : prior;
  return Math.sqrt(((n2[0] ** 2 + n2[1] ** 2) / f ** 2 + n2[2] ** 2) / ((n3[0] ** 2 + n3[1] ** 2) / f ** 2 + n3[2] ** 2));
}

/** Whether a JPEG has no EXIF block: a PDF shows EXIF-turned pixels sideways. */
function isPlainJpeg(b: Uint8Array): boolean {
  if (b[0] !== 0xff || b[1] !== 0xd8) return false;
  for (let i = 2; i + 9 < b.length && b[i] === 0xff; i += 2 + ((b[i + 2] << 8) | b[i + 3])) {
    const marker = b[i + 1];
    if (marker === 0xe1) return false;
    // Start-of-frame markers, all but DHT (c4), JPG (c8) and DAC (cc).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return true;
  }
  return false;
}

const isWhole = (corners: Quad, width: number, height: number) =>
  whole(width, height).every((p, i) => p.x === corners[i].x && p.y === corners[i].y);

/**
 * Cuts the page inside `corners` out of the photo, straightens it, stands its text upright and writes
 * it to `dest` as a JPEG: one encode in all, none for an upright whole photo with no EXIF block.
 */
export async function cropPage(uri: string, corners: Quad, dest: string): Promise<void> {
  const photo = await new File(uri).bytes();
  await writeCrop(decodePage(photo), photo, corners, dest);
}

async function writeCrop(decoded: SkImage, photo: Uint8Array, corners: Quad, dest: string): Promise<void> {
  let image: SkImage | undefined = decoded;
  let surface: SkSurface | undefined;
  let page: SkImage | undefined;
  let upright: SkImage | undefined;
  try {
    const wholePhoto = isWhole(corners, image.width(), image.height());
    if (wholePhoto) {
      page = image;
    } else {
      surface = straightened(image, corners);
      image.dispose();
      image = undefined;
      page = surface.makeImageSnapshot();
    }
    const turns = uprightTurns(page);
    if (surface) {
      // The orientation reader's small copies depend on the size of the full perspective draw.
      const crop = edgeCrop(surface);
      if (crop) {
        page.dispose();
        page = undefined;
        page = surface.makeImageSnapshot(crop);
      }
      surface.dispose();
      surface = undefined;
    }
    if (!turns && wholePhoto && isPlainJpeg(photo)) return await new File(dest).write(photo);
    upright = turns ? turnedImage(page, turns) : page;
    await writeJpeg(dest, upright.encodeToBytes(ImageFormat.JPEG, 90));
  } finally {
    for (const o of new Set([image, surface, page, upright])) o?.dispose();
  }
}

/** Unsure or unable to read the text, the page stays as it is: turning an upright page is worse than missing a turned one. */
function uprightTurns(page: SkImage): number {
  try {
    return readUpright(page).turns;
  } catch {
    return 0;
  }
}

function straightened(image: SkImage, corners: Quad): SkSurface {
  const [tl, tr, br, bl] = corners;
  const length = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const across = Math.max(length(tl, tr), length(bl, br));
  const down = Math.max(length(tl, bl), length(tr, br));
  const found = pageAspect(corners, image.width(), image.height());
  const aspect = found > 0 && Number.isFinite(found) ? found : across / down;
  // Tall enough that neither side is shrunk, but no more pixels than the photo has.
  const tall = Math.min(Math.max(down, across / aspect), Math.sqrt((image.width() * image.height()) / aspect));
  const w = Math.max(1, Math.round(tall * aspect));
  const h = Math.max(1, Math.round(tall));
  const matrix = Skia.Matrix(perspective(corners, whole(w, h)));
  // Catmull-Rom: on pages enlarged from tilted photos it came 21% nearer the true print than bilinear (#101).
  const shader = image.makeShaderCubic(TileMode.Clamp, TileMode.Clamp, 0, 1 / 2, matrix);
  const paint = Skia.Paint();
  paint.setShader(shader);
  const surface = Skia.Surface.Make(w, h)!;
  try {
    surface.getCanvas().drawPaint(paint);
    return surface;
  } catch (error) {
    surface.dispose();
    throw error;
  } finally {
    for (const o of [matrix, shader, paint]) o.dispose();
  }
}

function edgeCrop(surface: SkSurface) {
  const canvas = surface.getCanvas();
  const w = surface.width();
  const h = surface.height();
  const top = edgeTrim(canvas, w, h, false, false);
  const right = edgeTrim(canvas, w, h, true, true);
  const bottom = edgeTrim(canvas, w, h, false, true);
  const left = edgeTrim(canvas, w, h, true, false);
  if (top || right || bottom || left) return Skia.XYWHRect(left, top, w - left - right, h - top - bottom);
}

function edgeTrim(canvas: SkCanvas, w: number, h: number, vertical: boolean, far: boolean): number {
  const along = vertical ? h : w;
  const across = vertical ? w : h;
  const start = Math.ceil(along * 0.05);
  const end = Math.floor(along * 0.95);
  const limit = Math.min(24, Math.floor(across / 4) - 4);
  if (limit < 8 || end <= start) return 0;
  const depth = limit + 4;
  const width = vertical ? depth : along;
  const height = vertical ? along : depth;
  const pixels = canvas.readPixels(vertical && far ? w - depth : 0, !vertical && far ? h - depth : 0, {
    width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul,
  });
  if (!pixels) return 0;

  const samples = Math.ceil((end - start) / 2);
  const dark = new Uint32Array(limit + 3);
  for (let a = start; a < end; a += 2) {
    const light = (d: number) => {
      const offset = far ? depth - 1 - d : d;
      const i = 4 * (vertical ? a * width + offset : offset * width + a);
      return (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
    };
    const paper = (light(limit) + light(limit + 1) + light(limit + 2) + light(limit + 3)) / 4;
    for (let d = 0; d < dark.length; d++) {
      if (light(d) < paper - 20) dark[d]++;
    }
  }

  const darkAt = (d: number) => (dark[d] + dark[d + 1] + dark[d + 2]) / (3 * samples);
  const outside = darkAt(0);
  // A wider cut needs evidence of a strip of desk nearly the full length of the side.
  if (outside >= 0.85) {
    for (let d = 4; d <= limit; d++) {
      if (darkAt(d) < 0.04) return d;
    }
  }
  const shallow = darkAt(4);
  const deep = darkAt(8);
  if (outside - Math.min(shallow, deep) < 0.10) return 0;
  return shallow <= deep + 0.04 ? 4 : 8;
}

async function writeJpeg(dest: string, bytes: Uint8Array | null) {
  // Native Skia returns null when encoding fails, whatever the type says.
  if (!bytes?.length) throw new Error('could not encode page');
  await new File(dest).write(bytes);
}
