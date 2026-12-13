import type { Cp437FontKey } from './cp437Fonts';
import { getCp437Glyph, VGA16_RGB, VGA_9TH_COLUMN_EXTEND } from './cp437Fonts';
import type { FramebufferFrame } from './gameInterface';

/**
 * ============================================================================
 * GENERALIZED DOS / VESA TEXT-MODE MANAGER & RENDERER
 *
 * MODE TABLE:
 *  - '80x25'  :  80 cols x 25 rows, 9x16 IBM VGA font ->  720 x 400 (compatibility mode)
 *  - '80x50'  :  80 cols x 50 rows, 8x8  IBM VGA font ->  640 x 400
 *  - '132x25' : 132 cols x 25 rows, 8x16 IBM VGA font -> 1056 x 400
 *  - '132x50' : 132 cols x 50 rows, 8x8  IBM VGA font -> 1056 x 400 (default for The Last Sector)
 *
 * All modes render at integer pixel scale using hardcoded CP437 bitmap tables
 * and feed the CRT shader via FramebufferFrame with crispPixels = true
 * (THREE.NearestFilter, no smoothing, stretched to 4:3 with non-square pixels).
 * ============================================================================
 */

export type TextModeId = '80x25' | '80x50' | '132x25' | '132x50' | '132x60';

export interface TextModeSpec {
  readonly id: TextModeId;
  readonly cols: number;
  readonly rows: number;
  readonly fontKey: Cp437FontKey;
  readonly cellW: number;
  readonly cellH: number;
  readonly width: number;
  readonly height: number;
  readonly hSyncKhz: number;
  readonly vSyncHz: number;
  readonly label: string;
}

export const TEXT_MODES: Record<TextModeId, TextModeSpec> = {
  '80x25': {
    id: '80x25',
    cols: 80,
    rows: 25,
    fontKey: 'vga9x16',
    cellW: 9,
    cellH: 16,
    width: 720,
    height: 400,
    hSyncKhz: 31.5,
    vSyncHz: 70.0,
    label: '80x25 (720x400, 9x16)',
  },
  '80x50': {
    id: '80x50',
    cols: 80,
    rows: 50,
    fontKey: 'vga8x8',
    cellW: 8,
    cellH: 8,
    width: 640,
    height: 400,
    hSyncKhz: 31.5,
    vSyncHz: 70.0,
    label: '80x50 (640x400, 8x8)',
  },
  '132x25': {
    id: '132x25',
    cols: 132,
    rows: 25,
    fontKey: 'vga8x16',
    cellW: 8,
    cellH: 16,
    width: 1056,
    height: 400,
    hSyncKhz: 31.5,
    vSyncHz: 70.0,
    label: '132x25 (1056x400, 8x16)',
  },
  '132x50': {
    id: '132x50',
    cols: 132,
    rows: 50,
    fontKey: 'vga8x8',
    cellW: 8,
    cellH: 8,
    width: 1056,
    height: 400,
    hSyncKhz: 31.5,
    vSyncHz: 70.0,
    label: '132x50 (1056x400, 8x8)',
  },
  '132x60': {
    id: '132x60',
    cols: 132,
    rows: 60,
    fontKey: 'vga8x8',
    cellW: 8,
    cellH: 8,
    width: 1056,
    height: 480,
    hSyncKhz: 31.5,
    vSyncHz: 70.0,
    label: '132x60 (1056x480, 8x8)',
  },
};

export const TEXT_MODE_ORDER: readonly TextModeId[] = [
  '132x60',
  '132x50',
  '132x25',
  '80x50',
  '80x25',
];

export function resolveTextMode(
  cols: number,
  rows: number,
  fontKey?: Cp437FontKey
): TextModeSpec | null {
  for (const id of TEXT_MODE_ORDER) {
    const m = TEXT_MODES[id];
    if (m.cols === cols && m.rows === rows && (!fontKey || m.fontKey === fontKey)) {
      return m;
    }
  }
  return null;
}

export class TextModeManager {
  private current: TextModeSpec = TEXT_MODES['80x25'];
  private onModeChange?: (next: TextModeSpec, prev: TextModeSpec) => void;

  constructor(onModeChange?: (next: TextModeSpec, prev: TextModeSpec) => void) {
    this.onModeChange = onModeChange;
  }

  public getCurrentMode(): TextModeSpec {
    return this.current;
  }

  public requestTextMode(
    cols: number,
    rows: number,
    fontKey?: Cp437FontKey
  ): { changed: boolean; mode: TextModeSpec } {
    const resolved = resolveTextMode(cols, rows, fontKey);
    if (!resolved) {
      throw new Error(`Unsupported text mode requested: ${cols}x${rows} (${fontKey ?? 'auto'})`);
    }
    if (
      resolved.cols === this.current.cols &&
      resolved.rows === this.current.rows &&
      resolved.fontKey === this.current.fontKey
    ) {
      return { changed: false, mode: this.current };
    }
    const prev = this.current;
    this.current = resolved;
    this.onModeChange?.(resolved, prev);
    return { changed: true, mode: resolved };
  }
}

