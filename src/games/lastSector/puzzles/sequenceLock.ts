import type { RetroAudio } from '../../../engine/audio';
import type { InputState } from '../../../engine/input';
import type { TextCellBuffer } from '../../../engine/textMode';
import type { PictogramId, PuzzleConfig, SequenceLockConfig } from '../types';
import type { PuzzleModalRect, PuzzleModule } from './types';

export class SequenceLockPuzzle implements PuzzleModule {
  public id = 'sequenceLock';
  private config!: SequenceLockConfig;
  private roundIdx = 0;
  private phase: 'show' | 'input' | 'pause' = 'show';
  private showStep = 0;
  private showTimer = 0;
  private litPad = -1;
  private inputStep = 0;
  private selectedPad = 0;
  private solved = false;
  private audioPending = false;

  public init(config: PuzzleConfig): void {
    if (config.type !== 'sequenceLock') {
      throw new Error(`Invalid config for SequenceLockPuzzle: ${config.type}`);
    }
    this.config = config;
    this.id = config.puzzleId;
    this.reset();
  }

  public reset(): void {
    this.roundIdx = 0;
    this.solved = false;
    this.startShowRound();
  }

  private startShowRound(): void {
    this.phase = 'show';
    this.showStep = 0;
    this.showTimer = 0.35;
    this.litPad = -1;
    this.inputStep = 0;
    this.audioPending = true;
  }

  public update(dt: number, audio: RetroAudio): void {
    if (this.solved) return;
    if (this.phase === 'show') {
      this.showTimer -= dt;
      if (this.showTimer <= 0) {
        const seq = this.config.rounds[this.roundIdx] ?? [];
        if (this.litPad >= 0) {
          this.litPad = -1;
          this.showStep++;
          this.showTimer = 0.22;
          if (this.showStep >= seq.length) {
            this.phase = 'input';
            this.inputStep = 0;
          }
        } else if (this.showStep < seq.length) {
          this.litPad = seq[this.showStep]!;
          this.showTimer = 0.42;
          if (this.audioPending || true) {
            audio.playTone(this.config.padFreqs[this.litPad] ?? 440, 0.18, 'square', 0.13);
            this.audioPending = false;
          }
        }
      }
    } else if (this.phase === 'pause') {
      this.showTimer -= dt;
      if (this.showTimer <= 0) {
        this.startShowRound();
      }
    }
  }

  private pressPad(padIdx: number, audio: RetroAudio): void {
    if (this.phase !== 'input' || this.solved) return;
    const seq = this.config.rounds[this.roundIdx] ?? [];
    this.litPad = padIdx;
    audio.playTone(this.config.padFreqs[padIdx] ?? 440, 0.14, 'square', 0.14);

    if (seq[this.inputStep] === padIdx) {
      this.inputStep++;
      if (this.inputStep >= seq.length) {
        this.roundIdx++;
        if (this.roundIdx >= this.config.rounds.length) {
          this.solved = true;
        } else {
          this.phase = 'pause';
          this.showTimer = 0.45;
          this.litPad = -1;
        }
      }
    } else {
      audio.playBlocked();
      this.phase = 'pause';
      this.showTimer = 0.6;
      this.litPad = -1;
    }
  }

  public handleInput(
    input: InputState,
    clickCell: { col: number; row: number } | null,
    rect: PuzzleModalRect,
    audio: RetroAudio
  ): boolean {
    const padCount = this.config.padCount;
    const padW = 9;
    const totalW = padCount * (padW + 2) - 2;
    const sx0 = rect.x + Math.floor((rect.w - totalW) / 2);
    const sy0 = rect.y + Math.floor((rect.h - 5) / 2);

    if (clickCell && clickCell.row >= sy0 && clickCell.row < sy0 + 5) {
      for (let i = 0; i < padCount; i++) {
        const px = sx0 + i * (padW + 2);
        if (clickCell.col >= px && clickCell.col < px + padW) {
          this.selectedPad = i;
          this.pressPad(i, audio);
          return true;
        }
      }
    }

    if (input.has('left')) {
      this.selectedPad = (this.selectedPad - 1 + padCount) % padCount;
      audio.playMenuMove();
      return true;
    }
    if (input.has('right')) {
      this.selectedPad = (this.selectedPad + 1) % padCount;
      audio.playMenuMove();
      return true;
    }
    if (input.has('confirm')) {
      this.pressPad(this.selectedPad, audio);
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
    const padCount = this.config.padCount;
    const padW = 9;
    const totalW = padCount * (padW + 2) - 2;
    const sx0 = rect.x + Math.floor((rect.w - totalW) / 2);
    const sy0 = rect.y + Math.floor((rect.h - 5) / 2);

    // Round dots at top
    const dotStr = this.config.rounds
      .map((_, i) => (i < this.roundIdx ? '■' : i === this.roundIdx ? '♦' : '·'))
      .join(' ');
    buf.textCentered(sy0 - 2, dotStr, 14, 0, rect.x, rect.w);

    for (let i = 0; i < padCount; i++) {
      const px = sx0 + i * (padW + 2);
      const isLit = this.litPad === i;
      const sel = i === this.selectedPad && this.phase === 'input';
      const col = this.config.padColors[i] ?? 15;
      const bg = isLit ? col : sel ? 1 : 0;
      const fg = isLit ? 0 : col;
      const sym = this.config.padSymbols[i] ?? String(i + 1);
      buf.box(px, sy0, padW, 5, { fg: sel ? 15 : col, bg, double: isLit || sel, fillChar: ' ' });
      buf.text(px + 4, sy0 + 2, sym, fg, bg);
    }

    const cue = this.phase === 'show' ? 'WATCH' : this.phase === 'input' ? 'REPEAT' : '...';
    buf.textCentered(sy0 + 6, cue, 11, 0, rect.x, rect.w);
  }

  public isSolved(): boolean {
    return this.solved;
  }

  public hint(): readonly PictogramId[] {
    return ['ear', 'eye', 'check'];
  }
}
