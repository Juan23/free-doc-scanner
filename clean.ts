import {
  AlphaType, ColorType, FilterMode, MipmapMode, Skia, TileMode, type SkImage, type SkMatrix, type SkSurface,
} from '@shopify/react-native-skia';
import { File, Paths } from 'expo-file-system';
import { AppState } from 'react-native';

import type { Disposable } from './liveImages';
import { copyPage, heldPhoto, keepOriginal, originalOf, readPage, replacePage } from './scans';

/**
 * How to treat a page: leave it as photographed, clean it, or clean it to grey. `strength`, from 0
 * to 2, sets how much clean-up keeps: 0 Light, 1 Normal, 2 Strong, and in between, between them.
 */
export type Filter = { kind: 'original' | 'clean' | 'gray'; strength: number };

// How much clean-up keeps, per strength. `whitePoint`: a pixel at this share of the paper's
// brightness turns white. `inkThreshold`: a mark at this share or darker counts as writing. Light
// keeps faint pencil; Strong treats more faint marks as dirt. `paleLine`: how dark, as Light shows
// it, a 1 or 2 px line must be to stay as print (a table line); Strong keeps grey 130 and darker.
const KEEP = [
  { whitePoint: 0.95, inkThreshold: 0.97, paleLine: 0.15 },
  { whitePoint: 0.85, inkThreshold: 0.9, paleLine: 0.15 },
  { whitePoint: 0.8, inkThreshold: 0.87, paleLine: 0.55 },
];

// A strength's KEEP numbers, each straight between the two steps around it; exactly a row at 0, 1 and 2.
function keepAt(strength: number): (typeof KEEP)[number] {
  const i = Math.min(1, Math.floor(strength));
  const t = strength - i;
  const [a, b] = [KEEP[i], KEEP[i + 1]];
  const mix = (k: keyof typeof a) => (1 - t) * a[k] + t * b[k];
  return { whitePoint: mix('whitePoint'), inkThreshold: mix('inkThreshold'), paleLine: mix('paleLine') };
}

const NORMAL: Filter = { kind: 'clean', strength: 1 };
const ORIGINAL: Filter = { kind: 'original', strength: 1 };

// The filter for new scans, as JSON. Older versions turned clean-up off with a separate file
// instead: defaultFilter reads it once, remembers Original and deletes it.
const filterFile = () => new File(Paths.document, 'filter');
const offFile = () => new File(Paths.document, 'clean-up-off');

function parseFilter(text: string): Filter | null {
  try {
    const f = JSON.parse(text);
    const kinds = ['original', 'clean', 'gray'];
    if (kinds.includes(f.kind) && typeof f.strength === 'number' && f.strength >= 0 && f.strength <= 2) return f;
  } catch {}
  return null;
}

/** The filter for new scans: Clean, Normal unless another was chosen. */
export function defaultFilter(): Filter {
  try {
    const f = filterFile();
    if (f.exists) {
      const filter = parseFilter(f.textSync());
      if (filter) return filter;
    }
  } catch {}
  try {
    if (offFile().exists) {
      setDefaultFilter(ORIGINAL);
      offFile().delete();
      return ORIGINAL;
    }
  } catch {}
  return NORMAL;
}

/** Remembers the choice across launches. Never throws: at worst the choice resets at next launch. */
export function setDefaultFilter(filter: Filter): void {
  try {
    filterFile().writeSync(JSON.stringify(filter));
  } catch {}
}

// Two guesses at the paper on the small copy. The coarse one wipes out ink up to about 12 px wide
// but blurs across shadow edges, leaving a grey band along them. The fine one keeps edges sharp
// but also keeps anything over about 11 px wide, ink included. The fine one wins where it looks
// like shadow: 15-65% darker than the coarse one, in nearly the same colour. Darker is ink;
// lighter is usually blurred text, and the coarse guess turns light shadow white anyway.
const paperEffect = Skia.RuntimeEffect.Make(`
uniform shader coarse;
uniform shader fine;
half4 main(float2 xy) {
  half3 c = coarse.eval(xy).rgb;
  half3 f = fine.eval(xy).rgb;
  half3 s = f / max(c, half3(0.05));
  half lo = min(min(s.r, s.g), s.b);
  half grey = 1 - smoothstep(0.15, 0.3, max(max(s.r, s.g), s.b) - lo);
  half shadow = smoothstep(0.35, 0.5, lo) * (1 - smoothstep(0.75, 0.85, lo)) * grey;
  return half4(mix(c, f, shadow), 1);
}`)!;

// Under each pixel of the small copy, from 8 x 8 samples of the photo across `span` round it: the
// darkest sample where both the lightest row and the lightest column are much lighter than it, white
// unless both are. Letters leave both gaps; a straight crease or blank paper leaves at most one.
// Samples under a photo pixel apart (`span` under 8) cover every pixel between the first and last
// row and column of them, often two to a pixel; a min or max needs each pixel once, so those are read.
const lettersEffect = Skia.RuntimeEffect.Make(`
uniform shader page;
uniform float2 cell;
uniform float2 span;
uniform float2 size;
void take(half4 c, inout half4 darkest, inout half lightest, inout half rowMin, inout half colMin) {
  darkest = min(darkest, c);
  half l = min(min(c.r, c.g), c.b);
  lightest = max(lightest, l);
  rowMin = min(rowMin, l);
  colMin = min(colMin, l);
}
half4 main(float2 xy) {
  float2 centre = (floor(xy) + 0.5) * cell;
  half colMin[8];
  for (int j = 0; j < 8; j++) colMin[j] = 1;
  half4 darkest = half4(1);
  half lightest = 0;
  half lightestRow = 0;
  float2 last = float2(7);
  if (span.x < 7.99 && span.y < 7.99) {
    // Skia's nearest sample at x takes pixel ceil(x) - 1, so an exact integer x takes the pixel before it.
    float2 first = clamp(ceil(centre + ((float2(0) + 0.5) / 8 - 0.5) * span) - 1, float2(0), size - 1);
    last = clamp(ceil(centre + ((float2(7) + 0.5) / 8 - 0.5) * span) - 1, float2(0), size - 1) - first;
    for (int i = 0; i < 8; i++) {
      if (float(i) > last.y) break;
      half rowMin = 1;
      for (int j = 0; j < 8; j++) {
        if (float(j) > last.x) break;
        take(page.eval(first + float2(j, i) + 0.5), darkest, lightest, rowMin, colMin[j]);
      }
      lightestRow = max(lightestRow, rowMin);
    }
  } else {
    for (int i = 0; i < 8; i++) {
      half rowMin = 1;
      for (int j = 0; j < 8; j++) take(page.eval(centre + ((float2(j, i) + 0.5) / 8 - 0.5) * span), darkest, lightest, rowMin, colMin[j]);
      lightestRow = max(lightestRow, rowMin);
    }
  }
  half lightestCol = 0;
  for (int j = 0; j < 8; j++) {
    if (float(j) > last.x) break;
    lightestCol = max(lightestCol, colMin[j]);
  }
  half low = min(min(darkest.r, darkest.g), darkest.b);
  half gaps = (min(lightestRow, lightestCol) - low) / max(lightest, 0.05);
  return half4(mix(half3(1), darkest.rgb, smoothstep(0.08, 0.12, gaps)), 1);
}`)!;

// How much darker than the coarse paper each pixel of the small copy is. Blurred, it shows where
// the writing is. Kept linear so thin, faint strokes still count once shrunk. Not the picked
// paper: that can follow blurred text, which would then pass for dirt.
const inkEffect = Skia.RuntimeEffect.Make(`
uniform shader page;
uniform shader paper;
uniform float inkThreshold;
half4 main(float2 xy) {
  half3 c = page.eval(xy).rgb / max(paper.eval(xy).rgb, half3(0.05));
  return half4(0, 0, 0, saturate(half(inkThreshold) - min(min(c.r, c.g), c.b)));
}`)!;

// The same for the letters' darkest pixels, at full ink 0.05 past inkThreshold: thin pale print hardly darkens the small copy.
const letterInkEffect = Skia.RuntimeEffect.Make(`
uniform shader letters;
uniform shader paper;
uniform float inkThreshold;
half4 main(float2 xy) {
  half3 c = letters.eval(xy).rgb / max(paper.eval(xy).rgb, half3(0.05));
  return half4(0, 0, 0, saturate((half(inkThreshold) - min(min(c.r, c.g), c.b)) / 0.05));
}`)!;

// Rec. 709 weights of a colour's luma.
const LUMA = [0.2126, 0.7152, 0.0722] as const;

// Cap on a soft line's three-pixel ink sum: clears Normal's paleFloor ramp (0.17) without darkening darker lines.
const SOFT_LINE_INK_CAP = 0.18;

// Divides each pixel by the paper's brightness around it, so shadows and tint turn white, and
// stretches the levels so grain goes white and ink dark. Faint marks far from any writing (dirt,
// most creases) go white too; dark marks always stay, so full stops and lines survive.
// Whatever shows past the paper's edges goes white too, and so does a dark table or carpet that
// fills much of the frame (`markDarkBackground`), at every strength.
// Inside a fill (`fillPaper`), only divide by nearby paper: the levels stretch would turn colour neon and dark cards black.
// A hairline between two pixels is faint in each, and fainter still on the small copy. So a pixel
// also stays on a thin ridge: summed across the line it holds at least `least` and at most a
// hairline's ink, the pixels beside hold little, and the ink runs on 4 px both ways (summed across,
// for a tilted line). A narrow ridge (its lightest of the three pixels across under a third of the
// darkest, such as a 1.2 px line) gets the low `least` and 0.4 more ink at most. Specks, creases 3 px
// or wider (all three pixels dark) and shadow edges fail. A 2 px crease at alpha A has the pixels of
// an (A * 2.3) px line: it stays at Normal from 0.3 alpha, and at Strong from 0.4.
// A pale printed line (a table's grey rules) holds too little ink for that, so on a page at least
// PALE_LINE_WIDTH wide a pixel also stays when its ink plus its darker neighbour's (capped at the
// line's darkest pixel, or at Light and Normal with both shoulders up to SOFT_LINE_INK_CAP when the
// ink tapers across 5 px) is at least `paleFloor` dark at Light, and is drawn with that ink. The
// line must run on 4 and 8 px both ways; at Strong and where the 5 px taper check fails, paper two
// pixels out and the lighter neighbour must be clean. A crease 3 px or wider fails both the taper
// check and that clean-beside check; at Strong the floor sits between a 0.35 alpha crease and grey 130.
// Normal's white point turns the pale flanks of thin print white, breaking blurred small text and
// dotted leaders apart. So where a pixel is kept, from Light down to Normal, and fading out from
// Normal to Strong, it is drawn as Light draws it when it lies on a thin stroke across a row or a
// column: paper 2 px away on both sides, and the stroke going on 1 px both ways along it. Where the
// letter mask finds print at full size, one neighbour can keep a dot's edge or the end of a stroke.
// Strong keeps its own levels. The diagonals too kept 2% more of 16 and 20 px pale print on a
// 680 px page and took the page 20% longer.
const cleanEffect = Skia.RuntimeEffect.Make(`
uniform shader page;
uniform shader paper;
uniform shader ink;
uniform shader beyond;
uniform shader letterInk;
uniform shader fill;
uniform float whitePoint;
uniform float grey;
uniform float paleFloor;
uniform float paleSoft;
uniform float fullSize;
half3 levelsAt(float2 xy, half3 p, half white) {
  return saturate((page.eval(xy).rgb / p - (white - 0.6)) / 0.6);
}
half3 levels(float2 xy, half3 p) {
  return levelsAt(xy, p, half(whitePoint));
}
half darkOf(half3 c) {
  return 1 - min(min(c.r, c.g), c.b);
}
half darkAt(float2 xy, half3 p) {
  return darkOf(levels(xy, p));
}
half paleAt(float2 xy, half3 p) {
  return darkOf(levelsAt(xy, p, 0.95));
}
// How much darker than the paper a pixel is, unclipped: a line's ink split between two pixels adds up.
half inkAt(float2 xy, half3 p) {
  half3 r = page.eval(xy).rgb / p;
  return max(0.0, 1 - min(min(r.r, r.g), r.b));
}
// Ink as dark as Light shows it.
half paleOf(half ink) {
  return saturate((ink - 0.05) / 0.6);
}
// Across 3 pixels: the most ink one holds, and the most two side by side hold.
half2 inkAcross(float2 xy, half3 p, float2 across) {
  half a = inkAt(xy - across, p);
  half b = inkAt(xy, p);
  half c = inkAt(xy + across, p);
  return half2(max(b, max(a, c)), b + max(a, c));
}
// How much a pixel stays as a pale line, and the ink it is drawn with. A line turned a little
// splits its ink between two pixels, so the darker of the two takes both, up to the most ink one
// pixel holds along the line (16 px covers a 2 degree line's half-pixel shift), which keeps a 2 px
// line as it is; a tapering soft line may also add its lighter shoulder up to SOFT_LINE_INK_CAP.
half2 paleLine(float2 xy, half3 p, float2 across, half ink) {
  half f = half(paleFloor);
  half inkFloor = 0.6 * f + 0.05;
  half a1 = inkAt(xy - across, p);
  half c1 = inkAt(xy + across, p);
  half side = max(a1, c1);
  // Early exits skip the far reads when the pixel is too pale, too wide, or the line ends.
  half drawnMax = ink >= side ? ink + side : ink;
  half minSide = min(a1, c1);
  half soft = half(paleSoft);
  half softInk = ink >= side ? soft * minSide : 0;
  if (drawnMax + softInk <= inkFloor) return half2(0);
  half farSide = max(inkAt(xy - 2 * across, p), inkAt(xy + 2 * across, p));
  half besideInk = max(minSide, farSide);
  half taper = (minSide + farSide) / max(ink, 0.01);
  half softLine = soft * (1 - smoothstep(0.68, 0.88, taper));
  if (softLine <= 0 && besideInk >= 0.05 + 0.24 * max(paleOf(ink), 0.01)) return half2(0);
  float2 along = across.yx;
  half2 n4 = inkAcross(xy - 4 * along, p, across);
  half2 p4 = inkAcross(xy + 4 * along, p, across);
  if (min(n4.y, p4.y) <= inkFloor) return half2(0);
  half2 n8 = inkAcross(xy - 8 * along, p, across);
  half2 p8 = inkAcross(xy + 8 * along, p, across);
  half runsInk = min(min(n4.y, p4.y), min(n8.y, p8.y));
  if (runsInk <= inkFloor) return half2(0);
  half drawn = ink;
  if (ink >= side) {
    half peak = max(ink, max(max(n4.x, p4.x), max(n8.x, p8.x)));
    if (peak < ink + side) {
      half far = max(inkAcross(xy - 16 * along, p, across).x, inkAcross(xy + 16 * along, p, across).x);
      peak = max(peak, far);
    }
    drawn = min(ink + side, peak);
  }
  drawn = mix(drawn, max(drawn, min(ink + side + minSide, ${SOFT_LINE_INK_CAP})), softLine * step(side, ink));
  half b = paleOf(drawn);
  half beside = paleOf(besideInk);
  half runs = paleOf(runsInk);
  return half2(smoothstep(f, f + 0.05, b) * smoothstep(f, f + 0.05, runs) * max(softLine, 1 - smoothstep(0.25, 0.4, beside / max(b, 0.01))), drawn);
}
half sumAcross(float2 xy, half3 p, float2 across) {
  return darkAt(xy - across, p) + darkAt(xy, p) + darkAt(xy + across, p);
}
half ridge(float2 xy, half3 p, float2 across, half b) {
  float2 along = across.yx;
  half a = darkAt(xy - across, p);
  half c = darkAt(xy + across, p);
  half here = a + b + c;
  half beside = darkAt(xy - 2 * across, p) + darkAt(xy + 2 * across, p);
  half runs = min(sumAcross(xy - 4 * along, p, across), sumAcross(xy + 4 * along, p, across));
  half hairline = 1.34 - (1 - half(whitePoint)) / 0.3;
  half least = 0.38 + 2 * max(0.0, 0.85 - half(whitePoint));
  half narrow = 1 - smoothstep(0.25, 0.4, min(a, min(b, c)) / max(max(a, max(b, c)), 0.01));
  half lower = mix(0.4, least, narrow);
  half width = mix(0.2, 0.08, narrow);
  half limit = hairline + 0.4 * narrow;
  return smoothstep(lower, lower + width, here - 1.5 * beside) * smoothstep(lower, lower + width, runs) * (1 - smoothstep(limit + 0.01, limit + 0.11, here));
}
half strokeAt(float2 xy, half3 p, float2 across, half b, half oneSided) {
  float2 along = across.yx;
  half side = max(paleAt(xy - 2 * across, p), paleAt(xy + 2 * across, p));
  half before = paleAt(xy - along, p);
  half after = paleAt(xy + along, p);
  half runs = mix(min(before, after), max(before, after), oneSided);
  return (1 - smoothstep(0.55, 0.85, side / b)) * smoothstep(0.3, 0.6, runs / b);
}
half4 main(float2 xy) {
  half beyondA = beyond.eval(xy).a;
  if (beyondA >= 1) return half4(1);
  half3 p = max(paper.eval(xy).rgb, half3(0.05));
  half3 ratio = page.eval(xy).rgb / p;
  half3 c = saturate((ratio - (half(whitePoint) - 0.6)) / 0.6);
  half dark = darkOf(c);
  half keep = max(smoothstep(0.45, 0.65, dark), smoothstep(0.02, 0.05, ink.eval(xy).a));
  half text = smoothstep(0.01, 0.04, letterInk.eval(xy).a);
  keep = max(keep, text);
  // A fill is kept whole, so the line checks below skip it.
  half f = fill.eval(xy).a;
  if (f < 1 && keep < 1 && dark > 0.1) keep = max(keep, max(ridge(xy, p, float2(1, 0), dark), ridge(xy, p, float2(0, 1), dark)));
  half ink = max(0.0, 1 - min(min(ratio.r, ratio.g), ratio.b));
  half b = paleOf(ink);
  // Blur and a slight turn spread a line's ink across several pixels.
  if (f < 1 && keep < 1 && b > 0.3 * half(paleFloor)) {
    half2 pale = paleLine(xy, p, float2(1, 0), ink);
    if (pale.x < 1) {
      half2 v = paleLine(xy, p, float2(0, 1), ink);
      if (v.x > pale.x) pale = v;
    }
    if (pale.x > 0) {
      half3 r = 1 - (1 - ratio) * (pale.y / max(ink, 0.01));
      c = mix(c, saturate((r - 0.35) / 0.6), pale.x);
      keep = max(keep, pale.x);
    }
  }
  half lightStrokes = saturate((half(whitePoint) - 0.8) / 0.05);
  if (keep > 0 && lightStrokes > 0 && half(whitePoint) < 0.945 && b > 0.08) {
    // Shrunk previews blur edges into dots, so one-sided stroke ends apply only at full size.
    half oneSided = text * half(fullSize);
    half s = max(strokeAt(xy, p, float2(1, 0), b, oneSided), strokeAt(xy, p, float2(0, 1), b, oneSided));
    c = mix(c, saturate((ratio - (0.95 - 0.6)) / 0.6), s * lightStrokes * smoothstep(0.08, 0.16, b));
  }
  c = mix(half3(1), c, keep);
  if (f > 0) {
    half3 r = saturate(ratio);
    c = mix(c, mix(r, half3(1), smoothstep(0.88, 0.96, dot(r, half3(${LUMA})))), f);
  }
  half3 cleaned = mix(c, half3(1), beyondA);
  half greyed = dot(cleaned, half3(${LUMA}));
  return half4(mix(cleaned, half3(greyed), half(grey)), 1);
}`)!;

