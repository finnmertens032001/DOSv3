/**
 * ============================================================================
 * CRYPT OF ECHOES III — NATURAL CAVES & TALL STONE WALL AUTOTILING
 * Cellular Automata + noise-warped tunnels, chambers, underground lakes,
 * chasms, stalagmites, crystals, glowing mushrooms, webs, bone piles, and
 * tall multi-tile jagged stone walls with south-facing vertical cliff faces.
 * ============================================================================
 */

import { GLYPH_TABLES } from './config';
import { fbm2D, hash2D, hash2DFloat, mulberry32 } from './prng';
import type { DungeonTheme, TileKind } from './types';
import { TILE_KIND_INDEX } from './chunkGen';

export interface StoneAutotileTheme {
  rockFg: number;
  rockBg: number;
  rimFg: number;
  cliffFg: number;
  cliffBg: number;
  floorFg: number;
  floorBg: number;
  waterCh: string;
  waterFg: number;
  waterBg: number;
}

export function getDungeonThemePalette(theme: DungeonTheme): StoneAutotileTheme {
  switch (theme) {
    case 'frozen_crypt':
      return {
        rockFg: 11,
        rockBg: 1,
        rimFg: 15,
        cliffFg: 3,
        cliffBg: 1,
        floorFg: 7,
        floorBg: 0,
        waterCh: '≈',
        waterFg: 15,
        waterBg: 3,
      };
    case 'desert_tomb':
      return {
        rockFg: 6,
        rockBg: 0,
        rimFg: 14,
        cliffFg: 6,
        cliffBg: 0,
        floorFg: 14,
        floorBg: 0,
        waterCh: '~',
        waterFg: 14,
        waterBg: 6,
      };
    case 'swamp_barrow':
      return {
        rockFg: 2,
        rockBg: 0,
        rimFg: 10,
        cliffFg: 8,
        cliffBg: 0,
        floorFg: 2,
        floorBg: 0,
        waterCh: '~',
        waterFg: 10,
        waterBg: 2,
      };
    case 'volcanic_forge':
      return {
        rockFg: 8,
        rockBg: 4,
        rimFg: 12,
        cliffFg: 4,
        cliffBg: 0,
        floorFg: 8,
        floorBg: 0,
        waterCh: '≈',
        waterFg: 14,
        waterBg: 4,
      };
    case 'sunken_ruin':
      return {
        rockFg: 3,
        rockBg: 1,
        rimFg: 11,
        cliffFg: 3,
        cliffBg: 0,
        floorFg: 3,
        floorBg: 0,
        waterCh: '≈',
        waterFg: 11,
        waterBg: 1,
      };
    case 'fey_grove':
      return {
        rockFg: 5,
        rockBg: 0,
        rimFg: 13,
        cliffFg: 2,
        cliffBg: 0,
        floorFg: 10,
        floorBg: 0,
        waterCh: '~',
        waterFg: 11,
        waterBg: 1,
      };
    default:
      return {
        rockFg: 7,
        rockBg: 8,
        rimFg: 15,
        cliffFg: 8,
        cliffBg: 0,
        floorFg: 8,
        floorBg: 0,
        waterCh: '≈',
        waterFg: 9,
        waterBg: 1,
      };
  }
}

/**
 * Applies tall rough stone wall autotiling to any grid where `isWall[idx]` is 1.
 * - Solid interior rock: stable hash mix of █ ▓ ▒
 * - Rim facing floor: lighter jagged top rim (▀ ▄ ▌ ▐ / \ ' `)
 * - South-facing cliff face (wall whose southern neighbor is floor): vertical cliff
 *   with ║ | ¦ ▌ ▐ ▄ ▀ in darker shade, plus irregular height look!
 */
