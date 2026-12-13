import { HORIZON_VIEW_CONFIG, TERRAIN_LOD_CONFIG, type SurfaceRampKey } from './landingConfig';
import type { SurfaceBodyDescriptor } from './planetSurface';
import {
  buildEnuFrame,
  enuOffsetToUnitVec,
  evalTerrainPoint,
  getFallbackDescriptorById,
  type EnuFrame,
} from './terrainFunction';
import {
  buildTerrainTileData,
  RAMP_KEY_LIST,
  TILE_HAZARD_BOULDER,
  TILE_HAZARD_CRATER_RIM,
  TILE_HAZARD_FROZEN_SEA,
  TILE_HAZARD_LAVA,
  TILE_HAZARD_LIQUID,
  TILE_HAZARD_STEEP,
  type TerrainTileWorkerRequest,
  type TerrainTileWorkerResponse,
} from './terrainTileWorker';

/**
 * ============================================================================
 * ASCII GALAXY — 40 MB LRU TILE STREAMING CACHE (64x64 SAMPLES, 5 LOD RINGS)
 * ============================================================================
 */

export {
  TILE_HAZARD_BOULDER,
  TILE_HAZARD_CRATER_RIM,
  TILE_HAZARD_FROZEN_SEA,
  TILE_HAZARD_LAVA,
  TILE_HAZARD_LIQUID,
  TILE_HAZARD_STEEP,
};

export interface CachedTerrainTile {
  key: string;
  prefix: string;
  bodyId: string;
  lod: number;
  tx: number;
  ty: number;
  stepM: number;
  spanM: number;
  samples: number;
  originEastM: number;
  originNorthM: number;
  byteSize: number;
  heights: Float32Array;
  slopesDeg: Uint8Array;
  rampIdx: Uint8Array;
  hazards: Uint8Array;
}

export interface LocalTerrainSample {
  heightM: number;
  slopeDeg: number;
  rampKey: SurfaceRampKey;
  hazards: number;
  fromLod: number;
}

const MAX_LOD = TERRAIN_LOD_CONFIG.lodRingStepM.length - 1;
const TILE_COORD_BIAS = 0x200000;
const TILE_COORD_STRIDE = 0x400000;

