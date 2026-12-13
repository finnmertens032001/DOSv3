import { getCp437Glyph, VGA16_RGB } from '../../engine/cp437Fonts';
import type { TextCellBuffer } from '../../engine/textMode';
import { GALAXY_CONFIG, VGA, VGA_MONO_MAP, type VgaColor } from './config';

/**
 * ============================================================================
 * ASCII GALAXY — CHARACTER CELL BUFFER & SWAPPABLE PRESENTERS
 *
 * Pure cols x rows cell grid (char + 4-bit VGA fg/bg color indices).
 * Zero Three.js, zero CSS, zero canvas gradients, zero glow/blur.
 *
 * Swappable Presenters:
 *   1. `presentToTextCellBuffer`: copies into the CRT shell's TextCellBuffer
 *   2. `presentToCanvas`: renders directly to an HTMLCanvasElement using the
 *      hardcoded 8x8 CP437 bitmap table (for standalone non-CRT usage).
 * ============================================================================
 */

export interface BoxOpts {
  fg?: VgaColor;
  bg?: VgaColor;
  double?: boolean;
  title?: string;
  titleFg?: VgaColor;
  fillChar?: string;
}

export class AsciiCellBuffer {
  public cols: number;
  public rows: number;
  public chars: string[];
  public fgs: Uint8Array;
  public bgs: Uint8Array;
  public monochrome = false;

  // Optional label collision occupancy bitset (per cell)
  private labelMask: Uint8Array;

  constructor(cols: number = GALAXY_CONFIG.defaultCols, rows: number = GALAXY_CONFIG.defaultRows) {
    this.cols = cols;
    this.rows = rows;
    const n = cols * rows;
    this.chars = new Array<string>(n).fill(' ');
    this.fgs = new Uint8Array(n).fill(VGA.LIGHT_GRAY);
    this.bgs = new Uint8Array(n).fill(VGA.BLACK);
    this.labelMask = new Uint8Array(n);
  }

  public resize(cols: number, rows: number): void {
    if (this.cols === cols && this.rows === rows) return;
    this.cols = cols;
    this.rows = rows;
    const n = cols * rows;
    this.chars = new Array<string>(n).fill(' ');
    this.fgs = new Uint8Array(n).fill(VGA.LIGHT_GRAY);
    this.bgs = new Uint8Array(n).fill(VGA.BLACK);
    this.labelMask = new Uint8Array(n);
  }

  public clear(fg: VgaColor = VGA.LIGHT_GRAY, bg: VgaColor = VGA.BLACK, ch = ' '): void {
    const n = this.chars.length;
    const c = ch.length > 0 ? ch[0]! : ' ';
    const f = fg & 15;
    const b = bg & 15;
    for (let i = 0; i < n; i++) {
      this.chars[i] = c;
      this.fgs[i] = f;
      this.bgs[i] = b;
    }
    this.labelMask.fill(0);
  }

  public clearLabelMask(): void {
    this.labelMask.fill(0);
  }

  public put(col: number, row: number, ch: string, fg: VgaColor = VGA.LIGHT_GRAY, bg: VgaColor = VGA.BLACK): void {
    const ix = Math.floor(col);
    const iy = Math.floor(row);
    if (ix < 0 || ix >= this.cols || iy < 0 || iy >= this.rows) return;
    const idx = iy * this.cols + ix;
    this.chars[idx] = ch.length > 0 ? ch[0]! : ' ';
    this.fgs[idx] = fg & 15;
    this.bgs[idx] = bg & 15;
  }

  public putClipped(
    col: number,
    row: number,
    ch: string,
    fg: VgaColor,
    bg: VgaColor,
    x0: number,
    y0: number,
    x1: number,
    y1: number
  ): void {
    const ix = Math.floor(col);
    const iy = Math.floor(row);
    if (ix < x0 || ix >= x1 || iy < y0 || iy >= y1) return;
    if (ix < 0 || ix >= this.cols || iy < 0 || iy >= this.rows) return;
    const idx = iy * this.cols + ix;
    this.chars[idx] = ch.length > 0 ? ch[0]! : ' ';
    this.fgs[idx] = fg & 15;
    this.bgs[idx] = bg & 15;
  }

