import type { VgaColor } from './config';
import {
  BODY_RELIEF_TABLE,
  getTerrainConfigForBody,
  type BodyTerrainConfig,
  type LiquidSurfaceType,
  SURFACE_RAMPS,
  type SurfaceRampKey,
} from './landingConfig';
import {
  sampleEarthCoarseMap,
  sampleLunaCoarseMap,
  sampleMarsCoarseMap,
  samplePlutoCoarseMap,
} from './planetMaps';
import {
  fbm3,
  hashString32,
  noise3,
  ridged3,
  type SurfaceBodyDescriptor,
} from './planetSurface';

/**
 * ============================================================================
 * ASCII GALAXY — UNIFIED SPHERICAL TERRAIN FUNCTION (3D NOISE + COARSE MAPS)
 *
 * Pure worker-safe module (no DOM, no window).
 * Provides deterministic height(bodyId, unitVector) in metres across the
 * entire unit sphere with zero lat/lon seam and zero polar pinching.
 * Matches the orbital disc coarse maps & recipes from orbit down to 1 m.
 * ============================================================================
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface EnuFrame {
  latDeg: number;
  lonDeg: number;
  U: Vec3; // outward normal at reference site
  E: Vec3; // local East unit vector
  N: Vec3; // local North unit vector
}

export interface TerrainSampleResult {
  heightM: number;
  rawHeightM: number;
  isLiquid: boolean;
  isFrozenLiquid: boolean;
  liquidType: LiquidSurfaceType;
  rampKey: SurfaceRampKey;
  color: VgaColor;
  featureCode: string;
  boulderDensity: number;
  craterRim: number;
}

export interface EnuTerrainSample extends TerrainSampleResult {
  slopeDeg: number;
  normalE: number;
  normalN: number;
  normalU: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  if (e1 <= e0) return x >= e1 ? 1 : 0;
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hashInt3Float(ix: number, iy: number, iz: number, seed: number): number {
  let h = (seed ^ 0x9e3779b9) | 0;
  h = Math.imul(h ^ (ix | 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h ^ (iy | 0), 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h ^ (iz | 0), 0x27d4eb2f);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export function unitVecFromLatLon(latDeg: number, lonDeg: number): Vec3 {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const cl = Math.cos(lat);
  return {
    x: cl * Math.cos(lon),
    y: cl * Math.sin(lon),
    z: Math.sin(lat),
  };
}

export function latLonFromUnitVec(ux: number, uy: number, uz: number): { latDeg: number; lonDeg: number } {
  const len = Math.hypot(ux, uy, uz) || 1;
  const x = ux / len;
  const y = uy / len;
  const z = clamp(uz / len, -1, 1);
  const latDeg = (Math.asin(z) * 180) / Math.PI;
  const lonDeg = (Math.atan2(y, x) * 180) / Math.PI;
  return { latDeg, lonDeg };
}

export function buildEnuFrame(latDeg: number, lonDeg: number): EnuFrame {
  const U = unitVecFromLatLon(latDeg, lonDeg);
  // East = normalize(Z_pole x U); handle near-polar smoothly
  const lonRad = (lonDeg * Math.PI) / 180;
  let ex = -Math.sin(lonRad);
  let ey = Math.cos(lonRad);
  let ez = 0;
  const eLen = Math.hypot(ex, ey, ez);
  if (eLen < 1e-8) {
    ex = 0;
    ey = 1;
    ez = 0;
  } else {
    ex /= eLen;
    ey /= eLen;
  }
  const E: Vec3 = { x: ex, y: ey, z: ez };
  // North = U x E
  const N: Vec3 = {
    x: U.y * E.z - U.z * E.y,
    y: U.z * E.x - U.x * E.z,
    z: U.x * E.y - U.y * E.x,
  };
  return { latDeg, lonDeg, U, E, N };
}

/**
 * Maps local ENU horizontal offset (eastM, northM) onto the sphere unit vector
 * via exact great-circle geodesic displacement, preventing seam or flat-projection breakdown
 * even when circumnavigating tiny asteroids/comets.
 */
export function enuOffsetToUnitVec(
  frame: EnuFrame,
  radiusM: number,
  eastM: number,
  northM: number
): Vec3 {
  const r = Math.max(100, radiusM);
  const d = Math.hypot(eastM, northM);
  if (d < 1e-6) return frame.U;
  const theta = d / r;
  if (theta < 1e-3) {
    // High-precision small-angle approximation (avoids sin(theta)/theta cancellation)
    const invR = 1 / r;
    const vx = frame.U.x + (frame.E.x * eastM + frame.N.x * northM) * invR;
    const vy = frame.U.y + (frame.E.y * eastM + frame.N.y * northM) * invR;
    const vz = frame.U.z + (frame.E.z * eastM + frame.N.z * northM) * invR;
    const len = Math.hypot(vx, vy, vz) || 1;
    return { x: vx / len, y: vy / len, z: vz / len };
  }
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const dirE = eastM / d;
  const dirN = northM / d;
  const tx = frame.E.x * dirE + frame.N.x * dirN;
  const ty = frame.E.y * dirE + frame.N.y * dirN;
  const tz = frame.E.z * dirE + frame.N.z * dirN;
  const vx = frame.U.x * cosT + tx * sinT;
  const vy = frame.U.y * cosT + ty * sinT;
  const vz = frame.U.z * cosT + tz * sinT;
  const len = Math.hypot(vx, vy, vz) || 1;
  return { x: vx / len, y: vy / len, z: vz / len };
}

