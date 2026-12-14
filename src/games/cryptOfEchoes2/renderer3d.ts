import type { CellColor } from '../../engine/grid';
import { CharGrid } from '../../engine/grid';
import { fitText, GLYPH_PALETTE, scrollText } from './config';
import {
  MAP_THEMES,
  SKILLS,
  TOWN_NPCS,
  getTownBuildingAt,
  type MapVisualTheme,
  type WallPropKind,
} from './data';
import {
  getRegionTileStyle,
  getTownOrRegionTileAt,
  isInsideEmberfallTown,
  isWater,
} from './emberfallRegion';
import { DX, DY, type CryptOfEchoes2Core } from './engine';
import type { FloorState, MonsterInstance } from './mapGen';

/**
 * ============================================================================
 * CRYPT OF ECHOES II: THE DEEP — 3D ASCII PERSPECTIVE RENDERER
 * Tile-accurate 6-depth visibility caster (left, centre, right lanes) for
 * Dungeon Corridors/Rooms and Walkable Emberfall Town.
 * Supports arbitrary viewport dimensions (both classic 42x22 VIEW MAIN and
 * compact 30x10 MAP MAIN viewports) with automatic sprite size selection.
 * Zero ░▒▓ shade characters, zero solid █ wall slabs, cached patterns & sprites.
 * ============================================================================
 */

export interface ViewportRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const VP_X = 1;
export const VP_Y = 1;
export const VP_W = 42;
export const VP_H = 22;

export const DEFAULT_VIEWPORT: ViewportRect = {
  x: VP_X,
  y: VP_Y,
  w: VP_W,
  h: VP_H,
};

export const MAX_VIEW_DEPTH = 6;

export interface DepthRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const DEPTH_RECTS: ReadonlyArray<DepthRect> = [
  { x0: 0, y0: 0, x1: 39, y1: 19 }, // depth 0: player cell
  { x0: 4, y0: 2, x1: 35, y1: 17 }, // depth 1
  { x0: 8, y0: 4, x1: 31, y1: 15 }, // depth 2
  { x0: 12, y0: 6, x1: 27, y1: 13 }, // depth 3
  { x0: 15, y0: 7, x1: 24, y1: 12 }, // depth 4
  { x0: 17, y0: 8, x1: 22, y1: 11 }, // depth 5
  { x0: 19, y0: 9, x1: 20, y1: 10 }, // depth 6 (far horizon)
];

const CLASSIC_SIDE_LANE_CENTER_X: readonly number[] = [0, 2, 5, 8, 11, 14, 16];
const DEPTH_FRAC_X: readonly number[] = [0, 0.1, 0.2, 0.3, 0.375, 0.425, 0.475];
const DEPTH_FRAC_Y: readonly number[] = [0, 0.1, 0.2, 0.3, 0.35, 0.4, 0.45];

export function computeDepthRects(viewW: number, viewH: number): ReadonlyArray<DepthRect> {
  if (viewW === 40 && viewH === 20) {
    return DEPTH_RECTS;
  }
  const maxInsetX = Math.max(0, Math.floor((viewW - 2) / 2));
  const maxInsetY = Math.max(0, Math.floor((viewH - 2) / 2));
  const out: DepthRect[] = [];
  let prevX = 0;
  let prevY = 0;
  for (let d = 0; d <= MAX_VIEW_DEPTH; d++) {
    const rawX = Math.min(maxInsetX, Math.round(DEPTH_FRAC_X[d]! * viewW));
    const rawY = Math.min(maxInsetY, Math.round(DEPTH_FRAC_Y[d]! * viewH));
    const ix = d === 0 ? 0 : Math.max(prevX, rawX);
    const iy = d === 0 ? 0 : Math.max(prevY, rawY);
    prevX = ix;
    prevY = iy;
    out.push({
      x0: ix,
      y0: iy,
      x1: viewW - 1 - ix,
      y1: viewH - 1 - iy,
    });
  }
  return out;
}

function computeSideLaneCenters(
  rects: ReadonlyArray<DepthRect>,
  viewW: number,
  viewH: number
): readonly number[] {
  if (viewW === 40 && viewH === 20) {
    return CLASSIC_SIDE_LANE_CENTER_X;
  }
  const out: number[] = [0];
  for (let d = 1; d <= MAX_VIEW_DEPTH; d++) {
    const prevX0 = rects[d - 1]!.x0;
    const curX0 = rects[d]!.x0;
    const mid = curX0 > prevX0 ? Math.floor((prevX0 + curX0) / 2) : Math.max(0, curX0 - 1);
    out.push(mid);
  }
  return out;
}

interface ThemeStripCache {
  nearRows: string[];
  midRows: string[];
}

const themeCache = new Map<string, ThemeStripCache>();

