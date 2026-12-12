import {
  DITHER_LARGE_FACES,
  FOV_DEG,
  LIGHT_AMBIENT,
  LIGHT_DIFFUSE,
  LIGHT_DIR,
  RAMPS,
  SCREEN_H,
  SCREEN_W,
  SHADE_BANDS,
  SNAP_VERTICES_TO_WHOLE_PIXELS,
  UI_COL,
  Z_FAR,
  Z_NEAR,
} from './constants';
import type { MeshData } from './models';

/**
 * ============================================================================
 * 3D CHESS — 320x200 VGA SOFTWARE 3D RASTERIZER (NO WEBGL / NO THREE.JS)
 * Pure typed-array triangle rasterizer with 256-color 6-bit DAC VGA palette,
 * 16-bit Uint16Array z-buffer, near-plane clipping, back-face culling,
 * flat banded shading, optional vertex snapping, stippled ellipse shadows,
 * and an 8x8 DOS bitmap font.
 * ============================================================================
 */

export interface CameraState {
  yaw: number;
  pitch: number;
  dist: number;
  targetX: number;
  targetY: number;
  targetZ: number;
}

export interface CameraBasis {
  posX: number;
  posY: number;
  posZ: number;
  rx: number;
  ry: number;
  rz: number;
  ux: number;
  uy: number;
  uz: number;
  fx: number;
  fy: number;
  fz: number;
  focalPx: number;
}

// 2x2 ordered Bayer thresholds (used sparingly on large flat faces)
const BAYER_2X2 = [0, 2, 3, 1];