/**
 * Smooth 4-corner bilinear sampler around a coarse char-map point with wraparound
 * in longitude and smooth pole blending so there is zero grid staircase on landing.
 */
function sampleCoarseWeights(
  sampler: (lat: number, lon: number) => string,
  latDeg: number,
  lonDeg: number,
  stepLatDeg: number,
  stepLonDeg: number
): Record<string, number> {
  const weights: Record<string, number> = {};
  const gLat = clamp(latDeg, -89.99, 89.99);
  const latIdx = (90 - gLat) / stepLatDeg - 0.5;
  const lonWrapped = ((((lonDeg + 180) % 360) + 360) % 360) - 180;
  const lonIdx = (lonWrapped + 180) / stepLonDeg - 0.5;

  const r0 = Math.floor(latIdx);
  const c0 = Math.floor(lonIdx);
  const fr = clamp(latIdx - r0, 0, 1);
  const fc = clamp(lonIdx - c0, 0, 1);

  const nRows = Math.round(180 / stepLatDeg);
  const nCols = Math.round(360 / stepLonDeg);

  const add = (r: number, c: number, w: number) => {
    const rr = clamp(r, 0, nRows - 1);
    const cc = ((c % nCols) + nCols) % nCols;
    const sampleLat = 90 - ((rr + 0.5) / nRows) * 180;
    const sampleLon = ((cc + 0.5) / nCols - 0.5) * 360;
    const ch = sampler(sampleLat, sampleLon);
    weights[ch] = (weights[ch] ?? 0) + w;
  };

  add(r0, c0, (1 - fr) * (1 - fc));
  add(r0, c0 + 1, (1 - fr) * fc);
  add(r0 + 1, c0, fr * (1 - fc));
  add(r0 + 1, c0 + 1, fr * fc);
  return weights;
}

/**
 * Multi-feature 3D crater evaluator (floor, rim, central peak, radial ejecta rays).
 * Evaluated on 3D integer lattice around unit sphere (no lat/lon distortion).
 */
function evalDetailedCraters3(
  ux: number,
  uy: number,
  uz: number,
  scale: number,
  seed: number,
  densityProb: number,
  withEjecta: boolean
): { deltaNorm: number; rim: number; peak: number; ejecta: number } {
  const sx = ux * scale;
  const sy = uy * scale;
  const sz = uz * scale;
  const ix = Math.floor(sx);
  const iy = Math.floor(sy);
  const iz = Math.floor(sz);

  let deltaNorm = 0;
  let bestRim = 0;
  let bestPeak = 0;
  let bestEjecta = 0;

  for (let dz = -1; dz <= 1; dz++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx;
        const cy = iy + dy;
        const cz = iz + dz;
        const h = hashInt3Float(cx, cy, cz, seed);
        if (h > densityProb) continue;

        const px = cx + 0.2 + 0.6 * hashInt3Float(cx, cy, cz, seed + 17);
        const py = cy + 0.2 + 0.6 * hashInt3Float(cx, cy, cz, seed + 31);
        const pz = cz + 0.2 + 0.6 * hashInt3Float(cx, cy, cz, seed + 53);
        const vx = sx - px;
        const vy = sy - py;
        const vz = sz - pz;
        const d = Math.hypot(vx, vy, vz);
        const rad = 0.22 + 0.28 * hashInt3Float(cx, cy, cz, seed + 79);
        if (d > rad * 2.4) continue;

        const u = d / rad;
        if (u < 0.82) {
          // Flat-bottomed / parabolic bowl
          const bowl = -0.34 * (1 - (u / 0.82) * (u / 0.82));
          // Central peak for larger craters (rad > 0.34)
          let peak = 0;
          if (rad > 0.34 && u < 0.24) {
            peak = 0.20 * (1 - u / 0.24);
            if (peak > bestPeak) bestPeak = peak;
          }
          deltaNorm += bowl + peak;
        } else if (u < 1.25) {
          // Raised crater rim sloping smoothly into ejecta blanket
          const rimProfile = u < 0.96
            ? smoothstep(0.82, 0.96, u)
            : 1 - smoothstep(0.96, 1.25, u);
          const rimH = 0.22 * rimProfile;
          deltaNorm += rimH;
          if (rimProfile > bestRim) bestRim = rimProfile;
        } else if (withEjecta && h < densityProb * 0.28 && d < rad * 2.4) {
          // Subtle radial rays outward from fresh craters
          const ang = Math.atan2(vy - vz * 0.3, vx + vz * 0.5);
          const rayWave = 0.5 + 0.5 * Math.cos(ang * 7 + cx * 3.1 + cy * 1.7);
          const fadeOut = 1 - smoothstep(1.25, 2.4, u);
          const ej = rayWave * fadeOut * 0.6;
          if (ej > bestEjecta) bestEjecta = ej;
        }
      }
    }
  }

  return { deltaNorm, rim: bestRim, peak: bestPeak, ejecta: bestEjecta };
}

