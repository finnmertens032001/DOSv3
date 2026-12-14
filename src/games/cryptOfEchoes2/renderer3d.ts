import type { CellColor } from '../../engine/grid';
import { CharGrid } from '../../engine/grid';
import { GLYPH_PALETTE } from './config';
import {
  MAP_THEMES,
  SKILLS,
  TOWN_MAP_HEIGHT,
  TOWN_MAP_ROWS,
  TOWN_MAP_WIDTH,
  TOWN_NPCS,
  getTownBuildingAt,
  type MapVisualTheme,
  type WallPropKind,
} from './data';
import { DX, DY, type CryptOfEchoes2Core } from './engine';
import type { FloorState, MonsterInstance } from './mapGen';

/**
 * ============================================================================
 * CRYPT OF ECHOES II: THE DEEP — 3D ASCII PERSPECTIVE RENDERER
 * Tile-accurate 6-depth visibility caster (left, centre, right lanes) for
 * Dungeon Corridors/Rooms and Walkable Emberfall Town.
 * Zero ░▒▓ shade characters, zero solid █ wall slabs, cached patterns & sprites.
 * ============================================================================
 */

export const VP_X = 1;
export const VP_Y = 1;
export const VP_W = 42;
export const VP_H = 22;

const VIEW_W = VP_W - 2; // 40 cols (0..39)
const VIEW_H = VP_H - 2; // 20 rows (0..19)
export const MAX_VIEW_DEPTH = 6;

export const DEPTH_RECTS: ReadonlyArray<{ x0: number; y0: number; x1: number; y1: number }> = [
  { x0: 0, y0: 0, x1: 39, y1: 19 }, // depth 0: player cell
  { x0: 4, y0: 2, x1: 35, y1: 17 }, // depth 1
  { x0: 8, y0: 4, x1: 31, y1: 15 }, // depth 2
  { x0: 12, y0: 6, x1: 27, y1: 13 }, // depth 3
  { x0: 15, y0: 7, x1: 24, y1: 12 }, // depth 4
  { x0: 17, y0: 8, x1: 22, y1: 11 }, // depth 5
  { x0: 19, y0: 9, x1: 20, y1: 10 }, // depth 6 (far horizon)
];

const SIDE_LANE_CENTER_X: readonly number[] = [0, 2, 5, 8, 11, 14, 16];

export interface ViewportMetrics {
  vpX: number;
  vpY: number;
  vpW: number;
  vpH: number;
  viewW: number;
  viewH: number;
  depthRects: ReadonlyArray<{ x0: number; y0: number; x1: number; y1: number }>;
  sideLaneCenterX: readonly number[];
}

export const LARGE_VIEWPORT: ViewportMetrics = {
  vpX: 1,
  vpY: 1,
  vpW: 42,
  vpH: 22,
  viewW: 40,
  viewH: 20,
  depthRects: DEPTH_RECTS,
  sideLaneCenterX: [0, 2, 5, 8, 11, 14, 16],
};

export const SMALL_VIEWPORT: ViewportMetrics = {
  vpX: 50,
  vpY: 1,
  vpW: 29,
  vpH: 10,
  viewW: 27,
  viewH: 8,
  depthRects: [
    { x0: 0, y0: 0, x1: 26, y1: 7 }, // depth 0: player cell
    { x0: 3, y0: 1, x1: 23, y1: 6 }, // depth 1
    { x0: 6, y0: 2, x1: 20, y1: 5 }, // depth 2
    { x0: 9, y0: 3, x1: 17, y1: 4 }, // depth 3
    { x0: 11, y0: 3, x1: 15, y1: 4 }, // depth 4
    { x0: 12, y0: 3, x1: 14, y1: 4 }, // depth 5
    { x0: 13, y0: 3, x1: 13, y1: 4 }, // depth 6
  ],
  sideLaneCenterX: [0, 1, 3, 5, 7, 9, 10],
};

interface ThemeStripCache {
  nearRows: string[];
  midRows: string[];
}

const themeCache = new Map<string, ThemeStripCache>();

function getThemeStrips(theme: MapVisualTheme): ThemeStripCache {
  const existing = themeCache.get(theme.id);
  if (existing) return existing;

  const tileRow = (src: string, len: number): string => {
    let out = '';
    while (out.length < len) out += src;
    return out.slice(0, len);
  };

  const nearRows = theme.nearPattern.map((p) => tileRow(p, VIEW_W));
  const midRows = theme.midPattern.map((p) => tileRow(p, VIEW_W));
  const built = { nearRows, midRows };
  themeCache.set(theme.id, built);
  return built;
}

function cellHash(seed: number, x: number, y: number, d: number): number {
  let h = (seed ^ (x * 73856093) ^ (y * 19349663) ^ (d * 83492791)) >>> 0;
  h = ((h >>> 16) ^ h) * 0x45d9f3b;
  h = ((h >>> 16) ^ h) * 0x45d9f3b;
  return (h >>> 16) ^ h;
}

function tileAt(fl: FloorState, x: number, y: number): string {
  if (y < 0 || y >= fl.height || x < 0 || x >= fl.width) return '#';
  return fl.tiles[y]![x]!;
}

function isBlockingTile(ch: string): boolean {
  return ch === '#' || ch === 'D' || ch === '+';
}

function asciiBar(cur: number, max: number, width: number): string {
  const ratio = max > 0 ? Math.max(0, Math.min(1, cur / max)) : 0;
  const filled = Math.round(ratio * width);
  return '[' + '#'.repeat(filled) + '-'.repeat(width - filled) + ']';
}

export function renderPortalOverlay(grid: CharGrid, vp: ViewportMetrics = LARGE_VIEWPORT): void {
  const vx = vp.vpX + 1;
  const vy = vp.vpY + 1;
  const vw = vp.viewW;
  const vh = vp.viewH;
  if (vh >= 12) {
    grid.textCentered(vy + 6, '  *   *   *   *   *  ', GLYPH_PALETTE.stairs, vx, vw);
    grid.textCentered(vy + 8, 'OPENING TOWN PORTAL', GLYPH_PALETTE.uiTitle, vx, vw);
    grid.textCentered(vy + 10, 'RETURNING TO EMBERFALL...', GLYPH_PALETTE.item, vx, vw);
    grid.textCentered(vy + 12, '  *   *   *   *   *  ', GLYPH_PALETTE.stairs, vx, vw);
  } else {
    grid.textCentered(vy + 2, 'OPENING PORTAL', GLYPH_PALETTE.uiTitle, vx, vw);
    grid.textCentered(vy + 4, 'TO EMBERFALL...', GLYPH_PALETTE.item, vx, vw);
  }
}

interface DepthSliceSample {
  d: number;
  cx: number;
  cy: number;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  centerTile: string;
  leftTile: string;
  rightTile: string;
  left2Tile: string;
  right2Tile: string;
}