function getThemeStrips(theme: MapVisualTheme, viewW: number): ThemeStripCache {
  const key = `${theme.id}:${viewW}`;
  const existing = themeCache.get(key);
  if (existing) return existing;

  const tileRow = (src: string, len: number): string => {
    let out = '';
    while (out.length < len) out += src;
    return out.slice(0, len);
  };

  const nearRows = theme.nearPattern.map((p) => tileRow(p, viewW));
  const midRows = theme.midPattern.map((p) => tileRow(p, viewW));
  const built = { nearRows, midRows };
  themeCache.set(key, built);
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

function fitsArt(art: readonly string[], maxW: number, maxH: number): boolean {
  if (art.length > maxH) return false;
  for (const row of art) {
    if (row.length > maxW) return false;
  }
  return true;
}

export function renderPortalOverlay(
  grid: CharGrid,
  vpRect: ViewportRect = DEFAULT_VIEWPORT
): void {
  const vx = vpRect.x + 1;
  const vy = vpRect.y + 1;
  const viewW = Math.max(8, vpRect.w - 2);
  const viewH = Math.max(5, vpRect.h - 2);
  const midY = Math.floor(viewH / 2);

  grid.textCentered(vy + Math.max(0, midY - 2), '*   *   *   *   *', GLYPH_PALETTE.stairs, vx, viewW);
  grid.textCentered(vy + Math.max(1, midY - 1), 'OPENING TOWN PORTAL', GLYPH_PALETTE.uiTitle, vx, viewW);
  grid.textCentered(vy + Math.min(viewH - 2, midY), 'RETURNING TO TOWN...', GLYPH_PALETTE.item, vx, viewW);
  grid.textCentered(vy + Math.min(viewH - 1, midY + 1), '*   *   *   *   *', GLYPH_PALETTE.stairs, vx, viewW);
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
  vpRect: ViewportRect = DEFAULT_VIEWPORT
): void {
  const vx = vpRect.x + 1;
  const vy = vpRect.y + 1;
  const viewW = Math.max(10, vpRect.w - 2);
  const viewH = Math.max(6, vpRect.h - 2);
  const rects = computeDepthRects(viewW, viewH);
  const sideCenters = computeSideLaneCenters(rects, viewW, viewH);

  let panX = 0;
  let bobY = 0;
  if (core.transition.active) {
    const t = 1 - core.transition.progress;
    const panStep = viewW < 34 ? 2 : 4;
    const strafeStep = viewW < 34 ? 1 : 2;
    if (core.transition.kind === 'turnLeft') panX = Math.round(t * panStep);
    else if (core.transition.kind === 'turnRight') panX = -Math.round(t * panStep);
    else if (core.transition.kind === 'strafeLeft') panX = Math.round(t * strafeStep);
    else if (core.transition.kind === 'strafeRight') panX = -Math.round(t * strafeStep);
    else if (core.transition.kind === 'forward' || core.transition.kind === 'back') {
      bobY = Math.round(Math.sin(core.transition.progress * Math.PI));
    }
  }

  const putVP = (lx: number, ly: number, ch: string, col: CellColor): void => {
    const px = lx + panX;
    const py = ly + bobY;
    if (px < 0 || px >= viewW || py < 0 || py >= viewH) return;
    grid.put(vx + px, vy + py, ch, col);
  };

  const textVP = (lx: number, ly: number, str: string, col: CellColor): void => {
    for (let i = 0; i < str.length; i++) {
      putVP(lx + i, ly, str[i]!, col);
    }
  };

  const theme = MAP_THEMES[core.currentMapConfig.id] ?? MAP_THEMES.dungeon!;
  const strips = getThemeStrips(theme, viewW);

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
    const o = rects[d]!;
    const inn = rects[d + 1]!;
    const ceilY = Math.floor((o.y0 + inn.y0) / 2);
    const floorSeamY = inn.y1;

    for (let x = 1; x < viewW - 1; x += d <= 1 ? 6 : 4) {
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

    for (let x = 0; x < viewW; x++) {
      if (d <= 3 && (x + d) % 3 === 0 && floorSeamY + 1 < viewH) {
        putVP(x, floorSeamY + 1, theme.floorGlyph, theme.floorColor);
      } else if (x % 4 === 0) {
        putVP(x, o.y1, '.', theme.floorColor);
      }
    }
  }

  if (!hitFrontWall) {
    const far = rects[MAX_VIEW_DEPTH]!;
    for (let x = Math.max(0, far.x0 - 3); x <= Math.min(viewW - 1, far.x1 + 3); x += 2) {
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
    clipMaxX = viewW - 1
  ): void => {
    const cx0 = Math.max(0, clipMinX, x0);
    const cx1 = Math.min(viewW - 1, clipMaxX, x1);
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

  const d0LeftBlocked = isBlockingTile(samples[0]!.leftTile);
  const d0RightBlocked = isBlockingTile(samples[0]!.rightTile);
  const minVisibleLeftX = d0LeftBlocked ? rects[1]!.x0 : 0;
  const maxVisibleRightX = d0RightBlocked ? rects[1]!.x1 : viewW - 1;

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
    const outer = rects[d]!;
    const inner = rects[Math.min(MAX_VIEW_DEPTH, d + 1)]!;
    const wallCol = wallColors[d]!;
    const prevSample = d > 0 ? samples[d - 1]! : null;
    const faceW = outer.x1 - outer.x0 + 1;

    if (d >= 1) {
      const centerBlocked = isBlockingTile(s.centerTile);
      const leftBlocked = isBlockingTile(s.leftTile);
      const rightBlocked = isBlockingTile(s.rightTile);

      if (d >= 2 && leftLaneVisible[d] && !leftBlocked && isBlockingTile(s.left2Tile)) {
        const lx0 = outer.x0 - faceW * 2;
        const lx1 = outer.x0 - faceW - 1;
        if (lx1 >= minVisibleLeftX) {
          drawFrontRect(lx0, outer.y0, lx1, outer.y1, d, false, true, wallCol, minVisibleLeftX, viewW - 1);
        }
      }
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
          viewW - 1
        );
        if ((s.leftTile === '+' || s.leftTile === 'D') && lx1 - Math.max(minVisibleLeftX, lx0) >= 3) {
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

      if (d >= 2 && rightLaneVisible[d] && !rightBlocked && isBlockingTile(s.right2Tile)) {
        const rx0 = outer.x1 + faceW + 1;
        const rx1 = outer.x1 + faceW * 2;
        if (rx0 <= maxVisibleRightX) {
          drawFrontRect(rx0, outer.y0, rx1, outer.y1, d, true, false, wallCol, 0, maxVisibleRightX);
        }
      }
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
        if ((s.rightTile === '+' || s.rightTile === 'D') && Math.min(maxVisibleRightX, rx1) - rx0 >= 3) {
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
        if (leftLaneVisible[d] && !leftBlocked && sideCenters[d]! >= minVisibleLeftX) {
          drawLaneContent(
            putVP,
            textVP,
            s.leftTile,
            d,
            sideCenters[d]!,
            outer,
            inner,
            core,
            s.lx,
            s.ly,
            true,
            viewH
          );
        }
        if (
          rightLaneVisible[d] &&
          !rightBlocked &&
          viewW - 1 - sideCenters[d]! <= maxVisibleRightX
        ) {
          drawLaneContent(
            putVP,
            textVP,
            s.rightTile,
            d,
            viewW - 1 - sideCenters[d]!,
            outer,
            inner,
            core,
            s.rx,
            s.ry,
            true,
            viewH
          );
        }
        continue;
      }
    }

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
        } else if (d <= 1 && inner.x0 - outer.x0 >= 3 && cellHash(fl.propSeed, s.lx, s.ly, 1) % 3 === 0) {
          const mx = Math.floor((outer.x0 + inner.x0) / 2);
          const my = Math.floor((outer.y0 + outer.y1) / 2) - (viewH <= 10 ? 0 : 1);
          putVP(mx, my, torchTick === 0 ? '*' : '^', theme.flameColor);
          if (my + 1 <= outer.y1) putVP(mx, my + 1, 'T', theme.trimColor);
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
        } else if (d <= 1 && outer.x1 - inner.x1 >= 3 && cellHash(fl.propSeed, s.rx, s.ry, 2) % 3 === 0) {
          const mx = Math.floor((inner.x1 + 1 + outer.x1) / 2);
          const my = Math.floor((outer.y0 + outer.y1) / 2) - (viewH <= 10 ? 0 : 1);
          putVP(mx, my, torchTick === 0 ? '^' : '*', theme.flameColor);
          if (my + 1 <= outer.y1) putVP(mx, my + 1, 'T', theme.trimColor);
        }
      }
    }

    if (d >= 1) {
      if (
        leftLaneVisible[d] &&
        !isBlockingTile(s.leftTile) &&
        sideCenters[d]! >= minVisibleLeftX
      ) {
        drawLaneContent(
          putVP,
          textVP,
          s.leftTile,
          d,
          sideCenters[d]!,
          outer,
          inner,
          core,
          s.lx,
          s.ly,
          true,
          viewH
        );
      }
      if (
        rightLaneVisible[d] &&
        !isBlockingTile(s.rightTile) &&
        viewW - 1 - sideCenters[d]! <= maxVisibleRightX
      ) {
        drawLaneContent(
          putVP,
          textVP,
          s.rightTile,
          d,
          viewW - 1 - sideCenters[d]!,
          outer,
          inner,
          core,
          s.rx,
          s.ry,
          true,
          viewH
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
        viewH
      );
    }
  }

  // 4. Monster directly ahead (d=1) HP banner or doorway/stairs cue
  const aheadX = core.playerPos.x + fx;
  const aheadY = core.playerPos.y + fy;
  const aheadFoe = core.monsterAt(aheadX, aheadY);
  if (aheadFoe) {
    const barW = viewW < 34 ? 6 : 10;
    const bar = asciiBar(aheadFoe.hp, aheadFoe.maxHp, barW);
    const maxName = Math.max(6, viewW - bar.length - 8);
    const label = `${scrollText(aheadFoe.def.name, maxName, core.clock)} ${bar} ${aheadFoe.hp}/${aheadFoe.maxHp}`;
    grid.textCentered(
      vy,
      fitText(label, viewW, 'clip'),
      aheadFoe.isBoss ? GLYPH_PALETTE.boss : GLYPH_PALETTE.monster,
      vx,
      viewW
    );
  } else {
    const aheadTile = tileAt(fl, aheadX, aheadY);
    if (aheadTile === 'D') {
      const msg = core.floorHasKey
        ? viewW < 34
          ? 'LOCKED [W] UNLOCK'
          : 'LOCKED DOOR - MOVE TO UNLOCK'
        : viewW < 34
          ? `NEED ${core.currentMapConfig.keyName}`
          : `SEALED: NEED ${core.currentMapConfig.keyName}`;
      grid.textCentered(
        vy,
        fitText(msg, viewW, 'clip'),
        core.floorHasKey ? GLYPH_PALETTE.good : GLYPH_PALETTE.lockedDoor,
        vx,
        viewW
      );
    } else if (fl.tiles[core.playerPos.y]?.[core.playerPos.x] === '>') {
      const isTower = core.currentMapConfig.id === 'tower_darkness';
      const msg = isTower
        ? viewW < 34
          ? 'STAIRS UP [ENT] ASCEND'
          : 'STAIRS UP [ENTER] NEXT FLOOR'
        : viewW < 34
          ? 'STAIRS DN [ENT] DESCEND'
          : 'STAIRS DOWN [ENTER] NEXT FLOOR';
      grid.textCentered(vy, fitText(msg, viewW, 'clip'), isTower ? '#ffff55' : GLYPH_PALETTE.stairs, vx, viewW);
    } else if (fl.tiles[core.playerPos.y]?.[core.playerPos.x] === '<') {
      const isTower = core.currentMapConfig.id === 'tower_darkness';
      const msg = isTower
        ? core.currentFloor === 1
          ? viewW < 34
            ? 'EXIT [ENT] LEAVE TOWER'
            : 'STAIRS DOWN [ENTER] LEAVE TOWER'
          : viewW < 34
            ? 'STAIRS DN [ENT] DESCEND'
            : 'STAIRS DOWN [ENTER] PREV FLOOR'
        : viewW < 34
          ? 'STAIRS UP [ENT] ASCEND'
          : 'STAIRS UP [ENTER] PREV FLOOR';
      grid.textCentered(vy, fitText(msg, viewW, 'clip'), GLYPH_PALETTE.stairs, vx, viewW);
    }
  }

  // 5. Optional hidden [F2] debug 3x6 tile grid overlay
  if (core.debugView) {
    renderDebugTileGrid(grid, core, fl, vx, vy, viewH);
  }

  // 6. Inline Skill Menu overlay inside Corridor/Room View
  if (core.skillMenuOpen) {
    const menuH = Math.min(5, viewH);
    const sy = vy + viewH - menuH;
    grid.box(vx + 1, sy, Math.max(16, viewW - 2), menuH, {
      color: GLYPH_PALETTE.uiTitle,
      fill: ' ',
      title: 'SKILLS [1-3 / ESC]',
      titleColor: GLYPH_PALETTE.uiTitle,
    });
    SKILLS.forEach((sk, idx) => {
      if (1 + idx >= menuH - 1) return;
      const unlocked = core.level >= sk.unlockLevel;
      const sel = idx === core.skillCursor;
      const nameMax = Math.min(13, Math.max(8, viewW - 14));
      const skName = fitText(sk.name, nameMax, 'clip').padEnd(nameMax, ' ');
      const line = unlocked
        ? `${idx + 1}. ${skName} ${sk.epCost}EP`
        : `${idx + 1}. ${skName} LV${sk.unlockLevel}`;
      grid.text(
        vx + 3,
        sy + 1 + idx,
        fitText((sel ? '> ' : '  ') + line, Math.max(8, viewW - 6), 'clip'),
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
  vy: number,
  viewH: number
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
  const boxH = Math.min(8, viewH);
  const by = vy + viewH - boxH;
  grid.box(bx, by, 14, boxH, {
    color: GLYPH_PALETTE.cyan,
    fill: ' ',
    title: 'DBG 3x6',
    titleColor: GLYPH_PALETTE.cyan,
  });
  const rowsAvail = boxH - 2;
  for (let i = 0; i < rowsAvail; i++) {
    const d = rowsAvail - i;
    const cx = core.playerPos.x + fx * d;
    const cy = core.playerPos.y + fy * d;
    const lCh = fmtCell(cx + lx, cy + ly);
    const cCh = fmtCell(cx, cy);
    const rCh = fmtCell(cx + rx, cy + ry);
    const rowY = by + 1 + i;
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
  if (x1 < x0) return;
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
  outer: DepthRect,
  tile: string,
  depth: number,
  hasKey: boolean,
  theme: MapVisualTheme
): void {
  const faceW = outer.x1 - outer.x0 + 1;
  const faceH = outer.y1 - outer.y0 + 1;
  const doorW = Math.min(faceW, Math.max(3, Math.floor(faceW * 0.45)));
  const doorH = Math.min(faceH, Math.max(2, Math.floor(faceH * 0.78)));
  const dx0 = Math.floor((outer.x0 + outer.x1 - doorW + 1) / 2);
  const dy0 = outer.y1 - doorH + 1;
  const col = tile === 'D' ? (hasKey ? GLYPH_PALETTE.item : GLYPH_PALETTE.lockedDoor) : theme.doorColor;

  for (let y = dy0; y <= outer.y1; y++) {
    for (let x = dx0; x < dx0 + doorW; x++) {
      const top = y === dy0;
      const side = x === dx0 || x === dx0 + doorW - 1;
      let ch = ' ';
      if (top && x === dx0 && doorW >= 4) ch = '/';
      else if (top && x === dx0 + doorW - 1 && doorW >= 4) ch = '\\';
      else if (top) ch = '=';
      else if (side) ch = '|';
      else if (tile === 'D') ch = x % 2 === 0 ? '#' : '|';
      else ch = (y - dy0) % 2 === 0 ? '-' : '|';
      putVP(x, y, ch, col);
    }
  }

  const midY = dy0 + Math.floor(doorH / 2);
  if (doorW >= 5) {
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
  outer: DepthRect,
  depth: number,
  torchTick: number,
  theme: MapVisualTheme
): void {
  const w = outer.x1 - outer.x0 + 1;
  const h = outer.y1 - outer.y0 + 1;
  const cx = Math.floor((outer.x0 + outer.x1) / 2);
  const midY = Math.floor((outer.y0 + outer.y1) / 2);
  if (depth > 2 || w < 7 || h < 4) return;

  switch (prop) {
    case 'torch': {
      const flame = torchTick === 0 ? '(*)' : '(^)';
      textVP(cx - 1, Math.max(outer.y0 + 1, midY - 1), flame, theme.flameColor);
      if (midY + 1 < outer.y1) {
        putVP(cx, midY, '|', theme.trimColor);
      }
      break;
    }
    case 'crack':
      if (h >= 5) {
        putVP(cx - 2, midY - 1, '\\', theme.trimColor);
        putVP(cx - 1, midY, '/', theme.trimColor);
        putVP(cx - 2, midY + 1, '/', theme.trimColor);
      }
      break;
    case 'chains':
      if (h >= 5 && w >= 9) {
        textVP(cx - 2, outer.y0 + 1, 'o o', theme.trimColor);
        textVP(cx - 2, outer.y0 + 2, '| |', theme.trimColor);
        textVP(cx - 2, outer.y0 + 3, 'U U', theme.trimColor);
      }
      break;
    case 'banner':
      if (h >= 5 && w >= 9) {
        textVP(cx - 2, outer.y0 + 1, '+===+', theme.trimColor);
        textVP(cx - 2, outer.y0 + 2, '| * |', theme.flameColor);
        textVP(cx - 2, outer.y0 + 3, '\\___/', theme.trimColor);
      }
      break;
    case 'bones':
      if (w >= 9) textVP(cx - 2, outer.y1 - 1, 'o-=-o', theme.trimColor);
      break;
    case 'crystal':
      textVP(cx - 1, Math.max(outer.y0 + 1, midY - 1), '/\\', theme.flameColor);
      textVP(cx - 1, Math.min(outer.y1 - 1, midY), '\\/', theme.trimColor);
      break;
    case 'vines':
      if (w >= 9) {
        textVP(cx - 2, outer.y0 + 1, '~\\ /~', theme.flameColor);
      }
      break;
    case 'pillar':
      if (w >= 9) {
        for (let y = outer.y0 + 1; y < outer.y1; y++) {
          putVP(outer.x0 + 2, y, '|', theme.trimColor);
          putVP(outer.x1 - 2, y, '|', theme.trimColor);
        }
      }
      break;
  }
}

function drawLaneContent(
  putVP: (x: number, y: number, ch: string, col: CellColor) => void,
  textVP: (x: number, y: number, str: string, col: CellColor) => void,
  tile: string,
  depth: number,
  cx: number,
  outer: DepthRect,
  inner: DepthRect,
  core: CryptOfEchoes2Core,
  tx: number,
  ty: number,
  isSideLane: boolean,
  viewH: number
): void {
  const floorY = Math.max(outer.y0 + 1, outer.y1 - (viewH <= 10 ? 0 : 1));
  const compact = viewH <= 10;

  // 1. Floor items & stairs
  if (tile === '>' || tile === '<') {
    const isTower = core.currentMapConfig.id === 'tower_darkness';
    const stairCol: CellColor = isTower && tile === '>' ? '#ffff55' : GLYPH_PALETTE.stairs;
    if (isSideLane) {
      textVP(cx - 1, floorY, depth <= 2 ? `[${tile}]` : tile, stairCol);
    } else {
      const steps = compact ? (depth === 1 ? 2 : 1) : depth <= 2 ? 3 : 2;
      const widthBase = depth === 1 ? (compact ? 8 : 10) : depth === 2 ? 6 : 4;
      for (let s = 0; s < steps; s++) {
        const w = Math.max(2, widthBase - s * 2);
        const sx = cx - Math.floor(w / 2);
        const sy = floorY - s;
        const line = '[' + '='.repeat(Math.max(1, w - 2)) + ']';
        textVP(sx, sy, line, stairCol);
      }
      if (depth <= 2 && floorY - steps - 1 >= outer.y0 + 1) {
        const tag = isTower
          ? tile === '>'
            ? 'UP >'
            : 'DN <'
          : tile === '>'
            ? 'DN >'
            : 'UP <';
        textVP(cx - 2, floorY - steps - 1, tag, stairCol);
      }
    }
  } else if (tile === 'K') {
    if (!isSideLane && depth === 1 && !compact) {
      textVP(cx - 3, floorY - 2, ' o-+ ', GLYPH_PALETTE.item);
      textVP(cx - 3, floorY - 1, '[KEY]', GLYPH_PALETTE.item);
    } else if (depth <= 2) {
      textVP(cx - 2, Math.max(outer.y0 + 1, floorY - 1), 'o-++', GLYPH_PALETTE.item);
    } else {
      putVP(cx, Math.max(outer.y0 + 1, floorY - 1), 'K', GLYPH_PALETTE.item);
    }
  } else if (tile === 'o') {
    putVP(cx, Math.max(outer.y0 + 1, floorY - (compact ? 0 : 1)), 'o', GLYPH_PALETTE.item);
  } else if (tile === '?') {
    const lbl = depth <= 2 ? '[?]' : '?';
    textVP(cx - Math.floor(lbl.length / 2), Math.max(outer.y0 + 1, floorY - (compact ? 0 : 1)), lbl, GLYPH_PALETTE.quest);
  } else if (tile === 'C') {
    if (!isSideLane && depth === 1 && !compact) {
      textVP(cx - 3, floorY - 3, '+-----+', GLYPH_PALETTE.item);
      textVP(cx - 3, floorY - 2, '| =o= |', GLYPH_PALETTE.item);
      textVP(cx - 3, floorY - 1, '+-----+', GLYPH_PALETTE.item);
    } else if (depth <= 2) {
      textVP(cx - 2, Math.max(outer.y0 + 1, floorY - 1), '+---+', GLYPH_PALETTE.item);
      textVP(cx - 2, floorY, '|=o=|', GLYPH_PALETTE.item);
    } else {
      putVP(cx, Math.max(outer.y0 + 1, floorY), 'C', GLYPH_PALETTE.item);
    }
  }

  // 2. Monster sprite or brief dying pose (automatically picks smaller scale when compact)
  const foe: MonsterInstance | null = core.monsterAt(tx, ty);
  if (foe) {
    const isFlashing = core.hitFlashTimer > 0 && core.hitFlashMonsterUid === foe.uid;
    const blinkInvert = isFlashing && Math.floor(core.hitFlashTimer * 24) % 2 === 0;
    const col: CellColor = blinkInvert
      ? GLYPH_PALETTE.bad
      : foe.isBoss
        ? GLYPH_PALETTE.boss
        : GLYPH_PALETTE.monster;

    const maxSpriteW = Math.max(1, outer.x1 - outer.x0 - 1);
    const maxSpriteH = Math.max(1, outer.y1 - outer.y0 - (depth === 1 ? 1 : 0));

    if (!isSideLane && depth === 1) {
      const art = fitsArt(foe.def.spriteNear, maxSpriteW, maxSpriteH)
        ? foe.def.spriteNear
        : fitsArt(foe.def.spriteMid, maxSpriteW, maxSpriteH)
          ? foe.def.spriteMid
          : [`[${foe.def.shortGlyph}]`];
      const topY = Math.max(outer.y0 + 1, floorY - art.length + (compact ? 1 : 0));
      for (let r = 0; r < art.length; r++) {
        const line = art[r]!;
        textVP(cx - Math.floor(line.length / 2), topY + r, line, col);
      }
    } else if (depth <= 2) {
      const d2MaxH = compact ? Math.max(1, outer.y1 - outer.y0 - 1) : maxSpriteH;
      const art = fitsArt(foe.def.spriteMid, maxSpriteW, d2MaxH)
        ? foe.def.spriteMid
        : [`[${foe.def.shortGlyph}]`];
      const topY = Math.max(outer.y0, floorY - art.length + (compact ? 1 : 0));
      for (let r = 0; r < art.length; r++) {
        const line = art[r]!;
        textVP(cx - Math.floor(line.length / 2), topY + r, line, col);
      }
    } else if (depth <= 4) {
      const midY = Math.floor((inner.y0 + inner.y1) / 2);
      if (maxSpriteW >= 3) {
        textVP(cx - 1, midY, `[${foe.def.shortGlyph}]`, col);
      } else {
        putVP(cx, midY, foe.def.shortGlyph, col);
      }
    } else {
      const midY = Math.floor((inner.y0 + inner.y1) / 2);
      putVP(cx, midY, foe.def.shortGlyph, col);
    }
    return;
  }

  const dying = core.dyingMonsterAt(tx, ty);
  if (dying && depth <= 2) {
    const art = dying.def.spriteDeath ?? ['.. x _ x ..'];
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

function drawOverworldFeature3D(
  putVP: (x: number, y: number, ch: string, col: CellColor) => void,
  textVP: (x: number, y: number, str: string, col: CellColor) => void,
  tile: string,
  depth: number,
  cx: number,
  outer: DepthRect,
  floorY: number,
  isSideLane: boolean,
  compact: boolean
): void {
  const minY = outer.y0;
  if (tile === '&' || tile === '%') {
    const leaf = tile;
    const leafCol: CellColor = tile === '&' ? '#00aa00' : '#55ff55';
    const trunkCol: CellColor = '#aa5500';
    if (!isSideLane && depth === 1 && !compact) {
      textVP(cx - 1, Math.max(minY, floorY - 5), leaf.repeat(3), leafCol);
      textVP(cx - 2, Math.max(minY, floorY - 4), leaf.repeat(5), leafCol);
      textVP(cx - 3, Math.max(minY, floorY - 3), leaf.repeat(7), leafCol);
      textVP(cx - 3, Math.max(minY, floorY - 2), leaf.repeat(7), leafCol);
      putVP(cx, Math.max(minY, floorY - 1), '|', trunkCol);
      putVP(cx, floorY, '|', trunkCol);
    } else if (!isSideLane && depth === 1) {
      textVP(cx - 1, Math.max(minY, floorY - 4), leaf.repeat(3), leafCol);
      textVP(cx - 2, Math.max(minY, floorY - 3), leaf.repeat(5), leafCol);
      textVP(cx - 2, Math.max(minY, floorY - 2), leaf.repeat(5), leafCol);
      putVP(cx, Math.max(minY, floorY - 1), '|', trunkCol);
      putVP(cx, floorY, '|', trunkCol);
    } else if (depth <= 2) {
      textVP(cx - 1, Math.max(minY, floorY - 2), leaf.repeat(3), leafCol);
      textVP(cx - 2, Math.max(minY, floorY - 1), leaf.repeat(5), leafCol);
      putVP(cx, floorY, '|', trunkCol);
    } else {
      putVP(cx, Math.max(minY, floorY - 1), leaf, leafCol);
      putVP(cx, floorY, '|', trunkCol);
    }
    return;
  }

  if (tile === 'O') {
    if (!isSideLane && depth === 1 && !compact) {
      textVP(cx - 1, Math.max(minY, floorY - 1), '/O\\', '#aaaaaa');
      textVP(cx - 2, floorY, '[OOO]', '#aaaaaa');
    } else if (depth <= 2) {
      textVP(cx - 1, floorY, '/O\\', '#aaaaaa');
    } else {
      putVP(cx, floorY, 'O', '#aaaaaa');
    }
    return;
  }

  if (tile === '*') {
    if (depth <= 2 && !isSideLane) {
      textVP(cx - 1, floorY, '.*.', '#ffff55');
    } else {
      putVP(cx, floorY, '*', '#ffff55');
    }
    return;
  }

  if (tile === '=') {
    if (!isSideLane) {
      const span = depth === 1 ? (compact ? 9 : 13) : depth === 2 ? 7 : 5;
      const sx = cx - Math.floor(span / 2);
      textVP(sx, floorY, '='.repeat(span), '#aa5500');
    } else {
      textVP(cx - 1, floorY, '===', '#aa5500');
    }
    return;
  }

  if (tile === '|') {
    if (depth <= 2) {
      putVP(cx, Math.max(minY, floorY - 1), '-', '#aa5500');
      putVP(cx, floorY, '|', '#aa5500');
    } else {
      putVP(cx, floorY, '|', '#aa5500');
    }
    return;
  }

  if (tile === 'H') {
    if (!isSideLane && depth === 1) {
      textVP(cx - 1, Math.max(minY, floorY - 2), '[#]', '#aaaaaa');
      textVP(cx - 1, Math.max(minY, floorY - 1), '|H|', '#aaaaaa');
      textVP(cx - 1, floorY, '[#]', '#aaaaaa');
    } else if (depth <= 2) {
      putVP(cx, Math.max(minY, floorY - 1), 'H', '#aaaaaa');
      putVP(cx, floorY, 'H', '#aaaaaa');
    } else {
      putVP(cx, floorY, 'H', '#aaaaaa');
    }
    return;
  }

  if (tile === 'T') {
    if (depth <= 2) {
      textVP(cx - 2, Math.max(minY, floorY - 1), '[===]', '#ffff55');
      putVP(cx, floorY, '|', '#aa5500');
    } else {
      putVP(cx, Math.max(minY, floorY - 1), 'T', '#ffff55');
      putVP(cx, floorY, '|', '#aa5500');
    }
    return;
  }

  if (tile === '-' || tile === ':') {
    if (!isSideLane && depth <= 2) {
      textVP(cx - 2, floorY, ': - :', tile === ':' ? '#ffff55' : '#aa5500');
    } else {
      putVP(cx, floorY, tile, tile === ':' ? '#ffff55' : '#aa5500');
    }
    return;
  }

  if (tile === 'g') {
    if (!isSideLane && depth === 1 && !compact) {
      textVP(cx - 1, Math.max(minY, floorY - 3), ' o ', '#ffff55');
      textVP(cx - 1, Math.max(minY, floorY - 2), '/|\\', '#55ffff');
      putVP(cx + 2, Math.max(minY, floorY - 2), '|', '#aaaaaa');
      textVP(cx - 1, Math.max(minY, floorY - 1), '/ \\', '#aa5500');
    } else if (depth === 1) {
      textVP(cx - 1, Math.max(minY, floorY - 2), ' o ', '#ffff55');
      textVP(cx - 1, Math.max(minY, floorY - 1), '/|\\', '#55ffff');
      textVP(cx - 1, floorY, '/ \\', '#aa5500');
    } else if (depth <= 2) {
      textVP(cx - 1, Math.max(minY, floorY - 1), ' o ', '#ffff55');
      textVP(cx - 1, floorY, '/|\\', '#55ffff');
    } else {
      putVP(cx, floorY, 'g', '#55ffff');
    }
    return;
  }

  if (isWater(tile) && tile !== '(' && tile !== ')') {
    const wGlyph = tile === '≈' ? '≈' : '~';
    const wCol: CellColor = tile === '≈' ? '#5555ff' : '#55ffff';
    if (!isSideLane) {
      for (let x = outer.x0; x <= outer.x1; x++) {
        putVP(x, floorY, wGlyph, wCol);
      }
    } else if (depth <= 2) {
      textVP(cx - 2, floorY, wGlyph.repeat(5), wCol);
    } else {
      textVP(cx - 1, floorY, wGlyph.repeat(3), wCol);
    }
    return;
  }

  if (tile === '†') {
    if (!isSideLane && depth === 1 && !compact) {
      textVP(cx - 1, Math.max(minY, floorY - 2), '.+.', '#aaaaaa');
      textVP(cx - 1, Math.max(minY, floorY - 1), '|†|', '#aaaaaa');
      textVP(cx - 2, floorY, '[___]', '#555555');
    } else if (depth <= 2) {
      putVP(cx, Math.max(minY, floorY - 1), '†', '#aaaaaa');
      textVP(cx - 1, floorY, '[_]', '#555555');
    } else {
      putVP(cx, floorY, '†', '#aaaaaa');
    }
    return;
  }

  if (tile === 'Y') {
    if (depth === 1 && !compact) {
      textVP(cx - 1, Math.max(minY, floorY - 3), '\\|/', '#aa5500');
      textVP(cx - 1, Math.max(minY, floorY - 2), ' Y ', '#aa5500');
      putVP(cx, Math.max(minY, floorY - 1), '|', '#aa5500');
      putVP(cx, floorY, '|', '#aa5500');
    } else if (depth <= 2) {
      textVP(cx - 1, Math.max(minY, floorY - 1), '\\Y/', '#aa5500');
      putVP(cx, floorY, '|', '#aa5500');
    } else {
      putVP(cx, floorY, 'Y', '#aa5500');
    }
    return;
  }

  if (tile === '+' || tile === '─' || tile === '│') {
    if (depth <= 2) {
      textVP(cx - 1, Math.max(minY, floorY - 1), '+-+', '#aaaaaa');
      textVP(cx - 1, floorY, '| |', '#aaaaaa');
    } else {
      putVP(cx, floorY, tile, '#aaaaaa');
    }
    return;
  }

  if (tile === 'f') {
    if (depth === 1 && !compact) {
      putVP(cx, Math.max(minY, floorY - 3), '^', '#ff5555');
      textVP(cx - 1, Math.max(minY, floorY - 2), '(*)', '#ffff55');
      putVP(cx, Math.max(minY, floorY - 1), '|', '#aa5500');
      putVP(cx, floorY, '|', '#aa5500');
    } else if (depth <= 2) {
      putVP(cx, Math.max(minY, floorY - 1), '*', '#ffff55');
      putVP(cx, floorY, '|', '#aa5500');
    } else {
      putVP(cx, floorY, '*', '#ff5555');
    }
    return;
  }

  if (
    tile === '/' ||
    tile === '\\' ||
    tile === 'M' ||
    tile === 'm' ||
    tile === 'p' ||
    tile === 'S' ||
    tile === 's' ||
    tile === 'a'
  ) {
    const isSnow = tile === 'S' || tile === 's' || tile === 'a';
    const peakCol: CellColor = isSnow ? '#ffffff' : tile === 'm' || tile === '\\' ? '#555555' : '#aaaaaa';
    if (!isSideLane && depth <= 2 && !compact) {
      textVP(cx - 1, Math.max(minY, floorY - 4), '/^\\', isSnow ? '#ffffff' : '#aaaaaa');
      textVP(cx - 2, Math.max(minY, floorY - 3), '/AAA\\', isSnow ? '#ffffff' : '#aaaaaa');
      textVP(cx - 3, Math.max(minY, floorY - 2), '/MMMMM\\', '#aaaaaa');
      textVP(cx - 4, Math.max(minY, floorY - 1), '/XXXXXXX\\', '#555555');
      textVP(cx - 4, floorY, '^^^^^^^^^', '#555555');
    } else if (depth <= 2) {
      textVP(cx - 1, Math.max(minY, floorY - 2), '/^\\', peakCol);
      textVP(cx - 2, Math.max(minY, floorY - 1), '/MMM\\', '#aaaaaa');
      textVP(cx - 2, floorY, '/XXX\\', '#555555');
    } else {
      putVP(cx, Math.max(minY, floorY - 1), isSnow ? '^' : 'M', peakCol);
      putVP(cx, floorY, '^', '#555555');
    }
    return;
  }

  if (
    tile !== ' ' &&
    tile !== '.' &&
    tile !== ',' &&
    tile !== "'" &&
    tile !== '(' &&
    tile !== ')' &&
    tile !== 'P' &&
    tile !== '^' &&
    tile !== '#' &&
    tile !== 'X' &&
    tile !== 'B' &&
    tile !== 'A' &&
    tile !== 'G' &&
    tile !== 'I' &&
    tile !== 't' &&
    tile !== 'c' &&
    tile !== 'w' &&
    tile !== 'n' &&
    tile !== 'g'
  ) {
    const unknown = getRegionTileStyle(tile);
    putVP(cx, floorY, unknown.glyph, unknown.color);
  }
}

export function renderTownFirstPerson3D(
  grid: CharGrid,
  core: CryptOfEchoes2Core,
  vpRect: ViewportRect = DEFAULT_VIEWPORT
): void {
  const vx = vpRect.x + 1;
  const vy = vpRect.y + 1;
  const viewW = Math.max(10, vpRect.w - 2);
  const viewH = Math.max(6, vpRect.h - 2);
  const rects = computeDepthRects(viewW, viewH);
  const sideCenters = computeSideLaneCenters(rects, viewW, viewH);
  const compact = viewH <= 10;
  const inTown = isInsideEmberfallTown(core.townPos.x, core.townPos.y);

  let panX = 0;
  let bobY = 0;
  if (core.transition.active) {
    const t = 1 - core.transition.progress;
    const panStep = viewW < 34 ? 2 : 4;
    const strafeStep = viewW < 34 ? 1 : 2;
    if (core.transition.kind === 'turnLeft') panX = Math.round(t * panStep);
    else if (core.transition.kind === 'turnRight') panX = -Math.round(t * panStep);
    else if (core.transition.kind === 'strafeLeft') panX = Math.round(t * strafeStep);
    else if (core.transition.kind === 'strafeRight') panX = -Math.round(t * strafeStep);
    else if (core.transition.kind === 'forward' || core.transition.kind === 'back') {
      bobY = Math.round(Math.sin(core.transition.progress * Math.PI));
    }
  }

  const putVP = (lx: number, ly: number, ch: string, col: CellColor): void => {
    const px = lx + panX;
    const py = ly + bobY;
    if (px < 0 || px >= viewW || py < 0 || py >= viewH) return;
    grid.put(vx + px, vy + py, ch, col);
  };

  const textVP = (lx: number, ly: number, str: string, col: CellColor): void => {
    for (let i = 0; i < str.length; i++) {
      putVP(lx + i, ly, str[i]!, col);
    }
  };

  // Daylight sky & town cobblestone OR overworld grass plains
  textVP(2, compact ? 0 : 1, '~~~     ~~~      ~~~'.slice(0, Math.max(8, viewW - 10)), '#55ffff');
  if (!compact) {
    textVP(10, 2, '~~             ~~', '#55ffff');
  }
  if (core.townPos.facing !== 2) {
    textVP(Math.max(1, viewW - 8), compact ? 0 : 1, '\\(*)/', '#ffff55');
  }
  const standingTile = getTownOrRegionTileAt(core.townPos.x, core.townPos.y);
  const onRoad = standingTile === '-' || standingTile === ':';
  const onBridge = standingTile === '=';
  const horizonY = compact ? Math.floor(viewH * 0.42) : 8;
  const groundStartY = compact ? Math.floor(viewH * 0.62) : 13;
  for (let y = groundStartY; y < viewH; y++) {
    for (let x = 0; x < viewW; x++) {
      if (inTown) {
        if ((x + y * 3) % 7 === 0) putVP(x, y, ',', '#aa5500');
        else if ((x * 2 + y) % 9 === 0) putVP(x, y, '.', '#aaaaaa');
      } else if (onBridge && x >= Math.floor(viewW * 0.25) && x <= Math.floor(viewW * 0.75)) {
        putVP(x, y, y % 2 === 0 ? '=' : '-', '#aa5500');
      } else if (onRoad && x >= Math.floor(viewW * 0.28) && x <= Math.floor(viewW * 0.72)) {
        if ((x + y) % 2 === 0) putVP(x, y, ':', '#ffff55');
        else if ((x * 3 + y) % 5 === 0) putVP(x, y, '-', '#aa5500');
      } else {
        const h = (x * 7 + y * 13) % 19;
        if (h === 0) putVP(x, y, ',', '#00aa00');
        else if (h === 5) putVP(x, y, "'", 'dim');
        else if (h === 11) putVP(x, y, '.', 'dim');
      }
    }
  }
  for (let x = 0; x < viewW; x++) {
    putVP(x, horizonY, x % 3 === 0 ? '_' : '-', inTown ? '#aaaaaa' : '#00aa00');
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
    const t = getTownOrRegionTileAt(tx, ty);
    if (
      t === '#' ||
      t === 'X' ||
      t === 'B' ||
      t === 'A' ||
      t === 'G' ||
      t === 'I' ||
      t === '^' ||
      t === 't' ||
      t === 'c' ||
      t === 'w'
    ) {
      maxDepth = d;
      break;
    }
  }

  for (let d = Math.min(4, maxDepth); d >= 1; d--) {
    const tx = core.townPos.x + fx * d;
    const ty = core.townPos.y + fy * d;
    const tile = getTownOrRegionTileAt(tx, ty);
    const outer = rects[d]!;
    const cx = Math.floor((outer.x0 + outer.x1) / 2);
    const floorY = Math.max(outer.y0 + 1, outer.y1 - (compact ? 0 : 1));

    const lTile = getTownOrRegionTileAt(tx + lxDir, ty + lyDir);
    const rTile = getTownOrRegionTileAt(tx + rxDir, ty + ryDir);
    const sideTop = outer.y0 + (compact ? 1 : 2);
    if (lTile === '#' || lTile === 'X' || lTile === 'B' || lTile === 'A' || lTile === 'G' || lTile === 'I') {
      const lBld = getTownBuildingAt(tx + lxDir, ty + lyDir);
      const isStone = (lTile === '#' || lTile === 'X') && !(lBld && lBld.id !== 'gate');
      for (let y = sideTop; y <= outer.y1; y++) {
        const ch = isStone ? (y === sideTop ? '=' : y % 2 === 0 ? '#' : 'X') : '|';
        const col = isStone ? (y % 2 === 0 ? '#aaaaaa' : '#555555') : '#aa5500';
        putVP(outer.x0, y, ch, col);
        if (d <= 2 && outer.x0 + 1 < outer.x1) {
          putVP(
            outer.x0 + 1,
            y,
            isStone ? (y === sideTop ? '#' : y % 2 === 0 ? 'X' : '#') : y % 2 === 0 ? '=' : '-',
            isStone ? (y % 2 === 0 ? '#555555' : '#aaaaaa') : '#aaaaaa'
          );
        }
      }
    } else {
      drawOverworldFeature3D(
        putVP,
        textVP,
        lTile,
        d,
        sideCenters[d]!,
        outer,
        floorY,
        true,
        compact
      );
      const lFoe = core.overworldMonsterAtTownPos(tx + lxDir, ty + lyDir);
      if (lFoe) {
        const lMaxW = Math.max(1, Math.floor((outer.x1 - outer.x0) * 0.45));
        const lMaxH = Math.max(1, outer.y1 - outer.y0);
        const art = d <= 2 && fitsArt(lFoe.def.spriteMid, lMaxW, lMaxH)
          ? lFoe.def.spriteMid
          : [`[${lFoe.def.shortGlyph}]`];
        const topY = Math.max(outer.y0 + 1, floorY - art.length + (compact ? 1 : 0));
        const fCol: CellColor = lFoe.awake ? '#ff5555' : '#ffff55';
        for (let r = 0; r < art.length; r++) {
          textVP(sideCenters[d]! - Math.floor(art[r]!.length / 2), topY + r, art[r]!, fCol);
        }
        if (lFoe.awake && topY - 1 >= outer.y0) {
          putVP(sideCenters[d]!, topY - 1, '!', '#ffff55');
        }
      }
    }
    if (rTile === '#' || rTile === 'X' || rTile === 'B' || rTile === 'A' || rTile === 'G' || rTile === 'I') {
      const rBld = getTownBuildingAt(tx + rxDir, ty + ryDir);
      const isStone = (rTile === '#' || rTile === 'X') && !(rBld && rBld.id !== 'gate');
      for (let y = sideTop; y <= outer.y1; y++) {
        const ch = isStone ? (y === sideTop ? '=' : y % 2 === 0 ? '#' : 'X') : '|';
        const col = isStone ? (y % 2 === 0 ? '#aaaaaa' : '#555555') : '#aa5500';
        putVP(outer.x1, y, ch, col);
        if (d <= 2 && outer.x1 - 1 > outer.x0) {
          putVP(
            outer.x1 - 1,
            y,
            isStone ? (y === sideTop ? '#' : y % 2 === 0 ? 'X' : '#') : y % 2 === 0 ? '=' : '-',
            isStone ? (y % 2 === 0 ? '#555555' : '#aaaaaa') : '#aaaaaa'
          );
        }
      }
    } else {
      drawOverworldFeature3D(
        putVP,
        textVP,
        rTile,
        d,
        viewW - 1 - sideCenters[d]!,
        outer,
        floorY,
        true,
        compact
      );
      const rFoe = core.overworldMonsterAtTownPos(tx + rxDir, ty + ryDir);
      if (rFoe) {
        const rMaxW = Math.max(1, Math.floor((outer.x1 - outer.x0) * 0.45));
        const rMaxH = Math.max(1, outer.y1 - outer.y0);
        const rCenter = viewW - 1 - sideCenters[d]!;
        const art = d <= 2 && fitsArt(rFoe.def.spriteMid, rMaxW, rMaxH)
          ? rFoe.def.spriteMid
          : [`[${rFoe.def.shortGlyph}]`];
        const topY = Math.max(outer.y0 + 1, floorY - art.length + (compact ? 1 : 0));
        const fCol: CellColor = rFoe.awake ? '#ff5555' : '#ffff55';
        for (let r = 0; r < art.length; r++) {
          textVP(rCenter - Math.floor(art[r]!.length / 2), topY + r, art[r]!, fCol);
        }
        if (rFoe.awake && topY - 1 >= outer.y0) {
          putVP(rCenter, topY - 1, '!', '#ffff55');
        }
      }
    }

    if (tile === 'B' || tile === 'A' || tile === 'G' || tile === 'I' || tile === '#' || tile === 'X') {
      const bld = getTownBuildingAt(tx, ty);
      const isDoor = tile === 'B' || tile === 'A' || tile === 'G' || tile === 'I';
      const w = outer.x1 - outer.x0 + 1;
      const topY = outer.y0 + (compact ? 0 : 2);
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
        const signY = topY + (compact ? 1 : 2);
        if (d <= 3 && bld.sign.length + 2 <= w) {
          textVP(cx - Math.floor(bld.sign.length / 2) - 1, signY, `[${bld.sign}]`, '#ffff55');
        }
        if (d <= 2 && w >= 18 && !compact) {
          textVP(outer.x0 + 3, topY + 4, '[##]', '#55ffff');
          textVP(outer.x1 - 6, topY + 4, '[##]', '#55ffff');
        }
        if (isDoor || d >= 2) {
          const dw = d === 1 && w >= 18 ? 6 : 4;
          const dh = Math.max(2, Math.floor((botY - topY) * (compact ? 0.48 : 0.52)));
          const dx0 = cx - Math.floor(dw / 2);
          const dy0 = Math.max(signY + 1, botY - dh + 1);
          for (let y = dy0; y <= botY; y++) {
            for (let x = dx0; x < dx0 + dw; x++) {
              const side = x === dx0 || x === dx0 + dw - 1;
              const ch = y === dy0 ? '=' : side ? '|' : y === dy0 + 1 && x === dx0 + dw - 2 ? 'o' : ':';
              putVP(x, y, ch, '#ffff55');
            }
          }
        }
      } else {
        const wallTop = compact ? topY : topY + 1;
        for (let x = outer.x0; x <= outer.x1; x++) {
          const isCren = (x - outer.x0) % 2 === 0;
          putVP(x, wallTop, isCren ? '#' : '=', isCren ? '#aaaaaa' : '#555555');
        }
        for (let y = wallTop + 1; y <= botY; y++) {
          for (let x = outer.x0; x <= outer.x1; x++) {
            const isLight = (x + y) % 2 === 0;
            putVP(x, y, isLight ? '#' : 'X', isLight ? '#aaaaaa' : '#555555');
          }
        }
      }
      continue;
    }

    if (tile === 't' || tile === 'c' || tile === 'w') {
      const topY = outer.y0 + (compact ? 0 : 1);
      const botY = outer.y1;
      const w = outer.x1 - outer.x0 + 1;
      const label = tile === 't' ? 'TOMB' : tile === 'c' ? 'CAVE' : 'TOWER';
      for (let x = outer.x0; x <= outer.x1; x++) {
        const isCren = (x - outer.x0) % 2 === 0;
        putVP(x, topY, tile === 'c' ? (isCren ? '^' : 'M') : isCren ? '#' : '=', isCren ? '#aaaaaa' : '#555555');
      }
      for (let y = topY + 1; y <= botY; y++) {
        for (let x = outer.x0; x <= outer.x1; x++) {
          const isLight = (x + y) % 2 === 0;
          putVP(x, y, isLight ? '#' : 'X', isLight ? '#aaaaaa' : '#555555');
        }
      }
      if (d <= 3 && label.length + 2 <= w) {
        textVP(cx - Math.floor(label.length / 2) - 1, topY + 1, `[${label}]`, '#ffff55');
      }
      const dw = d === 1 && w >= 18 ? 6 : 4;
      const dh = Math.max(2, Math.floor((botY - topY) * 0.56));
      const dx0 = cx - Math.floor(dw / 2);
      const dy0 = Math.max(topY + 2, botY - dh + 1);
      for (let y = dy0; y <= botY; y++) {
        for (let x = dx0; x < dx0 + dw; x++) {
          const border = x === dx0 || x === dx0 + dw - 1;
          if (y === dy0) {
            putVP(x, y, border ? '+' : '=', '#aaaaaa');
          } else {
            putVP(x, y, border ? '|' : ' ', border ? '#aaaaaa' : '#555555');
          }
        }
      }
      continue;
    }

    if (tile === '^') {
      const topY = outer.y0 + (compact ? 0 : 1);
      const botY = outer.y1;
      for (let x = outer.x0; x <= outer.x1; x++) {
        const isCren = (x - outer.x0) % 2 === 0;
        putVP(x, topY, isCren ? '#' : '=', isCren ? '#aaaaaa' : '#555555');
      }
      textVP(cx - 8, topY + 1, '/  STONE GATE   \\', '#ffff55');
      for (let y = topY + 2; y <= botY; y++) {
        putVP(cx - 7, y, '#', '#aaaaaa');
        putVP(cx - 6, y, 'X', '#555555');
        putVP(cx + 6, y, 'X', '#555555');
        putVP(cx + 7, y, '#', '#aaaaaa');
        if (y === topY + 2) {
          textVP(cx - 5, y, '+=========+', '#aaaaaa');
        }
      }
      continue;
    }

    if (tile === '(' || tile === ')') {
      const splash = Math.floor(core.clock * 4) % 2 === 0 ? ' ~^~ ' : ' ^~^ ';
      if (d <= 2 && !compact) {
        textVP(cx - 2, floorY - 3, splash, '#55ffff');
        textVP(cx - 4, floorY - 2, '( ~~~~~ )', '#55ffff');
        textVP(cx - 5, floorY - 1, '[=========]', '#aaaaaa');
      } else if (d <= 2) {
        textVP(cx - 2, Math.max(outer.y0 + 1, floorY - 1), splash, '#55ffff');
        textVP(cx - 4, floorY, '( ~~~~~ )', '#55ffff');
      } else {
        textVP(cx - 1, Math.max(outer.y0 + 1, floorY - (compact ? 0 : 1)), '(~)', '#55ffff');
      }
    } else if (tile === 'P') {
      if (d <= 2) {
        textVP(cx - 4, Math.max(outer.y0 + 1, floorY - 1), '[ * * * ]', '#55ffff');
        textVP(cx - 3, floorY, 'PORTAL', '#ffff55');
      } else {
        textVP(cx - 1, Math.max(outer.y0 + 1, floorY - (compact ? 0 : 1)), '[P]', '#55ffff');
      }
    } else {
      drawOverworldFeature3D(
        putVP,
        textVP,
        tile,
        d,
        cx,
        outer,
        floorY,
        false,
        compact
      );
    }

    const foe = core.overworldMonsterAtTownPos(tx, ty);
    if (foe) {
      const isFlashing = core.hitFlashTimer > 0 && core.hitFlashMonsterUid === foe.uid;
      const blinkInvert = isFlashing && Math.floor(core.hitFlashTimer * 24) % 2 === 0;
      const col: CellColor = blinkInvert
        ? GLYPH_PALETTE.bad
        : foe.awake
          ? '#ff5555'
          : '#ffff55';
      const maxSpriteW = Math.max(1, outer.x1 - outer.x0 - 1);
      const maxSpriteH = Math.max(1, outer.y1 - outer.y0 - (d === 1 ? 1 : 0));
      let topY = floorY;
      if (d === 1) {
        const art = fitsArt(foe.def.spriteNear, maxSpriteW, maxSpriteH)
          ? foe.def.spriteNear
          : fitsArt(foe.def.spriteMid, maxSpriteW, maxSpriteH)
            ? foe.def.spriteMid
            : [`[${foe.def.shortGlyph}]`];
        topY = Math.max(outer.y0 + 1, floorY - art.length + (compact ? 1 : 0));
        for (let r = 0; r < art.length; r++) {
          const line = art[r]!;
          textVP(cx - Math.floor(line.length / 2), topY + r, line, col);
        }
      } else if (d <= 2) {
        const d2MaxH = compact ? Math.max(1, outer.y1 - outer.y0 - 1) : maxSpriteH;
        const art = fitsArt(foe.def.spriteMid, maxSpriteW, d2MaxH)
          ? foe.def.spriteMid
          : [`[${foe.def.shortGlyph}]`];
        topY = Math.max(outer.y0, floorY - art.length + (compact ? 1 : 0));
        for (let r = 0; r < art.length; r++) {
          const line = art[r]!;
          textVP(cx - Math.floor(line.length / 2), topY + r, line, col);
        }
      } else {
        const inner = rects[d]!;
        const midY = Math.floor((inner.y0 + inner.y1) / 2);
        topY = midY;
        if (maxSpriteW >= 3) {
          textVP(cx - 1, midY, `[${foe.def.shortGlyph}]`, col);
        } else {
          putVP(cx, midY, foe.def.shortGlyph, col);
        }
      }
      if (foe.awake && topY - 1 >= outer.y0) {
        textVP(cx - 1, topY - 1, '[!]', '#ffff55');
      }
    } else {
      const dying = core.dyingMonsterAt(tx, ty);
      if (dying && d <= 2) {
        const art = dying.def.spriteDeath ?? ['.. x _ x ..'];
        const topY = Math.max(outer.y0, floorY - art.length);
        for (let r = 0; r < art.length; r++) {
          const line = art[r]!;
          textVP(cx - Math.floor(line.length / 2), topY + r, line, GLYPH_PALETTE.alert);
        }
      }
    }

    const npc = TOWN_NPCS.find((n) => n.x === tx && n.y === ty);
    if (npc) {
      if (d === 1 && !compact) {
        textVP(cx - 2, floorY - 4, '  o  ', '#ffff55');
        textVP(cx - 2, floorY - 3, ' /|\\ ', '#ffffff');
        textVP(cx - 2, floorY - 2, '  |  ', '#00aaaa');
        textVP(cx - 2, floorY - 1, ' / \\ ', '#aa5500');
      } else if (d === 1) {
        textVP(cx - 1, Math.max(outer.y0 + 1, floorY - 2), ' o ', '#ffff55');
        textVP(cx - 1, Math.max(outer.y0 + 1, floorY - 1), '/|\\', '#ffffff');
        textVP(cx - 1, floorY, '/ \\', '#aa5500');
      } else if (d === 2) {
        textVP(cx - 1, Math.max(outer.y0 + 1, floorY - 1), ' o ', '#ffff55');
        textVP(cx - 1, floorY, '/|\\', '#ffffff');
      } else {
        putVP(cx, Math.max(outer.y0 + 1, floorY - (compact ? 0 : 1)), 'n', '#ffff55');
      }
    }
  }

  const ax = core.townPos.x + fx;
  const ay = core.townPos.y + fy;
  const aheadFoe = core.overworldMonsterAtTownPos(ax, ay);
  const aheadTile = getTownOrRegionTileAt(ax, ay);
  const aheadNpc = TOWN_NPCS.find((n) => n.x === ax && n.y === ay);
  if (aheadFoe) {
    const lvStr = aheadFoe.def.level ? `L${aheadFoe.def.level} ` : '';
    grid.textCentered(
      vy,
      scrollText(`${lvStr}${aheadFoe.def.name} HP:${aheadFoe.hp}/${aheadFoe.maxHp} [SPC]`, viewW, core.clock),
      '#ff5555',
      vx,
      viewW
    );
  } else if (aheadNpc) {
    grid.textCentered(vy, fitText(`${aheadNpc.name.toUpperCase()} [W/ENT]`, viewW, 'clip'), '#ffff55', vx, viewW);
  } else if (aheadTile === 'B' || aheadTile === 'A' || aheadTile === 'G' || aheadTile === 'I') {
    const bld = getTownBuildingAt(ax, ay);
    grid.textCentered(vy, fitText(`${bld?.sign ?? 'BUILDING'} [W/ENT]`, viewW, 'clip'), '#ffff55', vx, viewW);
  } else if (aheadTile === '^') {
    grid.textCentered(vy, fitText('STONE GATE [WALK]', viewW, 'clip'), '#55ffff', vx, viewW);
  } else if (aheadTile === 't' || aheadTile === 'c' || aheadTile === 'w') {
    const label = aheadTile === 't' ? 'TOMB DOOR' : aheadTile === 'c' ? 'CAVE MOUTH' : 'TOWER DOOR';
    grid.textCentered(vy, fitText(`${label} [WALK/ENT]`, viewW, 'clip'), '#ffff55', vx, viewW);
  } else if (aheadTile === 'g') {
    grid.textCentered(vy, fitText('GATE GUARD [ENT]', viewW, 'clip'), '#55ffff', vx, viewW);
  } else if (aheadTile === 'T') {
    grid.textCentered(vy, fitText('SIGNPOST [ENT]', viewW, 'clip'), '#ffff55', vx, viewW);
  }
}
