import type { AsciiCellBuffer } from './cellRenderer';
import { GALAXY_CONFIG, VGA, type VgaColor } from './config';

/**
 * ============================================================================
 * ASCII GALAXY — 3D ORBIT CAMERA, PROJECTION, DEPTH BUFFER & 3D GIZMOS
 *
 * All projection math operates strictly in floating-origin camera-relative
 * coordinates `(dx, dy, dz)` so rotation retains full float64 precision at
 * every scale from 100,000 ly down to 1 m/cell.
 * ============================================================================
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface CameraBasis3D {
  R: Vec3; // Screen right (+X at yaw=0)
  U: Vec3; // Screen up (-Y at yaw=0, pitch=90; +Z at pitch=0)
  E: Vec3; // Eye direction (toward camera; +Z at pitch=90)
}

export interface Camera3DState {
  yawDeg: number;
  pitchDeg: number;
  perspective: boolean;
  unitsPerCell: number;
  centerCol: number;
  centerRow: number;
  focalCells: number;
  nearCells: number;
  farCells: number;
  cellAspect: number;
  basis: CameraBasis3D;
  nanInfCount: number;
}

export interface ProjectedPoint3D {
  col: number;
  row: number;
  depth: number; // In units of cells (+ closer to camera, - farther)
  scale: number; // Pixels/cells per world unit
  visible: boolean;
}

export function wrapDeg360(deg: number): number {
  let d = deg % 360;
  if (d < 0) d += 360;
  return d;
}

export function clampPitchDeg(deg: number): number {
  return Math.max(-90, Math.min(90, deg));
}

/**
 * Builds orthonormal camera basis (R, U, E) from (yawDeg, pitchDeg).
 * At yaw = 0 deg, pitch = +90 deg:
 *   R = (1, 0, 0), U = (0, -1, 0), E = (0, 0, +1) -> exact 2D top-down match!
 * At pitch = 0 deg:
 *   U = (0, 0, +1) (Galactic / Ecliptic North is screen UP), side-on profile!
 */
export function buildOrbitCameraBasis(yawDeg: number, pitchDeg: number): CameraBasis3D {
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);

  const R: Vec3 = { x: cosY, y: sinY, z: 0 };
  const U: Vec3 = { x: sinY * sinP, y: -cosY * sinP, z: cosP };
  const E: Vec3 = { x: -sinY * cosP, y: cosY * cosP, z: sinP };

  return { R, U, E };
}

export function createCamera3D(
  yawDeg: number,
  pitchDeg: number,
  perspective: boolean,
  unitsPerCell: number,
  centerCol: number,
  centerRow: number,
  innerW: number,
  cellAspect: number = GALAXY_CONFIG.cellAspectRatio,
  focusSpanCells = 0
): Camera3DState {
  const safeUnits = Number.isFinite(unitsPerCell) && unitsPerCell > 0 ? unitsPerCell : 1;
  const safeW = Number.isFinite(innerW) && innerW > 0 ? innerW : 80;
  const safeSpan = Number.isFinite(focusSpanCells) && focusSpanCells > 0 ? focusSpanCells : 0;
  // Adaptive virtual camera distance: stays clear of large zoomed-in discs/orbits
  const focalCells = Math.max(80, safeW * 1.45, safeSpan * 2.2);
  // Adaptive near plane: tiny fraction of focal distance, always strictly < focus distance
  const nearCells = Math.max(0.05, Math.min(2.0, focalCells * 0.012));
  const farCells = Math.max(1e6, focalCells * 250);
  const safeYaw = Number.isFinite(yawDeg) ? wrapDeg360(yawDeg) : 0;
  const safePitch = Number.isFinite(pitchDeg) ? clampPitchDeg(pitchDeg) : 90;

  return {
    yawDeg: safeYaw,
    pitchDeg: safePitch,
    perspective,
    unitsPerCell: safeUnits,
    centerCol: Number.isFinite(centerCol) ? centerCol : 40,
    centerRow: Number.isFinite(centerRow) ? centerRow : 24,
    focalCells,
    nearCells,
    farCells,
    cellAspect: Number.isFinite(cellAspect) && cellAspect > 0.2 ? cellAspect : GALAXY_CONFIG.cellAspectRatio,
    basis: buildOrbitCameraBasis(safeYaw, safePitch),
    nanInfCount: 0,
  };
}

/**
 * Projects camera-relative `(dx, dy, dz)` into screen `(col, row)` and cell depth.
 */
