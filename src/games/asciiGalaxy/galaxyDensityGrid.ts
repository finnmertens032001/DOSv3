import {
  type AsciiDepthBuffer,
  type Camera3DState,
  dimVgaColor,
  type Vec3,
} from './camera3d';
import { DENSITY_RAMP, type MapDetailMode, VGA, type VgaColor } from './config';
import { lookupSubSample3x2Glyph, solveBlockCell3x2 } from './detailRenderer';
import { computeStellarDensityPerLy3, evaluateSpiralStructure } from './galaxyModel';
import type { LayerMode } from './types';

/**
 * ============================================================================
 * ASCII GALAXY — COARSE 3D GALAXY DENSITY GRID (64x64x32) & RAY-MARCHER
 *
 * Precomputes the Milky Way analytic density field (galaxyModel.ts) into a
 * 64x64x32 3D voxel grid covering +/-64,000 ly XY and +/-16,000 ly Z via
 * Web Worker, cached by (seed, totalStarsBillion).
 * Ray-marches ~48 steps front-to-back per screen cell with fixed per-cell
 * jitter, bounding-sphere clipping, trilinear interpolation, and 2D-matched
 * optical depth + regional VGA colors.
 * ============================================================================
 */

export const GRID_NX = 64;
export const GRID_NY = 64;
export const GRID_NZ = 32;
export const GRID_HALF_XY_LY = 64_000;
export const GRID_HALF_Z_LY = 16_000;
export const BOUND_SPHERE_R_LY = 58_000;

export const REGION_HALO = 0;
export const REGION_DISK = 1;
export const REGION_ARM = 2;
export const REGION_BULGE = 3;
export const REGION_CORE = 4;
export const REGION_HII = 5;

export interface GalaxyDensityGridData {
  key: string;
  nx: number;
  ny: number;
  nz: number;
  density: Float32Array;
  regionClass: Uint8Array;
  armPacked: Uint8Array;
  hiiPacked: Uint8Array;
  dustPacked: Uint8Array;
}

export interface GalaxyGridWorkerRequest {
  key: string;
  seed: number;
  totalStarsBillion: number;
}