export function applyTallStoneAutotiling(
  w: number,
  h: number,
  seed: number,
  isWall: Uint8Array,
  kind: Uint8Array,
  glyph: string[],
  fg: Uint8Array,
  bg: Uint8Array,
  walkable: Uint8Array,
  blocksSight: Uint8Array,
  theme: DungeonTheme
): void {
  const pal = getDungeonThemePalette(theme);
  const rockPool = GLYPH_TABLES.solidRockPool;
  const rimPool = GLYPH_TABLES.rimTopPool;
  const cliffPool = GLYPH_TABLES.southCliffPool;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (!isWall[idx]) continue;

      walkable[idx] = 0;
      blocksSight[idx] = 1;
      kind[idx] = TILE_KIND_INDEX['wall'];

      const th = hash2D(seed, x, y);
      const southOpen = y + 1 < h && !isWall[(y + 1) * w + x];
      const northOpen = y - 1 >= 0 && !isWall[(y - 1) * w + x];
      const westOpen = x - 1 >= 0 && !isWall[y * w + (x - 1)];
      const eastOpen = x + 1 < w && !isWall[y * w + (x + 1)];

      if (southOpen) {
        // South-facing vertical cliff face (darker, vertical striation glyphs + mossy ruin accents)
        const mossyRuins =
          (theme === 'swamp_barrow' || theme === 'fey_grove' || theme === 'ancient_ruin') &&
          th % 11 === 0;
        glyph[idx] = mossyRuins ? '♣' : cliffPool[th % cliffPool.length]!;
        fg[idx] = mossyRuins ? 2 : pal.cliffFg;
        bg[idx] = pal.cliffBg;
      } else if (northOpen || westOpen || eastOpen) {
        // Top/side jagged rim facing open space
        const isBoulderBulge = th % 19 === 0;
        glyph[idx] = isBoulderBulge ? (th % 2 === 0 ? 'O' : 'o') : rimPool[th % rimPool.length]!;
        fg[idx] = pal.rimFg;
        bg[idx] = pal.rockBg;
      } else {
        // Deep solid interior rock (stable per-tile texture)
        glyph[idx] = rockPool[th % rockPool.length]!;
        fg[idx] = pal.rockFg;
        bg[idx] = pal.rockBg;
      }

      // Tall cliff extension: if the tile 2 cells south is open and 1 cell south is wall,
      // occasionally draw upper cliff edge so walls read 2 tiles high
      if (!southOpen && y + 2 < h && !isWall[(y + 2) * w + x] && th % 3 !== 0) {
        glyph[idx] = '▄';
        fg[idx] = pal.rimFg;
        bg[idx] = pal.rockBg;
      }
    }
  }
}

export interface CaveGenResult {
  kind: Uint8Array;
  glyph: string[];
  fg: Uint8Array;
  bg: Uint8Array;
  walkable: Uint8Array;
  blocksSight: Uint8Array;
  isWall: Uint8Array;
  stairsUpX: number;
  stairsUpY: number;
  stairsDownX: number;
  stairsDownY: number;
  floorTiles: Array<{ x: number; y: number }>;
}