// Paper and text are found on a copy this wide.
const SMALL_WIDTH = 500;

// Letters are looked for across at least this many photo pixels, about what a small-copy pixel of a
// 1600 px photo covers: on a narrow page one covers little more than one photo pixel, too few to see
// the paper round a stroke. Across 4 px and more, a 3 px speck or a crease's end passes for a letter.
const LETTER_SPAN = 3;

// Pale lines are kept only on pages at least this wide, as a phone photo always is: there a crease
// spreads over 3 px or more, so a 1 or 2 px pale line is print. On a smaller page a crease can be 1 px.
const PALE_LINE_WIDTH = 1000;

// Past a bent or curled edge, table shows along the borders: never deeper into the page than this
// share of its short side. Anything deeper (a picture printed off the edge, a whole table) stays.
const EDGE_DEPTH = 0.1;

// Seen from the border, a paper edge's depth changes by at most this many pixels from one row or
// column to the next. Print has walls: letters, bands and pictures end abruptly, and so do the
// gaps a logo or white text leaves in them.
const MAX_STEP = 3;

// Print can also run straight along almost a whole side (a frame line, a colour band): this deep or
// more, within a pixel, along this share of the side, ending in a colour or near black. A bent edge
// never runs that straight; shadow along a curled edge can, but in the paper's colour.
const STRAIGHT_DEPTH = 6;
const STRAIGHT_SHARE = 0.75;

// The four neighbours of a pixel, as steps along x and y.
const STEP_X = [1, -1, 0, 0];
const STEP_Y = [0, 0, 1, -1];
// The eight directions round a pixel.
const AROUND_X = [1, -1, 0, 0, 1, -1, 1, -1];
const AROUND_Y = [0, 0, 1, -1, 1, -1, -1, 1];

/**
 * What shows past the paper's edges on the small copy (RGBA `page`, and `fine` with ink wiped out),
 * as 255s: what touches the border, is darker than the paper in the middle of the page or another
 * colour, stays shallow, and whose inner edge bends smoothly like a paper edge. Writing on what may
 * be paper in shadow stays, with a margin.
 */
function pastEdges(page: Uint8Array, fine: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h;
  const hist0 = new Int32Array(256);
  const hist1 = new Int32Array(256);
  const hist2 = new Int32Array(256);
  const y0 = h >> 2;
  const y1 = (3 * h) >> 2;
  const x0 = w >> 2;
  const x1 = (3 * w) >> 2;
  for (let y = y0; y < y1; y++) {
    for (let x = x0, p = (y * w + x0) * 4; x < x1; x++, p += 4) {
      hist0[fine[p]]++;
      hist1[fine[p + 1]]++;
      hist2[fine[p + 2]]++;
    }
  }
  const half = ((y1 - y0) * (x1 - x0)) / 2;
  const median = (counts: Int32Array) => {
    let v = 0;
    for (let below = counts[0]; below < half; below += counts[v]) v++;
    return v;
  };
  const p0 = median(hist0);
  const p1 = median(hist1);
  const p2 = median(hist2);
  const paperSum = p0 + p1 + p2 + 1;
  const paperR = p0 / paperSum;
  const paperG = p1 / paperSum;
  const paperB = p2 / paperSum;
  // 2: near black, or darker in another colour, so not paper. 1: darker, so maybe paper in shadow,
  // writing and all.
  const other = new Uint8Array(n);
  const ink = new Uint8Array(n);
  const lo4 = 0.4 * paperSum;
  const lo6 = 0.6 * paperSum;
  const lo9 = 0.9 * paperSum;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = fine[p];
    const g = fine[p + 1];
    const b = fine[p + 2];
    const sum = r + g + b + 1;
    const dr = r / sum - paperR;
    const dg = g / sum - paperG;
    const db = b / sum - paperB;
    const ar = dr < 0 ? -dr : dr;
    const ag = dg < 0 ? -dg : dg;
    const ab = db < 0 ? -db : db;
    const hue = ar > ag ? (ar > ab ? ar : ab) : (ag > ab ? ag : ab);
    other[i] = sum < lo4 || (hue > 0.06 && sum < lo9) ? 2 : sum < lo6 ? 1 : 0;
    if (page[p] + page[p + 1] + page[p + 2] < 0.7 * sum) ink[i] = 1;
  }

  const deepest = EDGE_DEPTH * Math.min(w, h);
  const out = new Uint8Array(n);
  // The region each pixel joined, by its first pixel; -1 for none yet.
  const owner = new Int32Array(n).fill(-1);
  // Each border as its length and the pixel at `s` along it, `k` deep into the page. Its first and
  // last pixels are corners, so `at(0, k)` and `at(len - 1, k)` run down the borders beside it.
  const borders: [number, (s: number, k: number) => number][] = [
    [w, (s, k) => k * w + s],
    [w, (s, k) => (h - 1 - k) * w + s],
    [h, (s, k) => s * w + k],
    [h, (s, k) => s * w + w - 1 - k],
  ];
  const depths = new Int32Array(Math.max(w, h) + 2);
  const cut = new Uint8Array(Math.max(w, h) + 2);

  // Whether region `id` looks printed, from how deep it reaches straight in from each pixel of each
  // border: print has walls or runs straight along most of a side, a paper edge bends smoothly.
  // Past the diagonal from a corner, a region that wraps around it is the other border's: its depth
  // there is cut short, and steps beside a cut depth don't count.
  const printed = (id: number): boolean => {
    for (const [len, at] of borders) {
      for (let s = 0; s < len; s++) {
        const room = s < len - 1 - s ? s : len - 1 - s;
        const corner = s < len / 2 ? 0 : len - 1;
        let k = 0;
        cut[s + 1] = 0;
        while (k <= deepest && owner[at(s, k)] === id) {
          if (k > room && owner[at(corner, k)] === id) {
            cut[s + 1] = 1;
            break;
          }
          k++;
        }
        depths[s + 1] = k;
      }
      // Past the corners.
      depths[0] = depths[len + 1] = 0;
      cut[0] = cut[len + 1] = 1;
      let straight = 0;
      for (let t = 1; t <= len + 1; t++) {
        if (!cut[t - 1] && !cut[t] && Math.abs(depths[t] - depths[t - 1]) > MAX_STEP) return true;
        const d = depths[t];
        if (t > len || cut[t] || d < STRAIGHT_DEPTH || other[at(t - 1, d - 1)] < 2) straight = 0;
        else if (straight && Math.abs(d - depths[t - straight]) <= 1) straight++;
        else straight = 1;
        if (straight >= STRAIGHT_SHARE * len) return true;
      }
    }
    return false;
  };

  const region = new Int32Array(n);
  const scanStart = (start: number) => {
    if (!other[start] || owner[start] >= 0) return;
    owner[start] = start;
    region[0] = start;
    let rLen = 1;
    let depth = 0;
    for (let i = 0; i < rLen; i++) {
      const p = region[i];
      const x = p % w;
      const y = (p - x) / w;
      const dx = x < w - 1 - x ? x : w - 1 - x;
      const dy = y < h - 1 - y ? y : h - 1 - y;
      const dxy = dx < dy ? dx : dy;
      if (dxy > depth) depth = dxy;
      if (x + 1 < w) {
        const q = p + 1;
        if (other[q] && owner[q] < 0) { owner[q] = start; region[rLen++] = q; }
      }
      if (x > 0) {
        const q = p - 1;
        if (other[q] && owner[q] < 0) { owner[q] = start; region[rLen++] = q; }
      }
      if (y + 1 < h) {
        const q = p + w;
        if (other[q] && owner[q] < 0) { owner[q] = start; region[rLen++] = q; }
      }
      if (y > 0) {
        const q = p - w;
        if (other[q] && owner[q] < 0) { owner[q] = start; region[rLen++] = q; }
      }
    }
    if (depth > deepest || printed(start)) return;
    for (let i = 0; i < rLen; i++) {
      const p = region[i];
      if (other[p] === 2) { out[p] = 255; continue; }
      const x = p % w;
      const y = (p - x) / w;
      const v0 = y > 2 ? y - 2 : 0;
      const v1 = y + 2 < h ? y + 2 : h - 1;
      const u0 = x > 2 ? x - 2 : 0;
      const u1 = x + 2 < w ? x + 2 : w - 1;
      let hit = false;
      for (let v = v0; v <= v1 && !hit; v++) {
        for (let u = u0, row = v * w; u <= u1; u++) if (ink[row + u]) { hit = true; break; }
      }
      if (!hit) out[p] = 255;
    }
  };
  for (let x = 0; x < w; x++) scanStart(x);
  for (let y = 1; y < h - 1; y++) {
    scanStart(y * w);
    if (w > 1) scanStart(y * w + w - 1);
  }
  if (h > 1) for (let x = 0; x < w; x++) scanStart((h - 1) * w + x);
  return out;
}

// A page in a wide frame has a table or carpet round it; there the paper estimate is the background itself, so dividing by it leaves speckle.
const BACKGROUND_SHARE = 0.5;
const BACKGROUND_AREA = 0.25;
const PAPER_PERCENTILE = 0.9;
// The page is the largest light patch and any a tenth its size clear of the border (paper a band across it cuts off), once they hold half the light.
const PAGE_PART = 0.1;
const PAGE_SHARE = 0.5;
// Print along a page's edge (a header, a banner's curled corner) reaches at most this share of the page's short side past its paper, save a picture bleeding off it.
const EDGE_PRINT = 0.25;
// The table keeps about the chromaticity and brightness of the table pixel it is compared with, where print beside it does not.
const TABLE_HUE = 0.06;
const TABLE_RATIO = 1.5;
// Colours are compared averaged over the dark pixels in (2 * GRAIN + 1)² around, so grain does not count.
const GRAIN = 2;
// So where two table surfaces meet, the seam both refuse is up to this wide along a row or column.
const SEAM = 2 * GRAIN + 3;
// Past reach the reference moves to a pixel drifted this far whose 8 pixels EVEN_STEP away match it: shading is even, print is not.
const DRIFT = 0.5;
const EVEN_STEP = 3;
// Taking print into the page's outline takes in at most this share of its size in table; a dark object beside the page takes in far more.
const OUTLINE_SLACK = 0.25;
// Print beside the page comes this close to its paper; the table can run between them along the paper's soft edge.
const PAGE_GAP = 2;

// Print bleeding off the page completes its outline: their hull takes in at most this share of the print's size in other dark.
const PICTURE_FILL = 0.1;
// Turns round the middle of the page, in equal parts.
const ANGLES = 64;
// A picture lies within the page's sides; table fills the space past two that meet (JUT_TURN apart) out to the photo's edge, over JUT_SHARE of it.
const JUT_SHARE = 0.02;
const JUT_TURN = Math.PI / 4;
// A foot curling toward the camera bends a picture this share of the page's least width past the sides.
const JUT_MARGIN_OF_WIDTH = 0.05;
// The hull's sides are runs of edges turning less than this, at least this share of the page's least width long.
const SIDE_TURN = Math.PI / 6;
const SIDE_LENGTH = 0.1;

// A page's soft edge leaves a ring of pixels this wide beside it: darker than the paper, lighter than the cutoff.
const SOFT_EDGE = 3;

// Pixel states in `markDarkBackground`: print, table, light or inside the hull (the table never spreads there), kept picture.
const NOT_TABLE = 1;
const TABLE = 2;
const BARRED = 3;
const PICTURE = 4;
// How far apart two colours are in `markDarkBackground`: within the drift, within the table's limits, or neither.
const SAME = 0;
const NEAR = 1;
const FAR = 2;
// Bits of the photo's sides that dark beside the page reaches in `markDarkBackground`.
const LEFT_SIDE = 1;
const RIGHT_SIDE = 2;
const TOP_SIDE = 4;
const BOTTOM_SIDE = 8;

/** Calls `fn` with each pixel beside `p`, above, below, left and right, in a `w` wide image of `n` pixels. */
function eachBeside(p: number, w: number, n: number, fn: (q: number) => void): void {
  const x = p % w;
  if (x > 0) fn(p - 1);
  if (x < w - 1) fn(p + 1);
  if (p >= w) fn(p - w);
  if (p < n - w) fn(p + w);
}

/** 1 where `fine` (RGBA) is darker than half of its paper, the frame's 90th percentile luma. */
function darkerThanPaper(fine: Uint8Array, n: number): Uint8Array {
  const lumas = new Uint8Array(n);
  const hist = new Int32Array(256);
  const l0 = LUMA[0];
  const l1 = LUMA[1];
  const l2 = LUMA[2];
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    // `| 0` rounds: a Math.round call per pixel took 20 of the pass's 30 ms in Jest.
    const v = (l0 * fine[p] + l1 * fine[p + 1] + l2 * fine[p + 2] + 0.5) | 0;
    lumas[i] = v;
    hist[v]++;
  }
  let paper = 0;
  for (let below = hist[0]; below < PAPER_PERCENTILE * n; ) below += hist[++paper];
  const cutoff = BACKGROUND_SHARE * paper;
  for (let i = 0; i < n; i++) lumas[i] = lumas[i] < cutoff ? 1 : 0;
  return lumas;
}

type Box = { left: number; top: number; right: number; bottom: number };

/**
 * The convex hull of the page's light patches, as 1s and as its corners, its least width and the patches' bounding box;
 * null when they hold under half the light.
 */
function pageHull(dark: Uint8Array, w: number, h: number): { inside: Uint8Array; hull: Point2[]; width: number; box: Box } | null {
  const n = w * h;
  const patch = new Int32Array(n).fill(-1);
  const patches: { size: number; onBorder: boolean; box: Box }[] = [];
  const stack = new Int32Array(n);
  const lastRow = n - w;
  const lastCol = w - 1;
  for (let s = 0; s < n; s++) {
    if (dark[s] || patch[s] >= 0) continue;
    const id = patches.length;
    let size = 0;
    let onBorder = false;
    let left = w;
    let top = h;
    let right = -1;
    let bottom = -1;
    patch[s] = id;
    let sp = 1;
    stack[0] = s;
    while (sp > 0) {
      const p = stack[--sp];
      const x = p % w;
      const y = (p - x) / w;
      size++;
      if (x === 0 || x === lastCol || y === 0 || y === h - 1) onBorder = true;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      if (x > 0) {
        const q = p - 1;
        if (!dark[q] && patch[q] < 0) { patch[q] = id; stack[sp++] = q; }
      }
      if (x < lastCol) {
        const q = p + 1;
        if (!dark[q] && patch[q] < 0) { patch[q] = id; stack[sp++] = q; }
      }
      if (p >= w) {
        const q = p - w;
        if (!dark[q] && patch[q] < 0) { patch[q] = id; stack[sp++] = q; }
      }
      if (p < lastRow) {
        const q = p + w;
        if (!dark[q] && patch[q] < 0) { patch[q] = id; stack[sp++] = q; }
      }
    }
    patches.push({ size, onBorder, box: { left, top, right, bottom } });
  }
  const largest = patches.reduce((a, { size }) => Math.max(a, size), 0);
  const isPage = patches.map(({ size, onBorder }) => size === largest || (!onBorder && size >= PAGE_PART * largest));
  let light = 0;
  let pageSize = 0;
  const box = { left: w, top: h, right: -1, bottom: -1 };
  patches.forEach((found, i) => {
    light += found.size;
    if (!isPage[i]) return;
    pageSize += found.size;
    box.left = Math.min(box.left, found.box.left);
    box.top = Math.min(box.top, found.box.top);
    box.right = Math.max(box.right, found.box.right);
    box.bottom = Math.max(box.bottom, found.box.bottom);
  });
  if (!largest || pageSize < PAGE_SHARE * light) return null;
  const rowEnds: Point2[] = [];
  for (let y = box.top; y <= box.bottom; y++) {
    let lo = -1;
    let hi = -1;
    for (let x = box.left, row = y * w; x <= box.right; x++) {
      const id = patch[row + x];
      if (id < 0 || !isPage[id]) continue;
      if (lo < 0) lo = x;
      hi = x;
    }
    if (hi >= 0) rowEnds.push([lo, y], [hi, y]);
  }
  const hull = convexHull(rowEnds);
  return { inside: hullMask(rowEnds, hull, w, h), hull, width: leastWidth(hull), box };
}

