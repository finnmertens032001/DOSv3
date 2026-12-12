import { CRT_CONFIG } from '../config';

export const DEFAULT_MASTER_VOLUME = 0.3;

/**
 * LAYER 2: SHARED PROCEDURAL WEBAUDIO MANAGER
 * Owns the SINGLE AudioContext and master GainNode used across the entire app
 * (boot sequence, launcher, Crypt of Echoes, NES Player, and Universe Sim 1989).
 */
export class RetroAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private resumePromise: Promise<AudioContext | null> | null = null;
  private firstGestureLogged = false;
  private postResumeLogged = false;
  private listenersAttached = false;

  public enabled = CRT_CONFIG.soundEnabledByDefault;
  public masterVolume = DEFAULT_MASTER_VOLUME;

  private getAudioContextConstructor(): typeof AudioContext | null {
    if (typeof window === 'undefined') return null;
    return (
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
      null
    );
  }

  public hasAudioSupport(): boolean {
    return this.getAudioContextConstructor() !== null;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === 'closed') {
        this.ctx = null;
        this.masterGain = null;
      } else {
        return this.ctx;
      }
    }

    const AudioCtx = this.getAudioContextConstructor();
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      const vol = this.enabled ? this.masterVolume : 0;
      if (typeof master.gain.setValueAtTime === 'function') {
        master.gain.setValueAtTime(vol, ctx.currentTime);
      } else {
        master.gain.value = vol;
      }
      master.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      return ctx;
    } catch {
      this.ctx = null;
      this.masterGain = null;
      return null;
    }
  }

  private syncMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.enabled ? this.masterVolume : 0;
    if (typeof this.masterGain.gain.setValueAtTime === 'function') {
      this.masterGain.gain.setValueAtTime(target, this.ctx.currentTime);
    } else {
      this.masterGain.gain.value = target;
    }
  }

  /**
   * Initializes the shared AudioContext eagerly at startup and logs its initial state.
   */
  public initOnStartup(): AudioContext | null {
    const ctx = this.ensureContext();
    console.log('[Audio] startup audioContext.state:', ctx ? ctx.state : 'unavailable');
    return ctx;
  }

  public getContext(): AudioContext | null {
    return this.ensureContext();
  }

  public getMasterGain(): GainNode | null {
    this.ensureContext();
    return this.masterGain;
  }

  public getState(): AudioContextState | 'unavailable' {
    return this.ctx ? this.ctx.state : 'unavailable';
  }

  public isRunning(): boolean {
    return this.ctx?.state === 'running';
  }

  /**
   * Resumes the shared AudioContext and awaits completion before playing audio.
   */
  public async unlock(reason = 'gesture'): Promise<AudioContext | null> {
    const ctx = this.ensureContext();
    if (!ctx) return null;

    this.syncMasterGain();

    if (ctx.state === 'running') {
      if (this.firstGestureLogged && !this.postResumeLogged) {
        this.postResumeLogged = true;
        console.log('[Audio] after resume audioContext.state:', ctx.state);
      }
      return ctx;
    }

    if (ctx.state === 'suspended') {
      if (!this.resumePromise) {
        this.resumePromise = ctx
          .resume()
          .then(() => {
            this.syncMasterGain();
            if (!this.postResumeLogged) {
              this.postResumeLogged = true;
              console.log('[Audio] after resume audioContext.state:', ctx.state);
            }
            if (ctx.state !== 'running') {
              console.warn(`[Audio] AudioContext remained "${ctx.state}" after resume (${reason}).`);
            }
            return ctx;
          })
          .catch((err) => {
            console.warn('[Audio] AudioContext.resume() failed:', err);
            return ctx;
          })
          .finally(() => {
            this.resumePromise = null;
          });
      }
      return this.resumePromise;
    }

    return ctx;
  }

  private handlePageGesture = (e: Event): void => {
    const ctx = this.ensureContext();
    if (!this.firstGestureLogged) {
      this.firstGestureLogged = true;
      console.log(
        `[Audio] first ${e.type} audioContext.state:`,
        ctx ? ctx.state : 'unavailable'
      );
    }

    void this.unlock(e.type).then((resumed) => {
      if (resumed?.state === 'running' && this.listenersAttached) {
        this.detachUnlockListeners();
      }
    });
  };

  /**
   * Attaches global page listeners for keydown, click, and touchstart so any user
   * interaction unlocks the shared AudioContext.
   */
  public attachUnlockListeners(): () => void {
    if (typeof window === 'undefined' || this.listenersAttached) {
      return () => {};
    }
    this.listenersAttached = true;
    window.addEventListener('keydown', this.handlePageGesture, { capture: true, passive: true });
    window.addEventListener('click', this.handlePageGesture, { capture: true, passive: true });
    window.addEventListener('touchstart', this.handlePageGesture, { capture: true, passive: true });
    return () => this.detachUnlockListeners();
  }

  public detachUnlockListeners(): void {
    if (typeof window === 'undefined' || !this.listenersAttached) return;
    this.listenersAttached = false;
    window.removeEventListener('keydown', this.handlePageGesture, { capture: true });
    window.removeEventListener('click', this.handlePageGesture, { capture: true });
    window.removeEventListener('touchstart', this.handlePageGesture, { capture: true });
  }

  public setMuted(muted: boolean): void {
    this.enabled = !muted;
    this.syncMasterGain();
  }

  public toggle(): boolean {
    this.enabled = !this.enabled;
    this.syncMasterGain();
    if (this.enabled) {
      void this.unlock('mute-toggle').then((ctx) => {
        if (ctx?.state === 'running' && this.enabled) {
          this.playMenuMove();
        }
      });
    }
    return this.enabled;
  }

  private scheduleTone(
    ctx: AudioContext,
    freq: number,
    duration: number,
    type: OscillatorType,
    gainPeak: number,
    freqEnd?: number,
    delay = 0
  ): void {
    if (!this.enabled) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + duration);
    }

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(gainPeak, t0 + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc.connect(gain);
    gain.connect(this.masterGain ?? ctx.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.01);
  }

  public playTone(
    freq: number,
    duration: number,
    type: OscillatorType = 'square',
    gainPeak = 0.14,
    freqEnd?: number,
    delay = 0
  ): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      void this.unlock('sound-play').then((resumed) => {
        if (resumed && resumed.state === 'running' && this.enabled) {
          this.scheduleTone(resumed, freq, duration, type, gainPeak, freqEnd, delay);
        }
      });
      return;
    }

    if (ctx.state !== 'running') return;
    this.scheduleTone(ctx, freq, duration, type, gainPeak, freqEnd, delay);
  }

  private tone(
    freq: number,
    duration: number,
    type: OscillatorType = 'square',
    gainPeak = 0.14,
    freqEnd?: number,
    delay = 0
  ): void {
    this.playTone(freq, duration, type, gainPeak, freqEnd, delay);
  }

  public playMemTick(): void {
    this.tone(1320, 0.014, 'square', 0.09, 880);
  }

  public playBootBeep(): void {
    this.tone(880, 0.12, 'square', 0.18);
  }

  public playKeyClick(): void {
    this.tone(240 + Math.random() * 40, 0.02, 'triangle', 0.11, 90);
  }

  public playMenuMove(): void {
    this.tone(520, 0.032, 'square', 0.12, 620);
  }

  public playMenuSelect(): void {
    this.tone(440, 0.06, 'square', 0.15);
    this.tone(660, 0.08, 'square', 0.15, undefined, 0.06);
  }

  public playBlocked(): void {
    this.tone(150, 0.08, 'sawtooth', 0.15, 110);
  }

  public playStep(): void {
    this.tone(120 + Math.random() * 18, 0.035, 'triangle', 0.13, 65);
  }

  public playTurn(): void {
    this.tone(190, 0.025, 'sine', 0.09, 140);
  }

  public playDoorOpen(): void {
    this.tone(220, 0.08, 'square', 0.15, 330);
    this.tone(330, 0.12, 'square', 0.14, 440, 0.08);
  }

  public playPickup(): void {
    this.tone(523, 0.06, 'square', 0.15);
    this.tone(659, 0.06, 'square', 0.15, undefined, 0.06);
    this.tone(784, 0.10, 'square', 0.15, undefined, 0.12);
  }

  public playHit(): void {
    this.tone(310, 0.07, 'sawtooth', 0.2, 110);
    this.tone(190, 0.06, 'square', 0.14, 75, 0.02);
  }

  public playHurt(): void {
    this.tone(180, 0.12, 'sawtooth', 0.22, 70);
  }

  public playVictory(): void {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, idx) => {
      this.tone(n, idx === 3 ? 0.28 : 0.09, 'square', 0.15, undefined, idx * 0.09);
    });
  }

  public playDefeat(): void {
    const notes = [330, 294, 262, 196];
    notes.forEach((n, idx) => {
      this.tone(n, idx === 3 ? 0.34 : 0.12, 'sawtooth', 0.15, undefined, idx * 0.12);
    });
  }

  private flybackOsc: OscillatorNode | null = null;
  private humOsc: OscillatorNode | null = null;
  private flybackGain: GainNode | null = null;
  private humGain: GainNode | null = null;

  public playOsdBlip(): void {
    this.tone(980, 0.018, 'square', 0.06, 1180);
  }

  public playModeRelayClick(): void {
    this.tone(190, 0.022, 'triangle', 0.14, 70);
  }

  public playDegaussThunk(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;
    const t0 = ctx.currentTime;

    // Heavy magnetic coil "THUNK"
    const thumpOsc = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thumpOsc.type = 'triangle';
    thumpOsc.frequency.setValueAtTime(118, t0);
    thumpOsc.frequency.exponentialRampToValueAtTime(34, t0 + 0.16);
    thumpGain.gain.setValueAtTime(0.001, t0);
    thumpGain.gain.linearRampToValueAtTime(0.45, t0 + 0.008);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.28);
    thumpOsc.connect(thumpGain);
    thumpGain.connect(this.masterGain ?? ctx.destination);
    thumpOsc.start(t0);
    thumpOsc.stop(t0 + 0.30);

    // Decaying 60Hz + 120Hz degaussing coil hum over ~1.4s
    const coilOsc = ctx.createOscillator();
    const coilGain = ctx.createGain();
    coilOsc.type = 'sawtooth';
    coilOsc.frequency.setValueAtTime(60, t0);
    coilGain.gain.setValueAtTime(0.001, t0);
    coilGain.gain.linearRampToValueAtTime(0.12, t0 + 0.02);
    coilGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.35);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(260, t0);

    coilOsc.connect(lp);
    lp.connect(coilGain);
    coilGain.connect(this.masterGain ?? ctx.destination);
    coilOsc.start(t0);
    coilOsc.stop(t0 + 1.40);
  }

  public playStaticCrackle(): void {
    this.tone(2400 + Math.random() * 1400, 0.012, 'sawtooth', 0.045, 700);
  }

  public updateFlybackHum(level01: number, poweredOn: boolean): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;

    const active = poweredOn && this.enabled && level01 > 0.01;
    if (active && (!this.flybackOsc || !this.humOsc)) {
      try {
        const fbOsc = ctx.createOscillator();
        const fbGain = ctx.createGain();
        fbOsc.type = 'sine';
        fbOsc.frequency.setValueAtTime(15625, ctx.currentTime);
        fbGain.gain.setValueAtTime(0, ctx.currentTime);
        fbOsc.connect(fbGain);
        fbGain.connect(this.masterGain ?? ctx.destination);
        fbOsc.start();

        const hOsc = ctx.createOscillator();
        const hGain = ctx.createGain();
        hOsc.type = 'sine';
        hOsc.frequency.setValueAtTime(60, ctx.currentTime);
        hGain.gain.setValueAtTime(0, ctx.currentTime);
        hOsc.connect(hGain);
        hGain.connect(this.masterGain ?? ctx.destination);
        hOsc.start();

        this.flybackOsc = fbOsc;
        this.flybackGain = fbGain;
        this.humOsc = hOsc;
        this.humGain = hGain;
      } catch {
        return;
      }
    }

    if (this.flybackGain && this.humGain) {
      const targetFb = active ? level01 * 0.014 : 0;
      const targetHum = active ? level01 * 0.022 : 0;
      this.flybackGain.gain.setTargetAtTime(targetFb, ctx.currentTime, 0.06);
      this.humGain.gain.setTargetAtTime(targetHum, ctx.currentTime, 0.06);
    }
  }

  public dispose(): void {
    this.detachUnlockListeners();
    try {
      this.flybackOsc?.stop();
      this.humOsc?.stop();
      this.flybackGain?.disconnect();
      this.humGain?.disconnect();
      this.masterGain?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    this.flybackOsc = null;
    this.humOsc = null;
    this.flybackGain = null;
    this.humGain = null;
    this.masterGain = null;
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