export interface TextBoxOptions {
  fg?: number;
  bg?: number;
  double?: boolean;
  fillChar?: string;
  title?: string;
  titleFg?: number;
}

/**
 * High-speed generalized text-mode cell buffer with per-cell dirty diffing.
 * Only cells whose char, fg, or bg changed since the previous frame are
 * rasterized into the RGBA pixel buffer, keeping 132x50 running smoothly at 60 fps.
 */
export class TextCellBuffer {
  public mode: TextModeSpec;
  public scale: number;
  public chars: string[];
  public fgs: Uint8Array;
  public bgs: Uint8Array;

  private prevChars: string[];
  private prevFgs: Uint8Array;
  private prevBgs: Uint8Array;
  private dirtyAll = true;
  public pixels: Uint8Array;

  constructor(mode: TextModeSpec = TEXT_MODES['132x50'], integerScale = 1) {
    this.mode = mode;
    this.scale = Math.max(1, Math.floor(integerScale));
    const count = mode.cols * mode.rows;
    this.chars = new Array<string>(count).fill(' ');
    this.fgs = new Uint8Array(count).fill(7);
    this.bgs = new Uint8Array(count).fill(0);
    this.prevChars = new Array<string>(count).fill('\u0000');
    this.prevFgs = new Uint8Array(count).fill(255);
    this.prevBgs = new Uint8Array(count).fill(255);
    this.pixels = new Uint8Array(
      mode.width * this.scale * mode.height * this.scale * 4
    );
  }

  public resize(mode: TextModeSpec, integerScale = this.scale): void {
    const nextScale = Math.max(1, Math.floor(integerScale));
    if (
      this.mode.id === mode.id &&
      this.mode.fontKey === mode.fontKey &&
      this.scale === nextScale
    ) {
      return;
    }
    this.mode = mode;
    this.scale = nextScale;
    const count = mode.cols * mode.rows;
    this.chars = new Array<string>(count).fill(' ');
    this.fgs = new Uint8Array(count).fill(7);
    this.bgs = new Uint8Array(count).fill(0);
    this.prevChars = new Array<string>(count).fill('\u0000');
    this.prevFgs = new Uint8Array(count).fill(255);
    this.prevBgs = new Uint8Array(count).fill(255);
    this.pixels = new Uint8Array(mode.width * nextScale * mode.height * nextScale * 4);
    this.dirtyAll = true;
  }

  public invalidate(): void {
    this.dirtyAll = true;
  }

  public clear(fg = 7, bg = 0, ch = ' '): void {
    const c = ch.length > 0 ? ch[0]! : ' ';
    const n = this.chars.length;
    for (let i = 0; i < n; i++) {
      this.chars[i] = c;
      this.fgs[i] = fg & 15;
      this.bgs[i] = bg & 15;
    }
  }

  public put(col: number, row: number, ch: string, fg = 7, bg = 0): void {
    const ix = Math.floor(col);
    const iy = Math.floor(row);
    if (ix < 0 || ix >= this.mode.cols || iy < 0 || iy >= this.mode.rows) return;
    const idx = iy * this.mode.cols + ix;
    this.chars[idx] = ch.length > 0 ? ch[0]! : ' ';
    this.fgs[idx] = fg & 15;
    this.bgs[idx] = bg & 15;
  }

  public get(col: number, row: number): { ch: string; fg: number; bg: number } | null {
    const ix = Math.floor(col);
    const iy = Math.floor(row);
    if (ix < 0 || ix >= this.mode.cols || iy < 0 || iy >= this.mode.rows) return null;
    const idx = iy * this.mode.cols + ix;
    return {
      ch: this.chars[idx]!,
      fg: this.fgs[idx]!,
      bg: this.bgs[idx]!,
    };
  }

  public invertCell(col: number, row: number): void {
    const ix = Math.floor(col);
    const iy = Math.floor(row);
    if (ix < 0 || ix >= this.mode.cols || iy < 0 || iy >= this.mode.rows) return;
    const idx = iy * this.mode.cols + ix;
    const oldFg = this.fgs[idx]!;
    const oldBg = this.bgs[idx]!;
    if (oldFg === oldBg) {
      this.fgs[idx] = oldBg === 0 ? 15 : 0;
      this.bgs[idx] = oldBg === 0 ? 15 : 0;
    } else {
      this.fgs[idx] = oldBg;
      this.bgs[idx] = oldFg;
    }
  }