// Built-in 8x8 DOS ROM-style bitmap font (8 bytes per glyph, MSB left)
const FONT_8X8: Record<string, readonly number[]> = {
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  '0': [0x3c, 0x66, 0x6e, 0x76, 0x66, 0x66, 0x3c, 0x00],
  '1': [0x18, 0x38, 0x18, 0x18, 0x18, 0x18, 0x7e, 0x00],
  '2': [0x3c, 0x66, 0x06, 0x1c, 0x30, 0x60, 0x7e, 0x00],
  '3': [0x3c, 0x66, 0x06, 0x1c, 0x06, 0x66, 0x3c, 0x00],
  '4': [0x0c, 0x1c, 0x3c, 0x6c, 0x7e, 0x0c, 0x0c, 0x00],
  '5': [0x7e, 0x60, 0x7c, 0x06, 0x06, 0x66, 0x3c, 0x00],
  '6': [0x1c, 0x30, 0x60, 0x7c, 0x66, 0x66, 0x3c, 0x00],
  '7': [0x7e, 0x66, 0x0c, 0x18, 0x18, 0x18, 0x18, 0x00],
  '8': [0x3c, 0x66, 0x66, 0x3c, 0x66, 0x66, 0x3c, 0x00],
  '9': [0x3c, 0x66, 0x66, 0x3e, 0x06, 0x0c, 0x38, 0x00],
  'A': [0x18, 0x3c, 0x66, 0x7e, 0x66, 0x66, 0x66, 0x00],
  'B': [0x7c, 0x66, 0x66, 0x7c, 0x66, 0x66, 0x7c, 0x00],
  'C': [0x3c, 0x66, 0x60, 0x60, 0x60, 0x66, 0x3c, 0x00],
  'D': [0x78, 0x6c, 0x66, 0x66, 0x66, 0x6c, 0x78, 0x00],
  'E': [0x7e, 0x60, 0x60, 0x78, 0x60, 0x60, 0x7e, 0x00],
  'F': [0x7e, 0x60, 0x60, 0x78, 0x60, 0x60, 0x60, 0x00],
  'G': [0x3c, 0x66, 0x60, 0x6e, 0x66, 0x66, 0x3e, 0x00],
  'H': [0x66, 0x66, 0x66, 0x7e, 0x66, 0x66, 0x66, 0x00],
  'I': [0x3c, 0x18, 0x18, 0x18, 0x18, 0x18, 0x3c, 0x00],
  'J': [0x1e, 0x0c, 0x0c, 0x0c, 0x6c, 0x6c, 0x38, 0x00],
  'K': [0x66, 0x6c, 0x78, 0x70, 0x78, 0x6c, 0x66, 0x00],
  'L': [0x60, 0x60, 0x60, 0x60, 0x60, 0x60, 0x7e, 0x00],
  'M': [0x63, 0x77, 0x7f, 0x6b, 0x63, 0x63, 0x63, 0x00],
  'N': [0x66, 0x76, 0x7e, 0x7e, 0x6e, 0x66, 0x66, 0x00],
  'O': [0x3c, 0x66, 0x66, 0x66, 0x66, 0x66, 0x3c, 0x00],
  'P': [0x7c, 0x66, 0x66, 0x7c, 0x60, 0x60, 0x60, 0x00],
  'Q': [0x3c, 0x66, 0x66, 0x66, 0x6e, 0x3c, 0x0e, 0x00],
  'R': [0x7c, 0x66, 0x66, 0x7c, 0x78, 0x6c, 0x66, 0x00],
  'S': [0x3c, 0x66, 0x60, 0x3c, 0x06, 0x66, 0x3c, 0x00],
  'T': [0x7e, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x00],
  'U': [0x66, 0x66, 0x66, 0x66, 0x66, 0x66, 0x3c, 0x00],
  'V': [0x66, 0x66, 0x66, 0x66, 0x66, 0x3c, 0x18, 0x00],
  'W': [0x63, 0x63, 0x63, 0x6b, 0x7f, 0x77, 0x63, 0x00],
  'X': [0x66, 0x66, 0x3c, 0x18, 0x3c, 0x66, 0x66, 0x00],
  'Y': [0x66, 0x66, 0x66, 0x3c, 0x18, 0x18, 0x18, 0x00],
  'Z': [0x7e, 0x06, 0x0c, 0x18, 0x30, 0x60, 0x7e, 0x00],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x18, 0x18, 0x00],
  ',': [0x00, 0x00, 0x00, 0x00, 0x00, 0x18, 0x18, 0x30],
  ':': [0x00, 0x00, 0x18, 0x00, 0x00, 0x18, 0x00, 0x00],
  '-': [0x00, 0x00, 0x00, 0x7e, 0x00, 0x00, 0x00, 0x00],
  '+': [0x00, 0x18, 0x18, 0x7e, 0x18, 0x18, 0x00, 0x00],
  '/': [0x02, 0x06, 0x0c, 0x18, 0x30, 0x60, 0x40, 0x00],
  '(': [0x0c, 0x18, 0x30, 0x30, 0x30, 0x18, 0x0c, 0x00],
  ')': [0x30, 0x18, 0x0c, 0x0c, 0x0c, 0x18, 0x30, 0x00],
  '[': [0x3c, 0x30, 0x30, 0x30, 0x30, 0x30, 0x3c, 0x00],
  ']': [0x3c, 0x0c, 0x0c, 0x0c, 0x0c, 0x0c, 0x3c, 0x00],
  '=': [0x00, 0x00, 0x7e, 0x00, 0x7e, 0x00, 0x00, 0x00],
  '!': [0x18, 0x18, 0x18, 0x18, 0x18, 0x00, 0x18, 0x00],
  '?': [0x3c, 0x66, 0x06, 0x0c, 0x18, 0x00, 0x18, 0x00],
  '#': [0x24, 0x7e, 0x24, 0x24, 0x7e, 0x24, 0x00, 0x00],
  '>': [0x60, 0x30, 0x18, 0x0c, 0x18, 0x30, 0x60, 0x00],
  '<': [0x0c, 0x18, 0x30, 0x60, 0x30, 0x18, 0x0c, 0x00],
  '*': [0x00, 0x66, 0x3c, 0xff, 0x3c, 0x66, 0x00, 0x00],
  "'": [0x18, 0x18, 0x30, 0x00, 0x00, 0x00, 0x00, 0x00],
  '_': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x7e, 0x00],
  '|': [0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x00],
};

/**
 * Builds an authentic 256-entry VGA DAC palette using 6-bit RGB values (0..63)
 * scaled to 8-bit (0..255), organized into 16-shade material ramps + UI colors.
 */