function tileCoordHash(tx: number, ty: number): number {
  return (tx + TILE_COORD_BIAS) * TILE_COORD_STRIDE + (ty + TILE_COORD_BIAS);
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function getLodStepMeters(bodyRadiusM: number, lod: number): number {
  const rad = typeof bodyRadiusM === 'number' && isFinite(bodyRadiusM) && bodyRadiusM > 0 ? bodyRadiusM : 3_389_500;
  const baseScale = Math.max(0.2, Math.min(1.0, rad / 50_000));
  const clampedLod = Math.max(0, Math.min(MAX_LOD, lod));
  const nom = TERRAIN_LOD_CONFIG.lodRingStepM[clampedLod] ?? 2500;
  return nom * baseScale;
}

interface CenteredDomeGrid {
  bodyId: string;
  frameLatDeg: number;
  frameLonDeg: number;
  centerEastM: number;
  centerNorthM: number;
  halfSpanM: number;
  samples: number;
  stepM: number;
  heights: Float32Array;
  rampIdx: Uint8Array;
  hazards: Uint8Array;
}

interface FastPrefixTiles {
  lods: Map<number, CachedTerrainTile>[];
  hasAny: Uint8Array;
  minTx: Int32Array;
  maxTx: Int32Array;
  minTy: Int32Array;
  maxTy: Int32Array;
}

export class TerrainTileCache {
  private cache = new Map<string, CachedTerrainTile>();
  private fastTiles = new Map<string, FastPrefixTiles>();
  private lastTileByLod: (CachedTerrainTile | null)[] = new Array(MAX_LOD + 1).fill(null);
  private domes = new Map<string, CenteredDomeGrid>();
  private lastPrefixBodyId = '';
  private lastPrefixLat = Number.NaN;
  private lastPrefixLon = Number.NaN;
  private lastPrefix = '';
  private lastFastPrefix: FastPrefixTiles | null = null;
  private lastNearDome: CenteredDomeGrid | null = null;
  private lastFarDome: CenteredDomeGrid | null = null;
  private inFlight = new Set<string>();
  private worker: Worker | null = null;
  private totalBytes = 0;
  private readyFlag = false;
  private syncBudgetUsed = 0;
  private frameStartMs = 0;
  private frameBudgetMs: number = HORIZON_VIEW_CONFIG.maxSyncBudgetStreamMs;
  private formingActive = false;
  private formingPct = 100;

  constructor() {
    this.initWorker();
  }

  private getFramePrefix(bodyId: string, frameLatDeg: number, frameLonDeg: number): string {
    if (
      bodyId === this.lastPrefixBodyId &&
      frameLatDeg === this.lastPrefixLat &&
      frameLonDeg === this.lastPrefixLon &&
      this.lastPrefix
    ) {
      return this.lastPrefix;
    }
    const prefix = `${bodyId}|${frameLatDeg.toFixed(3)},${frameLonDeg.toFixed(3)}`;
    this.lastPrefixBodyId = bodyId;
    this.lastPrefixLat = frameLatDeg;
    this.lastPrefixLon = frameLonDeg;
    this.lastPrefix = prefix;
    this.lastFastPrefix = this.fastTiles.get(prefix) ?? null;
    this.lastNearDome = this.domes.get(`${prefix}|near`) ?? null;
    this.lastFarDome = this.domes.get(`${prefix}|far`) ?? null;
    return prefix;
  }

  private initWorker(): void {
    if (typeof Worker === 'undefined') return;
    try {
      this.worker = new Worker(new URL('./terrainTileWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (ev: MessageEvent<TerrainTileWorkerResponse>) => {
        const d = ev.data;
        this.inFlight.delete(d.key);
        this.putResponse(d);
        this.readyFlag = true;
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
    this.inFlight.clear();
  }

  public dispose(): void {
    this.disposeWorker();
    this.cache.clear();
    this.fastTiles.clear();
    this.lastTileByLod.fill(null);
    this.domes.clear();
    this.lastPrefixBodyId = '';
    this.lastPrefix = '';
    this.lastFastPrefix = null;
    this.lastNearDome = null;
    this.lastFarDome = null;
    this.totalBytes = 0;
  }

  public beginFrame(): void {
    this.syncBudgetUsed = 0;
    this.frameStartMs = nowMs();
    this.frameBudgetMs =
      this.cache.size === 0
        ? HORIZON_VIEW_CONFIG.maxSyncBudgetColdMs
        : HORIZON_VIEW_CONFIG.maxSyncBudgetStreamMs;
    this.formingActive = this.inFlight.size > 0;
  }

  public consumeReady(): boolean {
    const r = this.readyFlag;
    this.readyFlag = false;
    return r;
  }

  public get tileCount(): number {
    return this.cache.size;
  }

  public get cacheBytes(): number {
    return this.totalBytes;
  }

  public get inFlightCount(): number {
    return this.inFlight.size;
  }

  public get isForming(): boolean {
    return this.formingActive || this.inFlight.size > 0;
  }

  public get formingProgressPct(): number {
    return this.isForming ? Math.min(99, Math.max(0, this.formingPct)) : 100;
  }

  public hasAnyTileForBody(bodyId: string): boolean {
    for (const d of this.domes.values()) {
      if (d.bodyId === bodyId) return true;
    }
    for (const t of this.cache.values()) {
      if (t.bodyId === bodyId) return true;
    }
    return false;
  }

  private ensureCenteredDome(
    desc: SurfaceBodyDescriptor,
    frame: EnuFrame,
    centerEastM: number,
    centerNorthM: number,
    halfSpanM: number,
    tag: string
  ): CenteredDomeGrid {
    if (!desc || typeof desc !== 'object') {
      desc = getFallbackDescriptorById('sol_mars');
    } else if (typeof desc.radiusM !== 'number' || !isFinite(desc.radiusM) || desc.radiusM <= 0) {
      desc = { ...getFallbackDescriptorById(desc.id ?? 'sol_mars'), ...desc };
    }
    const dKey = `${desc.id}|${frame.latDeg.toFixed(3)},${frame.lonDeg.toFixed(3)}|${tag}`;
    const existing = this.domes.get(dKey);
    if (
      existing &&
      Math.abs(existing.centerEastM - centerEastM) < halfSpanM * 0.4 &&
      Math.abs(existing.centerNorthM - centerNorthM) < halfSpanM * 0.4
    ) {
      return existing;
    }
    const samples = 24;
    const stepM = (halfSpanM * 2) / samples;
    const total = samples * samples;
    const heights = new Float32Array(total);
    const rampIdx = new Uint8Array(total);
    const hazards = new Uint8Array(total);
    const r = Math.max(200, desc.radiusM);

    for (let row = 0; row < samples; row++) {
      const nM = centerNorthM - halfSpanM + (row + 0.5) * stepM;
      for (let col = 0; col < samples; col++) {
        const eM = centerEastM - halfSpanM + (col + 0.5) * stepM;
        const u = enuOffsetToUnitVec(frame, r, eM, nM);
        const s = evalTerrainPoint(desc, u.x, u.y, u.z, 3);
        const idx = row * samples + col;
        heights[idx] = s.heightM;
        const rkIdx = RAMP_KEY_LIST.indexOf(s.rampKey);
        rampIdx[idx] = rkIdx >= 0 ? rkIdx : 0;
        let haz = 0;
        if (s.isLiquid) haz |= s.liquidType === 'lava' ? TILE_HAZARD_LAVA : TILE_HAZARD_LIQUID;
        if (s.isFrozenLiquid) haz |= TILE_HAZARD_FROZEN_SEA;
        if (s.craterRim > 0.35) haz |= TILE_HAZARD_CRATER_RIM;
        hazards[idx] = haz;
      }
    }

    const dome: CenteredDomeGrid = {
      bodyId: desc.id,
      frameLatDeg: frame.latDeg,
      frameLonDeg: frame.lonDeg,
      centerEastM,
      centerNorthM,
      halfSpanM,
      samples,
      stepM,
      heights,
      rampIdx,
      hazards,
    };
    this.domes.set(dKey, dome);
    if (tag === 'near' && dKey.startsWith(this.lastPrefix)) {
      this.lastNearDome = dome;
    } else if (tag === 'far' && dKey.startsWith(this.lastPrefix)) {
      this.lastFarDome = dome;
    }
    return dome;
  }

  private sampleDomeInto(
    dome: CenteredDomeGrid,
    eastM: number,
    northM: number,
    out: LocalTerrainSample
  ): boolean {
    const fx = (eastM - (dome.centerEastM - dome.halfSpanM)) / dome.stepM - 0.5;
    const fy = (northM - (dome.centerNorthM - dome.halfSpanM)) / dome.stepM - 0.5;
    if (fx < -0.5 || fx > dome.samples - 0.5 || fy < -0.5 || fy > dome.samples - 0.5) {
      return false;
    }
    const maxIdx = dome.samples - 1;
    const c0 = fx <= 0 ? 0 : fx >= maxIdx ? maxIdx : (fx | 0);
    const r0 = fy <= 0 ? 0 : fy >= maxIdx ? maxIdx : (fy | 0);
    const c1 = c0 < maxIdx ? c0 + 1 : maxIdx;
    const r1 = r0 < maxIdx ? r0 + 1 : maxIdx;
    const tx = fx - c0 <= 0 ? 0 : fx - c0 >= 1 ? 1 : fx - c0;
    const ty = fy - r0 <= 0 ? 0 : fy - r0 >= 1 ? 1 : fy - r0;
    const i00 = r0 * dome.samples + c0;
    const i10 = r0 * dome.samples + c1;
    const i01 = r1 * dome.samples + c0;
    const i11 = r1 * dome.samples + c1;
    const h0 = dome.heights[i00]! * (1 - tx) + dome.heights[i10]! * tx;
    const h1 = dome.heights[i01]! * (1 - tx) + dome.heights[i11]! * tx;
    const nc = Math.round(fx <= 0 ? 0 : fx >= maxIdx ? maxIdx : fx);
    const nr = Math.round(fy <= 0 ? 0 : fy >= maxIdx ? maxIdx : fy);
    const ni = nr * dome.samples + nc;
    out.heightM = h0 * (1 - ty) + h1 * ty;
    out.slopeDeg = 0;
    out.rampKey = RAMP_KEY_LIST[dome.rampIdx[ni]!] ?? 'rock';
    out.hazards = dome.hazards[ni]!;
    out.fromLod = 5;
    return true;
  }

  public makeTileKey(
    desc: SurfaceBodyDescriptor,
    frameLatDeg: number,
    frameLonDeg: number,
    lod: number,
    tx: number,
    ty: number
  ): string {
    const id = desc?.id ?? 'body';
    return `${id}|${frameLatDeg.toFixed(3)},${frameLonDeg.toFixed(3)}|${lod}|${tx}|${ty}`;
  }

  private putResponse(res: TerrainTileWorkerResponse): void {
    const firstSep = res.key.indexOf('|');
    const secondSep = firstSep >= 0 ? res.key.indexOf('|', firstSep + 1) : -1;
    const bodyId = firstSep >= 0 ? res.key.slice(0, firstSep) : '';
    const prefix = secondSep >= 0 ? res.key.slice(0, secondSep) : res.key;
    const byteSize =
      res.heights.byteLength +
      res.slopesDeg.byteLength +
      res.rampIdx.byteLength +
      res.hazards.byteLength;

    const existing = this.cache.get(res.key);
    if (existing) {
      this.totalBytes -= existing.byteSize;
      this.cache.delete(res.key);
    }

    const tile: CachedTerrainTile = {
      key: res.key,
      prefix,
      bodyId,
      lod: res.lod,
      tx: res.tx,
      ty: res.ty,
      stepM: res.stepM,
      spanM: res.samples * res.stepM,
      samples: res.samples,
      originEastM: res.originEastM,
      originNorthM: res.originNorthM,
      byteSize,
      heights: res.heights,
      slopesDeg: res.slopesDeg,
      rampIdx: res.rampIdx,
      hazards: res.hazards,
    };

    this.cache.set(res.key, tile);
    let fp = this.fastTiles.get(prefix);
    if (!fp) {
      const len = MAX_LOD + 1;
      fp = {
        lods: Array.from({ length: len }, () => new Map<number, CachedTerrainTile>()),
        hasAny: new Uint8Array(len),
        minTx: new Int32Array(len).fill(0x7fffffff),
        maxTx: new Int32Array(len).fill(-0x7fffffff),
        minTy: new Int32Array(len).fill(0x7fffffff),
        maxTy: new Int32Array(len).fill(-0x7fffffff),
      };
      this.fastTiles.set(prefix, fp);
      if (prefix === this.lastPrefix) this.lastFastPrefix = fp;
    }
    const lod = res.lod;
    fp.lods[lod]?.set(tileCoordHash(res.tx, res.ty), tile);
    fp.hasAny[lod] = 1;
    if (res.tx < fp.minTx[lod]!) fp.minTx[lod] = res.tx;
    if (res.tx > fp.maxTx[lod]!) fp.maxTx[lod] = res.tx;
    if (res.ty < fp.minTy[lod]!) fp.minTy[lod] = res.ty;
    if (res.ty > fp.maxTy[lod]!) fp.maxTy[lod] = res.ty;
    this.lastTileByLod[lod] = tile;

    this.totalBytes += byteSize;
    this.evictIfOverCap();
  }

  private evictIfOverCap(): void {
    const cap = TERRAIN_LOD_CONFIG.cacheMaxBytes;
    while (this.totalBytes > cap && this.cache.size > 1) {
      const oldestKey = this.cache.keys().next().value as string | undefined;
      if (!oldestKey) break;
      const old = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      if (old) {
        this.totalBytes -= old.byteSize;
        const fp = this.fastTiles.get(old.prefix);
        if (fp) {
          fp.lods[old.lod]?.delete(tileCoordHash(old.tx, old.ty));
          if (fp.lods[old.lod]?.size === 0) {
            fp.hasAny[old.lod] = 0;
            fp.minTx[old.lod] = 0x7fffffff;
            fp.maxTx[old.lod] = -0x7fffffff;
            fp.minTy[old.lod] = 0x7fffffff;
            fp.maxTy[old.lod] = -0x7fffffff;
          }
        }
        if (this.lastTileByLod[old.lod] === old) {
          this.lastTileByLod[old.lod] = null;
        }
      }
    }
  }

  private getLru(key: string): CachedTerrainTile | undefined {
    const t = this.cache.get(key);
    if (!t) return undefined;
    // Refresh LRU order
    this.cache.delete(key);
    this.cache.set(key, t);
    return t;
  }

  private hasSyncTimeRemaining(forceAllow = false): boolean {
    if (forceAllow) return true;
    if (this.frameStartMs === 0) return true;
    return nowMs() - this.frameStartMs < this.frameBudgetMs;
  }

  /**
   * Requests a tile (either served from LRU, scheduled on Web Worker, or built synchronously within budget).
   */
  public requestTile(
    desc: SurfaceBodyDescriptor,
    frameLatDeg: number,
    frameLonDeg: number,
    lod: number,
    tx: number,
    ty: number,
    allowSyncFallback = false,
    forceBypassBudget = false
  ): CachedTerrainTile | null {
    if (!desc || typeof desc !== 'object') {
      desc = getFallbackDescriptorById('sol_mars');
    } else if (typeof desc.radiusM !== 'number' || !isFinite(desc.radiusM) || desc.radiusM <= 0) {
      desc = { ...getFallbackDescriptorById(desc.id ?? 'sol_mars'), ...desc };
    }
    const clampedLod = Math.max(0, Math.min(MAX_LOD, lod));
    const key = this.makeTileKey(desc, frameLatDeg, frameLonDeg, clampedLod, tx, ty);
    const cached = this.getLru(key);
    if (cached) return cached;

    const stepM = getLodStepMeters(desc.radiusM, clampedLod);
    const samples = TERRAIN_LOD_CONFIG.tileSamples;

    const req: TerrainTileWorkerRequest = {
      key,
      desc,
      frameLatDeg,
      frameLonDeg,
      lod: clampedLod,
      tx,
      ty,
      stepM,
      samples,
    };

    if (this.worker) {
      if (!this.inFlight.has(key) && this.inFlight.size < TERRAIN_LOD_CONFIG.maxWorkerInFlight) {
        this.inFlight.add(key);
        this.formingActive = true;
        this.worker.postMessage(req);
      }
      if (
        allowSyncFallback &&
        (forceBypassBudget ||
          (this.syncBudgetUsed < TERRAIN_LOD_CONFIG.maxSyncTilesPerFrame &&
            this.hasSyncTimeRemaining(this.cache.size === 0)))
      ) {
        this.syncBudgetUsed++;
        const built = buildTerrainTileData(req);
        this.inFlight.delete(key);
        this.putResponse(built);
        return this.cache.get(key) ?? null;
      }
      return null;
    }

    // Worker-free environment (tests / headless): build only during prewarmRings budget (never unbounded)
    if (forceBypassBudget || (allowSyncFallback && this.hasSyncTimeRemaining())) {
      this.syncBudgetUsed++;
      const built = buildTerrainTileData(req);
      this.putResponse(built);
      return this.cache.get(key) ?? null;
    }
    return null;
  }

  /**
   * Prewarms the coarsest ~100 km ring first (synchronously for tile under lander so view
   * is never empty), then schedules nearer LOD rings prioritized under the lander and
   * along the camera view azimuth, within a per-frame CPU cap so streaming stays >= 30 fps.
   */
  public prewarmRings(
    desc: SurfaceBodyDescriptor,
    frame: EnuFrame,
    eastM: number,
    northM: number,
    syncCoarse = true,
    viewAzDeg?: number,
    altRadarM?: number
  ): void {
    if (!desc || typeof desc !== 'object') {
      desc = getFallbackDescriptorById('sol_mars');
    } else if (typeof desc.radiusM !== 'number' || !isFinite(desc.radiusM) || desc.radiusM <= 0) {
      desc = { ...getFallbackDescriptorById(desc.id ?? 'sol_mars'), ...desc };
    }
    if (this.frameStartMs === 0) {
      this.frameStartMs = nowMs();
      this.frameBudgetMs =
        this.cache.size === 0
          ? HORIZON_VIEW_CONFIG.maxSyncBudgetColdMs
          : HORIZON_VIEW_CONFIG.maxSyncBudgetStreamMs;
    }

    const samples = TERRAIN_LOD_CONFIG.tileSamples;
    const hasViewAz = viewAzDeg !== undefined && Number.isFinite(viewAzDeg);
    const viewAzRad = hasViewAz ? ((viewAzDeg ?? 0) * Math.PI) / 180 : 0;
    const vDirE = Math.sin(viewAzRad);
    const vDirN = Math.cos(viewAzRad);

    // Choose minimum useful LOD from altitude so orbital views do not churn 5 m tiles
    let minDesiredLod = 0;
    if (altRadarM !== undefined) {
      if (altRadarM > 15_000) minDesiredLod = 3;
      else if (altRadarM > 2_000) minDesiredLod = 2;
      else if (altRadarM > 350) minDesiredLod = 1;
      else minDesiredLod = 0;
    }

    interface TileCandidate {
      lod: number;
      tx: number;
      ty: number;
      priority: number;
      forceSync: boolean;
    }

    const candidates: TileCandidate[] = [];
    const seen = new Set<string>();

    const pushCandidate = (lod: number, tx: number, ty: number, forceSync: boolean) => {
      const id = `${lod}|${tx}|${ty}`;
      if (seen.has(id)) return;
      seen.add(id);
      const stepM = getLodStepMeters(desc.radiusM, lod);
      const spanM = samples * stepM;
      const centerE = (tx + 0.5) * spanM;
      const centerN = (ty + 0.5) * spanM;
      const de = centerE - eastM;
      const dn = centerN - northM;
      const dist = Math.hypot(de, dn);
      const isUnderLander = Math.abs(de) <= spanM * 0.65 && Math.abs(dn) <= spanM * 0.65;

      // Coarser LODs first (4 -> 3 -> 2 -> 1 -> 0); under lander first; along view azimuth next
      let priority = (MAX_LOD - lod) * 10_000 + dist * 0.001;
      if (isUnderLander) priority -= 5_000;
      else if (hasViewAz && dist > 1) {
        const align = (de * vDirE + dn * vDirN) / dist;
        priority -= align * 2_000;
      }
      candidates.push({ lod, tx, ty, priority, forceSync });
    };

    // 0. Ultra-coarse LOD 5 orbital limb dome (20km step -> 1280km square per tile, covers 610km limb!)
    const step5 = getLodStepMeters(desc.radiusM, MAX_LOD);
    const span5 = samples * step5;
    const cx5 = Math.floor(eastM / span5);
    const cy5 = Math.floor(northM / span5);
    pushCandidate(MAX_LOD, cx5, cy5, syncCoarse);
    if (hasViewAz) {
      const a5x = Math.floor((eastM + vDirE * span5 * 0.65) / span5);
      const a5y = Math.floor((northM + vDirN * span5 * 0.65) / span5);
      pushCandidate(MAX_LOD, a5x, a5y, false);
    }

    // 1. Coarsest ring (LOD 4: ~205 km tiles covering ~100 km radius around lander)
    const margin4 = Math.min(
      HORIZON_VIEW_CONFIG.coarseOrbitRingRadiusM,
      Math.max(2_000, desc.radiusM * 1.4)
    );
    const step4 = getLodStepMeters(desc.radiusM, 4);
    const span4 = samples * step4;
    const cx4 = Math.floor(eastM / span4);
    const cy4 = Math.floor(northM / span4);
    const minTx4 = Math.max(cx4 - 1, Math.floor((eastM - margin4) / span4));
    const maxTx4 = Math.min(cx4 + 1, Math.floor((eastM + margin4) / span4));
    const minTy4 = Math.max(cy4 - 1, Math.floor((northM - margin4) / span4));
    const maxTy4 = Math.min(cy4 + 1, Math.floor((northM + margin4) / span4));

    pushCandidate(4, cx4, cy4, syncCoarse);
    for (let ty = minTy4; ty <= maxTy4; ty++) {
      for (let tx = minTx4; tx <= maxTx4; tx++) {
        pushCandidate(4, tx, ty, false);
      }
    }

    // 2. LOD 3 ring (~30-45 km around lander & ahead along view direction)
    if (minDesiredLod <= 3) {
      const margin3 = Math.min(28_000, Math.max(2_000, desc.radiusM * 0.25));
      const step3 = getLodStepMeters(desc.radiusM, 3);
      const span3 = samples * step3;
      const cx3 = Math.floor(eastM / span3);
      const cy3 = Math.floor(northM / span3);
      pushCandidate(3, cx3, cy3, syncCoarse && altRadarM === undefined);
      const aheadE = eastM + (hasViewAz ? vDirE * span3 * 0.85 : 0);
      const aheadN = northM + (hasViewAz ? vDirN * span3 * 0.85 : 0);
      pushCandidate(3, Math.floor(aheadE / span3), Math.floor(aheadN / span3), false);

      const minTx3 = Math.max(cx3 - 1, Math.floor((eastM - margin3) / span3));
      const maxTx3 = Math.min(cx3 + 1, Math.floor((eastM + margin3) / span3));
      const minTy3 = Math.max(cy3 - 1, Math.floor((northM - margin3) / span3));
      const maxTy3 = Math.min(cy3 + 1, Math.floor((northM + margin3) / span3));
      for (let ty = minTy3; ty <= maxTy3; ty++) {
        for (let tx = minTx3; tx <= maxTx3; tx++) {
          pushCandidate(3, tx, ty, false);
        }
      }
    }

    // 3. Nearer detail rings (LOD 2 down to minDesiredLod): under lander + immediate ahead tile
    for (let lod = Math.min(2, MAX_LOD); lod >= minDesiredLod; lod--) {
      const stepM = getLodStepMeters(desc.radiusM, lod);
      const spanM = samples * stepM;
      const cx = Math.floor(eastM / spanM);
      const cy = Math.floor(northM / spanM);
      const allowInitialCenter = syncCoarse && (altRadarM === undefined || (lod === minDesiredLod && this.cache.size < 4));
      pushCandidate(lod, cx, cy, allowInitialCenter);
      if (hasViewAz) {
        const ax = Math.floor((eastM + vDirE * spanM * 0.75) / spanM);
        const ay = Math.floor((northM + vDirN * spanM * 0.75) / spanM);
        pushCandidate(lod, ax, ay, false);
      }
    }

    // Centered coarse domes cover 360-deg terrain instantly (never blank, zero corner misses)
    const farHalf = Math.min(720_000, Math.max(12_000, desc.radiusM * 0.45));
    const nearHalf = Math.min(24_000, Math.max(1_500, desc.radiusM * 0.1));
    if (syncCoarse) {
      this.ensureCenteredDome(desc, frame, eastM, northM, farHalf, 'far');
      this.ensureCenteredDome(desc, frame, eastM, northM, nearHalf, 'near');
    }

    candidates.sort((a, b) => a.priority - b.priority);

    let cachedCount = 0;
    let missingCount = 0;
    for (const c of candidates) {
      const key = this.makeTileKey(desc, frame.latDeg, frame.lonDeg, c.lod, c.tx, c.ty);
      if (this.cache.has(key)) {
        cachedCount++;
        continue;
      }
      // In workerless mode, only build forceSync cold-start tiles synchronously so streaming frames stay <16ms
      const allowSync = this.worker !== null ? (c.forceSync || (syncCoarse && c.lod >= 4 && this.hasSyncTimeRemaining())) : c.forceSync;
      const builtOrHit = this.requestTile(desc, frame.latDeg, frame.lonDeg, c.lod, c.tx, c.ty, allowSync, c.forceSync);
      if (builtOrHit) {
        cachedCount++;
      } else {
        missingCount++;
      }
    }

    const total = candidates.length;
    const hasDome = this.domes.has(`${desc.id}|${frame.latDeg.toFixed(3)},${frame.lonDeg.toFixed(3)}|far`);
    this.formingPct = total > 0 ? Math.round((cachedCount / total) * 100) : 100;
    this.formingActive = this.worker !== null ? (missingCount > 0 || this.inFlight.size > 0) : (!hasDome && missingCount > 0);
  }

  /**
   * Zero-allocation fast sampling into `out` for hot raycasters.
   */
  public sampleLocalInto(
    desc: SurfaceBodyDescriptor,
    frame: EnuFrame,
    eastM: number,
    northM: number,
    desiredLod = 0,
    allowDirectEvalFallback = true,
    out: LocalTerrainSample = { heightM: 0, slopeDeg: 0, rampKey: 'rock', hazards: 0, fromLod: -1 }
  ): LocalTerrainSample {
    if (!desc || typeof desc !== 'object') {
      desc = getFallbackDescriptorById('sol_mars');
    } else if (typeof desc.radiusM !== 'number' || !isFinite(desc.radiusM) || desc.radiusM <= 0) {
      desc = { ...getFallbackDescriptorById(desc.id ?? 'sol_mars'), ...desc };
    }
    const samples = TERRAIN_LOD_CONFIG.tileSamples;
    const startLod = desiredLod <= 0 ? 0 : desiredLod >= MAX_LOD ? MAX_LOD : desiredLod;
    const prefix = this.getFramePrefix(desc.id, frame.latDeg, frame.lonDeg);
    const fp = this.lastFastPrefix;

    if (fp) {
      for (let lod = startLod; lod <= MAX_LOD; lod++) {
        if (!fp.hasAny[lod]) continue;
        let tile = this.lastTileByLod[lod];
        if (
          !tile ||
          tile.prefix !== prefix ||
          eastM < tile.originEastM ||
          eastM >= tile.originEastM + tile.spanM ||
          northM < tile.originNorthM ||
          northM >= tile.originNorthM + tile.spanM
        ) {
          const stepM = getLodStepMeters(desc.radiusM, lod);
          const spanM = samples * stepM;
          const tx = Math.floor(eastM / spanM);
          const ty = Math.floor(northM / spanM);
          if (
            tx < fp.minTx[lod]! ||
            tx > fp.maxTx[lod]! ||
            ty < fp.minTy[lod]! ||
            ty > fp.maxTy[lod]!
          ) {
            if (lod === startLod && this.worker !== null) {
              this.requestTile(desc, frame.latDeg, frame.lonDeg, lod, tx, ty, false);
            }
            continue;
          }
          tile = fp.lods[lod]!.get(tileCoordHash(tx, ty)) ?? null;
          if (!tile) {
            if (lod === startLod && this.worker !== null) {
              this.requestTile(desc, frame.latDeg, frame.lonDeg, lod, tx, ty, false);
            }
            continue;
          }
          this.lastTileByLod[lod] = tile;
        }

        const fx = (eastM - tile.originEastM) / tile.stepM - 0.5;
        const fy = (northM - tile.originNorthM) / tile.stepM - 0.5;
        const maxIdx = samples - 1;
        const c0 = fx <= 0 ? 0 : fx >= maxIdx ? maxIdx : (fx | 0);
        const r0 = fy <= 0 ? 0 : fy >= maxIdx ? maxIdx : (fy | 0);
        const c1 = c0 < maxIdx ? c0 + 1 : maxIdx;
        const r1 = r0 < maxIdx ? r0 + 1 : maxIdx;
        const txFrac = fx - c0 <= 0 ? 0 : fx - c0 >= 1 ? 1 : fx - c0;
        const tyFrac = fy - r0 <= 0 ? 0 : fy - r0 >= 1 ? 1 : fy - r0;

        const i00 = r0 * samples + c0;
        const i10 = r0 * samples + c1;
        const i01 = r1 * samples + c0;
        const i11 = r1 * samples + c1;

        const h0 = tile.heights[i00]! * (1 - txFrac) + tile.heights[i10]! * txFrac;
        const h1 = tile.heights[i01]! * (1 - txFrac) + tile.heights[i11]! * txFrac;

        const nc = Math.round(fx <= 0 ? 0 : fx >= maxIdx ? maxIdx : fx);
        const nr = Math.round(fy <= 0 ? 0 : fy >= maxIdx ? maxIdx : fy);
        const nearestIdx = nr * samples + nc;

        out.heightM = h0 * (1 - tyFrac) + h1 * tyFrac;
        out.slopeDeg = tile.slopesDeg[nearestIdx]!;
        out.rampKey = RAMP_KEY_LIST[tile.rampIdx[nearestIdx]!] ?? 'rock';
        out.hazards = tile.hazards[nearestIdx]!;
        out.fromLod = lod;
        return out;
      }
    }

    // Fast O(1) bilinear lookup from centered near/far domes before ever falling back to direct noise
    if (this.lastNearDome && this.sampleDomeInto(this.lastNearDome, eastM, northM, out)) {
      return out;
    }
    if (this.lastFarDome && this.sampleDomeInto(this.lastFarDome, eastM, northM, out)) {
      return out;
    }

    if (allowDirectEvalFallback) {
      const f = frame ?? buildEnuFrame(0, 0);
      const u = enuOffsetToUnitVec(f, Math.max(200, desc.radiusM), eastM, northM);
      const direct = evalTerrainPoint(desc, u.x, u.y, u.z, 3);
      let haz = 0;
      if (direct.isLiquid) haz |= direct.liquidType === 'lava' ? TILE_HAZARD_LAVA : TILE_HAZARD_LIQUID;
      if (direct.isFrozenLiquid) haz |= TILE_HAZARD_FROZEN_SEA;
      if (direct.craterRim > 0.35) haz |= TILE_HAZARD_CRATER_RIM;
      out.heightM = direct.heightM;
      out.slopeDeg = 0;
      out.rampKey = direct.rampKey;
      out.hazards = haz;
      out.fromLod = -1;
      return out;
    }

    out.heightM = 0;
    out.slopeDeg = 0;
    out.rampKey = 'rock';
    out.hazards = 0;
    out.fromLod = -1;
    return out;
  }

  /**
   * Samples height/slope/ramp/hazard at local `(eastM, northM)` using the finest cached tile
   * covering that point, scheduling finer LOD if requested. Never blocks or returns NaN.
   */
  public sampleLocal(
    desc: SurfaceBodyDescriptor,
    frame: EnuFrame,
    eastM: number,
    northM: number,
    desiredLod = 0,
    allowDirectEvalFallback = true
  ): LocalTerrainSample {
    if (!desc || typeof desc !== 'object') {
      desc = getFallbackDescriptorById('sol_mars');
    } else if (typeof desc.radiusM !== 'number' || !isFinite(desc.radiusM) || desc.radiusM <= 0) {
      desc = { ...getFallbackDescriptorById(desc.id ?? 'sol_mars'), ...desc };
    }
    const out: LocalTerrainSample = {
      heightM: 0,
      slopeDeg: 0,
      rampKey: 'rock',
      hazards: 0,
      fromLod: -1,
    };
    return this.sampleLocalInto(desc, frame, eastM, northM, desiredLod, allowDirectEvalFallback, out);
  }
}