/**
 * Fallback minimal SurfaceBodyDescriptor from bodyId alone so `height(bodyId, unitVector)`
 * works cleanly from tests, workers, or callers holding only an ID.
 */
export function getFallbackDescriptorById(bodyId: string): SurfaceBodyDescriptor {
  const cfg = BODY_RELIEF_TABLE[bodyId];
  const isMoon = bodyId.startsWith('moon_');
  const isComet = bodyId === 'sol_halley' || bodyId === 'sol_halebopp' || bodyId === 'sol_67p';
  const isAsteroid = bodyId === 'sol_vesta' || bodyId === 'sol_pallas' || bodyId === 'moon_phobos' || bodyId === 'moon_deimos' || bodyId === 'moon_proteus';
  const radiusByKnownId: Record<string, number> = {
    sol_mercury: 2_439_700,
    sol_venus: 6_051_800,
    sol_earth: 6_371_000,
    sol_mars: 3_389_500,
    sol_ceres: 469_730,
    sol_vesta: 262_700,
    sol_pallas: 256_000,
    sol_pluto: 1_188_300,
    sol_haumea: 780_000,
    sol_makemake: 715_000,
    sol_eris: 1_163_000,
    sol_halley: 5_500,
    sol_halebopp: 30_000,
    sol_67p: 2_000,
    moon_luna: 1_737_400,
    moon_phobos: 11_267,
    moon_deimos: 6_200,
    moon_io: 1_821_600,
    moon_europa: 1_560_800,
    moon_ganymede: 2_634_100,
    moon_callisto: 2_410_300,
    moon_mimas: 198_200,
    moon_enceladus: 252_100,
    moon_tethys: 531_100,
    moon_dione: 561_400,
    moon_rhea: 763_800,
    moon_titan: 2_574_700,
    moon_iapetus: 734_500,
    moon_miranda: 235_800,
    moon_ariel: 578_900,
    moon_umbriel: 584_700,
    moon_titania: 788_400,
    moon_oberon: 761_400,
    moon_triton: 1_353_400,
    moon_proteus: 210_000,
    moon_charon: 606_000,
  };
  return {
    id: bodyId,
    name: bodyId,
    kind: isComet ? 'comet' : isAsteroid && !isMoon ? 'asteroid' : isMoon ? 'moon' : 'terrestrial',
    provenance: cfg?.provenance ?? 'PROC',
    radiusM: radiusByKnownId[bodyId] ?? 6_371_000,
    rotationPeriodHr: 24,
    axialTiltDeg: 0,
    tidalLocked: isMoon,
    albedo: 0.25,
    teqK: bodyId === 'sol_earth' ? 288 : bodyId === 'sol_venus' ? 737 : bodyId === 'moon_titan' ? 94 : 200,
    hasAtmosphere: bodyId === 'sol_earth' || bodyId === 'sol_mars' || bodyId === 'sol_venus' || bodyId === 'moon_titan',
    atmospherePressureAtm: bodyId === 'sol_earth' ? 1 : bodyId === 'sol_venus' ? 92 : bodyId === 'moon_titan' ? 1.45 : bodyId === 'sol_mars' ? 0.006 : 0,
    rings: null,
    isIrregular: isAsteroid || isComet,
  };
}

/**
 * Canonical spherical terrain evaluator: given unit vector `(ux, uy, uz)` and body descriptor,
 * returns height in metres plus surface material ramp, liquid state, and feature hints.
 */
