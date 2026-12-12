import * as THREE from 'three';

/**
 * LAYER 1: CRT AGING MODEL & PERSISTENT DOS SYSTEM SETTINGS
 * Drives all realistic 30-35 year old CRT aging effects from one master `age` in [0..1]
 * using smooth non-linear curves, per-effect thresholds, and fixed-seed organic variation.
 * At age === 0, every aging uniform evaluates to its exact neutral identity value.
 */

export type TypingSpeedMode = 'slow' | 'normal' | 'fast' | 'instant';

export interface DosSystemSettings {
  age: number; // 0..1 (0 = NEW 1989, 1 = 35 YEARS)
  soundEnabled: boolean;
  keyClickEnabled: boolean;
  bootSequenceEnabled: boolean;
  typingSpeed: TypingSpeedMode;
}

export const DEFAULT_SYSTEM_SETTINGS: DosSystemSettings = {
  age: 0,
  soundEnabled: true,
  keyClickEnabled: true,
  bootSequenceEnabled: true,
  typingSpeed: 'normal',
};

const SETTINGS_STORAGE_KEY = 'crt_dos_system_options_v1';
let memoryFallbackSettings: DosSystemSettings | null = null;

export function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function smoothRamp(edge0: number, edge1: number, x: number): number {
  if (x <= edge0) return 0;
  if (x >= edge1) return 1;
  const t = (x - edge0) / Math.max(1e-5, edge1 - edge0);
  return t * t * (3 - 2 * t);
}

export function loadSystemSettings(): DosSystemSettings {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<DosSystemSettings>;
        return {
          age: clamp01(typeof parsed.age === 'number' ? parsed.age : 0),
          soundEnabled:
            typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : true,
          keyClickEnabled:
            typeof parsed.keyClickEnabled === 'boolean' ? parsed.keyClickEnabled : true,
          bootSequenceEnabled:
            typeof parsed.bootSequenceEnabled === 'boolean'
              ? parsed.bootSequenceEnabled
              : true,
          typingSpeed:
            parsed.typingSpeed === 'slow' ||
            parsed.typingSpeed === 'normal' ||
            parsed.typingSpeed === 'fast' ||
            parsed.typingSpeed === 'instant'
              ? parsed.typingSpeed
              : 'normal',
        };
      }
    }
  } catch {
    // Fall back to in-memory copy when localStorage is blocked or unavailable
  }
  return memoryFallbackSettings ? { ...memoryFallbackSettings } : { ...DEFAULT_SYSTEM_SETTINGS };
}

export function saveSystemSettings(settings: DosSystemSettings): void {
  const normalized: DosSystemSettings = {
    age: clamp01(settings.age),
    soundEnabled: settings.soundEnabled,
    keyClickEnabled: settings.keyClickEnabled,
    bootSequenceEnabled: settings.bootSequenceEnabled,
    typingSpeed: settings.typingSpeed,
  };
  memoryFallbackSettings = { ...normalized };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    }
  } catch {
    // Gracefully ignore unavailable/blocked localStorage
  }
}

export function getTypingIntervalSec(speed: TypingSpeedMode): number {
  switch (speed) {
    case 'slow':
      return 0.145;
    case 'normal':
      return 0.085;
    case 'fast':
      return 0.032;
    case 'instant':
      return 0.0;
  }
}

export interface AgingSimulationState {
  age: number;
  degaussTimer: number; // counts down from 1.5 -> 0 during degauss wobble
  purityRecovery: number; // 1.0 right after degauss, slowly decays to 0 over ~28s
  warmupTimer: number; // counts up from 0 -> warmupDuration after power-on/resync
  warmupDuration: number;
  resyncTimer: number; // >0 during 0.4s black blank + 0.35s vertical roll/settle
  resyncDuration: number;
  dipPhase: number;
  sparkClock: number;
  lastSparkTriggered: boolean;
}

export function createAgingSimulationState(initialAge = 0): AgingSimulationState {
  const age = clamp01(initialAge);
  return {
    age,
    degaussTimer: 0,
    purityRecovery: 0,
    warmupTimer: age > 0 ? 10 : 1,
    warmupDuration: computeWarmupDuration(age),
    resyncTimer: 0,
    resyncDuration: 0.78,
    dipPhase: 0,
    sparkClock: 0,
    lastSparkTriggered: false,
  };
}

export function computeWarmupDuration(age: number): number {
  const a = clamp01(age);
  if (a <= 0.001) return 0;
  return 0.55 + Math.pow(a, 1.15) * 4.2;
}

export function triggerDegaussState(state: AgingSimulationState): void {
  state.degaussTimer = 1.55;
  state.purityRecovery = 1.0;
}

