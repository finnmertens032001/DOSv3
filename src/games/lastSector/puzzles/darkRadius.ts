import type { RetroAudio } from '../../../engine/audio';
import type { InputState } from '../../../engine/input';
import type { TextCellBuffer } from '../../../engine/textMode';
import type { DarkRadiusConfig, LastSectorSaveData, PictogramId, PuzzleConfig } from '../types';
import type { PuzzleModalRect, PuzzleModule } from './types';

export class DarkRadiusPuzzle implements PuzzleModule {
  public id = 'darkRadius';
  private config!: DarkRadiusConfig;
  private cursorX = 4;
  private cursorY = 4;
  private litBeacons = new Set<string>();
  private solved = false;
  private boardW = 24;
  private boardH = 11;

  public init(config: PuzzleConfig, save: LastSectorSaveData): void {
    if (config.type !== 'darkRadius') {
      throw new Error(`Invalid config for DarkRadiusPuzzle: ${config.type}`);
    }
    this.config = config;
    this.id = config.puzzleId;
    this.litBeacons.clear();
    for (const b of config.beacons) {
      if (save.flags[b.flag]) this.litBeacons.add(b.id);
    }
    this.reset();
  }

  public reset(): void {
    this.cursorX = 2;
    this.cursorY = Math.floor(this.boardH / 2);
    this.litBeacons.clear();
    this.solved = false;
  }

  private checkBeacon(audio: RetroAudio, save: LastSectorSaveData): void {
    for (const b of this.config.beacons) {
      const bx = Math.max(1, Math.min(this.boardW - 2, b.x));
      const by = Math.max(1, Math.min(this.boardH - 2, b.y));
      if (Math.abs(this.cursorX - bx) <= 1 && Math.abs(this.cursorY - by) <= 1) {
        if (!this.litBeacons.has(b.id)) {
          this.litBeacons.add(b.id);
          save.flags[b.flag] = true;
          audio.playPickup();
        }
      }
    }
    this.solved = this.config.beacons.every((b) => this.litBeacons.has(b.id));
  }

  public update(): void {
    // Driven by cursor steps
  }

  public handleInput(
    input: InputState,
    clickCell: { col: number; row: number } | null,
    rect: PuzzleModalRect,
    audio: RetroAudio,
    save: LastSectorSaveData
  ): boolean {
    const bw = Math.min(rect.w - 4, this.boardW);
    const bh = Math.min(rect.h - 4, this.boardH);
    const ox = rect.x + Math.floor((rect.w - bw) / 2);
    const oy = rect.y + Math.floor((rect.h - bh) / 2);

    if (clickCell) {
      const tx = clickCell.col - ox;
      const ty = clickCell.row - oy;
      if (tx >= 0 && tx < bw && ty >= 0 && ty < bh) {
        this.cursorX = tx;
        this.cursorY = ty;
        this.checkBeacon(audio, save);
        audio.playStep();
        return true;
      }
    }

    let moved = false;
    if (input.has('left')) {
      this.cursorX = Math.max(0, this.cursorX - 1);
      moved = true;
    } else if (input.has('right')) {
      this.cursorX = Math.min(bw - 1, this.cursorX + 1);
      moved = true;
    } else if (input.has('up')) {
      this.cursorY = Math.max(0, this.cursorY - 1);
      moved = true;
    } else if (input.has('down')) {
      this.cursorY = Math.min(bh - 1, this.cursorY + 1);
      moved = true;
    }

    if (moved) {
      this.checkBeacon(audio, save);
      audio.playStep();
      return true;
    }
    if (input.has('confirm')) {
      this.checkBeacon(audio, save);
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
    const bw = Math.min(rect.w - 4, this.boardW);
    const bh = Math.min(rect.h - 4, this.boardH);
    const ox = rect.x + Math.floor((rect.w - bw) / 2);
    const oy = rect.y + Math.floor((rect.h - bh) / 2);
    const rx = Math.max(3, Math.min(8, this.config.radiusX));
    const ry = Math.max(2, Math.min(5, this.config.radiusY));

    // Flat space mask only (no shade chars!)
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const dx = (x - this.cursorX) / rx;
        const dy = (y - this.cursorY) / ry;
        if (dx * dx + dy * dy <= 1.0) {
          buf.put(ox + x, oy + y, '·', 8, 0);
        } else {
          buf.put(ox + x, oy + y, ' ', 0, 0);
        }
      }
    }

    for (const b of this.config.beacons) {
      const bx = Math.max(1, Math.min(bw - 2, b.x));
      const by = Math.max(1, Math.min(bh - 2, b.y));
      const lit = this.litBeacons.has(b.id);
      const dx = (bx - this.cursorX) / rx;
      const dy = (by - this.cursorY) / ry;
      if (lit || dx * dx + dy * dy <= 1.0) {
        buf.put(ox + bx, oy + by, lit ? '☼' : '♦', lit ? 10 : 14, 0);
      }
    }

    buf.put(ox + this.cursorX, oy + this.cursorY, '*', 14, 0);
  }

  public isSolved(): boolean {
    return this.solved;
  }

  public hint(): readonly PictogramId[] {
    return ['ember', 'eye', 'crt'];
  }
}