export function buildChessVgaPalette(): { dac6: Uint8Array; rgb8: Uint8Array } {
  const dac6 = new Uint8Array(256 * 3);
  const rgb8 = new Uint8Array(256 * 3);

  const set6 = (idx: number, r6: number, g6: number, b6: number): void => {
    const cr = Math.max(0, Math.min(63, Math.round(r6)));
    const cg = Math.max(0, Math.min(63, Math.round(g6)));
    const cb = Math.max(0, Math.min(63, Math.round(b6)));
    dac6[idx * 3] = cr;
    dac6[idx * 3 + 1] = cg;
    dac6[idx * 3 + 2] = cb;
    rgb8[idx * 3] = Math.round((cr * 255) / 63);
    rgb8[idx * 3 + 1] = Math.round((cg * 255) / 63);
    rgb8[idx * 3 + 2] = Math.round((cb * 255) / 63);
  };

  const fillRamp = (
    startIdx: number,
    low: readonly [number, number, number],
    high: readonly [number, number, number]
  ): void => {
    for (let i = 0; i < 16; i++) {
      const t = i / 15;
      set6(
        startIdx + i,
        low[0] + (high[0] - low[0]) * t,
        low[1] + (high[1] - low[1]) * t,
        low[2] + (high[2] - low[2]) * t
      );
    }
  };

  // 16-shade ramps (6-bit VGA DAC coordinates 0..63)
  fillRamp(RAMPS.LIGHT_GRAY, [14, 14, 15], [61, 61, 62]);
  fillRamp(RAMPS.DARK_GRAY, [6, 8, 12], [38, 42, 50]);
  fillRamp(RAMPS.OLIVE, [10, 11, 4], [48, 46, 16]);
  fillRamp(RAMPS.RED, [10, 2, 2], [58, 16, 14]);
  fillRamp(RAMPS.CYAN, [5, 14, 18], [26, 56, 61]);
  fillRamp(RAMPS.WOOD_DARK, [10, 5, 2], [40, 23, 10]);
  fillRamp(RAMPS.WOOD_LIGHT, [18, 13, 8], [57, 45, 31]);
  fillRamp(RAMPS.DARK_BLUE, [5, 7, 15], [22, 30, 54]);
  fillRamp(RAMPS.METALLIC, [10, 11, 14], [60, 62, 63]);

  // Remaining slots 144..239 filled with muted grays for safety
  for (let i = 144; i < 240; i++) {
    const v = Math.round(((i - 144) / 95) * 40);
    set6(i, v, v, v);
  }

  // Dedicated crisp VGA UI / void colors (240..255)
  set6(UI_COL.BLACK, 0, 0, 0);
  set6(UI_COL.WHITE, 63, 63, 63);
  set6(UI_COL.BLUE, 4, 11, 34);
  set6(UI_COL.BLUE_LIGHT, 10, 22, 52);
  set6(UI_COL.CYAN, 16, 54, 62);
  set6(UI_COL.YELLOW, 63, 56, 16);
  set6(UI_COL.GREEN, 14, 54, 24);
  set6(UI_COL.RED, 58, 14, 14);
  set6(UI_COL.GRAY, 42, 43, 46);
  set6(UI_COL.DARK_GRAY, 13, 14, 18);
  set6(UI_COL.AMBER, 62, 40, 10);
  set6(UI_COL.BORDER, 48, 52, 58);

  return { dac6, rgb8 };
}

interface ClipVert {
  x: number;
  y: number;
  z: number;
}

export class Vga3dRenderer {
  public readonly width = SCREEN_W;
  public readonly height = SCREEN_H;
  public readonly frameIdx = new Uint8Array(SCREEN_W * SCREEN_H);
  public readonly zBuf = new Uint16Array(SCREEN_W * SCREEN_H);
  public readonly rgba = new Uint8ClampedArray(SCREEN_W * SCREEN_H * 4);
  public readonly dac6: Uint8Array;
  public readonly rgb8: Uint8Array;

  public snapVertices = SNAP_VERTICES_TO_WHOLE_PIXELS;
  public ditherLargeFaces = DITHER_LARGE_FACES;

  private focalPx = (SCREEN_H * 0.5) / Math.tan(((FOV_DEG * Math.PI) / 180) * 0.5);
  private viewX = new Float32Array(1024);
  private viewY = new Float32Array(1024);
  private viewZ = new Float32Array(1024);

  private clipA: ClipVert[] = Array.from({ length: 10 }, () => ({ x: 0, y: 0, z: 0 }));
  private clipB: ClipVert[] = Array.from({ length: 10 }, () => ({ x: 0, y: 0, z: 0 }));

  constructor() {
    const pal = buildChessVgaPalette();
    this.dac6 = pal.dac6;
    this.rgb8 = pal.rgb8;
  }

  public clear(bgIdx = UI_COL.BLACK): void {
    this.frameIdx.fill(bgIdx);
    this.zBuf.fill(65535);
  }

  public clearDepth(): void {
    this.zBuf.fill(65535);
  }

