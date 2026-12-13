/**
 * ============================================================================
 * CRYPT OF ECHOES III — MACRO WORLD GENERATOR (1 SAMPLE PER 8 TILES)
 * Tectonic Voronoi plates, domain-warped fBm coastlines, calibrated sea level,
 * hydraulic erosion, D8 flow-accumulation rivers & lakes, rain-shadow moisture,
 * Whittaker + fantasy biomes, realms with distinct phonologies, settlements,
 * A* roads & bridges, ferry routes, and biome-matched dungeon entrances.
 * ============================================================================
 */

import {
  BIOME_TABLE,
  SEA_LEVEL_CONFIG,
  WORLD_GEN_PARAMS,
  WORLD_SIZES,
  type BiomeId,
  type SeaLevelPreset,
  type WorldSizeId,
} from './config';
import { clamp, fbm2D, hash2D, hash2DFloat, mulberry32, ridged2D } from './prng';
import type {
  DungeonEntranceInfo,
  DungeonTheme,
  MacroWorldData,
  RealmFlavor,
  RealmInfo,
  SettlementInfo,
  SettlementKind,
} from './types';

export const BIOME_ORDER: readonly BiomeId[] = [
  'deep_ocean',
  'ocean',
  'coast',
  'desert',
  'savanna',
  'plains',
  'forest',
  'dense_forest',
  'jungle',
  'magical_forest',
  'giant_tree_forest',
  'swamp',
  'taiga',
  'tundra',
  'frozen_plains',
  'glacier',
  'hills',
  'mountains',
  'volcanic',
  'cursed',
];

export const BIOME_INDEX: Record<BiomeId, number> = Object.fromEntries(
  BIOME_ORDER.map((b, i) => [b, i])
) as Record<BiomeId, number>;

const PHONOLOGY_SYLLABLES = [
  // 0: Nordic / Iron
  {
    onsets: ['kor', 'skal', 'grim', 'vorn', 'drak', 'vald', 'thor', 'bjor', 'frost', 'hal'],
    mids: ['ar', 'en', 'or', 'un', 'ir', 'al'],
    codas: ['heim', 'hold', 'gard', 'mark', 'fell', 'vik', 'stad', 'berg'],
  },
  // 1: Elvish / Fey
  {
    onsets: ['ael', 'syl', 'loth', 'thal', 'mir', 'elen', 'vael', 'cal', 'nyx', 'ser'],
    mids: ['ia', 'or', 'en', 'ae', 'il', 'u'],
    codas: ['riel', 'dor', 'las', 'wyn', 'del', 'thel', 'vale', 'mere'],
  },
  // 2: Imperial / Old Kingdom
  {
    onsets: ['ast', 'cor', 'val', 'mar', 'sol', 'ver', 'cas', 'ost', 'bel', 'reg'],
    mids: ['an', 'er', 'on', 'is', 'us', 'al'],
    codas: ['ia', 'port', 'ford', 'wick', 'haven', 'keep', 'burgh', 'ton'],
  },
  // 3: Desert / Sun
  {
    onsets: ['khem', 'zar', 'qad', 'sul', 'rash', 'ash', 'nar', 'taz', 'sah', 'maz'],
    mids: ['ar', 'im', 'ul', 'ab', 'ir', 'ek'],
    codas: ['esh', 'ra', 'dun', 'zar', 'qar', 'oasis', 'amir', 'bar'],
  },
  // 4: Arcane / Cursed
  {
    onsets: ['mor', 'vor', 'xal', 'umb', 'nek', 'zyr', 'mal', 'krag', 'oth', 'dusk'],
    mids: ['ul', 'ax', 'or', 'eth', 'oz', 'ar'],
    codas: ['crypt', 'mire', 'gath', 'spire', 'barrow', 'keep', 'hollow', 'reach'],
  },
] as const;