export function renderFirstPerson3D(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  fl: FloorState,
  vp: ViewportMetrics = LARGE_VIEWPORT
): void {
  const vx = vp.vpX + 1;
  const vy = vp.vpY + 1;
  const VIEW_W = vp.viewW;
  const VIEW_H = vp.viewH;
  const DEPTH_RECTS = vp.depthRects;
  const SIDE_LANE_CENTER_X = vp.sideLaneCenterX;

  let panX = 0;
  let bobY = 0;
  if (core.transition.active) {
    const t = 1 - core.transition.progress;
    if (core.transition.kind === 'turnLeft') panX = Math.round(t * 4);
    else if (core.transition.kind === 'turnRight') panX = -Math.round(t * 4);
    else if (core.transition.kind === 'strafeLeft') panX = Math.round(t * 2);
    else if (core.transition.kind === 'strafeRight') panX = -Math.round(t * 2);
    else if (core.transition.kind === 'forward' || core.transition.kind === 'back') {
      bobY = Math.round(Math.sin(core.transition.progress * Math.PI));
    }
  }

  const putVP = (lx: number, ly: number, ch: string, col: CellColor): void => {
    const px = lx + panX;
    const py = ly + bobY;
    if (px < 0 || px >= VIEW_W || py < 0 || py >= VIEW_H) return;
    grid.put(vx + px, vy + py, ch, col);
  };

  const textVP = (lx: number, ly: number, str: string, col: CellColor): void => {
    for (let i = 0; i < str.length; i++) {
      putVP(lx + i, ly, str[i]!, col);
    }
  };

  const theme = MAP_THEMES[core.currentMapConfig.id] ?? MAP_THEMES.dungeon!;
  const strips = getThemeStrips(theme);

  const f = core.playerPos.facing;
  const fx = DX[f]!;
  const fy = DY[f]!;
  const lxDir = DX[(f + 3) % 4]!;
  const lyDir = DY[(f + 3) % 4]!;
  const rxDir = DX[(f + 1) % 4]!;
  const ryDir = DY[(f + 1) % 4]!;

  // 1. Sample real map tiles along depth d = 0..6 (left2, left, center, right, right2)
  const samples: DepthSliceSample[] = [];
  let maxDepth = MAX_VIEW_DEPTH;
  let hitFrontWall = false;

  for (let d = 0; d <= MAX_VIEW_DEPTH; d++) {
    const cx = core.playerPos.x + fx * d;
    const cy = core.playerPos.y + fy * d;
    const lx = cx + lxDir;
    const ly = cy + lyDir;
    const rx = cx + rxDir;
    const ry = cy + ryDir;
    const centerTile = tileAt(fl, cx, cy);
    samples.push({
      d,
      cx,
      cy,
      lx,
      ly,
      rx,
      ry,
      centerTile,
      leftTile: tileAt(fl, lx, ly),
      rightTile: tileAt(fl, rx, ry),
      left2Tile: tileAt(fl, lx + lxDir, ly + lyDir),
      right2Tile: tileAt(fl, rx + rxDir, ry + ryDir),
    });
    if (d >= 1 && isBlockingTile(centerTile)) {
      maxDepth = d;
      hitFrontWall = true;
      break;
    }
  }

  // 2. Full-width floor & ceiling perspective backdrop (continues through open rooms & gaps)
  for (let d = 0; d < MAX_VIEW_DEPTH; d++) {
    const o = DEPTH_RECTS[d]!;
    const inn = DEPTH_RECTS[d + 1]!;
    const ceilY = Math.floor((o.y0 + inn.y0) / 2);
    const floorSeamY = inn.y1;

    // Continuous ceiling beam ticks across entire width
    for (let x = 1; x < VIEW_W - 1; x += d <= 1 ? 6 : 4) {
      putVP(x, ceilY, '-', theme.ceilingColor);
    }
    const beamStr = theme.ceilingBeam;
    if (d <= 4 && inn.x1 - inn.x0 + 1 >= beamStr.length) {
      textVP(
        Math.floor((inn.x0 + inn.x1 - beamStr.length) / 2),
        ceilY,
        beamStr,
        theme.ceilingColor
      );
    }

    // Continuous floor perspective lines across entire width
    for (let x = 0; x < VIEW_W; x++) {
      if (d <= 3 && (x + d) % 3 === 0) {
        putVP(x, floorSeamY + 1, theme.floorGlyph, theme.floorColor);
      } else if (x % 4 === 0) {
        putVP(x, o.y1, '.', theme.floorColor);
      }
    }
  }

  // Far horizon dots when full 6-tile center ray stays open
  if (!hitFrontWall) {
    const far = DEPTH_RECTS[MAX_VIEW_DEPTH]!;
    for (let x = far.x0 - 4; x <= far.x1 + 4; x += 2) {
      putVP(x, far.y0, '.', theme.floorColor);
      putVP(x, far.y1, '.', theme.floorColor);
    }
  }

  const pickWallGlyph = (d: number, x: number, y: number): string => {
    if (d <= 1) {
      const row = strips.nearRows[y % strips.nearRows.length]!;
      return row[x % row.length]!;
    }
    if (d === 2) {
      const row = strips.midRows[y % strips.midRows.length]!;
      return row[x % row.length]!;
    }
    if (d <= 4) {
      return (x + y) % 2 === 0 ? theme.farGlyph : '-';
    }
    return ':';
  };

  const wallColors: CellColor[] = [
    theme.wallColorNear,
    theme.wallColorNear,
    theme.wallColorMid,
    theme.wallColorFar,
    theme.wallColorFar,
    theme.wallColorFar,
    theme.wallColorFar,
  ];
  const torchTick = Math.floor(core.clock * 6) % 2;

  const drawFrontRect = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    d: number,
    leftCorner: boolean,
    rightCorner: boolean,
    wallCol: CellColor,
    clipMinX = 0,
    clipMaxX = VIEW_W - 1
  ): void => {
    const cx0 = Math.max(0, clipMinX, x0);
    const cx1 = Math.min(VIEW_W - 1, clipMaxX, x1);
    if (cx0 > cx1) return;
    for (let y = y0; y <= y1; y++) {
      for (let x = cx0; x <= cx1; x++) {
        const isL = leftCorner && x === x0;
        const isR = rightCorner && x === x1;
        const isTop = y === y0;
        const isBot = y === y1;
        const ch = isL || isR ? '|' : isTop ? '_' : isBot ? '-' : pickWallGlyph(d, x, y);
        const col = isL || isR || isTop || isBot ? theme.trimColor : wallCol;
        putVP(x, y, ch, col);
      }
    }
  };

  // Precompute whether left/right lanes are visible past d=0 (doorway frames clip at d=1 x0/x1)
  const d0LeftBlocked = isBlockingTile(samples[0]!.leftTile);
  const d0RightBlocked = isBlockingTile(samples[0]!.rightTile);
  const minVisibleLeftX = d0LeftBlocked ? DEPTH_RECTS[1]!.x0 : 0;
  const maxVisibleRightX = d0RightBlocked ? DEPTH_RECTS[1]!.x1 : VIEW_W - 1;

  const leftLaneVisible: boolean[] = [true, true];
  const rightLaneVisible: boolean[] = [true, true];
  for (let d = 2; d < samples.length; d++) {
    leftLaneVisible[d] =
      Boolean(leftLaneVisible[d - 1]) && !isBlockingTile(samples[d - 1]!.leftTile);
    rightLaneVisible[d] =
      Boolean(rightLaneVisible[d - 1]) && !isBlockingTile(samples[d - 1]!.rightTile);
  }

  // 3. Painter's order: farthest visible depth -> depth 0
  for (let d = maxDepth; d >= 0; d--) {
    const s = samples[d]!;
    const outer = DEPTH_RECTS[d]!;
    const inner = DEPTH_RECTS[Math.min(MAX_VIEW_DEPTH, d + 1)]!;
    const wallCol = wallColors[d]!;
    const prevSample = d > 0 ? samples[d - 1]! : null;
    const faceW = outer.x1 - outer.x0 + 1;

    // 3A. Front-facing wall plane at depth d >= 1 (left extension, right extension, and center)
    if (d >= 1) {
      const centerBlocked = isBlockingTile(s.centerTile);
      const leftBlocked = isBlockingTile(s.leftTile);
      const rightBlocked = isBlockingTile(s.rightTile);

      // Far-left wide-room extension (left2 at d >= 2 when left lane open)
      if (d >= 2 && leftLaneVisible[d] && !leftBlocked && isBlockingTile(s.left2Tile)) {
        const lx0 = outer.x0 - faceW * 2;
        const lx1 = outer.x0 - faceW - 1;
        if (lx1 >= minVisibleLeftX) {
          drawFrontRect(lx0, outer.y0, lx1, outer.y1, d, false, true, wallCol, minVisibleLeftX, VIEW_W - 1);
        }
      }
      // Left front wall face (e.g. room far wall or corridor shoulder narrowing ahead)
      if (leftBlocked && leftLaneVisible[d]) {
        const lx0 = outer.x0 - faceW;
        const lx1 = outer.x0 - 1;
        const rightShoulderCorner = !centerBlocked;
        const leftOuterCorner = !isBlockingTile(s.left2Tile);
        drawFrontRect(
          lx0,
          outer.y0,
          lx1,
          outer.y1,
          d,
          leftOuterCorner,
          rightShoulderCorner,
          wallCol,
          minVisibleLeftX,
          VIEW_W - 1
        );
        if ((s.leftTile === '+' || s.leftTile === 'D') && lx1 - Math.max(minVisibleLeftX, lx0) >= 4) {
          drawDungeonDoor(
            putVP,
            textVP,
            { x0: Math.max(minVisibleLeftX, lx0), y0: outer.y0, x1: lx1, y1: outer.y1 },
            s.leftTile,
            d,
            core.floorHasKey,
            theme
          );
        }
      }

      // Far-right wide-room extension (right2 at d >= 2 when right lane open)
      if (d >= 2 && rightLaneVisible[d] && !rightBlocked && isBlockingTile(s.right2Tile)) {
        const rx0 = outer.x1 + faceW + 1;
        const rx1 = outer.x1 + faceW * 2;
        if (rx0 <= maxVisibleRightX) {
          drawFrontRect(rx0, outer.y0, rx1, outer.y1, d, true, false, wallCol, 0, maxVisibleRightX);
        }
      }
      // Right front wall face
      if (rightBlocked && rightLaneVisible[d]) {
        const rx0 = outer.x1 + 1;
        const rx1 = outer.x1 + faceW;
        const leftShoulderCorner = !centerBlocked;
        const rightOuterCorner = !isBlockingTile(s.right2Tile);
        drawFrontRect(
          rx0,
          outer.y0,
          rx1,
          outer.y1,
          d,
          leftShoulderCorner,
          rightOuterCorner,
          wallCol,
          0,
          maxVisibleRightX
        );
        if ((s.rightTile === '+' || s.rightTile === 'D') && Math.min(maxVisibleRightX, rx1) - rx0 >= 4) {
          drawDungeonDoor(
            putVP,
            textVP,
            { x0: rx0, y0: outer.y0, x1: Math.min(maxVisibleRightX, rx1), y1: outer.y1 },
            s.rightTile,
            d,
            core.floorHasKey,
            theme
          );
        }
      }

      // Center front wall face (terminates ray at maxDepth)
      if (centerBlocked) {
        const leftCorner =
          (prevSample !== null && isBlockingTile(prevSample.leftTile)) || !leftBlocked;
        const rightCorner =
          (prevSample !== null && isBlockingTile(prevSample.rightTile)) || !rightBlocked;
        drawFrontRect(outer.x0, outer.y0, outer.x1, outer.y1, d, leftCorner, rightCorner, wallCol);

        if (s.centerTile === 'D' || s.centerTile === '+') {
          drawDungeonDoor(putVP, textVP, outer, s.centerTile, d, core.floorHasKey, theme);
        } else if (d <= 2) {
          const h = cellHash(fl.propSeed, s.cx, s.cy, f);
          if (h % 3 !== 0) {
            const prop = theme.props[h % theme.props.length]!;
            drawWallProp(putVP, textVP, prop, outer, d, torchTick, theme);
          }
        }
        // Objects on open left/right side lanes at depth d can still be visible beside center wall!
        if (leftLaneVisible[d] && !leftBlocked && SIDE_LANE_CENTER_X[d]! >= minVisibleLeftX) {
          drawLaneContent(
            putVP,
            textVP,
            s.leftTile,
            d,
            SIDE_LANE_CENTER_X[d]!,
            outer,
            inner,
            core,
            s.lx,
            s.ly,
            true
          );
        }
        if (
          rightLaneVisible[d] &&
          !rightBlocked &&
          VIEW_W - 1 - SIDE_LANE_CENTER_X[d]! <= maxVisibleRightX
        ) {
          drawLaneContent(
            putVP,
            textVP,
            s.rightTile,
            d,
            VIEW_W - 1 - SIDE_LANE_CENTER_X[d]!,
            outer,
            inner,
            core,
            s.rx,
            s.ry,
            true
          );
        }
        continue;
      }
    }

    // 3B. Side wall slices or open room/passage space for cell d (when d < maxDepth)
    if (d < MAX_VIEW_DEPTH) {
      const leftBlocked = isBlockingTile(s.leftTile);
      const rightBlocked = isBlockingTile(s.rightTile);
      const nextSample = d + 1 < samples.length ? samples[d + 1]! : null;

      if (leftBlocked) {
        const startCorner = prevSample !== null && !isBlockingTile(prevSample.leftTile);
        const endCorner =
          nextSample !== null &&
          (!isBlockingTile(nextSample.leftTile) || isBlockingTile(nextSample.centerTile));
        for (let x = outer.x0; x < inner.x0; x++) {
          const t = (x - outer.x0) / Math.max(1, inner.x0 - outer.x0);
          const topY = Math.round(outer.y0 + t * (inner.y0 - outer.y0));
          const botY = Math.round(outer.y1 - t * (outer.y1 - inner.y1));
          for (let y = topY; y <= botY; y++) {
            let ch = pickWallGlyph(d, x, y);
            let col: CellColor = wallCol;
            if (y === topY) {
              ch = '\\';
              col = theme.trimColor;
            } else if (y === botY) {
              ch = '/';
              col = theme.trimColor;
            } else if ((startCorner && x === outer.x0) || (endCorner && x === inner.x0 - 1)) {
              ch = '|';
              col = theme.trimColor;
            }
            putVP(x, y, ch, col);
          }
        }
        if (s.leftTile === '+' || s.leftTile === 'D') {
          drawSideDoorFrame(
            putVP,
            outer.x0,
            inner.x0 - 1,
            outer.y0,
            inner.y0,
            outer.y1,
            inner.y1,
            s.leftTile,
            core.floorHasKey,
            theme
          );
        } else if (d <= 1 && cellHash(fl.propSeed, s.lx, s.ly, 1) % 3 === 0) {
          const mx = Math.floor((outer.x0 + inner.x0) / 2);
          const my = Math.floor((outer.y0 + outer.y1) / 2) - 1;
          putVP(mx, my, torchTick === 0 ? '*' : '^', theme.flameColor);
          putVP(mx, my + 1, 'T', theme.trimColor);
        }
      }

      if (rightBlocked) {
        const startCorner = prevSample !== null && !isBlockingTile(prevSample.rightTile);
        const endCorner =
          nextSample !== null &&
          (!isBlockingTile(nextSample.rightTile) || isBlockingTile(nextSample.centerTile));
        for (let x = inner.x1 + 1; x <= outer.x1; x++) {
          const t = (outer.x1 - x) / Math.max(1, outer.x1 - inner.x1);
          const topY = Math.round(outer.y0 + t * (inner.y0 - outer.y0));
          const botY = Math.round(outer.y1 - t * (outer.y1 - inner.y1));
          for (let y = topY; y <= botY; y++) {
            let ch = pickWallGlyph(d, x, y);
            let col: CellColor = wallCol;
            if (y === topY) {
              ch = '/';
              col = theme.trimColor;
            } else if (y === botY) {
              ch = '\\';
              col = theme.trimColor;
            } else if ((startCorner && x === outer.x1) || (endCorner && x === inner.x1 + 1)) {
              ch = '|';
              col = theme.trimColor;
            }
            putVP(x, y, ch, col);
          }
        }
        if (s.rightTile === '+' || s.rightTile === 'D') {
          drawSideDoorFrame(
            putVP,
            inner.x1 + 1,
            outer.x1,
            inner.y0,
            outer.y0,
            inner.y1,
            outer.y1,
            s.rightTile,
            core.floorHasKey,
            theme
          );
        } else if (d <= 1 && cellHash(fl.propSeed, s.rx, s.ry, 2) % 3 === 0) {
          const mx = Math.floor((inner.x1 + 1 + outer.x1) / 2);
          const my = Math.floor((outer.y0 + outer.y1) / 2) - 1;
          putVP(mx, my, torchTick === 0 ? '^' : '*', theme.flameColor);
          putVP(mx, my + 1, 'T', theme.trimColor);
        }
      }
    }

    // 3C. Draw visible floor objects, chests, stairs, keys, quest items & monsters at depth d >= 1
    if (d >= 1) {
      if (
        leftLaneVisible[d] &&
        !isBlockingTile(s.leftTile) &&
        SIDE_LANE_CENTER_X[d]! >= minVisibleLeftX
      ) {
        drawLaneContent(
          putVP,
          textVP,
          s.leftTile,
          d,
          SIDE_LANE_CENTER_X[d]!,
          outer,
          inner,
          core,
          s.lx,
          s.ly,
          true
        );
      }
      if (
        rightLaneVisible[d] &&
        !isBlockingTile(s.rightTile) &&
        VIEW_W - 1 - SIDE_LANE_CENTER_X[d]! <= maxVisibleRightX
      ) {
        drawLaneContent(
          putVP,
          textVP,
          s.rightTile,
          d,
          VIEW_W - 1 - SIDE_LANE_CENTER_X[d]!,
          outer,
          inner,
          core,
          s.rx,
          s.ry,
          true
        );
      }
      const centerLaneX = Math.floor((outer.x0 + outer.x1) / 2);
      drawLaneContent(
        putVP,
        textVP,
        s.centerTile,
        d,
        centerLaneX,
        outer,
        inner,
        core,
        s.cx,
        s.cy,
        false,
        VIEW_W,
        VIEW_H
      );
    }
  }

  // 4. Monster directly ahead (d=1) HP banner or doorway/stairs cue
  const aheadX = core.playerPos.x + fx;
  const aheadY = core.playerPos.y + fy;
  const aheadFoe = core.monsterAt(aheadX, aheadY);
  if (aheadFoe) {
    const barWidth = VIEW_W <= 30 ? 5 : 10;
    const bar = asciiBar(aheadFoe.hp, aheadFoe.maxHp, barWidth);
    const label = `${aheadFoe.def.name} ${bar} ${aheadFoe.hp}/${aheadFoe.maxHp}`;
    grid.textCentered(
      vy,
      label.slice(0, VIEW_W),
      aheadFoe.isBoss ? GLYPH_PALETTE.boss : GLYPH_PALETTE.monster,
      vx,
      VIEW_W
    );
  } else {
    const aheadTile = tileAt(fl, aheadX, aheadY);
    if (aheadTile === 'D') {
      const doorText =
        VIEW_W <= 30
          ? (core.floorHasKey ? 'DOOR [MOVE TO UNLOCK]' : 'LOCKED DOOR')
          : (core.floorHasKey ? 'LOCKED DOOR - MOVE TO UNLOCK' : `SEALED: NEED ${core.currentMapConfig.keyName}`);
      grid.textCentered(
        vy,
        doorText.slice(0, VIEW_W),
        core.floorHasKey ? GLYPH_PALETTE.good : GLYPH_PALETTE.lockedDoor,
        vx,
        VIEW_W
      );
    } else if (fl.tiles[core.playerPos.y]?.[core.playerPos.x] === '>') {
      grid.textCentered(
        vy,
        VIEW_W <= 30 ? 'STAIRS DN [ENTER]' : 'STAIRS DOWN [ENTER] NEXT FLOOR',
        GLYPH_PALETTE.stairs,
        vx,
        VIEW_W
      );
    } else if (fl.tiles[core.playerPos.y]?.[core.playerPos.x] === '<') {
      grid.textCentered(
        vy,
        VIEW_W <= 30 ? 'STAIRS UP [ENTER]' : 'STAIRS UP [ENTER] PREV FLOOR',
        GLYPH_PALETTE.stairs,
        vx,
        VIEW_W
      );
    }
  }

  // 5. Optional hidden [F2] debug 3x6 tile grid overlay
  if (core.debugView) {
    renderDebugTileGrid(grid, core, fl, vx, vy);
  }

  // 6. Inline Skill Menu overlay inside Corridor/Room View
  if (core.skillMenuOpen) {
    const sy = vy + VIEW_H - 5;
    grid.box(vx + 1, sy, VIEW_W - 2, 5, {
      color: GLYPH_PALETTE.uiTitle,
      fill: ' ',
      title: 'SKILLS [1-3 / ESC]',
      titleColor: GLYPH_PALETTE.uiTitle,
    });
    SKILLS.forEach((sk, idx) => {
      const unlocked = core.level >= sk.unlockLevel;
      const sel = idx === core.skillCursor;
      const line = unlocked
        ? `${idx + 1}. ${sk.name.padEnd(13, ' ')} ${sk.epCost}EP`
        : `${idx + 1}. ${sk.name.padEnd(13, ' ')} LV${sk.unlockLevel}`;
      grid.text(
        vx + 3,
        sy + 1 + idx,
        (sel ? '> ' : '  ') + line,
        !unlocked ? GLYPH_PALETTE.uiDim : sel ? GLYPH_PALETTE.uiHighlight : GLYPH_PALETTE.uiText
      );
    });
  }
}