/** On each pixel outside `inside` that `steps` or fewer steps to a side reach from it, the fewest; 0 elsewhere. */
function stepsFrom(inside: Uint8Array, steps: number, w: number, h: number): Uint16Array {
  const n = w * h;
  const away = new Uint16Array(n);
  if (steps < 1) return away;
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  const lastRow = n - w;
  const lastCol = w - 1;
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p++) {
      if (!inside[p]) continue;
      if (x > 0 && !inside[p - 1] && !away[p - 1]) { away[p - 1] = 1; queue[tail++] = p - 1; }
      if (x < lastCol && !inside[p + 1] && !away[p + 1]) { away[p + 1] = 1; queue[tail++] = p + 1; }
      if (p >= w && !inside[p - w] && !away[p - w]) { away[p - w] = 1; queue[tail++] = p - w; }
      if (p < lastRow && !inside[p + w] && !away[p + w]) { away[p + w] = 1; queue[tail++] = p + w; }
    }
  }
  for (let step = 2; step <= steps && head < tail; step++) {
    const end = tail;
    while (head < end) {
      const p = queue[head++];
      const x = p % w;
      if (x > 0 && !inside[p - 1] && !away[p - 1]) { away[p - 1] = step; queue[tail++] = p - 1; }
      if (x < lastCol && !inside[p + 1] && !away[p + 1]) { away[p + 1] = step; queue[tail++] = p + 1; }
      if (p >= w && !inside[p - w] && !away[p - w]) { away[p - w] = step; queue[tail++] = p - w; }
      if (p < lastRow && !inside[p + w] && !away[p + w]) { away[p + w] = step; queue[tail++] = p + w; }
    }
  }
  return away;
}

/**
 * Sets `out` to 255 on the table round the page in `fine`, the small copy with ink wiped out (RGBA). The table is dark outside the
 * page's convex hull that spreads from the border keeping its colour. It lies round the page, or past two of its sides that meet out
 * to the photo's edge. Dark joined to the paper that completes the page's outline, in one colour or many, is a picture and stays.
 * The table must show on two opposite sides of the page: a light strip beside a dark page, as when a black cover is cropped with the
 * table below it, shows it on one side only.
 */
export function markDarkBackground(out: Uint8Array, fine: Uint8Array, w: number, h: number): void {
  const n = w * h;
  const dark = darkerThanPaper(fine, n);
  let darkCount = 0;
  for (let p = 0; p < n; p++) darkCount += dark[p];
  // A well-framed page stops here, before the costly hull.
  if (darkCount <= BACKGROUND_AREA * n) return;
  const page = pageHull(dark, w, h);
  if (!page) return;
  const { inside, box } = page;
  const reach = Math.round(EDGE_PRINT * (page.width + 1));
  const stepsOut = stepsFrom(inside, reach, w, h);
  const near = (p: number) => stepsOut[p] > 0;
  const besidePage = (p: number) => near(p) && stepsOut[p] <= PAGE_GAP;

  const { tint, bright } = meanColours(fine, dark, w, h, GRAIN);
  const driftHue = DRIFT * TABLE_HUE;
  const driftRatio = TABLE_RATIO ** DRIFT;
  const apart = (a: number, b: number) => {
    const ba = bright[a];
    const bb = bright[b];
    const brighter = ba > bb ? ba / bb : bb / ba;
    const a3 = a * 3;
    const b3 = b * 3;
    let d0 = tint[a3] - tint[b3];
    if (d0 < 0) d0 = -d0;
    let d1 = tint[a3 + 1] - tint[b3 + 1];
    if (d1 < 0) d1 = -d1;
    let d2 = tint[a3 + 2] - tint[b3 + 2];
    if (d2 < 0) d2 = -d2;
    const hue = d0 > d1 ? (d0 > d2 ? d0 : d2) : (d1 > d2 ? d1 : d2);
    if (brighter > TABLE_RATIO || hue > TABLE_HUE) return FAR;
    return brighter > driftRatio || hue > driftHue ? NEAR : SAME;
  };
  // A seed on the photo's border has nothing past it to check; elsewhere a pixel too near the edge cannot show that its colour holds.
  const evenBeside = (q: number, onBorder = false) => {
    const x = q % w;
    const y = (q - x) / w;
    for (let k = 0; k < 8; k++) {
      const ax = x + EVEN_STEP * AROUND_X[k];
      const ay = y + EVEN_STEP * AROUND_Y[k];
      if (ax < 0 || ax >= w || ay < 0 || ay >= h) {
        if (onBorder) continue;
        return false;
      }
      const ap = ay * w + ax;
      if (!dark[ap] || inside[ap] || apart(ap, q) !== SAME) return false;
    }
    return true;
  };

  // One surface at a time spreads from a border pixel beyond reach, each pixel compared with its reference, a pixel of the surface it came by.
  const state = new Uint8Array(n);
  for (let p = 0; p < n; p++) if (!dark[p] || inside[p]) state[p] = BARRED;
  const reference = new Int32Array(n);
  const flooded = new Int32Array(n);
  let floodedLen = 0;
  const refused: number[] = [];
  const join = (q: number, from: number) => {
    if (state[q]) return;
    // Within reach the reference is the even pixel just beyond reach it came by, as light may shade the table nearer the page.
    const qNear = stepsOut[q] > 0;
    const ref = qNear && stepsOut[from] === 0 && evenBeside(from) ? from : reference[from];
    const gap = apart(q, ref);
    if (gap === FAR) {
      refused.push(q);
      return;
    }
    state[q] = TABLE;
    reference[q] = gap === NEAR && !qNear && evenBeside(q) ? q : ref;
    flooded[floodedLen++] = q;
  };
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x);
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
  for (let p = n - w; p < n; p++) border.push(p);
  type Surface = { start: number; end: number; beside: boolean; turns: Uint8Array; corner: boolean; table: boolean };
  const surfaces: Surface[] = [];
  const lastCol = w - 1;
  const lastRow = n - w;
  for (const seed of border) {
    // A border pixel at an edge of colour averages two colours, so it would lead a surface across that edge.
    if (state[seed] || stepsOut[seed] > 0 || !evenBeside(seed, true)) continue;
    const start = floodedLen;
    state[seed] = TABLE;
    reference[seed] = seed;
    flooded[floodedLen++] = seed;
    // Here and in the grow below, `eachBeside`'s callback per neighbour makes the whole pass a fifth slower.
    for (let i = start; i < floodedLen; i++) {
      const p = flooded[i];
      const x = p % w;
      if (x > 0 && !state[p - 1]) join(p - 1, p);
      if (x < lastCol && !state[p + 1]) join(p + 1, p);
      if (p >= w && !state[p - w]) join(p - w, p);
      if (p < lastRow && !state[p + w]) join(p + w, p);
    }
    surfaces.push({ start, end: floodedLen, beside: false, turns: new Uint8Array(ANGLES), corner: false, table: false });
  }
  // 1 + the index of the surface a pixel belongs to, or of one whose table colour it has; 0 for none.
  const owner = new Int32Array(n);
  surfaces.forEach(({ start, end }, k) => {
    for (let i = start; i < end; i++) owner[flooded[i]] = k + 1;
  });

  // The table lies round the page: where it meets the page and the photo's border leaves no half turn round the page's middle empty.
  const middleX = (box.left + box.right) / 2;
  const middleY = (box.top + box.bottom) / 2;
  const turnOf = (p: number) => {
    const x = p % w;
    return Math.floor(((Math.atan2((p - x) / w - middleY, x - middleX) / Math.PI + 1) * ANGLES) / 2) % ANGLES;
  };
  const surround = (turns: Uint8Array) => {
    let gap = 0;
    for (let i = 0, run = 0; i < 2 * ANGLES; i++) {
      run = turns[i % ANGLES] ? 0 : run + 1;
      gap = Math.max(gap, run);
    }
    return gap < ANGLES / 2;
  };
  for (let y = Math.max(0, box.top - PAGE_GAP); y <= Math.min(h - 1, box.bottom + PAGE_GAP); y++) {
    for (let p = y * w + Math.max(0, box.left - PAGE_GAP), last = y * w + Math.min(w - 1, box.right + PAGE_GAP); p <= last; p++) {
      if (!owner[p] || !besidePage(p)) continue;
      surfaces[owner[p] - 1].beside = true;
      surfaces[owner[p] - 1].turns[turnOf(p)] = 1;
    }
  }
  for (const p of border) {
    if (!owner[p]) continue;
    surfaces[owner[p] - 1].turns[turnOf(p)] = 1;
    surfaces[owner[p] - 1].corner ||= p === 0 || p === w - 1 || p === n - w || p === n - 1;
  }
  const sides = hullSides(page.hull, SIDE_LENGTH * page.width);
  // Bit masks of two sides that meet at a corner: a pixel past both lies off that corner, where a picture does not reach.
  const cornerPairs: number[] = [];
  sides.forEach((a, i) => sides.forEach((b, j) => j > i && Math.acos(a.nx * b.nx + a.ny * b.ny) >= JUT_TURN && cornerPairs.push((1 << i) | (1 << j))));
  const pastPair = (mask: number) => {
    for (const pair of cornerPairs) if ((mask & pair) === pair) return true;
    return false;
  };
  const jutMargin = JUT_MARGIN_OF_WIDTH * page.width;
  const juts = (part: ArrayLike<number>, from = 0, to = part.length) => {
    if (!cornerPairs.length) return false;
    let past = 0;
    let far = false;
    const sidesLen = sides.length;
    for (let i = from; i < to; i++) {
      const p = part[i];
      const x = p % w;
      const y = (p - x) / w;
      let beyond = 0;
      for (let k = 0; k < sidesLen; k++) {
        const s = sides[k];
        if (s.nx * x + s.ny * y - s.offset > jutMargin) beyond |= 1 << k;
      }
      const pastOneAtMost = !(beyond & (beyond - 1));
      if (pastOneAtMost || !pastPair(beyond)) continue;
      past++;
      far ||= x === 0 || x === lastCol || y === 0 || y === h - 1;
    }
    return far && past > JUT_SHARE * (to - from);
  };
  // One that does not come within 2 px of the page is judged later with the dark that joins it to the page.
  for (const s of surfaces) s.table = surround(s.turns) || (s.beside && juts(flooded, s.start, s.end));

  const prefixSums = (marked: Uint8Array) => {
    const before = new Int32Array(n + 1);
    for (let p = 0; p < n; p++) before[p + 1] = before[p] + marked[p];
    return before;
  };
  const markedInOutline = (before: Int32Array, part: ArrayLike<number>) => {
    const { lo, hi } = outlineWith(page.hull, part, w, h);
    let inside = 0;
    for (let y = 0; y < h; y++) {
      const left = Math.max(0, Math.ceil(lo[y]));
      const right = Math.min(w - 1, Math.floor(hi[y]));
      if (right >= left) inside += before[y * w + right + 1] - before[y * w + left];
    }
    return inside;
  };
  // Kept pictures are page; nor does the paper's soft edge count, as a part's own soft edge far off tilts the hull over it.
  const counted = new Uint8Array(n);
  let darkBefore: Int32Array | null = null;
  // Print bleeding off the page, in one colour or many, completes the page's outline: the hull of the two takes in little other dark.
  const completesPage = (part: ArrayLike<number>) => {
    if (!darkBefore) {
      for (let p = 0; p < n; p++) counted[p] = state[p] !== BARRED && state[p] !== PICTURE && !(stepsOut[p] && stepsOut[p] <= SOFT_EDGE) ? 1 : 0;
      darkBefore = prefixSums(counted);
    }
    let other = markedInOutline(darkBefore, part);
    for (let i = 0; i < part.length; i++) other -= counted[part[i]];
    return other <= PICTURE_FILL * part.length;
  };
  const colours = new Map<Surface, { tint: number[]; bright: number }>();
  const colourOf = (s: Surface) => {
    if (!colours.has(s)) {
      // Summed over the surface, and over its part within reach.
      const sums = [0, 0, 0, 0, 0, 0, 0, 0];
      for (let i = s.start; i < s.end; i++) {
        const p = flooded[i];
        const at = near(p) ? 4 : 0;
        for (let c = 0; c < 3; c++) sums[at + c] += fine[p * 4 + c];
        sums[at + 3]++;
      }
      const [r, g, b, count] = sums[7] ? sums.slice(4) : sums;
      colours.set(s, { tint: [r, g, b].map((v) => v / (r + g + b + 1)), bright: (LUMA[0] * r + LUMA[1] * g + LUMA[2] * b) / count + 1 });
    }
    return colours.get(s)!;
  };
  const alike = (a: Surface, b: Surface) => {
    const ca = colourOf(a);
    const cb = colourOf(b);
    return Math.max(ca.bright / cb.bright, cb.bright / ca.bright) <= TABLE_RATIO && ca.tint.every((t, c) => Math.abs(t - cb.tint[c]) <= TABLE_HUE);
  };
  const pixelsOf = (s: Surface) => flooded.subarray(s.start, s.end);
  const kept: Surface[] = [];
  let unsure: Surface[] = [];
  for (const s of surfaces) if (!s.table) (s.beside && completesPage(pixelsOf(s)) ? kept : unsure).push(s);

  // The owner of the first pixel past loose dark, at most a seam away from `p` in direction `k` (0 right, 1 left, 2 down, 3 up).
  const surfaceTowardXY = (x: number, y: number, k: number) => {
    const dx = STEP_X[k];
    const dy = STEP_Y[k];
    for (let i = 1; i <= SEAM; i++) {
      const qx = x + i * dx;
      const qy = y + i * dy;
      if (qx < 0 || qx >= w || qy < 0 || qy >= h) return 0;
      const q = qy * w + qx;
      if (state[q]) return owner[q];
    }
    return 0;
  };
  const surfaceToward = (p: number, k: number) => {
    const x = p % w;
    return surfaceTowardXY(x, (p - x) / w, k);
  };
  // A picture in several colours fails in each alone, as its hull with the page takes in the others.
  const groupOf = surfaces.map((_, k) => k);
  const rootOf = (k: number): number => (groupOf[k] === k ? k : (groupOf[k] = rootOf(groupOf[k])));
  const tableSoFar = surfaces.filter((s) => s.table);
  // Left out: table a shadow or the page cuts, which holds a photo corner, and stubs alike stripes found table.
  const unsureBeside = unsure.filter((s) => s.beside && !s.corner && !tableSoFar.some((t) => alike(s, t)));
  const isUnsureBeside = new Uint8Array(surfaces.length + 1);
  for (const s of unsureBeside) isUnsureBeside[owner[flooded[s.start]]] = 1;
  for (const s of unsureBeside) {
    const id = owner[flooded[s.start]];
    for (let i = s.start; i < s.end; i++) {
      const p = flooded[i];
      for (let k = 0; k < 4; k += 2) {
        // Inside the surface, as most of its pixels are, there is nothing to walk past.
        const next = p + (k ? w : 1);
        if (next < n && owner[next] === id) continue;
        const other = surfaceToward(p, k);
        if (other && other !== id && isUnsureBeside[other]) groupOf[rootOf(other - 1)] = rootOf(id - 1);
      }
    }
  }
  const groups = new Map<number, Surface[]>();
  for (const s of unsureBeside) {
    const root = rootOf(owner[flooded[s.start]] - 1);
    const group = groups.get(root);
    if (group) group.push(s);
    else groups.set(root, [s]);
  }
  for (const group of groups.values()) {
    if (group.length < 2 || group.some((a, i) => group.some((b, j) => j > i && alike(a, b)))) continue;
    const turns = new Uint8Array(ANGLES);
    for (const s of group) s.turns.forEach((v, i) => (turns[i] |= v));
    if (surround(turns)) continue;
    let total = 0;
    for (const s of group) total += s.end - s.start;
    const combined = new Int32Array(total);
    for (let i = 0, off = 0; i < group.length; i++) {
      const sub = pixelsOf(group[i]);
      combined.set(sub, off);
      off += sub.length;
    }
    if (!completesPage(combined)) continue;
    kept.push(...group);
    unsure = unsure.filter((s) => !group.includes(s));
  }

  // A page across the photo cuts table into alike parts that lie round it together, never one alone.
  const tableParts = surfaces.filter((s) => (s.corner || s.table) && !(s.beside && surround(s.turns)));
  // Colours of table parts found here: dark in them that starts no surface is table too.
  const pairColours: number[] = [];
  const seedOf = (id: number) => flooded[surfaces[id - 1].start];
  // Repeated until none is added, so stubs above a page as wide as the photo pass with those below.
  for (let added = true; added; ) {
    added = false;
    for (const a of [...kept, ...unsure]) {
      if (a.table || !a.beside) continue;
      const like = tableParts.filter((b) => b !== a && alike(a, b));
      const turns = a.turns.slice();
      for (const b of like) b.turns.forEach((v, i) => (turns[i] |= v));
      if (!surround(turns)) continue;
      for (const s of [a, ...like]) s.table = true;
      tableParts.push(a);
      const id = surfaces.indexOf(a) + 1;
      if (pairColours.every((k) => apart(seedOf(k), seedOf(id)) === FAR)) pairColours.push(id);
      added = true;
    }
  }
  unsure = unsure.filter((s) => !s.table);

  // Averaging mixes two table surfaces where they meet, as at a shadow's edge; both refuse that seam, so it is table too.
  const tableSurfaceTowardXY = (x: number, y: number, k: number) => {
    const id = surfaceTowardXY(x, y, k);
    return id && surfaces[id - 1].table ? id : 0;
  };
  const betweenXY = (x: number, y: number, k: number) => {
    const a = tableSurfaceTowardXY(x, y, k);
    const b = a && tableSurfaceTowardXY(x, y, k + 1);
    return b && b !== a;
  };
  const between = (p: number, k: number) => {
    const x = p % w;
    return betweenXY(x, (p - x) / w, k);
  };
  const seams: number[] = [];
  if (surfaces.filter((s) => s.table).length > 1) {
    for (let y = 0, p = 0; y < h; y++) {
      for (let x = 0; x < w; x++, p++) {
        if (!state[p] && (betweenXY(x, y, 0) || betweenXY(x, y, 2))) seams.push(p);
      }
    }
  }

  // Those that fail alone may be colours of one picture: they are judged with the dark between them, kept pictures as page.
  for (const s of unsure) {
    for (let i = s.start; i < s.end; i++) state[flooded[i]] = 0;
    refused.push(flooded[s.start]);
  }
  for (const s of kept) if (!s.table) for (let i = s.start; i < s.end; i++) state[flooded[i]] = PICTURE;
  darkBefore = null;
  let region = flooded;
  let regionLen = floodedLen;
  if (!surfaces.every((s) => s.table)) {
    region = new Int32Array(n);
    regionLen = 0;
    for (let i = 0; i < floodedLen; i++) {
      const p = flooded[i];
      if (state[p] === TABLE) region[regionLen++] = p;
    }
  }

  // Print past the page's paper stays within reach of it, or reaches farther from right beside it and keeps the page's outline convex.
  const makeTable = (p: number) => {
    state[p] = TABLE;
    region[regionLen++] = p;
  };
  seams.forEach(makeTable);
  const beside: number[][] = [];
  // Dark that starts no surface in pieces that stay or fail is judged by colour at the end.
  const loose = new Uint8Array(n);
  for (let r = 0; r < refused.length; r++) {
    const first = refused[r];
    if (state[first]) continue;
    state[first] = NOT_TABLE;
    const part = [first];
    let nextToPage = false;
    let pastReach = false;
    let open = false;
    const met = new Set<number>();
    const turns = new Uint8Array(ANGLES);
    const add = (q: number) => {
      // A kept picture is page too.
      nextToPage ||= state[q] === PICTURE;
      open ||= state[q] === TABLE;
      if (state[q]) return;
      state[q] = NOT_TABLE;
      part.push(q);
    };
    for (let i = 0, last = 0; i < part.length; i++) {
      const p = part[i];
      const x = p % w;
      const byPage = besidePage(p);
      nextToPage ||= byPage;
      pastReach ||= !near(p);
      if (owner[p] && owner[p] !== last) met.add((last = owner[p]));
      const onBorder = x === 0 || x === w - 1 || p < w || p >= n - w;
      open ||= onBorder;
      if (byPage || onBorder) turns[turnOf(p)] = 1;
      if (x > 0) add(p - 1);
      if (x < w - 1) add(p + 1);
      if (p >= w) add(p - w);
      if (p < n - w) add(p + w);
    }
    // Dark that the page and its pictures shut in, away from the table and the photo's edge, is page too.
    if (nextToPage && !open) continue;
    if (!pastReach) {
      // Print within reach touches the page's paper; a dark speck on the table near the page does not.
      if (!nextToPage) part.forEach(makeTable);
      continue;
    }
    if (!met.size) {
      if (nextToPage) beside.push(part);
      else part.forEach(makeTable);
      continue;
    }
    if (!nextToPage) {
      part.forEach(makeTable);
      continue;
    }
    if (!surround(turns) && !juts(part) && completesPage(part)) {
      // Stripes a floor across the photo's corners cuts off start no surface, so colour judges them.
      for (const p of part) if (!owner[p]) loose[p] = 1;
      continue;
    }
    // Its surfaces are table, so are the seams between them, and the rest is judged anew: stripes' seams would tie a picture to the table.
    for (const p of part) state[p] = 0;
    for (const id of met) {
      const s = surfaces[id - 1];
      s.table = true;
      for (let i = s.start; i < s.end; i++) makeTable(flooded[i]);
    }
    part.filter((p) => !state[p] && (between(p, 0) || between(p, 2))).forEach(makeTable);
    for (const p of part) {
      if (state[p]) continue;
      loose[p] = 1;
      refused.push(p);
    }
  }
  // A pattern's colour starts two surfaces or more, and an object beside the page only one.
  const tableColours: { id: number; surfaces: number }[] = [];
  for (const foundTable of [true, false]) {
    surfaces.forEach((s, k) => {
      // Kept pictures and dark away from the page are not table, so they add no surface to a colour.
      if (s.table !== foundTable || (!foundTable && state[flooded[s.start]] !== NOT_TABLE)) return;
      const known = tableColours.find((c) => apart(seedOf(c.id), seedOf(k + 1)) !== FAR);
      if (known) known.surfaces++;
      else if (foundTable) tableColours.push({ id: k + 1, surfaces: 1 });
    });
  }
  const tableColour = (p: number) =>
    pairColours.find((k) => apart(p, seedOf(k)) !== FAR) ?? tableColours.find((c) => c.surfaces > 1 && apart(p, seedOf(c.id)) !== FAR)?.id;
  if (beside.length) {
    const table = new Uint8Array(n);
    for (let p = 0; p < n; p++) table[p] = state[p] === TABLE ? 1 : 0;
    const tableBefore = prefixSums(table);
    const passes = (part: number[]) => !juts(part) && markedInOutline(tableBefore, part) <= OUTLINE_SLACK * part.length;
    const touchesPage = (p: number) => {
      let touches = besidePage(p);
      eachBeside(p, w, n, (q) => (touches ||= state[q] === PICTURE));
      return touches;
    };
    const acrossEnd = (one: number[], sidesMet: number, span: Box) => {
      if (sidesMet & (sidesMet - 1)) return false;
      const alongRows = sidesMet === LEFT_SIDE || sidesMet === RIGHT_SIDE;
      const depth = ([x, y]: Point2) => (sidesMet === LEFT_SIDE ? x : sidesMet === RIGHT_SIDE ? -x : sidesMet === TOP_SIDE ? y : -y);
      const along = ([x, y]: Point2) => (alongRows ? y : x);
      const nearest = Math.min(...page.hull.map(depth));
      const [from, to] = alongRows ? [span.top, span.bottom] : [span.left, span.right];
      const spanned = (corner: Point2) => along(corner) >= from - PAGE_GAP && along(corner) <= to + PAGE_GAP;
      if (!page.hull.every((corner) => depth(corner) > nearest + 1 || spanned(corner))) return false;
      if (completesPage(one)) return true;
      // A curl puts table in a footer's hull with the page, but a footer spans the whole end: out to the paper's farthest points 45 degrees either way.
      const endCorner = (sign: number) => page.hull.reduce((a, b) => (depth(b) + sign * along(b) < depth(a) + sign * along(a) ? b : a));
      return spanned(endCorner(1)) && spanned(endCorner(-1));
    };
    for (const part of beside) {
      // Stripes that wood across the photo's top cuts off from its edge start no surface, so they are judged by colour.
      if (passes(part)) {
        for (const p of part) loose[p] = 1;
        continue;
      }
      const colours = part.map(tableColour);
      if (!colours.some(Boolean)) {
        part.forEach(makeTable);
        continue;
      }
      // Its table-coloured dark goes first, as narrow stripes that start no surface tie bands to the table.
      part.forEach((p, i) => {
        state[p] = 0;
        if (!colours[i]) return;
        owner[p] = colours[i]!;
        makeTable(p);
      });
      part.filter((p) => !state[p] && (between(p, 0) || between(p, 2))).forEach(makeTable);
      for (const first of part) {
        if (state[first]) continue;
        state[first] = NOT_TABLE;
        const one = [first];
        let sidesMet = 0;
        const span: Box = { left: w, top: h, right: -1, bottom: -1 };
        for (let i = 0; i < one.length; i++) {
          const x = one[i] % w;
          const y = (one[i] - x) / w;
          sidesMet |= (x === 0 ? LEFT_SIDE : 0) | (x === w - 1 ? RIGHT_SIDE : 0) | (y === 0 ? TOP_SIDE : 0) | (y === h - 1 ? BOTTOM_SIDE : 0);
          span.left = Math.min(span.left, x);
          span.right = Math.max(span.right, x);
          span.top = Math.min(span.top, y);
          span.bottom = Math.max(span.bottom, y);
          eachBeside(one[i], w, n, (q) => {
            if (state[q]) return;
            state[q] = NOT_TABLE;
            one.push(q);
          });
        }
        // A band, object or strip reaching the photo's edge beside the page is tied to the table there.
        if (one.some(touchesPage) && (one.every(near) || passes(one)) && (!sidesMet || acrossEnd(one, sidesMet, span))) for (const p of one) loose[p] = 1;
        else one.forEach(makeTable);
      }
    }
  }
  // Loose dark in a table colour is table, as a checked cloth's inner squares start no surface.
  const rest: number[] = [];
  for (let p = 0; p < n; p++) {
    if (!loose[p] || state[p] === TABLE) continue;
    const id = tableColour(p);
    if (!id) {
      rest.push(p);
      continue;
    }
    // Owned, so the seams between such squares are table too.
    owner[p] = id;
    makeTable(p);
  }
  // Cleared, as `between` looks past loose dark only.
  for (const p of rest) state[p] = 0;
  const restSeams = rest.filter((p) => between(p, 0) || between(p, 2));
  for (const p of rest) state[p] = NOT_TABLE;
  restSeams.forEach(makeTable);

  const tableIn = (left: number, right: number, top: number, bottom: number) => {
    for (let y = top; y <= bottom; y++) for (let p = y * w + left; p <= y * w + right; p++) if (state[p] === TABLE) return true;
    return false;
  };
  const across = tableIn(0, box.left - 1, box.top, box.bottom) && tableIn(box.right + 1, w - 1, box.top, box.bottom);
  const along = tableIn(box.left, box.right, 0, box.top - 1) && tableIn(box.left, box.right, box.bottom + 1, h - 1);
  if (!across && !along) return;
  if (regionLen <= BACKGROUND_AREA * n) return;
  for (let layer = 0, layerStart = 0; layer < SOFT_EDGE; layer++) {
    const layerEnd = regionLen;
    for (let i = layerStart; i < layerEnd; i++) {
      const p = region[i];
      const x = p % w;
      if (x > 0 && state[p - 1] !== TABLE) makeTable(p - 1);
      if (x < lastCol && state[p + 1] !== TABLE) makeTable(p + 1);
      if (p >= w && state[p - w] !== TABLE) makeTable(p - w);
      if (p < lastRow && state[p + w] !== TABLE) makeTable(p + w);
    }
    layerStart = layerEnd;
  }
  for (let i = 0; i < regionLen; i++) out[region[i]] = 255;
}

