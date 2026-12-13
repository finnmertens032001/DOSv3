/**
 * ============================================================================
 * CRYPT OF ECHOES III — BUILDING INTERIORS & BSP ROOM GENERATOR
 * Generates walkable building layouts (houses, inns, shops, smithies,
 * alchemists, temples, guilds, barns, warehouses, castle keeps) with
 * CP437 furniture, windows, hearths, and doors.
 * ============================================================================
 */

import { GLYPH_TABLES } from './config';
import { hash2D, mulberry32 } from './prng';
import type { BuildingFootprint, TileKind } from './types';

export interface InteriorCell {
  kind: TileKind;
  glyph: string;
  fg: number;
  bg: number;
  walkable: boolean;
  blocksSight: boolean;
}

export interface GeneratedBuilding {
  footprint: BuildingFootprint;
  cells: InteriorCell[]; // w * h
}

function makeFloor(kind: TileKind = 'floor_wood', fg = 6, bg = 0): InteriorCell {
  return {
    kind,
    glyph: kind === 'carpet' ? '░' : kind === 'floor_stone' ? '.' : '·',
    fg: kind === 'carpet' ? 4 : kind === 'floor_stone' ? 8 : fg,
    bg,
    walkable: true,
    blocksSight: false,
  };
}

function makeWall(stone = false): InteriorCell {
  return {
    kind: 'wall',
    glyph: stone ? 'X' : '#',
    fg: stone ? 7 : 6,
    bg: 0,
    walkable: false,
    blocksSight: true,
  };
}

function makeWindow(): InteriorCell {
  return {
    kind: 'window',
    glyph: GLYPH_TABLES.furniture.window,
    fg: 11,
    bg: 0,
    walkable: false,
    blocksSight: false,
  };
}

function makeDoor(): InteriorCell {
  return {
    kind: 'door_closed',
    glyph: GLYPH_TABLES.doorClosed,
    fg: 14,
    bg: 0,
    walkable: true,
    blocksSight: true,
  };
}

function makeFurn(kind: TileKind, glyph: string, fg: number, walkable = false): InteriorCell {
  return {
    kind,
    glyph,
    fg,
    bg: 0,
    walkable,
    blocksSight: false,
  };
}

