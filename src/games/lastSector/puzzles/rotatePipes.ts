import type { RetroAudio } from '../../../engine/audio';
import type { InputState } from '../../../engine/input';
import type { TextCellBuffer } from '../../../engine/textMode';
import type { PictogramId, PuzzleConfig, RotatePipesConfig } from '../types';
import type { PuzzleModalRect, PuzzleModule } from './types';

// Bitmask ports: N=1, E=2, S=4, W=8
const N = 1;
const E = 2;
const S = 4;
const W = 8;

const BASE_PORTS: Record<string, number> = {
  S: E | W,
  L: N | E,
  T: N | E | W,
  '+': N | E | S | W,
  I: N | E | S | W,
  O: N | E | S | W,
  X: 0,
};

export function rotateMask(mask: number, rot: number): number {
  let m = mask & 15;
  const steps = ((rot % 4) + 4) % 4;
  for (let i = 0; i < steps; i++) {
    let next = 0;
    if (m & N) next |= E;
    if (m & E) next |= S;
    if (m & S) next |= W;
    if (m & W) next |= N;
    m = next;
  }
  return m;
}

function maskToCenterGlyph(mask: number): string {
  switch (mask & 15) {
    case E | W:
      return '═';
    case N | S:
      return '║';
    case N | E:
      return '╚';
    case E | S:
      return '╔';
    case S | W:
      return '╗';
    case W | N:
      return '╝';
    case N | E | W:
      return '╩';
    case N | E | S:
      return '╠';
    case E | S | W:
      return '╦';
    case S | W | N:
      return '╣';
    case N | E | S | W:
      return '╬';
    default:
      return ' ';
  }
}

export class RotatePipesPuzzle implements PuzzleModule {
  public id = 'rotatePipes';
  private config!: RotatePipesConfig;
  private rotations: number[] = [];
  private energized: Uint8Array = new Uint8Array(0);
  private curX = 0;
  private curY = 0;
  private solved = false;
  private pulseClock = 0;

  public init(config: PuzzleConfig): void {
    if (config.type !== 'rotatePipes') {
      throw new Error(`Invalid config for RotatePipesPuzzle: ${config.type}`);
    }
    this.config = config;
    this.id = config.puzzleId;
    this.reset();
  }

  public reset(): void {
    const { cols, rows, initialRotations } = this.config;
    this.rotations = new Array<number>(cols * rows).fill(0);
    for (let y = 0; y < rows; y++) {
      const rowStr = initialRotations[y] ?? '';
      for (let x = 0; x < cols; x++) {
        const d = Number(rowStr[x] ?? '0');
        this.rotations[y * cols + x] = Number.isFinite(d) ? ((d % 4) + 4) % 4 : 0;
      }
    }
    this.energized = new Uint8Array(cols * rows);
    this.curX = Math.floor(cols / 2);
    this.curY = Math.floor(rows / 2);
    this.recomputePower();
  }

  private isLocked(x: number, y: number): boolean {
    const ch = this.config.layout[y]?.[x] ?? 'X';
    if (ch === 'X' || ch === 'I' || ch === 'O') return true;
    return this.config.lockedMask?.[y]?.[x] === '#';
  }

  private getPorts(x: number, y: number): number {
    const ch = this.config.layout[y]?.[x] ?? 'X';
    const base = BASE_PORTS[ch] ?? 0;
    if (ch === 'X' || ch === 'I' || ch === 'O' || ch === '+') return base;
    return rotateMask(base, this.rotations[y * this.config.cols + x] ?? 0);
  }

