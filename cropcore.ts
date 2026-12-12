import { AlphaType, ColorType, FilterMode, MipmapMode, Skia, type SkImage } from '@shopify/react-native-skia';

export type Point = { x: number; y: number };
type Quad = [Point, Point, Point, Point];
type Line = { nx: number; ny: number; distance: number };
const { abs, floor, hypot, max, min, round } = Math;

function median(values: number[]): number {
  return values.sort((a, b) => a - b)[values.length >> 1];
}

function otsu(histogram: Uint32Array, first = 0): number {
  const levels = histogram.subarray(first);
  const count = levels.reduce((n, frequency) => n + frequency, 0);
  const total = levels.reduce((sum, frequency, level) => sum + level * frequency, 0);
  let best = 0;
  let threshold = levels.length - 1;
  let below = 0;
  let sum = 0;
  for (let level = 0; level < levels.length - 1; level++) {
    below += levels[level];
    sum += level * levels[level];
    if (!below || below === count) continue;
    const separation = (sum * count - total * below) ** 2 / (below * (count - below));
    if (separation > best) {
      best = separation;
      threshold = level;
    }
  }
  return first + threshold;
}

function edgeRegions(luma: Uint8Array, width: number, height: number): Uint8Array {
  const regions = new Uint8Array(luma.length).fill(1);
  const dilated = new Uint8Array(luma.length);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1, i = y * width + 1; x < width - 1; x++, i++) {
      const top = i - width;
      const bottom = i + width;
      const dx = luma[top + 1] - luma[top - 1] + 2 * (luma[i + 1] - luma[i - 1]) + luma[bottom + 1] - luma[bottom - 1];
      const dy = luma[bottom - 1] + 2 * luma[bottom] + luma[bottom + 1] - luma[top - 1] - 2 * luma[top] - luma[top + 1];
      if (dx * dx + dy * dy < 40 * 40) continue;
      for (let row = top; row <= bottom; row += width) dilated.fill(1, row - 1, row + 2);
    }
  }
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1, i = y * width + 1; x < width - 1; x++, i++) {
      const closed =
        dilated[i - width - 1] & dilated[i - width] & dilated[i - width + 1] &
        dilated[i - 1] & dilated[i] & dilated[i + 1] &
        dilated[i + width - 1] & dilated[i + width] & dilated[i + width + 1];
      regions[i] = 1 - closed;
    }
  }
  return regions;
}

