import { getCp437Glyph, VGA16_RGB } from '../../engine/cp437Fonts';
import type { AsciiCellBuffer } from './cellRenderer';
import { DETAIL_CONFIG, VGA, type VgaColor } from './config';

/**
 * ============================================================================
 * ASCII GALAXY — HIGHER-DETAIL 3x2 SUB-SAMPLE LUT, BLOCK SPLITTER & LABELS
 *
 * Pure CP437 + exact 16-color VGA palette:
 *  - 4096-entry (4^6) 3x2 sub-sample glyph LUT generated lazily from vga8x8
 *  - Ramp color quantization (nearest color in body's 3-4 color VGA ramp)
 *  - 2-color (fg/bg, 0..15, no blink) CP437 block cell solver for BLOCK mode
 *  - Whole-cell deferred label placer with a 1-cell blank halo margin
 * ============================================================================
 */

let cachedLut3x2: string | null = null;

// Sub-cell pixel column ranges in 8x8 glyph bitmap (col 0: 0..2, col 1: 3..4, col 2: 5..7)
const SUB_COL_RANGES: readonly (readonly [number, number])[] = [
  [0, 3],
  [3, 5],
  [5, 8],
];
// Sub-cell pixel row ranges in 8x8 glyph bitmap (row 0: 0..3, row 1: 4..7)
const SUB_ROW_RANGES: readonly (readonly [number, number])[] = [
  [0, 4],
  [4, 8],
];

interface GlyphSignature {
  ch: string;
  cov: readonly [number, number, number, number, number, number];
  mean: number;
}

function computeGlyphSignature3x2(ch: string): GlyphSignature {
  const rows = getCp437Glyph('vga8x8', ch);
  const cov: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  let sumAll = 0;

  let idx = 0;
  for (let sr = 0; sr < 2; sr++) {
    const [r0, r1] = SUB_ROW_RANGES[sr]!;
    for (let sc = 0; sc < 3; sc++) {
      const [c0, c1] = SUB_COL_RANGES[sc]!;
      let lit = 0;
      const total = (r1 - r0) * (c1 - c0);
      for (let py = r0; py < r1; py++) {
        const byte = rows[py] ?? 0;
        for (let px = c0; px < c1; px++) {
          if ((byte & (0x80 >> px)) !== 0) {
            lit++;
          }
        }
      }
      // Scale raw pixel fraction so dense glyphs ('@', '#') saturate near 1.0 cleanly
      const norm = Math.min(1.0, lit / Math.max(1, total * 0.72));
      cov[idx] = norm;
      sumAll += norm;
      idx++;
    }
  }

  return {
    ch,
    cov,
    mean: sumAll / 6,
  };
}

function buildSubSample3x2LUT(): string {
  const sigs: GlyphSignature[] = [];
  const seen = new Set<string>();
  const candidates = DETAIL_CONFIG.subSampleCandidates;
  for (let i = 0; i < candidates.length; i++) {
    const ch = candidates[i]!;
    if (seen.has(ch)) continue;
    seen.add(ch);
    sigs.push(computeGlyphSignature3x2(ch));
  }

  const out = new Array<string>(4096);
  for (let q0 = 0; q0 < 4; q0++) {
    const t0 = q0 / 3;
    for (let q1 = 0; q1 < 4; q1++) {
      const t1 = q1 / 3;
      for (let q2 = 0; q2 < 4; q2++) {
        const t2 = q2 / 3;
        for (let q3 = 0; q3 < 4; q3++) {
          const t3 = q3 / 3;
          for (let q4 = 0; q4 < 4; q4++) {
            const t4 = q4 / 3;
            for (let q5 = 0; q5 < 4; q5++) {
              const t5 = q5 / 3;
              const code = (((((q0 * 4 + q1) * 4 + q2) * 4 + q3) * 4 + q4) * 4) + q5;

              if (q0 === 0 && q1 === 0 && q2 === 0 && q3 === 0 && q4 === 0 && q5 === 0) {
                out[code] = ' ';
                continue;
              }
              if (q0 === 3 && q1 === 3 && q2 === 3 && q3 === 3 && q4 === 3 && q5 === 3) {
                out[code] = '@';
                continue;
              }

              const targetMean = (t0 + t1 + t2 + t3 + t4 + t5) / 6;
              let bestCh = ' ';
              let bestErr = Infinity;
              for (let s = 0; s < sigs.length; s++) {
                const g = sigs[s]!;
                // Never pick empty space when at least one sub-sample is non-zero
                if (g.ch === ' ') continue;
                const d0 = g.cov[0] - t0;
                const d1 = g.cov[1] - t1;
                const d2 = g.cov[2] - t2;
                const d3 = g.cov[3] - t3;
                const d4 = g.cov[4] - t4;
                const d5 = g.cov[5] - t5;
                const dm = g.mean - targetMean;
                const err = d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3 + d4 * d4 + d5 * d5 + dm * dm * 0.2;
                if (err < bestErr) {
                  bestErr = err;
                  bestCh = g.ch;
                }
              }
              out[code] = bestCh;
            }
          }
        }
      }
    }
  }
  return out.join('');
}