export function projectRelative3D(
  cam: Camera3DState,
  dx: number,
  dy: number,
  dz: number
): ProjectedPoint3D {
  if (
    !Number.isFinite(dx) ||
    !Number.isFinite(dy) ||
    !Number.isFinite(dz) ||
    !Number.isFinite(cam.unitsPerCell) ||
    cam.unitsPerCell <= 0
  ) {
    cam.nanInfCount++;
    return { col: 0, row: 0, depth: 0, scale: 0, visible: false };
  }

  const { R, U, E } = cam.basis;
  const xCam = dx * R.x + dy * R.y + dz * R.z;
  const yCam = dx * U.x + dy * U.y + dz * U.z;
  const zCam = dx * E.x + dy * E.y + dz * E.z;

  const xCells = xCam / cam.unitsPerCell;
  const yCells = yCam / cam.unitsPerCell;
  const zCells = zCam / cam.unitsPerCell;

  if (!Number.isFinite(xCells) || !Number.isFinite(yCells) || !Number.isFinite(zCells)) {
    cam.nanInfCount++;
    return { col: 0, row: 0, depth: 0, scale: 0, visible: false };
  }

  if (!cam.perspective) {
    const col = cam.centerCol + xCells;
    const row = cam.centerRow - yCells / cam.cellAspect;
    if (!Number.isFinite(col) || !Number.isFinite(row)) {
      cam.nanInfCount++;
      return { col: 0, row: 0, depth: zCells, scale: 0, visible: false };
    }
    return {
      col,
      row,
      depth: zCells,
      scale: 1 / cam.unitsPerCell,
      visible: true,
    };
  }

  const denom = cam.focalCells - zCells;
  if (denom <= cam.nearCells) {
    return { col: 0, row: 0, depth: zCells, scale: 0, visible: false };
  }
  if (denom > cam.farCells) {
    return { col: 0, row: 0, depth: zCells, scale: 0, visible: false };
  }

  const perspFactor = Math.min(40, cam.focalCells / denom);
  const col = cam.centerCol + xCells * perspFactor;
  const row = cam.centerRow - (yCells * perspFactor) / cam.cellAspect;
  const scale = perspFactor / cam.unitsPerCell;
  if (!Number.isFinite(col) || !Number.isFinite(row) || !Number.isFinite(scale)) {
    cam.nanInfCount++;
    return { col: 0, row: 0, depth: zCells, scale: 0, visible: false };
  }

  return {
    col,
    row,
    depth: zCells,
    scale,
    visible: true,
  };
}

/**
 * Maps a VGA color to its darker same-hue family entry for far-depth cues (no fog/glow).
 */
export function dimVgaColor(fg: VgaColor, level: 1 | 2 = 1): VgaColor {
  if (level >= 2) {
    switch (fg) {
      case VGA.WHITE:
      case VGA.LIGHT_GRAY:
      case VGA.DARK_GRAY:
        return VGA.DARK_GRAY;
      case VGA.BRIGHT_BLUE:
      case VGA.BLUE:
        return VGA.BLUE;
      case VGA.BRIGHT_GREEN:
      case VGA.GREEN:
        return VGA.DARK_GRAY;
      case VGA.BRIGHT_CYAN:
      case VGA.CYAN:
        return VGA.BLUE;
      case VGA.BRIGHT_RED:
      case VGA.RED:
        return VGA.RED;
      case VGA.BRIGHT_MAGENTA:
      case VGA.MAGENTA:
        return VGA.MAGENTA;
      case VGA.YELLOW:
      case VGA.BROWN:
        return VGA.BROWN;
      default:
        return VGA.DARK_GRAY;
    }
  }
  switch (fg) {
    case VGA.WHITE:
      return VGA.LIGHT_GRAY;
    case VGA.LIGHT_GRAY:
      return VGA.DARK_GRAY;
    case VGA.BRIGHT_BLUE:
      return VGA.BLUE;
    case VGA.BRIGHT_GREEN:
      return VGA.GREEN;
    case VGA.BRIGHT_CYAN:
      return VGA.CYAN;
    case VGA.BRIGHT_RED:
      return VGA.RED;
    case VGA.BRIGHT_MAGENTA:
      return VGA.MAGENTA;
    case VGA.YELLOW:
      return VGA.BROWN;
    default:
      return VGA.DARK_GRAY;
  }
}

export function applyDepthDimming(
  fg: VgaColor,
  glyph: string,
  depthCells: number,
  halfSpanCells: number
): { fg: VgaColor; glyph: string } {
  const norm = depthCells / Math.max(10, halfSpanCells);
  if (norm < -0.45) {
    const lightGlyph = glyph === '@' || glyph === 'O' || glyph === '*' ? '+' : glyph === '+' ? '.' : glyph;
    return { fg: VGA.DARK_GRAY, glyph: lightGlyph };
  }
  if (norm < -0.15) {
    const lightGlyph = glyph === 'O' ? '*' : glyph === '*' ? '+' : glyph;
    return { fg: dimVgaColor(fg, 1), glyph: lightGlyph };
  }
  return { fg, glyph };
}