export function generatePlaceName(seed: number, phonologyIdx: number, kindHint = 0): string {
  const rng = mulberry32(seed ^ (kindHint * 0x9e3779b9));
  const p = PHONOLOGY_SYLLABLES[Math.abs(phonologyIdx) % PHONOLOGY_SYLLABLES.length]!;
  const o = p.onsets[Math.floor(rng() * p.onsets.length)]!;
  const useMid = rng() < 0.45;
  const m = useMid ? p.mids[Math.floor(rng() * p.mids.length)]! : '';
  const c = p.codas[Math.floor(rng() * p.codas.length)]!;
  const raw = `${o}${m}${c}`;
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function generateRandomWorldName(seed: number): string {
  const rng = mulberry32(seed ^ 0x517cc1b7);
  const prefixes = ['ELD', 'VAL', 'AR', 'KHOR', 'THAL', 'MOR', 'SUN', 'FROST', 'MYR', 'ASH'];
  const suffixes = ['ORIA', 'HEIM', 'GARD', 'IA', 'TERRA', 'MARCH', 'VALE', 'REALM', 'LANDS', 'CORE'];
  return `${prefixes[Math.floor(rng() * prefixes.length)]}${suffixes[Math.floor(rng() * suffixes.length)]}`;
}

interface Plate {
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseElev: number;
  continental: boolean;
}

export type MacroProgressCb = (pct: number, stage: string) => void;

export function generateMacroWorld(
  seed: number,
  sizeId: WorldSizeId,
  seaLevelPreset: SeaLevelPreset,
  worldName: string,
  onProgress?: MacroProgressCb
): MacroWorldData {
  const spec = WORLD_SIZES[sizeId];
  const step = WORLD_GEN_PARAMS.macroSampleStep;
  const mw = Math.floor(spec.width / step);
  const mh = Math.floor(spec.height / step);
  const total = mw * mh;
  const rng = mulberry32(seed);

  onProgress?.(5, 'SHIFTING TECTONIC PLATES...');

  // 1. Tectonic plates
  const plates: Plate[] = [];
  for (let i = 0; i < spec.plateCount; i++) {
    const continental = i % 3 !== 0;
    const angle = rng() * Math.PI * 2;
    const speed = 0.4 + rng() * 0.8;
    plates.push({
      x: rng() * mw,
      y: rng() * mh,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      baseElev: continental ? 0.56 + rng() * 0.16 : 0.22 + rng() * 0.18,
      continental,
    });
  }

  const elevation = new Float32Array(total);
  const moisture = new Float32Array(total);
  const temperature = new Float32Array(total);
  const riverFlow = new Uint16Array(total);
  const roadMask = new Uint8Array(total);
  const biome = new Uint8Array(total);
  const realmGrid = new Int16Array(total).fill(-1);

  const plateNoiseSeed = seed ^ 0x13579bdf;
  const coastNoiseSeed = seed ^ 0x2468ace0;
  const warpSeed = seed ^ 0x77773333;
  const bayAngle = (hash2DFloat(seed, 11, 29) * Math.PI * 2);
  const bayCx = Math.cos(bayAngle) * 0.28;
  const bayCy = Math.sin(bayAngle) * 0.28;
  const hasCrescentBay = (hash2D(seed, 5, 17) % 2) === 0;
  const massifShiftX = (hash2DFloat(seed, 31, 7) - 0.5) * 0.34;
  const massifShiftY = (hash2DFloat(seed, 7, 31) - 0.5) * 0.34;

  // 2. Elevation from tectonic convergence + domain-warped fBm + ridged spurs + crescent/massif shaping
  for (let y = 0; y < mh; y++) {
    if (y % 64 === 0) {
      onProgress?.(10 + Math.floor((y / mh) * 24), 'SHAPING CONTINENTS & RANGES...');
    }
    const ny = y / mh;
    for (let x = 0; x < mw; x++) {
      const nx = x / mw;

      // Domain warp for organic coastlines, peninsulas & coves
      const wx = x + (fbm2D(warpSeed, nx * 5.2, ny * 5.2, 3) - 0.5) * (mw * 0.14);
      const wy = y + (fbm2D(warpSeed + 41, nx * 5.2, ny * 5.2, 3) - 0.5) * (mh * 0.14);

      // Find 2 closest plates
      let d1 = 1e18;
      let d2 = 1e18;
      let p1 = 0;
      let p2 = 0;
      for (let i = 0; i < plates.length; i++) {
        const pl = plates[i]!;
        const dx = wx - pl.x;
        const dy = wy - pl.y;
        const dist = dx * dx + dy * dy;
        if (dist < d1) {
          d2 = d1;
          p2 = p1;
          d1 = dist;
          p1 = i;
        } else if (dist < d2) {
          d2 = dist;
          p2 = i;
        }
      }

      const sd1 = Math.sqrt(d1);
      const sd2 = Math.sqrt(d2);
      const borderProx = clamp(1 - (sd2 - sd1) / Math.max(8, mw * 0.045), 0, 1);

      const plateA = plates[p1]!;
      const plateB = plates[p2]!;
      const abx = plateB.x - plateA.x;
      const aby = plateB.y - plateA.y;
      const abLen = Math.hypot(abx, aby) || 1;
      const dvx = plateA.vx - plateB.vx;
      const dvy = plateA.vy - plateB.vy;
      const convergence = (dvx * abx + dvy * aby) / abLen; // >0 colliding, <0 rifting

      let elev = plateA.baseElev;
      if (borderProx > 0.01) {
        if (convergence > 0.1) {
          elev += borderProx * borderProx * convergence * 0.36;
        } else if (convergence < -0.1) {
          elev += borderProx * convergence * 0.24; // rift valley
        }
      }

      const continentFbm = fbm2D(coastNoiseSeed, nx * 4.6, ny * 4.6, 4);
      const detailRidge = ridged2D(plateNoiseSeed, nx * 9.5, ny * 9.5, 3);
      const fineCoast = fbm2D(coastNoiseSeed + 313, nx * 14.0, ny * 14.0, 2);
      elev = elev * 0.46 + continentFbm * 0.34 + detailRidge * 0.22 + (fineCoast - 0.5) * 0.08;

      // World silhouette shaping (with crescent bays, massif spurs, and offshore islets)
      const cx = nx * 2 - 1;
      const cy = ny * 2 - 1;
      const radial = Math.hypot(cx, cy);
      if (spec.islandMode === 'single') {
        const falloff = clamp((radial - 0.36) / 0.58, 0, 1);
        const massifDist = Math.hypot(cx - massifShiftX, cy - massifShiftY);
        const massifBoost = clamp(1 - massifDist / 0.52, 0, 1);
        let bayCarve = 0;
        if (hasCrescentBay) {
          const bayDist = Math.hypot(cx - bayCx, cy - bayCy);
          bayCarve = clamp(1 - bayDist / 0.34, 0, 1) * 0.34;
        }
        const offshoreIslet =
          radial > 0.62 && radial < 0.88 && fineCoast > 0.68 ? (fineCoast - 0.68) * 0.48 : 0;
        elev =
          elev * 0.86 +
          0.12 +
          massifBoost * massifBoost * detailRidge * 0.24 -
          falloff * falloff * 0.7 -
          bayCarve +
          offshoreIslet;
      } else if (spec.islandMode === 'archipelago') {
        const arch = fbm2D(coastNoiseSeed + 99, nx * 8.2, ny * 8.2, 3);
        const edgeFade = clamp((radial - 0.7) / 0.3, 0, 1);
        elev = elev * 0.62 + arch * 0.38 + detailRidge * 0.1 - edgeFade * 0.46;
      } else if (spec.islandMode === 'continent') {
        const edgeFade = clamp((Math.max(Math.abs(cx), Math.abs(cy)) - 0.72) / 0.28, 0, 1);
        elev = elev * 0.88 + 0.06 - edgeFade * edgeFade * 0.56;
      } else {
        const edgeFade = clamp((Math.max(Math.abs(cx), Math.abs(cy)) - 0.85) / 0.15, 0, 1);
        elev = elev - edgeFade * 0.36;
      }

      elevation[y * mw + x] = clamp(elev, 0, 1);
    }
  }

  onProgress?.(36, 'CALIBRATING SEA LEVEL...');

  // 3. Sea level calibration
  const sampleVals: number[] = [];
  const sampleStride = Math.max(1, Math.floor(total / 12000));
  for (let i = 0; i < total; i += sampleStride) {
    sampleVals.push(elevation[i]!);
  }
  sampleVals.sort((a, b) => a - b);
  const targetLand = SEA_LEVEL_CONFIG[seaLevelPreset].landFraction;
  const seaIdx = clamp(
    Math.floor((1 - targetLand) * sampleVals.length),
    0,
    sampleVals.length - 1
  );
  const seaLevel = sampleVals[seaIdx]!;

  // 4. Simple hydraulic erosion passes
  onProgress?.(44, 'ERODING VALLEYS & BASINS...');
  const tempElev = new Float32Array(total);
  for (let pass = 0; pass < WORLD_GEN_PARAMS.erosionPasses; pass++) {
    tempElev.set(elevation);
    for (let y = 1; y < mh - 1; y++) {
      for (let x = 1; x < mw - 1; x++) {
        const idx = y * mw + x;
        const h = tempElev[idx]!;
        if (h <= seaLevel) continue;
        let lowH = h;
        let lowCount = 0;
        let sumLow = 0;
        const nbs = [idx - 1, idx + 1, idx - mw, idx + mw];
        for (let k = 0; k < 4; k++) {
          const nh = tempElev[nbs[k]!]!;
          if (nh < h) {
            sumLow += nh;
            lowCount++;
            if (nh < lowH) lowH = nh;
          }
        }
        if (lowCount > 0) {
          const avgLow = sumLow / lowCount;
          elevation[idx] = h - (h - avgLow) * WORLD_GEN_PARAMS.erosionRate * 0.35;
        }
      }
    }
  }

  let landCount = 0;
  for (let i = 0; i < total; i++) {
    if (elevation[i]! > seaLevel) landCount++;
  }
  const landFraction = landCount / total;

  // 5. D8 Drainage flow accumulation for rivers & inland basin lakes
  onProgress?.(54, 'CARVING RIVERS & DELTAS...');
  const landIndices: number[] = [];
  for (let i = 0; i < total; i++) {
    if (elevation[i]! > seaLevel) {
      riverFlow[i] = 1;
      landIndices.push(i);
    }
  }
  landIndices.sort((a, b) => elevation[b]! - elevation[a]!);

  const dxs = [-1, 0, 1, -1, 1, -1, 0, 1];
  const dys = [-1, -1, -1, 0, 0, 1, 1, 1];

  for (let k = 0; k < landIndices.length; k++) {
    const idx = landIndices[k]!;
    const x = idx % mw;
    const y = Math.floor(idx / mw);
    if (x <= 0 || x >= mw - 1 || y <= 0 || y >= mh - 1) continue;
    const h = elevation[idx]!;
    let bestNb = -1;
    let bestH = h;
    for (let d = 0; d < 8; d++) {
      const nx = x + dxs[d]!;
      const ny = y + dys[d]!;
      const nIdx = ny * mw + nx;
      const nh = elevation[nIdx]!;
      if (nh < bestH) {
        bestH = nh;
        bestNb = nIdx;
      }
    }
    if (bestNb >= 0) {
      const nextFlow = Math.min(65535, riverFlow[bestNb]! + riverFlow[idx]!);
      riverFlow[bestNb] = nextFlow;
    } else if (riverFlow[idx]! >= WORLD_GEN_PARAMS.riverFlowThreshold * 2) {
      // Inland basin lake cluster
      for (let ly = -1; ly <= 1; ly++) {
        for (let lx = -1; lx <= 1; lx++) {
          if (Math.abs(lx) + Math.abs(ly) <= 1 || riverFlow[idx]! >= WORLD_GEN_PARAMS.riverFlowThreshold * 4) {
            const bIdx = (y + ly) * mw + (x + lx);
            if (bIdx >= 0 && bIdx < total) {
              elevation[bIdx] = Math.min(elevation[bIdx]!, seaLevel - 0.004);
            }
          }
        }
      }
    }
  }

  let maxRiverSamples = 0;
  for (let i = 0; i < total; i++) {
    if (elevation[i]! > seaLevel && riverFlow[i]! >= WORLD_GEN_PARAMS.riverFlowThreshold) {
      if (riverFlow[i]! > maxRiverSamples) maxRiverSamples = riverFlow[i]!;
    }
  }
  const longestRiverTiles = Math.round(Math.sqrt(maxRiverSamples) * step * 2.2);

  // 6. Temperature & Moisture (wind + rain shadow)
  onProgress?.(64, 'COMPUTING CLIMATE & BIOMES...');
  const leySeed = seed ^ 0x99887766;
  const volcSeed = seed ^ 0x44332211;
  const cursedSeed = seed ^ 0xabcdef12;

  for (let y = 0; y < mh; y++) {
    const lat = Math.abs((y / mh) * 2 - 1); // 0 equator -> 1 poles
    let windMoisture = 0.72;
    for (let x = 0; x < mw; x++) {
      const idx = y * mw + x;
      const h = elevation[idx]!;
      const altAboveSea = Math.max(0, h - seaLevel);
      const tNoise = (fbm2D(coastNoiseSeed + 503, (x / mw) * 4, (y / mh) * 4, 2) - 0.5) * 0.16;
      const temp = clamp(1 - lat * 0.92 - altAboveSea * 1.45 + tNoise, 0, 1);
      temperature[idx] = temp;

      let moist = 1;
      if (h <= seaLevel) {
        windMoisture = Math.min(1, windMoisture + 0.09);
        moisture[idx] = 1;
      } else {
        // Mountains block moisture (rain shadow)
        if (altAboveSea > 0.24) {
          windMoisture = Math.max(0.12, windMoisture - 0.08);
        } else {
          windMoisture = Math.max(0.18, windMoisture - 0.008);
        }
        const riverWet = riverFlow[idx]! >= WORLD_GEN_PARAMS.riverFlowThreshold ? 0.28 : 0;
        const mNoise = (fbm2D(leySeed + 71, (x / mw) * 6, (y / mh) * 6, 3) - 0.5) * 0.24;
        moist = clamp(windMoisture + riverWet + mNoise, 0, 1);
        moisture[idx] = moist;
      }

      // Classify biome
      const leyVal = fbm2D(leySeed, (x / mw) * 9, (y / mh) * 9, 3);
      const volcVal = fbm2D(volcSeed, (x / mw) * 7, (y / mh) * 7, 3);
      const cursedVal = fbm2D(cursedSeed, (x / mw) * 8, (y / mh) * 8, 3);

      let b: BiomeId;
      if (h <= seaLevel - 0.14) {
        b = 'deep_ocean';
      } else if (h <= seaLevel) {
        b = 'ocean';
      } else if (h <= seaLevel + 0.025) {
        b = temp < 0.22 ? 'frozen_plains' : 'coast';
      } else if (altAboveSea > 0.34) {
        b = volcVal > 0.72 && temp > 0.32 ? 'volcanic' : 'mountains';
      } else if (altAboveSea > 0.24) {
        b = temp < 0.2 ? 'tundra' : 'hills';
      } else if (temp < 0.16) {
        b = altAboveSea > 0.12 || moist > 0.6 ? 'glacier' : 'frozen_plains';
      } else if (temp < 0.28) {
        b = moist > 0.54 ? 'taiga' : 'tundra';
      } else if (temp < 0.42) {
        b = moist > 0.5 ? 'taiga' : 'plains';
      } else if (cursedVal > 0.77 && altAboveSea > 0.04) {
        b = 'cursed';
      } else if (leyVal > WORLD_GEN_PARAMS.leylineThreshold && moist > 0.45) {
        b = 'magical_forest';
      } else if (temp > 0.72) {
        if (moist < 0.28) b = 'desert';
        else if (moist < 0.48) b = 'savanna';
        else if (moist > 0.72) b = 'jungle';
        else b = 'forest';
      } else {
        if (moist < 0.3) b = 'savanna';
        else if (moist < 0.46) b = 'plains';
        else if (moist > 0.78) b = 'swamp';
        else if (moist > 0.67) b = leyVal > 0.56 ? 'giant_tree_forest' : 'dense_forest';
        else b = 'forest';
      }

      biome[idx] = BIOME_INDEX[b];
    }
  }

  // 7. Realms (Voronoi capitals on land)
  onProgress?.(74, 'FOUNDING REALMS & CAPITALS...');
  const [minRealms, maxRealms] = spec.realmRange;
  const realmCount =
    minRealms + Math.floor(rng() * (maxRealms - minRealms + 1));

  const candidateLand: number[] = [];
  for (let y = 8; y < mh - 8; y += 2) {
    for (let x = 8; x < mw - 8; x += 2) {
      const idx = y * mw + x;
      const b = BIOME_ORDER[biome[idx]!]!;
      if (
        elevation[idx]! > seaLevel + 0.02 &&
        b !== 'mountains' &&
        b !== 'glacier' &&
        b !== 'volcanic'
      ) {
        candidateLand.push(idx);
      }
    }
  }

  const realms: RealmInfo[] = [];
  const realmBannerColors = [14, 11, 10, 12, 13, 9, 6, 15];
  const realmFlavors: RealmFlavor[] = ['farmland', 'mining', 'port', 'frontier', 'wasteland'];
  const minCapitalSep = Math.max(16, Math.min(mw, mh) / (realmCount + 1));

  for (let r = 0; r < realmCount && candidateLand.length > 0; r++) {
    let bestIdx = candidateLand[Math.floor(rng() * candidateLand.length)]!;
    for (let attempt = 0; attempt < 30; attempt++) {
      const testIdx = candidateLand[Math.floor(rng() * candidateLand.length)]!;
      const tx = testIdx % mw;
      const ty = Math.floor(testIdx / mw);
      const ok = realms.every(
        (existing) =>
          Math.hypot(tx - existing.capitalX / step, ty - existing.capitalY / step) >=
          minCapitalSep
      );
      if (ok) {
        bestIdx = testIdx;
        break;
      }
    }
    const cx = (bestIdx % mw) * step + 4;
    const cy = Math.floor(bestIdx / mw) * step + 4;
    const phono = r % PHONOLOGY_SYLLABLES.length;
    realms.push({
      id: r,
      name: generatePlaceName(seed + r * 313, phono, 1),
      phonologyIndex: phono,
      bannerColor: realmBannerColors[r % realmBannerColors.length]!,
      flavor: realmFlavors[Math.floor(rng() * realmFlavors.length)]!,
      capitalX: cx,
      capitalY: cy,
    });
  }

  // Assign Voronoi realm ownership for land tiles
  if (realms.length > 0) {
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        const idx = y * mw + x;
        if (elevation[idx]! <= seaLevel) continue;
        let bestR = 0;
        let bestDist = 1e18;
        for (let r = 0; r < realms.length; r++) {
          const rm = realms[r]!;
          const dx = x - rm.capitalX / step;
          const dy = y - rm.capitalY / step;
          const d = dx * dx + dy * dy;
          if (d < bestDist) {
            bestDist = d;
            bestR = r;
          }
        }
        realmGrid[idx] = bestR;
      }
    }
  }

  // 8. Settlements
  onProgress?.(82, 'BUILDING TOWNS, PORTS & CASTLES...');
  const settlements: SettlementInfo[] = [];

  const isCoastal = (mx: number, my: number): boolean => {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = mx + dx;
        const ny = my + dy;
        if (nx >= 0 && nx < mw && ny >= 0 && ny < mh) {
          if (elevation[ny * mw + nx]! <= seaLevel) return true;
        }
      }
    }
    return false;
  };

  const nearRiver = (mx: number, my: number): boolean => {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = mx + dx;
        const ny = my + dy;
        if (nx >= 0 && nx < mw && ny >= 0 && ny < mh) {
          if (riverFlow[ny * mw + nx]! >= WORLD_GEN_PARAMS.riverFlowThreshold) return true;
        }
      }
    }
    return false;
  };

  const pushSettlement = (
    kind: SettlementKind,
    mx: number,
    my: number,
    realmId: number,
    idxSeed: number
  ) => {
    const phono = realms[realmId]?.phonologyIndex ?? 0;
    const coastal = isCoastal(mx, my);
    const radius =
      kind === 'capital'
        ? 24
        : kind === 'city'
          ? 20
          : kind === 'castle'
            ? 18
            : kind === 'town' || kind === 'port'
              ? 16
              : kind === 'fort'
                ? 13
                : kind === 'village' || kind === 'ruin_village'
                  ? 12
                  : 8;
    const hasPort = coastal && (kind === 'port' || kind === 'capital' || kind === 'city' || kind === 'town');
    settlements.push({
      id: `set_${idxSeed}`,
      name: generatePlaceName(seed + idxSeed * 977, phono, idxSeed + 7),
      kind,
      realmId,
      x: mx * step + 4,
      y: my * step + 4,
      radius,
      hasPort,
      ferryTargets: [],
      hasInn: kind === 'capital' || kind === 'city' || kind === 'town' || kind === 'village' || kind === 'port',
      hasSmith: kind === 'capital' || kind === 'city' || kind === 'town' || kind === 'castle' || kind === 'fort',
      hasAlchemist: kind === 'capital' || kind === 'city' || kind === 'town' || kind === 'port',
      hasGuild: kind === 'capital' || kind === 'city' || kind === 'town' || kind === 'village',
      hasTemple: kind === 'capital' || kind === 'city' || kind === 'shrine',
      seed: hash2D(seed, mx, my),
    });
  };

  // Capitals first
  realms.forEach((r, i) => {
    pushSettlement('capital', Math.floor(r.capitalX / step), Math.floor(r.capitalY / step), r.id, i);
  });

  // Score land tiles for settlements
  const kindPool: SettlementKind[] = [
    'city',
    'town',
    'port',
    'village',
    'village',
    'castle',
    'fort',
    'hamlet',
    'farm',
    'watchtower',
    'shrine',
    'ruin_village',
    'bandit_camp',
    'hermit_hut',
    'caravan_camp',
  ];

  const minSettDistTiles = sizeId === 'island' ? 56 : 72;
  for (let s = realms.length; s < spec.settlementBudget; s++) {
    let bestMx = -1;
    let bestMy = -1;
    let bestScore = -1e9;
    const chosenKind = kindPool[s % kindPool.length]!;

    for (let attempt = 0; attempt < 36; attempt++) {
      const mx = 6 + Math.floor(rng() * (mw - 12));
      const my = 6 + Math.floor(rng() * (mh - 12));
      const idx = my * mw + mx;
      const elev = elevation[idx]!;
      if (elev <= seaLevel + 0.015) continue;
      const b = BIOME_ORDER[biome[idx]!]!;
      if (b === 'mountains' || b === 'volcanic') continue;

      const wx = mx * step + 4;
      const wy = my * step + 4;
      const tooClose = settlements.some(
        (ex) => Math.hypot(ex.x - wx, ex.y - wy) < minSettDistTiles
      );
      if (tooClose) continue;

      let score = 0;
      const coastal = isCoastal(mx, my);
      const river = nearRiver(mx, my);
      if (chosenKind === 'port') {
        score += coastal ? 40 : -50;
      } else if (chosenKind === 'castle' || chosenKind === 'fort' || chosenKind === 'watchtower') {
        score += elev > seaLevel + 0.1 ? 25 : 0;
      } else {
        score += river ? 20 : 0;
        score += coastal ? 10 : 0;
        if (b === 'plains' || b === 'forest' || b === 'coast') score += 15;
      }
      score += rng() * 10;
      if (score > bestScore) {
        bestScore = score;
        bestMx = mx;
        bestMy = my;
      }
    }

    if (bestMx >= 0) {
      const rId = Math.max(0, realmGrid[bestMy * mw + bestMx]!);
      pushSettlement(chosenKind, bestMx, bestMy, rId, s);
    }
  }

  // Ensure a safe starting village on a coast or river
  let startSett = settlements.find(
    (s) =>
      (s.kind === 'village' || s.kind === 'port' || s.kind === 'town') &&
      (s.hasPort || nearRiver(Math.floor(s.x / step), Math.floor(s.y / step)))
  );
  if (!startSett) {
    startSett = settlements[0];
  }
  if (!startSett) {
    // Fallback if somehow none placed
    pushSettlement('village', Math.floor(mw / 2), Math.floor(mh / 2), 0, 999);
    startSett = settlements[settlements.length - 1]!;
  }

  // Link ferry routes between all ports
  const ports = settlements.filter((s) => s.hasPort);
  for (const p of ports) {
    p.ferryTargets = ports
      .filter((other) => other.id !== p.id)
      .slice(0, 6)
      .map((other) => other.id);
  }

  // 9. Road network (fast A* between nearby settlements)
  onProgress?.(90, 'PAVING ROADS & BRIDGES...');
  const carveRoadAStar = (sx: number, sy: number, tx: number, ty: number) => {
    const startMx = clamp(Math.floor(sx / step), 1, mw - 2);
    const startMy = clamp(Math.floor(sy / step), 1, mh - 2);
    const goalMx = clamp(Math.floor(tx / step), 1, mw - 2);
    const goalMy = clamp(Math.floor(ty / step), 1, mh - 2);
    if (Math.hypot(goalMx - startMx, goalMy - startMy) > 140) return;

    const cameFrom = new Int32Array(total).fill(-1);
    const gScore = new Float32Array(total).fill(1e9);
    const open: number[] = [];
    const startIdx = startMy * mw + startMx;
    const goalIdx = goalMy * mw + goalMx;
    gScore[startIdx] = 0;
    open.push(startIdx);

    const nbs = [-1, 1, -mw, mw];
    let iter = 0;
    while (open.length > 0 && iter < 4200) {
      iter++;
      // Pick lowest f = g + h
      let bestPos = 0;
      let bestF = 1e18;
      for (let i = 0; i < open.length; i++) {
        const idx = open[i]!;
        const x = idx % mw;
        const y = Math.floor(idx / mw);
        const f = gScore[idx]! + Math.abs(x - goalMx) + Math.abs(y - goalMy);
        if (f < bestF) {
          bestF = f;
          bestPos = i;
        }
      }
      const curr = open.splice(bestPos, 1)[0]!;
      if (curr === goalIdx) {
        let trace = curr;
        while (trace >= 0 && trace !== startIdx) {
          const isWater =
            elevation[trace]! <= seaLevel ||
            riverFlow[trace]! >= WORLD_GEN_PARAMS.riverFlowThreshold;
          roadMask[trace] = isWater ? 2 : 1;
          trace = cameFrom[trace]!;
        }
        roadMask[startIdx] = 1;
        return;
      }

      const cx = curr % mw;
      const cy = Math.floor(curr / mw);
      for (let k = 0; k < 4; k++) {
        const next = curr + nbs[k]!;
        const nx = next % mw;
        const ny = Math.floor(next / mw);
        if (nx <= 0 || nx >= mw - 1 || ny <= 0 || ny >= mh - 1) continue;
        if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) continue;

        const el = elevation[next]!;
        let cost = 1;
        if (el <= seaLevel - 0.05) cost = 999; // skip deep ocean
        else if (el <= seaLevel) cost = 14; // ford/bridge cost
        else if (riverFlow[next]! >= WORLD_GEN_PARAMS.riverFlowThreshold) cost = 5;
        else if (el - seaLevel > 0.3) cost = 18;
        else if (roadMask[next]! > 0) cost = 0.6;

        if (cost >= 500) continue;
        const tentG = gScore[curr]! + cost;
        if (tentG < gScore[next]!) {
          cameFrom[next] = curr;
          gScore[next] = tentG;
          if (!open.includes(next)) open.push(next);
        }
      }
    }
  };

  for (let i = 0; i < settlements.length; i++) {
    const a = settlements[i]!;
    if (a.kind === 'bandit_camp' || a.kind === 'hermit_hut' || a.kind === 'ruin_village') continue;
    // Connect to 2 nearest civil settlements
    const others = settlements
      .filter(
        (b, j) =>
          j !== i &&
          b.kind !== 'bandit_camp' &&
          b.kind !== 'hermit_hut' &&
          b.kind !== 'ruin_village'
      )
      .sort((u, v) => Math.hypot(u.x - a.x, u.y - a.y) - Math.hypot(v.x - a.x, v.y - a.y))
      .slice(0, 2);
    for (const o of others) {
      carveRoadAStar(a.x, a.y, o.x, o.y);
    }
  }

  // 10. Dungeon entrances scattered in matching biomes
  onProgress?.(96, 'HOLLOWING CAVES & CRYPTS...');
  const dungeons: DungeonEntranceInfo[] = [];

  const themeForBiome = (b: BiomeId): DungeonTheme => {
    switch (b) {
      case 'mountains':
      case 'hills':
        return rng() < 0.5 ? 'cave' : 'mine';
      case 'tundra':
      case 'frozen_plains':
      case 'glacier':
        return 'frozen_crypt';
      case 'desert':
        return 'desert_tomb';
      case 'swamp':
        return 'swamp_barrow';
      case 'volcanic':
        return 'volcanic_forge';
      case 'coast':
        return 'sunken_ruin';
      case 'magical_forest':
      case 'giant_tree_forest':
        return 'fey_grove';
      default:
        return rng() < 0.45 ? 'cave' : 'ancient_ruin';
    }
  };

  for (let d = 0; d < spec.dungeonBudget; d++) {
    let bestMx = -1;
    let bestMy = -1;
    for (let attempt = 0; attempt < 25; attempt++) {
      const mx = 6 + Math.floor(rng() * (mw - 12));
      const my = 6 + Math.floor(rng() * (mh - 12));
      const idx = my * mw + mx;
      if (elevation[idx]! <= seaLevel + 0.02) continue;
      const wx = mx * step + 4;
      const wy = my * step + 4;
      const nearSett = settlements.some((s) => Math.hypot(s.x - wx, s.y - wy) < 22);
      const nearDung = dungeons.some((dg) => Math.hypot(dg.x - wx, dg.y - wy) < 34);
      if (!nearSett && !nearDung) {
        bestMx = mx;
        bestMy = my;
        break;
      }
    }
    if (bestMx < 0) continue;

    const wx = bestMx * step + 4;
    const wy = bestMy * step + 4;
    const b = BIOME_ORDER[biome[bestMy * mw + bestMx]!]!;
    const theme = themeForBiome(b);
    const distNorm =
      Math.hypot(wx - startSett.x, wy - startSett.y) / Math.max(400, spec.width * 0.45);
    const danger = clamp(
      Math.round(1 + distNorm * 8 + BIOME_TABLE[b].dangerBase * 0.6),
      1,
      12
    );
    const rId = Math.max(0, realmGrid[bestMy * mw + bestMx]!);
    const phono = realms[rId]?.phonologyIndex ?? 4;
    const titlePrefix =
      theme === 'cave'
        ? 'CAVERNS OF'
        : theme === 'mine'
          ? 'DEEP MINE OF'
          : theme === 'frozen_crypt'
            ? 'FROZEN CRYPT OF'
            : theme === 'desert_tomb'
              ? 'TOMB OF'
              : theme === 'swamp_barrow'
                ? 'BARROW OF'
                : theme === 'volcanic_forge'
                  ? 'FORGE OF'
                  : theme === 'sunken_ruin'
                    ? 'SUNKEN RUINS OF'
                    : theme === 'fey_grove'
                      ? 'FEY HOLLOW OF'
                      : 'RUINS OF';

    dungeons.push({
      id: `dung_${d}`,
      name: `${titlePrefix} ${generatePlaceName(seed + d * 1291, phono, d + 40)}`.toUpperCase(),
      theme,
      x: wx,
      y: wy,
      floors: 2 + Math.floor(rng() * 4), // 2..5 floors
      danger,
      realmId: rId,
      seed: hash2D(seed ^ 0x55aa55aa, bestMx, bestMy),
    });
  }

  // Add castle dungeons under every castle settlement
  for (const s of settlements) {
    if (s.kind === 'castle' || s.kind === 'capital') {
      dungeons.push({
        id: `cdung_${s.id}`,
        name: `${s.name.toUpperCase()} DUNGEON`,
        theme: 'castle_dungeon',
        x: s.x + 2,
        y: s.y - 2,
        floors: 2 + (s.kind === 'capital' ? 1 : 0),
        danger: s.kind === 'capital' ? 5 : 4,
        realmId: s.realmId,
        seed: hash2D(s.seed, 99, 77),
      });
    }
  }

  onProgress?.(100, 'WORLD READY!');

  return {
    seed,
    worldName,
    sizeId,
    seaLevelPreset,
    widthTiles: spec.width,
    heightTiles: spec.height,
    sampleStep: step,
    mw,
    mh,
    seaLevel,
    landFraction,
    longestRiverTiles,
    elevation,
    moisture,
    temperature,
    riverFlow,
    roadMask,
    biome,
    realmGrid,
    realms,
    settlements,
    dungeons,
    startSettlementId: startSett.id,
    startX: startSett.x,
    startY: startSett.y,
  };
}

