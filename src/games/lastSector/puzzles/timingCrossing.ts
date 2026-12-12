import type { RetroAudio } from '../../../engine/audio';
import type { InputState } from '../../../engine/input';
import type { TextCellBuffer } from '../../../engine/textMode';
import type { LastSectorSaveData, PictogramId, PuzzleConfig, TimingCrossingConfig } from '../types';
import type { PuzzleModalRect, PuzzleModule } from './types';

export class TimingCrossingPuzzle implements PuzzleModule {
  public id = 'timingCrossing';
  private config!: TimingCrossingConfig;
  private tick = 0;
  private accum = 0;
  private nibLane = -1; // -1 = start platform, lanes.length = goal platform
  private solved = false;
  private bumpFlash = 0;

  public init(config: PuzzleConfig): void {
    if (config.type !== 'timingCrossing') {
      throw new Error(`Invalid config for TimingCrossingPuzzle: ${config.type}`);
    }
    this.config = config;
    this.id = config.puzzleId;
    this.reset();
  }

  public reset(): void {
    this.tick = 0;
    this.accum = 0;
    this.nibLane = -1;
    this.solved = false;
    this.bumpFlash = 0;
  }

  public isLaneSafeAtTick(laneIdx: number, tickVal: number, save: LastSectorSaveData): boolean {
    const lane = this.config.lanes[laneIdx];
    if (!lane) return true;
    if (lane.type === 'safe') return true;
    if (lane.safeWhenFlag && save.flags[lane.safeWhenFlag]) return true;
    const len = Math.max(1, lane.cycleLength);
    const phase = ((tickVal + lane.phaseOffset) % len + len) % len;
    return phase >= lane.safeStart && phase < lane.safeEnd;
  }

  public update(dt: number, audio: RetroAudio, save: LastSectorSaveData): void {
    if (this.bumpFlash > 0) this.bumpFlash = Math.max(0, this.bumpFlash - dt);
    if (this.solved) return;
    this.accum += dt;
    while (this.accum >= 0.16) {
      this.accum -= 0.16;
      this.tick++;
      // If standing inside a hazard lane when it flips unsafe, knock back to start
      if (
        this.nibLane >= 0 &&
        this.nibLane < this.config.lanes.length &&
        !this.isLaneSafeAtTick(this.nibLane, this.tick, save)
      ) {
        this.nibLane = -1;
        this.bumpFlash = 0.28;
        audio.playHurt();
      }
    }
  }

  public stepForward(audio: RetroAudio, save: LastSectorSaveData): void {
    if (this.solved) return;
    const next = this.nibLane + 1;
    if (next >= this.config.lanes.length) {
      this.nibLane = this.config.lanes.length;
      this.solved = true;
      return;
    }
    if (!this.isLaneSafeAtTick(next, this.tick, save)) {
      this.nibLane = -1;
      this.bumpFlash = 0.28;
      audio.playBlocked();
      return;
    }
    this.nibLane = next;
    audio.playStep();
  }

  public stepBack(audio: RetroAudio): void {
    if (this.solved) return;
    if (this.nibLane > -1) {
      this.nibLane--;
      audio.playStep();
    }
  }

  public handleInput(
    input: InputState,
    clickCell: { col: number; row: number } | null,
    rect: PuzzleModalRect,
    audio: RetroAudio,
    save: LastSectorSaveData
  ): boolean {
    if (clickCell) {
      const lanesCount = this.config.lanes.length;
      const laneW = Math.min(rect.w - 6, this.config.width);
      const sx = rect.x + Math.floor((rect.w - laneW) / 2);
      const nibCol = sx + 4 + Math.floor(((this.nibLane + 1) / (lanesCount + 1)) * (laneW - 8));
      if (clickCell.col >= nibCol) {
        this.stepForward(audio, save);
      } else {
        this.stepBack(audio);
      }
      return true;
    }

    if (input.has('right') || input.has('confirm') || input.has('up')) {
      this.stepForward(audio, save);
      return true;
    }
    if (input.has('left') || input.has('down')) {
      this.stepBack(audio);
      return true;
    }
    if (input.wasCodeJustPressed('KeyR')) {
      this.reset();
      audio.playTurn();
      return true;
    }
    return false;
  }

  public render(buf: TextCellBuffer, rect: PuzzleModalRect, save: LastSectorSaveData): void {
    const laneW = Math.min(rect.w - 6, this.config.width);
    const sx = rect.x + Math.floor((rect.w - laneW) / 2);
    const laneCount = this.config.lanes.length;
    const laneH = Math.max(4, Math.min(9, rect.h - 6));
    const sy = rect.y + Math.floor((rect.h - laneH) / 2);
    const stepW = Math.max(4, Math.floor((laneW - 8) / (laneCount + 1)));

    // Start ledge
    buf.fill(sx, sy, 4, laneH, '█', 7, 0);
    // Goal ledge
    buf.fill(sx + laneW - 4, sy, 4, laneH, '█', 10, 0);
    buf.put(sx + laneW - 2, sy + 1, '►', 14, 0);

    for (let i = 0; i < laneCount; i++) {
      const lane = this.config.lanes[i]!;
      const lx = sx + 4 + i * stepW;
      const safe = this.isLaneSafeAtTick(i, this.tick, save);
      const jammed = Boolean(lane.safeWhenFlag && save.flags[lane.safeWhenFlag]);
      const col = jammed ? 10 : lane.type === 'safe' ? 7 : safe ? 11 : 12;
      const glyph = safe ? lane.glyphSafe : lane.glyphDanger;

      for (let r = 0; r < laneH; r++) {
        for (let c = 0; c < stepW; c++) {
          buf.put(lx + c, sy + r, r === Math.floor(laneH / 2) ? '═' : glyph, col, 0);
        }
      }
      // Timing meter indicator above lane
      const meterChar = jammed ? '■' : lane.type === 'safe' ? '─' : safe ? 'O' : 'X';
      buf.put(lx + Math.floor(stepW / 2), sy - 1, meterChar, col, 0);
    }

    // Draw Nib
    const nibX =
      this.nibLane < 0
        ? sx + 1
        : this.nibLane >= laneCount
          ? sx + laneW - 3
          : sx + 4 + this.nibLane * stepW + Math.floor(stepW / 2) - 1;
    const nibY = sy + Math.floor(laneH / 2) - 1;
    const nibCol = this.bumpFlash > 0 ? 12 : 14;
    buf.text(nibX, nibY, '.o.', 15, 0);
    buf.text(nibX, nibY + 1, '/|\\', nibCol, 0);
  }

  public isSolved(): boolean {
    return this.solved;
  }

  public hint(): readonly PictogramId[] {
    return ['clock', 'fan', 'arrow_right'];
  }
}
