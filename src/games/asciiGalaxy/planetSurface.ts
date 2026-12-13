import { VGA, type VgaColor } from './config';
import {
  hasRealCoarseMap,
  JUPITER_BANDS,
  sampleEarthCoarseMap,
  sampleLunaCoarseMap,
  sampleMarsCoarseMap,
  samplePlutoCoarseMap,
  SATURN_BANDS,
} from './planetMaps';
import type { PlanetKind, ProvenanceTag, RingSpec, SpectralLetter } from './types';

/**
 * ============================================================================
 * ASCII GALAXY — PURE PROCEDURAL & EMBEDDED SURFACE GENERATOR
 *
 * Pure worker-safe module (no DOM, no canvas, no game loop references).
 * Evaluates coherent 3D spherical noise, craters, bands, and coarse real maps,
 * and bakes cached 256x128 equirectangular surface maps.
 * ============================================================================
 */

export const SURFACE_MAP_W = 256;
export const SURFACE_MAP_H = 128;

export const SURFACE_FLAG_CITY = 1 << 0;
export const SURFACE_FLAG_CRATER_RIM = 1 << 1;
export const SURFACE_FLAG_SELF_LUMINOUS = 1 << 2;
export const SURFACE_FLAG_FEATURE_ACCENT = 1 << 3;

export interface BodyPalette {
  night: VgaColor;
  limb: VgaColor;
  atmoRim: VgaColor;
  flatColor: VgaColor;
}

export interface SurfaceBodyDescriptor {
  id: string;
  name: string;
  kind: PlanetKind | 'moon' | 'star';
  provenance: ProvenanceTag;
  radiusM: number;
  rotationPeriodHr: number | null;
  axialTiltDeg: number;
  tidalLocked: boolean;
  albedo: number;
  teqK: number;
  hasAtmosphere: boolean;
  atmospherePressureAtm: number;
  rings: RingSpec | null;
  isIrregular: boolean;
  spectralLetter?: SpectralLetter;
}

export interface EquirectSurfaceMap {
  width: number;
  height: number;
  shade: Float32Array;
  color: Uint8Array;
  flags: Uint8Array;
  /** 0 = density ramp, 1 = 'o' crater/cloud, 2 = 'O' basin, 3 = '.' dust, 4 = '~' fracture/wave */
  glyphHint: Uint8Array;
}

export interface SurfaceSample {
  shade: number; // 0..1 albedo/brightness
  color: VgaColor;
  flags: number;
  glyphHint: number;
}