function cross(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function convexHull(points: Point[]): Point[] {
  points.sort((a, b) => a.x - b.x || a.y - b.y);
  function chain(ordered: Point[]): Point[] {
    const result: Point[] = [];
    for (const point of ordered) {
      while (result.length > 1 && cross(result[result.length - 2], result[result.length - 1], point) <= 0) result.pop();
      result.push(point);
    }
    return result.slice(0, -1);
  }
  return chain(points).concat(chain(points.reverse()));
}

function largestQuad(hull: Point[]): Quad | undefined {
  let quad: Quad | undefined;
  let best = 0;
  const n = hull.length;
  // Each diagonal splits the quad into two triangles whose areas can be maximized independently.
  for (let a = 0; a < n - 3; a++) {
    let b = a + 1;
    let d = a + 3;
    for (let c = a + 2; c < n - 1; c++) {
      while (b + 1 < c && cross(hull[a], hull[b + 1], hull[c]) >= cross(hull[a], hull[b], hull[c])) b++;
      d = max(d, c + 1);
      while (d + 1 < n && cross(hull[a], hull[c], hull[d + 1]) >= cross(hull[a], hull[c], hull[d])) d++;
      const area = cross(hull[a], hull[b], hull[c]) + cross(hull[a], hull[c], hull[d]);
      if (area > best) {
        best = area;
        quad = [hull[a], hull[b], hull[c], hull[d]];
      }
    }
  }
  const hullArea = hull.slice(1).reduce((area, point, i) => area + cross(hull[0], hull[i], point), 0);
  return best >= 0.78 * hullArea ? quad : undefined;
}

function sideEdge(a: Point, b: Point, luma: Uint8Array, width: number, height: number, maxOffset = 5, sign = 0, minSupported = 13): { line: Line; supported: number; score: number } | undefined {
  const { nx, ny, distance } = sideLine(a, b);
  let best = 0;
  let bestSupported = 0;
  let line: Line | undefined;
  for (let offset = -maxOffset; offset <= maxOffset; offset++) {
    let score = 0;
    let supported = 0;
    for (let step = 1; step <= 24; step++) {
      const t = step / 25;
      const x = a.x + (b.x - a.x) * t + nx * offset;
      const y = a.y + (b.y - a.y) * t + ny * offset;
      if (x < 2 || x >= width - 2 || y < 2 || y >= height - 2) continue;
      const inside = round(y + 1.5 * ny) * width + round(x + 1.5 * nx);
      const outside = round(y - 1.5 * ny) * width + round(x - 1.5 * nx);
      const contrast = sign ? (luma[inside] - luma[outside]) * sign : abs(luma[inside] - luma[outside]);
      if (contrast >= 10) supported++;
      if (contrast > 0) score += min(contrast, 32);
    }
    if (supported >= minSupported && score > best) {
      best = score;
      bestSupported = supported;
      line = { nx, ny, distance: distance + offset };
    }
  }
  return line ? { line, supported: bestSupported, score: best } : undefined;
}

function intersect(a: Line, b: Line): Point | undefined {
  const determinant = a.nx * b.ny - a.ny * b.nx;
  if (abs(determinant) < 1e-6) return;
  return {
    x: (a.distance * b.ny - b.distance * a.ny) / determinant,
    y: (a.nx * b.distance - b.nx * a.distance) / determinant,
  };
}

function clampCorner(point: Point | undefined, width: number, height: number): Point | undefined {
  if (!point || point.x < -3 || point.x > width + 3 || point.y < -3 || point.y > height + 3) return;
  return { x: min(width, max(0, point.x)), y: min(height, max(0, point.y)) };
}

function sideLine(a: Point, b: Point): Line {
  const length = hypot(b.x - a.x, b.y - a.y);
  const nx = (a.y - b.y) / length;
  const ny = (b.x - a.x) / length;
  return { nx, ny, distance: nx * a.x + ny * a.y };
}

function fitSide(a: Point, b: Point, left: Int32Array, right: Int32Array): Line {
  const { nx, ny, distance } = sideLine(a, b);
  const length = hypot(b.x - a.x, b.y - a.y);
  const samples: [number, number][] = [];
  for (let step = 2; step <= 22; step++) {
    const t = step / 24;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    for (let offset = -30; offset <= 30; offset++) {
      const row = floor(y + ny * offset);
      const col = floor(x + nx * offset);
      if (row < 0 || row >= right.length || col < left[row] || col > right[row]) continue;
      samples.push([length * t, offset]);
      break;
    }
  }
  const slopes: number[] = [];
  for (let i = 0; i < samples.length; i++) {
    for (let j = i + 1; j < samples.length; j++) {
      slopes.push((samples[j][1] - samples[i][1]) / (samples[j][0] - samples[i][0]));
    }
  }
  if (!slopes.length) return { nx, ny, distance };
  const slope = median(slopes);
  // Fit toward the outside so the crop keeps the paper along slightly curved edges.
  const offsets = samples.map(([along, offset]) => offset - slope * along).sort((x, y) => x - y);
  const x = nx - slope * ny;
  const y = ny + slope * nx;
  return { nx: x, ny: y, distance: x * a.x + y * a.y + offsets[floor(0.15 * offsets.length)] };
}

const sideSamples = 24;
const minTrimEdge = 0.9;
const neutralSpread = 15;
const areaGain = 1.15;
// A protrusion (a leg or tab touching the page) drags hull corners outward. The fitted sides pull a corner in only when they are edges nearly all along, which a wavy or ragged page does not give.
const minTrim = 0.03;
function trimCorners(quad: Quad, width: number, height: number, left: Int32Array, right: Int32Array, luma: Uint8Array): Quad {
  const fitted = quad.map((point, i) => fitSide(point, quad[(i + 1) % 4], left, right));
  const centre = { x: (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4, y: (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4 };
  const edgeSamples = (a: Point, b: Point) => sideEdge(a, b, luma, width, height, undefined, 0, 0)?.supported ?? 0;
  return quad.map((corner, i) => {
    const moved = clampCorner(intersect(fitted[(i + 3) % 4], fitted[i]), width, height);
    if (!moved || hypot(moved.x - corner.x, moved.y - corner.y) <= minTrim * hypot(width, height)) return corner;
    if (hypot(moved.x - centre.x, moved.y - centre.y) >= hypot(corner.x - centre.x, corner.y - centre.y)) return corner;
    const prev = quad[(i + 3) % 4];
    const next = quad[(i + 1) % 4];
    const now = edgeSamples(prev, corner) + edgeSamples(corner, next);
    const trimmed = edgeSamples(prev, moved) + edgeSamples(moved, next);
    return trimmed > now && trimmed >= minTrimEdge * 2 * sideSamples ? moved : corner;
  }) as Quad;
}

function refine(quad: Quad, hull: Point[], luma: Uint8Array, width: number, height: number, left: Int32Array, right: Int32Array, edgesOnAllSides = false): Quad | undefined {
  const lines = quad.map((point, i) => sideEdge(point, quad[(i + 1) % 4], luma, width, height)?.line);
  const supported = lines.filter(Boolean).length;
  if (!supported || (edgesOnAllSides && supported < 4)) return;
  const sides = lines.map((line, i) => {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    // With one confirmed edge, the segmented patch may include the surface under the page.
    if (supported === 1) return line ?? fitSide(a, b, left, right);
    const base = sideLine(a, b);
    const side = line ?? base;
    const { nx, ny, distance } = side;
    const halfPixel = (abs(nx) + abs(ny)) / 2;
    const outer = hull.reduce((d, p) => min(d, nx * p.x + ny * p.y - halfPixel), distance);
    const limit = 0.03 * quadArea(quad) / hypot(b.x - a.x, b.y - a.y);
    return { nx, ny, distance: max(min(distance, base.distance) - limit, outer) };
  });
  const corners: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const a = sides[(i + 3) % 4];
    const b = sides[i];
    if (a.nx * b.ny - a.ny * b.nx <= 0) return;
    const corner = clampCorner(intersect(a, b), width, height);
    if (!corner) return;
    corners.push(corner);
  }
  return [corners[0], corners[1], corners[2], corners[3]];
}

function quadArea(quad: Quad): number {
  return (cross(quad[0], quad[1], quad[2]) + cross(quad[0], quad[2], quad[3])) / 2;
}

function inQuad(quad: Quad, x: number, y: number): boolean {
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    if ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) < 0) return false;
  }
  return true;
}