export function evalTerrainPoint(
  desc: SurfaceBodyDescriptor,
  uxIn: number,
  uyIn: number,
  uzIn: number,
  octaves = 7
): TerrainSampleResult {
  const len = Math.hypot(uxIn, uyIn, uzIn) || 1;
  const ux = uxIn / len;
  const uy = uyIn / len;
  const uz = uzIn / len;

  const cfg: BodyTerrainConfig = getTerrainConfigForBody(desc);
  const seed = hashString32(desc.id);
  const { latDeg, lonDeg } = latLonFromUnitVec(ux, uy, uz);
  const absLat = Math.abs(latDeg);

  // Domain warp vector on unit sphere for natural continents/chains/dunes
  const wx = fbm3(ux * 3.1 + 1.3, uy * 3.1, uz * 3.1, seed + 19, 3) - 0.5;
  const wy = fbm3(ux * 3.1, uy * 3.1 + 2.7, uz * 3.1, seed + 37, 3) - 0.5;
  const wz = fbm3(ux * 3.1, uy * 3.1, uz * 3.1 + 4.1, seed + 61, 3) - 0.5;
  const dx = ux + wx * 0.22;
  const dy = uy + wy * 0.22;
  const dz = uz + wz * 0.22;

  const macro = fbm3(dx * 2.6, dy * 2.6, dz * 2.6, seed, Math.min(octaves, 4));
  const medium = fbm3(dx * 8.5, dy * 8.5, dz * 8.5, seed + 101, Math.min(octaves, 5));
  const fine = octaves >= 5 ? fbm3(ux * 34.0, uy * 34.0, uz * 34.0, seed + 211, Math.min(octaves - 3, 4)) : medium;
  const micro = octaves >= 7 ? fbm3(ux * 160.0, uy * 160.0, uz * 160.0, seed + 313, 3) : fine;
  const ridge = ridged3(dx * 5.2, dy * 5.2, dz * 5.2, seed + 409, Math.min(octaves, 5));
  const riverVal = Math.abs(fbm3(dx * 7.5, dy * 7.5, dz * 7.5, seed + 503, 4) - 0.5) * 2;

  let rawH = 0;
  let rampKey: SurfaceRampKey = cfg.primaryRamp;
  let featureCode = 'plains';
  let boulderDensity = 0.08;
  let craterRim = 0;

  const R = cfg.maxReliefM;
  const rough = cfg.roughness;

  // --------------------------------------------------------------------------
  // BODY-SPECIFIC REAL COARSE MAPS + TYPE RECIPES
  // --------------------------------------------------------------------------
  if (desc.id === 'sol_earth') {
    const w = sampleCoarseWeights(sampleEarthCoarseMap, latDeg, lonDeg, 4, 4);
    const oceanW = w['.'] ?? 0;
    const mtnW = w['m'] ?? 0;
    const desW = w['d'] ?? 0;
    const iceW = w['i'] ?? 0;
    const grassW = (w['g'] ?? 0) + (w['c'] ?? 0);

    // Smooth shoreline perturbation matching orbital disc shoreline noise
    const coastNoise = (medium - 0.5) * 0.28 + (fine - 0.5) * 0.08;
    const landScore = (1 - oceanW) + coastNoise - 0.48;

    if (landScore < 0 && iceW < 0.55) {
      // Continental shelf dropping gently to abyssal ocean floor
      rawH = Math.max(-4_200, landScore * 5_500 + (medium - 0.5) * 400);
      featureCode = 'ocean';
    } else {
      const baseCont = Math.max(25, landScore * 1_650);
      const mtnBoost = mtnW * (2_200 + ridge * 5_800);
      const hillDetail = (medium - 0.45) * 750 * rough + (fine - 0.5) * 260 + (micro - 0.5) * 65;
      // River valleys cut cleanly across lowland grass plains
      const riverCut = riverVal < 0.06 && mtnW < 0.25 && desW < 0.25
        ? -(1 - riverVal / 0.06) * Math.min(180, baseCont * 0.75)
        : 0;
      // Desert dunes in low-lat dry zones
      const duneRip = desW > 0.35
        ? Math.sin((ux * 95 + uy * 75 + medium * 4) * Math.PI) * 22 * desW
        : 0;
      const iceCap = Math.max(iceW, smoothstep(74, 82, absLat + (medium - 0.5) * 6));
      rawH = baseCont + mtnBoost + hillDetail + riverCut + duneRip + iceCap * 1_800;

      if (iceCap > 0.55 || rawH > 4_400) {
        rampKey = 'ice';
        featureCode = 'ice';
      } else if (mtnW > 0.35 || rawH > 2_000) {
        rampKey = 'rock';
        featureCode = 'mountain';
        boulderDensity = 0.25;
      } else if (desW > 0.42 && grassW < 0.4) {
        rampKey = 'sand';
        featureCode = 'desert';
      } else if (riverCut < -20) {
        rampKey = 'crust';
        featureCode = 'river';
      } else {
        rampKey = 'crust';
        featureCode = 'land';
      }
    }
  } else if (desc.id === 'moon_luna') {
    const w = sampleCoarseWeights(sampleLunaCoarseMap, latDeg, lonDeg, 5, 5);
    const mareW = w['m'] ?? 0;
    const rayW = w['r'] ?? 0;
    const crBig = evalDetailedCraters3(ux, uy, uz, 4.5, seed + 101, 0.42, true);
    const crMed = evalDetailedCraters3(ux, uy, uz, 12.0, seed + 202, 0.48 - mareW * 0.24, true);
    const crSmall = octaves >= 5 ? evalDetailedCraters3(ux, uy, uz, 48.0, seed + 303, 0.45 - mareW * 0.18, false) : { deltaNorm: 0, rim: 0, peak: 0, ejecta: 0 };

    // Maria basins are flat & depressed (-2800..-600 m); highlands are older, taller, denser craters
    const baseH = -2_300 * mareW + 1_650 * (1 - mareW) + (macro - 0.5) * 1_400;
    const craterM =
      crBig.deltaNorm * 3_400 +
      crMed.deltaNorm * 1_100 +
      crSmall.deltaNorm * 240;
    const microRegolith = (fine - 0.5) * 110 + (micro - 0.5) * 28;
    rawH = baseH + craterM + microRegolith;
    craterRim = Math.max(crBig.rim, crMed.rim, crSmall.rim);

    if (rayW > 0.35 || crBig.ejecta > 0.25) {
      rampKey = 'rock';
      featureCode = 'ejecta';
    } else if (mareW > 0.55 && craterRim < 0.25) {
      rampKey = 'crust';
      featureCode = 'maria';
      boulderDensity = 0.05;
    } else {
      rampKey = 'regolith';
      featureCode = craterRim > 0.35 ? 'crater_rim' : crBig.peak > 0.05 ? 'crater_peak' : 'highlands';
      boulderDensity = 0.16 + craterRim * 0.25;
    }
  } else if (desc.id === 'sol_mars') {
    const w = sampleCoarseWeights(sampleMarsCoarseMap, latDeg, lonDeg, 5, 5);
    const volcW = w['v'] ?? 0;
    const darkW = w['d'] ?? 0;
    const brightW = w['b'] ?? 0;
    const iceW = w['i'] ?? 0;

    // Explicit real template boost for Olympus Mons (~18.6N, -133.8W) & Valles Marineris (~-13.9S, -59.2W)
    const dOlympus = Math.hypot(latDeg - 18.6, lonDeg + 133.8);
    const olympusBoost = dOlympus < 11 ? 16_500 * Math.pow(Math.max(0, 1 - dOlympus / 11), 1.45) : 0;

    // Valles Marineris canyon trench (~4000 km long along lat -13.9, lon -90..-40)
    const inVmLon = lonDeg > -92 && lonDeg < -38;
    const vmCenterLat = -13.8 + Math.sin(lonDeg * 0.08) * 1.4;
    const vmDistLat = Math.abs(latDeg - vmCenterLat);
    const vmTrench = inVmLon && vmDistLat < 3.6
      ? -6_200 * Math.pow(1 - vmDistLat / 3.6, 1.3)
      : 0;

    const northLowland = smoothstep(10, 48, latDeg) * -2_600;
    const cr = evalDetailedCraters3(ux, uy, uz, 8.0, seed + 303, 0.34, false);
    const crSmall = octaves >= 5 ? evalDetailedCraters3(ux, uy, uz, 36.0, seed + 355, 0.3, false) : { deltaNorm: 0, rim: 0, peak: 0, ejecta: 0 };

    const duneField = darkW > 0.3 ? Math.sin((ux * 110 + uz * 90 + medium * 3) * Math.PI) * 18 : 0;
    const iceCap = Math.max(iceW, smoothstep(76, 83, absLat + (medium - 0.5) * 5));

    rawH =
      northLowland +
      volcW * (5_500 + (1 - ridge) * 2_200) +
      olympusBoost +
      vmTrench +
      brightW * 1_600 -
      darkW * 900 +
      (macro - 0.5) * 1_800 +
      (medium - 0.5) * 650 +
      (fine - 0.5) * 140 +
      (micro - 0.5) * 35 +
      cr.deltaNorm * 1_150 +
      crSmall.deltaNorm * 180 +
      duneField +
      iceCap * 1_800;

    craterRim = Math.max(cr.rim, crSmall.rim);
    if (iceCap > 0.55) {
      rampKey = 'ice';
      featureCode = 'polar_ice';
    } else if (vmTrench < -1_500) {
      rampKey = 'dust';
      featureCode = 'canyon';
      boulderDensity = 0.28;
    } else if (olympusBoost > 3_500 || volcW > 0.4) {
      rampKey = 'dust';
      featureCode = 'volcano';
      boulderDensity = 0.14;
    } else if (darkW > 0.45) {
      rampKey = 'crust';
      featureCode = 'basalt_plains';
    } else {
      rampKey = 'sand';
      featureCode = 'dust_plains';
    }
  } else if (desc.id === 'sol_pluto' || cfg.recipe === 'pluto') {
    const isPluto = desc.id === 'sol_pluto';
    const w = isPluto ? sampleCoarseWeights(samplePlutoCoarseMap, latDeg, lonDeg, 7.5, 7.5) : {};
    const heartW = w['h'] ?? (macro > 0.62 ? 1 : 0);
    const darkW = w['d'] ?? (macro < 0.36 ? 1 : 0);
    const cr = evalDetailedCraters3(ux, uy, uz, 8.5, seed + 511, 0.35 * (1 - heartW * 0.9), false);

    // Nitrogen plains (Sputnik Planitia) are remarkably flat convective polygons
    const flatPlainH = -1_400 + (micro - 0.5) * 24;
    const mountainH = (1 - heartW) * (ridge * 4_200 + (medium - 0.45) * 1_400) + cr.deltaNorm * 950;
    rawH = flatPlainH * heartW + (mountainH + (darkW > 0.4 ? -300 : 800)) * (1 - heartW);
    craterRim = cr.rim;

    if (heartW > 0.48) {
      rampKey = 'nitrogenIce';
      featureCode = 'nitrogen_plain';
      boulderDensity = 0.02;
    } else if (darkW > 0.45) {
      rampKey = 'crust';
      featureCode = 'tholin_crust';
    } else {
      rampKey = 'ice';
      featureCode = 'ice_mountains';
      boulderDensity = 0.18;
    }
  } else {
    // ------------------------------------------------------------------------
    // GENERAL RECIPE ENGINE (Mercury, Io, Europa, Enceladus, Titan, Venus,
    // Ocean Worlds, Lava Worlds, Asteroids, Comets, Exoplanets)
    // ------------------------------------------------------------------------
    switch (cfg.recipe) {
      case 'terrestrial': {
        const seaFrac = 0.42 + (seed % 19) * 0.01;
        const cont = macro + (medium - 0.5) * 0.25 - seaFrac;
        const mtn = ridge > 0.62 ? (ridge - 0.62) * R * 1.45 : 0;
        const riv = riverVal < 0.07 && cont > 0.04 ? -(1 - riverVal / 0.07) * 140 : 0;
        const desertBelt = absLat < 28 && medium > 0.52 ? 1 : 0;
        const dune = desertBelt ? Math.sin((ux * 85 + uy * 70) * Math.PI) * 18 : 0;
        rawH = cont * R * 0.55 + mtn + riv + dune + (fine - 0.5) * 220 * rough + (micro - 0.5) * 45;
        if (absLat > 74 + (macro - 0.5) * 10 || rawH > R * 0.55) {
          rampKey = 'ice';
          featureCode = 'ice';
        } else if (mtn > R * 0.18) {
          rampKey = 'rock';
          featureCode = 'mountain';
          boulderDensity = 0.22;
        } else if (desertBelt) {
          rampKey = 'sand';
          featureCode = 'desert';
        } else {
          rampKey = 'crust';
          featureCode = riv < -20 ? 'river' : 'land';
        }
        break;
      }

      case 'ocean': {
        // Volcanic island arcs & deep seabed
        const islandScore = macro * 0.72 + ridge * 0.35 - 0.78;
        rawH = islandScore * R * 0.9 + (fine - 0.5) * 280 * rough;
        rampKey = rawH > 0 ? 'rock' : 'water';
        featureCode = rawH > 0 ? 'island' : 'ocean';
        break;
      }

      case 'cratered': {
        const cr1 = evalDetailedCraters3(ux, uy, uz, 4.8, seed + 17, 0.46, true);
        const cr2 = evalDetailedCraters3(ux, uy, uz, 13.0, seed + 59, 0.5, true);
        const cr3 = octaves >= 5 ? evalDetailedCraters3(ux, uy, uz, 44.0, seed + 97, 0.44, false) : { deltaNorm: 0, rim: 0, peak: 0, ejecta: 0 };
        rawH =
          (macro - 0.5) * R * 0.45 +
          (medium - 0.5) * R * 0.14 * rough +
          (cr1.deltaNorm * 0.45 + cr2.deltaNorm * 0.18 + cr3.deltaNorm * 0.04) * R +
          (fine - 0.5) * 110 * rough +
          (micro - 0.5) * 25;
        craterRim = Math.max(cr1.rim, cr2.rim, cr3.rim);
        rampKey = cfg.primaryRamp;
        featureCode = craterRim > 0.32 ? 'crater_rim' : cr1.peak > 0.05 ? 'crater_peak' : 'crater_plains';
        boulderDensity = 0.15 + craterRim * 0.25;
        break;
      }

      case 'ice_cracks': {
        // Europa: smooth icy shell cut by intersecting reddish-brown tectonic troughs
        const lineae = ridged3(ux * 5.2, uy * 5.2, uz * 5.2, seed, Math.min(octaves, 5));
        const crackDepth = lineae > 0.73 ? -((lineae - 0.73) / 0.27) * R * 0.42 : 0;
        const cr = evalDetailedCraters3(ux, uy, uz, 9.0, seed + 88, 0.22, false);
        rawH = (macro - 0.5) * R * 0.25 + crackDepth + cr.deltaNorm * R * 0.2 + (fine - 0.5) * 35 * rough;
        craterRim = cr.rim;
        if (lineae > 0.73) {
          rampKey = cfg.secondaryRamp;
          featureCode = 'crack';
        } else {
          rampKey = cfg.primaryRamp;
          featureCode = 'ice_plain';
        }
        boulderDensity = lineae > 0.73 ? 0.16 : 0.04;
        break;
      }

      case 'tiger_stripes': {
        // Enceladus: bright smooth cryo-ice + deep cyan south polar tiger stripes
        const stripe = latDeg < -52 ? ridged3(ux * 8.5, uy * 8.5, uz * 8.5, seed + 321, 4) : 0;
        const isStripe = stripe > 0.72;
        rawH = (macro - 0.5) * R * 0.28 - (isStripe ? (stripe - 0.72) * R * 1.1 : 0) + (fine - 0.5) * 40;
        rampKey = isStripe ? 'nitrogenIce' : 'ice';
        featureCode = isStripe ? 'tiger_stripe' : 'cryo_ice';
        boulderDensity = isStripe ? 0.22 : 0.05;
        break;
      }

      case 'volcanic_sulfur': {
        // Io: Loki Patera (13N, -51W), Pele (-19S, 105E), plus silicate mountains & sulfur flats
        const loki = Math.hypot(latDeg - 13, lonDeg + 51);
        const pele = Math.hypot(latDeg + 19, lonDeg - 105);
        const hotPatera = Math.min(loki, pele) < 6.5 || noise3(ux * 8, uy * 8, uz * 8, seed + 555) > 0.87;
        const calderaPit = hotPatera ? -850 : 0;
        const mtnBoost = ridge > 0.72 ? (ridge - 0.72) * R * 1.9 : 0;
        rawH = calderaPit + (macro - 0.45) * R * 0.35 + mtnBoost + (fine - 0.5) * 90 * rough;
        if (hotPatera || rawH < cfg.seaLevelM) {
          rampKey = 'lava';
          featureCode = 'lava';
        } else if (mtnBoost > R * 0.15) {
          rampKey = 'rock';
          featureCode = 'mountain';
          boulderDensity = 0.22;
        } else {
          rampKey = 'sulfur';
          featureCode = 'sulfur_plains';
        }
        break;
      }

      case 'lava_world': {
        const net = ridged3(ux * 4.5, uy * 4.5, uz * 4.5, seed + 71, Math.min(octaves, 5));
        const crustH = (macro - 0.42) * R * 0.45 + (medium - 0.5) * R * 0.2;
        const crackPit = net > 0.68 ? -((net - 0.68) / 0.32) * R * 0.65 : 0;
        rawH = crustH + crackPit + (fine - 0.5) * 80 * rough;
        if (rawH < cfg.seaLevelM || net > 0.74) {
          if (rawH > cfg.seaLevelM) rawH = cfg.seaLevelM - 40;
          rampKey = 'lava';
          featureCode = 'lava';
        } else {
          rampKey = 'crust';
          featureCode = 'basalt_crust';
          boulderDensity = 0.2;
        }
        break;
      }

      case 'titan': {
        // Titan: equatorial organic dunes, dendritic methane rivers draining into polar lakes
        const eqDunes = absLat < 38 ? Math.sin((ux * 92 + uy * 84 + medium * 3.5) * Math.PI) * 38 : 0;
        const polarBasin = latDeg > 58 ? -650 : 0;
        const chanCut = riverVal < 0.08 && absLat > 20 ? -(1 - riverVal / 0.08) * 180 : 0;
        rawH = (macro - 0.44) * R * 0.72 + polarBasin + chanCut + eqDunes + (fine - 0.5) * 65 * rough;
        if (rawH < cfg.seaLevelM) {
          rampKey = 'methaneLiquid';
          featureCode = 'methane_lake';
        } else if (absLat < 38) {
          rampKey = 'sand';
          featureCode = 'dunes';
        } else {
          rampKey = 'crust';
          featureCode = chanCut < -30 ? 'river' : 'ice_plains';
        }
        break;
      }

      case 'venus': {
        // Maxwell Montes high massif + tesserae ridged plateaus + volcanic plains
        const dMax = Math.hypot(latDeg - 65.2, lonDeg - 3.3);
        const maxwellBoost = dMax < 14 ? 8_500 * Math.pow(1 - dMax / 14, 1.3) : 0;
        const tessera = ridge > 0.65 ? (ridge - 0.65) * R * 0.95 : 0;
        rawH = (macro - 0.5) * R * 0.45 + maxwellBoost + tessera + (fine - 0.5) * 110 * rough;
        rampKey = tessera > R * 0.1 || maxwellBoost > 1500 ? 'crust' : 'sand';
        featureCode = tessera > R * 0.1 ? 'tesserae' : 'volcanic_plains';
        boulderDensity = 0.16;
        break;
      }

      case 'irregular':
      case 'comet': {
        // Triaxial + bilobed shape relief scaled cleanly to body gravity & radius
        const is67p = desc.id === 'sol_67p';
        const bilobe = is67p ? (Math.abs(ux) - 0.35) * R * 0.48 : (ux * ux - 0.33) * R * 0.42;
        const cr = evalDetailedCraters3(ux, uy, uz, 6.5, seed + 44, 0.42, false);
        const lump = (macro - 0.5) * R * 0.85 + (medium - 0.5) * R * 0.38;
        rawH = bilobe + lump + cr.deltaNorm * R * 0.45 + (fine - 0.5) * R * 0.12 + (micro - 0.5) * R * 0.04;
        craterRim = cr.rim;
        if (cfg.recipe === 'comet' && macro > 0.72) {
          rampKey = 'nitrogenIce';
          featureCode = 'vent';
          boulderDensity = 0.35;
        } else {
          rampKey = cfg.primaryRamp;
          featureCode = craterRim > 0.3 ? 'crater_rim' : 'boulder_field';
          boulderDensity = 0.38;
        }
        break;
      }

      default: {
        rawH = (macro - 0.5) * R * 0.6 + (fine - 0.5) * 150 * rough;
        rampKey = cfg.primaryRamp;
        break;
      }
    }
  }

  // Flat sea-level clipping for liquid / frozen-liquid bodies
  let heightM = rawH;
  let isLiquid = false;
  let isFrozenLiquid = false;

  if (cfg.liquidType !== 'none' && rawH < cfg.seaLevelM) {
    heightM = cfg.seaLevelM;
    if (cfg.liquidType === 'frozen_water') {
      isFrozenLiquid = true;
      rampKey = 'ice';
      featureCode = 'frozen_sea';
    } else {
      isLiquid = true;
      rampKey =
        cfg.liquidType === 'lava'
          ? 'lava'
          : cfg.liquidType === 'methane'
            ? 'methaneLiquid'
            : 'water';
      featureCode =
        cfg.liquidType === 'lava'
          ? 'lava'
          : cfg.liquidType === 'methane'
            ? 'methane_lake'
            : 'ocean';
      boulderDensity = 0;
    }
  }

  const ramp = SURFACE_RAMPS[rampKey];
  const relHeight = clamp((heightM - cfg.seaLevelM) / Math.max(100, cfg.maxReliefM), 0, 1);
  const cIdx = Math.min(ramp.colors.length - 1, Math.floor(relHeight * ramp.colors.length));
  const color = isLiquid ? ramp.colors[1] ?? ramp.colors[0]! : ramp.colors[cIdx]!;

  return {
    heightM,
    rawHeightM: rawH,
    isLiquid,
    isFrozenLiquid,
    liquidType: cfg.liquidType,
    rampKey,
    color,
    featureCode,
    boulderDensity,
    craterRim,
  };
}