export function hashString32(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function hashInt3(ix: number, iy: number, iz: number, seed: number): number {
  let h = (seed ^ 0x9e3779b9) | 0;
  h = Math.imul(h ^ (ix | 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h ^ (iy | 0), 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h ^ (iz | 0), 0x27d4eb2f);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstepBand(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function sampleBandsSmooth(
  bands: readonly { minLatDeg: number; maxLatDeg: number; isBelt: boolean; tone: number; turbulence: number }[],
  warpedLat: number,
  blendHalfDeg: number
): { tone: number; turbulence: number; beltWeight: number } {
  let idx = 0;
  for (let i = 0; i < bands.length; i++) {
    const b = bands[i]!;
    if (warpedLat >= b.minLatDeg && warpedLat <= b.maxLatDeg) {
      idx = i;
      break;
    }
  }
  const cur = bands[idx]!;
  let tone = cur.tone;
  let turb = cur.turbulence;
  let beltW = cur.isBelt ? 1.0 : 0.0;

  // Smoothstep blend into upper neighbor near maxLatDeg
  if (idx > 0 && cur.maxLatDeg - warpedLat < blendHalfDeg) {
    const up = bands[idx - 1]!;
    const t = 0.5 * (1 - smoothstepBand(cur.maxLatDeg - blendHalfDeg, cur.maxLatDeg, warpedLat));
    tone = lerp(tone, up.tone, t);
    turb = lerp(turb, up.turbulence, t);
    beltW = lerp(beltW, up.isBelt ? 1.0 : 0.0, t);
  } else if (idx + 1 < bands.length && warpedLat - cur.minLatDeg < blendHalfDeg) {
    const dn = bands[idx + 1]!;
    const t = 0.5 * (1 - smoothstepBand(cur.minLatDeg, cur.minLatDeg + blendHalfDeg, warpedLat));
    tone = lerp(tone, dn.tone, t);
    turb = lerp(turb, dn.turbulence, t);
    beltW = lerp(beltW, dn.isBelt ? 1.0 : 0.0, t);
  }
  return { tone, turbulence: turb, beltWeight: beltW };
}

/**
 * Coherent 3D lattice value noise on unit sphere (zero polar pinching or seam).
 * Output in [0, 1].
 */
export function noise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const fz = fade(z - iz);

  const c000 = hashInt3(ix, iy, iz, seed);
  const c100 = hashInt3(ix + 1, iy, iz, seed);
  const c010 = hashInt3(ix, iy + 1, iz, seed);
  const c110 = hashInt3(ix + 1, iy + 1, iz, seed);
  const c001 = hashInt3(ix, iy, iz + 1, seed);
  const c101 = hashInt3(ix + 1, iy, iz + 1, seed);
  const c011 = hashInt3(ix, iy + 1, iz + 1, seed);
  const c111 = hashInt3(ix + 1, iy + 1, iz + 1, seed);

  const x00 = lerp(c000, c100, fx);
  const x10 = lerp(c010, c110, fx);
  const x01 = lerp(c001, c101, fx);
  const x11 = lerp(c011, c111, fx);

  const y0 = lerp(x00, x10, fy);
  const y1 = lerp(x01, x11, fy);
  return lerp(y0, y1, fz);
}

export function fbm3(x: number, y: number, z: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise3(x * freq, y * freq, z * freq, seed + o * 1013);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

export function ridged3(x: number, y: number, z: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const n = noise3(x * freq, y * freq, z * freq, seed + o * 2027);
    const r = 1 - Math.abs(n * 2 - 1);
    sum += amp * (r * r);
    norm += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return sum / norm;
}

/**
 * Deterministic 3D Voronoi crater evaluator across two scales.
 * Returns { bowl: -1..0, rim: 0..1, size: 0..1 } so craters render cleanly as rings/pits.
 */
export function evalCraters3(
  nx: number,
  ny: number,
  nz: number,
  scale: number,
  seed: number
): { depth: number; rim: number } {
  const sx = nx * scale;
  const sy = ny * scale;
  const sz = nz * scale;
  const ix = Math.floor(sx);
  const iy = Math.floor(sy);
  const iz = Math.floor(sz);

  let bestD = 999;
  let bestRadius = 0.4;
  let bestHas = false;

  for (let dz = -1; dz <= 1; dz++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx;
        const cy = iy + dy;
        const cz = iz + dz;
        const h = hashInt3(cx, cy, cz, seed);
        if (h < 0.58) continue;
        const px = cx + 0.2 + 0.6 * hashInt3(cx, cy, cz, seed + 17);
        const py = cy + 0.2 + 0.6 * hashInt3(cx, cy, cz, seed + 31);
        const pz = cz + 0.2 + 0.6 * hashInt3(cx, cy, cz, seed + 53);
        const d = Math.hypot(sx - px, sy - py, sz - pz);
        const rad = 0.24 + 0.28 * hashInt3(cx, cy, cz, seed + 79);
        if (d < rad * 1.3 && d < bestD) {
          bestD = d;
          bestRadius = rad;
          bestHas = true;
        }
      }
    }
  }

  if (!bestHas) return { depth: 0, rim: 0 };
  const u = bestD / bestRadius;
  if (u < 0.78) {
    // Crater bowl
    const depth = 1 - (u / 0.78) * (u / 0.78);
    return { depth, rim: 0 };
  }
  if (u <= 1.15) {
    // Crater rim
    const rim = 1 - Math.abs(u - 0.94) / 0.21;
    return { depth: 0, rim: Math.max(0, rim) };
  }
  return { depth: 0, rim: 0 };
}

/**
 * Returns ONE small hue-coherent palette per body (night, limb, atmoRim, flatColor).
 */
export function getBodyPalette(desc: SurfaceBodyDescriptor): BodyPalette {
  const id = desc.id;

  if (desc.kind === 'star') {
    const sl = desc.spectralLetter ?? 'G';
    if (sl === 'O' || sl === 'B') {
      return { night: VGA.BLUE, limb: VGA.BLUE, atmoRim: VGA.BRIGHT_BLUE, flatColor: VGA.BRIGHT_BLUE };
    }
    if (sl === 'M' || sl === 'RG') {
      return { night: VGA.RED, limb: VGA.RED, atmoRim: VGA.BRIGHT_RED, flatColor: VGA.BRIGHT_RED };
    }
    if (sl === 'K') {
      return { night: VGA.RED, limb: VGA.BROWN, atmoRim: VGA.BROWN, flatColor: VGA.BROWN };
    }
    if (sl === 'D') {
      return { night: VGA.CYAN, limb: VGA.CYAN, atmoRim: VGA.BRIGHT_CYAN, flatColor: VGA.BRIGHT_CYAN };
    }
    if (sl === 'A') {
      return { night: VGA.LIGHT_GRAY, limb: VGA.LIGHT_GRAY, atmoRim: VGA.WHITE, flatColor: VGA.WHITE };
    }
    return { night: VGA.BROWN, limb: VGA.BROWN, atmoRim: VGA.YELLOW, flatColor: VGA.YELLOW };
  }

  if (id === 'sol_earth') {
    return { night: VGA.BLUE, limb: VGA.BLUE, atmoRim: VGA.BRIGHT_BLUE, flatColor: VGA.BRIGHT_BLUE };
  }
  if (id === 'sol_mars') {
    return { night: VGA.RED, limb: VGA.RED, atmoRim: VGA.BROWN, flatColor: VGA.BRIGHT_RED };
  }
  if (id === 'sol_venus' || id === 'moon_titan') {
    return { night: VGA.BROWN, limb: VGA.BROWN, atmoRim: VGA.YELLOW, flatColor: VGA.YELLOW };
  }
  if (id === 'sol_jupiter') {
    return { night: VGA.DARK_GRAY, limb: VGA.BROWN, atmoRim: VGA.BROWN, flatColor: VGA.YELLOW };
  }
  if (id === 'sol_saturn') {
    return { night: VGA.DARK_GRAY, limb: VGA.BROWN, atmoRim: VGA.YELLOW, flatColor: VGA.YELLOW };
  }
  if (id === 'sol_uranus') {
    return { night: VGA.BLUE, limb: VGA.CYAN, atmoRim: VGA.BRIGHT_CYAN, flatColor: VGA.BRIGHT_CYAN };
  }
  if (id === 'sol_neptune') {
    return { night: VGA.BLUE, limb: VGA.BLUE, atmoRim: VGA.BRIGHT_BLUE, flatColor: VGA.BRIGHT_BLUE };
  }
  if (id === 'moon_io') {
    return { night: VGA.BROWN, limb: VGA.BROWN, atmoRim: VGA.YELLOW, flatColor: VGA.YELLOW };
  }
  if (id === 'moon_europa') {
    return { night: VGA.DARK_GRAY, limb: VGA.LIGHT_GRAY, atmoRim: VGA.WHITE, flatColor: VGA.WHITE };
  }
  if (id === 'moon_enceladus') {
    return { night: VGA.DARK_GRAY, limb: VGA.LIGHT_GRAY, atmoRim: VGA.BRIGHT_CYAN, flatColor: VGA.WHITE };
  }
  if (id === 'moon_triton' || id === 'sol_pluto' || id === 'moon_charon') {
    return { night: VGA.DARK_GRAY, limb: VGA.DARK_GRAY, atmoRim: VGA.LIGHT_GRAY, flatColor: VGA.LIGHT_GRAY };
  }
  if (id === 'moon_luna' || id === 'sol_mercury' || id === 'moon_ganymede' || id === 'moon_callisto' || desc.isIrregular) {
    return { night: VGA.DARK_GRAY, limb: VGA.DARK_GRAY, atmoRim: VGA.DARK_GRAY, flatColor: VGA.LIGHT_GRAY };
  }

  // Procedural & exoplanet types
  switch (desc.kind) {
    case 'ocean':
      return { night: VGA.BLUE, limb: VGA.BLUE, atmoRim: VGA.BRIGHT_BLUE, flatColor: VGA.BRIGHT_BLUE };
    case 'lava world':
      return { night: VGA.DARK_GRAY, limb: VGA.RED, atmoRim: VGA.RED, flatColor: VGA.BRIGHT_RED };
    case 'hot Jupiter':
      return { night: VGA.RED, limb: VGA.RED, atmoRim: VGA.BROWN, flatColor: VGA.BRIGHT_RED };
    case 'gas giant':
      return { night: VGA.DARK_GRAY, limb: VGA.BROWN, atmoRim: VGA.YELLOW, flatColor: VGA.YELLOW };
    case 'ice giant':
    case 'mini-Neptune':
      return { night: VGA.BLUE, limb: VGA.CYAN, atmoRim: VGA.BRIGHT_CYAN, flatColor: VGA.BRIGHT_CYAN };
    case 'terrestrial':
    case 'super-Earth':
      if (desc.teqK > 240 && desc.teqK < 340 && desc.hasAtmosphere) {
        return { night: VGA.BLUE, limb: VGA.BLUE, atmoRim: VGA.BRIGHT_BLUE, flatColor: VGA.BRIGHT_GREEN };
      }
      if (desc.teqK < 150) {
        return { night: VGA.BLUE, limb: VGA.CYAN, atmoRim: VGA.BRIGHT_CYAN, flatColor: VGA.WHITE };
      }
      return { night: VGA.DARK_GRAY, limb: VGA.BROWN, atmoRim: VGA.BROWN, flatColor: VGA.BROWN };
    case 'dwarf planet':
    case 'comet':
      return desc.teqK < 140
        ? { night: VGA.DARK_GRAY, limb: VGA.LIGHT_GRAY, atmoRim: VGA.WHITE, flatColor: VGA.WHITE }
        : { night: VGA.DARK_GRAY, limb: VGA.DARK_GRAY, atmoRim: VGA.LIGHT_GRAY, flatColor: VGA.LIGHT_GRAY };
    default:
      return { night: VGA.DARK_GRAY, limb: VGA.DARK_GRAY, atmoRim: VGA.LIGHT_GRAY, flatColor: VGA.LIGHT_GRAY };
  }
}

export function getSurfaceSourceLabel(desc: SurfaceBodyDescriptor): string {
  if (hasRealCoarseMap(desc.id)) return '[REAL] coarse map';
  return '[PROC] procedural';
}

function latLonToUnitVec(latDeg: number, lonDeg: number): [number, number, number] {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const cl = Math.cos(lat);
  return [cl * Math.cos(lon), cl * Math.sin(lon), Math.sin(lat)];
}

/**
 * Evaluates surface albedo/color/hint at body-fixed coordinates `(nx, ny, nz)` + `(latDeg, lonDeg)`.
 * Supports both 128x64 worker baking (`octaves = 4`) and deep zoom (`octaves = 6..8`).
 */
export function evaluateSurfacePoint(
  desc: SurfaceBodyDescriptor,
  nx: number,
  ny: number,
  nz: number,
  latDeg: number,
  lonDeg: number,
  octaves = 4,
  daysSinceJ2000 = 0
): SurfaceSample {
  const id = desc.id;
  const seed = hashString32(id);
  const absLat = Math.abs(latDeg);

  // 1. THE SUN & STARS
  if (desc.kind === 'star') {
    const tShift = daysSinceJ2000 * 0.15;
    const gran = fbm3(nx * 9 + tShift * 0.2, ny * 9, nz * 9, seed, Math.min(octaves, 4));
    const spotNoise = noise3(nx * 4.2, ny * 4.2, nz * 4.2, seed + 911);
    const activeLat = absLat > 8 && absLat < 34;
    const isSunspot = activeLat && spotNoise > 0.84;
    const sl = desc.spectralLetter ?? 'G';

    const warmMain: VgaColor =
      sl === 'O' || sl === 'B'
        ? gran > 0.56 ? VGA.WHITE : VGA.BRIGHT_BLUE
        : sl === 'M' || sl === 'RG'
          ? gran > 0.62 ? VGA.YELLOW : VGA.BRIGHT_RED
          : sl === 'K'
            ? gran > 0.58 ? VGA.YELLOW : VGA.BROWN
            : sl === 'D'
              ? gran > 0.55 ? VGA.WHITE : VGA.BRIGHT_CYAN
              : sl === 'A'
                ? gran > 0.45 ? VGA.WHITE : VGA.LIGHT_GRAY
                : gran > 0.6 ? VGA.WHITE : gran > 0.34 ? VGA.YELLOW : VGA.BROWN;

    if (isSunspot) {
      return {
        shade: 0.22,
        color: sl === 'O' || sl === 'B' ? VGA.BLUE : sl === 'D' ? VGA.CYAN : VGA.BROWN,
        flags: SURFACE_FLAG_SELF_LUMINOUS,
        glyphHint: 0,
      };
    }
    return {
      shade: 0.55 + gran * 0.45,
      color: warmMain,
      flags: SURFACE_FLAG_SELF_LUMINOUS,
      glyphHint: 0,
    };
  }

  // 2. EARTH [REAL coarse map + coherent shoreline upsampling near coastlines]
  if (id === 'sol_earth') {
    let code = sampleEarthCoarseMap(latDeg, lonDeg);
    const detail = fbm3(nx * 6, ny * 6, nz * 6, seed, octaves);
    const fine = octaves > 4 ? fbm3(nx * 18, ny * 18, nz * 18, seed + 55, octaves - 2) : detail;

    // Coherent shoreline refinement ONLY within ~2.5 deg of a coarse land/ocean transition
    const baseIsOcean = code === '.';
    const nNorth = sampleEarthCoarseMap(latDeg + 2.4, lonDeg);
    const nSouth = sampleEarthCoarseMap(latDeg - 2.4, lonDeg);
    const nEast = sampleEarthCoarseMap(latDeg, lonDeg + 2.8);
    const nWest = sampleEarthCoarseMap(latDeg, lonDeg - 2.8);
    const nearCoast =
      (nNorth === '.') !== baseIsOcean ||
      (nSouth === '.') !== baseIsOcean ||
      (nEast === '.') !== baseIsOcean ||
      (nWest === '.') !== baseIsOcean;
    if (nearCoast) {
      const wLat = (fbm3(nx * 14, ny * 14, nz * 14, seed + 31, Math.min(octaves + 1, 6)) - 0.5) * 3.4;
      const wLon = (fbm3(nx * 14, ny * 14, nz * 14, seed + 71, Math.min(octaves + 1, 6)) - 0.5) * 3.8;
      code = sampleEarthCoarseMap(latDeg + wLat, lonDeg + wLon);
    }

    // Polar & Greenland ice
    if (code === 'i' || absLat > 78 + (detail - 0.5) * 8) {
      return { shade: 0.88 + detail * 0.12, color: VGA.WHITE, flags: 0, glyphHint: 0 };
    }
    if (code === '.') {
      const shelf = nearCoast ? detail > 0.42 : detail > 0.68;
      return {
        shade: 0.35 + detail * 0.28,
        color: shelf ? VGA.BRIGHT_BLUE : VGA.BLUE,
        flags: 0,
        glyphHint: fine > 0.65 ? 4 : 0,
      };
    }
    if (code === 'd') {
      return {
        shade: 0.62 + fine * 0.25,
        color: VGA.BROWN,
        flags: 0,
        glyphHint: 0,
      };
    }
    if (code === 'm') {
      return {
        shade: 0.55 + fine * 0.38,
        color: fine > 0.66 ? VGA.WHITE : fine > 0.48 ? VGA.LIGHT_GRAY : VGA.BROWN,
        flags: 0,
        glyphHint: 0,
      };
    }
    // Land ('g' or populated coast 'c')
    const isCity = code === 'c' && detail > 0.36;
    return {
      shade: 0.5 + fine * 0.35,
      color: fine > 0.66 ? VGA.BRIGHT_GREEN : VGA.GREEN,
      flags: isCity ? SURFACE_FLAG_CITY : 0,
      glyphHint: 0,
    };
  }

  // 3. LUNA (THE MOON) [REAL coarse map]
  if (id === 'moon_luna') {
    const code = sampleLunaCoarseMap(latDeg, lonDeg);
    const n = fbm3(nx * 5.5, ny * 5.5, nz * 5.5, seed, octaves);
    const crBig = evalCraters3(nx, ny, nz, 4.5, seed + 101);
    const crMed = evalCraters3(nx, ny, nz, 11.0, seed + 202);
    const density = code === 'm' ? 0.45 : 1.0; // Highlands denser than maria
    const hasRim = (crBig.rim > 0.28 || crMed.rim > 0.35) && density > 0.4;
    const inBowl = crBig.depth > 0.3 || crMed.depth > 0.35;

    if (code === 'r') {
      return {
        shade: 0.85 + n * 0.15,
        color: VGA.WHITE,
        flags: hasRim ? SURFACE_FLAG_CRATER_RIM : 0,
        glyphHint: hasRim ? 2 : 0,
      };
    }
    if (code === 'm') {
      return {
        shade: Math.max(0.2, 0.32 + n * 0.18 - (inBowl ? 0.08 : 0)),
        color: hasRim ? VGA.LIGHT_GRAY : VGA.DARK_GRAY,
        flags: hasRim ? SURFACE_FLAG_CRATER_RIM : 0,
        glyphHint: hasRim ? 1 : 0,
      };
    }
    // Highlands
    return {
      shade: Math.max(0.38, 0.62 + n * 0.25 + (hasRim ? 0.12 : -0.1 * (inBowl ? 1 : 0))),
      color: hasRim ? VGA.WHITE : VGA.LIGHT_GRAY,
      flags: hasRim ? SURFACE_FLAG_CRATER_RIM : 0,
      glyphHint: crBig.rim > 0.3 ? 2 : crMed.rim > 0.35 ? 1 : 0,
    };
  }

  // 4. MARS [REAL coarse map]
  if (id === 'sol_mars') {
    const code = sampleMarsCoarseMap(latDeg, lonDeg);
    const n = fbm3(nx * 5, ny * 5, nz * 5, seed, octaves);
    const cr = evalCraters3(nx, ny, nz, 7.5, seed + 303);

    if (code === 'i' || absLat > 78 + (n - 0.5) * 6) {
      return { shade: 0.9, color: VGA.WHITE, flags: 0, glyphHint: 0 };
    }
    if (code === 'v') {
      return {
        shade: 0.28 + n * 0.15,
        color: VGA.RED,
        flags: SURFACE_FLAG_FEATURE_ACCENT,
        glyphHint: 4,
      };
    }
    if (code === 'd') {
      return {
        shade: 0.36 + n * 0.2,
        color: VGA.RED,
        flags: 0,
        glyphHint: cr.rim > 0.35 ? 1 : 0,
      };
    }
    if (code === 'b') {
      return {
        shade: 0.72 + n * 0.24,
        color: VGA.BRIGHT_RED,
        flags: 0,
        glyphHint: 0,
      };
    }
    return {
      shade: 0.56 + n * 0.25 - cr.depth * 0.1,
      color: n > 0.62 ? VGA.BRIGHT_RED : VGA.BROWN,
      flags: 0,
      glyphHint: cr.rim > 0.38 ? 1 : 0,
    };
  }

  // 5. VENUS [REAL sulfuric swirl cloud deck]
  if (id === 'sol_venus') {
    const swirl = fbm3(nx * 2.2 + Math.cos(latDeg * 0.05) * 0.6, ny * 2.2, nz * 5.2, seed, Math.min(octaves, 4));
    const chevron = Math.sin((latDeg * 0.09) + Math.cos(lonDeg * Math.PI / 180) * 1.4) * 0.5 + 0.5;
    const tone = 0.58 + swirl * 0.25 + chevron * 0.15;
    return {
      shade: Math.min(1, tone),
      color: tone > 0.85 ? VGA.WHITE : tone > 0.68 ? VGA.YELLOW : VGA.BROWN,
      flags: 0,
      glyphHint: 4,
    };
  }

  // 6. MERCURY [REAL cratered gray]
  if (id === 'sol_mercury') {
    const n = fbm3(nx * 6, ny * 6, nz * 6, seed, octaves);
    const crBig = evalCraters3(nx, ny, nz, 5.0, seed + 17);
    const crSmall = evalCraters3(nx, ny, nz, 13.0, seed + 59);
    const rim = Math.max(crBig.rim, crSmall.rim);
    const depth = Math.max(crBig.depth, crSmall.depth);
    const s = Math.max(0.2, Math.min(1, 0.48 + n * 0.25 + rim * 0.22 - depth * 0.18));
    return {
      shade: s,
      color: rim > 0.35 ? VGA.WHITE : s > 0.46 ? VGA.LIGHT_GRAY : VGA.DARK_GRAY,
      flags: rim > 0.35 ? SURFACE_FLAG_CRATER_RIM : 0,
      glyphHint: crBig.rim > 0.35 ? 2 : crSmall.rim > 0.35 ? 1 : 0,
    };
  }

  // 7. JUPITER [REAL band table + Great Red Spot]
  if (id === 'sol_jupiter') {
    const turb = fbm3(nx * 3.5, ny * 3.5, nz * 9.5, seed, Math.min(octaves, 5));
    const warpedLat = latDeg + (turb - 0.5) * 7.5;
    const band = sampleBandsSmooth(JUPITER_BANDS, warpedLat, 3.2);
    // Great Red Spot near -22 deg S, lon 18 deg (with subtle real drift)
    const grsLon = (((18 - daysSinceJ2000 * 0.025) + 180) % 360 + 360) % 360 - 180;
    const dLat = (latDeg + 22) / 6.5;
    let dLon = lonDeg - grsLon;
    if (dLon > 180) dLon -= 360;
    if (dLon < -180) dLon += 360;
    const dLonEll = dLon / 13.5;
    const grsDist2 = dLat * dLat + dLonEll * dLonEll;
    if (grsDist2 <= 1.0) {
      const inner = grsDist2 < 0.45;
      return {
        shade: inner ? 0.74 : 0.62,
        color: inner ? VGA.BRIGHT_RED : VGA.RED,
        flags: SURFACE_FLAG_FEATURE_ACCENT,
        glyphHint: 0,
      };
    }
    const edgeRip = fbm3(nx * 6, ny * 6, nz * 14, seed + 44, Math.min(octaves, 5));
    const tone = Math.max(0.22, Math.min(0.96, band.tone + (edgeRip - 0.5) * 0.18 * band.turbulence));
    return {
      shade: tone,
      color: band.beltWeight > 0.5 ? VGA.BROWN : VGA.YELLOW,
      flags: 0,
      glyphHint: 0,
    };
  }

  // 8. SATURN [REAL soft bands + North Polar Hexagon]
  if (id === 'sol_saturn') {
    const turb = fbm3(nx * 2.5, ny * 2.5, nz * 8, seed, Math.min(octaves, 4));
    // North polar hexagon near 78 N (6-lobed azimuthal modulation)
    const lonRad = (lonDeg * Math.PI) / 180;
    const hexWave = latDeg > 66 ? Math.cos(6 * lonRad) * 2.8 : 0;
    const warpedLat = latDeg + (turb - 0.5) * 2.5 + hexWave;
    const band = sampleBandsSmooth(SATURN_BANDS, warpedLat, 4.0);
    const isHexEdge = latDeg > 73 && latDeg < 81 && Math.abs(Math.cos(6 * lonRad)) > 0.45;
    return {
      shade: isHexEdge ? 0.42 : band.tone,
      color: band.tone > 0.78 ? VGA.YELLOW : band.beltWeight > 0.5 ? VGA.BROWN : VGA.YELLOW,
      flags: isHexEdge ? SURFACE_FLAG_FEATURE_ACCENT : 0,
      glyphHint: 0,
    };
  }

  // 9. URANUS [REAL smooth cyan]
  if (id === 'sol_uranus') {
    const subtle = Math.cos((latDeg * Math.PI) / 90) * 0.08 + fbm3(nx * 2, ny * 2, nz * 5, seed, 2) * 0.08;
    const shade = 0.68 + subtle;
    return {
      shade,
      color: shade > 0.76 ? VGA.BRIGHT_CYAN : VGA.CYAN,
      flags: 0,
      glyphHint: 0,
    };
  }

  // 10. NEPTUNE [REAL deep blue + Great Dark Spot]
  if (id === 'sol_neptune') {
    const latBand = Math.sin((latDeg * Math.PI) / 38) * 0.1 + fbm3(nx * 2.5, ny * 2.5, nz * 7, seed, 3) * 0.14;
    const gdsLon = (((24 - daysSinceJ2000 * 0.15) + 180) % 360 + 360) % 360 - 180;
    const dLat = (latDeg + 20) / 6.0;
    let dLon = lonDeg - gdsLon;
    if (dLon > 180) dLon -= 360;
    if (dLon < -180) dLon += 360;
    if (dLat * dLat + (dLon / 12) * (dLon / 12) < 1.0) {
      return { shade: 0.25, color: VGA.BLUE, flags: SURFACE_FLAG_FEATURE_ACCENT, glyphHint: 0 };
    }
    const shade = Math.max(0.35, Math.min(0.92, 0.62 + latBand));
    return {
      shade,
      color: shade > 0.72 ? VGA.CYAN : VGA.BRIGHT_BLUE,
      flags: 0,
      glyphHint: 0,
    };
  }

  // 11. IO [sulfur plains + dark patches + active Loki/Pele hotspots]
  if (id === 'moon_io') {
    const n = fbm3(nx * 5, ny * 5, nz * 5, seed, octaves);
    const loki = Math.hypot(latDeg - 13, lonDeg + 51);
    const pele = Math.hypot(latDeg + 19, lonDeg - 105);
    const extraHot = noise3(nx * 8, ny * 8, nz * 8, seed + 555) > 0.88;
    if (loki < 6 || pele < 6 || extraHot) {
      return {
        shade: 0.95,
        color: loki < 3.5 || pele < 3.5 ? VGA.BRIGHT_RED : VGA.RED,
        flags: SURFACE_FLAG_SELF_LUMINOUS | SURFACE_FLAG_FEATURE_ACCENT,
        glyphHint: 0,
      };
    }
    if (n < 0.34) {
      return { shade: 0.28, color: VGA.DARK_GRAY, flags: 0, glyphHint: 0 };
    }
    return {
      shade: 0.55 + n * 0.4,
      color: n > 0.76 ? VGA.WHITE : n > 0.52 ? VGA.YELLOW : VGA.BROWN,
      flags: 0,
      glyphHint: 0,
    };
  }

  // 12. EUROPA [bright ice + thin brown lineae cracks]
  if (id === 'moon_europa') {
    const cracks = ridged3(nx * 4.8, ny * 4.8, nz * 4.8, seed, octaves);
    const n = fbm3(nx * 4, ny * 4, nz * 4, seed + 12, 3);
    if (cracks > 0.74) {
      return { shade: 0.48, color: VGA.BROWN, flags: SURFACE_FLAG_FEATURE_ACCENT, glyphHint: 4 };
    }
    return {
      shade: 0.76 + n * 0.22,
      color: n > 0.52 ? VGA.WHITE : VGA.LIGHT_GRAY,
      flags: 0,
      glyphHint: 0,
    };
  }

  // 13. GANYMEDE [dark & bright patches + craters]
  if (id === 'moon_ganymede') {
    const patch = fbm3(nx * 3.2, ny * 3.2, nz * 3.2, seed, octaves);
    const cr = evalCraters3(nx, ny, nz, 8, seed + 88);
    if (patch < 0.46) {
      return {
        shade: 0.36 + cr.rim * 0.25,
        color: cr.rim > 0.4 ? VGA.LIGHT_GRAY : VGA.DARK_GRAY,
        flags: cr.rim > 0.4 ? SURFACE_FLAG_CRATER_RIM : 0,
        glyphHint: cr.rim > 0.4 ? 1 : 0,
      };
    }
    return {
      shade: 0.65 + patch * 0.25,
      color: patch > 0.68 || cr.rim > 0.4 ? VGA.WHITE : VGA.LIGHT_GRAY,
      flags: 0,
      glyphHint: cr.rim > 0.4 ? 1 : 0,
    };
  }

  // 14. CALLISTO [dark, densely cratered]
  if (id === 'moon_callisto') {
    const n = fbm3(nx * 5, ny * 5, nz * 5, seed, octaves);
    const cr = evalCraters3(nx, ny, nz, 12, seed + 77);
    const isBrightRim = cr.rim > 0.32 || n > 0.8;
    return {
      shade: isBrightRim ? 0.78 : 0.26 + n * 0.2,
      color: cr.rim > 0.45 ? VGA.WHITE : isBrightRim ? VGA.LIGHT_GRAY : VGA.DARK_GRAY,
      flags: cr.rim > 0.32 ? SURFACE_FLAG_CRATER_RIM : 0,
      glyphHint: cr.rim > 0.32 ? 1 : 0,
    };
  }

  // 15. TITAN [opaque orange haze with smooth slight banding]
  if (id === 'moon_titan') {
    const band = Math.cos((latDeg * Math.PI) / 90) * 0.16 + fbm3(nx * 1.8, ny * 1.8, nz * 4.5, seed, 2) * 0.12;
    const hood = latDeg > 64 ? -0.14 : 0; // North polar hood
    const s = Math.max(0.35, Math.min(0.9, 0.56 + band + hood));
    return {
      shade: s,
      color: s > 0.64 ? VGA.YELLOW : VGA.BROWN,
      flags: 0,
      glyphHint: 0,
    };
  }

  // 16. ENCELADUS [bright white ice + south polar cyan tiger stripes]
  if (id === 'moon_enceladus') {
    const tiger = latDeg < -52 && ridged3(nx * 8.5, ny * 8.5, nz * 8.5, seed + 321, 3) > 0.74;
    if (tiger) {
      return { shade: 0.82, color: VGA.BRIGHT_CYAN, flags: SURFACE_FLAG_FEATURE_ACCENT, glyphHint: 4 };
    }
    const n = fbm3(nx * 4, ny * 4, nz * 4, seed, 3);
    return {
      shade: 0.82 + n * 0.18,
      color: n > 0.35 ? VGA.WHITE : VGA.LIGHT_GRAY,
      flags: 0,
      glyphHint: 0,
    };
  }

  // 17. PLUTO [REAL Tombaugh Regio + Cthulhu Macula]
  if (id === 'sol_pluto') {
    const code = samplePlutoCoarseMap(latDeg, lonDeg);
    const n = fbm3(nx * 4, ny * 4, nz * 4, seed, octaves);
    if (code === 'h' || code === 'i') {
      return { shade: 0.88 + n * 0.12, color: VGA.WHITE, flags: SURFACE_FLAG_FEATURE_ACCENT, glyphHint: 0 };
    }
    if (code === 'd') {
      return { shade: 0.32 + n * 0.15, color: VGA.BROWN, flags: 0, glyphHint: 0 };
    }
    return { shade: 0.56 + n * 0.22, color: VGA.LIGHT_GRAY, flags: 0, glyphHint: 0 };
  }

  // 18. TRITON & CHARON
  if (id === 'moon_triton' || id === 'moon_charon') {
    const n = fbm3(nx * 5, ny * 5, nz * 5, seed, octaves);
    if (id === 'moon_charon' && latDeg > 62) {
      return { shade: 0.38, color: VGA.BROWN, flags: SURFACE_FLAG_FEATURE_ACCENT, glyphHint: 0 };
    }
    if (id === 'moon_triton' && latDeg < -20 && ridged3(nx * 7, ny * 7, nz * 7, seed + 9, 3) > 0.78) {
      return { shade: 0.42, color: VGA.BROWN, flags: 0, glyphHint: 3 };
    }
    return {
      shade: 0.52 + n * 0.35,
      color: n > 0.64 ? VGA.WHITE : n > 0.34 ? VGA.LIGHT_GRAY : VGA.DARK_GRAY,
      flags: 0,
      glyphHint: 0,
    };
  }

  // 19. SMALL IRREGULAR MOONS & ASTEROIDS / COMETS
  if (desc.isIrregular || desc.kind === 'asteroid' || desc.kind === 'comet') {
    const n = fbm3(nx * 6, ny * 6, nz * 6, seed, octaves);
    const cr = evalCraters3(nx, ny, nz, 9, seed + 44);
    const s = Math.max(0.18, 0.34 + n * 0.25 + cr.rim * 0.25 - cr.depth * 0.15);
    return {
      shade: s,
      color: cr.rim > 0.38 ? VGA.WHITE : s > 0.42 ? VGA.LIGHT_GRAY : VGA.DARK_GRAY,
      flags: cr.rim > 0.38 ? SURFACE_FLAG_CRATER_RIM : 0,
      glyphHint: cr.rim > 0.38 ? 1 : 0,
    };
  }

  // 20. PROCEDURAL WORLDS BY TYPE [PROC]
  const n1 = fbm3(nx * 2.6, ny * 2.6, nz * 2.6, seed, octaves);
  const n2 = octaves > 4 ? fbm3(nx * 9.0, ny * 9.0, nz * 9.0, seed + 401, octaves - 2) : n1;

  if (desc.kind === 'lava world') {
    const lavaNet = ridged3(nx * 4.5, ny * 4.5, nz * 4.5, seed + 71, octaves);
    if (lavaNet > 0.69) {
      const hotCore = lavaNet > 0.82;
      return {
        shade: hotCore ? 0.98 : 0.78,
        color: hotCore ? VGA.YELLOW : lavaNet > 0.74 ? VGA.BRIGHT_RED : VGA.RED,
        flags: SURFACE_FLAG_SELF_LUMINOUS,
        glyphHint: 4,
      };
    }
    return {
      shade: 0.22 + n1 * 0.16,
      color: VGA.DARK_GRAY,
      flags: 0,
      glyphHint: 0,
    };
  }

  if (desc.kind === 'ocean') {
    // Mostly deep ocean + rare volcanic island chains + heavy clouds evaluated in live layer
    const landThresh = 0.74;
    if (n1 > landThresh) {
      return {
        shade: 0.62 + n2 * 0.25,
        color: n2 > 0.6 ? VGA.BROWN : VGA.GREEN,
        flags: 0,
        glyphHint: 0,
      };
    }
    return {
      shade: 0.42 + n1 * 0.32,
      color: n1 > 0.56 ? VGA.BRIGHT_BLUE : VGA.BLUE,
      flags: 0,
      glyphHint: 4,
    };
  }

  if (desc.kind === 'gas giant' || desc.kind === 'hot Jupiter') {
    const isHot = desc.kind === 'hot Jupiter';
    const bandFreq = 6 + (seed % 5);
    const bandWave = Math.sin(((latDeg + (n1 - 0.5) * 18) * Math.PI * bandFreq) / 180);
    // 0-3 storm ovals
    const stormCount = seed % 4;
    for (let sIdx = 0; sIdx < stormCount; sIdx++) {
      const sLat = -38 + ((seed >> (sIdx * 4)) % 76);
      const sLon = -150 + ((seed >> (sIdx * 5 + 3)) % 300);
      const dLat = (latDeg - sLat) / 6;
      let dLon = lonDeg - sLon;
      if (dLon > 180) dLon -= 360;
      if (dLon < -180) dLon += 360;
      if (dLat * dLat + (dLon / 12) * (dLon / 12) < 1.0) {
        return {
          shade: 0.82,
          color: isHot ? VGA.YELLOW : VGA.BRIGHT_RED,
          flags: SURFACE_FLAG_FEATURE_ACCENT,
          glyphHint: 0,
        };
      }
    }
    const tone = 0.56 + bandWave * 0.32;
    return {
      shade: Math.max(0.25, Math.min(0.95, tone)),
      color: isHot
        ? (bandWave > 0 ? VGA.BRIGHT_RED : VGA.RED)
        : (bandWave > 0 ? VGA.YELLOW : VGA.BROWN),
      flags: isHot && bandWave > 0.45 ? SURFACE_FLAG_SELF_LUMINOUS : 0,
      glyphHint: 0,
    };
  }

  if (desc.kind === 'ice giant' || desc.kind === 'mini-Neptune') {
    const band = Math.sin(((latDeg + (n1 - 0.5) * 8) * Math.PI * 5) / 180) * 0.16;
    const tone = 0.65 + band;
    return {
      shade: Math.max(0.35, Math.min(0.92, tone)),
      color: tone > 0.72 ? VGA.BRIGHT_CYAN : tone > 0.52 ? VGA.CYAN : VGA.BLUE,
      flags: 0,
      glyphHint: 0,
    };
  }

  // Ice world (cold terrestrial/dwarf/icy moon)
  if (desc.teqK < 155 || (desc.kind === 'moon' && desc.albedo > 0.45)) {
    const cracks = ridged3(nx * 5, ny * 5, nz * 5, seed + 19, octaves);
    if (cracks > 0.74) {
      return { shade: 0.52, color: VGA.CYAN, flags: 0, glyphHint: 4 };
    }
    return {
      shade: 0.7 + n1 * 0.26,
      color: n1 > 0.55 ? VGA.WHITE : VGA.BRIGHT_CYAN,
      flags: 0,
      glyphHint: 0,
    };
  }

  // Procedural terrestrial / super-Earth (continents, ocean fraction, temperature ice caps)
  if (desc.hasAtmosphere && desc.teqK >= 220 && desc.teqK <= 370) {
    const iceLat = Math.max(25, Math.min(88, 72 - (288 - desc.teqK) * 0.6));
    if (absLat > iceLat + (n1 - 0.5) * 10) {
      return { shade: 0.9, color: VGA.WHITE, flags: 0, glyphHint: 0 };
    }
    const seaLevel = 0.38 + (seed % 25) * 0.01;
    if (n1 < seaLevel) {
      return {
        shade: 0.4 + n1 * 0.35,
        color: n1 > seaLevel - 0.08 ? VGA.BRIGHT_BLUE : VGA.BLUE,
        flags: 0,
        glyphHint: 0,
      };
    }
    const arid = absLat < 30 && n2 > 0.55;
    return {
      shade: 0.52 + n2 * 0.34,
      color: n1 > 0.8 ? VGA.LIGHT_GRAY : arid ? VGA.BROWN : VGA.GREEN,
      flags: 0,
      glyphHint: 0,
    };
  }

  // Desert / rocky cratered body (default fallback for airless rocky worlds & moons)
  const cr = evalCraters3(nx, ny, nz, 8, seed + 131);
  const s = Math.max(0.22, Math.min(0.95, 0.46 + n1 * 0.25 + cr.rim * 0.22 - cr.depth * 0.14));
  return {
    shade: s,
    color: cr.rim > 0.38 ? VGA.LIGHT_GRAY : desc.albedo > 0.22 ? VGA.BROWN : VGA.DARK_GRAY,
    flags: cr.rim > 0.38 ? SURFACE_FLAG_CRATER_RIM : 0,
    glyphHint: cr.rim > 0.38 ? 1 : 0,
  };
}

/**
 * Generates the cached 256x128 equirectangular surface map for a body.
 */
export function buildSurfaceMap256x128(desc: SurfaceBodyDescriptor): EquirectSurfaceMap {
  const w = SURFACE_MAP_W;
  const h = SURFACE_MAP_H;
  const n = w * h;
  const shade = new Float32Array(n);
  const color = new Uint8Array(n);
  const flags = new Uint8Array(n);
  const glyphHint = new Uint8Array(n);

  for (let row = 0; row < h; row++) {
    const latDeg = 90 - ((row + 0.5) / h) * 180;
    for (let col = 0; col < w; col++) {
      const lonDeg = ((col + 0.5) / w - 0.5) * 360;
      const [nx, ny, nz] = latLonToUnitVec(latDeg, lonDeg);
      const sample = evaluateSurfacePoint(desc, nx, ny, nz, latDeg, lonDeg, 4, 0);
      const idx = row * w + col;
      shade[idx] = sample.shade;
      color[idx] = sample.color;
      flags[idx] = sample.flags;
      glyphHint[idx] = sample.glyphHint;
    }
  }

  return { width: w, height: h, shade, color, flags, glyphHint };
}

// Backward-compatible alias for existing callers/workers/tests
export const buildSurfaceMap128x64 = buildSurfaceMap256x128;