/**
 * Per-cell Z-buffer wrapper over AsciiCellBuffer.
 */
export class AsciiDepthBuffer {
  public readonly buf: AsciiCellBuffer;
  public readonly zBuf: Float32Array;

  constructor(buf: AsciiCellBuffer) {
    this.buf = buf;
    this.zBuf = new Float32Array(buf.cols * buf.rows);
    this.clearDepth();
  }

  public clearDepth(): void {
    this.zBuf.fill(-1e30);
  }

  public put3D(
    col: number,
    row: number,
    depth: number,
    ch: string,
    fg: VgaColor,
    bg: VgaColor,
    x0: number,
    y0: number,
    x1: number,
    y1: number
  ): boolean {
    const ix = Math.round(col);
    const iy = Math.round(row);
    if (ix < x0 || ix >= x1 || iy < y0 || iy >= y1) return false;
    if (ix < 0 || ix >= this.buf.cols || iy < 0 || iy >= this.buf.rows) return false;
    const idx = iy * this.buf.cols + ix;
    if (depth < this.zBuf[idx]!) return false;
    this.zBuf[idx] = depth;
    this.buf.put(ix, iy, ch, fg, bg);
    return true;
  }

  public drawLine3D(
    p0: ProjectedPoint3D,
    p1: ProjectedPoint3D,
    ch: string,
    fg: VgaColor,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    dashStep = 1
  ): void {
    if (!p0.visible || !p1.visible) return;
    let c0 = p0.col;
    let r0 = p0.row;
    let c1 = p1.col;
    let r1 = p1.row;
    if (!Number.isFinite(c0) || !Number.isFinite(r0) || !Number.isFinite(c1) || !Number.isFinite(r1)) {
      return;
    }

    // Liang-Barsky clip to viewport box with small margin so zoomed segments don't blow step budget
    let t0 = 0;
    let t1 = 1;
    const dc = c1 - c0;
    const dr = r1 - r0;
    const minC = x0 - 1;
    const maxC = x1 + 1;
    const minR = y0 - 1;
    const maxR = y1 + 1;
    const edges: [number, number][] = [
      [-dc, c0 - minC],
      [dc, maxC - c0],
      [-dr, r0 - minR],
      [dr, maxR - r0],
    ];
    for (let e = 0; e < 4; e++) {
      const [p, q] = edges[e]!;
      if (Math.abs(p) < 1e-9) {
        if (q < 0) return;
      } else {
        const u = q / p;
        if (p < 0) {
          if (u > t1) return;
          if (u > t0) t0 = u;
        } else {
          if (u < t0) return;
          if (u < t1) t1 = u;
        }
      }
    }

    const sc0 = Math.round(c0 + dc * t0);
    const sr0 = Math.round(r0 + dr * t0);
    const sc1 = Math.round(c0 + dc * t1);
    const sr1 = Math.round(r0 + dr * t1);
    const sd0 = p0.depth + (p1.depth - p0.depth) * t0;
    const sd1 = p0.depth + (p1.depth - p0.depth) * t1;

    const steps = Math.max(1, Math.min(300, Math.max(Math.abs(sc1 - sc0), Math.abs(sr1 - sr0))));
    for (let i = 0; i <= steps; i++) {
      if (dashStep > 1 && i % dashStep !== 0) continue;
      const t = i / steps;
      const col = sc0 + (sc1 - sc0) * t;
      const row = sr0 + (sr1 - sr0) * t;
      const depth = sd0 + (sd1 - sd0) * t;
      this.put3D(col, row, depth, ch, fg, VGA.BLACK, x0, y0, x1, y1);
    }
  }
}

/**
 * Draws a faint dotted reference grid on the zRel = planeZ plane around camera center.
 */
