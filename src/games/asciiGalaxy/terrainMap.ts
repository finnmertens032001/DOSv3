import type { AsciiCellBuffer } from './cellRenderer';
import { VGA, type VgaColor } from './config';
import {
  getRealSitesForBody,
  getTerrainConfigForBody,
  SURFACE_RAMPS,
} from './landingConfig';
import type { LanderState } from './landerPhysics';
import type { SurfaceBodyDescriptor } from './planetSurface';
import type { SurfaceExplorerState } from './surfaceMode';
import {
  buildEnuFrame,
  enuOffsetToUnitVec,
  evalTerrainAtEnu,
  latLonFromUnitVec,
} from './terrainFunction';
import {
  TILE_HAZARD_BOULDER,
  TILE_HAZARD_LAVA,
  TILE_HAZARD_LIQUID,
  TILE_HAZARD_STEEP,
  type TerrainTileCache,
} from './terrainTiles';

/**
 * ============================================================================
 * ASCII GALAXY — TOP-DOWN HYPSOMETRIC TERRAIN MAP WITH CONTOURS & HAZARDS
 *
 * Dual-purpose view toggled via [TAB]:
 *  1) Site picking: inspect elevation contours, slope, hazards, and click flag
 *  2) Descent / Surface: lander heading, dotted trajectory, hazard overlay, scale
 * ============================================================================
 */

export interface TerrainMapOptions {
  x: number;
  y: number;
  w: number;
  h: number;
  cellAspectRatio: number;
  metersPerCell: number;
  centerEastM: number;
  centerNorthM: number;
  siteLatDeg: number;
  siteLonDeg: number;
  cursorCol?: number;
  cursorRow?: number;
  flatColorMode: boolean;
  siteName?: string;
}

export interface TerrainMapCursorInfo {
  valid: boolean;
  eastM: number;
  northM: number;
  latDeg: number;
  lonDeg: number;
  heightM: number;
  slopeDeg: number;
  isHazard: boolean;
}

const HYPSO_GLYPHS = ' .:-=+*#%@';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function chooseContourStepMeters(metersPerCell: number, maxReliefM: number): number {
  const targetSpan = metersPerCell * 28;
  const niceSteps = [10, 25, 50, 100, 250, 500, 1000, 2000, 5000];
  const minStep = Math.max(10, Math.min(2000, maxReliefM / 18));
  for (const s of niceSteps) {
    if (s >= targetSpan * 0.06 && s >= minStep * 0.25) return s;
  }
  return 500;
}

export function screenCellToTerrainEnu(
  col: number,
  row: number,
  opts: TerrainMapOptions
): { eastM: number; northM: number } {
  const cx = opts.x + opts.w * 0.5;
  const cy = opts.y + opts.h * 0.5;
  const eastM = opts.centerEastM + (col - cx) * opts.metersPerCell;
  const northM = opts.centerNorthM - (row - cy) * opts.metersPerCell * opts.cellAspectRatio;
  return { eastM, northM };
}

export function getTerrainMapCursorInfo(
  desc: SurfaceBodyDescriptor,
  opts: TerrainMapOptions
): TerrainMapCursorInfo {
  if (
    opts.cursorCol === undefined ||
    opts.cursorRow === undefined ||
    opts.cursorCol < opts.x ||
    opts.cursorCol >= opts.x + opts.w ||
    opts.cursorRow < opts.y ||
    opts.cursorRow >= opts.y + opts.h
  ) {
    return {
      valid: false,
      eastM: 0,
      northM: 0,
      latDeg: opts.siteLatDeg,
      lonDeg: opts.siteLonDeg,
      heightM: 0,
      slopeDeg: 0,
      isHazard: false,
    };
  }
  const { eastM, northM } = screenCellToTerrainEnu(opts.cursorCol, opts.cursorRow, opts);
  const frame = buildEnuFrame(opts.siteLatDeg, opts.siteLonDeg);
  const s = evalTerrainAtEnu(desc, frame, eastM, northM, Math.max(4, opts.metersPerCell * 0.6), 6);
  const u = enuOffsetToUnitVec(frame, desc.radiusM, eastM, northM);
  const ll = latLonFromUnitVec(u.x, u.y, u.z);
  return {
    valid: true,
    eastM,
    northM,
    latDeg: ll.latDeg,
    lonDeg: ll.lonDeg,
    heightM: s.heightM,
    slopeDeg: s.slopeDeg,
    isHazard: s.slopeDeg > 12 || s.isLiquid,
  };
}