export function generateCaveFloorLayout(
  w: number,
  h: number,
  seed: number,
  theme: DungeonTheme,
  hasStairsDown: boolean
): CaveGenResult {
  const N = w * h;
  const rng = mulberry32(seed);
  const pal = getDungeonThemePalette(theme);

  const isWall = new Uint8Array(N).fill(1);
  const kind = new Uint8Array(N);
  const glyph = new Array<string>(N).fill(' ');
  const fg = new Uint8Array(N);
  const bg = new Uint8Array(N);
  const walkable = new Uint8Array(N);
  const blocksSight = new Uint8Array(N);

  // 1. Seed CA + noise-warped tunnels
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const warp = fbm2D(seed ^ 0x1111, x * 0.08, y * 0.08, 3);
      const ridge = Math.abs(fbm2D(seed ^ 0x2222, x * 0.06, y * 0.06, 2) - 0.5);
      const open = rng() < 0.44 || (warp > 0.54 && ridge < 0.14);
      isWall[y * w + x] = open ? 0 : 1;
    }
  }

  // 2. Cellular automata smoothing (4 passes)
  const next = new Uint8Array(N);
  for (let pass = 0; pass < 4; pass++) {
    next.set(isWall);
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        let walls = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            walls += isWall[(y + dy) * w + (x + dx)]!;
          }
        }
        next[y * w + x] = walls >= 5 ? 1 : 0;
      }
    }
    isWall.set(next);
  }

  // 3. Carve guaranteed winding tunnel backbone so cave is connected & navigable
  let tx = 8;
  let ty = Math.floor(h / 2);
  for (let step = 0; step < 90; step++) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (Math.hypot(dx, dy) <= 2.1) {
          const nx = Math.max(3, Math.min(w - 4, tx + dx));
          const ny = Math.max(3, Math.min(h - 4, ty + dy));
          isWall[ny * w + nx] = 0;
        }
      }
    }
    tx = Math.max(5, Math.min(w - 6, tx + (rng() < 0.65 ? 1 : rng() < 0.5 ? -1 : 0)));
    ty = Math.max(5, Math.min(h - 6, ty + Math.floor((rng() - 0.5) * 3)));
  }

  // 4. Flood fill from largest open region to keep only 1 connected cavern
  const visited = new Uint8Array(N);
  let bestRegion: number[] = [];
  for (let i = 0; i < N; i++) {
    if (isWall[i] || visited[i]) continue;
    const region: number[] = [];
    const stack = [i];
    visited[i] = 1;
    while (stack.length > 0) {
      const curr = stack.pop()!;
      region.push(curr);
      const cx = curr % w;
      const cy = Math.floor(curr / w);
      const nbs = [curr - 1, curr + 1, curr - w, curr + w];
      for (const n of nbs) {
        const nx = n % w;
        const ny = Math.floor(n / w);
        if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) continue;
        if (!isWall[n] && !visited[n]) {
          visited[n] = 1;
          stack.push(n);
        }
      }
    }
    if (region.length > bestRegion.length) bestRegion = region;
  }

  isWall.fill(1);
  for (const idx of bestRegion) isWall[idx] = 0;

  // 5. Fill floor tiles, lakes/lava, chasms, stalagmites, crystals, mushrooms, webs, bones
  const floorTiles: Array<{ x: number; y: number }> = [];
  for (const idx of bestRegion) {
    const x = idx % w;
    const y = Math.floor(idx / w);
    floorTiles.push({ x, y });

    const hFloat = hash2DFloat(seed ^ 0x3333, x, y);
    const lakeNoise = fbm2D(seed ^ 0x4444, x * 0.11, y * 0.11, 2);

    let tKind: TileKind = 'floor_stone';
    let ch = hFloat < 0.35 ? ',' : hFloat < 0.7 ? '.' : ' ';
    let fgCol = pal.floorFg;
    let bgCol = pal.floorBg;
    let walk = 1;
    let block = 0;

    if (lakeNoise > 0.72) {
      tKind = theme === 'volcanic_forge' ? 'lava' : 'water';
      ch = pal.waterCh;
      fgCol = pal.waterFg;
      bgCol = pal.waterBg;
      walk = 0;
    } else if (hasStairsDown && lakeNoise < 0.24 && hFloat < 0.45) {
      tKind = 'chasm';
      ch = '░';
      fgCol = 8;
      bgCol = 0;
      walk = 1; // stepping onto chasm falls to next floor!
    } else if (hFloat > 0.982) {
      tKind = 'crystal';
      ch = '♦';
      fgCol = (x + y) % 2 === 0 ? 11 : 13;
      walk = 0;
    } else if (hFloat > 0.968) {
      tKind = 'mushroom_glow';
      ch = '♣';
      fgCol = 11;
      walk = 1;
    } else if (hFloat > 0.955) {
      tKind = 'boulder';
      ch = 'o';
      fgCol = 7;
      walk = 0;
    } else if (hFloat > 0.944) {
      tKind = 'bones';
      ch = '%';
      fgCol = 7;
      walk = 1;
    } else if (hFloat > 0.934) {
      tKind = 'web';
      ch = '┼';
      fgCol = 7;
      walk = 1;
    }

    kind[idx] = TILE_KIND_INDEX[tKind];
    glyph[idx] = ch;
    fg[idx] = fgCol;
    bg[idx] = bgCol;
    walkable[idx] = walk;
    blocksSight[idx] = block;
  }

  // 6. Place stairs up & stairs down at far ends of region
  const start = floorTiles[Math.min(floorTiles.length - 1, 4)] ?? { x: 8, y: Math.floor(h / 2) };
  let far = start;
  let maxD = -1;
  for (const ft of floorTiles) {
    const d = Math.hypot(ft.x - start.x, ft.y - start.y);
    if (d > maxD && walkable[ft.y * w + ft.x]) {
      maxD = d;
      far = ft;
    }
  }

  const upIdx = start.y * w + start.x;
  kind[upIdx] = TILE_KIND_INDEX['stairs_up'];
  glyph[upIdx] = GLYPH_TABLES.stairsUp;
  fg[upIdx] = 15;
  bg[upIdx] = 0;
  walkable[upIdx] = 1;

  if (hasStairsDown) {
    const downIdx = far.y * w + far.x;
    kind[downIdx] = TILE_KIND_INDEX['stairs_down'];
    glyph[downIdx] = GLYPH_TABLES.stairsDown;
    fg[downIdx] = 14;
    bg[downIdx] = 0;
    walkable[downIdx] = 1;
  }

  // 7. Apply tall rough stone wall autotiling
  applyTallStoneAutotiling(w, h, seed, isWall, kind, glyph, fg, bg, walkable, blocksSight, theme);

  return {
    kind,
    glyph,
    fg,
    bg,
    walkable,
    blocksSight,
    isWall,
    stairsUpX: start.x,
    stairsUpY: start.y,
    stairsDownX: far.x,
    stairsDownY: far.y,
    floorTiles,
  };
}