function renderDebugTileGrid(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  fl: FloorState,
  vx: number,
  vy: number
): void {
  const f = core.playerPos.facing;
  const fx = DX[f]!;
  const fy = DY[f]!;
  const lx = DX[(f + 3) % 4]!;
  const ly = DY[(f + 3) % 4]!;
  const rx = DX[(f + 1) % 4]!;
  const ry = DY[(f + 1) % 4]!;

  const fmtCell = (x: number, y: number): string => {
    if (core.monsterAt(x, y)) return 'M';
    const t = tileAt(fl, x, y);
    return t === '#' ? 'W' : t;
  };

  const bx = vx + 1;
  const by = vy + VIEW_H - 8;
  grid.box(bx, by, 14, 8, {
    color: GLYPH_PALETTE.cyan,
    fill: ' ',
    title: 'DBG 3x6',
    titleColor: GLYPH_PALETTE.cyan,
  });
  for (let d = MAX_VIEW_DEPTH; d >= 1; d--) {
    const cx = core.playerPos.x + fx * d;
    const cy = core.playerPos.y + fy * d;
    const lCh = fmtCell(cx + lx, cy + ly);
    const cCh = fmtCell(cx, cy);
    const rCh = fmtCell(cx + rx, cy + ry);
    const rowY = by + 1 + (MAX_VIEW_DEPTH - d);
    grid.text(bx + 2, rowY, `${d}: ${lCh} ${cCh} ${rCh}`, GLYPH_PALETTE.uiTitle);
  }
}