export function renderTerrainMapView(
  buf: AsciiCellBuffer,
  desc: SurfaceBodyDescriptor,
  lander: LanderState | null,
  explorer: SurfaceExplorerState | null,
  tileCache: TerrainTileCache,
  opts: TerrainMapOptions
): void {
  const { x, y, w, h, metersPerCell, cellAspectRatio, flatColorMode } = opts;
  if (w < 10 || h < 6) return;

  const frame = lander ? lander.enuFrame : buildEnuFrame(opts.siteLatDeg, opts.siteLonDeg);
  const cfg = getTerrainConfigForBody(desc);
  const contourStepM = chooseContourStepMeters(metersPerCell, cfg.maxReliefM);
  const desiredLod = metersPerCell < 10 ? 0 : metersPerCell < 40 ? 1 : metersPerCell < 180 ? 2 : 3;

  const cx = x + w * 0.5;
  const cy = y + h * 0.5;

  const hGrid = new Float32Array(w * h);
  const slopeGrid = new Float32Array(w * h);
  const hazGrid = new Uint8Array(w * h);
  const rampKeys: string[] = new Array(w * h);

  let minH = Infinity;
  let maxH = -Infinity;

  for (let row = 0; row < h; row++) {
    const northM = opts.centerNorthM - (row + 0.5 - cy + y) * metersPerCell * cellAspectRatio;
    for (let col = 0; col < w; col++) {
      const eastM = opts.centerEastM + (col + 0.5 - cx + x) * metersPerCell;
      const sample = tileCache.sampleLocal(desc, frame, eastM, northM, desiredLod, true);
      const idx = row * w + col;
      hGrid[idx] = sample.heightM;
      slopeGrid[idx] = sample.slopeDeg;
      hazGrid[idx] = sample.hazards;
      rampKeys[idx] = sample.rampKey;
      if (sample.heightM < minH) minH = sample.heightM;
      if (sample.heightM > maxH) maxH = sample.heightM;
    }
  }

  const elevSpan = Math.max(contourStepM * 2, maxH - minH, 50);

  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) {
      const idx = row * w + col;
      const elev = hGrid[idx]!;
      const haz = hazGrid[idx]!;
      const ramp = SURFACE_RAMPS[(rampKeys[idx] as keyof typeof SURFACE_RAMPS) || 'rock'] ?? SURFACE_RAMPS.rock;

      // Contour detection across right/down neighbor step
      const binHere = Math.floor(elev / contourStepM);
      const binRight = col + 1 < w ? Math.floor(hGrid[idx + 1]! / contourStepM) : binHere;
      const binDown = row + 1 < h ? Math.floor(hGrid[idx + w]! / contourStepM) : binHere;
      const isContour = binHere !== binRight || binHere !== binDown;

      const normH = clamp((elev - minH) / elevSpan, 0, 1);
      // Slight slope shading from NW direction
      const dhDx = col + 1 < w ? (hGrid[idx + 1]! - elev) / metersPerCell : 0;
      const dhDy = row > 0 ? (hGrid[idx - w]! - elev) / (metersPerCell * cellAspectRatio) : 0;
      const slopeShade = clamp(0.62 + (dhDy - dhDx) * 0.45, 0.2, 1.0);
      const val = clamp(normH * 0.65 + slopeShade * 0.35, 0.05, 0.99);

      let ch = HYPSO_GLYPHS[Math.min(HYPSO_GLYPHS.length - 1, Math.floor(val * HYPSO_GLYPHS.length))]!;
      let fg: VgaColor = flatColorMode
        ? VGA.LIGHT_GRAY
        : ramp.colors[Math.min(ramp.colors.length - 1, Math.floor(normH * ramp.colors.length))]!;

      // Contour line accent
      if (isContour) {
        ch = binHere !== binDown && binHere !== binRight ? '+' : binHere !== binDown ? '-' : '|';
        fg = flatColorMode ? VGA.WHITE : ramp.colors[ramp.colors.length - 1]!;
      }

      // Hazard overlay (distinct glyphs + single dim warning color VGA.RED / YELLOW)
      if ((haz & TILE_HAZARD_LAVA) !== 0) {
        ch = '!';
        fg = flatColorMode ? VGA.WHITE : VGA.BRIGHT_RED;
      } else if ((haz & TILE_HAZARD_LIQUID) !== 0) {
        ch = '~';
        fg = flatColorMode ? VGA.LIGHT_GRAY : ramp.colors[0]!;
      } else if ((haz & TILE_HAZARD_STEEP) !== 0) {
        ch = '^';
        fg = flatColorMode ? VGA.LIGHT_GRAY : VGA.RED;
      } else if ((haz & TILE_HAZARD_BOULDER) !== 0) {
        ch = '*';
        fg = flatColorMode ? VGA.LIGHT_GRAY : VGA.BROWN;
      }

      buf.put(x + col, y + row, ch, fg, VGA.BLACK);
    }
  }

  const enuToScreen = (eM: number, nM: number): { c: number; r: number } => ({
    c: Math.round(cx + (eM - opts.centerEastM) / metersPerCell),
    r: Math.round(cy - (nM - opts.centerNorthM) / (metersPerCell * cellAspectRatio)),
  });

  // Footprint/rover trail
  if (explorer) {
    for (const pt of explorer.trail) {
      const p = enuToScreen(pt.eastM, pt.northM);
      buf.putClipped(p.c, p.r, ':', VGA.CYAN, VGA.BLACK, x, y, x + w, y + h);
    }
  }

  // Real landing sites within map extent
  const realSites = getRealSitesForBody(desc.id);
  for (const s of realSites) {
    // Convert real site lat/lon offset into current frame roughly for nearby markers
    const dLatM = ((s.latDeg - frame.latDeg) * Math.PI * desc.radiusM) / 180;
    const dLonM =
      (((s.lonDeg - frame.lonDeg + 540) % 360) - 180) *
      ((Math.PI * desc.radiusM * Math.cos((frame.latDeg * Math.PI) / 180)) / 180);
    if (Math.hypot(dLatM, dLonM) < w * metersPerCell * 0.75) {
      const p = enuToScreen(dLonM, dLatM);
      buf.putClipped(p.c, p.r, '*', VGA.YELLOW, VGA.BLACK, x, y, x + w, y + h);
      buf.textClipped(p.c + 1, p.r, s.name.split(' ')[0]!, VGA.YELLOW, VGA.BLACK, x, y, x + w, y + h);
    }
  }

  // Chosen Landing Site Flag at (0, 0)
  const sitePos = enuToScreen(0, 0);
  buf.putClipped(sitePos.c, sitePos.r, 'P', VGA.BRIGHT_GREEN, VGA.BLACK, x, y, x + w, y + h);
  buf.textClipped(sitePos.c + 1, sitePos.r, opts.siteName ? opts.siteName.slice(0, 14) : 'TARGET', VGA.BRIGHT_GREEN, VGA.BLACK, x, y, x + w, y + h);

  // Predicted dotted flight path + Lander heading marker
  if (lander) {
    for (const pt of lander.predictedPathEnu) {
      const pp = enuToScreen(pt.eastM, pt.northM);
      buf.putClipped(pp.c, pp.r, '.', VGA.YELLOW, VGA.BLACK, x, y, x + w, y + h);
    }
    const lp = enuToScreen(lander.eastM, lander.northM);
    const dirGlyph =
      lander.yawDeg >= 315 || lander.yawDeg < 45
        ? '^'
        : lander.yawDeg < 135
          ? '>'
          : lander.yawDeg < 225
            ? 'v'
            : '<';
    buf.putClipped(lp.c, lp.r, dirGlyph, VGA.BRIGHT_CYAN, VGA.BLACK, x, y, x + w, y + h);
  }

  if (explorer) {
    const ep = enuToScreen(explorer.eastM, explorer.northM);
    buf.putClipped(ep.c, ep.r, '@', VGA.WHITE, VGA.BLACK, x, y, x + w, y + h);
  }

  // Scale bar + contour step + North indicator
  const scaleCells = 10;
  const scaleM = scaleCells * metersPerCell;
  const scaleLabel = scaleM >= 1000 ? `${(scaleM / 1000).toFixed(1)} km` : `${Math.round(scaleM)} m`;
  buf.textClipped(
    x + 1,
    y + h - 2,
    `|${'─'.repeat(scaleCells)}| ${scaleLabel} | Contour:${contourStepM}m | [+/-]Zoom`,
    VGA.WHITE,
    VGA.BLACK,
    x,
    y,
    x + w,
    y + h
  );
  buf.textClipped(x + w - 5, y + 1, 'N ^', VGA.BRIGHT_CYAN, VGA.BLACK, x, y, x + w, y + h);

  if (tileCache.isForming) {
    buf.textClipped(x + 1, y + 1, '[FORMING]', VGA.YELLOW, VGA.BLACK, x, y, x + w, y + h);
  }
}
