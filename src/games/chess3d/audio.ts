import type { RetroAudio } from '../../engine/audio';

/**
 * ============================================================================
 * 3D CHESS — PC SPEAKER / ADLIB STYLE AUDIO ADAPTER
 * Routes all tones strictly through the single shared RetroAudio instance.
 * ============================================================================
 */

export class ChessAudio {
  private audio: RetroAudio | null = null;

  public bind(audio: RetroAudio): void {
    this.audio = audio;
  }

  public dispose(): void {
    this.audio = null;
  }

  public playCursor(): void {
    this.audio?.playTone(460, 0.018, 'square', 0.06, 520);
  }

  public playSelect(): void {
    this.audio?.playTone(620, 0.04, 'square', 0.1, 760);
  }

  public playDeselect(): void {
    this.audio?.playTone(420, 0.03, 'square', 0.08, 320);
  }

  public playMoveLand(): void {
    this.audio?.playTone(185, 0.045, 'triangle', 0.16, 95);
    this.audio?.playTone(280, 0.025, 'square', 0.07, 140, 0.012);
  }

  public playCapture(): void {
    this.audio?.playTone(240, 0.07, 'sawtooth', 0.17, 82);
    this.audio?.playTone(130, 0.09, 'square', 0.14, 58, 0.025);
  }

  public playCastle(): void {
    this.audio?.playTone(210, 0.04, 'triangle', 0.15, 110);
    this.audio?.playTone(260, 0.045, 'triangle', 0.15, 120, 0.085);
  }

  public playCheck(): void {
    this.audio?.playTone(740, 0.065, 'square', 0.13);
    this.audio?.playTone(987, 0.095, 'square', 0.13, undefined, 0.07);
  }

  public playPromote(): void {
    this.audio?.playTone(523, 0.055, 'square', 0.12);
    this.audio?.playTone(659, 0.055, 'square', 0.12, undefined, 0.06);
    this.audio?.playTone(784, 0.09, 'square', 0.13, undefined, 0.12);
  }

  public playBlocked(): void {
    this.audio?.playTone(145, 0.07, 'sawtooth', 0.12, 105);
  }

  public playMenuMove(): void {
    this.audio?.playMenuMove();
  }

  public playMenuSelect(): void {
    this.audio?.playMenuSelect();
  }

  public playVictory(): void {
    this.audio?.playVictory();
  }

  public playDefeat(): void {
    this.audio?.playDefeat();
  }
}
