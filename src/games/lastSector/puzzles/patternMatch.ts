import type { RetroAudio } from '../../../engine/audio';
import type { InputState } from '../../../engine/input';
import type { TextCellBuffer } from '../../../engine/textMode';
import type { PatternMatchConfig, PictogramId, PuzzleConfig } from '../types';
import type { PuzzleModalRect, PuzzleModule } from './types';

export class PatternMatchPuzzle implements PuzzleModule {
  public id = 'patternMatch';
  private config!: PatternMatchConfig;
  private values: number[] = [];
  private selectedCol = 0;
  private solved = false;

  public init(config: PuzzleConfig): void {
    if (config.type !== 'patternMatch') {
      throw new Error(`Invalid config for PatternMatchPuzzle: ${config.type}`);
    }
    this.config = config;
    this.id = config.puzzleId;
    this.reset();
  }

  public reset(): void {
    this.values = [...this.config.initialPattern];
    this.selectedCol = 0;
    this.checkSolved();
  }

  private checkSolved(): void {
    this.solved = this.values.every((v, i) => v === (this.config.targetPattern[i] ?? 0));
  }

  private bumpPin(col: number, audio: RetroAudio): void {
    const mod = this.config.maxLevel + 1;
    this.values[col] = ((this.values[col] ?? 0) + 1) % mod;
    if (this.config.coupleAdjacent) {
      if (col > 0) this.values[col - 1] = ((this.values[col - 1] ?? 0) + 1) % mod;
      if (col + 1 < this.config.pins) this.values[col + 1] = ((this.values[col + 1] ?? 0) + 1) % mod;
    }
    this.checkSolved();
    audio.playKeyClick();
  }

  public update(): void {
    // Turn-based alignment
  }

  public handleInput(
    input: InputState,
    clickCell: { col: number; row: number } | null,
    rect: PuzzleModalRect,
    audio: RetroAudio
  ): boolean {
    const pins = this.config.pins;
    const colW = 5;
    const totalW = pins * colW;
    const gx = rect.x + Math.floor((rect.w - totalW) / 2);

    if (clickCell) {
      const idx = Math.floor((clickCell.col - gx) / colW);
      if (idx >= 0 && idx < pins) {
        this.selectedCol = idx;
        this.bumpPin(idx, audio);
        return true;
      }
    }

    if (input.has('left')) {
      this.selectedCol = (this.selectedCol - 1 + pins) % pins;
      audio.playMenuMove();
      return true;
    }
    if (input.has('right')) {
      this.selectedCol = (this.selectedCol + 1) % pins;
      audio.playMenuMove();
      return true;
    }
    if (input.has('up') || input.has('confirm')) {
      this.bumpPin(this.selectedCol, audio);
      return true;
    }
    if (input.has('down')) {
      const mod = this.config.maxLevel + 1;
      this.values[this.selectedCol] = ((this.values[this.selectedCol] ?? 0) - 1 + mod) % mod;
      this.checkSolved();
      audio.playKeyClick();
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
    const pins = this.config.pins;
    const maxLvl = this.config.maxLevel;
    const colW = 5;
    const totalW = pins * colW;
    const gx = rect.x + Math.floor((rect.w - totalW) / 2);
    const topY = rect.y + 2;
    const botY = rect.y + rect.h - 4;

    for (let i = 0; i < pins; i++) {
      const px = gx + i * colW + 2;
      const target = this.config.targetPattern[i] ?? 0;
      const cur = this.values[i] ?? 0;
      const matched = cur === target;
      const sel = i === this.selectedCol;

      // Top target pin hanging down
      for (let h = 0; h <= target; h++) {
        buf.put(px, topY + h, h === target ? '╦' : '║', 14, 0);
      }

      // Bottom player pin rising up
      const col = matched ? 10 : sel ? 15 : 11;
      for (let h = 0; h <= cur; h++) {
        const py = botY - h;
        if (py > topY + maxLvl) {
          buf.put(px, py, h === cur ? '╩' : '║', col, sel ? 1 : 0);
        }
      }

      buf.put(px, botY + 1, sel ? '▲' : '·', sel ? 15 : 8, 0);
    }
  }

  public isSolved(): boolean {
    return this.solved;
  }

  public hint(): readonly PictogramId[] {
    return ['key', 'equals', 'unlock'];
  }
}