export function getSubSample3x2LUT(): string {
  if (!cachedLut3x2) {
    cachedLut3x2 = buildSubSample3x2LUT();
  }
  return cachedLut3x2;
}

function quantizeLuma03(v: number): number {
  if (!(v > 0.02)) return 0;
  if (v < 0.34) return 1;
  if (v < 0.68) return 2;
  return 3;
}

/**
 * Looks up a CP437 character from the 4096-entry 3x2 LUT using 6 luminance samples [0..1].
 */
export function lookupSubSample3x2Glyph(
  l0: number,
  l1: number,
  l2: number,
  l3: number,
  l4: number,
  l5: number
): string {
  const lut = getSubSample3x2LUT();
  const q0 = quantizeLuma03(l0);
  const q1 = quantizeLuma03(l1);
  const q2 = quantizeLuma03(l2);
  const q3 = quantizeLuma03(l3);
  const q4 = quantizeLuma03(l4);
  const q5 = quantizeLuma03(l5);
  const idx = (((((q0 * 4 + q1) * 4 + q2) * 4 + q3) * 4 + q4) * 4) + q5;
  return lut[idx] ?? ' ';
}

/**
 * Finds the nearest color index inside `ramp` (e.g. a body's 3-4 color VGA ramp)
 * to a continuous RGB color using Euclidean RGB distance.
 */
export function getVgaRampNearest(
  r: number,
  g: number,
  b: number,
  ramp: readonly VgaColor[]
): VgaColor {
  if (ramp.length === 0) return VGA.LIGHT_GRAY;
  let best = ramp[0]!;
  let bestDist = Infinity;
  for (let i = 0; i < ramp.length; i++) {
    const idx = ramp[i]! & 15;
    const rgb = VGA16_RGB[idx]!;
    const dr = r - rgb[0];
    const dg = g - rgb[1];
    const db = b - rgb[2];
    const d = dr * dr + dg * dg + db * db;
    if (d < bestDist) {
      bestDist = d;
      best = ramp[i]!;
    }
  }
  return best;
}

// Block glyph fg masks across 3x2 sub-cells (col 0..2, row 0..1)
// Note: '▌' covers left 4 of 8 pixels -> full col 0 + half col 1; '▐' covers right half -> half col 1 + full col 2.
const BLOCK_PATTERNS: readonly { ch: string; w: readonly [number, number, number, number, number, number] }[] = [
  { ch: '█', w: [1, 1, 1, 1, 1, 1] },
  { ch: '▀', w: [1, 1, 1, 0, 0, 0] },
  { ch: '▄', w: [0, 0, 0, 1, 1, 1] },
  { ch: '▌', w: [1, 0.5, 0, 1, 0.5, 0] },
  { ch: '▐', w: [0, 0.5, 1, 0, 0.5, 1] },
];

export interface BlockCellChoice {
  ch: string;
  fg: VgaColor;
  bg: VgaColor;
}

// Pre-allocated scratch buffers so BLOCK cell solver executes with zero heap allocation per cell
const tmpTargetR = new Float32Array(6);
const tmpTargetG = new Float32Array(6);
const tmpTargetB = new Float32Array(6);
const tmpAllowed: VgaColor[] = [];

/**
 * Picks optimal CP437 block glyph (' ', '█', '▀', '▄', '▌', '▐') + 2-color (fg/bg in 0..15)
 * from `ramp` (plus black when dark/empty sub-samples exist) for 6 sub-samples (row-major 3x2).
 */