  public text(
    col: number,
    row: number,
    str: string,
    fg: VgaColor = VGA.LIGHT_GRAY,
    bg: VgaColor = VGA.BLACK,
    maxCols?: number
  ): void {
    const iy = Math.floor(row);
    if (iy < 0 || iy >= this.rows) return;
    const startX = Math.floor(col);
    const limit = maxCols !== undefined ? Math.min(this.cols, startX + maxCols) : this.cols;
    const f = fg & 15;
    const b = bg & 15;
    for (let i = 0; i < str.length; i++) {
      const cx = startX + i;
      if (cx >= limit) break;
      if (cx >= 0) {
        const idx = iy * this.cols + cx;
        this.chars[idx] = str[i]!;
        this.fgs[idx] = f;
        this.bgs[idx] = b;
      }
    }
  }

  public textClipped(
    col: number,
    row: number,
    str: string,
    fg: VgaColor,
    bg: VgaColor,
    x0: number,
    y0: number,
    x1: number,
    y1: number
  ): void {
    const iy = Math.floor(row);
    if (iy < y0 || iy >= y1 || iy < 0 || iy >= this.rows) return;
    const startX = Math.floor(col);
    const minX = Math.max(0, x0);
    const maxX = Math.min(this.cols, x1);
    const f = fg & 15;
    const b = bg & 15;
    for (let i = 0; i < str.length; i++) {
      const cx = startX + i;
      if (cx >= maxX) break;
      if (cx >= minX) {
        const idx = iy * this.cols + cx;
        this.chars[idx] = str[i]!;
        this.fgs[idx] = f;
        this.bgs[idx] = b;
      }
    }
  }

  /**
   * Attempts to place a non-overlapping label inside clip bounds.
   * Returns true if placed.
   */
  public tryPlaceLabel(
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
    const iy = Math.floor(row);
    const ix = Math.floor(col);
    if (iy < y0 || iy >= y1) return false;
    if (ix < x0 || ix + label.length > x1) return false;

    // Check collision against already-placed labels (with 1-cell horizontal padding)
    const padStart = Math.max(x0, ix - 1);
    const padEnd = Math.min(x1 - 1, ix + label.length);
    for (let c = padStart; c <= padEnd; c++) {
      if (this.labelMask[iy * this.cols + c] !== 0) {
        return false;
      }
    }

    for (let c = ix; c < ix + label.length; c++) {
      this.labelMask[iy * this.cols + c] = 1;
    }
    this.text(ix, iy, label, fg, bg);
    return true;
  }

  public canPlaceLabel(
    col: number,
    row: number,
    labelLen: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number
  ): boolean {
    const iy = Math.floor(row);
    const ix = Math.floor(col);
    if (iy < y0 || iy >= y1) return false;
    if (ix < x0 || ix + labelLen > x1) return false;
    const padStart = Math.max(x0, ix - 1);
    const padEnd = Math.min(x1 - 1, ix + labelLen);
    for (let c = padStart; c <= padEnd; c++) {
      if (this.labelMask[iy * this.cols + c] !== 0) {
        return false;
      }
    }
    return true;
  }

  public isLabelReserved(col: number, row: number): boolean {
    const ix = Math.floor(col);
    const iy = Math.floor(row);
    if (ix < 0 || ix >= this.cols || iy < 0 || iy >= this.rows) return false;
    return this.labelMask[iy * this.cols + ix] !== 0;
  }