type Point2 = readonly [number, number];

/** Each row's span inside the convex hull of `hull`'s corners and the pixels of `part`, in a `w` wide image of `h` rows. */
function outlineWith(hull: Point2[], part: ArrayLike<number>, w: number, h: number): { lo: Float64Array; hi: Float64Array } {
  const lo = new Int32Array(h).fill(w);
  const hi = new Int32Array(h).fill(-1);
  for (let i = 0; i < part.length; i++) {
    const p = part[i];
    const x = p % w;
    const y = (p - x) / w;
    if (x < lo[y]) lo[y] = x;
    if (x > hi[y]) hi[y] = x;
  }
  const points = [...hull];
  hi.forEach((x, y) => x >= 0 && points.push([lo[y], y], [x, y]));
  return hullSpans(points, convexHull(points), h);
}

/** 1 inside `hull`, the convex hull of `points`, which hold each row's leftmost and rightmost point; 0 elsewhere. */
function hullMask(points: Point2[], hull: Point2[], w: number, h: number): Uint8Array {
  const { lo, hi } = hullSpans(points, hull, h);
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = Math.ceil(lo[y]); x <= hi[y]; x++) mask[y * w + x] = 1;
  return mask;
}

/** Each row's least and greatest x inside `hull`, the convex hull of `points`, which hold each row's leftmost and rightmost point. */
function hullSpans(points: Point2[], hull: Point2[], h: number): { lo: Float64Array; hi: Float64Array } {
  const lo = new Float64Array(h).fill(Infinity);
  const hi = new Float64Array(h).fill(-Infinity);
  const extend = (x: number, y: number) => {
    lo[y] = Math.min(lo[y], x);
    hi[y] = Math.max(hi[y], x);
  };
  for (const [x, y] of points) extend(x, y);
  hull.forEach(([ax, ay], i) => {
    const [bx, by] = hull[(i + 1) % hull.length];
    for (let y = Math.min(ay, by) + 1; y < Math.max(ay, by); y++) extend(ax + ((bx - ax) * (y - ay)) / (by - ay), y);
  });
  return { lo, hi };
}

/**
 * The sides of the convex `hull` at least `least` long, as outward normals and offsets (past a side, nx * x + ny * y > offset):
 * runs of edges turning less than SIDE_TURN from the run's first, each taken as the line through its ends.
 */