export function triggerWarmupState(state: AgingSimulationState): void {
  state.warmupDuration = computeWarmupDuration(state.age);
  state.warmupTimer = 0;
}

export function triggerModeResyncState(state: AgingSimulationState): void {
  state.resyncDuration = 0.78;
  state.resyncTimer = state.resyncDuration;
  state.warmupDuration = Math.min(2.2, computeWarmupDuration(state.age) * 0.55);
  state.warmupTimer = 0;
}

export function stepAgingSimulation(
  state: AgingSimulationState,
  age: number,
  dt: number
): { sparkFired: boolean } {
  state.age = clamp01(age);

  if (state.degaussTimer > 0) {
    state.degaussTimer = Math.max(0, state.degaussTimer - dt);
  }
  if (state.purityRecovery > 0) {
    // Purity patches slowly return over ~28 seconds after degauss
    state.purityRecovery = Math.max(0, state.purityRecovery - dt / 28.0);
  }
  if (state.resyncTimer > 0) {
    state.resyncTimer = Math.max(0, state.resyncTimer - dt);
  }
  if (state.warmupTimer < state.warmupDuration) {
    state.warmupTimer = Math.min(state.warmupDuration, state.warmupTimer + dt);
  }

  state.dipPhase += dt;
  state.sparkClock += dt;

  // Rare static crackle / edge arcing at high age (> 0.65)
  let sparkFired = false;
  if (state.age > 0.65) {
    const slot = Math.floor(state.sparkClock * 4.5);
    const h = Math.sin(slot * 127.1 + 311.7) * 43758.5453;
    const frac = h - Math.floor(h);
    const prob = (state.age - 0.65) * 0.075;
    const active = frac < prob;
    if (active && !state.lastSparkTriggered) {
      sparkFired = true;
    }
    state.lastSparkTriggered = active;
  } else {
    state.lastSparkTriggered = false;
  }

  return { sparkFired };
}

export interface ComputedAgingUniforms {
  age: number;
  cathodeBrightness: number; // 1.0 at age=0 -> ~0.60 at age=1
  cathodeContrast: number; // 1.0 at age=0 -> ~0.64 at age=1
  cathodeGamma: number; // 1.0 at age=0 -> ~1.22 at age=1
  gunBalance: [number, number, number]; // R, G, B multipliers
  focusSoftness: number; // 0..1 beam spot blur & scanline blur
  extraHalation: number; // 0..1 extra glow around bright text
  burnInStrength: number; // 0..1
  convergencePx: number; // 0..1.55 pixels at corners
  purityStrength: number; // 0..1 magnetised edge colour blotches
  hvSagAmount: number; // 0..1 shrink & bright-blooming + width breathing
  capWobble: number; // 0..1 horizontal jitter
  humBarStrength: number; // 0..1 rolling 50/60Hz beat hum bar
  syncHiccup: number; // 0..1 brief dip & jitter at high age
  geoDrift: number; // 0..1 pincushion/tilt drift
  sparkStrength: number; // 0..1 edge arcing/dust sparkles
  glassWear: number; // 0..1 dust, scratches, smudges, anti-glare wear
  bezelYellowing: number; // 0..1 subtle plastic yellowing/darkening
  ambientGlowScale: number; // 1.0 -> ~0.58 as cathode dims
  warmupDim: number; // 0..1 (1 = normal brightness, <1 = warming up)
  warmupShrink: number; // 0..0.12
  warmupSoftness: number; // 0..1
  degaussEnvelope: number; // 0..1 wobble/swirl intensity
  degaussPhase: number;
  blanking: number; // 0..1 (1 = black video-mode blanking)
  syncRoll: number; // vertical roll offset during resync settle
  flybackAudioLevel: number; // 0..1 for 15.7kHz + hum audio
  powerOffDurationScale: number; // 1.0 -> ~2.6 at age=1
}