  public reserveLabelRect(x: number, y: number, w: number, h: number): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.cols, Math.floor(x + w));
    const y1 = Math.min(this.rows, Math.floor(y + h));
    for (let r = y0; r < y1; r++) {
      for (let c = x0; c < x1; c++) {
        this.labelMask[r * this.cols + c] = 1;
      }
    }
  }

  public fill(x: number, y: number, w: number, h: number, ch = ' ', fg: VgaColor = VGA.LIGHT_GRAY, bg: VgaColor = VGA.BLACK): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.cols, Math.floor(x + w));
    const y1 = Math.min(this.rows, Math.floor(y + h));
    const c = ch.length > 0 ? ch[0]! : ' ';
    const f = fg & 15;
    const b = bg & 15;
    for (let r = y0; r < y1; r++) {
      for (let col = x0; col < x1; col++) {
        const idx = r * this.cols + col;
        this.chars[idx] = c;
        this.fgs[idx] = f;
        this.bgs[idx] = b;
      }
    }
  }

  public box(x: number, y: number, w: number, h: number, opts: BoxOpts = {}): void {
    const fg = opts.fg ?? VGA.LIGHT_GRAY;
    const bg = opts.bg ?? VGA.BLACK;
    const dbl = opts.double ?? false;
    if (w < 2 || h < 2) return;

    const tl = dbl ? '╔' : '┌';
    const tr = dbl ? '╗' : '┐';
    const bl = dbl ? '╚' : '└';
    const br = dbl ? '╝' : '┘';
    const hz = dbl ? '═' : '─';
    const vt = dbl ? '║' : '│';

    if (opts.fillChar !== undefined) {
      this.fill(x + 1, y + 1, w - 2, h - 2, opts.fillChar, fg, bg);
    }

    this.put(x, y, tl, fg, bg);
    this.put(x + w - 1, y, tr, fg, bg);
    this.put(x, y + h - 1, bl, fg, bg);
    this.put(x + w - 1, y + h - 1, br, fg, bg);

    for (let cx = x + 1; cx < x + w - 1; cx++) {
      this.put(cx, y, hz, fg, bg);
      this.put(cx, y + h - 1, hz, fg, bg);
    }
    for (let cy = y + 1; cy < y + h - 1; cy++) {
      this.put(x, cy, vt, fg, bg);
      this.put(x + w - 1, cy, vt, fg, bg);
    }

    if (opts.title && w > 6) {
      const label = ` ${opts.title} `;
      const maxLen = w - 4;
      const clipped = label.length > maxLen ? label.slice(0, maxLen) : label;
      this.text(x + 2, y, clipped, opts.titleFg ?? VGA.WHITE, bg);
    }
  }

  /**
   * Aspect-ratio-corrected filled disc rasterizer.
   * `radiusCols` is horizontal radius in cell columns; vertical radius = radiusCols / cellAspect.
   */
  public drawFilledDisc(
    cx: number,
    cy: number,
    radiusCols: number,
    fg: VgaColor,
    edgeFg: VgaColor,
    fillChar: string,
    edgeChar: string,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    cellAspect = GALAXY_CONFIG.cellAspectRatio
  ): void {
    const rx = radiusCols;
    const ry = radiusCols / cellAspect;
    const minC = Math.max(x0, Math.floor(cx - rx - 1));
    const maxC = Math.min(x1 - 1, Math.ceil(cx + rx + 1));
    const minR = Math.max(y0, Math.floor(cy - ry - 1));
    const maxR = Math.min(y1 - 1, Math.ceil(cy + ry + 1));

    const rSq = radiusCols * radiusCols;
    for (let r = minR; r <= maxR; r++) {
      const dy = (r - cy) * cellAspect;
      for (let c = minC; c <= maxC; c++) {
        const dx = c - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 <= rSq) {
          const norm = Math.sqrt(d2) / Math.max(0.5, radiusCols);
          const isLimb = norm > 0.78 && radiusCols >= 2.2;
          this.put(c, r, isLimb ? edgeChar : fillChar, isLimb ? edgeFg : fg, VGA.BLACK);
        }
      }
    }
  }

  /**
   * Aspect-ratio-corrected dotted circle/ellipse outline (for habitable zone, frost line, etc.).
   */
  public drawOrbitCircle(
    cx: number,
    cy: number,
    radiusCols: number,
    ch: string,
    fg: VgaColor,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    stepSkip = 1,
    cellAspect = GALAXY_CONFIG.cellAspectRatio
  ): void {
    if (radiusCols < 1) return;
    const steps = Math.max(24, Math.min(360, Math.round(radiusCols * 7)));
    let prevKey = -1;
    for (let i = 0; i < steps; i++) {
      if (stepSkip > 1 && i % stepSkip !== 0) continue;
      const a = (i / steps) * Math.PI * 2;
      const col = Math.round(cx + Math.cos(a) * radiusCols);
      const row = Math.round(cy + (Math.sin(a) * radiusCols) / cellAspect);
      if (col < x0 || col >= x1 || row < y0 || row >= y1) continue;
      const key = row * this.cols + col;
      if (key === prevKey) continue;
      prevKey = key;
      this.put(col, row, ch, fg, VGA.BLACK);
    }
  }

  /**
   * Aspect-ratio-corrected ellipse arc (e.g. planetary rings).
   */
  public drawRingEllipse(
    cx: number,
    cy: number,
    rxCols: number,
    ryCols: number,
    ch: string,
    fg: VgaColor,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    cellAspect = GALAXY_CONFIG.cellAspectRatio
  ): void {
    if (rxCols < 1.2) return;
    const steps = Math.max(24, Math.min(240, Math.round(rxCols * 8)));
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const col = Math.round(cx + Math.cos(a) * rxCols);
      const row = Math.round(cy + (Math.sin(a) * ryCols) / cellAspect);
      if (col < x0 || col >= x1 || row < y0 || row >= y1) continue;
      this.put(col, row, ch, fg, VGA.BLACK);
    }
  }

  /**
   * Draws a short Bresenham line clipped to [x0, x1) x [y0, y1).
   */
  public drawLine(
    c0: number,
    r0: number,
    c1: number,
    r1: number,
    ch: string,
    fg: VgaColor,
    x0: number,
    y0: number,
    x1: number,
    y1: number
  ): void {
    let x = Math.round(c0);
    let y = Math.round(r0);
    const tx = Math.round(c1);
    const ty = Math.round(r1);
    const dx = Math.abs(tx - x);
    const dy = Math.abs(ty - y);
    const sx = x < tx ? 1 : -1;
    const sy = y < ty ? 1 : -1;
    let err = dx - dy;
    let guard = 0;
    while (guard++ < 300) {
      this.putClipped(x, y, ch, fg, VGA.BLACK, x0, y0, x1, y1);
      if (x === tx && y === ty) break;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        x += sx;
      }
      if (e2 < dx) {
        err += dx;
        y += sy;
      }
    }
  }
}

