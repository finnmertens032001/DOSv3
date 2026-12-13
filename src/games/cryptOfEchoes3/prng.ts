/**
 * ============================================================================
 * CRYPT OF ECHOES III — DETERMINISTIC PRNG, HASHING, NOISE & HUNGARIAN TEXT
 * Zero Math.random() in world/chunk/dungeon generation.
 * ============================================================================
 */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStringSeed(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function hash2D(seed: number, x: number, y: number): number {
  let h = (seed ^ Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

export function hash2DFloat(seed: number, x: number, y: number): number {
  return hash2D(seed, x, y) / 4294967296;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

export function valueNoise2D(seed: number, x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);

  const n00 = hash2DFloat(seed, ix, iy);
  const n10 = hash2DFloat(seed, ix + 1, iy);
  const n01 = hash2DFloat(seed, ix, iy + 1);
  const n11 = hash2DFloat(seed, ix + 1, iy + 1);

  return lerp(lerp(n00, n10, fx), lerp(n01, n11, fx), fy);
}

export function fbm2D(
  seed: number,
  x: number,
  y: number,
  octaves = 4,
  lacunarity = 2.02,
  gain = 0.5
): number {
  let sum = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(seed + i * 1013, x * freq, y * freq) * amp;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return norm > 0 ? sum / norm : 0;
}

export function ridged2D(seed: number, x: number, y: number, octaves = 4): number {
  let sum = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const v = valueNoise2D(seed + i * 1597, x * freq, y * freq);
    const r = 1 - Math.abs(v * 2 - 1);
    sum += r * r * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return norm > 0 ? sum / norm : 0;
}

export function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

/**
 * Maps Hungarian double-acute ő/Ő and ű/Ű to nearest CP437 glyphs ö/Ö and ü/Ü
 * for display while preserving the real typed string in state.
 */
export function toCp437DisplayString(str: string): string {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]!;
    if (ch === 'ő') out += 'ö';
    else if (ch === 'Ő') out += 'Ö';
    else if (ch === 'ű') out += 'ü';
    else if (ch === 'Ű') out += 'Ü';
    else out += ch;
  }
  return out;
}

const ALLOWED_NAME_REGEX = /^[a-zA-Z0-9 '\-áéíóöőúüűÁÉÍÓÖŐÚÜŰ]$/;

export function isAllowedNameChar(ch: string): boolean {
  return ch.length === 1 && ALLOWED_NAME_REGEX.test(ch);
}