  private recomputePower(): void {
    const { cols, rows, layout } = this.config;
    this.energized.fill(0);
    const q: number[] = [];

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        if (layout[y]?.[x] === 'I') {
          const idx = y * cols + x;
          this.energized[idx] = 1;
          q.push(idx);
        }
      }
    }

    while (q.length > 0) {
      const cur = q.shift()!;
      const cx = cur % cols;
      const cy = Math.floor(cur / cols);
      const ports = this.getPorts(cx, cy);

      const neighbors: [number, number, number, number][] = [
        [cx, cy - 1, N, S],
        [cx + 1, cy, E, W],
        [cx, cy + 1, S, N],
        [cx - 1, cy, W, E],
      ];

      for (const [nx, ny, myPort, theirPort] of neighbors) {
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        if ((ports & myPort) === 0) continue;
        const nPorts = this.getPorts(nx, ny);
        if ((nPorts & theirPort) === 0) continue;
        const nIdx = ny * cols + nx;
        if (this.energized[nIdx] === 0) {
          this.energized[nIdx] = 1;
          q.push(nIdx);
        }
      }
    }

    let allDrainsLit = true;
    let drainCount = 0;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        if (layout[y]?.[x] === 'O') {
          drainCount++;
          if (this.energized[y * cols + x] === 0) {
            allDrainsLit = false;
          }
        }
      }
    }
    this.solved = drainCount > 0 && allDrainsLit;
  }

  public rotateCell(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= this.config.cols || y >= this.config.rows) return false;
    if (this.isLocked(x, y)) return false;
    const idx = y * this.config.cols + x;
    this.rotations[idx] = ((this.rotations[idx] ?? 0) + 1) % 4;
    this.recomputePower();
    return true;
  }

  public update(dt: number): void {
    this.pulseClock += dt;
  }

  public handleInput(
    input: InputState,
    clickCell: { col: number; row: number } | null,
    rect: PuzzleModalRect,
    audio: RetroAudio
  ): boolean {
    const { cols, rows } = this.config;
    const cellW = rect.w >= cols * 5 + 8 ? 5 : 3;
    const cellH = 3;
    const gridW = cols * cellW;
    const gridH = rows * cellH;
    const gx = rect.x + Math.floor((rect.w - gridW) / 2);
    const gy = rect.y + Math.max(2, Math.floor((rect.h - gridH - 2) / 2));

    if (clickCell) {
      const tx = Math.floor((clickCell.col - gx) / cellW);
      const ty = Math.floor((clickCell.row - gy) / cellH);
      if (tx >= 0 && tx < cols && ty >= 0 && ty < rows) {
        this.curX = tx;
        this.curY = ty;
        if (this.rotateCell(tx, ty)) {
          audio.playKeyClick();
        } else {
          audio.playBlocked();
        }
        return true;
      }
    }

    if (input.has('left')) {
      this.curX = (this.curX - 1 + cols) % cols;
      audio.playMenuMove();
      return true;
    }
    if (input.has('right')) {
      this.curX = (this.curX + 1) % cols;
      audio.playMenuMove();
      return true;
    }
    if (input.has('up')) {
      this.curY = (this.curY - 1 + rows) % rows;
      audio.playMenuMove();
      return true;
    }
    if (input.has('down')) {
      this.curY = (this.curY + 1) % rows;
      audio.playMenuMove();
      return true;
    }
    if (input.has('confirm')) {
      if (this.rotateCell(this.curX, this.curY)) {
        audio.playKeyClick();
      } else {
        audio.playBlocked();
      }
      return true;
    }
    if (input.wasCodeJustPressed('KeyR')) {
      this.reset();
      audio.playTurn();
      return true;
    }
    return false;
  }

  public render(buf: TextCellBuffer, rect: PuzzleModalRect): void {
    const { cols, rows, layout } = this.config;
    const cellW = rect.w >= cols * 5 + 8 ? 5 : 3;
    const cellH = 3;
    const gridW = cols * cellW;
    const gridH = rows * cellH;
    const gx = rect.x + Math.floor((rect.w - gridW) / 2);
    const gy = rect.y + Math.max(2, Math.floor((rect.h - gridH - 2) / 2));

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const px = gx + x * cellW;
        const py = gy + y * cellH;
        const idx = y * cols + x;
        const ch = layout[y]?.[x] ?? 'X';
        const lit = this.energized[idx] === 1;
        const selected = x === this.curX && y === this.curY;
        const locked = this.isLocked(x, y);
        const bg = selected ? 1 : 0;

        buf.fill(px, py, cellW, cellH, ' ', 7, bg);

        if (ch === 'X') {
          buf.fill(px, py, cellW, cellH, '■', 8, bg);
          continue;
        }

        const ports = this.getPorts(x, y);
        const midX = px + Math.floor(cellW / 2);
        const midY = py + 1;
        const fg =
          ch === 'I'
            ? 14
            : ch === 'O'
              ? lit
                ? 10
                : 12
              : lit
                ? 11
                : locked
                  ? 8
                  : 9;

        if (ports & N) buf.put(midX, py, '║', fg, bg);
        if (ports & S) buf.put(midX, py + 2, '║', fg, bg);
        if (ports & W) {
          for (let dx = px; dx < midX; dx++) buf.put(dx, midY, '═', fg, bg);
        }
        if (ports & E) {
          for (let dx = midX + 1; dx < px + cellW; dx++) buf.put(dx, midY, '═', fg, bg);
        }

        if (ch === 'I') {
          buf.put(midX, midY, Math.floor(this.pulseClock * 4) % 2 === 0 ? '☼' : '*', 14, bg);
        } else if (ch === 'O') {
          buf.put(midX, midY, lit ? '♦' : '○', lit ? 10 : 12, bg);
        } else {
          buf.put(midX, midY, maskToCenterGlyph(ports), selected ? 15 : fg, bg);
        }
      }
    }
  }

  public isSolved(): boolean {
    return this.solved;
  }

  public hint(): readonly PictogramId[] {
    return ['wire', 'arrow_right', 'spark'];
  }
}