export function solveBlockCell3x2(
  subColors: readonly VgaColor[],
  subLumas: readonly number[] | Float32Array,
  ramp: readonly VgaColor[],
  allowBlackBg = true
): BlockCellChoice {
  let maxLuma = 0;
  for (let i = 0; i < 6; i++) {
    const lum = Math.max(0, Math.min(1, subLumas[i] ?? 0));
    if (lum > maxLuma) maxLuma = lum;
    const c = (subColors[i] ?? VGA.BLACK) & 15;
    if (lum <= 0.015 || c === VGA.BLACK) {
      tmpTargetR[i] = 0;
      tmpTargetG[i] = 0;
      tmpTargetB[i] = 0;
    } else {
      const rgb = VGA16_RGB[c]!;
      // Scale RGB subtly by sub-sample luminance so shaded night edges prefer darker ramp colors
      const toneScale = 0.25 + 0.75 * lum;
      tmpTargetR[i] = rgb[0] * toneScale;
      tmpTargetG[i] = rgb[1] * toneScale;
      tmpTargetB[i] = rgb[2] * toneScale;
    }
  }

  if (maxLuma <= 0.015) {
    return { ch: ' ', fg: VGA.BLACK, bg: VGA.BLACK };
  }

  tmpAllowed.length = 0;
  if (allowBlackBg) tmpAllowed.push(VGA.BLACK);
  for (let i = 0; i < ramp.length; i++) {
    const c = ramp[i]!;
    if (!tmpAllowed.includes(c)) tmpAllowed.push(c);
  }
  if (tmpAllowed.length === 0) tmpAllowed.push(VGA.LIGHT_GRAY);

  let bestCh = '█';
  let bestFg: VgaColor = tmpAllowed[tmpAllowed.length - 1]!;
  let bestBg: VgaColor = VGA.BLACK;
  let bestErr = Infinity;

  for (let p = 0; p < BLOCK_PATTERNS.length; p++) {
    const pat = BLOCK_PATTERNS[p]!;
    let fgW = 0, fgR = 0, fgG = 0, fgB = 0;
    let bgW = 0, bgR = 0, bgG = 0, bgB = 0;
    for (let i = 0; i < 6; i++) {
      const w = pat.w[i]!;
      const iw = 1 - w;
      if (w > 0) {
        fgW += w;
        fgR += tmpTargetR[i]! * w;
        fgG += tmpTargetG[i]! * w;
        fgB += tmpTargetB[i]! * w;
      }
      if (iw > 0) {
        bgW += iw;
        bgR += tmpTargetR[i]! * iw;
        bgG += tmpTargetG[i]! * iw;
        bgB += tmpTargetB[i]! * iw;
      }
    }

    const fgCand = fgW > 0
      ? getVgaRampNearest(fgR / fgW, fgG / fgW, fgB / fgW, tmpAllowed)
      : VGA.BLACK;
    const bgCand = bgW > 0
      ? getVgaRampNearest(bgR / bgW, bgG / bgW, bgB / bgW, tmpAllowed)
      : VGA.BLACK;

    const fRgb = VGA16_RGB[fgCand & 15]!;
    const bRgb = VGA16_RGB[bgCand & 15]!;
    let sse = 0;
    for (let i = 0; i < 6; i++) {
      const w = pat.w[i]!;
      const iw = 1 - w;
      const pr = fRgb[0] * w + bRgb[0] * iw;
      const pg = fRgb[1] * w + bRgb[1] * iw;
      const pb = fRgb[2] * w + bRgb[2] * iw;
      const dr = tmpTargetR[i]! - pr;
      const dg = tmpTargetG[i]! - pg;
      const db = tmpTargetB[i]! - pb;
      sse += dr * dr + dg * dg + db * db;
    }

    if (sse < bestErr) {
      bestErr = sse;
      bestCh = pat.ch;
      bestFg = fgCand;
      bestBg = bgCand;
    }
  }

  // Collapse solid fills cleanly
  if (bestFg === bestBg) {
    if (bestFg === VGA.BLACK) return { ch: ' ', fg: VGA.BLACK, bg: VGA.BLACK };
    return { ch: '█', fg: bestFg, bg: VGA.BLACK };
  }

  return { ch: bestCh, fg: bestFg, bg: bestBg };
}

/**
 * Places a whole-cell label AFTER the map pass with a 1-cell blank halo margin behind it,
 * clearing background map detail in the 1-cell margin without colliding with existing labels.
 */
export function placeMapLabelWithMargin(
  buf: AsciiCellBuffer,
  col: number,
  row: number,
  label: string,
  fg: VgaColor,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  bg: VgaColor = VGA.BLACK
): boolean {
  const ix = Math.floor(col);
  const iy = Math.floor(row);
  if (iy < y0 || iy >= y1) return false;
  if (ix < x0 || ix + label.length > x1) return false;

  // Collision check against already-reserved labels first (before clearing any background cells)
  if (!buf.canPlaceLabel(ix, iy, label.length, x0, y0, x1, y1)) {
    return false;
  }

  // Clear 1-cell margin around the label text (without wiping already-reserved label cells)
  const mCol0 = Math.max(x0, ix - 1);
  const mCol1 = Math.min(x1 - 1, ix + label.length);
  const mRow0 = Math.max(y0, iy - 1);
  const mRow1 = Math.min(y1 - 1, iy + 1);
  for (let mr = mRow0; mr <= mRow1; mr++) {
    for (let mc = mCol0; mc <= mCol1; mc++) {
      if (!buf.isLabelReserved(mc, mr)) {
        buf.put(mc, mr, ' ', fg, bg);
      }
    }
  }

  return buf.tryPlaceLabel(ix, iy, label, fg, x0, y0, x1, y1, bg);
}
