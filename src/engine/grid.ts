import { CRT_CONFIG } from '../config';

/**
 * Semantic cell styles/colors understood by the CRT grid renderer.
 * Games may pass any of these tokens (or a CSS hex color string).
 */
export type CellColor =
  | 'dim'
  | 'muted'
  | 'normal'
  | 'bright'
  | 'accent'
  | 'alert'
  | 'inverse'
  | 'inverseBright'
  | (string & {});

export interface GridCell {
  char: string;
  color: CellColor;
}

export interface GridBoxOptions {
  color?: CellColor;
  double?: boolean;
  fill?: string;
  title?: string;
  titleColor?: CellColor;
}

/**
 * LAYER 2: CHARACTER GRID API (80x25)
 * Games write exclusively to this grid and have zero knowledge of Three.js or CRT shaders.
 */
export class CharGrid {
  public readonly cols: number;
  public readonly rows: number;
  public readonly cells: GridCell[];

  // Screen-wide transient flash state (e.g. damage flash, door unlock, boss hit)
  public flashIntensity = 0;
  public flashColor: [number, number, number] | null = null;

  constructor(cols = CRT_CONFIG.gridCols, rows = CRT_CONFIG.gridRows) {
    this.cols = cols;
    this.rows = rows;
    this.cells = new Array<GridCell>(cols * rows);
    for (let i = 0; i < this.cells.length; i++) {
      this.cells[i] = { char: ' ', color: 'normal' };
    }
  }

  public clear(color: CellColor = 'normal'): void {
    for (let i = 0; i < this.cells.length; i++) {
      this.cells[i].char = ' ';
      this.cells[i].color = color;
    }
  }

  public put(x: number, y: number, char: string, color: CellColor = 'normal'): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || ix >= this.cols || iy < 0 || iy >= this.rows) return;
    const ch = char.length > 0 ? char[0] : ' ';
    const cell = this.cells[iy * this.cols + ix];
    cell.char = ch;
    cell.color = color;
  }

  public get(x: number, y: number): GridCell | null {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || ix >= this.cols || iy < 0 || iy >= this.rows) return null;
    return this.cells[iy * this.cols + ix];
  }

  public text(x: number, y: number, str: string, color: CellColor = 'normal'): void {
    const iy = Math.floor(y);
    if (iy < 0 || iy >= this.rows) return;
    const startX = Math.floor(x);
    for (let i = 0; i < str.length; i++) {
      const cx = startX + i;
      if (cx >= this.cols) break;
      if (cx >= 0) {
        const cell = this.cells[iy * this.cols + cx];
        cell.char = str[i];
        cell.color = color;
      }
    }
  }

  public textCentered(y: number, str: string, color: CellColor = 'normal', xStart = 0, width = this.cols): void {
    const x = xStart + Math.floor((width - str.length) / 2);
    this.text(x, y, str, color);
  }

  public fill(x: number, y: number, w: number, h: number, char = ' ', color: CellColor = 'normal'): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.cols, Math.floor(x + w));
    const y1 = Math.min(this.rows, Math.floor(y + h));
    for (let row = y0; row < y1; row++) {
      for (let col = x0; col < x1; col++) {
        const cell = this.cells[row * this.cols + col];
        cell.char = char;
        cell.color = color;
      }
    }
  }

  public box(x: number, y: number, w: number, h: number, colorOrOpts: CellColor | GridBoxOptions = 'normal'): void {
    const opts: GridBoxOptions =
      typeof colorOrOpts === 'string' ? { color: colorOrOpts } : colorOrOpts;
    const color = opts.color ?? 'normal';
    const dbl = opts.double ?? false;

    if (w < 2 || h < 2) return;

    const tl = dbl ? '╔' : '┌';
    const tr = dbl ? '╗' : '┐';
    const bl = dbl ? '╚' : '└';
    const br = dbl ? '╝' : '┘';
    const hz = dbl ? '═' : '─';
    const vt = dbl ? '║' : '│';

    if (opts.fill !== undefined) {
      this.fill(x + 1, y + 1, w - 2, h - 2, opts.fill, color);
    }

    this.put(x, y, tl, color);
    this.put(x + w - 1, y, tr, color);
    this.put(x, y + h - 1, bl, color);
    this.put(x + w - 1, y + h - 1, br, color);

    for (let cx = x + 1; cx < x + w - 1; cx++) {
      this.put(cx, y, hz, color);
      this.put(cx, y + h - 1, hz, color);
    }
    for (let cy = y + 1; cy < y + h - 1; cy++) {
      this.put(x, cy, vt, color);
      this.put(x + w - 1, cy, vt, color);
    }

    if (opts.title && w > 4) {
      const label = ` ${opts.title} `;
      const maxLen = w - 4;
      const clipped = label.length > maxLen ? label.slice(0, maxLen) : label;
      this.text(x + 2, y, clipped, opts.titleColor ?? 'bright');
    }
  }

  /**
   * Triggers a brief full-screen luminance/color spike so the CRT bezel lights up.
   */
  public triggerFlash(intensity = 0.85, rgb: [number, number, number] | null = null): void {
    this.flashIntensity = Math.max(this.flashIntensity, Math.min(1, intensity));
    this.flashColor = rgb;
  }

  public decayFlash(dt: number): void {
    if (this.flashIntensity > 0) {
      this.flashIntensity = Math.max(0, this.flashIntensity - dt * 3.2);
      if (this.flashIntensity <= 0.001) {
        this.flashIntensity = 0;
        this.flashColor = null;
      }
    }
  }
}