/**
 * Presenter 1: Copies AsciiCellBuffer into the CRT shell's TextCellBuffer (132x50).
 */
export function presentToTextCellBuffer(src: AsciiCellBuffer, dst: TextCellBuffer): void {
  const cols = Math.min(src.cols, dst.mode.cols);
  const rows = Math.min(src.rows, dst.mode.rows);
  const mono = src.monochrome;
  for (let r = 0; r < rows; r++) {
    const srcOff = r * src.cols;
    const dstOff = r * dst.mode.cols;
    for (let c = 0; c < cols; c++) {
      const si = srcOff + c;
      const di = dstOff + c;
      dst.chars[di] = src.chars[si]!;
      const fg = src.fgs[si]! & 15;
      const bg = src.bgs[si]! & 15;
      dst.fgs[di] = mono ? VGA_MONO_MAP[fg]! : fg;
      dst.bgs[di] = mono ? VGA_MONO_MAP[bg]! : bg;
    }
  }
}

/**
 * Presenter 2: Standalone HTML5 Canvas presenter (zero gradients, zero blur, CP437 8x8 bitmap).
 */
export function presentToCanvas(
  src: AsciiCellBuffer,
  canvas: HTMLCanvasElement,
  cellW = 8,
  cellH = 16
): void {
  const targetW = src.cols * cellW;
  const targetH = src.rows * cellH;
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const img = ctx.createImageData(targetW, targetH);
  const data = img.data;
  const mono = src.monochrome;
  const fontKey = cellH >= 16 ? 'vga8x16' : 'vga8x8';

  for (let r = 0; r < src.rows; r++) {
    for (let c = 0; c < src.cols; c++) {
      const idx = r * src.cols + c;
      const ch = src.chars[idx]!;
      const fgIdx = mono ? VGA_MONO_MAP[src.fgs[idx]! & 15]! : src.fgs[idx]! & 15;
      const bgIdx = mono ? VGA_MONO_MAP[src.bgs[idx]! & 15]! : src.bgs[idx]! & 15;
      const fg = VGA16_RGB[fgIdx]!;
      const bg = VGA16_RGB[bgIdx]!;
      const glyph = getCp437Glyph(fontKey, ch);

      const px0 = c * cellW;
      const py0 = r * cellH;
      for (let gy = 0; gy < cellH; gy++) {
        const gRow = fontKey === 'vga8x16' ? gy : Math.floor((gy * 8) / cellH);
        const bits = glyph[gRow] ?? 0;
        const yOff = (py0 + gy) * targetW;
        for (let gx = 0; gx < cellW; gx++) {
          const on = (bits & (0x80 >> gx)) !== 0;
          const col = on ? fg : bg;
          const p = (yOff + px0 + gx) * 4;
          data[p] = col[0];
          data[p + 1] = col[1];
          data[p + 2] = col[2];
          data[p + 3] = 255;
        }
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}