const surfaceInside = 5;
const surfaceNear = 6;
const surfaceFar = 10;
const minSurfaceStep = 10;

function hasSurfaceStep(a: Point, b: Point, line: Line, luma: Uint8Array, width: number, height: number, sign: number): boolean {
  const { nx, ny, distance } = sideLine(a, b);
  const offset = line.distance - distance;
  const inside: number[] = [];
  const near: number[] = [];
  const far: number[] = [];
  const sample = (x: number, y: number) => {
    const px = round(x);
    const py = round(y);
    return px >= 0 && px < width && py >= 0 && py < height ? luma[py * width + px] : undefined;
  };
  for (let step = 2; step <= 23; step++) {
    const t = step / 25;
    const x = a.x + (b.x - a.x) * t + nx * offset;
    const y = a.y + (b.y - a.y) * t + ny * offset;
    const inner = sample(x + surfaceInside * nx, y + surfaceInside * ny);
    const outer = sample(x - surfaceNear * nx, y - surfaceNear * ny);
    if (inner === undefined || outer === undefined) continue;
    inside.push(inner);
    near.push(outer);
    const farther = sample(x - surfaceFar * nx, y - surfaceFar * ny);
    if (farther !== undefined) far.push(farther);
  }
  if (inside.length < 8) return false;
  const paper = median(inside);
  if ((paper - median(near)) * sign < minSurfaceStep) return false;
  // A thin dark crack (a plank gap) lies between two like surfaces, so the step must hold further out too.
  return far.length < 8 || (paper - median(far)) * sign >= minSurfaceStep;
}