function drawSideDoorFrame(
  putVP: (x: number, y: number, ch: string, col: CellColor) => void,
  x0: number,
  x1: number,
  topY0: number,
  topY1: number,
  botY0: number,
  botY1: number,
  tile: string,
  hasKey: boolean,
  theme: MapVisualTheme
): void {
  const col = tile === 'D' ? (hasKey ? GLYPH_PALETTE.item : GLYPH_PALETTE.lockedDoor) : theme.doorColor;
  const midX = Math.floor((x0 + x1) / 2);
  const topY = Math.round((topY0 + topY1) / 2) + 1;
  const botY = Math.round((botY0 + botY1) / 2);
  for (let y = topY; y <= botY; y++) {
    putVP(x0, y, '|', col);
    putVP(x1, y, '|', col);
    if (y === topY) {
      for (let x = x0; x <= x1; x++) putVP(x, y, '=', col);
    } else {
      putVP(midX, y, tile === 'D' ? '#' : '+', col);
    }
  }
}

function drawDungeonDoor(
  putVP: (x: number, y: number, ch: string, col: CellColor) => void,
  textVP: (x: number, y: number, str: string, col: CellColor) => void,
  outer: { x0: number; y0: number; x1: number; y1: number },
  tile: string,
  depth: number,
  hasKey: boolean,
  theme: MapVisualTheme
): void {
  const doorW = Math.max(4, Math.floor((outer.x1 - outer.x0 + 1) * 0.45));
  const doorH = Math.max(3, Math.floor((outer.y1 - outer.y0 + 1) * 0.78));
  const dx0 = Math.floor((outer.x0 + outer.x1 - doorW + 1) / 2);
  const dy0 = outer.y1 - doorH + 1;
  const col = tile === 'D' ? (hasKey ? GLYPH_PALETTE.item : GLYPH_PALETTE.lockedDoor) : theme.doorColor;

  for (let y = dy0; y <= outer.y1; y++) {
    for (let x = dx0; x < dx0 + doorW; x++) {
      const top = y === dy0;
      const side = x === dx0 || x === dx0 + doorW - 1;
      let ch = ' ';
      if (top && x === dx0) ch = '/';
      else if (top && x === dx0 + doorW - 1) ch = '\\';
      else if (top) ch = '=';
      else if (side) ch = '|';
      else if (tile === 'D') ch = x % 2 === 0 ? '#' : '|';
      else ch = (y - dy0) % 2 === 0 ? '-' : '|';
      putVP(x, y, ch, col);
    }
  }

  const midY = dy0 + Math.floor(doorH / 2);
  if (doorW >= 6) {
    putVP(dx0 + doorW - 2, midY, 'o', GLYPH_PALETTE.item);
  }
  if (depth <= 2 && doorW >= 6 && doorH >= 4) {
    const label = tile === '+' ? 'DOOR' : hasKey ? 'OPEN' : 'LOCK';
    const lx = dx0 + Math.floor((doorW - label.length) / 2);
    textVP(lx, midY - 1, label, tile === 'D' && !hasKey ? GLYPH_PALETTE.alert : GLYPH_PALETTE.uiHighlight);
  }
}