export function sampleMacroBilinear(
  macro: MacroWorldData,
  arr: Float32Array,
  wx: number,
  wy: number
): number {
  const fx = clamp(wx / macro.sampleStep - 0.5, 0, macro.mw - 1.001);
  const fy = clamp(wy / macro.sampleStep - 0.5, 0, macro.mh - 1.001);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(macro.mw - 1, x0 + 1);
  const y1 = Math.min(macro.mh - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const v00 = arr[y0 * macro.mw + x0]!;
  const v10 = arr[y0 * macro.mw + x1]!;
  const v01 = arr[y1 * macro.mw + x0]!;
  const v11 = arr[y1 * macro.mw + x1]!;
  const top = v00 + (v10 - v00) * tx;
  const bot = v01 + (v11 - v01) * tx;
  return top + (bot - top) * ty;
}

export function getMacroBiomeAt(macro: MacroWorldData, wx: number, wy: number): BiomeId {
  const mx = clamp(Math.floor(wx / macro.sampleStep), 0, macro.mw - 1);
  const my = clamp(Math.floor(wy / macro.sampleStep), 0, macro.mh - 1);
  const bIdx = macro.biome[my * macro.mw + mx] ?? 0;
  return BIOME_ORDER[bIdx] ?? 'plains';
}

export function getMacroRealmAt(macro: MacroWorldData, wx: number, wy: number): RealmInfo | null {
  const mx = clamp(Math.floor(wx / macro.sampleStep), 0, macro.mw - 1);
  const my = clamp(Math.floor(wy / macro.sampleStep), 0, macro.mh - 1);
  const rId = macro.realmGrid[my * macro.mw + mx] ?? -1;
  if (rId < 0) return null;
  return macro.realms[rId] ?? null;
}

export function hashCoordsCheck(seed: number, x: number, y: number): number {
  return hash2DFloat(seed, x, y);
}