function bounds(quad: Quad, width: number, height: number) {
  const xs = quad.map((p) => p.x);
  const ys = quad.map((p) => p.y);
  return {
    minX: max(0, floor(min(...xs))),
    maxX: min(width - 1, round(max(...xs))),
    minY: max(0, floor(min(...ys))),
    maxY: min(height - 1, round(max(...ys))),
  };
}

function quadChroma(quad: Quad, chroma: Int16Array, width: number, height: number): number {
  const { minX, maxX, minY, maxY } = bounds(quad, width, height);
  const values: number[] = [];
  for (let y = minY; y <= maxY; y += 3) {
    for (let x = minX; x <= maxX; x += 3) {
      if (inQuad(quad, x, y)) values.push(chroma[y * width + x]);
    }
  }
  return values.length ? median(values) : 0;
}

const maxLumaSpread = 15;
const maxChromaGap = 16;
const maxRedBlueGap = 40;
const minDeskMargin = 0.02;

function isEvenPageColour(current: Quad, updated: Quad, luma: Uint8Array, chroma: Int16Array, width: number, height: number, pageChroma: number): boolean {
  const { minX, maxX, minY, maxY } = bounds(updated, width, height);
  const addedLuma: number[] = [];
  const addedChroma: number[] = [];
  for (let y = minY; y <= maxY; y += 2) {
    for (let x = minX; x <= maxX; x += 2) {
      if (!inQuad(updated, x, y) || inQuad(current, x, y)) continue;
      const i = y * width + x;
      addedLuma.push(luma[i]);
      addedChroma.push(chroma[i]);
    }
  }
  if (addedLuma.length < 12) return false;
  const medLuma = median(addedLuma);
  const mad = median(addedLuma.map((v) => abs(v - medLuma)));
  return mad <= maxLumaSpread && abs(median(addedChroma) - pageChroma) <= maxChromaGap;
}

