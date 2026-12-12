import type { RetroAudio } from '../../../engine/audio';
import type { InputState } from '../../../engine/input';
import type { TextCellBuffer } from '../../../engine/textMode';
import type { LastSectorSaveData, PictogramId, PuzzleConfig } from '../types';

export interface PuzzleModalRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PuzzleModule {
  readonly id: string;
  init(config: PuzzleConfig, save: LastSectorSaveData): void;
  update(dt: number, audio: RetroAudio, save: LastSectorSaveData): void;
  render(buf: TextCellBuffer, rect: PuzzleModalRect, save: LastSectorSaveData): void;
  handleInput(
    input: InputState,
    clickCell: { col: number; row: number } | null,
    rect: PuzzleModalRect,
    audio: RetroAudio,
    save: LastSectorSaveData
  ): boolean;
  isSolved(): boolean;
  reset(): void;
  hint(): readonly PictogramId[];
}