/**
 * Required unified height(bodyId, unitVector) in metres.
 */
export function height(
  bodyId: string,
  unitVector: Vec3 | readonly [number, number, number],
  octaves = 7
): number {
  const desc = getFallbackDescriptorById(bodyId);
  if (Array.isArray(unitVector)) {
    return evalTerrainPoint(desc, unitVector[0] ?? 0, unitVector[1] ?? 0, unitVector[2] ?? 1, octaves).heightM;
  }
  const v = unitVector as Vec3;
  return evalTerrainPoint(desc, v.x, v.y, v.z, octaves).heightM;
}

export function evalTerrainHeightM(
  desc: SurfaceBodyDescriptor,
  ux: number,
  uy: number,
  uz: number,
  octaves = 7
): number {
  return evalTerrainPoint(desc, ux, uy, uz, octaves).heightM;
}

/**
 * Evaluates terrain height, material, and accurate local slope / ENU normal at `(eastM, northM)`.
 */
export function evalTerrainAtEnu(
  desc: SurfaceBodyDescriptor,
  frame: EnuFrame,
  eastM: number,
  northM: number,
  slopeStepM = 8,
  octaves = 7
): EnuTerrainSample {
  const r = Math.max(200, desc.radiusM);
  const cVec = enuOffsetToUnitVec(frame, r, eastM, northM);
  const center = evalTerrainPoint(desc, cVec.x, cVec.y, cVec.z, octaves);

  const eVec = enuOffsetToUnitVec(frame, r, eastM + slopeStepM, northM);
  const wVec = enuOffsetToUnitVec(frame, r, eastM - slopeStepM, northM);
  const nVec = enuOffsetToUnitVec(frame, r, eastM, northM + slopeStepM);
  const sVec = enuOffsetToUnitVec(frame, r, eastM, northM - slopeStepM);

  const hE = evalTerrainPoint(desc, eVec.x, eVec.y, eVec.z, octaves).heightM;
  const hW = evalTerrainPoint(desc, wVec.x, wVec.y, wVec.z, octaves).heightM;
  const hN = evalTerrainPoint(desc, nVec.x, nVec.y, nVec.z, octaves).heightM;
  const hS = evalTerrainPoint(desc, sVec.x, sVec.y, sVec.z, octaves).heightM;

  const dhDe = (hE - hW) / (2 * slopeStepM);
  const dhDn = (hN - hS) / (2 * slopeStepM);

  const nLen = Math.hypot(-dhDe, -dhDn, 1) || 1;
  const normalE = -dhDe / nLen;
  const normalN = -dhDn / nLen;
  const normalU = 1 / nLen;
  const slopeDeg = (Math.acos(clamp(normalU, -1, 1)) * 180) / Math.PI;

  return {
    ...center,
    slopeDeg,
    normalE,
    normalN,
    normalU,
  };
}