export interface GalaxyGridWorkerResponse {
  key: string;
  density: Float32Array;
  regionClass: Uint8Array;
  armPacked: Uint8Array;
  hiiPacked: Uint8Array;
  dustPacked: Uint8Array;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function buildGalaxyDensityGrid(
  seed: number,
  totalStarsBillion: number
): GalaxyDensityGridData {
  const key = `${seed}:${totalStarsBillion}`;
  const total = GRID_NX * GRID_NY * GRID_NZ;
  const density = new Float32Array(total);
  const regionClass = new Uint8Array(total);
  const armPacked = new Uint8Array(total);
  const hiiPacked = new Uint8Array(total);
  const dustPacked = new Uint8Array(total);

  const stepXY = (GRID_HALF_XY_LY * 2) / GRID_NX;
  const stepZ = (GRID_HALF_Z_LY * 2) / GRID_NZ;

  for (let iz = 0; iz < GRID_NZ; iz++) {
    const zLy = -GRID_HALF_Z_LY + (iz + 0.5) * stepZ;
    const zFalloff = 1 - smoothstep(11_500, 15_500, Math.abs(zLy));
    const planeFactor = Math.exp(-Math.abs(zLy) / 600);
    for (let iy = 0; iy < GRID_NY; iy++) {
      const yLy = -GRID_HALF_XY_LY + (iy + 0.5) * stepXY;
      const rowOff = (iz * GRID_NY + iy) * GRID_NX;
      for (let ix = 0; ix < GRID_NX; ix++) {
        const xLy = -GRID_HALF_XY_LY + (ix + 0.5) * stepXY;
        const r = Math.hypot(xLy, yLy);
        const r3d = Math.hypot(xLy, yLy, zLy);

        const idx = rowOff + ix;
        if (r >= 55_500 || Math.abs(zLy) >= 15_600) {
          density[idx] = 0;
          regionClass[idx] = REGION_HALO;
          continue;
        }

        // Smooth radial falloff & cutoff between R = 45,000 and 55,000 ly so box edges are zero
        const radialCutoff = 1 - smoothstep(45_000, 55_000, r);

        let rho = computeStellarDensityPerLy3(xLy, yLy, zLy, totalStarsBillion);
        const spiral = evaluateSpiralStructure(xLy, yLy);

        // Same midplane dust-lane attenuation as 2D overview
        rho *= (1 - spiral.dustLane * planeFactor * 0.58) * radialCutoff * zFalloff;

        density[idx] = rho;
        armPacked[idx] = Math.min(255, Math.round((spiral.armBoost / 1.6) * 255));
        hiiPacked[idx] = Math.min(255, Math.round(Math.min(1, spiral.hiiBoost) * 255));
        dustPacked[idx] = Math.min(255, Math.round(Math.min(1, spiral.dustLane) * 255));

        let cls = REGION_DISK;
        if (r3d < 4200) cls = REGION_CORE;
        else if (r3d < 12_500 && Math.abs(zLy) < 3500) cls = REGION_BULGE;
        else if (Math.abs(zLy) > 2600 || r > 36_000) cls = REGION_HALO;
        else if (spiral.hiiBoost > 0.3 && Math.abs(zLy) < 900) cls = REGION_HII;
        else if (spiral.armBoost > 0.45) cls = REGION_ARM;

        regionClass[idx] = cls;
      }
    }
  }

  return {
    key,
    nx: GRID_NX,
    ny: GRID_NY,
    nz: GRID_NZ,
    density,
    regionClass,
    armPacked,
    hiiPacked,
    dustPacked,
  };
}

export class GalaxyDensityGridCache {
  private current: GalaxyDensityGridData | null = null;
  private pendingKey: string | null = null;
  private worker: Worker | null = null;
  private lastResultTsMs = 0;

  constructor() {
    this.initWorker();
  }

