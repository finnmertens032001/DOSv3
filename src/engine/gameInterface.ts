import type { RetroAudio } from './audio';
import type { Cp437FontKey } from './cp437Fonts';
import type { CharGrid } from './grid';
import type { InputState } from './input';
import type { TextModeSpec } from './textMode';

/**
 * Optional 256x240 RGBA framebuffer returned by framebuffer-mode games (e.g. NES).
 */
export interface FramebufferFrame {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
  phosphorTint: boolean;
  /** Optional 0..1 brightness spike fed to the CRT screen & bezel light sampler. */
  flash?: number;
  /** Optional multiplier on CRT bloom strength (e.g. 0.5 for crisp EGA games). */
  bloomScale?: number;
  /** Use nearest-neighbor texture sampling so low-res EGA pixels stay sharp. */
  crispPixels?: boolean;
}

export type DynamicFitMode = 'fit' | 'stretch';

/**
 * Arbitrary-size live canvas frame returned by dynamic-canvas modules (e.g. Flash Player).
 */
export interface DynamicCanvasFrame {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  fitMode: DynamicFitMode;
  phosphorTint?: boolean;
  /** Optional 0..1 brightness spike fed to the CRT screen & bezel light sampler. */
  flash?: number;
  /** Hide the host OS cursor over the CRT glass when drawing an in-canvas cursor. */
  hideCursor?: boolean;
  /** Screen-space scanline density when > 0 (e.g. 360) for moire-free scanlines at any resolution. */
  scanlineCount?: number;
}

/**
 * LAYER 2: GAME INTERFACE CONTRACT
 * Every game module exposes init(), update(input, dt), render(grid), exit().
 * A game may optionally implement getFramebuffer() for an RGBA pixel buffer
 * or getDynamicCanvas() for a variable-size live HTMLCanvasElement source.
 */
export interface GameContext {
  audio: RetroAudio;
  requestExitToLauncher: () => void;
  triggerPowerOn?: () => void;
  triggerPowerOff?: (onComplete: () => void) => void;
  clientToScreenUV?: (clientX: number, clientY: number) => { u: number; v: number } | null;
  requestTextMode?: (cols: number, rows: number, fontKey?: Cp437FontKey) => TextModeSpec | null;
  getAgingValue?: () => number;
}

export interface GameModule {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly available: boolean;

  init(ctx: GameContext): void;
  update(input: InputState, dt: number): void;
  render(grid: CharGrid): void;
  exit(): void;

  /**
   * When implemented and returning a non-null frame, the CRT shell displays
   * this RGBA framebuffer instead of the 80x25 character grid.
   */
  getFramebuffer?(): FramebufferFrame | null;

  /**
   * When implemented and returning a non-null frame, the CRT shell uploads
   * this variable-size canvas inside the 4:3 screen (preserving aspect ratio
   * when fitMode === 'fit' or filling 4:3 when fitMode === 'stretch').
   */
  getDynamicCanvas?(): DynamicCanvasFrame | null;

  /**
   * Optional hook if a game wants custom Esc handling (e.g. power-off animation).
   * Return true if the game is handling the exit transition itself.
   */
  onEscapePressed?(): boolean;
}