function drawWallProp(
  putVP: (x: number, y: number, ch: string, col: CellColor) => void,
  textVP: (x: number, y: number, str: string, col: CellColor) => void,
  prop: WallPropKind,
  outer: { x0: number; y0: number; x1: number; y1: number },
  depth: number,
  torchTick: number,
  theme: MapVisualTheme
): void {
  const cx = Math.floor((outer.x0 + outer.x1) / 2);
  const midY = Math.floor((outer.y0 + outer.y1) / 2);
  const wallH = outer.y1 - outer.y0 + 1;
  const wallW = outer.x1 - outer.x0 + 1;
  if (depth > 2 || wallH < 3 || wallW < 5) return;

  if (wallH < 6) {
    // Compact single-row wall props for smaller 3D viewports at depth 2
    switch (prop) {
      case 'torch':
        textVP(cx - 1, midY, torchTick === 0 ? '(*)' : '(^)', theme.flameColor);
        break;
      case 'crystal':
        textVP(cx - 1, midY, '/\\', theme.flameColor);
        break;
      case 'vines':
        textVP(cx - 1, midY, '~/~', theme.flameColor);
        break;
      case 'bones':
        textVP(cx - 1, midY, 'o=o', theme.trimColor);
        break;
      case 'banner':
        textVP(cx - 1, midY, '[*]', theme.flameColor);
        break;
      case 'chains':
        textVP(cx - 1, midY, 'o o', theme.trimColor);
        break;
      case 'crack':
        textVP(cx - 1, midY, '\\/', theme.trimColor);
        break;
      case 'pillar':
        putVP(outer.x0 + 1, midY, '|', theme.trimColor);
        putVP(outer.x1 - 1, midY, '|', theme.trimColor);
        break;
    }
    return;
  }

  switch (prop) {
    case 'torch': {
      const flame = torchTick === 0 ? '(*)' : '(^)';
      textVP(cx - 1, midY - 2, flame, theme.flameColor);
      textVP(cx - 1, midY - 1, '\\|/', theme.trimColor);
      putVP(cx, midY, '|', theme.trimColor);
      break;
    }
    case 'crack':
      putVP(cx - 2, midY - 2, '\\', theme.trimColor);
      putVP(cx - 1, midY - 1, '\\', theme.trimColor);
      putVP(cx - 1, midY, '/', theme.trimColor);
      putVP(cx - 2, midY + 1, '/', theme.trimColor);
      break;
    case 'chains':
      textVP(cx - 4, outer.y0 + 1, 'o   o', theme.trimColor);
      textVP(cx - 4, outer.y0 + 2, '|   |', theme.trimColor);
      textVP(cx - 4, outer.y0 + 3, 'U   U', theme.trimColor);
      break;
    case 'banner':
      textVP(cx - 2, outer.y0 + 2, '+===+', theme.trimColor);
      textVP(cx - 2, outer.y0 + 3, '| * |', theme.flameColor);
      textVP(cx - 2, outer.y0 + 4, '\\___/', theme.trimColor);
      break;
    case 'bones':
      textVP(cx - 3, outer.y1 - 2, 'o-=-o', theme.trimColor);
      break;
    case 'crystal':
      textVP(cx - 1, midY - 1, '/\\', theme.flameColor);
      textVP(cx - 1, midY, '\\/', theme.trimColor);
      break;
    case 'vines':
      textVP(cx - 3, outer.y0 + 1, '~\\ /~', theme.flameColor);
      textVP(cx - 3, outer.y0 + 2, ' /~\\ ', theme.flameColor);
      break;
    case 'pillar':
      for (let y = outer.y0 + 1; y < outer.y1; y++) {
        putVP(outer.x0 + 2, y, '|', theme.trimColor);
        putVP(outer.x1 - 2, y, '|', theme.trimColor);
      }
      break;
  }
}