  private initWorker(): void {
    if (typeof Worker === 'undefined') return;
    try {
      this.worker = new Worker(new URL('./galaxyGridWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (ev: MessageEvent<GalaxyGridWorkerResponse>) => {
        const d = ev.data;
        this.pendingKey = null;
        this.lastResultTsMs = Date.now();
        this.current = {
          key: d.key,
          nx: GRID_NX,
          ny: GRID_NY,
          nz: GRID_NZ,
          density: d.density,
          regionClass: d.regionClass,
          armPacked: d.armPacked,
          hiiPacked: d.hiiPacked,
          dustPacked: d.dustPacked,
        };
      };
      this.worker.onerror = () => {
        this.disposeWorker();
      };
    } catch {
      this.worker = null;
    }
  }

  private disposeWorker(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.pendingKey = null;
  }

  public ensureWorker(): void {
    if (!this.worker) this.initWorker();
  }

  public dispose(): void {
    this.disposeWorker();
    this.current = null;
  }

  public get isBusy(): boolean {
    return this.pendingKey !== null;
  }

  public get lastResultAgeSec(): number | null {
    return this.lastResultTsMs > 0 ? (Date.now() - this.lastResultTsMs) / 1000 : null;
  }

  public getGrid(seed: number, totalStarsBillion: number): GalaxyDensityGridData {
    const key = `${seed}:${totalStarsBillion}`;
    if (this.current && this.current.key === key) {
      return this.current;
    }

    if (!this.worker || !this.current) {
      const built = buildGalaxyDensityGrid(seed, totalStarsBillion);
      this.current = built;
      this.pendingKey = null;
      this.lastResultTsMs = Date.now();
      return built;
    }

    if (this.pendingKey !== key) {
      this.pendingKey = key;
      const req: GalaxyGridWorkerRequest = { key, seed, totalStarsBillion };
      this.worker.postMessage(req);
    }
    return this.current;
  }
}

const R_CYL_CUTOFF_SQ = 55_000 * 55_000;
const BOUND_SPHERE_R_SQ = BOUND_SPHERE_R_LY * BOUND_SPHERE_R_LY;

function colorForGalaxySample(
  rCyl: number,
  r3d: number,
  absZ: number,
  brightness: number,
  armBoost: number,
  hiiBoost: number,
  dustLane: number,
  isProj: boolean,
  outOfSlab: boolean
): VgaColor {
  if (outOfSlab) return VGA.DARK_GRAY;
  if (r3d < 4200) {
    return brightness > 0.72 ? VGA.WHITE : VGA.YELLOW;
  }
  if (r3d < 12_500 && absZ < 3500) {
    return brightness > 0.5 ? VGA.YELLOW : VGA.BROWN;
  }
  if (!isProj && absZ > 2600) {
    return VGA.DARK_GRAY;
  }
  if (hiiBoost > 0.3 && absZ < 900) {
    return brightness > 0.52 ? VGA.BRIGHT_MAGENTA : VGA.MAGENTA;
  }
  if (dustLane > 0.36 && brightness < 0.38 && absZ < 600) {
    return VGA.DARK_GRAY;
  }
  if (armBoost > 0.45) {
    return brightness > 0.45 ? VGA.BRIGHT_CYAN : VGA.BRIGHT_BLUE;
  }
  if (rCyl > 32_000) {
    return VGA.DARK_GRAY;
  }
  return brightness > 0.3 ? VGA.CYAN : VGA.BLUE;
}

/**
 * Deterministic fixed per-cell jitter in [0, 1) so ray steps show zero banding and zero temporal flicker.
 */
function cellJitterHash(col: number, row: number): number {
  let h = (Math.imul(col | 0, 374761393) + Math.imul(row | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

export interface RaymarchStats {
  rayEntryMin: number | null;
  rayExitMax: number | null;
  marchedRays: number;
  drawnCells: number;
  nanGuards: number;
}

const GALAXY_BLOCK_RAMP: readonly VgaColor[] = [
  VGA.WHITE,
  VGA.YELLOW,
  VGA.BROWN,
  VGA.BRIGHT_CYAN,
  VGA.CYAN,
  VGA.BRIGHT_BLUE,
  VGA.BLUE,
  VGA.BRIGHT_MAGENTA,
  VGA.MAGENTA,
  VGA.DARK_GRAY,
];

let tmpGridW = 0;
let tmpGridH = 0;
let tmpLuma = new Float32Array(0);
let tmpFg = new Uint8Array(0);
let tmpDepth = new Float32Array(0);

function ensureScratch(w: number, h: number): void {
  const n = w * h;
  if (w !== tmpGridW || h !== tmpGridH || tmpLuma.length < n) {
    tmpGridW = w;
    tmpGridH = h;
    tmpLuma = new Float32Array(n);
    tmpFg = new Uint8Array(n);
    tmpDepth = new Float32Array(n);
  } else {
    tmpLuma.fill(0, 0, n);
  }
}

/**
 * Ray-marches the cached 64x64x32 Milky Way 3D density grid front-to-back.
 * Uses bounding-sphere clipping (clamped to camera origin when inside),
 * circular radial falloff, trilinear voxel interpolation, per-cell jitter,
 * and 2D-calibrated optical depth accumulation.
 */
export function raymarchGalaxy3D(
  db: AsciiDepthBuffer,
  grid: GalaxyDensityGridData,
  cam: Camera3DState,
  camTargetLy: Vec3,
  galRotRad: number,
  layerMode: LayerMode,
  slabCenterZLy: number,
  slabHalfThickLy: number,
  halfRes: boolean,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  detailMode: MapDetailMode = 'STANDARD'
): RaymarchStats {
  const stats: RaymarchStats = {
    rayEntryMin: null,
    rayExitMax: null,
    marchedRays: 0,
    drawnCells: 0,
    nanGuards: 0,
  };

  if (
    !Number.isFinite(cam.unitsPerCell) ||
    cam.unitsPerCell <= 0 ||
    !Number.isFinite(camTargetLy.x) ||
    !Number.isFinite(camTargetLy.y) ||
    !Number.isFinite(camTargetLy.z)
  ) {
    stats.nanGuards++;
    return stats;
  }

  const { R, U, E } = cam.basis;
  const lyPerCell = cam.unitsPerCell;
  const focalLy = cam.focalCells * lyPerCell;
  const cosR = Math.cos(-galRotRad);
  const sinR = Math.sin(-galRotRad);

  const steps = 48;
  const stepStride = halfRes ? 2 : 1;

  const isSlice = layerMode === 'SLICE';
  const isGhost = layerMode === 'SLICE_GHOST';
  const isProj = layerMode === 'PROJECTION';

  const density = grid.density;
  const armPacked = grid.armPacked;
  const hiiPacked = grid.hiiPacked;
  const dustPacked = grid.dustPacked;
  const nx = grid.nx;
  const ny = grid.ny;
  const nz = grid.nz;
  const nxMax = nx - 1;
  const nyMax = ny - 1;
  const nzMax = nz - 1;
  const nyNx = ny * nx;

  const invStepXY = nx / (GRID_HALF_XY_LY * 2);
  const invStepZ = nz / (GRID_HALF_Z_LY * 2);

  // Clamp slab bounds cleanly even if slabCenterZLy drifted far out of galactic plane
  const effSlabCenter = Number.isFinite(slabCenterZLy)
    ? Math.max(-15_000, Math.min(15_000, slabCenterZLy))
    : 0;
  const effSlabHalf = Number.isFinite(slabHalfThickLy) && slabHalfThickLy > 10 ? slabHalfThickLy : 1500;
  const activeZMin = isSlice ? Math.max(-15_500, effSlabCenter - effSlabHalf) : -15_500;
  const activeZMax = isSlice ? Math.min(15_500, effSlabCenter + effSlabHalf) : 15_500;
  if (activeZMax <= activeZMin) return stats;

  const boxW = Math.max(1, x1 - x0);
  const boxH = Math.max(1, y1 - y0);
  const useSubDetail = !halfRes && detailMode !== 'STANDARD';
  if (useSubDetail) {
    ensureScratch(boxW, boxH);
  }

  for (let row = y0; row < y1; row += stepStride) {
    const yCells = -(row - cam.centerRow) * cam.cellAspect;
    const localR = row - y0;
    for (let col = x0; col < x1; col += stepStride) {
      const xCells = col - cam.centerCol;
      const localC = col - x0;

      let rayOx: number;
      let rayOy: number;
      let rayOz: number;
      let rayDx: number;
      let rayDy: number;
      let rayDz: number;

      const planeX = camTargetLy.x + (xCells * R.x + yCells * U.x) * lyPerCell;
      const planeY = camTargetLy.y + (xCells * R.y + yCells * U.y) * lyPerCell;
      const planeZ = camTargetLy.z + (xCells * R.z + yCells * U.z) * lyPerCell;

      if (!cam.perspective) {
        rayDx = -E.x;
        rayDy = -E.y;
        rayDz = -E.z;
        // Start slightly behind bounding sphere when camera target sits inside galaxy sphere
        // so orthographic 3D view integrates the full column cleanly along -E
        rayOx = planeX + E.x * BOUND_SPHERE_R_LY;
        rayOy = planeY + E.y * BOUND_SPHERE_R_LY;
        rayOz = planeZ + E.z * BOUND_SPHERE_R_LY;
      } else {
        const eyeX = camTargetLy.x + E.x * focalLy;
        const eyeY = camTargetLy.y + E.y * focalLy;
        const eyeZ = camTargetLy.z + E.z * focalLy;
        const vx = planeX - eyeX;
        const vy = planeY - eyeY;
        const vz = planeZ - eyeZ;
        const vLen = Math.sqrt(vx * vx + vy * vy + vz * vz);
        if (!Number.isFinite(vLen) || vLen < 1e-12) continue;
        const invV = 1 / vLen;
        rayDx = vx * invV;
        rayDy = vy * invV;
        rayDz = vz * invV;
        rayOx = eyeX;
        rayOy = eyeY;
        rayOz = eyeZ;
      }

      // Clip against bounding sphere (never an AABB cube) without array allocation
      const sb = rayOx * rayDx + rayOy * rayDy + rayOz * rayDz;
      const sc = rayOx * rayOx + rayOy * rayOy + rayOz * rayOz - BOUND_SPHERE_R_SQ;
      const disc = sb * sb - sc;
      if (disc <= 0) continue;
      const sq = Math.sqrt(disc);
      const hit0 = -sb - sq;
      const hit1 = -sb + sq;

      // Skip rays whose exit point is strictly behind the camera
      if (hit1 <= 0) continue;

      // Clamp entry to 0 whenever camera is inside bounding sphere (tEnter < 0)
      let tStart = hit0 > 0 ? hit0 : 0;
      let tEnd = hit1;

      if (Math.abs(rayDz) > 1e-6) {
        const invDz = 1 / rayDz;
        const tz1 = (activeZMin - rayOz) * invDz;
        const tz2 = (activeZMax - rayOz) * invDz;
        const zMinT = tz1 < tz2 ? tz1 : tz2;
        const zMaxT = tz1 > tz2 ? tz1 : tz2;
        if (zMinT > tStart) tStart = zMinT;
        if (zMaxT < tEnd) tEnd = zMaxT;
      } else if (rayOz < activeZMin || rayOz > activeZMax) {
        continue;
      }

      if (tEnd <= tStart) continue;

      stats.marchedRays++;
      if (stats.rayEntryMin === null || tStart < stats.rayEntryMin) stats.rayEntryMin = tStart;
      if (stats.rayExitMax === null || tEnd > stats.rayExitMax) stats.rayExitMax = tEnd;

      const dt = (tEnd - tStart) / steps;
      const jitter = cellJitterHash(col, row);
      const t0 = tStart + jitter * dt;

      // Rotate ray origin & direction into galaxy coordinates once per ray
      const gOx = rayOx * cosR - rayOy * sinR;
      const gOy = rayOx * sinR + rayOy * cosR;
      const gDx = rayDx * cosR - rayDy * sinR;
      const gDy = rayDx * sinR + rayDy * cosR;

      let gx = gOx + gDx * t0;
      let gy = gOy + gDy * t0;
      let wz = rayOz + rayDz * t0;
      const stepGx = gDx * dt;
      const stepGy = gDy * dt;
      const stepWz = rayDz * dt;

      let accumCol = 0;
      let weightSum = 0;
      let weightedGx = 0;
      let weightedGy = 0;
      let weightedWz = 0;
      let weightedR3d = 0;
      let weightedRCyl = 0;
      let weightedAbsZ = 0;
      let peakWeight = 0;
      let peakT = (tStart + tEnd) * 0.5;
      let sawInSlab = false;

      for (let s = 0; s < steps; s++, gx += stepGx, gy += stepGy, wz += stepWz) {
        const rSq = gx * gx + gy * gy;
        if (rSq >= R_CYL_CUTOFF_SQ) continue;

        const absZ = wz < 0 ? -wz : wz;
        if (absZ >= 15_500) continue;

        const inSlab = !isGhost || Math.abs(wz - effSlabCenter) <= effSlabHalf;
        if (isSlice && !inSlab) continue;
        if (inSlab) sawInSlab = true;

        const fx = (gx + GRID_HALF_XY_LY) * invStepXY - 0.5;
        const fy = (gy + GRID_HALF_XY_LY) * invStepXY - 0.5;
        const fz = (wz + GRID_HALF_Z_LY) * invStepZ - 0.5;

        const ix0 = Math.floor(fx);
        const iy0 = Math.floor(fy);
        const iz0 = Math.floor(fz);
        if (ix0 < 0 || ix0 >= nxMax || iy0 < 0 || iy0 >= nyMax || iz0 < 0 || iz0 >= nzMax) continue;

        const tx = fx - ix0;
        const ty = fy - iy0;
        const tz = fz - iz0;
        const omx = 1 - tx;
        const omy = 1 - ty;
        const omz = 1 - tz;

        const base = iz0 * nyNx + iy0 * nx + ix0;
        const w000 = omx * omy * omz;
        const w100 = tx * omy * omz;
        const w010 = omx * ty * omz;
        const w110 = tx * ty * omz;
        const w001 = omx * omy * tz;
        const w101 = tx * omy * tz;
        const w011 = omx * ty * tz;
        const w111 = tx * ty * tz;

        const rho =
          density[base]! * w000 +
          density[base + 1]! * w100 +
          density[base + nx]! * w010 +
          density[base + nx + 1]! * w110 +
          density[base + nyNx]! * w001 +
          density[base + nyNx + 1]! * w101 +
          density[base + nyNx + nx]! * w011 +
          density[base + nyNx + nx + 1]! * w111;
        if (!(rho > 1e-6)) continue;

        const slabWeight = inSlab ? 1.0 : 0.14;
        const dCol = rho * dt * slabWeight;
        if (!Number.isFinite(dCol)) {
          stats.nanGuards++;
          continue;
        }
        accumCol += dCol;

        const rCyl = Math.sqrt(rSq);
        const r3d = Math.sqrt(rSq + wz * wz);
        weightSum += dCol;
        weightedGx += gx * dCol;
        weightedGy += gy * dCol;
        weightedWz += wz * dCol;
        weightedR3d += r3d * dCol;
        weightedRCyl += rCyl * dCol;
        weightedAbsZ += absZ * dCol;

        if (dCol > peakWeight) {
          peakWeight = dCol;
          peakT = t0 + s * dt;
        }
        if (accumCol > 2200) break;
      }

      if (weightSum <= 0 || accumCol < 0.024) continue;

      const colSat = accumCol / (1 + accumCol / 950);
      const slantFactor = 1 + 2.8 * (1 - Math.abs(rayDz));
      const effDensity = colSat / (1650 * slantFactor);
      if (!(effDensity >= 1.5e-5) || !Number.isFinite(effDensity)) continue;

      const logNorm = (Math.log10(effDensity + 1.5e-5) - Math.log10(1.5e-5)) / 4.2;
      if (!Number.isFinite(logNorm)) {
        stats.nanGuards++;
        continue;
      }
      const brightness = Math.max(0, Math.min(1, logNorm));
      if (brightness <= 0.03) continue;

      const rampIdx = Math.min(
        DENSITY_RAMP.length - 1,
        Math.max(1, Math.floor(brightness * (DENSITY_RAMP.length - 1)))
      );
      const ch = DENSITY_RAMP[rampIdx]!;

      const invW = 1 / weightSum;
      const avgGx = weightedGx * invW;
      const avgGy = weightedGy * invW;
      const avgWz = weightedWz * invW;
      const avgR3d = weightedR3d * invW;
      const avgRCyl = weightedRCyl * invW;
      const avgAbsZ = weightedAbsZ * invW;

      const cfx = (avgGx + GRID_HALF_XY_LY) * invStepXY - 0.5;
      const cfy = (avgGy + GRID_HALF_XY_LY) * invStepXY - 0.5;
      const cfz = (avgWz + GRID_HALF_Z_LY) * invStepZ - 0.5;
      const cx0 = Math.max(0, Math.min(nxMax - 1, Math.floor(cfx)));
      const cy0 = Math.max(0, Math.min(nyMax - 1, Math.floor(cfy)));
      const cz0 = Math.max(0, Math.min(nzMax - 1, Math.floor(cfz)));
      const ctx = Math.max(0, Math.min(1, cfx - cx0));
      const cty = Math.max(0, Math.min(1, cfy - cy0));
      const ctz = Math.max(0, Math.min(1, cfz - cz0));
      const comx = 1 - ctx;
      const comy = 1 - cty;
      const comz = 1 - ctz;
      const cbase = cz0 * nyNx + cy0 * nx + cx0;
      const cw000 = comx * comy * comz;
      const cw100 = ctx * comy * comz;
      const cw010 = comx * cty * comz;
      const cw110 = ctx * cty * comz;
      const cw001 = comx * comy * ctz;
      const cw101 = ctx * comy * ctz;
      const cw011 = comx * cty * ctz;
      const cw111 = ctx * cty * ctz;

      const avgArm =
        ((armPacked[cbase]! * cw000 +
          armPacked[cbase + 1]! * cw100 +
          armPacked[cbase + nx]! * cw010 +
          armPacked[cbase + nx + 1]! * cw110 +
          armPacked[cbase + nyNx]! * cw001 +
          armPacked[cbase + nyNx + 1]! * cw101 +
          armPacked[cbase + nyNx + nx]! * cw011 +
          armPacked[cbase + nyNx + nx + 1]! * cw111) /
          255) *
        1.6;
      const avgHii =
        (hiiPacked[cbase]! * cw000 +
          hiiPacked[cbase + 1]! * cw100 +
          hiiPacked[cbase + nx]! * cw010 +
          hiiPacked[cbase + nx + 1]! * cw110 +
          hiiPacked[cbase + nyNx]! * cw001 +
          hiiPacked[cbase + nyNx + 1]! * cw101 +
          hiiPacked[cbase + nyNx + nx]! * cw011 +
          hiiPacked[cbase + nyNx + nx + 1]! * cw111) /
        255;
      const avgDust =
        (dustPacked[cbase]! * cw000 +
          dustPacked[cbase + 1]! * cw100 +
          dustPacked[cbase + nx]! * cw010 +
          dustPacked[cbase + nx + 1]! * cw110 +
          dustPacked[cbase + nyNx]! * cw001 +
          dustPacked[cbase + nyNx + 1]! * cw101 +
          dustPacked[cbase + nyNx + nx]! * cw011 +
          dustPacked[cbase + nyNx + nx + 1]! * cw111) /
        255;

      const peakX = rayOx + rayDx * peakT - camTargetLy.x;
      const peakY = rayOy + rayDy * peakT - camTargetLy.y;
      const peakZ = rayOz + rayDz * peakT - camTargetLy.z;
      const depthCells = (peakX * E.x + peakY * E.y + peakZ * E.z) / lyPerCell - 2.0;
      if (!Number.isFinite(depthCells)) {
        stats.nanGuards++;
        continue;
      }

      let fg = colorForGalaxySample(
        avgRCyl,
        avgR3d,
        avgAbsZ,
        brightness,
        avgArm,
        avgHii,
        avgDust,
        isProj,
        isGhost && !sawInSlab
      );
      if (depthCells < -35 && fg !== VGA.DARK_GRAY) {
        fg = dimVgaColor(fg, 1);
      }

      if (useSubDetail) {
        const sIdx = localR * boxW + localC;
        tmpLuma[sIdx] = brightness;
        tmpFg[sIdx] = fg;
        tmpDepth[sIdx] = depthCells;
      } else if (halfRes) {
        for (let dr = 0; dr < 2 && row + dr < y1; dr++) {
          for (let dc = 0; dc < 2 && col + dc < x1; dc++) {
            if (db.put3D(col + dc, row + dr, depthCells, ch, fg, VGA.BLACK, x0, y0, x1, y1)) {
              stats.drawnCells++;
            }
          }
        }
      } else {
        if (db.put3D(col, row, depthCells, ch, fg, VGA.BLACK, x0, y0, x1, y1)) {
          stats.drawnCells++;
        }
      }
    }
  }

  // Pass 2 (HIGH / BLOCK): reconstruct 3x2 sub-samples cleanly from neighbor gradient
  if (useSubDetail) {
    const subL = new Float32Array(6);
    const subC: VgaColor[] = [0, 0, 0, 0, 0, 0];
    for (let lr = 0; lr < boxH; lr++) {
      const row = y0 + lr;
      const upIdx = Math.max(0, lr - 1) * boxW;
      const midIdx = lr * boxW;
      const dnIdx = Math.min(boxH - 1, lr + 1) * boxW;
      for (let lc = 0; lc < boxW; lc++) {
        const idx = midIdx + lc;
        const cCenter = tmpLuma[idx]!;
        const cLeft = lc > 0 ? tmpLuma[midIdx + lc - 1]! : cCenter;
        const cRight = lc + 1 < boxW ? tmpLuma[midIdx + lc + 1]! : cCenter;
        const cUp = tmpLuma[upIdx + lc]!;
        const cDn = tmpLuma[dnIdx + lc]!;

        if (cCenter <= 0.01 && cLeft <= 0.01 && cRight <= 0.01 && cUp <= 0.01 && cDn <= 0.01) {
          continue;
        }

        const cFg = tmpFg[idx]! as VgaColor;
        const fgL = (lc > 0 && tmpLuma[midIdx + lc - 1]! > 0.01 ? tmpFg[midIdx + lc - 1]! : cFg) as VgaColor;
        const fgR = (lc + 1 < boxW && tmpLuma[midIdx + lc + 1]! > 0.01 ? tmpFg[midIdx + lc + 1]! : cFg) as VgaColor;
        const fgU = (tmpLuma[upIdx + lc]! > 0.01 ? tmpFg[upIdx + lc]! : cFg) as VgaColor;
        const fgD = (tmpLuma[dnIdx + lc]! > 0.01 ? tmpFg[dnIdx + lc]! : cFg) as VgaColor;

        // 3x2 interpolated sub-samples
        subL[0] = (cCenter * 2 + cLeft + cUp) * 0.25;
        subL[1] = (cCenter * 3 + cUp) * 0.25;
        subL[2] = (cCenter * 2 + cRight + cUp) * 0.25;
        subL[3] = (cCenter * 2 + cLeft + cDn) * 0.25;
        subL[4] = (cCenter * 3 + cDn) * 0.25;
        subL[5] = (cCenter * 2 + cRight + cDn) * 0.25;

        const depth = cCenter > 0.01 ? tmpDepth[idx]! : -2.0;

        if (detailMode === 'BLOCK') {
          subC[0] = subL[0]! > 0.04 ? (cLeft > cCenter ? fgL : cCenter > 0.01 ? cFg : fgU) : VGA.BLACK;
          subC[1] = subL[1]! > 0.04 ? (cCenter > 0.01 ? cFg : fgU) : VGA.BLACK;
          subC[2] = subL[2]! > 0.04 ? (cRight > cCenter ? fgR : cCenter > 0.01 ? cFg : fgU) : VGA.BLACK;
          subC[3] = subL[3]! > 0.04 ? (cLeft > cCenter ? fgL : cCenter > 0.01 ? cFg : fgD) : VGA.BLACK;
          subC[4] = subL[4]! > 0.04 ? (cCenter > 0.01 ? cFg : fgD) : VGA.BLACK;
          subC[5] = subL[5]! > 0.04 ? (cRight > cCenter ? fgR : cCenter > 0.01 ? cFg : fgD) : VGA.BLACK;

          const blk = solveBlockCell3x2(subC, subL, GALAXY_BLOCK_RAMP, true);
          if (blk.ch !== ' ' || blk.fg !== VGA.BLACK || blk.bg !== VGA.BLACK) {
            if (db.put3D(x0 + lc, row, depth, blk.ch, blk.fg, blk.bg, x0, y0, x1, y1)) {
              stats.drawnCells++;
            }
          }
        } else {
          const ch = lookupSubSample3x2Glyph(subL[0]!, subL[1]!, subL[2]!, subL[3]!, subL[4]!, subL[5]!);
          if (ch !== ' ') {
            const fg = cCenter > 0.01 ? cFg : fgL || fgR || fgU || fgD || VGA.DARK_GRAY;
            if (db.put3D(x0 + lc, row, depth, ch, fg, VGA.BLACK, x0, y0, x1, y1)) {
              stats.drawnCells++;
            }
          }
        }
      }
    }
  }

  return stats;
}
