import {
  BiomeId,
  BlockId,
  DEFAULT_WORLD_H,
  DEFAULT_WORLD_W,
  MAX_WORLD_H,
  MAX_WORLD_W,
  MIN_WORLD_H,
  MIN_WORLD_W,
} from './constants';
import { BIOMES, BLOCKS } from './data';
import {
  createDefaultCreationOptions,
  type WorldCreationOptions,
} from './tables';
import {
  placeWorldStructures,
  type ChestItemSpec,
  type PlacedStructure,
} from './structures';

/**
 * ============================================================================
 * DEEP DIG — SEEDED & TIME-SLICED WORLD GENERATOR (TYPED ARRAYS)
 * Supports 512x256 default up to 2048x512: layered biomes, surface lakes,
 * beaches, trees/pine/cactus, connected worm + noise caves, vertical shafts,
 * underground water pools, deep lava lakes, depth-banded ores, gravel & clay.
 * ============================================================================
 */

export interface CloudSpec {
  x: number;
  y: number;
  w: number;
  h: number;
  speed: number;
  layer: 0 | 1;
}

export interface StarSpec {
  x: number;
  y: number;
  bright: boolean;
  phase: number;
}

export interface WorldGrid {
  seed: number;
  width: number;
  height: number;
  blocks: Uint8Array;
  walls: Uint8Array;
  light: Uint8Array;
  fineLight: Uint8Array;
  meta: Uint8Array; // Liquid level 1..8, crop stage progress, etc.
  paint: Uint8Array; // 0 = natural, 1..16 = EGA color index + 1
  wallsPaint: Uint8Array; // 0 = natural, 1..16 = EGA color index + 1
  wire: Uint8Array; // 0 = none, 1 = wire, 2 = active pulse
  explored: Uint8Array; // 1-bit packed explored fog-of-war map
  biomes: Uint8Array;
  surfaceY: Int16Array;
  skyClearY: Int16Array; // First opaque/sky-blocking y in each column
  spawnX: number; // In tile units
  spawnY: number;
  farMountains: Int16Array;
  nearMountains: Int16Array;
  clouds: CloudSpec[];
  stars: StarSpec[];
  creationOptions: WorldCreationOptions;
  structuresPlaced: PlacedStructure[];
  chestsFromGen: Map<number, Array<ChestItemSpec | null>>;
  signs: Map<number, string>;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashCoords(x: number, y: number, seed = 0): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function hashNorm(ix: number, iy: number, seed: number): number {
  return hashCoords(ix, iy, seed) / 4294967296;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise1D(x: number, seed: number): number {
  const x0 = Math.floor(x);
  const f = smoothstep(x - x0);
  const a = hashNorm(x0, 0, seed);
  const b = hashNorm(x0 + 1, 0, seed);
  return a + (b - a) * f;
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smoothstep(x - x0);
  const fy = smoothstep(y - y0);
  const n00 = hashNorm(x0, y0, seed);
  const n10 = hashNorm(x0 + 1, y0, seed);
  const n01 = hashNorm(x0, y0 + 1, seed);
  const n11 = hashNorm(x0 + 1, y0 + 1, seed);
  const nx0 = n00 + (n10 - n00) * fx;
  const nx1 = n01 + (n11 - n01) * fx;
  return nx0 + (nx1 - nx0) * fy;
}

function fbm1D(x: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise1D(x * freq, seed + o * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function fbm2D(x: number, y: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise2D(x * freq, y * freq, seed + o * 131) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

export function createEmptyWorld(
  seed: number,
  width = DEFAULT_WORLD_W,
  height = DEFAULT_WORLD_H,
  creationOptions?: Partial<WorldCreationOptions>
): WorldGrid {
  const safeW = Math.max(MIN_WORLD_W, Math.min(MAX_WORLD_W, Math.round(width)));
  const safeH = Math.max(MIN_WORLD_H, Math.min(MAX_WORLD_H, Math.round(height)));
  const total = safeW * safeH;
  const skyClearY = new Int16Array(safeW);
  skyClearY.fill(safeH);
  const opts: WorldCreationOptions = {
    ...createDefaultCreationOptions(),
    seed,
    width: safeW,
    height: safeH,
    ...creationOptions,
  };
  return {
    seed,
    width: safeW,
    height: safeH,
    blocks: new Uint8Array(total),
    walls: new Uint8Array(total),
    light: new Uint8Array(total),
    fineLight: new Uint8Array(total),
    meta: new Uint8Array(total),
    paint: new Uint8Array(total),
    wallsPaint: new Uint8Array(total),
    wire: new Uint8Array(total),
    explored: new Uint8Array(Math.ceil(total / 8)),
    biomes: new Uint8Array(safeW),
    surfaceY: new Int16Array(safeW),
    skyClearY,
    spawnX: Math.floor(safeW * 0.5),
    spawnY: 32,
    farMountains: new Int16Array(safeW * 2),
    nearMountains: new Int16Array(safeW * 2),
    clouds: [],
    stars: [],
    creationOptions: opts,
    structuresPlaced: [],
    chestsFromGen: new Map(),
    signs: new Map(),
  };
}

export function isExplored(world: WorldGrid, tx: number, ty: number): boolean {
  if (tx < 0 || tx >= world.width || ty < 0 || ty >= world.height) return false;
  const idx = ty * world.width + tx;
  return (world.explored[idx >>> 3]! & (1 << (idx & 7))) !== 0;
}

export function markExplored(world: WorldGrid, tx: number, ty: number): void {
  if (tx < 0 || tx >= world.width || ty < 0 || ty >= world.height) return;
  const idx = ty * world.width + tx;
  world.explored[idx >>> 3]! |= 1 << (idx & 7);
}

export function updateColumnSkyClear(world: WorldGrid, x: number): void {
  if (x < 0 || x >= world.width) return;
  const { width, height, blocks } = world;
  for (let y = 0; y < height; y++) {
    const b = blocks[y * width + x] as BlockId;
    if (b !== BlockId.AIR && !BLOCKS[b].transparent) {
      world.skyClearY[x] = y;
      return;
    }
  }
  world.skyClearY[x] = height;
}

export function rebuildAllSkyClear(world: WorldGrid): void {
  for (let x = 0; x < world.width; x++) {
    updateColumnSkyClear(world, x);
  }
}

/**
 * Populates natural underground background walls everywhere at or below
 * surfaceY[x] where walls[idx] is currently AIR (used by both worldgen and
 * migrating v1 saves to v2).
 */
export function populateNaturalWalls(world: WorldGrid): void {
  const { width, height, seed, biomes, surfaceY, blocks, walls } = world;
  const deepStart = Math.floor(height * 0.58);
  for (let x = 0; x < width; x++) {
    const sy = surfaceY[x] ?? Math.floor(height * 0.28);
    const biome = (biomes[x] ?? BiomeId.PLAINS) as BiomeId;
    const def = BIOMES[biome] ?? BIOMES[BiomeId.PLAINS];
    const dirtDepth = 4 + Math.floor(valueNoise1D(x * 0.19, seed + 53) * 4);
    const deepLine = deepStart + Math.floor(valueNoise1D(x * 0.11, seed + 88) * 8);

    for (let y = sy; y < height; y++) {
      const idx = y * width + x;
      if (walls[idx] !== BlockId.AIR) continue;
      // Leave open sky surface air above water basins untouched
      if (y === sy && blocks[idx] === BlockId.AIR) continue;
      if (y <= sy + dirtDepth) {
        walls[idx] = def.subBlock === BlockId.SAND ? BlockId.SAND : BlockId.DIRT;
      } else if (y < deepLine) {
        walls[idx] = BlockId.STONE;
      } else {
        walls[idx] = BlockId.DEEP_STONE;
      }
    }
  }
}

export interface WorldGenProgress {
  progress: number;
  label: string;
  done: boolean;
}

/**
 * Time-sliced world generator: steps cleanly through 5 generation stages so
 * large worlds (up to 2048x512) stream smoothly under a DOS progress bar.
 */
export class WorldGeneratorTask {
  public readonly world: WorldGrid;
  private readonly rand: () => number;
  private readonly options: WorldCreationOptions;
  private stage = 0;
  private cursorX = 0;
  private lakeCenters: number[] = [];
  private done = false;

  constructor(
    seedOrOptions: number | WorldCreationOptions,
    width = DEFAULT_WORLD_W,
    height = DEFAULT_WORLD_H
  ) {
    if (typeof seedOrOptions === 'number') {
      this.options = {
        ...createDefaultCreationOptions(),
        seed: seedOrOptions,
        width,
        height,
      };
    } else {
      this.options = { ...seedOrOptions };
    }
    this.world = createEmptyWorld(
      this.options.seed,
      this.options.width,
      this.options.height,
      this.options
    );
    this.rand = mulberry32(this.options.seed);
  }

  public step(budgetMs = 10): WorldGenProgress {
    if (this.done) {
      return { progress: 1, label: 'WORLD READY', done: true };
    }
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const { width } = this.world;

    while (!this.done) {
      if (this.stage === 0) {
        this.runBiomesAndHeightmap();
        this.stage = 1;
        this.cursorX = 0;
      } else if (this.stage === 1) {
        // Fill terrain strata column-by-column in slices
        const end = Math.min(width, this.cursorX + 48);
        this.runStrataSlice(this.cursorX, end);
        this.cursorX = end;
        if (this.cursorX >= width) {
          this.carveSurfaceLakes();
          if (this.options.terrain === 'islands') {
            this.carveIslandOceans();
          }
          this.stage = 2;
          this.cursorX = 4;
        }
      } else if (this.stage === 2) {
        // Noise caves + ore veins column slices
        const end = Math.min(width - 4, this.cursorX + 36);
        this.runCavesAndOresSlice(this.cursorX, end);
        this.cursorX = end;
        if (this.cursorX >= width - 4) {
          this.stage = 3;
        }
      } else if (this.stage === 3) {
        this.runWormCavesAndPools();
        this.stage = 4;
      } else if (this.stage === 4) {
        this.runSurfaceFloraAndSky();
        populateNaturalWalls(this.world);
        placeWorldStructures(this.world, this.world.chestsFromGen, this.rand);
        rebuildAllSkyClear(this.world);
        this.done = true;
        return { progress: 1, label: 'FINALIZING WORLD...', done: true };
      }

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - start >= budgetMs) break;
    }

    const stageLabels = [
      'SHAPING CONTINENTS...',
      'LAYERING BEDROCK & SOIL...',
      'DEPOSITING ORES & CAVERNS...',
      'FLOODING LAKES & LAVA...',
      'BUILDING RUINS & FLORA...',
    ];
    let frac = 0;
    if (this.stage === 1) frac = 0.15 + 0.25 * (this.cursorX / Math.max(1, width));
    else if (this.stage === 2) frac = 0.4 + 0.3 * (this.cursorX / Math.max(1, width));
    else if (this.stage === 3) frac = 0.78;
    else if (this.stage === 4) frac = 0.92;
    else frac = 0.08;

    return {
      progress: Math.min(0.99, frac),
      label: stageLabels[Math.min(stageLabels.length - 1, this.stage)]!,
      done: false,
    };
  }

  private runBiomesAndHeightmap(): void {
    const { width, height, seed, biomes, surfaceY } = this.world;
    const baseSurface = Math.floor(height * 0.28); // ~72 on 256-tall world
    const center = Math.floor(width * 0.5);

    for (let x = 0; x < width; x++) {
      // Spawn safe plains/forest near center
      const distCenter = Math.abs(x - center);
      let biome: BiomeId = BiomeId.PLAINS;
      if (distCenter > 34) {
        const bNoise = fbm1D(x * 0.011, seed + 71, 2);
        const tempNoise = fbm1D(x * 0.0085, seed + 137, 2);
        if (bNoise > 0.67) biome = BiomeId.MOUNTAINS;
        else if (tempNoise > 0.63) biome = BiomeId.DESERT;
        else if (tempNoise < 0.34) biome = BiomeId.SNOW;
        else if (bNoise > 0.47) biome = BiomeId.FOREST;
        else biome = BiomeId.PLAINS;
      } else if (distCenter > 16) {
        biome = BiomeId.FOREST;
      }
      biomes[x] = biome;
    }

    // Smooth blended surface height across biome transitions
    const terrain = this.options.terrain;
    for (let x = 0; x < width; x++) {
      let sy = baseSurface;
      if (terrain !== 'flat') {
        let accOffset = 0;
        let accAmp = 0;
        let wSum = 0;
        for (let dx = -8; dx <= 8; dx++) {
          const sx = Math.max(0, Math.min(width - 1, x + dx));
          const def = BIOMES[biomes[sx] as BiomeId];
          const w = 9 - Math.abs(dx);
          accOffset += def.baseHeightOffset * w;
          accAmp += def.amplitude * w;
          wSum += w;
        }
        const avgOffset = accOffset / wSum;
        const avgAmp = (accAmp / wSum) * (terrain === 'mountainous' ? 1.85 : 1.0);
        const ridge = fbm1D(x * 0.025, seed + 19, 3) * 2 - 1;
        const detail = (fbm1D(x * 0.08, seed + 41, 2) - 0.5) * 4;
        const mountBias = terrain === 'mountainous' ? -4 : 0;
        sy = Math.round(baseSurface + mountBias + avgOffset + ridge * avgAmp + detail);

        if (terrain === 'islands') {
          const islandWave = Math.sin((x / Math.max(40, width * 0.18)) * Math.PI * 2);
          sy += Math.round(islandWave * 5);
        }

        // Gentle spawn plateau near world middle
        if (Math.abs(x - center) <= 10) {
          const blend = 1 - Math.abs(x - center) / 11;
          sy = Math.round(sy * (1 - blend) + baseSurface * blend);
        }
      }

      surfaceY[x] = Math.max(18, Math.min(Math.floor(height * 0.5), sy));
    }

    // Pick surface lake basin locations away from immediate spawn (skip on flat terrain)
    if (terrain !== 'flat') {
      const numLakes = Math.max(2, Math.floor(width / 160));
      for (let i = 0; i < numLakes; i++) {
        const lx = Math.floor(((i + 0.5) / numLakes) * width + (this.rand() - 0.5) * 32);
        if (Math.abs(lx - center) > 28 && lx > 24 && lx < width - 24) {
          const b = biomes[lx] as BiomeId;
          if (b !== BiomeId.DESERT && b !== BiomeId.MOUNTAINS) {
            this.lakeCenters.push(lx);
          }
        }
      }
    }
  }

  private runStrataSlice(x0: number, x1: number): void {
    const { width, height, seed, biomes, surfaceY, blocks, walls } = this.world;
    const deepStart = Math.floor(height * 0.58);

    for (let x = x0; x < x1; x++) {
      const sy = surfaceY[x]!;
      const biome = biomes[x] as BiomeId;
      const def = BIOMES[biome];
      const dirtDepth = 4 + Math.floor(valueNoise1D(x * 0.19, seed + 53) * 4);

      for (let y = 0; y < height; y++) {
        const idx = y * width + x;
        if (y >= height - 2 || (y === height - 3 && hashNorm(x, y, seed) > 0.45)) {
          blocks[idx] = BlockId.BEDROCK;
          walls[idx] = BlockId.DEEP_STONE;
        } else if (y < sy) {
          blocks[idx] = BlockId.AIR;
          walls[idx] = BlockId.AIR;
        } else if (y === sy) {
          blocks[idx] = def.topBlock;
          walls[idx] = def.subBlock === BlockId.SAND ? BlockId.SAND : BlockId.DIRT;
        } else if (y <= sy + dirtDepth) {
          blocks[idx] = def.subBlock;
          walls[idx] = def.subBlock === BlockId.SAND ? BlockId.SAND : BlockId.DIRT;
        } else if (y < deepStart + Math.floor(valueNoise1D(x * 0.11, seed + 88) * 8)) {
          blocks[idx] = BlockId.STONE;
          walls[idx] = BlockId.STONE;
        } else {
          blocks[idx] = BlockId.DEEP_STONE;
          walls[idx] = BlockId.DEEP_STONE;
        }
      }
    }
  }

  private carveSurfaceLakes(): void {
    const { width, height, surfaceY, blocks, walls, meta, biomes } = this.world;
    for (const lx of this.lakeCenters) {
      const halfW = 7 + Math.floor(this.rand() * 5);
      const waterLevel = surfaceY[lx]! + 1;
      const biome = biomes[lx] as BiomeId;
      const isFrozen = biome === BiomeId.SNOW;

      for (let x = lx - halfW - 3; x <= lx + halfW + 3; x++) {
        if (x < 4 || x >= width - 4) continue;
        const dist = Math.abs(x - lx);
        if (dist > halfW) {
          // Sandy/clay beach shore
          const sy = surfaceY[x]!;
          if (sy >= waterLevel - 2 && sy <= waterLevel + 2) {
            blocks[sy * width + x] = BlockId.SAND;
          }
          continue;
        }

        const depth = Math.max(1, Math.round((1 - (dist / (halfW + 0.5)) ** 2) * 5));
        const bottomY = Math.min(height - 10, waterLevel + depth);
        for (let y = Math.min(surfaceY[x]!, waterLevel - 3); y <= bottomY; y++) {
          const idx = y * width + x;
          if (y < waterLevel) {
            blocks[idx] = BlockId.AIR;
            walls[idx] = BlockId.AIR;
            meta[idx] = 0;
          } else if (y === waterLevel && isFrozen) {
            blocks[idx] = BlockId.ICE;
            walls[idx] = BlockId.AIR;
          } else {
            blocks[idx] = BlockId.WATER;
            meta[idx] = 8;
            walls[idx] = BlockId.DIRT;
          }
        }
        // Line basin floor with clay/sand
        if (bottomY + 1 < height - 4) {
          blocks[(bottomY + 1) * width + x] = dist % 2 === 0 ? BlockId.CLAY : BlockId.SAND;
        }
        surfaceY[x] = waterLevel;
      }
    }
  }

  private carveIslandOceans(): void {
    const { width, height, surfaceY, blocks, walls, meta } = this.world;
    const seaLevel = Math.floor(height * 0.28) + 2;
    const center = Math.floor(width * 0.5);
    for (let x = 4; x < width - 4; x++) {
      if (Math.abs(x - center) < 16) continue;
      const sy = surfaceY[x]!;
      if (sy > seaLevel) {
        for (let y = seaLevel; y <= Math.min(height - 8, sy + 2); y++) {
          const idx = y * width + x;
          blocks[idx] = BlockId.WATER;
          walls[idx] = BlockId.AIR;
          meta[idx] = 8;
        }
        surfaceY[x] = seaLevel;
      }
    }
  }

  private runCavesAndOresSlice(x0: number, x1: number): void {
    const { width, height, seed, surfaceY, blocks } = this.world;
    const caveDelta =
      this.options.caveDensity === 'high' ? -0.045 : this.options.caveDensity === 'low' ? 0.05 : 0;
    const oreDelta =
      this.options.oreRichness === 'high' ? -0.045 : this.options.oreRichness === 'low' ? 0.05 : 0;

    for (let x = x0; x < x1; x++) {
      const sy = surfaceY[x]!;
      for (let y = sy + 6; y < height - 3; y++) {
        const idx = y * width + x;
        const b = blocks[idx] as BlockId;
        if (b !== BlockId.STONE && b !== BlockId.DEEP_STONE && b !== BlockId.DIRT) continue;

        // 2D cavern pockets (keep shallow ground mostly intact)
        const depth = y - sy;
        const nCave = fbm2D(x * 0.068, y * 0.088, seed + 555, 3);
        const cavernThreshold = (depth > height * 0.45 ? 0.65 : 0.685) + caveDelta;
        if (nCave > cavernThreshold) {
          blocks[idx] = BlockId.AIR;
          continue;
        }

        // Gravel and clay pockets
        const nPatch = fbm2D(x * 0.14, y * 0.14, seed + 613, 2);
        if (nPatch > 0.725 && b !== BlockId.DIRT) {
          blocks[idx] = depth < 42 && (x + y) % 3 === 0 ? BlockId.CLAY : BlockId.GRAVEL;
          continue;
        }

        // Depth-tiered ore deposits
        const nCoal = fbm2D(x * 0.21, y * 0.21, seed + 101, 2);
        const nIron = fbm2D(x * 0.24, y * 0.24, seed + 202, 2);
        const nGold = fbm2D(x * 0.27, y * 0.27, seed + 303, 2);
        const nDia = fbm2D(x * 0.31, y * 0.31, seed + 404, 2);

        if (y > height * 0.68 && nDia > 0.755 + oreDelta) {
          blocks[idx] = BlockId.DIAMOND_ORE;
        } else if (y > height * 0.46 && nGold > 0.73 + oreDelta) {
          blocks[idx] = BlockId.GOLD_ORE;
        } else if (y > sy + 14 && y < height * 0.85 && nIron > 0.69 + oreDelta) {
          blocks[idx] = BlockId.IRON_ORE;
        } else if (y > sy + 5 && y < height * 0.72 && nCoal > 0.645 + oreDelta) {
          blocks[idx] = BlockId.COAL_ORE;
        }
      }
    }
  }

  private runWormCavesAndPools(): void {
    const { width, height, surfaceY, blocks, walls, meta } = this.world;

    const carveBrush = (cx: number, cy: number, rad: number): void => {
      const rCeil = Math.ceil(rad);
      for (let dy = -rCeil; dy <= rCeil; dy++) {
        for (let dx = -rCeil; dx <= rCeil; dx++) {
          if (dx * dx + dy * dy > rad * rad) continue;
          const x = Math.round(cx + dx);
          const y = Math.round(cy + dy);
          if (x < 3 || x >= width - 3 || y < 6 || y >= height - 4) continue;
          const idx = y * width + x;
          if (blocks[idx] === BlockId.BEDROCK || blocks[idx] === BlockId.WATER) continue;
          blocks[idx] = BlockId.AIR;
          if (y >= surfaceY[x]!) {
            walls[idx] = y > height * 0.58 ? BlockId.DEEP_STONE : BlockId.STONE;
          }
        }
      }
    };

    // Perlin/random-walk worm tunnels + several surface cave entrances
    const caveMult =
      this.options.caveDensity === 'high' ? 1.55 : this.options.caveDensity === 'low' ? 0.55 : 1.0;
    const wormCount = Math.max(4, Math.floor((width / 32) * caveMult));
    for (let w = 0; w < wormCount; w++) {
      let wx = 18 + Math.floor(this.rand() * (width - 36));
      const startsFromSurface = w < Math.max(2, Math.floor(wormCount / 4));
      let wy = startsFromSurface
        ? surfaceY[wx]! - 1
        : surfaceY[wx]! + 14 + Math.floor(this.rand() * (height * 0.55));
      let angle = startsFromSurface ? Math.PI * 0.48 : this.rand() * Math.PI * 2;
      const steps = startsFromSurface ? 55 : 70 + Math.floor(this.rand() * 55);
      const rad = 1.8 + this.rand() * 1.5;

      for (let s = 0; s < steps; s++) {
        carveBrush(wx, wy, rad + Math.sin(s * 0.25) * 0.4);
        angle += (this.rand() - 0.5) * 0.72;
        if (startsFromSurface && s < 25) {
          angle = angle * 0.65 + Math.PI * 0.5 * 0.35;
        }
        wx += Math.cos(angle) * 1.55;
        wy += Math.sin(angle) * 1.35;
        if (wy > height - 10) angle = -Math.abs(angle);
        if (wy < surfaceY[Math.max(0, Math.min(width - 1, Math.round(wx)))]! + 4 && !startsFromSurface) {
          angle = Math.abs(angle);
        }
      }
    }

    // Vertical mine shafts & big caverns
    const shaftCount = Math.max(3, Math.floor(width / 120));
    for (let i = 0; i < shaftCount; i++) {
      const sx = 32 + Math.floor(((i + 0.5) / shaftCount) * (width - 64));
      const yTop = surfaceY[sx]! + 12;
      const yBot = Math.min(height - 16, yTop + 60 + Math.floor(this.rand() * 75));
      for (let y = yTop; y <= yBot; y++) {
        const wobble = Math.sin(y * 0.14 + i) * 1.5;
        carveBrush(sx + wobble, y, 2.0);
      }
      // Grand cavern at bottom of shaft
      const cavRad = 7 + this.rand() * 4;
      for (let k = -2; k <= 2; k++) {
        carveBrush(sx + k * 4.5, yBot + (k % 2), cavRad * 0.75);
      }
    }

    // Flood underground pools (mid-depth water) and deep lava lakes (deepest third)
    const lavaStartY = Math.floor(height * 0.67);
    const poolSeeds = Math.max(6, Math.floor(width / 45));
    for (let p = 0; p < poolSeeds; p++) {
      const px = 20 + Math.floor(this.rand() * (width - 40));
      const isLava = p >= Math.floor(poolSeeds * 0.45);
      const yMin = isLava ? lavaStartY : surfaceY[px]! + 18;
      const yMax = isLava ? height - 8 : lavaStartY - 8;
      if (yMax <= yMin) continue;
      const py = yMin + Math.floor(this.rand() * (yMax - yMin));
      const basinW = 5 + Math.floor(this.rand() * 7);
      const basinD = 2 + Math.floor(this.rand() * 3);

      for (let x = px - basinW; x <= px + basinW; x++) {
        if (x < 4 || x >= width - 4) continue;
        for (let y = py - 3; y <= py + basinD; y++) {
          if (y < 6 || y >= height - 4) continue;
          const idx = y * width + x;
          if (blocks[idx] === BlockId.BEDROCK) continue;
          if (y < py) {
            blocks[idx] = BlockId.AIR;
          } else {
            blocks[idx] = isLava ? BlockId.LAVA : BlockId.WATER;
            meta[idx] = 8;
          }
          walls[idx] = y > height * 0.58 ? BlockId.DEEP_STONE : BlockId.STONE;
        }
      }
    }
  }

  private runSurfaceFloraAndSky(): void {
    const { width, height, seed, biomes, surfaceY, blocks } = this.world;
    const center = Math.floor(width * 0.5);

    const setIfAir = (x: number, y: number, b: BlockId): void => {
      if (x < 1 || x >= width - 1 || y < 1 || y >= height - 2) return;
      const idx = y * width + x;
      if (blocks[idx] === BlockId.AIR) blocks[idx] = b;
    };

    // Trees, cacti, flowers, tall grass
    let lastTreeX = -10;
    for (let x = 6; x < width - 6; x++) {
      const sy = surfaceY[x]!;
      const top = blocks[sy * width + x] as BlockId;
      const biome = biomes[x] as BiomeId;
      const def = BIOMES[biome];
      const above = blocks[(sy - 1) * width + x] as BlockId;

      if (above !== BlockId.AIR) continue;

      if (x - lastTreeX >= 5 && this.rand() < def.treeDensity && Math.abs(x - center) > 4) {
        if (biome === BiomeId.DESERT && top === BlockId.SAND) {
          const ch = 2 + Math.floor(this.rand() * 3);
          for (let h = 1; h <= ch; h++) {
            setIfAir(x, sy - h, BlockId.CACTUS);
          }
          lastTreeX = x;
          continue;
        }
        if ((biome === BiomeId.PLAINS || biome === BiomeId.FOREST) && top === BlockId.GRASS) {
          const th = 4 + Math.floor(this.rand() * 3);
          const logBlock =
            biome === BiomeId.FOREST && this.rand() < 0.35 ? BlockId.BIRCH_LOG : BlockId.WOOD_LOG;
          for (let h = 1; h <= th; h++) {
            setIfAir(x, sy - h, logBlock);
          }
          const crownY = sy - th;
          for (let dy = -2; dy <= 0; dy++) {
            const span = dy === -2 ? 1 : 2;
            for (let dx = -span; dx <= span; dx++) {
              if (dx === 0 && dy === 0) continue;
              setIfAir(x + dx, crownY + dy, BlockId.LEAVES);
            }
          }
          lastTreeX = x;
          continue;
        }
        if (biome === BiomeId.SNOW && top === BlockId.SNOW) {
          const th = 5 + Math.floor(this.rand() * 3);
          for (let h = 1; h <= th; h++) {
            setIfAir(x, sy - h, BlockId.PINE_LOG);
          }
          const crownY = sy - th;
          for (let dy = -3; dy <= 1; dy++) {
            const span = dy === -3 ? 0 : dy <= -1 ? 1 : 2;
            for (let dx = -span; dx <= span; dx++) {
              if (dx === 0 && dy >= 0) continue;
              setIfAir(x + dx, crownY + dy, BlockId.LEAVES);
            }
          }
          lastTreeX = x;
          continue;
        }
      }

      // Flowers & tall grass on plains/forest grass
      if (top === BlockId.GRASS) {
        const r = this.rand();
        if (r < 0.08) setIfAir(x, sy - 1, BlockId.FLOWER);
        else if (r < 0.25) setIfAir(x, sy - 1, BlockId.TALL_GRASS);
      }
    }

    // Place mushrooms in dark cave floors
    for (let x = 8; x < width - 8; x += 3) {
      const sy = surfaceY[x]!;
      for (let y = sy + 12; y < height - 8; y++) {
        const here = blocks[y * width + x] as BlockId;
        const below = blocks[(y + 1) * width + x] as BlockId;
        if (
          here === BlockId.AIR &&
          (below === BlockId.STONE || below === BlockId.DEEP_STONE || below === BlockId.DIRT) &&
          hashNorm(x, y, seed + 777) > 0.94
        ) {
          blocks[y * width + x] = BlockId.MUSHROOM;
        }
      }
    }

    // Safe spawn near center: ensure standing on a solid non-liquid non-hazard block with 2 tiles of open air
    let sx = center;
    for (let offset = 0; offset < 24; offset++) {
      const tryCols = offset === 0 ? [center] : [center + offset, center - offset];
      let found = false;
      for (const cx of tryCols) {
        if (cx < 4 || cx >= width - 4) continue;
        const groundY = surfaceY[cx]!;
        const groundB = blocks[groundY * width + cx] as BlockId;
        const b1 = blocks[(groundY - 1) * width + cx] as BlockId;
        const b2 = blocks[(groundY - 2) * width + cx] as BlockId;
        if (
          BLOCKS[groundB].solid &&
          !BLOCKS[groundB].liquid &&
          !BLOCKS[groundB].hazard &&
          !BLOCKS[b1].solid &&
          !BLOCKS[b1].liquid &&
          !BLOCKS[b1].hazard &&
          !BLOCKS[b2].solid &&
          !BLOCKS[b2].liquid &&
          !BLOCKS[b2].hazard
        ) {
          sx = cx;
          found = true;
          break;
        }
      }
      if (found) break;
    }
    let sy = surfaceY[sx]!;
    while (sy > 5 && BLOCKS[blocks[(sy - 1) * width + sx] as BlockId].solid) {
      sy--;
    }
    this.world.spawnX = sx;
    this.world.spawnY = sy;

    // Sky parallax silhouettes, drifting clouds, night stars
    for (let i = 0; i < this.world.farMountains.length; i++) {
      const f1 = fbm1D(i * 0.028, seed + 888, 3);
      const f2 = fbm1D(i * 0.048, seed + 999, 3);
      this.world.farMountains[i] = Math.round(52 + f1 * 38);
      this.world.nearMountains[i] = Math.round(78 + f2 * 34);
    }

    for (let i = 0; i < 18; i++) {
      this.world.clouds.push({
        x: Math.floor(this.rand() * 320),
        y: 12 + Math.floor(this.rand() * 54),
        w: 18 + Math.floor(this.rand() * 24),
        h: 5 + Math.floor(this.rand() * 5),
        speed: i % 2 === 0 ? 1.8 + this.rand() * 1.4 : 3.4 + this.rand() * 1.8,
        layer: (i % 2) as 0 | 1,
      });
    }

    for (let i = 0; i < 64; i++) {
      this.world.stars.push({
        x: Math.floor(this.rand() * 320),
        y: Math.floor(this.rand() * 115),
        bright: this.rand() > 0.65,
        phase: this.rand() * Math.PI * 2,
      });
    }
  }
}

export function generateWorldSync(
  seedOrOptions: number | WorldCreationOptions = 1989,
  width = DEFAULT_WORLD_W,
  height = DEFAULT_WORLD_H
): WorldGrid {
  const gen = new WorldGeneratorTask(seedOrOptions, width, height);
  while (!gen.step(500).done) {
    // Run to completion synchronously
  }
  return gen.world;
}