  public buildCameraBasis(cam: CameraState): CameraBasis {
    const cosP = Math.cos(cam.pitch);
    const sinP = Math.sin(cam.pitch);
    const cosY = Math.cos(cam.yaw);
    const sinY = Math.sin(cam.yaw);

    // Camera positioned at spherical offset from target
    const posX = cam.targetX + cam.dist * cosP * sinY;
    const posY = cam.targetY + cam.dist * sinP;
    const posZ = cam.targetZ + cam.dist * cosP * cosY;

    let fx = cam.targetX - posX;
    let fy = cam.targetY - posY;
    let fz = cam.targetZ - posZ;
    const fLen = Math.hypot(fx, fy, fz) || 1;
    fx /= fLen;
    fy /= fLen;
    fz /= fLen;

    // right = normalize(cross(F, worldUp(0,1,0)))
    let rx = -fz;
    const ry = 0;
    let rz = fx;
    const rLen = Math.hypot(rx, rz) || 1;
    rx /= rLen;
    rz /= rLen;

    // up = cross(R, F)
    const ux = ry * fz - rz * fy;
    const uy = rz * fx - rx * fz;
    const uz = rx * fy - ry * fx;

    return {
      posX,
      posY,
      posZ,
      rx,
      ry,
      rz,
      ux,
      uy,
      uz,
      fx,
      fy,
      fz,
      focalPx: this.focalPx,
    };
  }

  public projectWorldPoint(
    wx: number,
    wy: number,
    wz: number,
    basis: CameraBasis
  ): { sx: number; sy: number; z: number } | null {
    const dx = wx - basis.posX;
    const dy = wy - basis.posY;
    const dz = wz - basis.posZ;
    const vz = dx * basis.fx + dy * basis.fy + dz * basis.fz;
    if (vz <= Z_NEAR) return null;
    const vx = dx * basis.rx + dy * basis.ry + dz * basis.rz;
    const vy = dx * basis.ux + dy * basis.uy + dz * basis.uz;
    return {
      sx: SCREEN_W * 0.5 + (vx / vz) * basis.focalPx,
      sy: SCREEN_H * 0.5 - (vy / vz) * basis.focalPx,
      z: vz,
    };
  }

  /**
   * 3D raycast from screen pixel (sx, sy) onto board plane y = 0.
   * Returns 0..7 file & rank or null if outside board.
   */
  public pickBoardSquare(
    sx: number,
    sy: number,
    basis: CameraBasis
  ): { file: number; rank: number } | null {
    const ndcX = (sx - SCREEN_W * 0.5) / basis.focalPx;
    const ndcY = (SCREEN_H * 0.5 - sy) / basis.focalPx;

    const dirX = basis.fx + basis.rx * ndcX + basis.ux * ndcY;
    const dirY = basis.fy + basis.ry * ndcX + basis.uy * ndcY;
    const dirZ = basis.fz + basis.rz * ndcX + basis.uz * ndcY;

    if (Math.abs(dirY) < 1e-5) return null;
    const t = -basis.posY / dirY;
    if (t <= 0) return null;

    const hitX = basis.posX + dirX * t;
    const hitZ = basis.posZ + dirZ * t;
    if (hitX < -4 || hitX >= 4 || hitZ < -4 || hitZ >= 4) return null;

    const file = Math.floor(hitX + 4);
    // z = +3.5 is rank 0 (Rank 1), z = -3.5 is rank 7 (Rank 8)
    const rank = Math.floor(4 - hitZ);
    if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
    return { file, rank };
  }

  private quantizeDepth16(z: number): number {
    const t = (z - Z_NEAR) / (Z_FAR - Z_NEAR);
    if (t <= 0) return 0;
    if (t >= 1) return 65534;
    return (t * 65534) | 0;
  }

  private ensureViewCapacity(vCount: number): void {
    if (this.viewX.length < vCount) {
      const cap = Math.max(vCount, this.viewX.length * 2);
      this.viewX = new Float32Array(cap);
      this.viewY = new Float32Array(cap);
      this.viewZ = new Float32Array(cap);
    }
  }

