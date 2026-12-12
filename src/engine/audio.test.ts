import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MASTER_VOLUME, RetroAudio } from './audio';
import { NesAudioSink } from '../games/nesPlayer/nesAudio';

interface MockAudioEnv {
  contextsCreated: number;
  resumeCalls: number;
  closeCalls: number;
  oscStarts: number;
  masterGainNode: {
    gain: { value: number; setValueAtTime: (v: number) => void };
    connectedTo: unknown[];
    connect: (d: unknown) => void;
    disconnect: () => void;
  } | null;
  lastGainConnectedTarget: unknown;
  scriptNodes: Array<{ connectedTarget: unknown; disconnected: boolean }>;
  state: AudioContextState;
}

function installMockWindowAudio(initialState: AudioContextState = 'suspended'): {
  env: MockAudioEnv;
  restore: () => void;
} {
  const prevWindow = (globalThis as unknown as { window?: unknown }).window;

  const env: MockAudioEnv = {
    contextsCreated: 0,
    resumeCalls: 0,
    closeCalls: 0,
    oscStarts: 0,
    masterGainNode: null,
    lastGainConnectedTarget: null,
    scriptNodes: [],
    state: initialState,
  };

  class MockAudioContext {
    public sampleRate = 48000;
    public currentTime = 1.0;
    public destination = { kind: 'destination' };

    constructor() {
      env.contextsCreated++;
    }

    public get state(): AudioContextState {
      return env.state;
    }

    public async resume(): Promise<void> {
      env.resumeCalls++;
      env.state = 'running';
    }

    public async close(): Promise<void> {
      env.closeCalls++;
      env.state = 'closed';
    }

    public createGain() {
      const node = {
        gain: {
          value: 1,
          setValueAtTime: (v: number) => {
            node.gain.value = v;
          },
          linearRampToValueAtTime: () => {},
          exponentialRampToValueAtTime: () => {},
        },
        connectedTo: [] as unknown[],
        connect: (dest: unknown) => {
          node.connectedTo.push(dest);
          env.lastGainConnectedTarget = dest;
        },
        disconnect: () => {},
      };
      if (!env.masterGainNode) {
        env.masterGainNode = node;
      }
      return node;
    }

    public createOscillator() {
      return {
        type: 'square',
        frequency: {
          value: 440,
          setValueAtTime: () => {},
          exponentialRampToValueAtTime: () => {},
        },
        connect: () => {},
        start: () => {
          env.oscStarts++;
        },
        stop: () => {},
      };
    }

    public createScriptProcessor() {
      const sp = {
        onaudioprocess: null,
        connectedTarget: null as unknown,
        disconnected: false,
        connect: (dest: unknown) => {
          sp.connectedTarget = dest;
          env.scriptNodes.push(sp);
        },
        disconnect: () => {
          sp.disconnected = true;
        },
      };
      return sp;
    }
  }

  (globalThis as unknown as { window: unknown }).window = {
    AudioContext: MockAudioContext,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  return {
    env,
    restore: () => {
      if (prevWindow === undefined) {
        delete (globalThis as unknown as { window?: unknown }).window;
      } else {
        (globalThis as unknown as { window?: unknown }).window = prevWindow;
      }
    },
  };
}

test('RetroAudio creates a single shared AudioContext with 0.3 master GainNode, resumes suspended contexts before tones, and mutes cleanly', async () => {
  const { env, restore } = installMockWindowAudio('suspended');
  try {
    const audio = new RetroAudio();
    audio.initOnStartup();
    assert.equal(env.contextsCreated, 1);
    assert.ok(env.masterGainNode);
    assert.equal(env.masterGainNode.gain.value, DEFAULT_MASTER_VOLUME);

    // Calling playBootBeep while suspended invokes resume() and awaits it before playing
    audio.playBootBeep();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(env.resumeCalls, 1);
    assert.equal(env.oscStarts, 1);
    assert.equal(env.contextsCreated, 1);

    // Muting sets masterGain to 0; unmuting restores 0.3
    assert.equal(audio.toggle(), false);
    assert.equal(env.masterGainNode.gain.value, 0);
    assert.equal(audio.toggle(), true);
    assert.equal(env.masterGainNode.gain.value, DEFAULT_MASTER_VOLUME);
    await new Promise((r) => setTimeout(r, 10));

    // Playing NES audio shares the same AudioContext + masterGain and never closes it on dispose
    const nesAudio = new NesAudioSink();
    await nesAudio.init(audio);
    assert.equal(env.contextsCreated, 1);
    assert.equal(env.scriptNodes.length, 1);
    assert.equal(env.scriptNodes[0].connectedTarget, audio.getMasterGain());

    nesAudio.dispose();
    assert.equal(env.scriptNodes[0].disconnected, true);
    assert.equal(env.closeCalls, 0);

    audio.dispose();
  } finally {
    restore();
  }
});

test('NesAudioSink logs console warning if shared AudioContext fails to reach running state', async () => {
  const { env, restore } = installMockWindowAudio('suspended');
  const warnings: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(' '));
  };

  try {
    const audio = new RetroAudio();
    const ctx = audio.initOnStartup()!;
    // Simulate browser rejecting/delaying resume so state stays suspended
    ctx.resume = async () => {};
    env.state = 'suspended';

    const nesAudio = new NesAudioSink();
    await nesAudio.init(audio);
    assert.ok(warnings.some((w) => w.includes('not') || w.includes('suspended')));

    nesAudio.dispose();
    audio.dispose();
  } finally {
    console.warn = origWarn;
    restore();
  }
});
