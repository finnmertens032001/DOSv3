import type { GameContext, GameModule } from '../../engine/gameInterface';
import type { CharGrid } from '../../engine/grid';
import type { InputState } from '../../engine/input';
import { CryptOfEchoes2Core } from './engine';
import { renderCryptOfEchoes2 } from './renderer';

/**
 * ============================================================================
 * LAYER 3: GAME MODULE EXPORT ("CRYPT OF ECHOES II")
 * Registers as a separate READY cartridge next to the original Crypt of Echoes.
 * Uses only the shared 80x25 CharGrid and RetroAudio (respecting DOS Sound).
 * ============================================================================
 */
export class CryptOfEchoes2Game implements GameModule {
  public readonly id = 'crypt2';
  public readonly title = 'CRYPT OF ECHOES II';
  public readonly subtitle = 'THE DEEP RPG';
  public readonly available = true;

  public core = new CryptOfEchoes2Core();
  private ctx: GameContext | null = null;
  private pendingFlash: { intensity: number; rgb: [number, number, number] | null } | null = null;

  public init(ctx: GameContext): void {
    this.ctx = ctx;
    this.pendingFlash = null;
    this.core.setExitToDosCallback(() => this.ctx?.requestExitToLauncher());
    this.core.openTitle();
  }

  public onEscapePressed(): boolean {
    return this.core.handleEscapePressed();
  }

  public update(input: InputState, dt: number): void {
    this.core.update(input, dt);
    const { sounds, flash } = this.core.drainEffects();
    if (flash) {
      if (!this.pendingFlash || flash.intensity > this.pendingFlash.intensity) {
        this.pendingFlash = flash;
      }
    }
    if (this.ctx) {
      for (const s of sounds) {
        switch (s) {
          case 'step':
            this.ctx.audio.playStep();
            break;
          case 'turn':
            this.ctx.audio.playTurn();
            break;
          case 'blocked':
            this.ctx.audio.playBlocked();
            break;
          case 'door':
            this.ctx.audio.playDoorOpen();
            break;
          case 'pickup':
            this.ctx.audio.playPickup();
            break;
          case 'hit':
            this.ctx.audio.playHit();
            break;
          case 'hurt':
            this.ctx.audio.playHurt();
            break;
          case 'menuMove':
            this.ctx.audio.playMenuMove();
            break;
          case 'select':
            this.ctx.audio.playMenuSelect();
            break;
          case 'victory':
            this.ctx.audio.playVictory();
            break;
          case 'defeat':
            this.ctx.audio.playDefeat();
            break;
        }
      }
    }
  }

  public render(grid: CharGrid): void {
    if (this.pendingFlash) {
      grid.triggerFlash(this.pendingFlash.intensity, this.pendingFlash.rgb);
      this.pendingFlash = null;
    }
    renderCryptOfEchoes2(grid, this.core);
  }

  public exit(): void {
    if (this.core.screen !== 'title') {
      this.core.autosave(false);
    }
    this.core.setExitToDosCallback(undefined);
    this.ctx = null;
  }
}