  /**
   * Renders a 3D MeshData with optional Y-axis rotation, scale, translation,
   * flat banded lighting into its 16-color ramp, near-plane clipping,
   * back-face culling, and 16-bit Z-buffering.
   */
  public drawMesh(
    mesh: MeshData,
    basis: CameraBasis,
    rampStart: number,
    tx: number,
    ty: number,
    tz: number,
    rotY = 0,
    scale = 1,
    rotX = 0,
    shadeBias = 0
  ): void {
    const vCount = mesh.verts.length / 3;
    this.ensureViewCapacity(vCount);

    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    const cosX = Math.cos(rotX);
    const sinX = Math.sin(rotX);

    const verts = mesh.verts;
    for (let i = 0; i < vCount; i++) {
      const lx = verts[i * 3] * scale;
      const ly0 = verts[i * 3 + 1] * scale;
      const lz0 = verts[i * 3 + 2] * scale;

      // Optional X tilt (for title logo), then Y rotation
      const ly = rotX !== 0 ? ly0 * cosX - lz0 * sinX : ly0;
      const lz = rotX !== 0 ? ly0 * sinX + lz0 * cosX : lz0;

      const wx = tx + (lx * cosY + lz * sinY);
      const wy = ty + ly;
      const wz = tz + (-lx * sinY + lz * cosY);

      const dx = wx - basis.posX;
      const dy = wy - basis.posY;
      const dz = wz - basis.posZ;

      this.viewX[i] = dx * basis.rx + dy * basis.ry + dz * basis.rz;
      this.viewY[i] = dx * basis.ux + dy * basis.uy + dz * basis.uz;
      this.viewZ[i] = dx * basis.fx + dy * basis.fy + dz * basis.fz;
    }

    const tris = mesh.tris;
    const normals = mesh.triNormals;
    const largeFlags = mesh.largeFaceFlags;
    const triCount = tris.length / 3;
    const ldx = LIGHT_DIR[0];
    const ldy = LIGHT_DIR[1];
    const ldz = LIGHT_DIR[2];

    for (let t = 0; t < triCount; t++) {
      const i0 = tris[t * 3];
      const i1 = tris[t * 3 + 1];
      const i2 = tris[t * 3 + 2];

      const z0 = this.viewZ[i0];
      const z1 = this.viewZ[i1];
      const z2 = this.viewZ[i2];
      if (z0 < Z_NEAR && z1 < Z_NEAR && z2 < Z_NEAR) continue;

      // Rotate face normal into world space for flat shading
      const nx0 = normals[t * 3];
      const ny0 = normals[t * 3 + 1];
      const nz0 = normals[t * 3 + 2];
      const ny = rotX !== 0 ? ny0 * cosX - nz0 * sinX : ny0;
      const nz1 = rotX !== 0 ? ny0 * sinX + nz0 * cosX : nz0;
      const wnx = nx0 * cosY + nz1 * sinY;
      const wny = ny;
      const wnz = -nx0 * sinY + nz1 * cosY;

      const ndl = Math.max(0, wnx * ldx + wny * ldy + wnz * ldz);
      const intensity = Math.max(0, Math.min(1, LIGHT_AMBIENT + ndl * LIGHT_DIFFUSE + shadeBias));

      // Band lighting into SHADE_BANDS discrete steps across ramp [1..15]
      const continuous = intensity * (SHADE_BANDS - 1);
      const band = Math.floor(continuous);
      const frac = continuous - band;
      const shadeLo = Math.min(15, 1 + Math.round((band / (SHADE_BANDS - 1)) * 14));
      const shadeHi = Math.min(15, 1 + Math.round((Math.min(SHADE_BANDS - 1, band + 1) / (SHADE_BANDS - 1)) * 14));
      const useDither =
        this.ditherLargeFaces &&
        largeFlags?.[t] === 1 &&
        shadeHi > shadeLo &&
        frac > 0.2 &&
        frac < 0.8;

      const cLo = rampStart + shadeLo;
      const cHi = rampStart + shadeHi;

      if (z0 >= Z_NEAR && z1 >= Z_NEAR && z2 >= Z_NEAR) {
        this.rasterizeViewTri(
          this.viewX[i0],
          this.viewY[i0],
          z0,
          this.viewX[i1],
          this.viewY[i1],
          z1,
          this.viewX[i2],
          this.viewY[i2],
          z2,
          cLo,
          useDither ? cHi : cLo,
          frac,
          basis.focalPx
        );
      } else {
        this.clipAndRasterizeTri(
          i0,
          i1,
          i2,
          cLo,
          useDither ? cHi : cLo,
          frac,
          basis.focalPx
        );
      }
    }
  }