function fitsSprite(art: string[], maxW: number, maxH: number): boolean {
  if (art.length === 0 || art.length > maxH) return false;
  for (let i = 0; i < art.length; i++) {
    if (art[i]!.length > maxW) return false;
  }
  return true;
}

function drawLaneContent(
  putVP: (x: number, y: number, ch: string, col: CellColor) => void,
  textVP: (x: number, y: number, str: string, col: CellColor) => void,
  tile: string,
  depth: number,
  cx: number,
  outer: { x0: number; y0: number; x1: number; y1: number },
  inner: { x0: number; y0: number; x1: number; y1: number },
  core: CryptOfEchoes2Core,
  tx: number,
  ty: number,
  isSideLane: boolean,
  viewW = VIEW_W,
  viewH = VIEW_H
): void {
  const floorY = outer.y1 - 1;

  // 1. Floor items & stairs
  if (tile === '>' || tile === '<') {
    if (isSideLane) {
      textVP(cx - 1, floorY - 1, depth <= 2 ? `[${tile}]` : tile, GLYPH_PALETTE.stairs);
    } else {
      const steps = depth <= 2 ? (viewH <= 10 ? 2 : 3) : 2;
      const widthBase = depth === 1 ? (viewW <= 30 ? 8 : 10) : depth === 2 ? 6 : 4;
      for (let s = 0; s < steps; s++) {
        const w = Math.max(2, widthBase - s * 2);
        const sx = cx - Math.floor(w / 2);
        const sy = floorY - s;
        const line = '[' + '='.repeat(Math.max(1, w - 2)) + ']';
        textVP(sx, sy, line, GLYPH_PALETTE.stairs);
      }
      if (depth <= 2) {
        const tag = tile === '>' ? 'DN >' : 'UP <';
        textVP(cx - 2, Math.max(1, floorY - steps - 1), tag, GLYPH_PALETTE.stairs);
      }
    }
  } else if (tile === 'K') {
    if (!isSideLane && depth === 1) {
      textVP(cx - 3, floorY - 2, ' o-+ ', GLYPH_PALETTE.item);
      textVP(cx - 3, floorY - 1, '[KEY]', GLYPH_PALETTE.item);
    } else if (depth <= 2) {
      textVP(cx - 2, floorY - 1, 'o-++', GLYPH_PALETTE.item);
    } else {
      putVP(cx, floorY - 1, 'K', GLYPH_PALETTE.item);
    }
  } else if (tile === 'o') {
    putVP(cx, floorY - 1, 'o', GLYPH_PALETTE.item);
  } else if (tile === '?') {
    const lbl = depth <= 2 ? '[?]' : '?';
    textVP(cx - Math.floor(lbl.length / 2), floorY - 1, lbl, GLYPH_PALETTE.quest);
  } else if (tile === 'C') {
    if (!isSideLane && depth === 1) {
      textVP(cx - 3, floorY - 3, '+-----+', GLYPH_PALETTE.item);
      textVP(cx - 3, floorY - 2, '| =o= |', GLYPH_PALETTE.item);
      textVP(cx - 3, floorY - 1, '+-----+', GLYPH_PALETTE.item);
    } else if (depth <= 2) {
      textVP(cx - 2, floorY - 2, '+---+', GLYPH_PALETTE.item);
      textVP(cx - 2, floorY - 1, '|=o=|', GLYPH_PALETTE.item);
    } else {
      putVP(cx, floorY - 1, 'C', GLYPH_PALETTE.item);
    }
  }

  // 2. Monster sprite or brief dying pose (picks smaller sprite tier if larger doesn't fit)
  const foe: MonsterInstance | null = core.monsterAt(tx, ty);
  if (foe) {
    const isFlashing = core.hitFlashTimer > 0 && core.hitFlashMonsterUid === foe.uid;
    const blinkInvert = isFlashing && Math.floor(core.hitFlashTimer * 24) % 2 === 0;
    const col: CellColor = blinkInvert
      ? GLYPH_PALETTE.uiHighlight
      : foe.isBoss
        ? GLYPH_PALETTE.boss
        : GLYPH_PALETTE.monster;

    const minTopY = !isSideLane && depth === 1 ? 1 : inner.y0;
    const availH = Math.max(1, floorY - minTopY + (viewH <= 10 ? 0 : 0));
    const availW = isSideLane
      ? Math.max(3, Math.floor((outer.x1 - outer.x0 + 1) * 0.65))
      : Math.max(3, viewW - 4);

    let chosenArt: string[] | null = null;
    if (!isSideLane && depth === 1) {
      if (fitsSprite(foe.def.spriteNear, availW, availH)) {
        chosenArt = foe.def.spriteNear;
      } else if (fitsSprite(foe.def.spriteMid, availW, availH)) {
        chosenArt = foe.def.spriteMid;
      } else {
        chosenArt = [`[${foe.def.shortGlyph}]`];
      }
    } else if (depth <= 2) {
      if (fitsSprite(foe.def.spriteMid, availW, availH)) {
        chosenArt = foe.def.spriteMid;
      } else if (availW >= 3) {
        chosenArt = [`[${foe.def.shortGlyph}]`];
      } else {
        chosenArt = [foe.def.spriteFar || foe.def.shortGlyph];
      }
    } else if (depth <= 4) {
      const midY = Math.floor((inner.y0 + inner.y1) / 2);
      if (availW >= 3) {
        textVP(cx - 1, midY, `[${foe.def.shortGlyph}]`, col);
      } else {
        putVP(cx, midY, foe.def.spriteFar || foe.def.shortGlyph, col);
      }
      return;
    } else {
      const midY = Math.floor((inner.y0 + inner.y1) / 2);
      putVP(cx, midY, foe.def.spriteFar || foe.def.shortGlyph, col);
      return;
    }

    const topY = Math.max(minTopY, floorY - chosenArt.length);
    for (let r = 0; r < chosenArt.length; r++) {
      const line = chosenArt[r]!;
      textVP(cx - Math.floor(line.length / 2), topY + r, line, col);
    }
    return;
  }

  const dying = core.dyingMonsterAt(tx, ty);
  if (dying && depth <= 2) {
    const rawDeath = dying.def.spriteDeath ?? ['  .. x _ x ..  '];
    const availW = isSideLane ? 6 : viewW - 4;
    const availH = Math.max(1, floorY - inner.y0);
    const art = fitsSprite(rawDeath, availW, availH) ? rawDeath : ['.. x ..'];
    const topY = Math.max(inner.y0, floorY - art.length);
    for (let r = 0; r < art.length; r++) {
      const line = art[r]!;
      textVP(cx - Math.floor(line.length / 2), topY + r, line, GLYPH_PALETTE.alert);
    }
  }
}

