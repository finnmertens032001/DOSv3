import type { AsciiCellBuffer } from './cellRenderer';
import { DENSITY_RAMP, VGA, type VgaColor } from './config';
import {
  getHorizonSurfaceRamp,
  getTerrainConfigForBody,
  HORIZON_VIEW_CONFIG,
  LANDER_CONFIG,
} from './landingConfig';
import type { LanderState } from './landerPhysics';
import type { SurfaceBodyDescriptor } from './planetSurface';
import type { LocalSurveyMetrics, SurfaceExplorerState } from './surfaceMode';
import type { EnuFrame } from './terrainFunction';
import {
  TILE_HAZARD_BOULDER,
  TILE_HAZARD_CRATER_RIM,
  TILE_HAZARD_LAVA,
  TILE_HAZARD_LIQUID,
  type LocalTerrainSample,
  type TerrainTileCache,
} from './terrainTiles';

/**
 * ============================================================================
 * ASCII GALAXY — FIRST-PERSON HORIZON HEIGHTFIELD RAYCASTER & FLIGHT AIDS
 *
 * Pure ASCII/CP437 voxel-space y-buffer raycaster on AsciiCellBuffer + exact
 * 16-color VGA palette. Zero glow/blur, one single hue-family color ramp per
 * surface, curved spherical horizon limb, atmospheric sky/Sun/stars/parent
 * bodies, 4 camera modes (SITE/PROGRADE/NADIR/HORIZON), and whole-cell HUD aids.
 * ============================================================================
 */

export type HorizonCameraMode = 'SITE' | 'PROGRADE' | 'NADIR' | 'HORIZON';

export interface HorizonRenderOptions {
  x: number;
  y: number;
  w: number;
  h: number;
  cellAspectRatio: number;
  highDetail: boolean;
  flatColorMode: boolean;
  simTimeSec: number;
  siteName?: string;
  cameraMode?: HorizonCameraMode;
  daysSinceJ2000?: number;
}

export interface HorizonFrameStats {
  lastRenderMs: number;
  activeRamp: string;
  raysCast: number;
  forming: boolean;
  formingPct: number;
  cameraMode: HorizonCameraMode;
  camPitchDeg: number;
  camAzDeg: number;
}

interface Vec3E {
  e: number;
  n: number;
  u: number;
}

interface SkyStarPoint {
  x: number;
  y: number;
  z: number;
  ch: string;
  fg: VgaColor;
}