  private clipAndRasterizeTri(
    i0: number,
    i1: number,
    i2: number,
    cLo: number,
    cHi: number,
    frac: number,
    focalPx: number
  ): void {
    const polyIn = this.clipA;
    polyIn[0].x = this.viewX[i0];
    polyIn[0].y = this.viewY[i0];
    polyIn[0].z = this.viewZ[i0];
    polyIn[1].x = this.viewX[i1];
    polyIn[1].y = this.viewY[i1];
    polyIn[1].z = this.viewZ[i1];
    polyIn[2].x = this.viewX[i2];
    polyIn[2].y = this.viewY[i2];
    polyIn[2].z = this.viewZ[i2];

    const polyOut = this.clipB;
    let outCount = 0;
    for (let i = 0; i < 3; i++) {
      const curr = polyIn[i];
      const prev = polyIn[(i + 2) % 3];
      const currIn = curr.z >= Z_NEAR;
      const prevIn = prev.z >= Z_NEAR;

      if (currIn !== prevIn) {
        const t = (Z_NEAR - prev.z) / (curr.z - prev.z);
        const d = polyOut[outCount++];
        d.x = prev.x + (curr.x - prev.x) * t;
        d.y = prev.y + (curr.y - prev.y) * t;
        d.z = Z_NEAR;
      }
      if (currIn) {
        const d = polyOut[outCount++];
        d.x = curr.x;
        d.y = curr.y;
        d.z = curr.z;
      }
    }

    for (let i = 1; i + 1 < outCount; i++) {
      this.rasterizeViewTri(
        polyOut[0].x,
        polyOut[0].y,
        polyOut[0].z,
        polyOut[i].x,
        polyOut[i].y,
        polyOut[i].z,
        polyOut[i + 1].x,
        polyOut[i + 1].y,
        polyOut[i + 1].z,
        cLo,
        cHi,
        frac,
        focalPx
      );
    }
  }