// ============================================================================
// WALKABLE EMBERFALL TOWN 3D RENDERER (DAYLIGHT STONE/WOOD)
// ============================================================================

function townTileAt(x: number, y: number): string {
  if (y < 0 || y >= TOWN_MAP_HEIGHT || x < 0 || x >= TOWN_MAP_WIDTH) return '#';
  return TOWN_MAP_ROWS[y]![x]!;
}

export function renderTownFirstPerson3D(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  vp: ViewportMetrics = LARGE_VIEWPORT
): void {
  const vx = vp.vpX + 1;
  const vy = vp.vpY + 1;
  const VIEW_W = vp.viewW;
  const VIEW_H = vp.viewH;
  const DEPTH_RECTS = vp.depthRects;

  let panX = 0;
  let bobY = 0;
  if (core.transition.active) {
    const t = 1 - core.transition.progress;
    if (core.transition.kind === 'turnLeft') panX = Math.round(t * 4);
    else if (core.transition.kind === 'turnRight') panX = -Math.round(t * 4);
    else if (core.transition.kind === 'strafeLeft') panX = Math.round(t * 2);
    else if (core.transition.kind === 'strafeRight') panX = -Math.round(t * 2);
    else if (core.transition.kind === 'forward' || core.transition.kind === 'back') {
      bobY = Math.round(Math.sin(core.transition.progress * Math.PI));
    }
  }

  const putVP = (lx: number, ly: number, ch: string, col: CellColor): void => {
    const px = lx + panX;
    const py = ly + bobY;
    if (px < 0 || px >= VIEW_W || py < 0 || py >= VIEW_H) return;
    grid.put(vx + px, vy + py, ch, col);
  };

  const textVP = (lx: number, ly: number, str: string, col: CellColor): void => {
    for (let i = 0; i < str.length; i++) {
      putVP(lx + i, ly, str[i]!, col);
    }
  };

  // Daylight sky & warm cobblestone plaza
  if (VIEW_W >= 35) {
    textVP(4, 1, '~~~       ~~~          ~~~', '#55ffff');
    textVP(10, 2, '~~             ~~', '#55ffff');
    if (core.townPos.facing !== 2) {
      textVP(31, 1, '\\(*)/', '#ffff55');
    }
  } else {
    textVP(2, 0, '~~~     ~~~', '#55ffff');
    if (core.townPos.facing !== 2) {
      textVP(19, 0, '\\(*)/', '#ffff55');
    }
  }

  const floorStart = Math.max(3, Math.floor(VIEW_H * 0.6));
  for (let y = floorStart; y < VIEW_H; y++) {
    for (let x = 0; x < VIEW_W; x++) {
      if ((x + y * 3) % 7 === 0) putVP(x, y, ',', '#aa5500');
      else if ((x * 2 + y) % 9 === 0) putVP(x, y, '.', '#aaaaaa');
    }
  }
  const horizonY = Math.max(1, Math.floor(VIEW_H * 0.4));
  for (let x = 0; x < VIEW_W; x++) {
    putVP(x, horizonY, x % 3 === 0 ? '_' : '-', '#aaaaaa');
  }

  const f = core.townPos.facing;
  const fx = DX[f]!;
  const fy = DY[f]!;
  const lxDir = DX[(f + 3) % 4]!;
  const lyDir = DY[(f + 3) % 4]!;
  const rxDir = DX[(f + 1) % 4]!;
  const ryDir = DY[(f + 1) % 4]!;

  let maxDepth = 5;
  for (let d = 1; d <= 5; d++) {
    const tx = core.townPos.x + fx * d;
    const ty = core.townPos.y + fy * d;
    const t = townTileAt(tx, ty);
    if (t === '#' || t === 'B' || t === 'A' || t === 'G' || t === 'I' || t === '^') {
      maxDepth = d;
      break;
    }
  }

  for (let d = Math.min(4, maxDepth); d >= 1; d--) {
    const tx = core.townPos.x + fx * d;
    const ty = core.townPos.y + fy * d;
    const tile = townTileAt(tx, ty);
    const outer = DEPTH_RECTS[d]!;
    const cx = Math.floor((outer.x0 + outer.x1) / 2);
    const floorY = outer.y1 - 1;

    const lTile = townTileAt(tx + lxDir, ty + lyDir);
    const rTile = townTileAt(tx + rxDir, ty + ryDir);
    const sideTopOff = VIEW_H <= 10 ? 1 : 2;
    if (lTile === '#' || lTile === 'B' || lTile === 'A' || lTile === 'G' || lTile === 'I') {
      for (let y = outer.y0 + sideTopOff; y <= outer.y1; y++) {
        putVP(outer.x0, y, '|', '#aa5500');
        if (d <= 2) putVP(outer.x0 + 1, y, y % 2 === 0 ? '=' : '-', '#aaaaaa');
      }
    }
    if (rTile === '#' || rTile === 'B' || rTile === 'A' || rTile === 'G' || rTile === 'I') {
      for (let y = outer.y0 + sideTopOff; y <= outer.y1; y++) {
        putVP(outer.x1, y, '|', '#aa5500');
        if (d <= 2) putVP(outer.x1 - 1, y, y % 2 === 0 ? '=' : '-', '#aaaaaa');
      }
    }

    if (tile === 'B' || tile === 'A' || tile === 'G' || tile === 'I' || tile === '#') {
      const bld = getTownBuildingAt(tx, ty);
      const isDoor = tile === 'B' || tile === 'A' || tile === 'G' || tile === 'I';
      const w = outer.x1 - outer.x0 + 1;
      const topY = outer.y0 + (VIEW_H <= 10 ? 1 : 2);
      const botY = outer.y1;

      if (bld && bld.id !== 'gate') {
        const roofStr = '/' + '='.repeat(Math.max(2, w - 4)) + '\\';
        textVP(outer.x0 + 1, topY, roofStr, '#aa5500');
        if (bld.hasChimney && d <= 2 && topY >= 2) {
          textVP(outer.x1 - 6, topY - 2, '  ( )', '#aaaaaa');
          textVP(outer.x1 - 6, topY - 1, '  |_|', '#aa5500');
        }
        for (let y = topY + 1; y <= botY; y++) {
          for (let x = outer.x0 + 1; x < outer.x1; x++) {
            const border = x === outer.x0 + 1 || x === outer.x1 - 1 || y === botY;
            const ch = border ? (y === botY ? '_' : '|') : y % 2 === 0 ? '-' : ' ';
            putVP(x, y, ch, border ? '#aa5500' : '#aaaaaa');
          }
        }
        const signY = VIEW_H <= 10 ? topY + 1 : topY + 2;
        if (d <= 3 && bld.sign.length + 2 <= w) {
          textVP(cx - Math.floor(bld.sign.length / 2) - 1, signY, `[${bld.sign}]`, '#ffff55');
        }
        if (d <= 2 && w >= 18 && botY - topY >= 6) {
          textVP(outer.x0 + 3, topY + 4, '[##]', '#55ffff');
          textVP(outer.x1 - 6, topY + 4, '[##]', '#55ffff');
        }
        if (isDoor || d >= 2) {
          const dw = d === 1 ? 6 : 4;
          const dh =
            VIEW_H <= 10
              ? Math.max(2, Math.floor((botY - topY) * 0.45))
              : Math.max(3, Math.floor((botY - topY) * 0.52));
          const dx0 = cx - Math.floor(dw / 2);
          const dy0 = botY - dh + 1;
          for (let y = dy0; y <= botY; y++) {
            for (let x = dx0; x < dx0 + dw; x++) {
              const side = x === dx0 || x === dx0 + dw - 1;
              const ch = y === dy0 ? '=' : side ? '|' : y === dy0 + 2 && x === dx0 + dw - 2 ? 'o' : ':';
              putVP(x, y, ch, '#ffff55');
            }
          }
        }
      } else {
        for (let y = topY + 1; y <= botY; y++) {
          for (let x = outer.x0; x <= outer.x1; x++) {
            const ch = y === topY + 1 ? '=' : (x + y) % 3 === 0 ? '|' : '-';
            putVP(x, y, ch, '#aaaaaa');
          }
        }
      }
      break;
    }

    if (tile === '^') {
      const topY = outer.y0 + 1;
      const botY = outer.y1;
      textVP(cx - 8, topY, '___/========\\___', '#aaaaaa');
      textVP(cx - 8, topY + 1, '/  STONE GATE   \\', '#ffff55');
      for (let y = topY + 2; y <= botY; y++) {
        putVP(cx - 7, y, '|', '#aaaaaa');
        putVP(cx + 8, y, '|', '#aaaaaa');
        if (y > topY + 3) {
          textVP(cx - 4, y, '*   **   *', '#55ffff');
        }
      }
      break;
    }

    if (tile === '(' || tile === ')') {
      const splash = Math.floor(core.clock * 4) % 2 === 0 ? ' ~^~ ' : ' ^~^ ';
      if (d <= 2) {
        textVP(cx - 2, floorY - 3, splash, '#55ffff');
        textVP(cx - 4, floorY - 2, '( ~~~~~ )', '#55ffff');
        textVP(cx - 5, floorY - 1, '[=========]', '#aaaaaa');
      } else {
        textVP(cx - 1, floorY - 1, '(~)', '#55ffff');
      }
    } else if (tile === 'P') {
      if (d <= 2) {
        textVP(cx - 4, floorY - 1, '[ * * * ]', '#55ffff');
        textVP(cx - 3, floorY, 'PORTAL', '#ffff55');
      } else {
        textVP(cx - 1, floorY - 1, '[P]', '#55ffff');
      }
    }

    const npc = TOWN_NPCS.find((n) => n.x === tx && n.y === ty);
    if (npc) {
      if (d === 1) {
        textVP(cx - 2, floorY - 4, '  o  ', '#ffff55');
        textVP(cx - 2, floorY - 3, ' /|\\ ', '#ffffff');
        textVP(cx - 2, floorY - 2, '  |  ', '#00aaaa');
        textVP(cx - 2, floorY - 1, ' / \\ ', '#aa5500');
      } else if (d === 2) {
        textVP(cx - 1, floorY - 2, ' o ', '#ffff55');
        textVP(cx - 1, floorY - 1, '/|\\', '#ffffff');
      } else {
        putVP(cx, floorY - 1, 'n', '#ffff55');
      }
    }
  }

  const ax = core.townPos.x + fx;
  const ay = core.townPos.y + fy;
  const aheadTile = townTileAt(ax, ay);
  const aheadNpc = TOWN_NPCS.find((n) => n.x === ax && n.y === ay);
  if (aheadNpc) {
    const text = VIEW_W <= 30 ? `${aheadNpc.name.toUpperCase()} [ENT]` : `${aheadNpc.name.toUpperCase()} [W/ENT] TALK`;
    grid.textCentered(vy, text.slice(0, VIEW_W), '#ffff55', vx, VIEW_W);
  } else if (aheadTile === 'B' || aheadTile === 'A' || aheadTile === 'G' || aheadTile === 'I') {
    const bld = getTownBuildingAt(ax, ay);
    const text = VIEW_W <= 30 ? `${bld?.sign ?? 'BUILDING'} [ENT]` : `${bld?.sign ?? 'BUILDING'} [W/ENT] ENTER`;
    grid.textCentered(vy, text.slice(0, VIEW_W), '#ffff55', vx, VIEW_W);
  } else if (aheadTile === '^') {
    const text = VIEW_W <= 30 ? 'GATE [ENT]' : 'STONE GATE [W/ENT] REALM SELECT';
    grid.textCentered(vy, text.slice(0, VIEW_W), '#55ffff', vx, VIEW_W);
  }
}