function extendShadowCorner(quad: Quad, luma: Uint8Array, chroma: Int16Array, width: number, height: number): Quad {
  // Opposite sides have opposing normals, so dot products near -1 are nearly parallel.
  const parallelDot = -0.98;
  const closeDot = -0.96;
  const nearParallelDot = -0.95;
  const minDotGain = 0.02;

  let pos = 0;
  let neg = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    pos += sideEdge(a, b, luma, width, height, 2, 1, 15)?.score ?? 0;
    neg += sideEdge(a, b, luma, width, height, 2, -1, 15)?.score ?? 0;
  }
  const sign = pos >= neg ? 1 : -1;
  const diag = hypot(width, height);
  let current: Quad = quad;
  let pageChroma = quadChroma(current, chroma, width, height);

  for (let i = 0; i < 4; i++) {
    const prev = current[(i + 3) % 4];
    const curr = current[i];
    const next = current[(i + 1) % 4];
    const opp = current[(i + 2) % 4];
    let bestQuad: Quad | undefined;
    let bestScore = 0;

    for (let dir = 0; dir < 2; dir++) {
      const anchor = dir === 0 ? prev : next;
      const other = dir === 0 ? next : prev;
      const rayLen = hypot(curr.x - anchor.x, curr.y - anchor.y);
      if (rayLen < 10) continue;
      const ux = (curr.x - anchor.x) / rayLen;
      const uy = (curr.y - anchor.y) / rayLen;
      const oppLine = dir === 0 ? sideLine(opp, prev) : sideLine(next, opp);
      const oldA = dir === 0 ? curr : other;
      const oldB = dir === 0 ? other : curr;
      const oldClose = sideLine(oldA, oldB);
      const oldDot = oldClose.nx * oppLine.nx + oldClose.ny * oppLine.ny;
      const oldEdge = sideEdge(oldA, oldB, luma, width, height, 5, sign, 15);
      if (oldDot <= parallelDot && oldEdge) continue;
      const oldScore = oldEdge?.score ?? 0;

      for (let s = round(0.04 * diag); s <= diag * 0.5; s += 3) {
        const px = curr.x + ux * s;
        const py = curr.y + uy * s;
        if (px < 1 || px >= width - 1 || py < 1 || py >= height - 1) break;
        const pred = { x: px, y: py };
        const a = dir === 0 ? pred : other;
        const b = dir === 0 ? other : pred;
        const closeBase = sideLine(a, b);
        const newDot = closeBase.nx * oppLine.nx + closeBase.ny * oppLine.ny;
        if (oldDot <= parallelDot ? newDot >= oldDot : newDot > closeDot || newDot >= oldDot - minDotGain) continue;

        const close = sideEdge(a, b, luma, width, height, 12, sign, 15);
        if (!close || (oldDot <= nearParallelDot && close.score <= oldScore)) continue;
        if (!hasSurfaceStep(a, b, close.line, luma, width, height, sign)) continue;

        const extA = dir === 0 ? curr : pred;
        const extB = dir === 0 ? pred : curr;
        const ext = sideEdge(extA, extB, luma, width, height, 12, sign, 10);
        if (!ext) continue;

        const total = close.score + 0.5 * ext.score;
        if (total <= bestScore) continue;
        const newCurr = clampCorner(intersect(dir === 0 ? ext.line : close.line, dir === 0 ? close.line : ext.line), width, height);
        const newOther = clampCorner(intersect(close.line, dir === 0 ? sideLine(next, opp) : sideLine(opp, prev)), width, height);
        if (!newCurr || !newOther) continue;

        const updated: Quad = [...current] as Quad;
        updated[i] = newCurr;
        updated[dir === 0 ? (i + 1) % 4 : (i + 3) % 4] = newOther;
        if (quadArea(updated) <= quadArea(current) * 1.01) continue;
        if (!isEvenPageColour(current, updated, luma, chroma, width, height, pageChroma)) continue;
        bestScore = total;
        bestQuad = updated;
      }
    }
    if (bestQuad) {
      current = bestQuad;
      pageChroma = quadChroma(current, chroma, width, height);
    }
  }
  return current;
}