  private rasterizeViewTri(
    vx0: number,
    vy0: number,
    vz0: number,
    vx1: number,
    vy1: number,
    vz1: number,
    vx2: number,
    vy2: number,
    vz2: number,
    cLo: number,
    cHi: number,
    frac: number,
    focalPx: number
  ): void {
    let x0 = SCREEN_W * 0.5 + (vx0 / vz0) * focalPx;
    let y0 = SCREEN_H * 0.5 - (vy0 / vz0) * focalPx;
    let x1 = SCREEN_W * 0.5 + (vx1 / vz1) * focalPx;
    let y1 = SCREEN_H * 0.5 - (vy1 / vz1) * focalPx;
    let x2 = SCREEN_W * 0.5 + (vx2 / vz2) * focalPx;
    let y2 = SCREEN_H * 0.5 - (vy2 / vz2) * focalPx;

    if (this.snapVertices) {
      x0 = Math.round(x0);
      y0 = Math.round(y0);
      x1 = Math.round(x1);
      y1 = Math.round(y1);
      x2 = Math.round(x2);
      y2 = Math.round(y2);
    }

    // Back-face culling: outward 3D CCW faces project to negative screen area (+Y down)
    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (area >= -0.001) return;

    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(SCREEN_W - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(SCREEN_H - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (minX > maxX || minY > maxY) return;

    const iz0 = 1 / vz0;
    const iz1 = 1 / vz1;
    const iz2 = 1 / vz2;
    const invArea = 1 / area; // negative
    const useDither = cHi !== cLo;

    for (let py = minY; py <= maxY; py++) {
      const cy = py + 0.5;
      const row = py * SCREEN_W;
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5;
        // Edge weights normalized by negative area so inside >= 0
        const w0 = ((x1 - cx) * (y2 - cy) - (y1 - cy) * (x2 - cx)) * invArea;
        const w1 = ((x2 - cx) * (y0 - cy) - (y2 - cy) * (x0 - cx)) * invArea;
        const w2 = 1 - w0 - w1;
        if (w0 < -0.002 || w1 < -0.002 || w2 < -0.002) continue;

        const invZ = iz0 * w0 + iz1 * w1 + iz2 * w2;
        if (invZ <= 1e-6) continue;
        const d16 = this.quantizeDepth16(1 / invZ);
        const idx = row + px;
        if (d16 > this.zBuf[idx]) continue;

        this.zBuf[idx] = d16;
        if (useDither) {
          const threshold = (BAYER_2X2[((py & 1) << 1) | (px & 1)] + 0.5) / 4;
          this.frameIdx[idx] = frac > threshold ? cHi : cLo;
        } else {
          this.frameIdx[idx] = cLo;
        }
      }
    }
  }

  /**
   * Draws a 3D square border/marker flat onto the board surface (y = 0.006).
   */
  public drawBoardSquareHighlight(
    file: number,
    rank: number,
    basis: CameraBasis,
    colorIdx: number,
    inset = 0.06,
    filledCenter = false
  ): void {
    const cx = file - 3.5;
    const cz = 3.5 - rank;
    const h = 0.5 - inset;
    const y = 0.012;

    const p0 = this.projectWorldPoint(cx - h, y, cz + h, basis);
    const p1 = this.projectWorldPoint(cx + h, y, cz + h, basis);
    const p2 = this.projectWorldPoint(cx + h, y, cz - h, basis);
    const p3 = this.projectWorldPoint(cx - h, y, cz - h, basis);
    if (!p0 || !p1 || !p2 || !p3) return;

    const snap = (v: number) => (this.snapVertices ? Math.round(v) : v);
    const x0 = snap(p0.sx), y0 = snap(p0.sy);
    const x1 = snap(p1.sx), y1 = snap(p1.sy);
    const x2 = snap(p2.sx), y2 = snap(p2.sy);
    const x3 = snap(p3.sx), y3 = snap(p3.sy);

    this.drawLineDepth(x0, y0, p0.z - 0.03, x1, y1, p1.z - 0.03, colorIdx);
    this.drawLineDepth(x1, y1, p1.z - 0.03, x2, y2, p2.z - 0.03, colorIdx);
    this.drawLineDepth(x2, y2, p2.z - 0.03, x3, y3, p3.z - 0.03, colorIdx);
    this.drawLineDepth(x3, y3, p3.z - 0.03, x0, y0, p0.z - 0.03, colorIdx);

    if (filledCenter) {
      const pc = this.projectWorldPoint(cx, y, cz, basis);
      if (pc) {
        const px = Math.round(pc.sx);
        const py = Math.round(pc.sy);
        const d16 = this.quantizeDepth16(pc.z - 0.03);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            this.plotPixelDepth(px + dx, py + dy, d16, colorIdx);
          }
        }
      }
    }
  }

  /**
   * Draws a classic DOS 50% checkerboard stippled elliptical shadow on the board
   * directly under a piece (called after board tiles, before pieces).
   */
  public drawEllipticalShadow(
    wx: number,
    wz: number,
    rx: number,
    rz: number,
    basis: CameraBasis
  ): void {
    const y = 0.004;
    const p00 = this.projectWorldPoint(wx - rx, y, wz - rz, basis);
    const p10 = this.projectWorldPoint(wx + rx, y, wz - rz, basis);
    const p11 = this.projectWorldPoint(wx + rx, y, wz + rz, basis);
    const p01 = this.projectWorldPoint(wx - rx, y, wz + rz, basis);
    if (!p00 || !p10 || !p11 || !p01) return;

    const minX = Math.max(0, Math.floor(Math.min(p00.sx, p10.sx, p11.sx, p01.sx)));
    const maxX = Math.min(SCREEN_W - 1, Math.ceil(Math.max(p00.sx, p10.sx, p11.sx, p01.sx)));
    const minY = Math.max(0, Math.floor(Math.min(p00.sy, p10.sy, p11.sy, p01.sy)));
    const maxY = Math.min(SCREEN_H - 1, Math.ceil(Math.max(p00.sy, p10.sy, p11.sy, p01.sy)));
    if (minX > maxX || minY > maxY) return;

    const invRx2 = 1 / (rx * rx);
    const invRz2 = 1 / (rz * rz);
    const dirY = basis.fy;

    for (let py = minY; py <= maxY; py++) {
      const ndcY = (SCREEN_H * 0.5 - (py + 0.5)) / basis.focalPx;
      const rayYBase = dirY + basis.uy * ndcY;
      const row = py * SCREEN_W;

      for (let px = minX; px <= maxX; px++) {
        // 50% checkerboard stipple
        if (((px + py) & 1) !== 0) continue;

        const ndcX = (px + 0.5 - SCREEN_W * 0.5) / basis.focalPx;
        const rayY = rayYBase + basis.ry * ndcX;
        if (Math.abs(rayY) < 1e-4) continue;
        const t = (y - basis.posY) / rayY;
        if (t <= Z_NEAR) continue;

        const rayX = basis.fx + basis.rx * ndcX + basis.ux * ndcY;
        const rayZ = basis.fz + basis.rz * ndcX + basis.uz * ndcY;
        const hx = basis.posX + rayX * t - wx;
        const hz = basis.posZ + rayZ * t - wz;

        if (hx * hx * invRx2 + hz * hz * invRz2 > 1.0) continue;

        const d16 = this.quantizeDepth16(t);
        const idx = row + px;
        if (d16 > this.zBuf[idx] + 40) continue;
        const cur = this.frameIdx[idx];
        // Only darken pixels belonging to the board ramps (< 144)
        if (cur < 144) {
          const rampStart = cur & ~15;
          const shade = cur & 15;
          this.frameIdx[idx] = rampStart + Math.max(0, shade - 5);
        }
      }
    }
  }

  // ==========================================================================
  // 2D / BITMAP FONT HUD HELPERS
  // ==========================================================================

  public plotPixel(x: number, y: number, colorIdx: number): void {
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || ix >= SCREEN_W || iy < 0 || iy >= SCREEN_H) return;
    this.frameIdx[iy * SCREEN_W + ix] = colorIdx;
  }

  public plotPixelDepth(x: number, y: number, d16: number, colorIdx: number): void {
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || ix >= SCREEN_W || iy < 0 || iy >= SCREEN_H) return;
    const idx = iy * SCREEN_W + ix;
    if (d16 <= this.zBuf[idx]) {
      this.zBuf[idx] = d16;
      this.frameIdx[idx] = colorIdx;
    }
  }

  public drawLineDepth(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    colorIdx: number
  ): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.min(360, Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)))));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = Math.round(x0 + dx * t);
      const py = Math.round(y0 + dy * t);
      const pz = z0 + (z1 - z0) * t;
      if (pz > Z_NEAR) {
        this.plotPixelDepth(px, py, this.quantizeDepth16(pz), colorIdx);
      }
    }
  }

  public fillRect(x: number, y: number, w: number, h: number, colorIdx: number): void {
    const x0 = Math.max(0, x | 0);
    const y0 = Math.max(0, y | 0);
    const x1 = Math.min(SCREEN_W, (x + w) | 0);
    const y1 = Math.min(SCREEN_H, (y + h) | 0);
    for (let py = y0; py < y1; py++) {
      const row = py * SCREEN_W;
      for (let px = x0; px < x1; px++) {
        this.frameIdx[row + px] = colorIdx;
      }
    }
  }

  public drawBox(
    x: number,
    y: number,
    w: number,
    h: number,
    fillIdx: number,
    borderLight: number,
    borderDark: number
  ): void {
    this.fillRect(x, y, w, h, fillIdx);
    // Beveled early-90s DOS border
    for (let px = x; px < x + w; px++) {
      this.plotPixel(px, y, borderLight);
      this.plotPixel(px, y + h - 1, borderDark);
    }
    for (let py = y; py < y + h; py++) {
      this.plotPixel(x, py, borderLight);
      this.plotPixel(x + w - 1, py, borderDark);
    }
  }

  public drawText8(
    x: number,
    y: number,
    text: string,
    colorIdx: number,
    shadowIdx?: number
  ): void {
    let cx = x | 0;
    const cy = y | 0;
    const upper = text.toUpperCase();

    for (let i = 0; i < upper.length; i++) {
      const glyph = FONT_8X8[upper[i]];
      if (glyph) {
        for (let r = 0; r < 8; r++) {
          const py = cy + r;
          if (py < 0 || py >= SCREEN_H) continue;
          const bits = glyph[r];
          if (bits === 0) continue;
          for (let c = 0; c < 8; c++) {
            if ((bits & (0x80 >> c)) !== 0) {
              const px = cx + c;
              if (px >= 0 && px < SCREEN_W) {
                if (shadowIdx !== undefined && px + 1 < SCREEN_W && py + 1 < SCREEN_H) {
                  this.frameIdx[(py + 1) * SCREEN_W + (px + 1)] = shadowIdx;
                }
                this.frameIdx[py * SCREEN_W + px] = colorIdx;
              }
            }
          }
        }
      }
      cx += 8;
    }
  }

  public drawText8Centered(
    y: number,
    text: string,
    colorIdx: number,
    shadowIdx?: number
  ): void {
    const w = text.length * 8;
    this.drawText8(Math.floor((SCREEN_W - w) * 0.5), y, text, colorIdx, shadowIdx);
  }

  public flushToRgba(): Uint8ClampedArray {
    const pal = this.rgb8;
    const len = SCREEN_W * SCREEN_H;
    for (let i = 0; i < len; i++) {
      const p = this.frameIdx[i] * 3;
      const o = i * 4;
      this.rgba[o] = pal[p];
      this.rgba[o + 1] = pal[p + 1];
      this.rgba[o + 2] = pal[p + 2];
      this.rgba[o + 3] = 255;
    }
    return this.rgba;
  }
}