export function generateBuildingInterior(
  seed: number,
  kind: BuildingFootprint['kind'],
  name: string,
  x0: number,
  y0: number,
  w: number,
  h: number,
  doorSide: 'south' | 'north' | 'west' | 'east'
): GeneratedBuilding {
  const rng = mulberry32(hash2D(seed, x0, y0));
  const stoneWall = kind === 'keep' || kind === 'temple' || kind === 'smithy' || kind === 'guild';
  const cells = new Array<InteriorCell>(w * h);

  const set = (lx: number, ly: number, cell: InteriorCell) => {
    if (lx < 0 || lx >= w || ly < 0 || ly >= h) return;
    cells[ly * w + lx] = cell;
  };
  const get = (lx: number, ly: number): InteriorCell => cells[ly * w + lx]!;

  for (let ly = 0; ly < h; ly++) {
    for (let lx = 0; lx < w; lx++) {
      const border = lx === 0 || lx === w - 1 || ly === 0 || ly === h - 1;
      if (border) {
        const isCorner = (lx === 0 || lx === w - 1) && (ly === 0 || ly === h - 1);
        const winSpot = !isCorner && ((lx + ly) % 3 === 1) && rng() < 0.45 && kind !== 'barn';
        set(lx, ly, winSpot ? makeWindow() : makeWall(stoneWall));
      } else {
        set(
          lx,
          ly,
          makeFloor(stoneWall ? 'floor_stone' : 'floor_wood', stoneWall ? 8 : 6, 0)
        );
      }
    }
  }

  // Place outer entrance door
  let doorLx = Math.floor(w / 2);
  let doorLy = h - 1;
  if (doorSide === 'north') {
    doorLx = Math.floor(w / 2);
    doorLy = 0;
  } else if (doorSide === 'west') {
    doorLx = 0;
    doorLy = Math.floor(h / 2);
  } else if (doorSide === 'east') {
    doorLx = w - 1;
    doorLy = Math.floor(h / 2);
  }
  set(doorLx, doorLy, makeDoor());

  // Keep entry tile inside clear
  const entryInX = Math.max(1, Math.min(w - 2, doorLx + (doorSide === 'west' ? 1 : doorSide === 'east' ? -1 : 0)));
  const entryInY = Math.max(1, Math.min(h - 2, doorLy + (doorSide === 'north' ? 1 : doorSide === 'south' ? -1 : 0)));

  // BSP room split for larger houses, inns, keeps
  if (w >= 9 && h >= 7 && (kind === 'house' || kind === 'inn' || kind === 'keep')) {
    const splitVert = w >= h + 2 || (w >= 9 && rng() < 0.55);
    if (splitVert) {
      const sx = Math.max(3, Math.min(w - 4, Math.floor(w / 2) + (rng() < 0.5 ? 0 : 1)));
      if (sx !== doorLx) {
        const passY = Math.max(2, Math.min(h - 3, Math.floor(h / 2)));
        for (let ly = 1; ly < h - 1; ly++) {
          set(sx, ly, ly === passY ? makeDoor() : makeWall(stoneWall));
        }
      }
    } else {
      const sy = Math.max(3, Math.min(h - 4, Math.floor(h / 2)));
      if (sy !== doorLy) {
        const passX = Math.max(2, Math.min(w - 3, Math.floor(w / 2)));
        for (let lx = 1; lx < w - 1; lx++) {
          set(lx, sy, lx === passX ? makeDoor() : makeWall(stoneWall));
        }
      }
    }
  }

  const canPlace = (lx: number, ly: number): boolean => {
    if (lx <= 1 || lx >= w - 2 || ly <= 1 || ly >= h - 2) return false;
    if (lx === entryInX && ly === entryInY) return false;
    const c = get(lx, ly);
    return c.walkable && c.kind !== 'door_closed';
  };

  const f = GLYPH_TABLES.furniture;

  // Carpet in center of noble/inn/temple/keep
  if ((kind === 'keep' || kind === 'temple' || kind === 'inn') && w >= 7 && h >= 7) {
    for (let ly = 2; ly < h - 2; ly++) {
      for (let lx = 2; lx < w - 2; lx++) {
        if (get(lx, ly).kind.startsWith('floor')) {
          set(lx, ly, makeFloor('carpet', 4, 0));
        }
      }
    }
  }

  // Place role-specific furniture
  if (kind === 'house') {
    if (canPlace(2, 2)) set(2, 2, makeFurn('bed', f.bed, 12, true));
    if (canPlace(w - 3, 2)) set(w - 3, 2, makeFurn('hearth', f.hearth, 12, false));
    if (canPlace(Math.floor(w / 2), Math.floor(h / 2))) {
      set(Math.floor(w / 2), Math.floor(h / 2), makeFurn('table', f.table, 6, false));
    }
    if (canPlace(Math.floor(w / 2) - 1, Math.floor(h / 2))) {
      set(Math.floor(w / 2) - 1, Math.floor(h / 2), makeFurn('chair', f.chair, 6, true));
    }
    if (canPlace(2, h - 3)) set(2, h - 3, makeFurn('chest_closed', GLYPH_TABLES.chestClosed, 14, false));
    if (canPlace(w - 3, h - 3)) set(w - 3, h - 3, makeFurn('shelf', f.shelf, 6, false));
  } else if (kind === 'inn') {
    if (canPlace(2, 2)) set(2, 2, makeFurn('hearth', f.hearth, 12, false));
    if (canPlace(3, 2)) set(3, 2, makeFurn('cauldron', f.cauldron, 7, false));
    for (let lx = 2; lx < Math.min(w - 2, 6); lx++) {
      if (canPlace(lx, 3)) set(lx, 3, makeFurn('counter', f.counter, 6, false));
    }
    if (canPlace(w - 3, 2)) set(w - 3, 2, makeFurn('bed', f.bed, 12, true));
    if (canPlace(w - 3, 4)) set(w - 3, 4, makeFurn('bed', f.bed, 12, true));
    if (canPlace(w - 3, h - 3)) set(w - 3, h - 3, makeFurn('barrel', f.barrel, 6, false));
    if (canPlace(3, h - 3)) set(3, h - 3, makeFurn('table', f.table, 6, false));
    if (canPlace(2, h - 3)) set(2, h - 3, makeFurn('chair', f.chair, 6, true));
  } else if (kind === 'shop') {
    for (let lx = 2; lx < w - 2; lx++) {
      if (lx !== entryInX && canPlace(lx, 2)) set(lx, 2, makeFurn('shelf', f.shelf, 14, false));
    }
    for (let lx = 2; lx < w - 3; lx++) {
      if (canPlace(lx, 3)) set(lx, 3, makeFurn('counter', f.counter, 6, false));
    }
    if (canPlace(2, h - 3)) set(2, h - 3, makeFurn('crate', f.crate, 6, false));
    if (canPlace(w - 3, h - 3)) set(w - 3, h - 3, makeFurn('barrel', f.barrel, 6, false));
  } else if (kind === 'smithy') {
    if (canPlace(2, 2)) set(2, 2, makeFurn('hearth', f.hearth, 12, false));
    if (canPlace(4, 2)) set(4, 2, makeFurn('anvil', f.anvil, 7, false));
    if (canPlace(w - 3, 2)) set(w - 3, 2, makeFurn('crate', f.crate, 8, false));
    if (canPlace(2, h - 3)) set(2, h - 3, makeFurn('barrel', f.barrel, 3, false));
  } else if (kind === 'alchemist') {
    if (canPlace(2, 2)) set(2, 2, makeFurn('cauldron', f.cauldron, 10, false));
    if (canPlace(w - 3, 2)) set(w - 3, 2, makeFurn('shelf', f.shelf, 13, false));
    if (canPlace(w - 3, h - 3)) set(w - 3, h - 3, makeFurn('plant', f.plant, 10, false));
    if (canPlace(2, h - 3)) set(2, h - 3, makeFurn('table', f.table, 6, false));
  } else if (kind === 'temple') {
    if (canPlace(Math.floor(w / 2), 2)) set(Math.floor(w / 2), 2, makeFurn('altar', f.altar, 15, false));
    if (canPlace(2, 2)) set(2, 2, makeFurn('plant', f.plant, 10, false));
    if (canPlace(w - 3, 2)) set(w - 3, 2, makeFurn('plant', f.plant, 10, false));
    for (let ly = 4; ly < h - 2; ly += 2) {
      if (canPlace(2, ly)) set(2, ly, makeFurn('chair', f.chair, 6, true));
      if (canPlace(w - 3, ly)) set(w - 3, ly, makeFurn('chair', f.chair, 6, true));
    }
  } else if (kind === 'guild') {
    if (canPlace(2, 2)) set(2, 2, makeFurn('board', f.board, 14, false));
    if (canPlace(Math.floor(w / 2), Math.floor(h / 2))) {
      set(Math.floor(w / 2), Math.floor(h / 2), makeFurn('table', f.table, 6, false));
    }
    if (canPlace(w - 3, 2)) set(w - 3, 2, makeFurn('shelf', f.shelf, 6, false));
  } else if (kind === 'keep') {
    // Throne room + long banquet table + barred dungeon cell + treasury
    if (canPlace(Math.floor(w / 2), 2)) set(Math.floor(w / 2), 2, makeFurn('chair', f.chair, 14, true));
    if (canPlace(2, 2)) set(2, 2, makeFurn('chest_closed', GLYPH_TABLES.chestClosed, 14, false));
    if (canPlace(w - 3, 2)) set(w - 3, 2, makeFurn('shelf', f.shelf, 11, false));
    if (canPlace(2, h - 3)) set(2, h - 3, makeFurn('table', f.table, 6, false));
    if (canPlace(3, h - 3)) set(3, h - 3, makeFurn('table', f.table, 6, false));
    if (canPlace(w - 3, h - 3)) set(w - 3, h - 3, makeFurn('hearth', f.hearth, 12, false));
    if (w >= 10 && h >= 10) {
      if (canPlace(w - 4, h - 4)) set(w - 4, h - 4, makeFurn('bars', '╪', 8, false));
      if (canPlace(w - 3, h - 4)) set(w - 3, h - 4, makeFurn('bars', '╪', 8, false));
    }
  } else {
    if (canPlace(2, 2)) set(2, 2, makeFurn('crate', f.crate, 6, false));
    if (canPlace(w - 3, 2)) set(w - 3, 2, makeFurn('barrel', f.barrel, 6, false));
  }

  const roofChar = kind === 'keep' || kind === 'temple' ? '^' : 'X';
  const roofFg = kind === 'keep' ? 7 : kind === 'temple' ? 14 : 6;
  const roofBg = 0;

  return {
    footprint: {
      id: `bld_${x0}_${y0}`,
      kind,
      name,
      x0,
      y0,
      w,
      h,
      doorX: x0 + doorLx,
      doorY: y0 + doorLy,
      roofChar,
      roofFg,
      roofBg,
    },
    cells,
  };
}