export function renderGroundGrid3D(
  db: AsciiDepthBuffer,
  cam: Camera3DState,
  gridStepUnits: number,
  gridHalfSteps: number,
  planeDz: number,
  camCenterX: number,
  camCenterY: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): void {
  const snapX = Math.round(camCenterX / gridStepUnits) * gridStepUnits;
  const snapY = Math.round(camCenterY / gridStepUnits) * gridStepUnits;
  const totalLines = gridHalfSteps;

  for (let gx = -totalLines; gx <= totalLines; gx++) {
    const wx = snapX + gx * gridStepUnits;
    const dx = wx - camCenterX;
    const isMajorX = Math.abs(wx) < gridStepUnits * 0.25;
    for (let gy = -totalLines; gy <= totalLines; gy++) {
      const wy = snapY + gy * gridStepUnits;
      const dy = wy - camCenterY;
      const isMajorY = Math.abs(wy) < gridStepUnits * 0.25;

      // Grid node '+'
      const pNode = projectRelative3D(cam, dx, dy, planeDz);
      if (pNode.visible) {
        const nodeFg = isMajorX && isMajorY ? VGA.CYAN : VGA.DARK_GRAY;
        db.put3D(pNode.col, pNode.row, pNode.depth - 0.5, isMajorX || isMajorY ? '+' : '.', nodeFg, VGA.BLACK, x0, y0, x1, y1);
      }

      // Sparse intermediate dots along X and Y grid lines
      if (gx < totalLines) {
        const subPts = 3;
        for (let s = 1; s < subPts; s++) {
          const sx = dx + (s / subPts) * gridStepUnits;
          const ps = projectRelative3D(cam, sx, dy, planeDz);
          if (ps.visible) {
            db.put3D(ps.col, ps.row, ps.depth - 0.6, '.', isMajorY ? VGA.BLUE : VGA.DARK_GRAY, VGA.BLACK, x0, y0, x1, y1);
          }
        }
      }
      if (gy < totalLines) {
        const subPts = 3;
        for (let s = 1; s < subPts; s++) {
          const sy = dy + (s / subPts) * gridStepUnits;
          const ps = projectRelative3D(cam, dx, sy, planeDz);
          if (ps.visible) {
            db.put3D(ps.col, ps.row, ps.depth - 0.6, '.', isMajorX ? VGA.BLUE : VGA.DARK_GRAY, VGA.BLACK, x0, y0, x1, y1);
          }
        }
      }
    }
  }
}

/**
 * Draws a vertical dotted drop line from relative `(dx, dy, dz)` to reference plane `planeDz`.
 */
export function renderDropLine3D(
  db: AsciiDepthBuffer,
  cam: Camera3DState,
  dx: number,
  dy: number,
  dz: number,
  planeDz: number,
  aboveColor: VgaColor,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): void {
  const pObj = projectRelative3D(cam, dx, dy, dz);
  const pPlane = projectRelative3D(cam, dx, dy, planeDz);
  if (!pObj.visible || !pPlane.visible) return;
  const distCells = Math.hypot(pObj.col - pPlane.col, pObj.row - pPlane.row);
  if (distCells < 1.2) return;

  const isAbove = dz >= planeDz;
  const lineFg = isAbove ? aboveColor : dimVgaColor(aboveColor, 2);
  db.drawLine3D(pObj, pPlane, ':', lineFg, x0, y0, x1, y1, 2);
  db.put3D(pPlane.col, pPlane.row, pPlane.depth - 0.1, '+', lineFg, VGA.BLACK, x0, y0, x1, y1);
}

/**
 * Draws a translucent-looking dotted 3D bounding box for the active Z-slab.
 */
export function renderSlabBox3D(
  db: AsciiDepthBuffer,
  cam: Camera3DState,
  halfWidthUnits: number,
  zMinRel: number,
  zMaxRel: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): void {
  const corners: Vec3[] = [
    { x: -halfWidthUnits, y: -halfWidthUnits, z: zMinRel },
    { x: halfWidthUnits, y: -halfWidthUnits, z: zMinRel },
    { x: halfWidthUnits, y: halfWidthUnits, z: zMinRel },
    { x: -halfWidthUnits, y: halfWidthUnits, z: zMinRel },
    { x: -halfWidthUnits, y: -halfWidthUnits, z: zMaxRel },
    { x: halfWidthUnits, y: -halfWidthUnits, z: zMaxRel },
    { x: halfWidthUnits, y: halfWidthUnits, z: zMaxRel },
    { x: -halfWidthUnits, y: halfWidthUnits, z: zMaxRel },
  ];
  const proj = corners.map((c) => projectRelative3D(cam, c.x, c.y, c.z));
  const edges: [number, number][] = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  for (let i = 0; i < edges.length; i++) {
    const [a, b] = edges[i]!;
    const fg = i >= 4 && i < 8 ? VGA.CYAN : VGA.DARK_GRAY;
    db.drawLine3D(proj[a]!, proj[b]!, '.', fg, x0, y0, x1, y1, 2);
  }
}

/**
 * Renders a small 3-axis orientation gizmo (X, Y, Z + UP) in the map corner.
 */
