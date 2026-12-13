import { GALAXY_CONFIG } from './config';
import { generateProceduralCellStars } from './galaxyModel';
import type { StarWorkerRequest, StarWorkerResponse } from './starWorker';
import type { StarRecord } from './types';

/**
 * ============================================================================
 * ASCII GALAXY — LRU CELL CACHE & PROGRESSIVE WEB WORKER SCHEDULER
 * ============================================================================
 */

export class StarCellCache {
  private cache = new Map<string, StarRecord[]>();
  private inFlight = new Set<string>();
  private worker: Worker | null = null;
  private syncBudgetUsed = 0;
  private lastResultTsMs = 0;
  public totalCellsGenerated = 0;

  constructor() {
    this.initWorker();
  }

  private initWorker(): void {
    if (typeof Worker === 'undefined') return;
    try {
      this.worker = new Worker(new URL('./starWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (ev: MessageEvent<StarWorkerResponse>) => {
        const { key, stars } = ev.data;
        this.inFlight.delete(key);
        this.put(key, stars);
        this.totalCellsGenerated++;
        this.lastResultTsMs = Date.now();
      };
      this.worker.onerror = () => {
        // Gracefully fall back to synchronous generation if worker fails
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
  }

  public ensureWorker(): void {
    if (!this.worker) {
      this.initWorker();
    }
  }

  public clear(): void {
    this.cache.clear();
    this.inFlight.clear();
  }

  public beginFrame(): void {
    this.syncBudgetUsed = 0;
  }

  public get size(): number {
    return this.cache.size;
  }

  public get inFlightCount(): number {
    return this.inFlight.size;
  }

  public get lastResultAgeSec(): number | null {
    return this.lastResultTsMs > 0 ? (Date.now() - this.lastResultTsMs) / 1000 : null;
  }

  private makeKey(
    seed: number,
    totalStarsBillion: number,
    tierLy: number,
    cx: number,
    cy: number,
    cz: number
  ): string {
    return `${seed}:${totalStarsBillion}:${tierLy}:${cx},${cy},${cz}`;
  }

  private put(key: string, stars: StarRecord[]): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= GALAXY_CONFIG.maxLruCacheCells) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) {
        this.cache.delete(oldest);
      }
    }
    this.cache.set(key, stars);
  }

  public getSync(
    seed: number,
    totalStarsBillion: number,
    tierLy: number,
    cx: number,
    cy: number,
    cz: number,
    realStarsInCell: number
  ): StarRecord[] {
    const key = this.makeKey(seed, totalStarsBillion, tierLy, cx, cy, cz);
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    const stars = generateProceduralCellStars(
      seed,
      totalStarsBillion,
      tierLy,
      cx,
      cy,
      cz,
      realStarsInCell
    );
    this.put(key, stars);
    this.totalCellsGenerated++;
    return stars;
  }

  /**
   * Progressive lookup: uses cache if present, synchronous fast-path within frame
   * budget for immediate responsiveness, and Web Worker for remaining visible cells.
   */
  public getProgressive(
    seed: number,
    totalStarsBillion: number,
    tierLy: number,
    cx: number,
    cy: number,
    cz: number,
    realStarsInCell: number
  ): { stars: StarRecord[]; pending: boolean } {
    const key = this.makeKey(seed, totalStarsBillion, tierLy, cx, cy, cz);
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return { stars: hit, pending: false };
    }

    // Generate immediate inner cells synchronously up to per-frame budget
    const syncCap = this.worker ? GALAXY_CONFIG.maxSyncCellsPerFrame : 32;
    if (!this.worker || this.syncBudgetUsed < syncCap) {
      this.syncBudgetUsed++;
      const stars = generateProceduralCellStars(
        seed,
        totalStarsBillion,
        tierLy,
        cx,
        cy,
        cz,
        realStarsInCell
      );
      this.put(key, stars);
      this.totalCellsGenerated++;
      return { stars, pending: false };
    }

    if (!this.inFlight.has(key) && this.inFlight.size < GALAXY_CONFIG.maxWorkerCellsInFlight) {
      this.inFlight.add(key);
      const req: StarWorkerRequest = {
        key,
        seed,
        totalStarsBillion,
        tierLy,
        cx,
        cy,
        cz,
        realStarsInCell,
      };
      this.worker.postMessage(req);
    }

    return { stars: [], pending: true };
  }
}
