import type { RetroAudio } from '../../engine/audio';
import { UNIVERSE_CONFIG } from './constants';

/**
 * ============================================================================
 * SECTION: 1989 DOS AUDIO SYNTHESIZER
 * Uses the single shared RetroAudio AudioContext and master GainNode for engine
 * hum (pitch rises with speed) plus crisp PC-speaker / AdLib-style beeps.
 * ============================================================================
 */

export class UniverseAudio {
  private retroAudio: RetroAudio | null = null;
  private humOsc: OscillatorNode | null = null;
  private humGain: GainNode | null = null;
  private humFilter: BiquadFilterNode | null = null;

  public get muted(): boolean {
    return !(this.retroAudio?.enabled ?? true);
  }

  public unlock(retroAudio?: RetroAudio): void {
    if (retroAudio) {
      this.retroAudio = retroAudio;
    }
    const audio = this.retroAudio;
    if (!audio) return;

    void audio.unlock('universe-sim').then((ctx) => {
      if (ctx) {
        this.ensureHumNodes(audio, ctx);
      }
    });

    const ctx = audio.getContext();
    if (ctx) {
      this.ensureHumNodes(audio, ctx);
    }
  }

  private ensureHumNodes(audio: RetroAudio, ctx: AudioContext): void {
    if (this.humOsc) return;
    try {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.value = 52;

      filter.type = 'lowpass';
      filter.frequency.value = 180;

      gain.gain.value = 0;

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(audio.getMasterGain() ?? ctx.destination);
      osc.start();

      this.humOsc = osc;
      this.humFilter = filter;
      this.humGain = gain;
    } catch {
      this.humOsc = null;
      this.humFilter = null;
      this.humGain = null;
    }
  }

  public updateEngineHum(speedMps: number, active: boolean): void {
    const audio = this.retroAudio;
    const ctx = audio?.getContext();
    if (!audio || !ctx) return;

    if (!this.humOsc) {
      this.ensureHumNodes(audio, ctx);
    }
    if (!this.humOsc || !this.humGain || !this.humFilter) return;

    if (ctx.state === 'suspended') {
      if (active && audio.enabled && speedMps > 0) {
        void audio.unlock('universe-hum');
      }
      this.humGain.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
      return;
    }

    const now = ctx.currentTime;
    if (!audio.enabled || !active || ctx.state !== 'running') {
      this.humGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    // Logarithmic speed curve across 1 m/s .. 10^19 m/s -> 46 Hz .. 185 Hz
    const norm = Math.min(1, Math.max(0, Math.log10(Math.max(1, speedMps)) / 19));
    const freq = 46 + norm * 138;
    // Compensate lightly for shared 0.3 masterGain while keeping hum subtle
    const gain = (0.008 + norm * 0.92) * UNIVERSE_CONFIG.engineHumMaxGain * 2.5;

    this.humOsc.frequency.setTargetAtTime(freq, now, 0.08);
    this.humFilter.frequency.setTargetAtTime(140 + norm * 260, now, 0.08);
    this.humGain.gain.setTargetAtTime(gain, now, 0.08);
  }

  public playBlip(
    freq = 880,
    duration = 0.045,
    type: OscillatorType = 'square',
    gainVal = 0.14
  ): void {
    this.retroAudio?.playTone(freq, duration, type, gainVal);
  }

  public playScanChirp(): void {
    this.retroAudio?.playTone(660, 0.04, 'square', 0.13);
    this.retroAudio?.playTone(990, 0.05, 'square', 0.13, undefined, 0.045);
  }

  public playWarpEngage(): void {
    this.retroAudio?.playTone(220, 0.26, 'triangle', 0.18, 880);
  }

  public playBlocked(): void {
    this.retroAudio?.playTone(190, 0.09, 'sawtooth', 0.15);
  }

  public dispose(): void {
    try {
      this.humOsc?.stop();
      this.humOsc?.disconnect();
      this.humFilter?.disconnect();
      this.humGain?.disconnect();
    } catch {
      // Ignore already stopped
    }
    this.humOsc = null;
    this.humGain = null;
    this.humFilter = null;
    this.retroAudio = null;
  }
}