export function evaluateAgingUniforms(
  state: AgingSimulationState,
  elapsed: number,
  avgBrightness: number
): ComputedAgingUniforms {
  const a = clamp01(state.age);

  // Smooth non-linear ramps with distinct start thresholds
  const rCathode = Math.pow(smoothRamp(0.03, 1.0, a), 1.15);
  const rGun = Math.pow(smoothRamp(0.08, 1.0, a), 1.25);
  const rFocus = Math.pow(smoothRamp(0.14, 1.0, a), 1.3);
  const rBurnIn = Math.pow(smoothRamp(0.24, 0.96, a), 1.35);
  const rConv = Math.pow(smoothRamp(0.16, 1.0, a), 1.1);
  const rPurityBase = Math.pow(smoothRamp(0.32, 0.98, a), 1.25);
  const rHv = Math.pow(smoothRamp(0.35, 1.0, a), 1.3);
  const rCap = Math.pow(smoothRamp(0.42, 1.0, a), 1.4);
  const rGeo = Math.pow(smoothRamp(0.28, 1.0, a), 1.2);
  const rEndLife = Math.pow(smoothRamp(0.66, 1.0, a), 1.4);
  const rGlass = Math.pow(smoothRamp(0.02, 0.95, a), 0.95);

  const cathodeBrightness = 1.0 - rCathode * 0.40; // down to 60%
  const cathodeContrast = 1.0 - rCathode * 0.34;
  const cathodeGamma = 1.0 + rCathode * 0.24;

  // Weakest gun (blue, then green) fades -> warm yellowish-green white point
  const gunBalance: [number, number, number] = [
    1.0,
    1.0 - rGun * 0.06,
    1.0 - rGun * 0.28,
  ];

  const purityStrength = rPurityBase * (1.0 - state.purityRecovery * 0.88);

  // Brief high-age brightness dips & tiny sync hiccups
  let syncHiccup = 0;
  if (rEndLife > 0.01) {
    const dipWave = Math.sin(elapsed * 1.37) * Math.sin(elapsed * 4.13 + 1.2);
    if (dipWave > 0.88) {
      syncHiccup = rEndLife * ((dipWave - 0.88) / 0.12);
    }
  }

  // Warm-up curve after power-on or mode change
  let warmupDim = 1.0;
  let warmupShrink = 0.0;
  let warmupSoftness = 0.0;
  if (state.warmupDuration > 0.001 && state.warmupTimer < state.warmupDuration) {
    const p = clamp01(state.warmupTimer / state.warmupDuration);
    const ease = 1 - Math.pow(1 - p, 2.2);
    const ageScale = 0.25 + 0.75 * a;
    warmupDim = 0.12 + 0.88 * ease;
    warmupShrink = (1 - ease) * 0.08 * ageScale;
    warmupSoftness = (1 - ease) * (0.35 + 0.65 * a);
  }

  // Degauss 1.5s decaying wobble/colour swirl
  let degaussEnvelope = 0;
  let degaussPhase = 0;
  if (state.degaussTimer > 0) {
    const t = state.degaussTimer / 1.55; // 1 -> 0
    degaussEnvelope = Math.pow(t, 1.35);
    degaussPhase = (1.55 - state.degaussTimer) * 38.0;
  }

  // Video-mode change resync (~0.42s black blanking + ~0.36s vertical roll/settle)
  let blanking = 0;
  let syncRoll = 0;
  if (state.resyncTimer > 0) {
    const elapsedResync = state.resyncDuration - state.resyncTimer;
    if (elapsedResync < 0.40) {
      blanking = 1.0;
    } else {
      const settle = clamp01((elapsedResync - 0.40) / (state.resyncDuration - 0.40));
      blanking = Math.max(0, 1 - settle * 4.0);
      // Decaying damped vertical roll/bounce
      syncRoll = Math.sin(settle * Math.PI * 3.5) * Math.pow(1 - settle, 1.8) * 0.18;
    }
  }

  // Ambient glow around monitor dims with cathode wear and bright-scene HV sag
  const sagFactor = 1.0 - rHv * clamp01(avgBrightness) * 0.12;
  const ambientGlowScale = cathodeBrightness * sagFactor * warmupDim * (1.0 - blanking);

  return {
    age: a,
    cathodeBrightness: cathodeBrightness * (1.0 - syncHiccup * 0.16),
    cathodeContrast,
    cathodeGamma,
    gunBalance,
    focusSoftness: rFocus,
    extraHalation: rFocus * 0.75 + rHv * 0.35,
    burnInStrength: rBurnIn * 0.65,
    convergencePx: rConv * 1.55,
    purityStrength,
    hvSagAmount: rHv,
    capWobble: rCap,
    humBarStrength: rCap * 0.85 + rEndLife * 0.35,
    syncHiccup,
    geoDrift: rGeo,
    sparkStrength: rEndLife,
    glassWear: rGlass,
    bezelYellowing: Math.pow(smoothRamp(0.08, 1.0, a), 1.1) * 0.65,
    ambientGlowScale,
    warmupDim,
    warmupShrink,
    warmupSoftness,
    degaussEnvelope,
    degaussPhase,
    blanking,
    syncRoll,
    flybackAudioLevel: smoothRamp(0.12, 1.0, a),
    powerOffDurationScale: 1.0 + Math.pow(a, 1.2) * 1.8,
  };
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

/**
 * Generates a deterministic 512x512 RGBA procedural glass surface wear texture:
 *  R = dust / grime accumulation (stronger near edges & corners)
 *  G = fine micro-scratches
 *  B = faint oily fingerprints / smudges
 *  A = patchy anti-glare coating wear
 */
export function createGlassWearMap(): THREE.CanvasTexture {
  const size = 512;
  const rand = seededRand(198904);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);

  // Pre-compute random anti-glare wear blobs and smudge centers
  const blobs: Array<{ x: number; y: number; r: number; w: number }> = [];
  for (let i = 0; i < 16; i++) {
    blobs.push({
      x: (0.1 + rand() * 0.8) * size,
      y: (0.1 + rand() * 0.8) * size,
      r: (0.09 + rand() * 0.22) * size,
      w: 0.4 + rand() * 0.6,
    });
  }

  const smudges: Array<{ x: number; y: number; rx: number; ry: number; rot: number }> = [];
  for (let i = 0; i < 6; i++) {
    smudges.push({
      x: (0.12 + rand() * 0.76) * size,
      y: (0.15 + rand() * 0.70) * size,
      rx: 14 + rand() * 20,
      ry: 22 + rand() * 28,
      rot: (rand() - 0.5) * 1.4,
    });
  }

  for (let y = 0; y < size; y++) {
    const ny = (y / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * 2 - 1;
      const edgeDist = Math.max(Math.abs(nx), Math.abs(ny));
      const cornerDist = Math.sqrt(nx * nx + ny * ny) * 0.707;

      // R: Dust & grime (settles heavier in bezel edges & corners + fine speckling)
      const speck = rand() * 0.32 + (rand() > 0.992 ? 0.45 : 0);
      const grime = Math.min(1, Math.pow(edgeDist, 2.2) * 0.75 + Math.pow(cornerDist, 2.5) * 0.45 + speck * 0.35);

      // B: Smudges / fingerprints
      let smudgeVal = 0;
      for (const sm of smudges) {
        const dx = x - sm.x;
        const dy = y - sm.y;
        const c = Math.cos(sm.rot);
        const s = Math.sin(sm.rot);
        const lx = (dx * c + dy * s) / sm.rx;
        const ly = (-dx * s + dy * c) / sm.ry;
        const d2 = lx * lx + ly * ly;
        if (d2 < 1.0) {
          const ridge = 0.55 + 0.45 * Math.sin(Math.sqrt(lx * lx + ly * ly) * 26.0);
          smudgeVal = Math.max(smudgeVal, (1.0 - d2) * ridge);
        }
      }

      // A: Anti-glare coating wear patches
      let agWear = 0.15;
      for (const b of blobs) {
        const dx = x - b.x;
        const dy = y - b.y;
        const d2 = (dx * dx + dy * dy) / (b.r * b.r);
        if (d2 < 1.0) {
          agWear += (1.0 - d2) * b.w * 0.45;
        }
      }

      const idx = (y * size + x) * 4;
      img.data[idx] = Math.round(Math.min(255, grime * 255));
      img.data[idx + 1] = 0; // scratches drawn below via vector strokes
      img.data[idx + 2] = Math.round(Math.min(255, smudgeVal * 255));
      img.data[idx + 3] = Math.round(Math.min(255, agWear * 255));
    }
  }

  ctx.putImageData(img, 0, 0);

  // Overlay fine micro-scratches into Green channel
  const scratchCanvas = document.createElement('canvas');
  scratchCanvas.width = size;
  scratchCanvas.height = size;
  const sCtx = scratchCanvas.getContext('2d')!;
  sCtx.fillStyle = '#000000';
  sCtx.fillRect(0, 0, size, size);
  for (let i = 0; i < 48; i++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const len = 14 + rand() * 68;
    const angle = (rand() - 0.5) * Math.PI;
    const x1 = x0 + Math.cos(angle) * len;
    const y1 = y0 + Math.sin(angle) * len;
    const alpha = 0.18 + rand() * 0.48;
    sCtx.strokeStyle = `rgba(255,255,255,${alpha.toFixed(2)})`;
    sCtx.lineWidth = 0.6 + rand() * 0.9;
    sCtx.beginPath();
    sCtx.moveTo(x0, y0);
    sCtx.quadraticCurveTo(
      (x0 + x1) * 0.5 + (rand() - 0.5) * 10,
      (y0 + y1) * 0.5 + (rand() - 0.5) * 10,
      x1,
      y1
    );
    sCtx.stroke();
  }
  const sData = sCtx.getImageData(0, 0, size, size).data;
  const outImg = ctx.getImageData(0, 0, size, size);
  for (let i = 0; i < size * size; i++) {
    outImg.data[i * 4 + 1] = sData[i * 4];
  }
  ctx.putImageData(outImg, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}
