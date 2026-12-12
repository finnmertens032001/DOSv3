import type { RetroAudio } from '../../../engine/audio';
import type { InputState } from '../../../engine/input';
import type { TextCellBuffer } from '../../../engine/textMode';
import type { PictogramId, PuzzleConfig, SlidingSortConfig } from '../types';
import type { PuzzleModalRect, PuzzleModule } from './types';

export class SlidingSortPuzzle implements PuzzleModule {
  public id = 'slidingSort';
  private config!: SlidingSortConfig;
  private grid: string[][] = [];
  private curX = 0;
  private curY = 0;
  private grabbed = false;
  private solved = false;

  public init(config: PuzzleConfig): void {
    if (config.type !== 'slidingSort') {
      throw new Error(`Invalid config for SlidingSortPuzzle: ${config.type}`);
    }
    this.config = config;
    this.id = config.puzzleId;
    this.reset();
  }

  public reset(): void {
    this.grid = this.config.initialBoard.map((row) => row.split(''));
    this.curX = 1;
    this.curY = 1;
    this.grabbed = false;
    // Focus initial 'E' block if present
    for (let y = 0; y < this.config.rows; y++) {
      for (let x = 0; x < this.config.cols; x++) {
        if (this.grid[y]?.[x] === 'E') {
          this.curX = x;
          this.curY = y;
        }
      }
    }
    this.checkSolved();
  }

  private checkSolved(): void {
    this.solved = this.config.goalCells.every((g) => this.grid[g.y]?.[g.x] === g.ch);
  }

  private isMovable(ch: string): boolean {
    return ch !== '.' && ch !== '#';
  }

  private tryMoveOrSlide(dx: number, dy: number, audio: RetroAudio): void {
    const nx = this.curX + dx;
    const ny = this.curY + dy;
    if (nx < 0 || ny < 0 || nx >= this.config.cols || ny >= this.config.rows) {
      audio.playBlocked();
      return;
    }

    if (this.grabbed) {
      const ch = this.grid[this.curY]?.[this.curX] ?? '.';
      if (!this.isMovable(ch)) {
        this.grabbed = false;
        return;
      }
      if (this.grid[ny]?.[nx] === '.') {
        this.grid[ny]![nx] = ch;
        this.grid[this.curY]![this.curX] = '.';
        this.curX = nx;
        this.curY = ny;
        this.checkSolved();
        audio.playStep();
      } else {
        audio.playBlocked();
      }
      return;
    }

    this.curX = nx;
    this.curY = ny;
    audio.playMenuMove();
  }

  public update(): void {
    // Turn-based board
  }

  public handleInput(
    input: InputState,
    clickCell: { col: number; row: number } | null,
    rect: PuzzleModalRect,
    audio: RetroAudio
  ): boolean {
    const cellW = 5;
    const cellH = 3;
    const gw = this.config.cols * cellW;
    const gh = this.config.rows * cellH;
    const gx = rect.x + Math.floor((rect.w - gw) / 2);
    const gy = rect.y + Math.max(2, Math.floor((rect.h - gh - 2) / 2));

    if (clickCell) {
      const tx = Math.floor((clickCell.col - gx) / cellW);
      const ty = Math.floor((clickCell.row - gy) / cellH);
      if (tx >= 0 && tx < this.config.cols && ty >= 0 && ty < this.config.rows) {
        if (this.grabbed && Math.abs(tx - this.curX) + Math.abs(ty - this.curY) === 1 && this.grid[ty]?.[tx] === '.') {
          this.tryMoveOrSlide(tx - this.curX, ty - this.curY, audio);
        } else {
          this.curX = tx;
          this.curY = ty;
          this.grabbed = this.isMovable(this.grid[ty]?.[tx] ?? '.');
          audio.playKeyClick();
        }
        return true;
      }
    }

    if (input.has('confirm')) {
      const ch = this.grid[this.curY]?.[this.curX] ?? '.';
      if (this.isMovable(ch)) {
        this.grabbed = !this.grabbed;
        audio.playKeyClick();
      } else {
        this.grabbed = false;
        audio.playBlocked();
      }
      return true;
    }
    if (input.has('left')) {
      this.tryMoveOrSlide(-1, 0, audio);
      return true;
    }
    if (input.has('right')) {
      this.tryMoveOrSlide(1, 0, audio);
      return true;
    }
    if (input.has('up')) {
      this.tryMoveOrSlide(0, -1, audio);
      return true;
    }
    if (input.has('down')) {
      this.tryMoveOrSlide(0, 1, audio);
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
    const cellW = 5;
    const cellH = 3;
    const gw = this.config.cols * cellW;
    const gh = this.config.rows * cellH;
    const gx = rect.x + Math.floor((rect.w - gw) / 2);
    const gy = rect.y + Math.max(2, Math.floor((rect.h - gh - 2) / 2));

    for (let y = 0; y < this.config.rows; y++) {
      for (let x = 0; x < this.config.cols; x++) {
        const px = gx + x * cellW;
        const py = gy + y * cellH;
        const ch = this.grid[y]?.[x] ?? '.';
        const isGoal = this.config.goalCells.some((g) => g.x === x && g.y === y);
        const sel = x === this.curX && y === this.curY;
        const bg = sel ? (this.grabbed ? 4 : 1) : 0;

        if (ch === '#') {
          buf.fill(px, py, cellW, cellH, '■', 8, bg);
        } else if (ch === '.') {
          buf.fill(px, py, cellW, cellH, ' ', 7, bg);
          if (isGoal) {
            buf.text(px + 1, py + 1, '◄►', 10, bg);
          } else {
            buf.put(px + 2, py + 1, '·', 8, bg);
          }
        } else {
          const col = ch === 'E' ? 14 : 11;
          buf.box(px, py, cellW, cellH, { fg: sel ? 15 : col, bg, double: ch === 'E' });
          buf.put(px + 2, py + 1, ch === 'E' ? '☼' : ch, col, bg);
        }
      }
    }
  }

  public isSolved(): boolean {
    return this.solved;
  }

  public hint(): readonly PictogramId[] {
    return ['ember', 'arrow_right', 'check'];
  }
}
