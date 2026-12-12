import type { SceneLayer } from '../types';

const HEX_CHARS = '0123456789ABCDEF';

export function toHexDigit(color: number): string {
  return HEX_CHARS[color & 15]!;
}

/**
 * Ergonomic canvas builder for authoring exact WxH ASCII/CP437 scene layers
 * and walkMasks without off-by-one line-length mistakes.
 */
export class LayerCanvas {
  public readonly w: number;
  public readonly h: number;
  private chars: string[][];
  private colors: string[][];
  private bgs: string[][];

  constructor(w: number, h: number, fillChar = ' ', defaultColor = 7, defaultBg = 0) {
    this.w = w;
    this.h = h;
    const ch = fillChar[0] ?? ' ';
    const fgHex = toHexDigit(defaultColor);
    const bgHex = toHexDigit(defaultBg);
    this.chars = Array.from({ length: h }, () => new Array<string>(w).fill(ch));
    this.colors = Array.from({ length: h }, () => new Array<string>(w).fill(fgHex));
    this.bgs = Array.from({ length: h }, () => new Array<string>(w).fill(bgHex));
  }

  public put(x: number, y: number, ch: string, color = 7, bg?: number): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= this.w || iy >= this.h) return;
    this.chars[iy]![ix] = ch[0] ?? ' ';
    this.colors[iy]![ix] = toHexDigit(color);
    if (bg !== undefined) this.bgs[iy]![ix] = toHexDigit(bg);
  }

  public text(x: number, y: number, str: string, color = 7, bg?: number): void {
    const iy = Math.floor(y);
    if (iy < 0 || iy >= this.h) return;
    const sx = Math.floor(x);
    for (let i = 0; i < str.length; i++) {
      const cx = sx + i;
      if (cx >= 0 && cx < this.w) {
        this.chars[iy]![cx] = str[i]!;
        this.colors[iy]![cx] = toHexDigit(color);
        if (bg !== undefined) this.bgs[iy]![cx] = toHexDigit(bg);
      }
    }
  }

  public fill(x: number, y: number, w: number, h: number, ch: string, color = 7, bg?: number): void {
    const c = ch[0] ?? ' ';
    for (let ry = 0; ry < h; ry++) {
      for (let rx = 0; rx < w; rx++) {
        this.put(x + rx, y + ry, c, color, bg);
      }
    }
  }

  public box(
    x: number,
    y: number,
    w: number,
    h: number,
    color = 7,
    double = false,
    fillChar?: string,
    bg?: number
  ): void {
    if (w < 2 || h < 2) return;
    if (fillChar !== undefined) {
      this.fill(x + 1, y + 1, w - 2, h - 2, fillChar, color, bg);
    }
    const tl = double ? '╔' : '┌';
    const tr = double ? '╗' : '┐';
    const bl = double ? '╚' : '└';
    const br = double ? '╝' : '┘';
    const hz = double ? '═' : '─';
    const vt = double ? '║' : '│';
    this.put(x, y, tl, color, bg);
    this.put(x + w - 1, y, tr, color, bg);
    this.put(x, y + h - 1, bl, color, bg);
    this.put(x + w - 1, y + h - 1, br, color, bg);
    for (let cx = x + 1; cx < x + w - 1; cx++) {
      this.put(cx, y, hz, color, bg);
      this.put(cx, y + h - 1, hz, color, bg);
    }
    for (let cy = y + 1; cy < y + h - 1; cy++) {
      this.put(x, cy, vt, color, bg);
      this.put(x + w - 1, cy, vt, color, bg);
    }
  }

  public hLine(x: number, y: number, len: number, ch = '─', color = 7): void {
    for (let i = 0; i < len; i++) this.put(x + i, y, ch, color);
  }

  public vLine(x: number, y: number, len: number, ch = '│', color = 7): void {
    for (let i = 0; i < len; i++) this.put(x, y + i, ch, color);
  }

  public build(includeBg = false): SceneLayer {
    const chars = this.chars.map((r) => r.join(''));
    const colors = this.colors.map((r) => r.join(''));
    if (includeBg) {
      return { chars, colors, bgs: this.bgs.map((r) => r.join('')) };
    }
    return { chars, colors };
  }
}

export class WalkMaskBuilder {
  private rows: string[][];
  public readonly w: number;
  public readonly h: number;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.rows = Array.from({ length: h }, () => new Array<string>(w).fill('.'));
  }

  public rect(x: number, y: number, w: number, h: number, ch: '#' | '.' = '#'): void {
    for (let ry = y; ry < y + h; ry++) {
      if (ry < 0 || ry >= this.h) continue;
      for (let rx = x; rx < x + w; rx++) {
        if (rx < 0 || rx >= this.w) continue;
        this.rows[ry]![rx] = ch;
      }
    }
  }

  public build(): string[] {
    return this.rows.map((r) => r.join(''));
  }
}