interface HorizonSnapshot {
  bodyId: string;
  w: number;
  h: number;
  chars: string[];
  fgs: Uint8Array;
  bgs: Uint8Array;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

let lastGoodSnapshot: HorizonSnapshot | null = null;
let cachedSkyStars: SkyStarPoint[] | null = null;

// Reusable scratch buffers for zero-GC 60fps raycasting
let scratchW = 0;
let scratchH = 0;
let scratchYBuffer = new Int16Array(0);
let scratchColHorizonRow = new Float32Array(0);
let scratchSubChars: string[] = [];
let scratchSubFgs = new Uint8Array(0);
let scratchSubLums = new Float32Array(0);
let scratchSubHit = new Uint8Array(0);
let scratchHudMask = new Uint8Array(0);

function ensureRayScratch(w: number, h: number): void {
  if (w > scratchW) {
    scratchW = w;
    scratchYBuffer = new Int16Array(w);
    scratchColHorizonRow = new Float32Array(w);
  }
  if (h > scratchH) {
    scratchH = h;
    const cap = h * 2;
    scratchSubChars = new Array<string>(cap).fill(' ');
    scratchSubFgs = new Uint8Array(cap);
    scratchSubLums = new Float32Array(cap);
    scratchSubHit = new Uint8Array(cap);
  }
  const wh = w * h;
  if (wh > scratchHudMask.length) {
    scratchHudMask = new Uint8Array(wh);
  }
}

type HorizonRamp = ReturnType<typeof getHorizonSurfaceRamp>;
type BodyTerrainCfg = ReturnType<typeof getTerrainConfigForBody>;

interface ShadedCellOut {
  ch: string;
  fg: VgaColor;
  lum: number;
  rampName: string;
}

function computeTerrainShade(
  desc: SurfaceBodyDescriptor,
  terrainCfg: BodyTerrainCfg,
  defaultRamp: HorizonRamp,
  frame: EnuFrame,
  tileCache: TerrainTileCache,
  latSample: LocalTerrainSample,
  sunVecE: number,
  sunVecN: number,
  sunVecU: number,
  sunVis: number,
  hasAtmo: boolean,
  maxRayDistM: number,
  reliefGain: number,
  flatColorMode: boolean,
  heightM: number,
  prevH: number,
  dsRay: number,
  sampleE: number,
  sampleN: number,
  dirE: number,
  dirN: number,
  dist: number,
  desiredLod: number,
  hazards: number,
  out: ShadedCellOut
): void {
  const hazeFrac = dist >= maxRayDistM ? 1 : dist <= 0 ? 0 : dist / maxRayDistM;
  if (hazeFrac > 0.84 && (hazards & (TILE_HAZARD_LAVA | TILE_HAZARD_LIQUID)) === 0) {
    const ramp = hazards === 0 ? defaultRamp : getHorizonSurfaceRamp(desc, terrainCfg, hazards);
    out.rampName = ramp.name;
    out.ch = hazeFrac > 0.93 ? '.' : ',';
    out.fg = flatColorMode ? VGA.LIGHT_GRAY : ramp.colors[0]!;
    out.lum = 0.12;
    return;
  }

  const slopeRay = (heightM - prevH) / (dsRay > 0.5 ? dsRay : 0.5);
  const perpE = dirN;
  const perpN = -dirE;
  const latStep = dsRay * 0.9 < 2 ? 2 : dsRay * 0.9 > 1_200 ? 1_200 : dsRay * 0.9;
  tileCache.sampleLocalInto(desc, frame, sampleE + perpE * latStep, sampleN + perpN * latStep, desiredLod, true, latSample);
  const slopePerp = (latSample.heightM - heightM) / latStep;

  const gE = (slopeRay * dirE + slopePerp * perpE) * reliefGain;
  const gN = (slopeRay * dirN + slopePerp * perpN) * reliefGain;
  const nLen = Math.sqrt(gE * gE + gN * gN + 1) || 1;
  const nx = -gE / nLen;
  const ny = -gN / nLen;
  const nz = 1 / nLen;

  const rawDot = nx * sunVecE + ny * sunVecN + nz * sunVecU;
  const dotSun = rawDot < -1 ? -1 : rawDot > 1 ? 1 : rawDot;
  const flatDot = sunVecU > 0 ? sunVecU : 0;
  const slopeDeltaDot = dotSun - flatDot;
  // Center flat sunlit plains cleanly in the mid-ramp while slopes/ridges/rims swing bright and shadows swing dark
  const baseFlat = 0.14 + flatDot * 0.44;
  const lambertRaw = baseFlat + slopeDeltaDot * 0.62;
  const lambert = lambertRaw < 0.08 ? 0.08 : lambertRaw > 0.94 ? 0.94 : lambertRaw;
  const slopeMag = Math.sqrt(slopeRay * slopeRay + slopePerp * slopePerp) * reliefGain;
  const rcMag = slopeMag * 0.24 > 0.24 ? 0.24 : slopeMag * 0.24;
  const ridgeContrast = rcMag * (slopeDeltaDot >= -0.02 ? 1 : -0.65);
  const rimBoost = (hazards & TILE_HAZARD_CRATER_RIM) !== 0 ? 0.18 : 0;

  let lum = (lambert + ridgeContrast + rimBoost) * sunVis;
  if (lum < 0.06) lum = 0.06;
  else if (lum > 1) lum = 1;

  if (hasAtmo) {
    lum = lum * (1 - hazeFrac * 0.65) + 0.06 * sunVis;
  } else {
    lum = lum * (1 - hazeFrac * 0.50) + 0.04;
  }

  const ramp = hazards === 0 ? defaultRamp : getHorizonSurfaceRamp(desc, terrainCfg, hazards);
  out.rampName = ramp.name;

  const glyphs = ramp.glyphs;
  const gLenM1 = glyphs.length - 1;
  let gIdx = Math.floor(lum * gLenM1);
  if (gIdx < 1) gIdx = 1;
  else if (gIdx > gLenM1) gIdx = gLenM1;

  // Map luminance cleanly across 2..4 palette colors so mid-ramp (~0.40..0.64) hits middle hue, bright slopes hit top, shadows/haze hit dim
  let cIdx = Math.floor(lum * ramp.colors.length);
  if (cIdx < 0) cIdx = 0;
  else if (cIdx >= ramp.colors.length) cIdx = ramp.colors.length - 1;

  let ch = glyphs[gIdx]!;
  let fg: VgaColor = flatColorMode ? VGA.LIGHT_GRAY : ramp.colors[cIdx]!;

  if ((hazards & TILE_HAZARD_LAVA) !== 0) {
    ch = lum > 0.45 ? '#' : '*';
    fg = flatColorMode ? VGA.LIGHT_GRAY : ramp.colors[Math.min(ramp.colors.length - 1, gIdx > 6 ? 2 : 1)]!;
  } else if ((hazards & TILE_HAZARD_LIQUID) !== 0) {
    ch = hazeFrac > 0.65 ? '-' : '~';
    fg = flatColorMode ? VGA.LIGHT_GRAY : ramp.colors[Math.min(ramp.colors.length - 1, hazeFrac < 0.35 ? 1 : 0)]!;
  }

  out.ch = ch;
  out.fg = fg;
  out.lum = lum;
}

function runHorizonRaycasterPass(
  buf: AsciiCellBuffer,
  desc: SurfaceBodyDescriptor,
  terrainCfg: BodyTerrainCfg,
  defaultRamp: HorizonRamp,
  frame: EnuFrame,
  tileCache: TerrainTileCache,
  raySample: LocalTerrainSample,
  latSample: LocalTerrainSample,
  shadedOut: ShadedCellOut,
  x: number,
  y: number,
  w: number,
  h: number,
  bodyR: number,
  inv2R: number,
  obsEastM: number,
  obsNorthM: number,
  obsAltM: number,
  altAglM: number,
  camRollDeg: number,
  elRad: number,
  fovV: number,
  tanHalfFovH: number,
  tanHalfFovV: number,
  fwd: Vec3E,
  right0: Vec3E,
  up0: Vec3E,
  cosR: number,
  sinR: number,
  sunVecE: number,
  sunVecN: number,
  sunVecU: number,
  sunVis: number,
  hasDenseAtmo: boolean,
  maxRayDistM: number,
  reliefGain: number,
  highDetail: boolean,
  flatColorMode: boolean,
  yBuffer: Int16Array,
  colHorizonRow: Float32Array
): { raysCast: number; activeRampName: string } {
  const isRolled = Math.abs(camRollDeg) >= 1.5;
  const rw = isRolled ? Math.ceil(w * 1.42) : w;
  const rh = isRolled ? Math.ceil(h * 1.42) : h;
  const rTanH = isRolled ? tanHalfFovH * 1.42 : tanHalfFovH;
  const rTanV = isRolled ? tanHalfFovV * 1.42 : tanHalfFovV;

  const rChars = isRolled ? new Array<string>(rw * rh).fill(' ') : null;
  const rFgs = isRolled ? new Uint8Array(rw * rh) : null;
  const rDrawn = isRolled ? new Uint8Array(rw * rh) : null;

  const subCols = highDetail && !isRolled ? 2 : 1;
  const dElRad = (fovV * DEG2RAD) / Math.max(10, h);
  const botElRad = clamp(elRad - Math.atan(rTanV) * 1.08, -86 * DEG2RAD, -2 * DEG2RAD);
  const startFloorDist = altAglM > 400 && botElRad < -2 * DEG2RAD
    ? clamp((altAglM * 0.25) / Math.tan(-botElRad), 2.0, maxRayDistM * 0.14)
    : Math.max(1.2, Math.min(3.0, altAglM * 0.25));

  const colSpanTops = new Int16Array(subCols);
  const subColChars = subCols > 1 ? scratchSubChars : null;
  const subColFgs = subCols > 1 ? scratchSubFgs : null;
  const subColLums = subCols > 1 ? scratchSubLums : null;
  const subColHit = subCols > 1 ? scratchSubHit : null;
  const rowStepMult = altAglM > 400 ? 1.45 : 2.6;
  const distGrowth = altAglM > 400 ? 0.068 : 0.088;
  const nearDist = HORIZON_VIEW_CONFIG.nearFieldDistM;
  const nearMinStep = HORIZON_VIEW_CONFIG.nearFieldMinStepM;
  const yMin = isRolled ? 0 : y;
  const yMax = isRolled ? rh : y + h;

  let raysCast = 0;
  let activeRampName = defaultRamp.name;

  for (let rcol = 0; rcol < rw; rcol++) {
    if (subCols > 1) {
      subColHit!.fill(0, 0, subCols * h);
    }

    for (let sc = 0; sc < subCols; sc++) {
      raysCast++;
      const ndcX = ((rcol + (sc + 0.5) / subCols) / rw) * 2 - 1;
      const rayE0 = fwd.e + ndcX * rTanH * right0.e;
      const rayN0 = fwd.n + ndcX * rTanH * right0.n;
      const rHorizLen = Math.sqrt(rayE0 * rayE0 + rayN0 * rayN0) || 1;
      const dirE = rayE0 / rHorizLen;
      const dirN = rayN0 / rHorizLen;

      let prevH = obsAltM;
      let dist = startFloorDist;
      let ds = dist < nearDist ? nearMinStep : Math.max(3, dist * 0.025);
      let lowestDrawn = isRolled ? rh : y + h;

      while (dist < maxRayDistM && lowestDrawn > yMin) {
        const sampleE = obsEastM + dirE * dist;
        const sampleN = obsNorthM + dirN * dist;
        const effScale = dist > altAglM * 0.65 ? dist : altAglM * 0.65;
        const desiredLod =
          effScale < 350 ? 0 : effScale < 2_200 ? 1 : effScale < 12_000 ? 2 : effScale < 65_000 ? 3 : effScale < 210_000 ? 4 : 5;

        const s = tileCache.sampleLocalInto(desc, frame, sampleE, sampleN, desiredLod, true, raySample);
        let hM = s.heightM;

        if (dist < nearDist && altAglM < 300 && (s.hazards & TILE_HAZARD_BOULDER) !== 0) {
          hM += 0.65 + 0.85 * hash2(Math.floor(sampleE * 0.4), Math.floor(sampleN * 0.4), 53);
        }

        const theta = dist / bodyR;
        const horizD = theta < 0.02 ? dist : (bodyR + hM) * Math.sin(theta);
        const vertFromObs = theta < 0.02
          ? hM - dist * dist * inv2R - obsAltM
          : (bodyR + hM) * Math.cos(theta) - (bodyR + obsAltM);

        const wx = horizD * dirE;
        const wy = horizD * dirN;
        const wz = vertFromObs;

        const fDot = wx * fwd.e + wy * fwd.n + wz * fwd.u;
        if (fDot > 0.1) {
          const uDot = wx * up0.e + wy * up0.n + wz * up0.u;
          const ndcY = (uDot / fDot) / rTanV;
          const screenRowF = isRolled
            ? (0.5 - 0.5 * ndcY) * rh
            : y + (0.5 - 0.5 * ndcY) * h;
          const screenRow = screenRowF < yMin ? yMin : Math.floor(screenRowF);

          if (screenRow < lowestDrawn) {
            if (!isRolled && screenRowF < colHorizonRow[rcol]!) {
              colHorizonRow[rcol] = screenRowF;
            }
            computeTerrainShade(
              desc, terrainCfg, defaultRamp, frame, tileCache, latSample,
              sunVecE, sunVecN, sunVecU, sunVis, hasDenseAtmo, maxRayDistM, reliefGain, flatColorMode,
              hM, prevH, ds, sampleE, sampleN, dirE, dirN, dist, desiredLod, s.hazards, shadedOut
            );
            activeRampName = shadedOut.rampName;

            const topR = screenRow > yMin ? screenRow : yMin;
            const botR = lowestDrawn - 1 < yMax - 1 ? lowestDrawn - 1 : yMax - 1;
            if (isRolled) {
              for (let rr = topR; rr <= botR; rr++) {
                const idx = rr * rw + rcol;
                rChars![idx] = shadedOut.ch;
                rFgs![idx] = shadedOut.fg;
                rDrawn![idx] = 1;
              }
            } else if (subCols === 1) {
              for (let rr = topR; rr <= botR; rr++) {
                buf.put(x + rcol, rr, shadedOut.ch, shadedOut.fg, VGA.BLACK);
              }
              yBuffer[rcol] = topR;
            } else {
              const baseOff = sc * h;
              for (let rr = topR; rr <= botR; rr++) {
                const localR = rr - y;
                subColChars![baseOff + localR] = shadedOut.ch;
                subColFgs![baseOff + localR] = shadedOut.fg;
                subColLums![baseOff + localR] = shadedOut.lum;
                subColHit![baseOff + localR] = 1;
              }
              colSpanTops[sc] = topR;
            }
            lowestDrawn = topR;
          }
        }

        prevH = hM;
        dist += ds;
        if (dist < nearDist && altAglM < 400) {
          const nextDs = ds * 1.20 + 0.35;
          ds = nextDs > 9.5 ? 9.5 : nextDs < nearMinStep ? nearMinStep : nextDs;
        } else {
          const dzObs = obsAltM - hM;
          const slantDist = Math.sqrt(dist * dist + dzObs * dzObs);
          const s1 = slantDist * dElRad * rowStepMult;
          const maxStep1Row = s1 < 2.5 ? 2.5 : s1 > 4_800 ? 4_800 : s1;
          const dStep = dist * distGrowth + 2.4;
          const nextDs = dStep < maxStep1Row ? dStep : maxStep1Row;
          ds = nextDs < 2.0 ? 2.0 : nextDs > 4_200 ? 4_200 : nextDs;
        }
      }

      if (!isRolled && subCols > 1) {
        colSpanTops[sc] = lowestDrawn < y + h ? lowestDrawn : y + h;
      }
    }

    if (!isRolled && subCols === 2) {
      const minTop = colSpanTops[0]! < colSpanTops[1]! ? colSpanTops[0]! : colSpanTops[1]!;
      yBuffer[rcol] = minTop;
      const gLenM1 = defaultRamp.glyphs.length - 1;
      for (let rr = minTop; rr < y + h; rr++) {
        const lr = rr - y;
        const h0 = subColHit![lr]!;
        const h1 = subColHit![h + lr]!;
        if (h0 && h1) {
          const avgLum = 0.5 * (subColLums![lr]! + subColLums![h + lr]!);
          let gIdx = Math.floor(avgLum * gLenM1);
          if (gIdx < 1) gIdx = 1;
          else if (gIdx > gLenM1) gIdx = gLenM1;
          const fgChoice = subColLums![lr]! >= subColLums![h + lr]! ? subColFgs![lr]! : subColFgs![h + lr]!;
          buf.put(x + rcol, rr, defaultRamp.glyphs[gIdx]!, (flatColorMode ? VGA.LIGHT_GRAY : fgChoice) as VgaColor, VGA.BLACK);
        } else if (h0 || h1) {
          const src = h0 ? lr : h + lr;
          const ch = rr === minTop ? '.' : subColChars![src]!;
          buf.put(x + rcol, rr, ch, (flatColorMode ? VGA.LIGHT_GRAY : subColFgs![src]!) as VgaColor, VGA.BLACK);
        } else {
          const prevLr = lr > 0 ? lr - 1 : 0;
          const fallbackSrc = subColHit![prevLr] ? prevLr : h + prevLr;
          const ch = subColChars![fallbackSrc] || '.';
          const fg = subColFgs![fallbackSrc] || defaultRamp.colors[0]!;
          buf.put(x + rcol, rr, ch === ' ' ? '.' : ch, (flatColorMode ? VGA.LIGHT_GRAY : fg) as VgaColor, VGA.BLACK);
        }
      }
    }
  }

  if (isRolled && rChars && rFgs && rDrawn) {
    for (let row = 0; row < h; row++) {
      const ndcY = 1 - ((row + 0.5) / h) * 2;
      const sy = y + row;
      for (let col = 0; col < w; col++) {
        const ndcX = ((col + 0.5) / w) * 2 - 1;
        const xCam = ndcX * tanHalfFovH;
        const yCam = ndcY * tanHalfFovV;
        const uX = xCam * cosR + yCam * sinR;
        const uY = -xCam * sinR + yCam * cosR;
        const rNdcX = uX / rTanH;
        const rNdcY = uY / rTanV;
        const sc = clamp(Math.floor((0.5 + 0.5 * rNdcX) * rw), 0, rw - 1);
        const sr = clamp(Math.floor((0.5 - 0.5 * rNdcY) * rh), 0, rh - 1);
        const idx = sr * rw + sc;
        if (rDrawn[idx]) {
          buf.put(x + col, sy, rChars[idx]!, rFgs[idx]! as VgaColor, VGA.BLACK);
          if (sy < yBuffer[col]!) {
            yBuffer[col] = sy;
            colHorizonRow[col] = sy;
          }
        }
      }
    }
  }

  return { raysCast, activeRampName };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapDeg360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function wrapSignedDeg(deg: number): number {
  return ((((deg + 180) % 360) + 360) % 360) - 180;
}

function lerpAngleDeg(a: number, b: number, t: number): number {
  return wrapDeg360(a + wrapSignedDeg(b - a) * t);
}

function hash2(ix: number, iy: number, seed = 17): number {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function normalize3(e: number, n: number, u: number): Vec3E {
  const len = Math.hypot(e, n, u) || 1;
  return { e: e / len, n: n / len, u: u / len };
}

function dot3(a: Vec3E, b: Vec3E): number {
  return a.e * b.e + a.n * b.n + a.u * b.u;
}

function getCelestialStarField(): SkyStarPoint[] {
  if (cachedSkyStars) return cachedSkyStars;
  const pts: SkyStarPoint[] = [];

  // 340 deterministic fixed field stars across celestial sphere
  for (let i = 0; i < 340; i++) {
    const u = hash2(i, 11, 701) * 2 - 1;
    const phi = hash2(i, 29, 919) * Math.PI * 2;
    const r = Math.sqrt(Math.max(0, 1 - u * u));
    const bright = hash2(i, 47, 1301);
    const ch = bright > 0.86 ? '*' : bright > 0.45 ? ':' : '.';
    const fg: VgaColor = bright > 0.84 ? VGA.WHITE : bright > 0.35 ? VGA.LIGHT_GRAY : VGA.DARK_GRAY;
    pts.push({
      x: r * Math.cos(phi),
      y: r * Math.sin(phi),
      z: u,
      ch,
      fg,
    });
  }

  // 220 faint Milky Way band stars inclined ~62 deg to celestial equator
  const tilt = 62 * DEG2RAD;
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  for (let i = 0; i < 220; i++) {
    const lon = hash2(i, 73, 443) * Math.PI * 2;
    const lat = (hash2(i, 97, 557) + hash2(i, 103, 613) - 1) * 0.16;
    const x0 = Math.cos(lat) * Math.cos(lon);
    const y0 = Math.cos(lat) * Math.sin(lon);
    const z0 = Math.sin(lat);
    const y1 = y0 * ct - z0 * st;
    const z1 = y0 * st + z0 * ct;
    pts.push({
      x: x0,
      y: y1,
      z: z1,
      ch: i % 5 === 0 ? ':' : '.',
      fg: i % 6 === 0 ? VGA.LIGHT_GRAY : VGA.DARK_GRAY,
    });
  }

  cachedSkyStars = pts;
  return pts;
}

interface SkyFillOut {
  ch: string;
  fg: VgaColor;
  bg: VgaColor;
  showStars: boolean;
}

const _skyOut: SkyFillOut = { ch: ' ', fg: VGA.BLACK, bg: VGA.BLACK, showStars: true };

function pickSkyFillInto(
  descId: string,
  hasAtmo: boolean,
  p0Bar: number,
  isThickHaze: boolean,
  sunElDeg: number,
  elDeg: number,
  flatColorMode: boolean,
  out: SkyFillOut
): void {
  if (!hasAtmo || p0Bar < 0.002) {
    out.ch = ' ';
    out.fg = VGA.BLACK;
    out.bg = VGA.BLACK;
    out.showStars = true;
    return;
  }
  const tDay = clamp((sunElDeg + 8) / 20, 0, 1);
  if (tDay <= 0.04) {
    out.ch = ' ';
    out.fg = VGA.BLACK;
    out.bg = VGA.BLACK;
    out.showStars = true;
    return;
  }
  if (flatColorMode) {
    out.ch = ' ';
    out.fg = VGA.DARK_GRAY;
    out.bg = VGA.BLACK;
    out.showStars = tDay < 0.4;
    return;
  }

  const clampedEl = elDeg > 0 ? elDeg : 0;
  const horizonBlend = clampedEl >= 42 ? 0 : 1 - clampedEl / 42;
  out.bg = VGA.BLACK;

  if (descId === 'sol_mars') {
    if (tDay < 0.34) {
      out.ch = horizonBlend > 0.4 ? ':' : '.';
      out.fg = horizonBlend > 0.55 ? VGA.BROWN : VGA.RED;
      out.showStars = elDeg > 14;
      return;
    }
    out.ch = horizonBlend > 0.55 ? ':' : '.';
    out.fg = horizonBlend > 0.82 && sunElDeg > 12 ? VGA.YELLOW : horizonBlend > 0.22 ? VGA.BROWN : VGA.RED;
    out.showStars = false;
    return;
  }

  if (descId === 'moon_titan') {
    out.ch = horizonBlend > 0.42 ? ':' : '.';
    out.fg = tDay > 0.35 ? (horizonBlend > 0.35 ? VGA.BROWN : VGA.RED) : VGA.RED;
    out.showStars = false;
    return;
  }

  if (descId === 'sol_venus' || isThickHaze) {
    out.ch = horizonBlend > 0.45 ? ':' : '.';
    out.fg = tDay > 0.3 ? (horizonBlend > 0.55 ? VGA.YELLOW : VGA.BROWN) : VGA.BROWN;
    out.showStars = false;
    return;
  }

  // Earth / nitrogen-oxygen sky (blue ramp)
  if (tDay < 0.35) {
    out.ch = horizonBlend > 0.5 ? ':' : '.';
    out.fg = horizonBlend > 0.65 ? VGA.BROWN : VGA.BLUE;
    out.showStars = elDeg > 10;
    return;
  }
  out.ch = horizonBlend > 0.52 ? ':' : '.';
  out.fg = horizonBlend > 0.72 ? VGA.BRIGHT_CYAN : horizonBlend > 0.3 ? VGA.CYAN : VGA.BLUE;
  out.showStars = false;
}

function formatShortDist(m: number): string {
  const abs = Math.abs(m);
  if (abs >= 100_000) return `${Math.round(abs / 1000)}km`;
  if (abs >= 10_000) return `${(abs / 1000).toFixed(1)}km`;
  if (abs >= 1_000) return `${(abs / 1000).toFixed(2)}km`;
  return `${Math.round(abs)}m`;
}

function compassLabel(deg: number): string {
  const d = wrapDeg360(deg);
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(d / 45) % 8;
  if (Math.abs(wrapSignedDeg(d - idx * 45)) < 1.5) return dirs[idx]!;
  return String(Math.round(d)).padStart(3, '0');
}

export function renderHorizonView(
  buf: AsciiCellBuffer,
  desc: SurfaceBodyDescriptor,
  lander: LanderState,
  explorer: SurfaceExplorerState | null,
  survey: LocalSurveyMetrics,
  tileCache: TerrainTileCache,
  opts: HorizonRenderOptions
): HorizonFrameStats {
  const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const { x, y, w, h, cellAspectRatio, highDetail, flatColorMode, simTimeSec } = opts;
  const cameraMode: HorizonCameraMode = opts.cameraMode ?? 'SITE';

  if (w < 8 || h < 6) {
    return {
      lastRenderMs: 0,
      activeRamp: 'none',
      raysCast: 0,
      forming: false,
      formingPct: 100,
      cameraMode,
      camPitchDeg: 0,
      camAzDeg: 0,
    };
  }

  // Special mode: Gas / Ice Giant multi-layer Atmospheric Descent
  if (lander.stage === 'ATMO_DESCENT' || lander.stage === 'SIGNAL_LOST') {
    buf.fill(x, y, w, h, ' ', VGA.BLACK, VGA.BLACK);
    renderGasGiantCloudView(buf, desc, lander, opts);
    const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tStart;
    return {
      lastRenderMs: ms,
      activeRamp: 'cloudDeck',
      raysCast: w,
      forming: false,
      formingPct: 100,
      cameraMode,
      camPitchDeg: -10,
      camAzDeg: lander.yawDeg,
    };
  }

  const bodyR = Math.max(400, lander.bodyRadiusM);
  const inv2R = 1 / (2 * bodyR);
  const terrainCfg = getTerrainConfigForBody(desc);
  const frame: EnuFrame = lander.enuFrame;

  // Observer pose
  const isSurfaceExplore = explorer !== null && (lander.stage === 'LANDED' || lander.stage === 'HARD_LANDING');
  const obsEastM = isSurfaceExplore ? explorer.eastM : lander.eastM;
  const obsNorthM = isSurfaceExplore ? explorer.northM : lander.northM;
  const obsAltM = isSurfaceExplore
    ? explorer.altAslM + (explorer.mode === 'ROVER' ? 2.2 : 1.7)
    : Math.max(lander.groundElevationM + 2.0, lander.altAslM);
  const altAglM = Math.max(0, obsAltM - lander.groundElevationM);

  // Target site vector
  const deSite = -obsEastM;
  const dnSite = -obsNorthM;
  const siteHorizDistM = Math.hypot(deSite, dnSite);
  const siteAzDeg = siteHorizDistM > 5 ? wrapDeg360(Math.atan2(deSite, dnSite) * RAD2DEG) : wrapDeg360(lander.yawDeg);
  const siteTerrainAtOrigin = tileCache.sampleLocal(desc, frame, 0, 0, 3, true);
  const siteElevM = siteTerrainAtOrigin.heightM;
  const dzSite = siteElevM - (siteHorizDistM * siteHorizDistM) * inv2R - obsAltM;
  const siteDist3M = Math.hypot(siteHorizDistM, dzSite);
  const siteElDeg = siteHorizDistM > 5 ? Math.atan2(dzSite, siteHorizDistM) * RAD2DEG : (altAglM > 50 ? -75 : -8);

  // Prograde / velocity vector
  const vh = Math.hypot(lander.ve, lander.vn);
  const speed3 = Math.hypot(vh, lander.vz);
  const progradeAzDeg = vh > 0.5 ? wrapDeg360(Math.atan2(lander.ve, lander.vn) * RAD2DEG) : wrapDeg360(lander.yawDeg);
  const progradeElDeg = speed3 > 0.5 ? Math.atan2(lander.vz, Math.max(0.01, vh)) * RAD2DEG : -6;
  const retroAzDeg = wrapDeg360(progradeAzDeg + 180);

  // Camera orientation & FOV (high-alt wide FOV ~90 deg, smoothly transitioning below ~2 km AGL)
  let camAzDeg: number;
  let camPitchDeg: number;
  let camRollDeg: number;
  let fovH: number;

  if (isSurfaceExplore) {
    camAzDeg = wrapDeg360(explorer.headingDeg);
    camPitchDeg = clamp(explorer.lookPitchDeg, -70, 65);
    camRollDeg = 0;
    fovH = HORIZON_VIEW_CONFIG.lowFovHDeg;
  } else {
    const tLin = clamp((altAglM - 400) / Math.max(200, HORIZON_VIEW_CONFIG.highAltThresholdM - 400), 0, 1);
    const tHigh = tLin * tLin * (3 - 2 * tLin);
    fovH = HORIZON_VIEW_CONFIG.lowFovHDeg + (HORIZON_VIEW_CONFIG.wideFovHDeg - HORIZON_VIEW_CONFIG.lowFovHDeg) * tHigh;
    camRollDeg = clamp(lander.rollDeg, -80, 80);

    if (cameraMode === 'SITE') {
      const targetAz = siteHorizDistM > 5 ? siteAzDeg : retroAzDeg;
      camAzDeg = lerpAngleDeg(lander.yawDeg, targetAz, 0.25 + 0.75 * tHigh);
      const highPitch = clamp(siteElDeg * 0.45 - 8, -35, -22);
      const lowPitch = clamp(siteElDeg * 0.22 - 6, -18, -5);
      const basePitch = lowPitch + (highPitch - lowPitch) * tHigh;
      camPitchDeg = clamp(basePitch - lander.pitchDeg * 0.85, -88, 65);
    } else if (cameraMode === 'PROGRADE') {
      camAzDeg = progradeAzDeg;
      const basePitch = clamp(progradeElDeg * 0.65 - 16 * tHigh - 4, -55, 35);
      camPitchDeg = clamp(basePitch - lander.pitchDeg * 0.85, -88, 65);
    } else if (cameraMode === 'NADIR') {
      camAzDeg = wrapDeg360(lander.yawDeg);
      camPitchDeg = clamp(-84 - lander.pitchDeg * 0.25, -89.5, -62);
    } else {
      // HORIZON: level forward
      camAzDeg = wrapDeg360(lander.yawDeg);
      camPitchDeg = clamp(-4 - lander.pitchDeg * 0.85, -75, 65);
    }
  }

  const tanHalfFovH = Math.tan((fovH * 0.5) * DEG2RAD);
  const tanHalfFovV = tanHalfFovH * ((h * cellAspectRatio * 0.88) / Math.max(1, w));
  const fovV = Math.atan(tanHalfFovV) * 2 * RAD2DEG;

  // Orthonormal camera basis in ENU
  const azRad = camAzDeg * DEG2RAD;
  const elRad = camPitchDeg * DEG2RAD;
  const rlRad = camRollDeg * DEG2RAD;
  const fwd: Vec3E = {
    e: Math.sin(azRad) * Math.cos(elRad),
    n: Math.cos(azRad) * Math.cos(elRad),
    u: Math.sin(elRad),
  };
  const right0: Vec3E = { e: Math.cos(azRad), n: -Math.sin(azRad), u: 0 };
  const up0: Vec3E = normalize3(
    right0.n * fwd.u - right0.u * fwd.n,
    right0.u * fwd.e - right0.e * fwd.u,
    right0.e * fwd.n - right0.n * fwd.e
  );
  const cosR = Math.cos(rlRad);
  const sinR = Math.sin(rlRad);
  const right: Vec3E = {
    e: right0.e * cosR - up0.e * sinR,
    n: right0.n * cosR - up0.n * sinR,
    u: right0.u * cosR - up0.u * sinR,
  };
  const up: Vec3E = {
    e: right0.e * sinR + up0.e * cosR,
    n: right0.n * sinR + up0.n * cosR,
    u: right0.u * sinR + up0.u * cosR,
  };

  // Prewarm tiles prioritized under lander + along camera view azimuth (never blank)
  tileCache.beginFrame();
  tileCache.prewarmRings(desc, frame, obsEastM, obsNorthM, true, camAzDeg, altAglM);

  const projectDir = (d: Vec3E): { col: number; row: number; ndcX: number; ndcY: number; fDot: number; rDot: number; uDot: number } => {
    const fDot = dot3(d, fwd);
    const rDot = dot3(d, right);
    const uDot = dot3(d, up);
    const denom = fDot > 0.04 ? fDot : 0.04;
    const ndcX = (rDot / denom) / tanHalfFovH;
    const ndcY = (uDot / denom) / tanHalfFovV;
    return {
      col: x + (0.5 + 0.5 * ndcX) * w,
      row: y + (0.5 - 0.5 * ndcY) * h,
      ndcX,
      ndcY,
      fDot,
      rDot,
      uDot,
    };
  };

  const bufIdx = (col: number, row: number) => row * buf.cols + col;

  // Check if we can safely render fresh frame or need fallback while cold-forming
  const hasTiles = tileCache.hasAnyTileForBody(desc.id) || tileCache.tileCount > 0;
  if (!hasTiles && lastGoodSnapshot && lastGoodSnapshot.bodyId === desc.id && lastGoodSnapshot.w === w && lastGoodSnapshot.h === h) {
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const si = r * w + c;
        buf.put(x + c, y + r, lastGoodSnapshot.chars[si]!, lastGoodSnapshot.fgs[si]! as VgaColor, lastGoodSnapshot.bgs[si]! as VgaColor);
      }
    }
    const pct = tileCache.formingProgressPct;
    buf.textClipped(x + w - 15, y + 3, `[FORMING ${pct}%]`, flatColorMode ? VGA.WHITE : VGA.BRIGHT_CYAN, VGA.BLACK, x, y, x + w, y + h);
    const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tStart;
    return {
      lastRenderMs: ms,
      activeRamp: getHorizonSurfaceRamp(desc, terrainCfg, 0).name,
      raysCast: 0,
      forming: true,
      formingPct: pct,
      cameraMode,
      camPitchDeg,
      camAzDeg,
    };
  }

  buf.fill(x, y, w, h, ' ', VGA.BLACK, VGA.BLACK);

  // Sun vector in ENU
  const sunAzRad = survey.sunAzDeg * DEG2RAD;
  const sunElRad = survey.sunElDeg * DEG2RAD;
  const sunVec: Vec3E = {
    e: Math.cos(sunElRad) * Math.sin(sunAzRad),
    n: Math.cos(sunElRad) * Math.cos(sunAzRad),
    u: Math.sin(sunElRad),
  };

  // --------------------------------------------------------------------------
  // PASS 1: FULL-VIEWPORT ATMOSPHERIC SKY GRADIENT
  // --------------------------------------------------------------------------
  const skyNeedStars =
    !lander.atmo.hasAtmosphere ||
    lander.atmo.p0Bar < 0.002 ||
    survey.sunElDeg < 4;

  if (lander.atmo.hasAtmosphere && lander.atmo.p0Bar >= 0.002) {
    const isEarthCloudy = desc.id === 'sol_earth' || desc.kind === 'ocean' || desc.kind === 'terrestrial';
    const hasAtmo = lander.atmo.hasAtmosphere;
    const p0Bar = lander.atmo.p0Bar;
    const isThickHaze = lander.atmo.isThickHaze;
    const sunEl = survey.sunElDeg;
    const descId = desc.id;
    for (let row = 0; row < h; row++) {
      const ndcY = 1 - ((row + 0.5) / h) * 2;
      const dyCam = ndcY * tanHalfFovV;
      const dySq = 1 + dyCam * dyCam;
      const sy = y + row;
      const baseRx = fwd.e + dyCam * up.e;
      const baseRy = fwd.n + dyCam * up.n;
      const baseRz = fwd.u + dyCam * up.u;
      for (let col = 0; col < w; col++) {
        const ndcX = ((col + 0.5) / w) * 2 - 1;
        const dxCam = ndcX * tanHalfFovH;
        const rz = baseRz + dxCam * right.u;
        const rLen = Math.sqrt(dySq + dxCam * dxCam) || 1;
        const sinEl = rz / rLen;
        const rayElDeg = Math.asin(sinEl < -1 ? -1 : sinEl > 1 ? 1 : sinEl) * RAD2DEG;
        pickSkyFillInto(descId, hasAtmo, p0Bar, isThickHaze, sunEl, rayElDeg, flatColorMode, _skyOut);

        // Earth/terrestrial subtle drifting clouds
        if (isEarthCloudy && rayElDeg > 2 && rayElDeg < 55) {
          const rx = baseRx + dxCam * right.e;
          const ry = baseRy + dxCam * right.n;
          const azDeg = wrapDeg360(Math.atan2(rx, ry) * RAD2DEG);
          const cBand = Math.sin((simTimeSec * 0.8 + azDeg * 0.14) * 0.35 + rayElDeg * 0.28) * Math.cos(azDeg * 0.09 - simTimeSec * 0.12);
          if (cBand > 0.74) {
            buf.put(x + col, sy, cBand > 0.85 ? '=' : '-', flatColorMode ? VGA.LIGHT_GRAY : VGA.WHITE, VGA.BLACK);
            continue;
          }
        }
        if (_skyOut.ch !== ' ') {
          buf.put(x + col, sy, _skyOut.ch, _skyOut.fg, _skyOut.bg);
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // PASS 2: REAL CELESTIAL STARS + MILKY WAY BAND (SKY ONLY)
  // --------------------------------------------------------------------------
  if (skyNeedStars) {
    const stars = getCelestialStarField();
    const days = opts.daysSinceJ2000 ?? simTimeSec / 86_400;
    const rotHr = desc.rotationPeriodHr != null && Math.abs(desc.rotationPeriodHr) > 0.01 ? desc.rotationPeriodHr : 24;
    const spinRad = ((days * 24) / rotHr) * Math.PI * 2;
    const cs = Math.cos(spinRad);
    const sn = Math.sin(spinRad);
    const ef = frame;

    for (let i = 0; i < stars.length; i++) {
      const st = stars[i]!;
      // Rotate celestial vector by body spin, then project into ENU frame
      const bx = st.x * cs + st.y * sn;
      const by = -st.x * sn + st.y * cs;
      const bz = st.z;
      const dirE = bx * ef.E.x + by * ef.E.y + bz * ef.E.z;
      const dirN = bx * ef.N.x + by * ef.N.y + bz * ef.N.z;
      const dirU = bx * ef.U.x + by * ef.U.y + bz * ef.U.z;

      const elDeg = Math.asin(clamp(dirU, -1, 1)) * RAD2DEG;
      if (lander.atmo.hasAtmosphere && lander.atmo.p0Bar >= 0.002 && survey.sunElDeg > -6 && elDeg < 14) {
        continue;
      }

      const pr = projectDir({ e: dirE, n: dirN, u: dirU });
      if (pr.fDot <= 0.05) continue;
      const sc = Math.round(pr.col);
      const sr = Math.round(pr.row);
      if (sc < x || sc >= x + w || sr < y || sr >= y + h) continue;
      buf.put(sc, sr, st.ch, flatColorMode ? (st.fg === VGA.WHITE ? VGA.WHITE : VGA.LIGHT_GRAY) : st.fg, VGA.BLACK);
    }
  }

  // --------------------------------------------------------------------------
  // PASS 3: SUN & PARENT PLANETS / MOONS (DRAWN IN SKY BEFORE TERRAIN OCCLUSION)
  // --------------------------------------------------------------------------
  interface EdgeBodyMarker {
    label: string;
    edgeRow: number;
    side: 'LEFT' | 'RIGHT' | 'TOP' | 'BOTTOM';
    fg: VgaColor;
  }
  const edgeMarkers: EdgeBodyMarker[] = [];

  for (const body of survey.skyBodies) {
    const bAz = body.azDeg * DEG2RAD;
    const bEl = body.elDeg * DEG2RAD;
    const bDir: Vec3E = {
      e: Math.cos(bEl) * Math.sin(bAz),
      n: Math.cos(bEl) * Math.cos(bAz),
      u: Math.sin(bEl),
    };
    const pr = projectDir(bDir);
    const inFov =
      pr.fDot > 0.05 &&
      pr.col >= x + 1 &&
      pr.col <= x + w - 2 &&
      pr.row >= y + 1 &&
      pr.row <= y + h - 2;

    if (body.kind === 'sun') {
      if (inFov) {
        const sunRadCols = clamp((body.angularDiamDeg / fovH) * w * 0.5, 0.85, 5.0);
        const sunEdgeCol: VgaColor = flatColorMode
          ? VGA.WHITE
          : body.eclipsed
            ? VGA.RED
            : survey.sunElDeg < 4
              ? VGA.BRIGHT_RED
              : VGA.YELLOW;
        const rxMax = Math.ceil(sunRadCols);
        const ryMax = Math.max(0, Math.ceil(sunRadCols / cellAspectRatio));
        for (let dr = -ryMax; dr <= ryMax; dr++) {
          for (let dc = -rxMax; dc <= rxMax; dc++) {
            const d = Math.hypot(dc, dr * cellAspectRatio);
            if (d <= sunRadCols) {
              const isCore = d <= sunRadCols * 0.48;
              const ch = body.eclipsed ? (isCore ? 'o' : ':') : isCore ? '@' : 'O';
              const fg = flatColorMode ? VGA.WHITE : isCore ? VGA.WHITE : sunEdgeCol;
              buf.putClipped(Math.round(pr.col + dc), Math.round(pr.row + dr), ch, fg, VGA.BLACK, x, y, x + w, y + h);
            }
          }
        }
        if (body.eclipsed) {
          buf.textClipped(Math.round(pr.col + 2), Math.round(pr.row), 'ECLIPSE', VGA.BRIGHT_RED, VGA.BLACK, x, y, x + w, y + h);
        }
      } else {
        const elTxt = `${body.elDeg >= 0 ? '+' : ''}${Math.round(body.elDeg)}°`;
        const side: EdgeBodyMarker['side'] = pr.rDot >= 0 ? 'RIGHT' : 'LEFT';
        const edgeRow = clamp(Math.round(y + (0.5 - 0.5 * clamp(pr.ndcY, -0.9, 0.9)) * h), y + 3, y + h - 4);
        edgeMarkers.push({
          label: side === 'LEFT' ? `<- SUN ${elTxt}` : `${elTxt} SUN ->`,
          edgeRow,
          side,
          fg: flatColorMode ? VGA.WHITE : VGA.YELLOW,
        });
      }
    } else if (body.isParentPlanet || body.angularDiamDeg >= 0.15) {
      const colFg: VgaColor = flatColorMode
        ? VGA.LIGHT_GRAY
        : body.id === 'sol_earth'
          ? VGA.BRIGHT_BLUE
          : body.id === 'sol_jupiter'
            ? VGA.BROWN
            : body.id === 'sol_saturn'
              ? VGA.YELLOW
              : VGA.LIGHT_GRAY;
      if (inFov) {
        const radCols = clamp((body.angularDiamDeg / fovH) * w * 0.5, 0.85, 11.0);
        const rxMax = Math.ceil(radCols);
        const ryMax = Math.max(0, Math.ceil(radCols / cellAspectRatio));
        for (let dr = -ryMax; dr <= ryMax; dr++) {
          for (let dc = -rxMax; dc <= rxMax; dc++) {
            const d = Math.hypot(dc, dr * cellAspectRatio);
            if (d <= radCols) {
              const fracX = (dc / Math.max(0.5, radCols)) * 0.5 + 0.5;
              const lit = body.phasePct >= 88 || (body.phasePct >= 50 ? fracX >= 1 - body.phasePct / 100 : fracX <= body.phasePct / 100);
              const ch = !lit ? '.' : d > radCols * 0.8 ? 'o' : body.isParentPlanet && Math.abs(dr) === 1 ? '=' : 'O';
              buf.putClipped(Math.round(pr.col + dc), Math.round(pr.row + dr), ch, lit ? colFg : VGA.DARK_GRAY, VGA.BLACK, x, y, x + w, y + h);
            }
          }
        }
        buf.textClipped(Math.round(pr.col + radCols + 1), Math.round(pr.row), body.name.toUpperCase(), colFg, VGA.BLACK, x, y, x + w, y + h);
      } else if (body.isParentPlanet || body.elDeg > -10) {
        const elTxt = `${body.elDeg >= 0 ? '+' : ''}${Math.round(body.elDeg)}°`;
        const side: EdgeBodyMarker['side'] = pr.rDot >= 0 ? 'RIGHT' : 'LEFT';
        const shortName = body.name.split(' ')[0]!.toUpperCase();
        const edgeRow = clamp(Math.round(y + (0.5 - 0.5 * clamp(pr.ndcY, -0.9, 0.9)) * h), y + 4, y + h - 4);
        edgeMarkers.push({
          label: side === 'LEFT' ? `<- ${shortName} ${elTxt}` : `${elTxt} ${shortName} ->`,
          edgeRow,
          side,
          fg: flatColorMode ? VGA.WHITE : VGA.BRIGHT_CYAN,
        });
      }
    } else if (body.elDeg > 1 && inFov) {
      buf.putClipped(Math.round(pr.col), Math.round(pr.row), '+', flatColorMode ? VGA.WHITE : VGA.YELLOW, VGA.BLACK, x, y, x + w, y + h);
    }
  }

  // --------------------------------------------------------------------------
  // PASS 4: TERRAIN RAYCASTER (CURVED LIMB, GAP-FREE Y-BUFFER, SINGLE RAMP)
  // --------------------------------------------------------------------------
  ensureRayScratch(w, h);
  const yBuffer = scratchYBuffer;
  const colHorizonRow = scratchColHorizonRow;
  for (let i = 0; i < w; i++) {
    yBuffer[i] = y + h;
    colHorizonRow[i] = y + h;
  }

  const effectiveRelief = Math.min(terrainCfg.maxReliefM * 0.45, Math.max(180, altAglM * 0.75 + 180));
  const maxRayDistM = clamp(
    Math.sqrt(2 * bodyR * (Math.max(40, altAglM) + effectiveRelief)) * 1.15,
    2_500,
    Math.min(bodyR * 1.12, 800_000)
  );
  const sunVis = clamp((sunVec.u + 0.18) * 1.25, 0.10, 1.0);
  const defaultRamp = getHorizonSurfaceRamp(desc, terrainCfg, 0);
  let activeRampName = defaultRamp.name;
  let raysCast = 0;

  const _raySample: LocalTerrainSample = {
    heightM: 0,
    slopeDeg: 0,
    rampKey: 'rock',
    hazards: 0,
    fromLod: 0,
  };
  const _latSample: LocalTerrainSample = {
    heightM: 0,
    slopeDeg: 0,
    rampKey: 'rock',
    hazards: 0,
    fromLod: 0,
  };
  const hasDenseAtmo = lander.atmo.hasAtmosphere && lander.atmo.p0Bar > 0.005;
  const reliefGain = altAglM > 15_000 ? 6.5 : altAglM > 2_000 ? 3.8 : altAglM > 300 ? 2.0 : 1.25;
  const _shadedOut: ShadedCellOut = {
    ch: '.',
    fg: VGA.LIGHT_GRAY,
    lum: 0.5,
    rampName: defaultRamp.name,
  };

  if (camPitchDeg <= -65) {
    // NADIR straight-down fast spherical ray-intersection pass (zero distortion, zero gaps)
    const groundApprox = lander.groundElevationM;
    for (let row = 0; row < h; row++) {
      const ndcY = 1 - ((row + 0.5) / h) * 2;
      const sy = y + row;
      for (let col = 0; col < w; col++) {
        raysCast++;
        const ndcX = ((col + 0.5) / w) * 2 - 1;
        const rDir = normalize3(
          fwd.e + ndcX * tanHalfFovH * right.e + ndcY * tanHalfFovV * up.e,
          fwd.n + ndcX * tanHalfFovH * right.n + ndcY * tanHalfFovV * up.n,
          fwd.u + ndcX * tanHalfFovH * right.u + ndcY * tanHalfFovV * up.u
        );
        if (rDir.u >= -0.02) continue;

        const dz = Math.max(4, obsAltM - groundApprox);
        const flatDist = dz / Math.max(0.08, -rDir.u);
        const sampleE = obsEastM + rDir.e * flatDist;
        const sampleN = obsNorthM + rDir.n * flatDist;
        const desiredLod = flatDist < 400 && altAglM < 600 ? 0 : flatDist < 2_200 && altAglM < 4_000 ? 1 : flatDist < 14_000 ? 2 : 3;
        tileCache.sampleLocalInto(desc, frame, sampleE, sampleN, desiredLod, true, _raySample);
        const firstH = _raySample.heightM;
        const dH = Math.max(4, obsAltM - firstH);
        const refinedDist = Math.min(maxRayDistM, dH / Math.max(0.08, -rDir.u));
        const rE = obsEastM + rDir.e * refinedDist;
        const rN = obsNorthM + rDir.n * refinedDist;
        tileCache.sampleLocalInto(desc, frame, rE, rN, desiredLod, true, _raySample);
        const hDirLen = Math.sqrt(rDir.e * rDir.e + rDir.n * rDir.n) || 1;
        const dE = rDir.e / hDirLen;
        const dN = rDir.n / hDirLen;

        computeTerrainShade(
          desc, terrainCfg, defaultRamp, frame, tileCache, _latSample,
          sunVec.e, sunVec.n, sunVec.u, sunVis, hasDenseAtmo, maxRayDistM, reliefGain, flatColorMode,
          _raySample.heightM,
          firstH,
          Math.max(4, Math.abs(refinedDist - flatDist) + 12),
          rE,
          rN,
          dE,
          dN,
          refinedDist,
          desiredLod,
          _raySample.hazards,
          _shadedOut
        );
        activeRampName = _shadedOut.rampName;
        buf.put(x + col, sy, _shadedOut.ch, _shadedOut.fg, VGA.BLACK);
        if (sy < yBuffer[col]!) {
          yBuffer[col] = sy;
          colHorizonRow[col] = sy;
        }
      }
    }
  } else {
    const rayStats = runHorizonRaycasterPass(
      buf,
      desc,
      terrainCfg,
      defaultRamp,
      frame,
      tileCache,
      _raySample,
      _latSample,
      _shadedOut,
      x,
      y,
      w,
      h,
      bodyR,
      inv2R,
      obsEastM,
      obsNorthM,
      obsAltM,
      altAglM,
      camRollDeg,
      elRad,
      fovV,
      tanHalfFovH,
      tanHalfFovV,
      fwd,
      right0,
      up0,
      cosR,
      sinR,
      sunVec.e,
      sunVec.n,
      sunVec.u,
      sunVis,
      hasDenseAtmo,
      maxRayDistM,
      reliefGain,
      highDetail,
      flatColorMode,
      yBuffer,
      colHorizonRow
    );
    raysCast += rayStats.raysCast;
    activeRampName = rayStats.activeRampName;
  }

  // HIGH detail ridge/horizon silhouette accents along skyline contour
  if (highDetail && Math.abs(camRollDeg) < 1.5 && camPitchDeg > -65) {
    for (let col = 1; col < w - 1; col++) {
      const rC = yBuffer[col]!;
      const rL = yBuffer[col - 1]!;
      const rR = yBuffer[col + 1]!;
      if (rC <= y || rC >= y + h - 1) continue;
      const slopeDiff = rR - rL;
      const rimCh = slopeDiff <= -2 ? '/' : slopeDiff >= 2 ? '\\' : Math.abs(rR - rL) <= 1 && Math.abs(rC - colHorizonRow[col]!) < 0.7 ? '_' : null;
      if (rimCh) {
        const existingFg = buf.fgs[bufIdx(x + col, rC)]! as VgaColor;
        buf.put(x + col, rC, rimCh, existingFg === VGA.BLACK ? defaultRamp.colors[0]! : existingFg, VGA.BLACK);
      }
    }
  }

  // Save snapshot for non-blocking fallback if ever needed on next frame
  if (!lastGoodSnapshot || lastGoodSnapshot.w !== w || lastGoodSnapshot.h !== h) {
    lastGoodSnapshot = {
      bodyId: desc.id,
      w,
      h,
      chars: new Array<string>(w * h),
      fgs: new Uint8Array(w * h),
      bgs: new Uint8Array(w * h),
    };
  }
  lastGoodSnapshot.bodyId = desc.id;
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const si = r * w + c;
      const bi = bufIdx(x + c, y + r);
      lastGoodSnapshot.chars[si] = buf.chars[bi]!;
      lastGoodSnapshot.fgs[si] = buf.fgs[bi]!;
      lastGoodSnapshot.bgs[si] = buf.bgs[bi]!;
    }
  }

  // --------------------------------------------------------------------------
  // PASS 5: DUST DEVILS, COMETARY JETS, TRACKS, FLAGS, LANDED CRAFT, EXPLOSION
  // --------------------------------------------------------------------------
  const projectEnuSprite = (
    eM: number,
    nM: number,
    aM: number
  ): { col: number; row: number; dist: number } | null => {
    const de = eM - obsEastM;
    const dn = nM - obsNorthM;
    const dist = Math.hypot(de, dn);
    if (dist < 1.5 || dist > maxRayDistM) return null;
    const theta = dist / bodyR;
    const horizD = theta < 0.02 ? dist : (bodyR + aM) * Math.sin(theta);
    const vert = theta < 0.02 ? aM - dist * dist * inv2R - obsAltM : (bodyR + aM) * Math.cos(theta) - (bodyR + obsAltM);
    const dirE = de / dist;
    const dirN = dn / dist;
    const pr = projectDir({ e: horizD * dirE, n: horizD * dirN, u: vert });
    if (pr.fDot <= 0.05) return null;
    const sc = Math.round(pr.col);
    const sr = Math.round(pr.row);
    if (sc < x || sc >= x + w || sr < y || sr >= y + h) return null;
    if (sr > yBuffer[sc - x]! + 2) return null;
    return { col: sc, row: sr, dist };
  };

  if (desc.id === 'sol_mars' && survey.sunElDeg > 10 && altAglM < 8_000) {
    const devilAz = (simTimeSec * 4.5 + 125) % 360;
    const dAz = wrapSignedDeg(devilAz - camAzDeg);
    if (Math.abs(dAz) < fovH * 0.42) {
      const dc = Math.round(x + (0.5 + dAz / fovH) * w);
      const baseRow = Math.min(y + h - 2, Math.max(y + 4, yBuffer[clamp(dc - x, 0, w - 1)]! + 2));
      const dFg = flatColorMode ? VGA.LIGHT_GRAY : VGA.BROWN;
      buf.putClipped(dc, baseRow - 2, '~', dFg, VGA.BLACK, x, y, x + w, y + h);
      buf.putClipped(dc, baseRow - 1, '|', dFg, VGA.BLACK, x, y, x + w, y + h);
      buf.putClipped(dc, baseRow, '^', dFg, VGA.BLACK, x, y, x + w, y + h);
    }
  } else if (desc.kind === 'comet' && survey.sunElDeg > -5) {
    for (let j = 0; j < 2; j++) {
      const jetAz = (j * 135 + 42) % 360;
      const dAz = wrapSignedDeg(jetAz - camAzDeg);
      if (Math.abs(dAz) < fovH * 0.42) {
        const jc = Math.round(x + (0.5 + dAz / fovH) * w);
        const topGround = yBuffer[clamp(jc - x, 0, w - 1)]!;
        const jFg = flatColorMode ? VGA.WHITE : VGA.BRIGHT_CYAN;
        for (let k = 1; k <= 5; k++) {
          const jr = topGround - k;
          if (jr >= y) {
            const sway = Math.round(Math.sin(simTimeSec * 2.5 + k * 0.7 + j));
            buf.putClipped(jc + sway, jr, k < 3 ? '|' : ':', jFg, VGA.BLACK, x, y, x + w, y + h);
          }
        }
      }
    }
  }

  if (explorer && explorer.trail.length > 0) {
    for (let i = 0; i < explorer.trail.length; i += 2) {
      const pt = explorer.trail[i]!;
      const pr = projectEnuSprite(pt.eastM, pt.northM, pt.altM + 0.15);
      if (pr && pr.dist < 600) {
        buf.putClipped(pr.col, pr.row, pt.mode === 'ROVER' ? '=' : ':', VGA.DARK_GRAY, VGA.BLACK, x, y, x + w, y + h);
      }
    }
  }

  const drawFlagAt = (fe: number, fn: number, fa: number, label: string, fg: VgaColor) => {
    const pr = projectEnuSprite(fe, fn, fa + 1.5);
    if (!pr) return;
    buf.putClipped(pr.col, pr.row - 1, 'P', fg, VGA.BLACK, x, y, x + w, y + h);
    buf.putClipped(pr.col, pr.row, '|', VGA.WHITE, VGA.BLACK, x, y, x + w, y + h);
    if (pr.dist < 1_800) {
      buf.textClipped(pr.col + 2, pr.row - 1, label, fg, VGA.BLACK, x, y, x + w, y + h);
    }
  };

  if (explorer && explorer.flagPlantedHere && explorer.flagEastM !== null && explorer.flagNorthM !== null) {
    drawFlagAt(explorer.flagEastM, explorer.flagNorthM, explorer.flagAltM ?? obsAltM, 'FLAG', flatColorMode ? VGA.WHITE : VGA.BRIGHT_GREEN);
  } else if (Math.hypot(obsEastM, obsNorthM) > 6 && altAglM < 2_500) {
    drawFlagAt(0, 0, siteElevM, opts.siteName ? opts.siteName.slice(0, 12) : 'SITE', flatColorMode ? VGA.WHITE : VGA.YELLOW);
  }

  if (isSurfaceExplore && Math.hypot(lander.eastM - obsEastM, lander.northM - obsNorthM) > 4) {
    const lp = projectEnuSprite(lander.eastM, lander.northM, lander.altAslM + 2.5);
    if (lp) {
      const lFg = flatColorMode ? VGA.WHITE : VGA.BRIGHT_CYAN;
      if (lp.dist < 120) {
        buf.textClipped(lp.col - 1, lp.row - 2, '_|_', lFg, VGA.BLACK, x, y, x + w, y + h);
        buf.textClipped(lp.col - 2, lp.row - 1, '/###\\', VGA.WHITE, VGA.BLACK, x, y, x + w, y + h);
        buf.textClipped(lp.col - 2, lp.row, '/   \\', VGA.LIGHT_GRAY, VGA.BLACK, x, y, x + w, y + h);
      } else {
        buf.putClipped(lp.col, lp.row, '^', lFg, VGA.BLACK, x, y, x + w, y + h);
        buf.textClipped(lp.col + 1, lp.row, 'LANDER', lFg, VGA.BLACK, x, y, x + w, y + h);
      }
    }
  }

  if (lander.stage === 'CRASH') {
    const cx = Math.floor(x + w * 0.5);
    const cy = Math.floor(y + h * 0.65);
    const f = clamp(lander.crashAnimFrame, 0, LANDER_CONFIG.explosionFrames - 1);
    const frames = [
      ['  *  ', ' *#* ', '  *  '],
      [' \\*/ ', '*#@#*', ' /*\\ '],
      ['. * .', '* @ *', '. * .'],
      ['  .  ', ' . . ', '     '],
    ];
    const sprite = frames[f]!;
    const eFg = flatColorMode ? VGA.WHITE : f < 2 ? VGA.YELLOW : f === 2 ? VGA.BRIGHT_RED : VGA.DARK_GRAY;
    sprite.forEach((line, idx) => {
      buf.textClipped(cx - 2, cy - 1 + idx, line, eFg, VGA.BLACK, x, y, x + w, y + h);
    });
  }

  // --------------------------------------------------------------------------
  // PASS 6: WHOLE-CELL INSTRUMENT HUD OVERLAYS (1-CELL DARK MARGIN, WHITE & BRIGHT CYAN)
  // --------------------------------------------------------------------------
  const hudMask = scratchHudMask;
  hudMask.fill(0, 0, w * h);

  const markHudMargin = (col: number, row: number) => {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const cc = col + dc;
        const rr = row + dr;
        if (cc < x || cc >= x + w || rr < y || rr >= y + h) continue;
        const mi = (rr - y) * w + (cc - x);
        if (hudMask[mi] === 0) {
          buf.put(cc, rr, ' ', VGA.BLACK, VGA.BLACK);
        }
      }
    }
  };

  const putHudText = (col: number, row: number, str: string, fg: VgaColor) => {
    const iy = Math.floor(row);
    const ix0 = Math.floor(col);
    if (iy < y || iy >= y + h) return;
    // First clear 1-cell margin ONLY around non-space HUD glyphs (never punch holes for interior gaps)
    for (let i = 0; i < str.length; i++) {
      if (str[i] === ' ') continue;
      const ix = ix0 + i;
      if (ix >= x && ix < x + w) markHudMargin(ix, iy);
    }
    for (let i = 0; i < str.length; i++) {
      const ch = str[i]!;
      if (ch === ' ') continue;
      const ix = ix0 + i;
      if (ix < x || ix >= x + w) continue;
      buf.put(ix, iy, ch, fg, VGA.BLACK);
      hudMask[(iy - y) * w + (ix - x)] = 1;
    }
  };

  const ladderFg: VgaColor = VGA.WHITE;
  const markerFg: VgaColor = flatColorMode ? VGA.WHITE : VGA.BRIGHT_CYAN;

  // 6a. Top Heading Tape (N, NE, E, ... with degrees)
  if (w >= 26 && h >= 10) {
    const tapeW = Math.min(w - 16, 46);
    const tapeX0 = x + Math.floor((w - tapeW) * 0.5);
    const tapeRow = y + 1;
    const degPerCol = 2.0;
    const tapeChars = new Array<string>(tapeW).fill('-');
    for (let tc = 0; tc < tapeW; tc++) {
      const d = wrapDeg360(camAzDeg + (tc - tapeW * 0.5) * degPerCol);
      const nearest15 = Math.round(d / 15) * 15;
      if (Math.abs(wrapSignedDeg(d - nearest15)) < degPerCol * 0.55) {
        const lbl = compassLabel(nearest15);
        for (let k = 0; k < lbl.length && tc + k < tapeW; k++) {
          tapeChars[tc + k] = lbl[k]!;
        }
      }
    }
    putHudText(tapeX0, tapeRow, tapeChars.join(''), markerFg);
    const hdgStr = `v${String(Math.round(camAzDeg)).padStart(3, '0')}`;
    putHudText(x + Math.floor(w * 0.5 - hdgStr.length * 0.5), tapeRow + 1, hdgStr, markerFg);
  }

  // 6b. Pitch Ladder every 10 deg + horizon 0 line (tilts with roll) + numeric pitch/roll readout
  if (w >= 24 && h >= 12) {
    const wingSpan = 0.24;
    for (let pDeg = -80; pDeg <= 80; pDeg += 10) {
      const prRad = pDeg * DEG2RAD;
      const rungDir: Vec3E = {
        e: Math.cos(prRad) * Math.sin(azRad),
        n: Math.cos(prRad) * Math.cos(azRad),
        u: Math.sin(prRad),
      };
      const proj = projectDir(rungDir);
      if (proj.fDot <= 0.1) continue;
      const py = Math.round(proj.row);
      const px = Math.round(proj.col);
      if (py < y + 3 || py > y + h - 4) continue;
      if (px < x + 6 || px > x + w - 7) continue;

      if (Math.abs(camRollDeg) < 1.5) {
        if (pDeg === 0) {
          const label = '---- 0 ----';
          putHudText(px - Math.floor(label.length / 2), py, label, ladderFg);
        } else {
          const pTag = `${pDeg > 0 ? '+' : ''}${pDeg}`;
          const dash = pDeg > 0 ? '---' : '- -';
          const leftHalf = `${pTag.padStart(3)} ${dash}`;
          const rightHalf = `${dash} ${pTag.padEnd(3)}`;
          putHudText(px - 10, py, leftHalf, ladderFg);
          putHudText(px + 4, py, rightHalf, ladderFg);
        }
      } else {
        const leftDir = normalize3(rungDir.e - wingSpan * right0.e, rungDir.n - wingSpan * right0.n, rungDir.u);
        const rightDir = normalize3(rungDir.e + wingSpan * right0.e, rungDir.n + wingSpan * right0.n, rungDir.u);
        const lPr = projectDir(leftDir);
        const rPr = projectDir(rightDir);
        if (pDeg === 0) {
          putHudText(px - 1, py, '0', ladderFg);
          if (lPr.fDot > 0.1) putHudText(Math.round(lPr.col) - 2, Math.round(lPr.row), '----', ladderFg);
          if (rPr.fDot > 0.1) putHudText(Math.round(rPr.col) - 1, Math.round(rPr.row), '----', ladderFg);
        } else {
          const pTag = `${pDeg > 0 ? '+' : ''}${pDeg}`;
          const dash = pDeg > 0 ? '--' : '..';
          if (lPr.fDot > 0.1) putHudText(Math.round(lPr.col) - 2, Math.round(lPr.row), `${pTag}${dash}`, ladderFg);
          if (rPr.fDot > 0.1) putHudText(Math.round(rPr.col) - 2, Math.round(rPr.row), `${dash}${pTag}`, ladderFg);
        }
      }
    }
    // Center reticle & numeric pitch/roll readout beside ladder
    const cx = x + Math.floor(w * 0.5);
    const cy = y + Math.floor(h * 0.5);
    putHudText(cx - 1, cy, '-+-', ladderFg);
    const prText = `P:${Math.round(camPitchDeg)} R:${Math.round(camRollDeg)}`;
    putHudText(Math.min(x + w - prText.length - 1, cx + 14), cy, prText, ladderFg);
  }

  // 6c. Velocity Vector Marker (-o-)
  if (!isSurfaceExplore && speed3 > 0.4) {
    const velDir = normalize3(lander.ve, lander.vn, lander.vz);
    const vPr = projectDir(velDir);
    if (vPr.fDot > 0.05 && vPr.col >= x + 2 && vPr.col <= x + w - 3 && vPr.row >= y + 3 && vPr.row <= y + h - 3) {
      putHudText(Math.round(vPr.col) - 1, Math.round(vPr.row), '-o-', markerFg);
    } else {
      const side = vPr.rDot >= 0 ? 'RIGHT' : 'LEFT';
      const vr = clamp(Math.round(y + (0.5 - 0.5 * clamp(vPr.ndcY, -0.85, 0.85)) * h), y + 4, y + h - 5);
      const vTxt = side === 'LEFT' ? '<- VEL' : 'VEL ->';
      putHudText(side === 'LEFT' ? x + 1 : x + w - vTxt.length - 1, vr, vTxt, markerFg);
    }
  }

  // 6d. Landing Site Target Marker (<> diamond + distance, or edge bearing arrow)
  {
    const siteDir = normalize3(deSite, dnSite, dzSite);
    const sPr = projectDir(siteDir);
    const dStr = formatShortDist(siteDist3M);
    if (sPr.fDot > 0.05 && sPr.col >= x + 2 && sPr.col <= x + w - 8 && sPr.row >= y + 3 && sPr.row <= y + h - 3) {
      putHudText(Math.round(sPr.col) - 1, Math.round(sPr.row), `<>${dStr}`, markerFg);
    } else {
      const brg = String(Math.round(siteAzDeg)).padStart(3, '0');
      const rVal = sPr.rDot;
      const uVal = sPr.uDot;
      if (Math.abs(rVal) >= Math.abs(uVal) || sPr.fDot <= 0) {
        const isRight = rVal >= 0;
        const sr = clamp(Math.round(y + (0.5 - 0.5 * clamp(sPr.ndcY, -0.85, 0.85)) * h), y + 4, y + h - 5);
        const txt = isRight ? `<>${brg}° ${dStr}->` : `<-<>${brg}° ${dStr}`;
        putHudText(isRight ? x + w - txt.length - 1 : x + 1, sr, txt, markerFg);
      } else if (uVal >= 0) {
        const txt = `^ <>${brg}° ${dStr}`;
        putHudText(clamp(Math.round(sPr.col) - 5, x + 2, x + w - txt.length - 2), y + 3, txt, markerFg);
      } else {
        const txt = `v <>${brg}° ${dStr}`;
        putHudText(clamp(Math.round(sPr.col) - 5, x + 2, x + w - txt.length - 2), y + h - 3, txt, markerFg);
      }
    }
  }

  // 6e. Nadir Marker (straight down)
  if (!isSurfaceExplore) {
    const nPr = projectDir({ e: 0, n: 0, u: -1 });
    if (nPr.fDot > 0.05 && nPr.col >= x + 2 && nPr.col <= x + w - 6 && nPr.row >= y + 3 && nPr.row <= y + h - 3) {
      putHudText(Math.round(nPr.col) - 1, Math.round(nPr.row), '[v]NAD', markerFg);
    } else if (altAglM > 400) {
      putHudText(x + Math.floor(w * 0.5) - 3, y + h - 2, 'v NAD', markerFg);
    }
  }

  // 6f. Off-screen Sun & Parent Planet edge markers
  for (const em of edgeMarkers) {
    const col = em.side === 'LEFT' ? x + 1 : x + w - em.label.length - 1;
    putHudText(col, em.edgeRow, em.label, em.fg);
  }

  // 6g. Bottom-left "LOOK ANGLE" readout (pitch, yaw, camera mode, altitude AGL)
  {
    const look1 = `LOOK ANGLE P:${Math.round(camPitchDeg)} Y:${Math.round(camAzDeg)}`;
    const look2 = `CAM:${cameraMode} AGL:${formatShortDist(altAglM)}`;
    putHudText(x + 1, y + h - 3, look1, markerFg);
    putHudText(x + 1, y + h - 2, look2, markerFg);
  }

  // 6h. "FORMING n%" non-blocking streaming notice
  if (tileCache.isForming) {
    const fStr = `[FORMING ${tileCache.formingProgressPct}%]`;
    putHudText(x + w - fStr.length - 1, y + 3, fStr, markerFg);
  }

  const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tStart;
  return {
    lastRenderMs: ms,
    activeRamp: activeRampName,
    raysCast,
    forming: tileCache.isForming,
    formingPct: tileCache.formingProgressPct,
    cameraMode,
    camPitchDeg,
    camAzDeg,
  };
}

function renderGasGiantCloudView(
  buf: AsciiCellBuffer,
  desc: SurfaceBodyDescriptor,
  lander: LanderState,
  opts: HorizonRenderOptions
): void {
  const { x, y, w, h, flatColorMode, simTimeSec } = opts;
  const isIceGiant = desc.kind === 'ice giant' || desc.kind === 'mini-Neptune';
  const depthFrac = clamp(lander.localPressureBar / Math.max(10, lander.atmo.crushPressureBar), 0, 1);

  const deckColors: readonly VgaColor[] = flatColorMode
    ? [VGA.DARK_GRAY, VGA.LIGHT_GRAY, VGA.WHITE]
    : isIceGiant
      ? [VGA.BLUE, VGA.CYAN, VGA.BRIGHT_CYAN, VGA.WHITE]
      : [VGA.RED, VGA.BROWN, VGA.YELLOW, VGA.WHITE];

  const glyphs = ' .:-=+*oO#%@';
  const scrollY = simTimeSec * 4.2;
  const scrollX = simTimeSec * 2.5;

  const lightningTick = Math.floor(simTimeSec * 3.5);
  const hasLightning = !flatColorMode && lander.localPressureBar > 3.0 && hash2(lightningTick, 41, 91) > 0.83;
  const lightCol = x + Math.floor(hash2(lightningTick, 12, 55) * w);

  for (let row = 0; row < h; row++) {
    const sy = y + row;
    const altBand = row / h;
    for (let col = 0; col < w; col++) {
      const sx = x + col;
      const u = col * 0.14 + scrollX * 0.25;
      const v = row * 0.35 + scrollY * (0.2 + altBand * 0.2);
      const layer1 = Math.sin(u * 0.9 + Math.cos(v * 0.7)) * 0.5 + 0.5;
      const layer2 = Math.cos(u * 1.9 - v * 1.2 + lander.eastM * 0.005) * 0.5 + 0.5;
      const density = clamp(layer1 * 0.65 + layer2 * 0.35 - depthFrac * 0.28 + altBand * 0.2, 0, 0.98);

      const gIdx = Math.min(glyphs.length - 1, Math.floor(density * (glyphs.length - 1)));
      const cIdx = Math.min(deckColors.length - 1, Math.floor((1 - depthFrac * 0.7) * density * deckColors.length));
      buf.put(sx, sy, glyphs[gIdx]!, deckColors[cIdx]!, VGA.BLACK);
    }
  }

  if (hasLightning) {
    for (let r = 2; r < Math.min(h - 2, 14); r++) {
      const zig = Math.round(Math.sin(r * 1.9 + lightningTick) * 1.5);
      buf.putClipped(lightCol + zig, y + r, r % 2 === 0 ? '/' : '\\', VGA.BRIGHT_CYAN, VGA.BLACK, x, y, x + w, y + h);
    }
  }

  if (lander.stage === 'SIGNAL_LOST') {
    const msg = lander.outcomeReason;
    const bw = Math.min(w - 4, Math.max(46, msg.length + 6));
    const bh = 7;
    const bx = x + Math.floor((w - bw) / 2);
    const by = y + Math.floor((h - bh) / 2);
    buf.box(bx, by, bw, bh, {
      fg: VGA.BRIGHT_RED,
      bg: VGA.BLACK,
      double: true,
      title: 'PROBE TELEMETRY LOST',
      titleFg: VGA.YELLOW,
      fillChar: ' ',
    });
    buf.text(bx + 2, by + 2, msg.slice(0, bw - 4), VGA.BRIGHT_RED, VGA.BLACK, bw - 4);
    buf.text(bx + 2, by + 4, '[ENTER/R] Relaunch Probe   [ESC/BACKSPACE] Return to Orbit', VGA.LIGHT_GRAY, VGA.BLACK, bw - 4);
  }
}

export { DENSITY_RAMP };
