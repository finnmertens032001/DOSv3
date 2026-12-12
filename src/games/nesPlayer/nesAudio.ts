import type { RetroAudio } from '../../engine/audio';

/**
 * WebAudio ring-buffer sink for jsnes audio samples.
 * Connects to the single shared AudioContext and master GainNode owned by RetroAudio.
 * Prefers an inline Blob AudioWorkletProcessor (zero external assets),
 * with a ScriptProcessorNode fallback for older environments.
 */

const WORKLET_CODE = /* js */ `
class NesRingAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.cap = 8192;
    this.left = new Float32Array(this.cap);
    this.right = new Float32Array(this.cap);
    this.readIdx = 0;
    this.writeIdx = 0;
    this.count = 0;
    this.muted = false;

    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;
      if (msg.type === 'mute') {
        this.muted = !!msg.muted;
        return;
      }
      if (msg.type === 'clear') {
        this.readIdx = 0;
        this.writeIdx = 0;
        this.count = 0;
        return;
      }
      if (msg.type === 'samples') {
        const l = msg.left;
        const r = msg.right;
        const n = l.length;
        for (let i = 0; i < n; i++) {
          if (this.count >= this.cap) {
            this.readIdx = (this.readIdx + 1) & (this.cap - 1);
            this.count--;
          }
          this.left[this.writeIdx] = l[i];
          this.right[this.writeIdx] = r[i];
          this.writeIdx = (this.writeIdx + 1) & (this.cap - 1);
          this.count++;
        }
      }
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const outL = out[0];
    const outR = out[1] || out[0];
    const len = outL.length;

    for (let i = 0; i < len; i++) {
      if (this.count > 0) {
        const sL = this.left[this.readIdx];
        const sR = this.right[this.readIdx];
        this.readIdx = (this.readIdx + 1) & (this.cap - 1);
        this.count--;
        outL[i] = this.muted ? 0 : sL;
        outR[i] = this.muted ? 0 : sR;
      } else {
        outL[i] = 0;
        outR[i] = 0;
      }
    }
    return true;
  }
}
registerProcessor('nes-ring-audio', NesRingAudioProcessor);
`;

export class NesAudioSink {
  public sampleRate = 48000;
  public muted = false;

  private retroAudio: RetroAudio | null = null;
  private attachedCtx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private blobUrl: string | null = null;

  // Staging buffer flushed once per NES frame to minimize postMessage overhead
  private stageL = new Float32Array(2048);
  private stageR = new Float32Array(2048);
  private stageLen = 0;

  // Fallback ScriptProcessor ring buffer
  private fbCap = 8192;
  private fbL = new Float32Array(8192);
  private fbR = new Float32Array(8192);
  private fbRead = 0;
  private fbWrite = 0;
  private fbCount = 0;

  public async init(retroAudio?: RetroAudio): Promise<void> {
    if (!retroAudio) return;
    this.retroAudio = retroAudio;

    const ctx = await retroAudio.unlock('nes-player-init');
    if (!ctx) {
      if (typeof window !== 'undefined' && retroAudio.hasAudioSupport()) {
        console.warn('[NES Audio] Shared AudioContext is unavailable.');
      }
      return;
    }

    if (ctx.state !== 'running') {
      console.warn(
        `[NES Audio] Shared AudioContext state is "${ctx.state}" (expected "running").`
      );
    }

    this.sampleRate = ctx.sampleRate || 48000;
    const masterDest: AudioNode = retroAudio.getMasterGain() ?? ctx.destination;

    if (this.attachedCtx === ctx && (this.workletNode || this.scriptNode)) {
      return;
    }

    // Disconnect stale nodes if context was recreated
    this.disconnectNodes();
    this.attachedCtx = ctx;

    if (
      ctx.audioWorklet &&
      typeof Blob !== 'undefined' &&
      typeof URL.createObjectURL === 'function'
    ) {
      try {
        const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
        this.blobUrl = URL.createObjectURL(blob);
        await ctx.audioWorklet.addModule(this.blobUrl);
        if (this.attachedCtx !== ctx) return;
        this.workletNode = new AudioWorkletNode(ctx, 'nes-ring-audio', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        this.workletNode.connect(masterDest);
        this.workletNode.port.postMessage({ type: 'mute', muted: this.muted });
        return;
      } catch {
        // Fall through to ScriptProcessorNode fallback
      }
    }

    if (typeof ctx.createScriptProcessor === 'function') {
      this.scriptNode = ctx.createScriptProcessor(1024, 0, 2);
      this.scriptNode.onaudioprocess = (ev) => {
        const outL = ev.outputBuffer.getChannelData(0);
        const outR = ev.outputBuffer.getChannelData(1);
        for (let i = 0; i < outL.length; i++) {
          if (this.fbCount > 0) {
            const l = this.fbL[this.fbRead];
            const r = this.fbR[this.fbRead];
            this.fbRead = (this.fbRead + 1) & (this.fbCap - 1);
            this.fbCount--;
            outL[i] = this.muted ? 0 : l;
            outR[i] = this.muted ? 0 : r;
          } else {
            outL[i] = 0;
            outR[i] = 0;
          }
        }
      };
      this.scriptNode.connect(masterDest);
    }
  }

  public unlock(): void {
    void this.retroAudio?.unlock('nes-interaction');
  }

  public pushSample = (left: number, right: number): void => {
    if (this.stageLen >= this.stageL.length) return;
    this.stageL[this.stageLen] = left;
    this.stageR[this.stageLen] = right;
    this.stageLen++;
  };

  public flush(): void {
    if (this.stageLen === 0) return;

    const ctx = this.retroAudio?.getContext() ?? this.attachedCtx;
    if (ctx && ctx.state === 'suspended') {
      void this.retroAudio?.unlock('nes-flush');
    }

    if (this.workletNode) {
      const left = this.stageL.slice(0, this.stageLen);
      const right = this.stageR.slice(0, this.stageLen);
      this.workletNode.port.postMessage(
        { type: 'samples', left, right },
        [left.buffer, right.buffer]
      );
    } else if (this.scriptNode) {
      for (let i = 0; i < this.stageLen; i++) {
        if (this.fbCount >= this.fbCap) {
          this.fbRead = (this.fbRead + 1) & (this.fbCap - 1);
          this.fbCount--;
        }
        this.fbL[this.fbWrite] = this.stageL[i];
        this.fbR[this.fbWrite] = this.stageR[i];
        this.fbWrite = (this.fbWrite + 1) & (this.fbCap - 1);
        this.fbCount++;
      }
    }

    this.stageLen = 0;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.workletNode?.port.postMessage({ type: 'mute', muted });
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public clear(): void {
    this.stageLen = 0;
    this.fbRead = 0;
    this.fbWrite = 0;
    this.fbCount = 0;
    this.workletNode?.port.postMessage({ type: 'clear' });
  }

  private disconnectNodes(): void {
    this.workletNode?.disconnect();
    this.workletNode = null;
    this.scriptNode?.disconnect();
    this.scriptNode = null;
    if (this.blobUrl) {
      URL.revokeObjectURL(this.blobUrl);
      this.blobUrl = null;
    }
    this.attachedCtx = null;
  }

  public dispose(): void {
    this.clear();
    this.disconnectNodes();
    this.retroAudio = null;
  }
}