function hullSides(hull: Point2[], least: number): { nx: number; ny: number; offset: number }[] {
  const count = hull.length;
  const cx = hull.reduce((sum, [x]) => sum + x, 0) / count;
  const cy = hull.reduce((sum, [, y]) => sum + y, 0) / count;
  const heading = (i: number) => {
    const [ax, ay] = hull[i % count];
    const [bx, by] = hull[(i + 1) % count];
    return Math.atan2(by - ay, bx - ax);
  };
  const turn = (a: number, b: number) => Math.abs(((b - a + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
  let start = 0;
  for (let i = 1; i < count; i++) if (turn(heading(i - 1), heading(i)) > turn(heading(start - 1 + count), heading(start))) start = i;
  const sides: { nx: number; ny: number; offset: number }[] = [];
  for (let i = start; i < start + count; ) {
    let j = i + 1;
    while (j < start + count && turn(heading(i), heading(j)) < SIDE_TURN) j++;
    const [ax, ay] = hull[i % count];
    const [bx, by] = hull[j % count];
    const length = Math.hypot(bx - ax, by - ay);
    if (length >= least) {
      const sign = (by - ay) * (cx - ax) - (bx - ax) * (cy - ay) > 0 ? -1 : 1;
      const nx = (sign * (by - ay)) / length;
      const ny = (-sign * (bx - ax)) / length;
      sides.push({ nx, ny, offset: nx * ax + ny * ay });
    }
    i = j;
  }
  return sides;
}

/** The least distance between two parallel lines that hold the convex `hull` between them, one along an edge. */
function leastWidth(hull: Point2[]): number {
  let least = 0;
  hull.forEach(([ax, ay], i) => {
    const [bx, by] = hull[(i + 1) % hull.length];
    const length = Math.hypot(bx - ax, by - ay);
    let widest = 0;
    for (const [x, y] of hull) widest = Math.max(widest, Math.abs((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / length);
    if (!least || widest < least) least = widest;
  });
  return least;
}

/** The convex hull of `points` by the monotone chain. */
function convexHull(points: Point2[]): Point2[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Point2, a: Point2, b: Point2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: Point2[]) => {
    const chain: Point2[] = [];
    for (const p of list) {
      while (chain.length >= 2 && cross(chain[chain.length - 2], chain[chain.length - 1], p) <= 0) chain.pop();
      chain.push(p);
    }
    chain.pop();
    return chain;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/**
 * Each `counted` pixel's chromaticity (R, G and B over their sum) and brightness (luma + 1), its RGB in `rgba`
 * averaged over the `counted` pixels in the (2r + 1)² square around it.
 */
function meanColours(rgba: Uint8Array, counted: Uint8Array, w: number, h: number, r: number): { tint: Float32Array; bright: Float32Array } {
  // Sums of R, G, B and the count above and left of each corner of the pixel grid.
  const row = (w + 1) * 4;
  const sums = new Int32Array(row * (h + 1));
  for (let y = 0; y < h; y++) {
    let red = 0;
    let green = 0;
    let blue = 0;
    let count = 0;
    let p = y * w;
    let p4 = p * 4;
    let corner = (y + 1) * row + 4;
    let above = y * row + 4;
    for (let x = 0; x < w; x++, p++, p4 += 4, corner += 4, above += 4) {
      if (counted[p]) {
        red += rgba[p4];
        green += rgba[p4 + 1];
        blue += rgba[p4 + 2];
        count++;
      }
      sums[corner] = sums[above] + red;
      sums[corner + 1] = sums[above + 1] + green;
      sums[corner + 2] = sums[above + 2] + blue;
      sums[corner + 3] = sums[above + 3] + count;
    }
  }
  const tint = new Float32Array(w * h * 3);
  const bright = new Float32Array(w * h);
  const lefts = new Int32Array(w);
  const rights = new Int32Array(w);
  for (let x = 0; x < w; x++) {
    lefts[x] = (x > r ? x - r : 0) * 4;
    rights[x] = (x + r + 1 < w ? x + r + 1 : w) * 4;
  }
  const l0 = LUMA[0];
  const l1 = LUMA[1];
  const l2 = LUMA[2];
  for (let y = 0, p = 0, p3 = 0; y < h; y++) {
    const top = (y > r ? y - r : 0) * row;
    const bottom = (y + r + 1 < h ? y + r + 1 : h) * row;
    for (let x = 0; x < w; x++, p++, p3 += 3) {
      if (!counted[p]) continue;
      const lx = lefts[x];
      const rx = rights[x];
      const a = bottom + rx;
      const b = bottom + lx;
      const c = top + rx;
      const d = top + lx;
      const count = sums[a + 3] - sums[b + 3] - sums[c + 3] + sums[d + 3];
      const red = (sums[a] - sums[b] - sums[c] + sums[d]) / count;
      const green = (sums[a + 1] - sums[b + 1] - sums[c + 1] + sums[d + 1]) / count;
      const blue = (sums[a + 2] - sums[b + 2] - sums[c + 2] + sums[d + 2]) / count;
      const sum = red + green + blue + 1;
      tint[p3] = red / sum;
      tint[p3 + 1] = green / sum;
      tint[p3 + 2] = blue / sum;
      bright[p] = l0 * red + l1 * green + l2 * blue + 1;
    }
  }
  return { tint, bright };
}

// Hue shift (in r / (r + g + b)) or brightness share that marks a fill so its paper comes from around it.
const FILL_HUE = [0.03, 0.05] as const;
const FILL_DARK = [0.3, 0.42] as const;
// A fill counts only across at least 2 * FILL_CORE + 1 px: a bold stroke or a small coloured label keeps the levels.
const FILL_CORE = 7;
// Light print on a dark card: strokes up to 2 * FILL_STROKE px wide within FILL_PRINT px, FILL_INK of paper luma brighter.
const FILL_STROKE = 2;
const FILL_PRINT = 2 * FILL_CORE;
const FILL_INK = 0.15;
const FILL_GROW = 2;
// Nearby tint extends a fill when its shift from paper points in the same direction.
const FILL_TINT = 0.05;
const FILL_SAME = 0.8;
// Fills are judged on the page's mean colour over this radius: light print on a dark card leaves it dark.
const FILL_MEAN = 3;
// The paper under a fill is the mean paper within these radii, the nearest that holds enough paper.
const FILL_REACH = [15, 60] as const;

// Separable box blur of `src` (`w` x `h`) with radius `r`, three times: close to a Gaussian.
function boxBlur(src: Float32Array, w: number, h: number, r: number, scratch?: Float32Array): Float32Array {
  const n = w * h;
  const denom = 2 * r + 1;
  const a = scratch && scratch.length === n ? scratch : new Float32Array(n);
  const b = new Float32Array(n);
  const colSum = new Float64Array(w);
  const midStart = r < w - 1 ? r : w - 1;
  const midEnd = w - r - 1 > midStart ? w - r - 1 : midStart;
  const r1 = r + 1;
  const blurRows = (s: Float32Array, dst: Float32Array) => {
    for (let y = 0; y < h; y++) {
      const base = y * w;
      const last = base + w - 1;
      let sum = r1 * s[base];
      for (let k = 1; k <= r; k++) sum += s[base + (k < w ? k : w - 1)];
      for (let i = 0; i < midStart; i++) {
        dst[base + i] = sum / denom;
        const add = i + r1 < w ? s[base + i + r1] : s[last];
        sum += add - s[base];
      }
      for (let p = base + midStart, pEnd = base + midEnd, ai = p + r1, si = p - r; p < pEnd; p++, ai++, si++) {
        dst[p] = sum / denom;
        sum += s[ai] - s[si];
      }
      for (let i = midEnd; i < w; i++) {
        dst[base + i] = sum / denom;
        if (i + 1 < w) {
          const sub = i - r > 0 ? s[base + i - r] : s[base];
          sum += s[last] - sub;
        }
      }
    }
  };
  const blurCols = (s: Float32Array, dst: Float32Array) => {
    for (let x = 0; x < w; x++) colSum[x] = r1 * s[x];
    for (let k = 1; k <= r; k++) {
      const row = (k < h ? k : h - 1) * w;
      for (let x = 0; x < w; x++) colSum[x] += s[row + x];
    }
    for (let y = 0; y < h; y++) {
      const outRow = y * w;
      if (y + 1 < h) {
        const addRow = (y + r1 < h ? y + r1 : h - 1) * w;
        const subRow = (y - r > 0 ? y - r : 0) * w;
        for (let x = 0, o = outRow, ai = addRow, si = subRow; x < w; x++, o++, ai++, si++) {
          const c = colSum[x];
          dst[o] = c / denom;
          colSum[x] = c + (s[ai] - s[si]);
        }
      } else {
        for (let x = 0, o = outRow; x < w; x++, o++) dst[o] = colSum[x] / denom;
      }
    }
  };
  blurRows(src, a);
  blurCols(a, b);
  blurRows(b, a);
  blurCols(a, b);
  blurRows(b, a);
  blurCols(a, b);
  return b;
}

// Batched 3-channel boxBlur of RGBA `rgba` (channels 0..2), sharing loop control across channels.
function boxBlurRgb(rgba: Uint8Array, w: number, h: number, r: number): [Float32Array, Float32Array, Float32Array] {
  const n = w * h;
  const denom = 2 * r + 1;
  const r1 = r + 1;
  const a0 = new Float32Array(n);
  const a1 = new Float32Array(n);
  const a2 = new Float32Array(n);
  const b0 = new Float32Array(n);
  const b1 = new Float32Array(n);
  const b2 = new Float32Array(n);
  const cs0 = new Float64Array(w);
  const cs1 = new Float64Array(w);
  const cs2 = new Float64Array(w);
  const midStart = r < w - 1 ? r : w - 1;
  const midEnd = w - r - 1 > midStart ? w - r - 1 : midStart;

  for (let y = 0; y < h; y++) {
    const base = y * w;
    const base4 = base * 4;
    const last4 = (base + w - 1) * 4;
    const f0 = rgba[base4], f1 = rgba[base4 + 1], f2 = rgba[base4 + 2];
    const l0 = rgba[last4], l1 = rgba[last4 + 1], l2 = rgba[last4 + 2];
    let s0 = r1 * f0, s1 = r1 * f1, s2 = r1 * f2;
    for (let k = 1; k <= r; k++) {
      const p4 = (base + (k < w ? k : w - 1)) * 4;
      s0 += rgba[p4]; s1 += rgba[p4 + 1]; s2 += rgba[p4 + 2];
    }
    for (let i = 0; i < midStart; i++) {
      a0[base + i] = s0 / denom; a1[base + i] = s1 / denom; a2[base + i] = s2 / denom;
      const add4 = i + r1 < w ? (base + i + r1) * 4 : last4;
      s0 += rgba[add4] - f0; s1 += rgba[add4 + 1] - f1; s2 += rgba[add4 + 2] - f2;
    }
    for (let p = base + midStart, pEnd = base + midEnd, add4 = (p + r1) * 4, sub4 = (p - r) * 4; p < pEnd; p++, add4 += 4, sub4 += 4) {
      a0[p] = s0 / denom; a1[p] = s1 / denom; a2[p] = s2 / denom;
      s0 += rgba[add4] - rgba[sub4];
      s1 += rgba[add4 + 1] - rgba[sub4 + 1];
      s2 += rgba[add4 + 2] - rgba[sub4 + 2];
    }
    for (let i = midEnd; i < w; i++) {
      a0[base + i] = s0 / denom; a1[base + i] = s1 / denom; a2[base + i] = s2 / denom;
      if (i + 1 < w) {
        const sub4 = i - r > 0 ? (base + i - r) * 4 : base4;
        s0 += l0 - rgba[sub4]; s1 += l1 - rgba[sub4 + 1]; s2 += l2 - rgba[sub4 + 2];
      }
    }
  }
  const blurCols3 = () => {
    for (let x = 0; x < w; x++) { cs0[x] = r1 * a0[x]; cs1[x] = r1 * a1[x]; cs2[x] = r1 * a2[x]; }
    for (let k = 1; k <= r; k++) {
      const row = (k < h ? k : h - 1) * w;
      for (let x = 0; x < w; x++) { cs0[x] += a0[row + x]; cs1[x] += a1[row + x]; cs2[x] += a2[row + x]; }
    }
    for (let y = 0; y < h; y++) {
      const outRow = y * w;
      if (y + 1 < h) {
        const addRow = (y + r1 < h ? y + r1 : h - 1) * w;
        const subRow = (y - r > 0 ? y - r : 0) * w;
        for (let x = 0; x < w; x++) {
          const c0 = cs0[x]; b0[outRow + x] = c0 / denom; cs0[x] = c0 + (a0[addRow + x] - a0[subRow + x]);
          const c1 = cs1[x]; b1[outRow + x] = c1 / denom; cs1[x] = c1 + (a1[addRow + x] - a1[subRow + x]);
          const c2 = cs2[x]; b2[outRow + x] = c2 / denom; cs2[x] = c2 + (a2[addRow + x] - a2[subRow + x]);
        }
      } else {
        for (let x = 0; x < w; x++) { b0[outRow + x] = cs0[x] / denom; b1[outRow + x] = cs1[x] / denom; b2[outRow + x] = cs2[x] / denom; }
      }
    }
  };
  const blurRows3 = () => {
    for (let y = 0; y < h; y++) {
      const base = y * w;
      const last = base + w - 1;
      let s0 = r1 * b0[base], s1 = r1 * b1[base], s2 = r1 * b2[base];
      for (let k = 1; k <= r; k++) {
        const idx = base + (k < w ? k : w - 1);
        s0 += b0[idx]; s1 += b1[idx]; s2 += b2[idx];
      }
      for (let i = 0; i < midStart; i++) {
        a0[base + i] = s0 / denom; a1[base + i] = s1 / denom; a2[base + i] = s2 / denom;
        const add = i + r1 < w ? base + i + r1 : last;
        s0 += b0[add] - b0[base]; s1 += b1[add] - b1[base]; s2 += b2[add] - b2[base];
      }
      for (let p = base + midStart, pEnd = base + midEnd; p < pEnd; p++) {
        a0[p] = s0 / denom; a1[p] = s1 / denom; a2[p] = s2 / denom;
        s0 += b0[p + r1] - b0[p - r];
        s1 += b1[p + r1] - b1[p - r];
        s2 += b2[p + r1] - b2[p - r];
      }
      for (let i = midEnd; i < w; i++) {
        a0[base + i] = s0 / denom; a1[base + i] = s1 / denom; a2[base + i] = s2 / denom;
        if (i + 1 < w) {
          const sub = i - r > 0 ? base + i - r : base;
          s0 += b0[last] - b0[sub]; s1 += b1[last] - b1[sub]; s2 += b2[last] - b2[sub];
        }
      }
    }
  };
  blurCols3();
  blurRows3();
  blurCols3();
  blurRows3();
  blurCols3();
  return [b0, b1, b2];
}

// Batched 4-channel boxBlur of `weight` and `weight * paper` RGB, sharing loop control across channels.
function boxBlurWeightedRgb(
  paper: Uint8Array,
  weight: Float32Array,
  w: number,
  h: number,
  r: number,
  a0: Float32Array,
  a1: Float32Array,
  a2: Float32Array,
  a3: Float32Array,
): [Float32Array, Float32Array, Float32Array, Float32Array] {
  const n = w * h;
  const denom = 2 * r + 1;
  const r1 = r + 1;
  const b0 = new Float32Array(n);
  const b1 = new Float32Array(n);
  const b2 = new Float32Array(n);
  const b3 = new Float32Array(n);
  const cs0 = new Float64Array(w);
  const cs1 = new Float64Array(w);
  const cs2 = new Float64Array(w);
  const cs3 = new Float64Array(w);
  const midStart = r < w - 1 ? r : w - 1;
  const midEnd = w - r - 1 > midStart ? w - r - 1 : midStart;

  // Pass 1 rows directly from `weight` and `paper` (weight is 0 or 1, so weighted RGB is exact).
  for (let y = 0; y < h; y++) {
    const base = y * w;
    const last = base + w - 1;
    const fw = weight[base], fr = fw * paper[base * 4], fg = fw * paper[base * 4 + 1], fb = fw * paper[base * 4 + 2];
    const lw = weight[last], lr = lw * paper[last * 4], lg = lw * paper[last * 4 + 1], lb = lw * paper[last * 4 + 2];
    let s0 = r1 * fw, s1 = r1 * fr, s2 = r1 * fg, s3 = r1 * fb;
    for (let k = 1; k <= r; k++) {
      const idx = base + (k < w ? k : w - 1);
      const wk = weight[idx];
      s0 += wk;
      if (wk) {
        const p4 = idx * 4;
        s1 += paper[p4]; s2 += paper[p4 + 1]; s3 += paper[p4 + 2];
      }
    }
    for (let i = 0; i < midStart; i++) {
      a0[base + i] = s0 / denom; a1[base + i] = s1 / denom; a2[base + i] = s2 / denom; a3[base + i] = s3 / denom;
      const ai = i + r1 < w ? base + i + r1 : last;
      const aw = weight[ai];
      const a4 = ai * 4;
      s0 += aw - fw;
      s1 += aw * paper[a4] - fr;
      s2 += aw * paper[a4 + 1] - fg;
      s3 += aw * paper[a4 + 2] - fb;
    }
    for (let p = base + midStart, pEnd = base + midEnd; p < pEnd; p++) {
      a0[p] = s0 / denom; a1[p] = s1 / denom; a2[p] = s2 / denom; a3[p] = s3 / denom;
      const ai = p + r1;
      const si = p - r;
      const aw = weight[ai];
      const sw = weight[si];
      if (aw !== sw || aw) {
        const a4 = ai * 4;
        const s4 = si * 4;
        s0 += aw - sw;
        s1 += aw * paper[a4] - sw * paper[s4];
        s2 += aw * paper[a4 + 1] - sw * paper[s4 + 1];
        s3 += aw * paper[a4 + 2] - sw * paper[s4 + 2];
      }
    }
    for (let i = midEnd; i < w; i++) {
      a0[base + i] = s0 / denom; a1[base + i] = s1 / denom; a2[base + i] = s2 / denom; a3[base + i] = s3 / denom;
      if (i + 1 < w) {
        const si = i - r > 0 ? base + i - r : base;
        const sw = weight[si];
        const s4 = si * 4;
        s0 += lw - sw;
        s1 += lr - sw * paper[s4];
        s2 += lg - sw * paper[s4 + 1];
        s3 += lb - sw * paper[s4 + 2];
      }
    }
  }
  const blurCols4 = () => {
    for (let x = 0; x < w; x++) { cs0[x] = r1 * a0[x]; cs1[x] = r1 * a1[x]; cs2[x] = r1 * a2[x]; cs3[x] = r1 * a3[x]; }
    for (let k = 1; k <= r; k++) {
      const row = (k < h ? k : h - 1) * w;
      for (let x = 0; x < w; x++) { cs0[x] += a0[row + x]; cs1[x] += a1[row + x]; cs2[x] += a2[row + x]; cs3[x] += a3[row + x]; }
    }
    for (let y = 0; y < h; y++) {
      const outRow = y * w;
      if (y + 1 < h) {
        const addRow = (y + r1 < h ? y + r1 : h - 1) * w;
        const subRow = (y - r > 0 ? y - r : 0) * w;
        for (let x = 0; x < w; x++) {
          const c0 = cs0[x]; b0[outRow + x] = c0 / denom; cs0[x] = c0 + (a0[addRow + x] - a0[subRow + x]);
          const c1 = cs1[x]; b1[outRow + x] = c1 / denom; cs1[x] = c1 + (a1[addRow + x] - a1[subRow + x]);
          const c2 = cs2[x]; b2[outRow + x] = c2 / denom; cs2[x] = c2 + (a2[addRow + x] - a2[subRow + x]);
          const c3 = cs3[x]; b3[outRow + x] = c3 / denom; cs3[x] = c3 + (a3[addRow + x] - a3[subRow + x]);
        }
      } else {
        for (let x = 0; x < w; x++) {
          b0[outRow + x] = cs0[x] / denom; b1[outRow + x] = cs1[x] / denom; b2[outRow + x] = cs2[x] / denom; b3[outRow + x] = cs3[x] / denom;
        }
      }
    }
  };
  const blurRows4 = () => {
    for (let y = 0; y < h; y++) {
      const base = y * w;
      const last = base + w - 1;
      let s0 = r1 * b0[base], s1 = r1 * b1[base], s2 = r1 * b2[base], s3 = r1 * b3[base];
      for (let k = 1; k <= r; k++) {
        const idx = base + (k < w ? k : w - 1);
        s0 += b0[idx]; s1 += b1[idx]; s2 += b2[idx]; s3 += b3[idx];
      }
      for (let i = 0; i < midStart; i++) {
        a0[base + i] = s0 / denom; a1[base + i] = s1 / denom; a2[base + i] = s2 / denom; a3[base + i] = s3 / denom;
        const add = i + r1 < w ? base + i + r1 : last;
        s0 += b0[add] - b0[base]; s1 += b1[add] - b1[base]; s2 += b2[add] - b2[base]; s3 += b3[add] - b3[base];
      }
      for (let p = base + midStart, pEnd = base + midEnd; p < pEnd; p++) {
        a0[p] = s0 / denom; a1[p] = s1 / denom; a2[p] = s2 / denom; a3[p] = s3 / denom;
        s0 += b0[p + r1] - b0[p - r];
        s1 += b1[p + r1] - b1[p - r];
        s2 += b2[p + r1] - b2[p - r];
        s3 += b3[p + r1] - b3[p - r];
      }
      for (let i = midEnd; i < w; i++) {
        a0[base + i] = s0 / denom; a1[base + i] = s1 / denom; a2[base + i] = s2 / denom; a3[base + i] = s3 / denom;
        if (i + 1 < w) {
          const sub = i - r > 0 ? base + i - r : base;
          s0 += b0[last] - b0[sub]; s1 += b1[last] - b1[sub]; s2 += b2[last] - b2[sub]; s3 += b3[last] - b3[sub];
        }
      }
    }
  };
  blurCols4();
  blurRows4();
  blurCols4();
  blurRows4();
  blurCols4();
  return [b0, b1, b2, b3];
}

function extremaFilter(src: Float32Array, w: number, h: number, r: number, isMin: boolean, scratch?: Float32Array): Float32Array {
  const n = w * h;
  const tmp = scratch && scratch.length === n ? scratch : new Float32Array(n);
  const res = new Float32Array(n);
  if (r === 2 && w >= 4 && h >= 4) {
    if (isMin) {
      for (let y = 0; y < h; y++) {
        const base = y * w;
        const s0 = src[base], s1 = src[base + 1], s2 = src[base + 2], s3 = src[base + 3];
        let m = s0 < s1 ? s0 : s1;
        if (s2 < m) m = s2;
        tmp[base] = m;
        tmp[base + 1] = s3 < m ? s3 : m;
        for (let p = base + 2, end = base + w - 2; p < end; p++) {
          let v = src[p - 2];
          let t = src[p - 1]; if (t < v) v = t;
          t = src[p]; if (t < v) v = t;
          t = src[p + 1]; if (t < v) v = t;
          t = src[p + 2]; if (t < v) v = t;
          tmp[p] = v;
        }
        const e0 = src[base + w - 4], e1 = src[base + w - 3], e2 = src[base + w - 2], e3 = src[base + w - 1];
        m = e1 < e2 ? e1 : e2;
        if (e3 < m) m = e3;
        tmp[base + w - 1] = m;
        tmp[base + w - 2] = e0 < m ? e0 : m;
      }
      for (let y = 0; y < h; y++) {
        const r0 = (y > 1 ? y - 2 : 0) * w;
        const r1 = (y > 0 ? y - 1 : 0) * w;
        const r2 = y * w;
        const r3 = (y + 1 < h ? y + 1 : h - 1) * w;
        const r4 = (y + 2 < h ? y + 2 : h - 1) * w;
        for (let x = 0; x < w; x++) {
          let v = tmp[r0 + x];
          let t = tmp[r1 + x]; if (t < v) v = t;
          t = tmp[r2 + x]; if (t < v) v = t;
          t = tmp[r3 + x]; if (t < v) v = t;
          t = tmp[r4 + x]; if (t < v) v = t;
          res[r2 + x] = v;
        }
      }
    } else {
      for (let y = 0; y < h; y++) {
        const base = y * w;
        const s0 = src[base], s1 = src[base + 1], s2 = src[base + 2], s3 = src[base + 3];
        let m = s0 > s1 ? s0 : s1;
        if (s2 > m) m = s2;
        tmp[base] = m;
        tmp[base + 1] = s3 > m ? s3 : m;
        for (let p = base + 2, end = base + w - 2; p < end; p++) {
          let v = src[p - 2];
          let t = src[p - 1]; if (t > v) v = t;
          t = src[p]; if (t > v) v = t;
          t = src[p + 1]; if (t > v) v = t;
          t = src[p + 2]; if (t > v) v = t;
          tmp[p] = v;
        }
        const e0 = src[base + w - 4], e1 = src[base + w - 3], e2 = src[base + w - 2], e3 = src[base + w - 1];
        m = e1 > e2 ? e1 : e2;
        if (e3 > m) m = e3;
        tmp[base + w - 1] = m;
        tmp[base + w - 2] = e0 > m ? e0 : m;
      }
      for (let y = 0; y < h; y++) {
        const r0 = (y > 1 ? y - 2 : 0) * w;
        const r1 = (y > 0 ? y - 1 : 0) * w;
        const r2 = y * w;
        const r3 = (y + 1 < h ? y + 1 : h - 1) * w;
        const r4 = (y + 2 < h ? y + 2 : h - 1) * w;
        for (let x = 0; x < w; x++) {
          let v = tmp[r0 + x];
          let t = tmp[r1 + x]; if (t > v) v = t;
          t = tmp[r2 + x]; if (t > v) v = t;
          t = tmp[r3 + x]; if (t > v) v = t;
          t = tmp[r4 + x]; if (t > v) v = t;
          res[r2 + x] = v;
        }
      }
    }
    return res;
  }

  const k = 2 * r + 1;
  const r2 = 2 * r;
  const totalW = w + r2;
  const aheadH = new Float32Array(totalW);
  for (let y = 0; y < h; y++) {
    const base = y * w;
    for (let b = 0; b < totalW; b += k) {
      const end = b + k < totalW ? b + k : totalW;
      if (b >= r && end <= r + w) {
        let cur = (aheadH[b] = src[base + b - r]);
        if (isMin) {
          for (let j = b + 1, si = base + b - r + 1; j < end; j++, si++) {
            const v = src[si];
            if (v < cur) cur = v;
            aheadH[j] = cur;
          }
        } else {
          for (let j = b + 1, si = base + b - r + 1; j < end; j++, si++) {
            const v = src[si];
            if (v > cur) cur = v;
            aheadH[j] = cur;
          }
        }
      } else {
        const s0 = b < r ? 0 : b - r < w ? b - r : w - 1;
        let cur = (aheadH[b] = src[base + s0]);
        if (isMin) {
          for (let j = b + 1; j < end; j++) {
            const si = j < r ? 0 : j - r < w ? j - r : w - 1;
            const v = src[base + si];
            if (v < cur) cur = v;
            aheadH[j] = cur;
          }
        } else {
          for (let j = b + 1; j < end; j++) {
            const si = j < r ? 0 : j - r < w ? j - r : w - 1;
            const v = src[base + si];
            if (v > cur) cur = v;
            aheadH[j] = cur;
          }
        }
      }
    }
    for (let b = 0; b < w; b += k) {
      const end = b + k < totalW ? b + k : totalW;
      if (b >= r && end <= w) {
        let cur = src[base + end - 1 - r];
        if (isMin) {
          const a0 = aheadH[end - 1 + r2];
          tmp[base + end - 1] = cur < a0 ? cur : a0;
          for (let j = end - 2, si = base + end - 2 - r; j >= b; j--, si--) {
            const v = src[si];
            if (v < cur) cur = v;
            const a = aheadH[j + r2];
            tmp[base + j] = cur < a ? cur : a;
          }
        } else {
          const a0 = aheadH[end - 1 + r2];
          tmp[base + end - 1] = cur > a0 ? cur : a0;
          for (let j = end - 2, si = base + end - 2 - r; j >= b; j--, si--) {
            const v = src[si];
            if (v > cur) cur = v;
            const a = aheadH[j + r2];
            tmp[base + j] = cur > a ? cur : a;
          }
        }
      } else {
        const lastIdx = end - 1 < r ? 0 : end - 1 - r < w ? end - 1 - r : w - 1;
        let cur = src[base + lastIdx];
        if (isMin) {
          if (end - 1 < w) {
            const a0 = aheadH[end - 1 + r2];
            tmp[base + end - 1] = cur < a0 ? cur : a0;
          }
          for (let j = end - 2; j >= b; j--) {
            const si = j < r ? 0 : j - r < w ? j - r : w - 1;
            const v = src[base + si];
            if (v < cur) cur = v;
            if (j < w) {
              const a = aheadH[j + r2];
              tmp[base + j] = cur < a ? cur : a;
            }
          }
        } else {
          if (end - 1 < w) {
            const a0 = aheadH[end - 1 + r2];
            tmp[base + end - 1] = cur > a0 ? cur : a0;
          }
          for (let j = end - 2; j >= b; j--) {
            const si = j < r ? 0 : j - r < w ? j - r : w - 1;
            const v = src[base + si];
            if (v > cur) cur = v;
            if (j < w) {
              const a = aheadH[j + r2];
              tmp[base + j] = cur > a ? cur : a;
            }
          }
        }
      }
    }
  }

  const aheadV = new Float32Array((k - 1) * w);
  const curRow = new Float32Array(w);
  const w4 = w - 3;
  const rowOf = (j: number) => (j < r ? 0 : j - r < h ? j - r : h - 1) * w;
  for (let b = 0; b < h; b += k) {
    const end = b + k;
    const outEnd = end < h ? end : h;
    const tMax = outEnd - b - 1;
    if (tMax > 0) {
      const r0 = rowOf(b + k);
      for (let x = 0; x < w; x++) aheadV[x] = tmp[r0 + x];
      if (isMin) {
        for (let t = 1; t < tMax; t++) {
          const srcRow = rowOf(b + k + t);
          const prev = (t - 1) * w;
          const dst = t * w;
          let x = 0;
          for (; x < w4; x += 4) {
            let a = aheadV[prev + x], v = tmp[srcRow + x]; aheadV[dst + x] = v < a ? v : a;
            a = aheadV[prev + x + 1]; v = tmp[srcRow + x + 1]; aheadV[dst + x + 1] = v < a ? v : a;
            a = aheadV[prev + x + 2]; v = tmp[srcRow + x + 2]; aheadV[dst + x + 2] = v < a ? v : a;
            a = aheadV[prev + x + 3]; v = tmp[srcRow + x + 3]; aheadV[dst + x + 3] = v < a ? v : a;
          }
          for (; x < w; x++) {
            const a = aheadV[prev + x], v = tmp[srcRow + x];
            aheadV[dst + x] = v < a ? v : a;
          }
        }
      } else {
        for (let t = 1; t < tMax; t++) {
          const srcRow = rowOf(b + k + t);
          const prev = (t - 1) * w;
          const dst = t * w;
          let x = 0;
          for (; x < w4; x += 4) {
            let a = aheadV[prev + x], v = tmp[srcRow + x]; aheadV[dst + x] = v > a ? v : a;
            a = aheadV[prev + x + 1]; v = tmp[srcRow + x + 1]; aheadV[dst + x + 1] = v > a ? v : a;
            a = aheadV[prev + x + 2]; v = tmp[srcRow + x + 2]; aheadV[dst + x + 2] = v > a ? v : a;
            a = aheadV[prev + x + 3]; v = tmp[srcRow + x + 3]; aheadV[dst + x + 3] = v > a ? v : a;
          }
          for (; x < w; x++) {
            const a = aheadV[prev + x], v = tmp[srcRow + x];
            aheadV[dst + x] = v > a ? v : a;
          }
        }
      }
    }
    const lastSrcRow = rowOf(end - 1);
    for (let x = 0; x < w; x++) curRow[x] = tmp[lastSrcRow + x];
    if (end - 1 < h) {
      const outRow = (end - 1) * w;
      const aOff = (end - 1 - b - 1) * w;
      if (isMin) {
        for (let x = 0; x < w; x++) { const c = curRow[x], a = aheadV[aOff + x]; res[outRow + x] = c < a ? c : a; }
      } else {
        for (let x = 0; x < w; x++) { const c = curRow[x], a = aheadV[aOff + x]; res[outRow + x] = c > a ? c : a; }
      }
    }
    if (isMin) {
      for (let y = end - 2; y > b; y--) {
        const srcRow = rowOf(y);
        if (y < h) {
          const outRow = y * w;
          const aOff = (y - b - 1) * w;
          let x = 0;
          for (; x < w4; x += 4) {
            let c = curRow[x], v = tmp[srcRow + x]; if (v < c) { c = v; curRow[x] = c; } let a = aheadV[aOff + x]; res[outRow + x] = c < a ? c : a;
            c = curRow[x + 1]; v = tmp[srcRow + x + 1]; if (v < c) { c = v; curRow[x + 1] = c; } a = aheadV[aOff + x + 1]; res[outRow + x + 1] = c < a ? c : a;
            c = curRow[x + 2]; v = tmp[srcRow + x + 2]; if (v < c) { c = v; curRow[x + 2] = c; } a = aheadV[aOff + x + 2]; res[outRow + x + 2] = c < a ? c : a;
            c = curRow[x + 3]; v = tmp[srcRow + x + 3]; if (v < c) { c = v; curRow[x + 3] = c; } a = aheadV[aOff + x + 3]; res[outRow + x + 3] = c < a ? c : a;
          }
          for (; x < w; x++) {
            let c = curRow[x]; const v = tmp[srcRow + x]; if (v < c) { c = v; curRow[x] = c; } const a = aheadV[aOff + x]; res[outRow + x] = c < a ? c : a;
          }
        } else {
          for (let x = 0; x < w; x++) { const v = tmp[srcRow + x]; if (v < curRow[x]) curRow[x] = v; }
        }
      }
      const bSrcRow = rowOf(b);
      const bOutRow = b * w;
      for (let x = 0; x < w; x++) { const c = curRow[x], v = tmp[bSrcRow + x]; res[bOutRow + x] = v < c ? v : c; }
    } else {
      for (let y = end - 2; y > b; y--) {
        const srcRow = rowOf(y);
        if (y < h) {
          const outRow = y * w;
          const aOff = (y - b - 1) * w;
          let x = 0;
          for (; x < w4; x += 4) {
            let c = curRow[x], v = tmp[srcRow + x]; if (v > c) { c = v; curRow[x] = c; } let a = aheadV[aOff + x]; res[outRow + x] = c > a ? c : a;
            c = curRow[x + 1]; v = tmp[srcRow + x + 1]; if (v > c) { c = v; curRow[x + 1] = c; } a = aheadV[aOff + x + 1]; res[outRow + x + 1] = c > a ? c : a;
            c = curRow[x + 2]; v = tmp[srcRow + x + 2]; if (v > c) { c = v; curRow[x + 2] = c; } a = aheadV[aOff + x + 2]; res[outRow + x + 2] = c > a ? c : a;
            c = curRow[x + 3]; v = tmp[srcRow + x + 3]; if (v > c) { c = v; curRow[x + 3] = c; } a = aheadV[aOff + x + 3]; res[outRow + x + 3] = c > a ? c : a;
          }
          for (; x < w; x++) {
            let c = curRow[x]; const v = tmp[srcRow + x]; if (v > c) { c = v; curRow[x] = c; } const a = aheadV[aOff + x]; res[outRow + x] = c > a ? c : a;
          }
        } else {
          for (let x = 0; x < w; x++) { const v = tmp[srcRow + x]; if (v > curRow[x]) curRow[x] = v; }
        }
      }
      const bSrcRow = rowOf(b);
      const bOutRow = b * w;
      for (let x = 0; x < w; x++) { const c = curRow[x], v = tmp[bSrcRow + x]; res[bOutRow + x] = v > c ? v : c; }
    }
  }
  return res;
}

function maxFilter(src: Float32Array, w: number, h: number, r: number, scratch?: Float32Array): Float32Array {
  return extremaFilter(src, w, h, r, false, scratch);
}

function minFilter(src: Float32Array, w: number, h: number, r: number, scratch?: Float32Array): Float32Array {
  return extremaFilter(src, w, h, r, true, scratch);
}

// A broad fill joined to two frame edges, or one edge and dark background, can be the surface under the document.
function clearSurroundingTint(fill: Float32Array, tint: Float32Array, beyond: Uint8Array, w: number, h: number): void {
  const n = fill.length;
  const seen = new Uint8Array(n);
  const region = new Int32Array(n);
  const margin = 12;
  const lastCol = w - 1;
  const lastRow = n - w;
  for (let start = 0; start < n; start++) {
    if (seen[start] || fill[start] < 0.5) continue;
    region[0] = start;
    let rLen = 1;
    seen[start] = 1;
    let edges = 0;
    let touchesBeyond = false;
    const r = tint[3 * start], g = tint[3 * start + 1], b = tint[3 * start + 2];
    const length = Math.hypot(r, g, b);
    const dark = length < FILL_TINT;
    const minDot = FILL_SAME * length;
    for (let k = 0; k < rLen; k++) {
      const i = region[k];
      const x = i % w;
      const y = (i - x) / w;
      if (x < margin) edges |= LEFT_SIDE;
      if (x >= w - margin) edges |= RIGHT_SIDE;
      if (y < margin) edges |= TOP_SIDE;
      if (y >= h - margin) edges |= BOTTOM_SIDE;
      if (x > 0) {
        const q = i - 1;
        if (beyond[q] > 0) touchesBeyond = true;
        if (!seen[q] && fill[q] >= 0.5) {
          const q3 = 3 * q;
          const qr = tint[q3], qg = tint[q3 + 1], qb = tint[q3 + 2];
          const qLen = Math.hypot(qr, qg, qb);
          if (dark ? qLen < FILL_TINT : qLen >= FILL_TINT && r * qr + g * qg + b * qb >= minDot * qLen) {
            seen[q] = 1;
            region[rLen++] = q;
          }
        }
      }
      if (x < lastCol) {
        const q = i + 1;
        if (beyond[q] > 0) touchesBeyond = true;
        if (!seen[q] && fill[q] >= 0.5) {
          const q3 = 3 * q;
          const qr = tint[q3], qg = tint[q3 + 1], qb = tint[q3 + 2];
          const qLen = Math.hypot(qr, qg, qb);
          if (dark ? qLen < FILL_TINT : qLen >= FILL_TINT && r * qr + g * qg + b * qb >= minDot * qLen) {
            seen[q] = 1;
            region[rLen++] = q;
          }
        }
      }
      if (i >= w) {
        const q = i - w;
        if (beyond[q] > 0) touchesBeyond = true;
        if (!seen[q] && fill[q] >= 0.5) {
          const q3 = 3 * q;
          const qr = tint[q3], qg = tint[q3 + 1], qb = tint[q3 + 2];
          const qLen = Math.hypot(qr, qg, qb);
          if (dark ? qLen < FILL_TINT : qLen >= FILL_TINT && r * qr + g * qg + b * qb >= minDot * qLen) {
            seen[q] = 1;
            region[rLen++] = q;
          }
        }
      }
      if (i < lastRow) {
        const q = i + w;
        if (beyond[q] > 0) touchesBeyond = true;
        if (!seen[q] && fill[q] >= 0.5) {
          const q3 = 3 * q;
          const qr = tint[q3], qg = tint[q3 + 1], qb = tint[q3 + 2];
          const qLen = Math.hypot(qr, qg, qb);
          if (dark ? qLen < FILL_TINT : qLen >= FILL_TINT && r * qr + g * qg + b * qb >= minDot * qLen) {
            seen[q] = 1;
            region[rLen++] = q;
          }
        }
      }
    }
    const edgeCount = ((edges & LEFT_SIDE) ? 1 : 0) + ((edges & RIGHT_SIDE) ? 1 : 0)
      + ((edges & TOP_SIDE) ? 1 : 0) + ((edges & BOTTOM_SIDE) ? 1 : 0);
    if (rLen < 0.15 * n || (edgeCount < 2 && !(edgeCount >= 1 && touchesBeyond))) continue;
    for (let k = 0; k < rLen; k++) fill[region[k]] = 0;
  }
}

// Printed shading has a flat interior and abrupt sides around it.
function markShadedBoxes(fill: Float32Array, fine: Uint8Array, beyond: Uint8Array, w: number, h: number, paper: number, scratch?: Float32Array): void {
  const n = fill.length;
  const closed = new Float32Array(n);
  const seen = new Uint8Array(n);
  const l0 = LUMA[0];
  const l1 = LUMA[1];
  const l2 = LUMA[2];
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = fine[p], g = fine[p + 1], b = fine[p + 2];
    const high = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const low = r < g ? (r < b ? r : b) : (g < b ? g : b);
    if (beyond[i] > 0 || high - low > 0.15 * high) seen[i] = 1;
    closed[i] = l0 * r + l1 * g + l2 * b;
  }
  const surface = boxBlur(closed, w, h, 1, scratch);
  const contrast = 0.08 * paper;
  const loShade = 0.48 * paper;
  const hiShade = 0.94 * paper;
  const tol = 0.05 * paper;
  const minSize = 2 * FILL_CORE + 1;
  const region = new Int32Array(n);
  const lastCol = w - 1;
  const lastRow = n - w;
  for (let seed = 0; seed < n; seed++) {
    const shade = surface[seed];
    if (seen[seed] || shade < loShade || shade > hiShade) continue;
    region[0] = seed;
    let rLen = 1;
    seen[seed] = 1;
    let left = w, right = 0, top = h, bottom = 0;
    for (let k = 0; k < rLen; k++) {
      const i = region[k];
      const x = i % w;
      const y = (i - x) / w;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      if (x > 0) {
        const q = i - 1;
        if (!seen[q]) {
          const d = surface[q] - shade;
          if (d >= -tol && d <= tol) { seen[q] = 1; region[rLen++] = q; }
        }
      }
      if (x < lastCol) {
        const q = i + 1;
        if (!seen[q]) {
          const d = surface[q] - shade;
          if (d >= -tol && d <= tol) { seen[q] = 1; region[rLen++] = q; }
        }
      }
      if (i >= w) {
        const q = i - w;
        if (!seen[q]) {
          const d = surface[q] - shade;
          if (d >= -tol && d <= tol) { seen[q] = 1; region[rLen++] = q; }
        }
      }
      if (i < lastRow) {
        const q = i + w;
        if (!seen[q]) {
          const d = surface[q] - shade;
          if (d >= -tol && d <= tol) { seen[q] = 1; region[rLen++] = q; }
        }
      }
    }
    const width = right - left + 1, height = bottom - top + 1;
    if (width < minSize || height < minSize || rLen < 0.75 * width * height) continue;
    let sides = 0;
    const brightCut = shade + contrast;
    if (left - 4 >= 0) {
      let brighter = 0;
      for (let j = 0, p = top * w + left - 4; j < height; j++, p += w) if (surface[p] > brightCut) brighter++;
      if (brighter > height * 0.65) sides |= LEFT_SIDE;
    }
    if (right + 4 < w) {
      let brighter = 0;
      for (let j = 0, p = top * w + right + 4; j < height; j++, p += w) if (surface[p] > brightCut) brighter++;
      if (brighter > height * 0.65) sides |= RIGHT_SIDE;
    }
    if (top - 4 >= 0) {
      let brighter = 0;
      for (let j = 0, p = (top - 4) * w + left; j < width; j++, p++) if (surface[p] > brightCut) brighter++;
      if (brighter > width * 0.65) sides |= TOP_SIDE;
    }
    if (bottom + 4 < h) {
      let brighter = 0;
      for (let j = 0, p = (bottom + 4) * w + left; j < width; j++, p++) if (surface[p] > brightCut) brighter++;
      if (brighter > width * 0.65) sides |= BOTTOM_SIDE;
    }
    const vertical = LEFT_SIDE | RIGHT_SIDE;
    const horizontal = TOP_SIDE | BOTTOM_SIDE;
    const boxed = (sides & vertical) === vertical && (sides & horizontal) !== 0
      || (sides & horizontal) === horizontal && (sides & vertical) !== 0;
    const sidebar = (sides & vertical) === vertical && height >= 2 * width && width < w / 3;
    if (boxed || sidebar) for (let k = 0; k < rLen; k++) fill[region[k]] = 1;
  }
}

/** Fill alpha mask on the small copy and `paper` with each fill's paper taken from nearby paper (or page paper). */
function fillPaper(page: Uint8Array, coarse: Uint8Array, paper: Uint8Array, fine: Uint8Array, beyond: Uint8Array, w: number, h: number): { fill: Uint8Array; paper: Uint8Array } {
  const n = w * h;
  const scratch = new Float32Array(n);
  const [mr, mg, mb] = boxBlurRgb(page, w, h, FILL_MEAN);
  const luma = new Uint8Array(n);
  const neutral = new Uint8Array(n);
  const hist = new Int32Array(256);
  const allHist = new Int32Array(256);
  const l0 = LUMA[0];
  const l1 = LUMA[1];
  const l2 = LUMA[2];
  let onPage = 0;
  let neutralCount = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = coarse[p], g = coarse[p + 1], b = coarse[p + 2];
    luma[i] = l0 * r + l1 * g + l2 * b;
    const l = luma[i];
    if (beyond[i] > 0) continue;
    onPage++;
    allHist[l]++;
    const s = r + g + b + 1;
    let dr = r / s - 1 / 3;
    if (dr < 0) dr = -dr;
    let dg = g / s - 1 / 3;
    if (dg < 0) dg = -dg;
    let db = b / s - 1 / 3;
    if (db < 0) db = -db;
    const chroma = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
    if (chroma <= 0.06) {
      neutral[i] = 1;
      neutralCount++;
      hist[l]++;
    }
  }
  const useNeutral = neutralCount >= 0.02 * Math.max(1, onPage);
  const refHist = onPage === 0 ? allHist : useNeutral ? hist : allHist;
  const refTotal = onPage === 0 ? n : useNeutral ? neutralCount : onPage;
  if (onPage === 0) for (let i = 0; i < n; i++) allHist[luma[i]]++;
  let cutoff = 0;
  for (let below = refHist[0]; below < PAPER_PERCENTILE * refTotal && cutoff < 255; ) below += refHist[++cutoff];
  let ref0 = 0;
  let ref1 = 0;
  let ref2 = 0;
  let count = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (onPage > 0 && beyond[i] > 0) continue;
    if (useNeutral && !neutral[i]) continue;
    if (luma[i] < cutoff) continue;
    ref0 += coarse[p];
    ref1 += coarse[p + 1];
    ref2 += coarse[p + 2];
    count++;
  }
  if (onPage === 0) onPage = n;
  const refSum = ref0 + ref1 + ref2 + count;
  const refLuma = Math.max(1, (l0 * ref0 + l1 * ref1 + l2 * ref2) / count);
  const tr = ref0 / refSum;
  const tg = ref1 / refSum;
  const tb = ref2 / refSum;
  const raw = new Float32Array(n);
  const invRaw = new Float32Array(n);
  const light = new Float32Array(n);
  const tint = new Float32Array(3 * n);
  const darkLo = FILL_DARK[0], darkHi = FILL_DARK[1], darkSpan = darkHi - darkLo;
  const hueLo = FILL_HUE[0], hueHi = FILL_HUE[1], hueSpan = hueHi - hueLo;
  let hasHue = false;
  let hasDark = false;
  for (let i = 0, p3 = 0; i < n; i++, p3 += 3) {
    if (beyond[i] > 0) {
      light[i] = 1;
      invRaw[i] = 1;
      continue;
    }
    const r = mr[i];
    const g = mg[i];
    const b = mb[i];
    const sum = r + g + b + 1;
    const dr = r / sum - tr;
    const dg = g / sum - tg;
    const db = b / sum - tb;
    const ar = dr < 0 ? -dr : dr;
    const ag = dg < 0 ? -dg : dg;
    const ab = db < 0 ? -db : db;
    const hue = ar > ag ? (ar > ab ? ar : ab) : (ag > ab ? ag : ab);
    const lv = (l0 * r + l1 * g + l2 * b) / refLuma;
    const lt = lv <= darkLo ? 0 : lv >= darkHi ? 1 : (lv - darkLo) / darkSpan;
    const lVal = lt * lt * (3 - 2 * lt);
    light[i] = lVal;
    if (lVal < 0.5) hasDark = true;
    const ht = hue <= hueLo ? 0 : hue >= hueHi ? 1 : (hue - hueLo) / hueSpan;
    const rVal = ht * ht * (3 - 2 * ht);
    raw[i] = rVal;
    if (rVal > 0) hasHue = true;
    invRaw[i] = 1 - raw[i];
    tint[p3] = dr;
    tint[p3 + 1] = dg;
    tint[p3 + 2] = db;
  }
  if (hasHue) {
    const plainNear = maxFilter(invRaw, w, h, FILL_CORE, scratch);
    for (let i = 0; i < n; i++) raw[i] = 1 - plainNear[i];
  }
  const stack = new Int32Array(n);
  let sp = 0;
  let darkCard = false;
  const lastCol = w - 1;
  const lastRow = n - w;
  if (hasDark) {
    const lightNear = maxFilter(light, w, h, FILL_CORE, scratch);
    let hasDarkCore = false;
    for (let i = 0; i < n; i++) if (beyond[i] === 0 && lightNear[i] < 0.5) { hasDarkCore = true; break; }
    if (hasDarkCore) {
      // A dark place is a card where light print lies on it; a shadow has dark print on it instead.
      const lum = new Float32Array(n);
      for (let i = 0, p = 0; i < n; i++, p += 4) lum[i] = l0 * page[p] + l1 * page[p + 1] + l2 * page[p + 2];
      const opened = maxFilter(minFilter(lum, w, h, FILL_STROKE, scratch), w, h, FILL_STROKE, scratch);
      const closed = minFilter(maxFilter(lum, w, h, FILL_STROKE, scratch), w, h, FILL_STROKE, scratch);
      const diff = new Float32Array(n);
      for (let i = 0; i < n; i++) diff[i] = lum[i] - opened[i];
      const lightPrint = maxFilter(diff, w, h, FILL_PRINT, scratch);
      for (let i = 0; i < n; i++) diff[i] = closed[i] - lum[i];
      const darkPrint = maxFilter(diff, w, h, FILL_PRINT, scratch);
      let darkArea = 0;
      const darkCut = Math.min(90, 0.6 * refLuma);
      const lightCut = Math.max(120, 0.6 * refLuma);
      const inkCut = FILL_INK * refLuma;
      for (let i = 0; i < n; i++) {
        if (beyond[i] > 0) continue;
        if (lum[i] < darkCut) darkArea++;
        if (lightNear[i] < 0.5 && lightPrint[i] > inkCut && lightPrint[i] > 2 * darkPrint[i]) {
          raw[i] = 1;
          stack[sp++] = i;
        }
      }
      let lightPaper = 0;
      for (let i = 0; i < n; i++) if (beyond[i] === 0 && lum[i] >= lightCut && raw[i] < 0.5) lightPaper++;
      darkCard = darkArea > 0.55 * onPage && lightPaper < 0.10 * onPage && sp > 0.01 * onPage;
      if (darkCard) for (let i = 0; i < n; i++) if (beyond[i] === 0 && lum[i] < darkCut) raw[i] = 1;
      // The card's blank margins and gaps between lines are dark too.
      while (sp > 0) {
        const p = stack[--sp];
        const x = p % w;
        if (x > 0) {
          const q = p - 1;
          if (beyond[q] === 0 && lightNear[q] < 0.5 && raw[q] < 1) { raw[q] = 1; stack[sp++] = q; }
        }
        if (x < lastCol) {
          const q = p + 1;
          if (beyond[q] === 0 && lightNear[q] < 0.5 && raw[q] < 1) { raw[q] = 1; stack[sp++] = q; }
        }
        if (p >= w) {
          const q = p - w;
          if (beyond[q] === 0 && lightNear[q] < 0.5 && raw[q] < 1) { raw[q] = 1; stack[sp++] = q; }
        }
        if (p < lastRow) {
          const q = p + w;
          if (beyond[q] === 0 && lightNear[q] < 0.5 && raw[q] < 1) { raw[q] = 1; stack[sp++] = q; }
        }
      }
    }
  }
  // The original seed keeps a tint from spreading by a chain of small changes.
  for (let i = 0; i < n; i++) if (raw[i] >= 0.5) { raw[i] = 1; stack[sp++] = i; }
  if (sp > 0) {
    const toward = new Float32Array(tint);
    while (sp > 0) {
      const p = stack[--sp];
      const p3 = 3 * p;
      const ar = toward[p3], ag = toward[p3 + 1], ab = toward[p3 + 2];
      const along = Math.hypot(ar, ag, ab);
      if (along < FILL_TINT) continue;
      const minDot = FILL_SAME * along;
      const x = p % w;
      if (x > 0) {
        const q = p - 1;
        if (beyond[q] === 0 && raw[q] < 0.5) {
          const q3 = 3 * q;
          const qr = tint[q3], qg = tint[q3 + 1], qb = tint[q3 + 2];
          const size = Math.hypot(qr, qg, qb);
          if (size > FILL_TINT && ar * qr + ag * qg + ab * qb > minDot * size) {
            raw[q] = 1;
            toward[q3] = ar; toward[q3 + 1] = ag; toward[q3 + 2] = ab;
            stack[sp++] = q;
          }
        }
      }
      if (x < lastCol) {
        const q = p + 1;
        if (beyond[q] === 0 && raw[q] < 0.5) {
          const q3 = 3 * q;
          const qr = tint[q3], qg = tint[q3 + 1], qb = tint[q3 + 2];
          const size = Math.hypot(qr, qg, qb);
          if (size > FILL_TINT && ar * qr + ag * qg + ab * qb > minDot * size) {
            raw[q] = 1;
            toward[q3] = ar; toward[q3 + 1] = ag; toward[q3 + 2] = ab;
            stack[sp++] = q;
          }
        }
      }
      if (p >= w) {
        const q = p - w;
        if (beyond[q] === 0 && raw[q] < 0.5) {
          const q3 = 3 * q;
          const qr = tint[q3], qg = tint[q3 + 1], qb = tint[q3 + 2];
          const size = Math.hypot(qr, qg, qb);
          if (size > FILL_TINT && ar * qr + ag * qg + ab * qb > minDot * size) {
            raw[q] = 1;
            toward[q3] = ar; toward[q3 + 1] = ag; toward[q3 + 2] = ab;
            stack[sp++] = q;
          }
        }
      }
      if (p < lastRow) {
        const q = p + w;
        if (beyond[q] === 0 && raw[q] < 0.5) {
          const q3 = 3 * q;
          const qr = tint[q3], qg = tint[q3 + 1], qb = tint[q3 + 2];
          const size = Math.hypot(qr, qg, qb);
          if (size > FILL_TINT && ar * qr + ag * qg + ab * qb > minDot * size) {
            raw[q] = 1;
            toward[q3] = ar; toward[q3 + 1] = ag; toward[q3 + 2] = ab;
            stack[sp++] = q;
          }
        }
      }
    }
    if (!darkCard) clearSurroundingTint(raw, toward, beyond, w, h);
  }
  markShadedBoxes(raw, fine, beyond, w, h, refLuma, scratch);
  let hasFill = false;
  for (let i = 0; i < n; i++) if (raw[i] > 0) { hasFill = true; break; }
  if (!hasFill) return { fill: new Uint8Array(n), paper };
  if (hasDark) {
    const darkRim = maxFilter(raw, w, h, FILL_CORE, scratch);
    for (let i = 0; i < n; i++) if (beyond[i] === 0 && light[i] < 0.5 && darkRim[i] > raw[i]) raw[i] = darkRim[i];
  }
  const fill = boxBlur(maxFilter(raw, w, h, FILL_GROW, scratch), w, h, 1, scratch);
  const weight = new Float32Array(n);
  for (let i = 0; i < n; i++) weight[i] = beyond[i] > 0 || fill[i] > 0.05 ? 0 : 1;
  const s1 = new Float32Array(n);
  const s2 = new Float32Array(n);
  const s3 = new Float32Array(n);
  const [nearTotal, near0, near1, near2] = boxBlurWeightedRgb(paper, weight, w, h, FILL_REACH[0], scratch, s1, s2, s3);
  const [farTotal, far0, far1, far2] = boxBlurWeightedRgb(paper, weight, w, h, FILL_REACH[1], scratch, s1, s2, s3);
  const fillBytes = new Uint8Array(n);
  const out = new Uint8Array(n * 4);
  const rc0 = ref0 / count;
  const rc1 = ref1 / count;
  const rc2 = ref2 / count;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const f = fill[i];
    fillBytes[i] = 255 * f + 0.5;
    const nt = nearTotal[i];
    const ft = farTotal[i];
    const ntt = nt <= 0.05 ? 0 : nt >= 0.2 ? 1 : (nt - 0.05) / (0.2 - 0.05);
    const nearShare = ntt * ntt * (3 - 2 * ntt);
    const ftt = ft <= 0.01 ? 0 : ft >= 0.05 ? 1 : (ft - 0.01) / (0.05 - 0.01);
    const farShare = ftt * ftt * (3 - 2 * ftt);
    const fp0 = ft > 1e-4 ? far0[i] / ft : rc0;
    const np0 = nt > 1e-4 ? near0[i] / nt : fp0;
    const u0 = nearShare * np0 + (1 - nearShare) * (farShare * fp0 + (1 - farShare) * rc0);
    out[p] = f * u0 + (1 - f) * paper[p] + 0.5;
    const fp1 = ft > 1e-4 ? far1[i] / ft : rc1;
    const np1 = nt > 1e-4 ? near1[i] / nt : fp1;
    const u1 = nearShare * np1 + (1 - nearShare) * (farShare * fp1 + (1 - farShare) * rc1);
    out[p + 1] = f * u1 + (1 - f) * paper[p + 1] + 0.5;
    const fp2 = ft > 1e-4 ? far2[i] / ft : rc2;
    const np2 = nt > 1e-4 ? near2[i] / nt : fp2;
    const u2 = nearShare * np2 + (1 - nearShare) * (farShare * fp2 + (1 - farShare) * rc2);
    out[p + 2] = f * u2 + (1 - f) * paper[p + 2] + 0.5;
    out[p + 3] = 255;
  }
  return { fill: fillBytes, paper: out };
}

function withDisposables<T>(fn: (own: <D extends Disposable>(o: D) => D) => T): T {
  const held: Disposable[] = [];
  try {
    return fn((o) => (held.push(o), o));
  } finally {
    held.forEach((o) => o.dispose());
  }
}
type MakeSurface = (width: number, height: number) => SkSurface;
const cpuSurface: MakeSurface = (w, h) => Skia.Surface.Make(w, h)!;
// Without a GPU (the tests' CanvasKit) this is a CPU surface.
const gpuSurface: MakeSurface = (w, h) => Skia.Surface.MakeOffscreen(w, h) ?? cpuSurface(w, h);
const clamp = (img: SkImage, mode: FilterMode, matrix?: SkMatrix, mipmap = MipmapMode.None) =>
  img.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, mode, mipmap, matrix);

/**
 * A new `outW` x `outH` copy of `image`, mipmapped so thin strokes are averaged in, not skipped.
 * A shader, because drawImageRectOptions skipped 1 to 3 px strokes in 1600 to 4032 px photos at 500 px.
 * The caller disposes the result.
 */
export function shrunkCopy(
  image: SkImage,
  outW: number,
  outH: number,
  makeSurface: MakeSurface = cpuSurface,
  mipmap: MipmapMode = MipmapMode.Linear,
): SkImage {
  const surface = makeSurface(outW, outH);
  const scale = Skia.Matrix().scale(outW / image.width(), outH / image.height());
  const shader = clamp(image, FilterMode.Linear, scale, mipmap);
  const paint = Skia.Paint();
  paint.setShader(shader);
  surface.getCanvas().drawPaint(paint);
  const copy = surface.makeImageSnapshot();
  scale.dispose();
  shader.dispose();
  paint.dispose();
  surface.dispose();
  return copy;
}

/**
 * `image` is the page's full untouched photo, not a thumbnail: the paper and ink are measured on a
 * small copy of it. A new image `width` pixels wide, as tall as the photo's shape makes it. Writes
 * no file. The caller disposes the result; everything else made here is freed. The paper, ink and
 * past-edge analysis runs on the same small copy at any width, so a preview and the page stored
 * from the photo agree. A width under 500 px is cleaned at 500 px (or the photo's width, if narrower), then
 * shrunk: the final pass per output pixel would break text into fragments. A hairline the full-size
 * pass keeps can still vanish from such a preview (0.8 px grid on a 3024 px photo).
 */
export function filterImage(image: SkImage, filter: Filter, width: number = image.width()): SkImage {
  return filterWith(image, filter, width);
}

/** `filterImage` with a `shared` analysis of `image` in place of a new one; the caller disposes it. */
function filterWith(image: SkImage, filter: Filter, width: number, shared?: Analysis): SkImage {
  const w = image.width();
  const h = image.height();
  const outW = Math.max(1, Math.round(width));
  const outH = Math.max(1, Math.round((outW * h) / w));

  if (filter.kind === 'original') {
    return shrunkCopy(image, outW, outH);
  }

  // Strokes averaged into the final pass's few pixels fall under its darkness gates and the blurred ink mask.
  const middle = Math.min(w, SMALL_WIDTH);
  if (outW < middle) {
    const cleaned = filterWith(image, filter, middle, shared);
    try {
      return shrunkCopy(cleaned, outW, outH);
    } finally {
      cleaned.dispose();
    }
  }

  const analysis = shared ?? analysePage(image);
  try {
    return filterAnalysed(image, analysis, filter, outW, outH, cpuSurface);
  } finally {
    if (!shared) analysis.dispose();
  }
}

type Analysis = { sw: number; sh: number; smallPage: SkImage; letters: SkImage; coarse: SkImage; paper: SkImage; fill: SkImage; beyond: SkImage; dispose: () => void };

const ANALYSIS_CACHE_SIZE = 3;
// Ordered oldest to newest; the cache owns its entries and disposes one only on eviction.
const analysisCache = new Map<string, Analysis>();

function analysisKey(uri: string): string | null {
  try {
    const { exists, modificationTime, size } = new File(uri).info();
    return exists && modificationTime != null && size != null ? `${uri}|${modificationTime}|${size}` : null;
  } catch {
    return null;
  }
}

/** The photo with its cache key, read before the bytes so a later write cannot claim this decode. */
async function readKeyed(photoUri: string): Promise<{ image: SkImage; key: string | null }> {
  const key = analysisKey(photoUri);
  const image = await readPage(photoUri);
  return { image, key: key === analysisKey(photoUri) ? key : null };
}

function getAnalysis(key: string | null, image: SkImage): { analysis: Analysis; cached: boolean } {
  if (key !== null) {
    const hit = analysisCache.get(key);
    if (hit) {
      analysisCache.delete(key);
      analysisCache.set(key, hit);
      return { analysis: hit, cached: true };
    }
  }
  const analysis = analysePage(image);
  if (key === null) return { analysis, cached: false };
  if (analysisCache.size >= ANALYSIS_CACHE_SIZE) {
    const oldest = analysisCache.keys().next().value!;
    analysisCache.get(oldest)!.dispose();
    analysisCache.delete(oldest);
  }
  analysisCache.set(key, analysis);
  return { analysis, cached: true };
}

const yieldToLoop = () => new Promise<void>((r) => setTimeout(r, 0));

function analysePage(image: SkImage): Analysis {
  const w = image.width();
  const h = image.height();
  const scale = Math.min(1, SMALL_WIDTH / w);
  const sw = Math.ceil(w * scale);
  const sh = Math.ceil(h * scale);
  const results: Disposable[] = [];
  const result = <T extends Disposable>(o: T) => (results.push(o), o);
  try {
    return withDisposables((own) => {
      const surface = own(cpuSurface(sw, sh));
      const canvas = surface.getCanvas();
      const smallPage = result(shrunkCopy(image, sw, sh));
      const photoShader = own(clamp(image, FilterMode.Nearest));
      const findLetters = own(Skia.Paint());
      const span = [Math.max(w / sw, LETTER_SPAN), Math.max(h / sh, LETTER_SPAN)];
      findLetters.setShader(own(lettersEffect.makeShaderWithChildren([w / sw, h / sh, ...span, w, h], [photoShader])));
      canvas.drawRect(Skia.XYWHRect(0, 0, sw, sh), findLetters);
      const letters = result(surface.makeImageSnapshot());

      const wipeInk = own(Skia.Paint());
      const inkDilate = own(Skia.ImageFilter.MakeDilate(6, 6, null));
      wipeInk.setImageFilter(own(Skia.ImageFilter.MakeBlur(8, 8, TileMode.Clamp, inkDilate)));
      canvas.drawImage(smallPage, 0, 0, wipeInk);
      const coarse = result(surface.makeImageSnapshot());
      const wipeText = own(Skia.Paint());
      const textDilate = own(Skia.ImageFilter.MakeDilate(5, 5, null));
      wipeText.setImageFilter(own(Skia.ImageFilter.MakeErode(5, 5, textDilate)));
      canvas.drawImage(smallPage, 0, 0, wipeText);
      const fine = own(surface.makeImageSnapshot());
      const coarseShader = own(clamp(coarse, FilterMode.Nearest));
      const fineShader = own(clamp(fine, FilterMode.Nearest));
      const pickShader = own(paperEffect.makeShaderWithChildren([], [coarseShader, fineShader]));
      const pickPaper = own(Skia.Paint());
      pickPaper.setShader(pickShader);
      canvas.drawRect(Skia.XYWHRect(0, 0, sw, sh), pickPaper);
      const picked = own(surface.makeImageSnapshot());

      const rgba = { width: sw, height: sh, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul };
      const pagePixels = smallPage.readPixels(0, 0, rgba) as Uint8Array | null;
      const finePixels = fine.readPixels(0, 0, rgba) as Uint8Array | null;
      const coarsePixels = coarse.readPixels(0, 0, rgba) as Uint8Array | null;
      const pickedPixels = picked.readPixels(0, 0, rgba) as Uint8Array | null;
      const pastEdgesMask = pagePixels && finePixels ? pastEdges(pagePixels, finePixels, sw, sh) : new Uint8Array(sw * sh);
      if (finePixels) markDarkBackground(pastEdgesMask, finePixels, sw, sh);
      const filled = pagePixels && coarsePixels && pickedPixels
        ? fillPaper(pagePixels, coarsePixels, pickedPixels, finePixels ?? pagePixels, pastEdgesMask, sw, sh)
        : null;
      const paper = result(filled
        ? Skia.Image.MakeImage(rgba, own(Skia.Data.fromBytes(filled.paper)), sw * 4)!
        : surface.makeImageSnapshot());
      const fill = result(Skia.Image.MakeImage(
        { ...rgba, colorType: ColorType.Alpha_8, alphaType: AlphaType.Premul },
        own(Skia.Data.fromBytes(filled?.fill ?? new Uint8Array(sw * sh))),
        sw,
      )!);
      const beyondData = own(Skia.Data.fromBytes(pastEdgesMask));
      const beyondMask = own(Skia.Image.MakeImage({ width: sw, height: sh, colorType: ColorType.Alpha_8, alphaType: AlphaType.Premul }, beyondData, sw)!);
      // Grown a pixel to take in the blurred edge of the paper, and softened.
      const feather = own(Skia.Paint());
      const featherDilate = own(Skia.ImageFilter.MakeDilate(1, 1, null));
      feather.setImageFilter(own(Skia.ImageFilter.MakeBlur(1, 1, TileMode.Clamp, featherDilate)));
      canvas.clear(Skia.Color('transparent'));
      canvas.drawImage(beyondMask, 0, 0, feather);
      const beyond = result(surface.makeImageSnapshot());
      return {
        sw, sh, smallPage, letters, coarse, paper, fill, beyond,
        dispose: () => [smallPage, letters, coarse, paper, fill, beyond].forEach((o) => o.dispose()),
      };
    });
  } catch (e) {
    results.forEach((o) => o.dispose());
    throw e;
  }
}

// The ink masks are SMALL_WIDTH wide, so they stay on the CPU even when the final pass runs on the GPU.
function filterAnalysed(
  image: SkImage,
  analysis: Analysis,
  filter: Filter,
  outW: number,
  outH: number,
  makeSurface: MakeSurface,
): SkImage {
  const { sw, sh } = analysis;
  const w = image.width();
  const h = image.height();
  const keep = keepAt(filter.strength);
  // A page holds about 100 MB of bitmaps, so free intermediates immediately.
  return withDisposables((own) => {
    const toOut = own(Skia.Matrix().scale(outW / sw, outH / sh));
    const surface = own(cpuSurface(sw, sh));
    const smallPageShader = own(clamp(analysis.smallPage, FilterMode.Nearest));
    const coarseShader = own(clamp(analysis.coarse, FilterMode.Nearest));
    const inkShader = own(inkEffect.makeShaderWithChildren([keep.inkThreshold], [smallPageShader, coarseShader]));
    const spread = (shader: ReturnType<typeof inkEffect.makeShaderWithChildren>) => {
      const paint = own(Skia.Paint());
      paint.setShader(shader);
      paint.setImageFilter(own(Skia.ImageFilter.MakeBlur(6, 6, TileMode.Clamp, null)));
      surface.getCanvas().clear(Skia.Color('transparent'));
      surface.getCanvas().drawRect(Skia.XYWHRect(0, 0, sw, sh), paint);
      return own(surface.makeImageSnapshot());
    };
    const ink = spread(inkShader);
    const lettersShader = own(clamp(analysis.letters, FilterMode.Nearest));
    const letterInk = spread(own(letterInkEffect.makeShaderWithChildren([keep.inkThreshold], [lettersShader, coarseShader])));

    const shrinking = outW < w;
    // Only the final pass is drawn at the output size; a shrunk preview samples the photo mipmapped, as shrunkCopy does.
    const toPage = own(Skia.Matrix().scale(outW / w, outH / h));
    const pageShader = own(clamp(
      image,
      shrinking ? FilterMode.Linear : FilterMode.Nearest,
      toPage,
      shrinking ? MipmapMode.Linear : MipmapMode.None,
    ));
    const paperShader = own(clamp(analysis.paper, FilterMode.Linear, toOut));
    const textShader = own(clamp(ink, FilterMode.Linear, toOut));
    const beyondShader = own(clamp(analysis.beyond, FilterMode.Linear, toOut));
    const fillShader = own(clamp(analysis.fill, FilterMode.Linear, toOut));
    const letterInkShader = own(clamp(letterInk, FilterMode.Linear, toOut));
    const paleFloor = outW >= PALE_LINE_WIDTH ? keep.paleLine : 1;
    const softSpan = KEEP[2].paleLine - KEEP[1].paleLine;
    const softT = softSpan > 0 ? Math.max(0, Math.min(1, (paleFloor - KEEP[1].paleLine) / softSpan)) : paleFloor >= KEEP[2].paleLine ? 1 : 0;
    const paleSoft = 1 - softT * softT * (3 - 2 * softT);
    const cleanShader = own(cleanEffect.makeShaderWithChildren(
      [keep.whitePoint, filter.kind === 'gray' ? 1 : 0, paleFloor, paleSoft, shrinking ? 0 : 1],
      [pageShader, paperShader, textShader, beyondShader, letterInkShader, fillShader],
    ));
    const out = own(makeSurface(outW, outH));
    const paint = own(Skia.Paint());
    paint.setShader(cleanShader);
    out.getCanvas().drawPaint(paint);
    return out.makeImageSnapshot();
  });
}

// The filter a page was last given, as JSON beside it: p3.jpg has f3.json. Pages from before this
// have none.
const filterRecord = (uri: string) => {
  const record = uri.replace(/p(\d+)\.jpg$/, 'f$1.json');
  if (record === uri) throw new Error('not a stored page');
  return new File(record);
};

/** The filter the page at `uri` was last given, or null when none is recorded. */
export function pageFilter(uri: string): Filter | null {
  try {
    const f = filterRecord(uri);
    return f.exists ? parseFilter(f.textSync()) : null;
  } catch {
    return null;
  }
}

/** The filter every page in `uris` was last given; null when they differ, any has none, or the list is empty. */
export function sharedFilter(uris: string[]): Filter | null {
  const [first, ...rest] = uris.map(pageFilter);
  return first && rest.every((f) => f && f.kind === first.kind && f.strength === first.strength) ? first : null;
}

const PREVIEW_FILTERS: Filter[] = [ORIGINAL, NORMAL, { kind: 'gray', strength: 1 }];

/**
 * Original, Clean and Grayscale at Normal, `width` pixels wide, from the page's untouched photo
 * (the page itself when it has none). Writes no file. The caller disposes the images. Asks
 * `cancelled` after each yield and, when it says so, frees what it made and returns null.
 */
export async function filterPreviews(
  uri: string,
  width: number,
  cancelled: () => boolean = () => false,
): Promise<Record<Filter['kind'], SkImage> | null> {
  if (cancelled()) return null;
  const { image: photo, key } = await readKeyed(heldPhoto(uri));
  const previews: Partial<Record<Filter['kind'], SkImage>> = {};
  try {
    for (const filter of PREVIEW_FILTERS) {
      // Lets taps and slides through between the heavy steps.
      await yieldToLoop();
      if (cancelled()) {
        for (const p of Object.values(previews)) p.dispose();
        return null;
      }
      if (filter.kind === 'original') {
        previews[filter.kind] = filterWith(photo, filter, width);
      } else {
        const { analysis, cached } = getAnalysis(key, photo);
        try {
          previews[filter.kind] = filterWith(photo, filter, width, analysis);
        } finally {
          if (!cached) analysis.dispose();
        }
      }
    }
  } catch (e) {
    for (const p of Object.values(previews)) p.dispose();
    throw e;
  } finally {
    photo.dispose();
  }
  return previews as Record<Filter['kind'], SkImage>;
}

export function strengthPreview(uri: string, width: number, show: (image: SkImage | null) => void) {
  const photo = readKeyed(heldPhoto(uri));
  let next: Filter | null = null;
  let silent = false;
  let running: Promise<void> | null = null;
  let stopped = false;
  const run = async () => {
    try {
      const { image, key } = await photo;
      const outW = Math.round(Math.min(image.width(), width));
      const outH = Math.max(1, Math.round((outW * image.height()) / image.width()));
      while (next && !stopped) {
        const filter = next;
        const quiet = silent;
        next = null;
        // Lets the slider move between the heavy steps.
        await yieldToLoop();
        if (stopped) break;
        const { analysis, cached } = getAnalysis(key, image);
        // Full size on the GPU: a narrower pass drops thin strokes the stored page keeps.
        // The screen draws on another thread, so it gets a CPU copy.
        let full: SkImage;
        try {
          full = filterAnalysed(image, analysis, filter, image.width(), image.height(), gpuSurface);
        } finally {
          if (!cached) analysis.dispose();
        }
        let drawn: SkImage;
        try {
          drawn = shrunkCopy(full, outW, outH, gpuSurface);
        } finally {
          full.dispose();
        }
        try {
          const copy = quiet ? null : drawn.makeNonTextureImage();
          if (copy) show(copy);
        } finally {
          drawn.dispose();
        }
      }
    } catch {
      // The preview just ends; a store reports its own failure.
      if (!stopped) {
        stop();
        show(null);
      }
    } finally {
      running = null;
    }
  };
  // The last strength asked to be drawn: a lift at that strength needs no further pass.
  let lastAsked: Filter | null = null;
  const queue = (filter: Filter, quiet: boolean) => {
    if (stopped) return;
    if (!quiet) lastAsked = filter;
    next = filter;
    silent = quiet;
    running ??= run();
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    photo.then(
      ({ image }) => image.dispose(),
      () => {},
    );
  };
  return {
    preview: (filter: Filter) => queue(filter, false),
    warm: (filter: Filter) => queue(filter, true),
    stop,
    isStopped: () => stopped,
    async finish(filter: Filter) {
      // Draws unless this run already asked for the same filter.
      if (!lastAsked || lastAsked.kind !== filter.kind || lastAsked.strength !== filter.strength) queue(filter, false);
      await running;
      stop();
    },
  };
}

let timesBackgrounded = 0;
AppState.addEventListener('change', (state) => {
  if (state === 'background') timesBackgrounded++;
});

async function cleanPage(uri: string, filter: Filter): Promise<void> {
  // Every filter starts from the photo as it was before any cleaning, so changes never stack.
  await keepOriginal(uri);
  const photoUri = originalOf(uri);
  if (filter.kind === 'original') {
    await copyPage(photoUri, uri);
    return;
  }
  const { image, key } = await readKeyed(photoUri);
  try {
    const { analysis, cached } = getAnalysis(key, image);
    if (!cached) analysis.dispose();
    await yieldToLoop();
    // iOS's Metal refuses GPU work from an app in the background, as when the user leaves mid-store.
    const backgroundsBefore = timesBackgrounded;
    const storedOnGpu = AppState.currentState !== 'background'
      && await storeFiltered(uri, key, image, filter, gpuSurface).then(() => timesBackgrounded === backgroundsBefore, () => false);
    if (!storedOnGpu) await storeFiltered(uri, key, image, filter, cpuSurface);
  } finally {
    image.dispose();
  }
}

/** On `gpuSurface` this is the pass strengthPreview draws, so the stored page is the one previewed. */
async function storeFiltered(uri: string, key: string | null, image: SkImage, filter: Filter, surface: MakeSurface): Promise<void> {
  const { analysis, cached } = getAnalysis(key, image);
  let filtered: SkImage;
  try {
    filtered = filterAnalysed(image, analysis, filter, image.width(), image.height(), surface);
  } finally {
    if (!cached) analysis.dispose();
  }
  try {
    // No yield before the encode: iOS may refuse a GPU readback once the app has left.
    await replacePage(uri, filtered);
  } finally {
    filtered.dispose();
  }
}

/**
 * Whitens the paper of stored page JPEGs (shadows, tint, grain, specks) and darkens the ink,
 * replacing each page. Original puts each page's untouched photo back. A page that can't be
 * cleaned stays as it was. Reports each page before cleaning it. Returns how many pages failed.
 */
export async function cleanPages(
  pageUris: string[],
  filter: Filter = NORMAL,
  onPage?: (page: number, total: number) => void,
): Promise<number> {
  let failed = 0;
  // One page at a time: each holds full-size bitmaps in memory.
  for (const [i, uri] of pageUris.entries()) {
    onPage?.(i + 1, pageUris.length);
    try {
      await yieldToLoop();
      // Before cleaning, so a page whose filter can't be recorded is left as it was.
      const record = filterRecord(uri);
      await cleanPage(uri, filter);
      record.writeSync(JSON.stringify(filter));
    } catch {
      failed++;
    }
  }
  return failed;
}