export function renderAxisGizmo3D(
  buf: AsciiCellBuffer,
  cam: Camera3DState,
  gx: number,
  gy: number
): void {
  const w = 13;
  const h = 7;
  buf.box(gx, gy, w, h, {
    fg: VGA.DARK_GRAY,
    bg: VGA.BLACK,
    fillChar: ' ',
    title: 'AXES',
    titleFg: VGA.CYAN,
  });
  buf.reserveLabelRect(gx, gy, w, h);

  const oc = gx + 6;
  const or = gy + 3;
  buf.put(oc, or, '+', VGA.WHITE, VGA.BLACK);

  const axes: { vec: Vec3; label: string; fg: VgaColor }[] = [
    { vec: { x: 1, y: 0, z: 0 }, label: 'X', fg: VGA.BRIGHT_RED },
    { vec: { x: 0, y: 1, z: 0 }, label: 'Y', fg: VGA.BRIGHT_GREEN },
    { vec: { x: 0, y: 0, z: 1 }, label: 'Z', fg: VGA.BRIGHT_CYAN },
  ];

  const { R, U } = cam.basis;
  for (const ax of axes) {
    const sx = ax.vec.x * R.x + ax.vec.y * R.y + ax.vec.z * R.z;
    const sy = ax.vec.x * U.x + ax.vec.y * U.y + ax.vec.z * U.z;
    const lenCols = 4.2;
    const ec = Math.round(oc + sx * lenCols);
    const er = Math.round(or - (sy * lenCols) / cam.cellAspect);
    buf.drawLine(oc, or, ec, er, '.', ax.fg, gx + 1, gy + 1, gx + w - 1, gy + h - 1);
    buf.putClipped(ec, er, ax.label, ax.fg, VGA.BLACK, gx + 1, gy + 1, gx + w - 1, gy + h - 1);
  }

  buf.text(gx + 1, gy + h - 2, '^UP', VGA.DARK_GRAY, VGA.BLACK);
}

/**
 * Draws faint round dotted concentric reference rings on the galactic midplane (every 10,000 ly).
 */
export function renderGalacticRings3D(
  db: AsciiDepthBuffer,
  cam: Camera3DState,
  radiiLy: readonly number[],
  planeDz: number,
  camCenterX: number,
  camCenterY: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): void {
  for (let ri = 0; ri < radiiLy.length; ri++) {
    const r = radiiLy[ri]!;
    const segs = Math.max(48, Math.min(180, Math.round(r / 420)));
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const dx = r * Math.cos(a) - camCenterX;
      const dy = r * Math.sin(a) - camCenterY;
      const p = projectRelative3D(cam, dx, dy, planeDz);
      if (!p.visible) continue;
      if (p.col < x0 || p.col >= x1 || p.row < y0 || p.row >= y1) continue;
      db.put3D(p.col, p.row, -1e6, '.', VGA.DARK_GRAY, VGA.BLACK, x0, y0, x1, y1);
    }
  }
}

/**
 * Draws the 3D density grid's full bounding box as a dotted debug outline ([F9]).
 */
export function renderGridBoundingBox3D(
  db: AsciiDepthBuffer,
  cam: Camera3DState,
  offsetX: number,
  offsetY: number,
  offsetZ: number,
  halfXY: number,
  halfZ: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): void {
  const corners: Vec3[] = [
    { x: offsetX - halfXY, y: offsetY - halfXY, z: offsetZ - halfZ },
    { x: offsetX + halfXY, y: offsetY - halfXY, z: offsetZ - halfZ },
    { x: offsetX + halfXY, y: offsetY + halfXY, z: offsetZ - halfZ },
    { x: offsetX - halfXY, y: offsetY + halfXY, z: offsetZ - halfZ },
    { x: offsetX - halfXY, y: offsetY - halfXY, z: offsetZ + halfZ },
    { x: offsetX + halfXY, y: offsetY - halfXY, z: offsetZ + halfZ },
    { x: offsetX + halfXY, y: offsetY + halfXY, z: offsetZ + halfZ },
    { x: offsetX - halfXY, y: offsetY + halfXY, z: offsetZ + halfZ },
  ];
  const proj = corners.map((c) => projectRelative3D(cam, c.x, c.y, c.z));
  const edges: [number, number][] = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  for (let i = 0; i < edges.length; i++) {
    const [a, b] = edges[i]!;
    const fg = i >= 4 && i < 8 ? VGA.YELLOW : VGA.DARK_GRAY;
    db.drawLine3D(proj[a]!, proj[b]!, '.', fg, x0, y0, x1, y1, 2);
  }
}
