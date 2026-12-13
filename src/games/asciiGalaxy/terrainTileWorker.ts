import { type SurfaceRampKey } from './landingConfig';
import type { SurfaceBodyDescriptor } from './planetSurface';
import {
  buildEnuFrame,
  enuOffsetToUnitVec,
  evalTerrainPoint,
  getFallbackDescriptorById,
} from './terrainFunction';

/**
 * ============================================================================
 * ASCII GALAXY — WEB WORKER FOR 64x64 ENU TERRAIN TILES
 * ============================================================================
 */

export const RAMP_KEY_LIST: readonly SurfaceRampKey[] = [
  'rock',
  'regolith',
  'sand',
  'dust',
  'ice',
  'nitrogenIce',
  'sulfur',
  'water',
  'methaneLiquid',
  'lava',
  'crust',
  'cloudDeck',
  'hazard',
];

export const RAMP_KEY_TO_IDX: Record<SurfaceRampKey, number> = {
  rock: 0,
  regolith: 1,
  sand: 2,
  dust: 3,
  ice: 4,
  nitrogenIce: 5,
  sulfur: 6,
  water: 7,
  methaneLiquid: 8,
  lava: 9,
  crust: 10,
  cloudDeck: 11,
  hazard: 12,
};

export const TILE_HAZARD_STEEP = 1 << 0;
export const TILE_HAZARD_BOULDER = 1 << 1;
export const TILE_HAZARD_LIQUID = 1 << 2;
export const TILE_HAZARD_LAVA = 1 << 3;
export const TILE_HAZARD_CRATER_RIM = 1 << 4;
export const TILE_HAZARD_FROZEN_SEA = 1 << 5;

export interface TerrainTileWorkerRequest {
  key: string;
  desc: SurfaceBodyDescriptor;
  frameLatDeg: number;
  frameLonDeg: number;
  lod: number;
  tx: number;
  ty: number;
  stepM: number;
  samples: number;
}

export interface TerrainTileWorkerResponse {
  key: string;
  lod: number;
  tx: number;
  ty: number;
  stepM: number;
  samples: number;
  originEastM: number;
  originNorthM: number;
  heights: Float32Array;
  slopesDeg: Uint8Array;
  rampIdx: Uint8Array;
  hazards: Uint8Array;
}