  public text(col: number, row: number, str: string, fg = 7, bg = 0): void {
    const iy = Math.floor(row);
    if (iy < 0 || iy >= this.mode.rows) return;
    const startX = Math.floor(col);
    const f = fg & 15;
    const b = bg & 15;
    for (let i = 0; i < str.length; i++) {
      const cx = startX + i;
      if (cx >= this.mode.cols) break;
      if (cx >= 0) {
        const idx = iy * this.mode.cols + cx;
        this.chars[idx] = str[i]!;
        this.fgs[idx] = f;
        this.bgs[idx] = b;
      }
    }
  }

  public textCentered(
    row: number,
    str: string,
    fg = 7,
    bg = 0,
    xStart = 0,
    width = this.mode.cols
  ): void {
    const x = xStart + Math.floor((width - str.length) / 2);
    this.text(x, row, str, fg, bg);
  }

  public fill(x: number, y: number, w: number, h: number, ch = ' ', fg = 7, bg = 0): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.mode.cols, Math.floor(x + w));
    const y1 = Math.min(this.mode.rows, Math.floor(y + h));
    const c = ch.length > 0 ? ch[0]! : ' ';
    const f = fg & 15;
    const b = bg & 15;
    for (let r = y0; r < y1; r++) {
      for (let col = x0; col < x1; col++) {
        const idx = r * this.mode.cols + col;
        this.chars[idx] = c;
        this.fgs[idx] = f;
        this.bgs[idx] = b;
      }
    }
  }

  public box(x: number, y: number, w: number, h: number, opts: TextBoxOptions = {}): void {
    const fg = opts.fg ?? 7;
    const bg = opts.bg ?? 0;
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

    if (opts.title && w > 4) {
      const label = ` ${opts.title} `;
      const maxLen = w - 4;
      const clipped = label.length > maxLen ? label.slice(0, maxLen) : label;
      this.text(x + 2, y, clipped, opts.titleFg ?? 15, bg);
    }
  }

  public flushPixels(): number {
    const { cols, rows, cellW, cellH, fontKey } = this.mode;
    const scale = this.scale;
    const fbW = this.mode.width * scale;
    const extend9Enabled = fontKey === 'vga9x16';
    let redrawn = 0;

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const idx = row * cols + col;
        const ch = this.chars[idx]!;
        const fgIdx = this.fgs[idx]!;
        const bgIdx = this.bgs[idx]!;

        if (
          !this.dirtyAll &&
          this.prevChars[idx] === ch &&
          this.prevFgs[idx] === fgIdx &&
          this.prevBgs[idx] === bgIdx
        ) {
          continue;
        }

        this.prevChars[idx] = ch;
        this.prevFgs[idx] = fgIdx;
        this.prevBgs[idx] = bgIdx;
        redrawn++;

        const fg = VGA16_RGB[fgIdx & 15]!;
        const bg = VGA16_RGB[bgIdx & 15]!;
        const glyph = getCp437Glyph(fontKey, ch);
        const extend9 = extend9Enabled && VGA_9TH_COLUMN_EXTEND.has(ch);

        const px0 = col * cellW * scale;
        const py0 = row * cellH * scale;

        for (let gy = 0; gy < cellH; gy++) {
          const bits = glyph[gy] ?? 0;
          for (let gx = 0; gx < cellW; gx++) {
            let on: boolean;
            if (gx < 8) {
              on = (bits & (0x80 >> gx)) !== 0;
            } else {
              on = extend9 && (bits & 0x01) !== 0;
            }
            const c = on ? fg : bg;

            if (scale === 1) {
              const pIdx = ((py0 + gy) * fbW + px0 + gx) * 4;
              this.pixels[pIdx] = c[0];
              this.pixels[pIdx + 1] = c[1];
              this.pixels[pIdx + 2] = c[2];
              this.pixels[pIdx + 3] = 255;
            } else {
              for (let sy = 0; sy < scale; sy++) {
                const yOff = (py0 + gy * scale + sy) * fbW;
                for (let sx = 0; sx < scale; sx++) {
                  const pIdx = (yOff + px0 + gx * scale + sx) * 4;
                  this.pixels[pIdx] = c[0];
                  this.pixels[pIdx + 1] = c[1];
                  this.pixels[pIdx + 2] = c[2];
                  this.pixels[pIdx + 3] = 255;
                }
              }
            }
          }
        }
      }
    }

    this.dirtyAll = false;
    return redrawn;
  }

  public toFramebuffer(phosphorTint = false, flash = 0, bloomScale = 0.72): FramebufferFrame {
    this.flushPixels();
    return {
      width: this.mode.width * this.scale,
      height: this.mode.height * this.scale,
      data: this.pixels,
      phosphorTint,
      crispPixels: true,
      bloomScale,
      flash,
    };
  }
}
