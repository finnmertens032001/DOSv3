import { VGA_FB_HEIGHT_400, VGA_FB_WIDTH_640 } from '../../engine/dosFont';
import type { FramebufferFrame, GameContext, GameModule } from '../../engine/gameInterface';
import type { CharGrid } from '../../engine/grid';
import type { InputState } from '../../engine/input';
import { ASCII_AQUARIUM_TITLE } from './data';
import { AquariumCore, type AquariumAudioEvents } from './engine';
import { AquariumVgaBuffer, renderAquarium } from './renderer';

/**
 * ============================================================================
 * ASCII AQUARIUM — GAME MODULE WRAPPER
 * Implements GameModule (80x25 text mode via shared DOS font 640x400 crisp FB
 * + CharGrid mirror + shared RetroAudio PC speaker SFX + CRT brightness feed).
 * ============================================================================
 */

export class AsciiAquariumGame implements GameModule {
  public readonly id = 'aquarium';
  public readonly title = ASCII_AQUARIUM_TITLE;
  public readonly subtitle = 'VIRTUAL PET TANK';
  public readonly available = true;

  public core!: AquariumCore;
  private vgaBuf = new AquariumVgaBuffer();
  private ctx: GameContext | null = null;
  private pasteListener: ((e: ClipboardEvent) => void) | null = null;

  public init(ctx: GameContext): void {
    this.ctx = ctx;

    const audioEvents: AquariumAudioEvents = {
      playBubbleBlip: () => {
        if (!this.core?.save.soundEnabled) return;
        ctx.audio.playTone(680 + Math.random() * 240, 0.032, 'sine', 0.055, 1180);
      },
      playFeedPlip: () => {
        if (!this.core?.save.soundEnabled) return;
        ctx.audio.playTone(540, 0.035, 'square', 0.09, 780);
        ctx.audio.playTone(660, 0.035, 'square', 0.09, 940, 0.055);
      },
      playCoinJingle: () => {
        if (!this.core?.save.soundEnabled) return;
        ctx.audio.playTone(988, 0.055, 'square', 0.11);
        ctx.audio.playTone(1319, 0.11, 'square', 0.11, undefined, 0.06);
      },
      playHungryTune: () => {
        if (!this.core?.save.soundEnabled) return;
        ctx.audio.playTone(392, 0.12, 'square', 0.09);
        ctx.audio.playTone(294, 0.18, 'square', 0.09, undefined, 0.14);
      },
      playTapThump: () => {
        if (!this.core?.save.soundEnabled) return;
        ctx.audio.playTone(130, 0.08, 'triangle', 0.18, 48);
      },
      playPurchaseBeep: () => {
        if (!this.core?.save.soundEnabled) return;
        ctx.audio.playTone(523, 0.05, 'square', 0.11);
        ctx.audio.playTone(784, 0.08, 'square', 0.11, undefined, 0.055);
      },
      playCleanSweep: () => {
        if (!this.core?.save.soundEnabled) return;
        ctx.audio.playTone(340, 0.09, 'triangle', 0.1, 880);
      },
      playMenuMove: () => {
        if (!this.core?.save.soundEnabled) return;
        ctx.audio.playMenuMove();
      },
      playMenuSelect: () => {
        if (!this.core?.save.soundEnabled) return;
        ctx.audio.playMenuSelect();
      },
      playBlocked: () => {
        if (!this.core?.save.soundEnabled) return;
        ctx.audio.playBlocked();
      },
    };

    this.core = new AquariumCore(audioEvents);
    this.core.exitRequestedCallback = () => ctx.requestExitToLauncher();

    if (typeof window !== 'undefined') {
      this.pasteListener = (e: ClipboardEvent) => {
        const text = e.clipboardData?.getData('text');
        if (text) {
          this.core.applyPastedSaveText(text);
        }
      };
      window.addEventListener('paste', this.pasteListener);
    }
  }

  public update(input: InputState, dt: number): void {
    this.core.update(input, dt);
  }

  public render(grid: CharGrid): void {
    renderAquarium(this.vgaBuf, grid, this.core, !(this.ctx?.audio.enabled ?? true));
  }

  public getFramebuffer(): FramebufferFrame {
    renderAquarium(this.vgaBuf, undefined, this.core, !(this.ctx?.audio.enabled ?? true));
    const flash = this.core.tapFlashTicks > 0 ? this.core.tapFlashTicks * 0.14 : 0;
    return {
      width: VGA_FB_WIDTH_640,
      height: VGA_FB_HEIGHT_400,
      data: this.vgaBuf.pixels,
      phosphorTint: false,
      bloomScale: 0.72,
      crispPixels: true,
      flash,
    };
  }

  public onEscapePressed(): boolean {
    return this.core.onEscapePressed();
  }

  public exit(): void {
    if (this.pasteListener && typeof window !== 'undefined') {
      window.removeEventListener('paste', this.pasteListener);
      this.pasteListener = null;
    }
    this.core?.persistSave();
    this.ctx = null;
  }
}