function hashGrid(a: number, b: number, c: number): number {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(c | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

type EvalPointRes = ReturnType<typeof evalTerrainPoint>;

export function buildTerrainTileData(req: TerrainTileWorkerRequest): TerrainTileWorkerResponse {
  if (!req || typeof req !== 'object') {
    throw new Error('Invalid TerrainTileWorkerRequest');
  }

  const n = req.samples || 24;
  const total = n * n;
  const heights = new Float32Array(total);
  const slopesDeg = new Uint8Array(total);
  const rampIdx = new Uint8Array(total);
  const hazards = new Uint8Array(total);

  const frameLatDeg = typeof req.frameLatDeg === 'number' && isFinite(req.frameLatDeg) ? req.frameLatDeg : 0;
  const frameLonDeg = typeof req.frameLonDeg === 'number' && isFinite(req.frameLonDeg) ? req.frameLonDeg : 0;
  const frame = buildEnuFrame(frameLatDeg, frameLonDeg);
  const stepM = Math.max(0.5, typeof req.stepM === 'number' && isFinite(req.stepM) ? req.stepM : 100);
  const tx = typeof req.tx === 'number' && isFinite(req.tx) ? req.tx : 0;
  const ty = typeof req.ty === 'number' && isFinite(req.ty) ? req.ty : 0;
  const lod = Math.max(0, Math.min(5, typeof req.lod === 'number' && isFinite(req.lod) ? req.lod : 0));

  const spanM = n * stepM;
  const originEastM = tx * spanM;
  const originNorthM = ty * spanM;
  const octaves = lod === 0 ? 8 : lod === 1 ? 7 : lod === 2 ? 6 : 5;

  let desc = req.desc;
  if (!desc || typeof desc !== 'object' || typeof desc.radiusM !== 'number' || !isFinite(desc.radiusM) || desc.radiusM <= 0) {
    const candidateId = desc?.id ?? (typeof req.key === 'string' ? req.key.split('|')[0] : 'sol_mars') ?? 'sol_mars';
    desc = { ...getFallbackDescriptorById(candidateId), ...(desc || {}) };
  }
  const radiusM = Math.max(200, desc.radiusM || 3_389_500);

  // Evaluate on (n + 2) x (n + 2) padded grid once per vertex, then compute central-difference slopes
  const pDim = n + 2;
  const padHeights = new Float32Array(pDim * pDim);
  const centerSamples: EvalPointRes[] = new Array<EvalPointRes>(total);

  for (let pr = 0; pr < pDim; pr++) {
    const row = pr - 1;
    const northM = originNorthM + (row + 0.5) * stepM;
    for (let pc = 0; pc < pDim; pc++) {
      const col = pc - 1;
      const eastM = originEastM + (col + 0.5) * stepM;
      const u = enuOffsetToUnitVec(frame, radiusM, eastM, northM);
      const s = evalTerrainPoint(desc, u.x, u.y, u.z, octaves);
      padHeights[pr * pDim + pc] = s.heightM;
      if (row >= 0 && row < n && col >= 0 && col < n) {
        centerSamples[row * n + col] = s;
      }
    }
  }

  const invTwoStep = 1 / (2 * Math.max(0.5, stepM));
  for (let row = 0; row < n; row++) {
    const northM = originNorthM + (row + 0.5) * stepM;
    const pr = row + 1;
    for (let col = 0; col < n; col++) {
      const eastM = originEastM + (col + 0.5) * stepM;
      const pc = col + 1;
      const idx = row * n + col;
      const s = centerSamples[idx]!;
      const hE = padHeights[pr * pDim + (pc + 1)]!;
      const hW = padHeights[pr * pDim + (pc - 1)]!;
      const hN = padHeights[(pr + 1) * pDim + pc]!;
      const hS = padHeights[(pr - 1) * pDim + pc]!;
      const dhDe = (hE - hW) * invTwoStep;
      const dhDn = (hN - hS) * invTwoStep;
      const normalU = 1 / (Math.hypot(dhDe, dhDn, 1) || 1);
      const slopeDeg = (Math.acos(Math.max(-1, Math.min(1, normalU))) * 180) / Math.PI;

      heights[idx] = s.heightM;
      slopesDeg[idx] = Math.min(90, Math.max(0, Math.round(slopeDeg)));
      rampIdx[idx] = RAMP_KEY_TO_IDX[s.rampKey] ?? 0;

      let haz = 0;
      if (slopeDeg > 12) haz |= TILE_HAZARD_STEEP;
      if (s.isLiquid) {
        haz |= s.liquidType === 'lava' ? TILE_HAZARD_LAVA : TILE_HAZARD_LIQUID;
      }
      if (s.isFrozenLiquid) haz |= TILE_HAZARD_FROZEN_SEA;
      if (s.craterRim > 0.35) haz |= TILE_HAZARD_CRATER_RIM;
      const bRoll = hashGrid(Math.floor(eastM / 12), Math.floor(northM / 12), lod + 9);
      if (!s.isLiquid && bRoll < s.boulderDensity * 0.32) {
        haz |= TILE_HAZARD_BOULDER;
      }
      hazards[idx] = haz;
    }
  }

  return {
    key: req.key,
    lod,
    tx,
    ty,
    stepM,
    samples: n,
    originEastM,
    originNorthM,
    heights,
    slopesDeg,
    rampIdx,
    hazards,
  };
}

if (typeof self !== 'undefined' && typeof (self as unknown as { postMessage?: unknown }).postMessage === 'function') {
  self.onmessage = (ev: MessageEvent<TerrainTileWorkerRequest>) => {
    if (!ev || !ev.data || typeof ev.data !== 'object') return;
    const req = ev.data as Partial<TerrainTileWorkerRequest>;
    if (!req.key || typeof req.samples !== 'number' || typeof req.stepM !== 'number') {
      return;
    }
    try {
      const res = buildTerrainTileData(req as TerrainTileWorkerRequest);
      (self as unknown as { postMessage: (msg: TerrainTileWorkerResponse, transfer: Transferable[]) => void }).postMessage(
        res,
        [res.heights.buffer, res.slopesDeg.buffer, res.rampIdx.buffer, res.hazards.buffer]
      );
    } catch (err) {
      console.warn('[TerrainTileWorker] buildTerrainTileData failed:', err);
    }
  };
}
