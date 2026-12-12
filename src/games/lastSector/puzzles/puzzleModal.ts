import type { RetroAudio } from '../../../engine/audio';
import type { InputState } from '../../../engine/input';
import type { TextCellBuffer, TextModeSpec } from '../../../engine/textMode';
import { renderPictogram } from '../pictograms';
import { computeHudLayout } from '../renderer';
import type { LastSectorSaveData, PictogramId, PuzzleConfig } from '../types';
import { DarkRadiusPuzzle } from './darkRadius';
import { GearTrainPuzzle } from './gearTrain';
import { PatternMatchPuzzle } from './patternMatch';
import { RotatePipesPuzzle } from './rotatePipes';
import { SequenceLockPuzzle } from './sequenceLock';
import { SlidingSortPuzzle } from './slidingSort';
import { TimingCrossingPuzzle } from './timingCrossing';
import type { PuzzleModalRect, PuzzleModule } from './types';

export function createPuzzleModule(config: PuzzleConfig): PuzzleModule {
  switch (config.type) {
    case 'rotatePipes':
      return new RotatePipesPuzzle();
    case 'gearTrain':
      return new GearTrainPuzzle();
    case 'slidingSort':
      return new SlidingSortPuzzle();
    case 'sequenceLock':
      return new SequenceLockPuzzle();
    case 'timingCrossing':
      return new TimingCrossingPuzzle();
    case 'patternMatch':
      return new PatternMatchPuzzle();
    case 'darkRadius':
      return new DarkRadiusPuzzle();
  }
}

export class PuzzleModalController {
  public activeConfig: PuzzleConfig | null = null;
  public activeModule: PuzzleModule | null = null;
  public showHintTimer = 0;
  public solvedDelayTimer = -1;
  private hintPictograms: readonly PictogramId[] | null = null;

  public isOpen(): boolean {
    return this.activeConfig !== null && this.activeModule !== null;
  }

  public open(config: PuzzleConfig, save: LastSectorSaveData): void {
    const mod = createPuzzleModule(config);
    mod.init(config, save);
    this.activeConfig = config;
    this.activeModule = mod;
    this.showHintTimer = 0;
    this.hintPictograms = null;
    this.solvedDelayTimer = -1;
  }

  public close(): void {
    this.activeConfig = null;
    this.activeModule = null;
    this.showHintTimer = 0;
    this.hintPictograms = null;
    this.solvedDelayTimer = -1;
  }

  public getModalRect(mode: TextModeSpec): PuzzleModalRect {
    const hud = computeHudLayout(mode);
    const mw = Math.min(mode.cols - 4, mode.cols >= 120 ? 72 : 64);
    const mh = Math.min(hud.viewportH - 2, hud.viewportH >= 30 ? 24 : 18);
    return {
      x: Math.floor((mode.cols - mw) / 2),
      y: Math.max(1, Math.floor((hud.viewportH - mh) / 2)),
      w: mw,
      h: mh,
    };
  }

  public update(
    dt: number,
    audio: RetroAudio,
    save: LastSectorSaveData,
    onSolved: (config: PuzzleConfig) => void
  ): void {
    if (!this.activeModule || !this.activeConfig) return;
    if (this.showHintTimer > 0) {
      this.showHintTimer = Math.max(0, this.showHintTimer - dt);
      if (this.showHintTimer === 0) this.hintPictograms = null;
    }

    this.activeModule.update(dt, audio, save);

    if (this.activeModule.isSolved()) {
      if (this.solvedDelayTimer < 0) {
        this.solvedDelayTimer = 0.45;
        audio.playVictory();
      } else {
        this.solvedDelayTimer -= dt;
        if (this.solvedDelayTimer <= 0) {
          const cfg = this.activeConfig;
          this.close();
          onSolved(cfg);
        }
      }
    }
  }

  public handleInput(
    input: InputState,
    clickCell: { col: number; row: number } | null,
    mode: TextModeSpec,
    audio: RetroAudio,
    save: LastSectorSaveData
  ): boolean {
    if (!this.activeModule || !this.activeConfig) return false;
    if (this.solvedDelayTimer >= 0) return true;

    if (input.has('cancel')) {
      this.close();
      audio.playTurn();
      return true;
    }

    if (input.wasCodeJustPressed('KeyH')) {
      this.hintPictograms = this.activeModule.hint();
      this.showHintTimer = 2.6;
      audio.playMenuMove();
      return true;
    }

    const rect = this.getModalRect(mode);
    if (clickCell) {
      // Clicking outside modal closes it cleanly
      if (
        clickCell.col < rect.x ||
        clickCell.col >= rect.x + rect.w ||
        clickCell.row < rect.y ||
        clickCell.row >= rect.y + rect.h
      ) {
        this.close();
        audio.playTurn();
        return true;
      }
    }

    return this.activeModule.handleInput(input, clickCell, rect, audio, save);
  }

  public render(buf: TextCellBuffer, save: LastSectorSaveData): void {
    if (!this.activeModule || !this.activeConfig) return;
    const rect = this.getModalRect(buf.mode);
    const solved = this.activeModule.isSolved();

    buf.box(rect.x, rect.y, rect.w, rect.h, {
      fg: solved ? 10 : 14,
      bg: 0,
      double: true,
      fillChar: ' ',
    });
    renderPictogram(buf, this.activeConfig.titleIcon, rect.x + 2, rect.y + 1, 0);

    this.activeModule.render(buf, rect, save);

    const footer = solved
      ? '[OK]'
      : '[ARROWS/CLICK] ACT  [R] RESET  [H] HINT  [ESC] BACK';
    buf.textCentered(rect.y + rect.h - 2, footer.slice(0, rect.w - 4), solved ? 10 : 7, 0, rect.x, rect.w);

    if (this.hintPictograms && this.hintPictograms.length > 0) {
      const bw = this.hintPictograms.length * 6 + 3;
      const bx = rect.x + rect.w - bw - 2;
      const by = rect.y + 1;
      buf.box(bx, by, bw, 5, { fg: 14, bg: 0, fillChar: ' ' });
      this.hintPictograms.forEach((p, idx) => {
        renderPictogram(buf, p, bx + 2 + idx * 6, by + 1, 0);
      });
    }
  }
}