// Sets every pixel not reachable from the border through unset pixels, so print inside a page stops counting as a hole.
function fillHoles(mask: Uint8Array, width: number, height: number): void {
  const outside = new Uint8Array(mask.length);
  const stack = new Int32Array(mask.length);
  let top = 0;
  const push = (i: number) => {
    if (mask[i] || outside[i]) return;
    outside[i] = 1;
    stack[top++] = i;
  };
  for (let x = 0; x < width; x++) {
    push(x);
    push((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    push(y * width);
    push(y * width + width - 1);
  }
  while (top) {
    const i = stack[--top];
    const x = i % width;
    if (x) push(i - 1);
    if (x < width - 1) push(i + 1);
    if (i >= width) push(i - width);
    if (i < mask.length - width) push(i + width);
  }
  for (let i = 0; i < mask.length; i++) mask[i] = outside[i] ? 0 : 1;
}

function largestPage(mask: Uint8Array, luma: Uint8Array, width: number, height: number, runs: Int32Array, mergeSplit = false, edgesOnAllSides = false): Quad | undefined {
  const neighbors = [-width, width];
  const minimumArea = 0.15 * mask.length;
  // Print and edge pixels leave holes, so measure the final area on the fitted quad.
  let bestSize = minimumArea / 2;
  let best: Quad | undefined;
  let tail = 0;
  let size = 0;
  let touchesBorder = false;
  const splitParts: { runs: number[]; size: number }[] = [];
  function enqueueRun(index: number) {
    const row = index - index % width;
    let first = index;
    let last = index;
    while (first > row && mask[first - 1]) first--;
    while (last < row + width - 1 && mask[last + 1]) last++;
    mask.fill(0, first, last + 1);
    runs[tail++] = first;
    runs[tail++] = last;
    size += last - first + 1;
    if (first === row || last === row + width - 1 || row === 0 || row === mask.length - width) touchesBorder = true;
    return last;
  }
  function fitRuns(slice: Int32Array | number[], length: number, area: number): Quad | undefined {
    // Only the leftmost and rightmost pixel of each row can lie on the hull.
    const left = new Int32Array(height).fill(width);
    const right = new Int32Array(height).fill(-1);
    for (let i = 0; i < length; i += 2) {
      const y = (slice[i] / width) | 0;
      left[y] = min(left[y], slice[i] % width);
      right[y] = max(right[y], slice[i + 1] % width);
    }
    const points: Point[] = [];
    for (let y = 0; y < height; y++) {
      if (right[y] < 0) continue;
      points.push({ x: left[y] + 0.5, y: y + 0.5 });
      if (right[y] > left[y]) points.push({ x: right[y] + 0.5, y: y + 0.5 });
    }
    const hull = convexHull(points);
    const largest = largestQuad(hull);
    if (!largest || area < 0.35 * quadArea(largest)) return;
    const quad = trimCorners(largest, width, height, left, right, luma);
    const page = refine(quad, hull, luma, width, height, left, right, edgesOnAllSides);
    return page && quadArea(page) >= minimumArea ? page : undefined;
  }
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    tail = 0;
    size = 0;
    touchesBorder = false;
    enqueueRun(start);
    for (let read = 0; read < tail; read += 2) {
      for (const offset of neighbors) {
        const first = runs[read] + offset;
        const last = runs[read + 1] + offset;
        if (first < 0 || last >= mask.length) continue;
        for (let i = first; i <= last; i++) {
          if (mask[i]) i = enqueueRun(i);
        }
      }
    }
    if (touchesBorder) continue;
    if (mergeSplit && size >= minimumArea / 2) splitParts.push({ runs: Array.from(runs.subarray(0, tail)), size });
    if (size < bestSize) continue;
    const page = fitRuns(runs, tail, size);
    if (page) {
      best = page;
      bestSize = size;
    }
  }
  // A shadow across the page can split its edge-enclosed interior into two regions.
  if (mergeSplit && splitParts.length >= 2) {
    splitParts.sort((a, b) => b.size - a.size);
    const merged = fitRuns(splitParts[0].runs.concat(splitParts[1].runs), splitParts[0].runs.length + splitParts[1].runs.length, splitParts[0].size + splitParts[1].size);
    if (merged && (!best || quadArea(merged) > quadArea(best) * areaGain)) best = merged;
  }
  return best;
}

export function findPageCore(image: SkImage): { corners: Quad } {
  const w = image.width();
  const h = image.height();
  const whole: Quad = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  const scale = min(1, 300 / max(w, h));
  const width = round(w * scale);
  const height = round(h * scale);
  if (width < 5 || height < 5) return { corners: whole };

  const surface = Skia.Surface.Make(width, height);
  if (!surface) return { corners: whole };
  const canvas = surface.getCanvas();
  canvas.drawImageRectOptions(image, Skia.XYWHRect(0, 0, w, h), Skia.XYWHRect(0, 0, width, height), FilterMode.Linear, MipmapMode.None);
  const rgba = canvas.readPixels(0, 0, { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul });
  surface.dispose();
  if (!rgba) return { corners: whole };

  const luma = new Uint8Array(width * height);
  const chroma = new Int16Array(luma.length);
  const saturation = new Uint8Array(luma.length);
  const spreads = new Uint32Array(256);
  const paper = new Uint8Array(luma.length);
  const distance = new Uint8Array(luma.length);
  const histogram = new Uint32Array(256);
  const distances = new Uint32Array(256);
  const edgeLuma: number[] = [];
  const edgeChroma: number[] = [];
  for (let y = 0, i = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++, p += 4) {
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const value = (54 * r + 183 * g + 19 * b) >> 8;
      luma[i] = value;
      chroma[i] = r - b;
      histogram[value]++;
      const spread = max(r, g, b) - min(r, g, b);
      saturation[i] = spread;
      spreads[spread]++;
      if (spread <= 80) paper[i] = value;
      if (!x || x === width - 1 || !y || y === height - 1) {
        edgeLuma.push(value);
        edgeChroma.push(r - b);
      }
    }
  }
  const backgroundLuma = median(edgeLuma);
  const backgroundChroma = median(edgeChroma);
  for (let i = 0; i < distance.length; i++) {
    const value = min(255, (abs(luma[i] - backgroundLuma) >> 1) + 2 * abs(chroma[i] - backgroundChroma));
    distance[i] = value;
    distances[value]++;
  }
  const mask = new Uint8Array(luma.length);
  // Each row can start at most one run for every two pixels, rounded up.
  const runs = new Int32Array((width + width % 2) * height);
  function segmentedPage(values: Uint8Array, threshold: number, edgesOnAllSides = false) {
    for (let i = 0; i < values.length; i++) mask[i] = values[i] > threshold ? 1 : 0;
    return largestPage(mask, luma, width, height, runs, false, edgesOnAllSides);
  }
  const threshold = otsu(histogram);
  const contrast = otsu(distances);
  for (let i = 0; i < mask.length; i++) mask[i] = paper[i] > threshold || distance[i] > contrast ? 1 : 0;
  // A coloured cover on a neutral desk: its saturated margin outlines the page, and a tab of another colour is left out.
  function colouredPage() {
    const cutoff = otsu(spreads);
    const dominant = median(Array.from(chroma).filter((_, i) => saturation[i] > cutoff));
    for (let i = 0; i < mask.length; i++) mask[i] = saturation[i] > cutoff && abs(chroma[i] - dominant) <= maxRedBlueGap ? 1 : 0;
    fillHoles(mask, width, height);
    const page = largestPage(mask, luma, width, height, runs, false, true);
    // A coloured area that reaches the frame's edge is part of something larger than a page.
    const margin = minDeskMargin * max(width, height);
    return page?.every(({ x, y }) => x >= margin && x <= width - margin && y >= margin && y <= height - margin) ? page : undefined;
  }
  // Fingers can join bright paper to the frame and leave only a crease as an enclosed edge.
  function edgePage() {
    const edges = largestPage(edgeRegions(luma, width, height), luma, width, height, runs, true);
    if (!edges) return;
    for (let i = 0; i < mask.length; i++) mask[i] = paper[i] > threshold && saturation[i] <= neutralSpread ? 1 : 0;
    const neutral = largestPage(mask, luma, width, height, runs, false, true);
    return neutral && quadArea(neutral) > quadArea(edges) * areaGain ? neutral : edges;
  }
  let found = largestPage(mask, luma, width, height, runs);
  // A bright desk patch can join the page in the combined mask and leave a side without an edge.
  if (found && found.some((point, i, quad) => !sideEdge(point, quad[(i + 1) % 4], luma, width, height))) {
    const bright = segmentedPage(paper, threshold);
    const strong = minTrimEdge * sideSamples;
    found = bright && quadArea(bright) * areaGain >= quadArea(found) &&
      bright.every((point, i) => sideEdge(point, bright[(i + 1) % 4], luma, width, height, undefined, 0, strong))
      ? bright : segmentedPage(distance, contrast, true) ?? found;
  }
  found ??= segmentedPage(paper, threshold) ?? segmentedPage(distance, contrast) ??
    segmentedPage(paper, (threshold + otsu(histogram, threshold + 1)) >> 1) ??
    edgePage() ?? colouredPage();
  if (!found) return { corners: whole };
  const page = extendShadowCorner(found, luma, chroma, width, height);

  let start = 0;
  for (let i = 1; i < 4; i++) {
    if (page[i].x + page[i].y < page[start].x + page[start].y) start = i;
  }
  const full = (i: number) => {
    const { x, y } = page[(start + i) % 4];
    return { x: x * w / width, y: y * h / height };
  };
  return { corners: [full(0), full(1), full(2), full(3)] };
}
