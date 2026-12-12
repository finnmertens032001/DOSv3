import { UNIVERSE_CONFIG } from './constants';
import type { CelestialBody, StarSystemSummary } from './galaxy';
import {
  quatConjugate,
  quatRotateVec,
  vec3Dot,
  vec3Normalize,
  type Quatd,
  type Vec3d,
} from './mathUnits';

/**
 * ============================================================================
 * SECTION: 320x200 VGA SOFTWARE RASTERIZER (1989 MODE 13H)
 * Fixed 256-color VGA palette + 4x4 ordered Bayer dithering + layered
 * logarithmic depth buffer + LOD spheres + wireframe & DOS vector overlays.
 * ============================================================================
 */

const W = UNIVERSE_CONFIG.width;
const H = UNIVERSE_CONFIG.height;
const FOV_RAD = (UNIVERSE_CONFIG.fovDeg * Math.PI) / 180;
const FOCAL_PX = (H * 0.5) / Math.tan(FOV_RAD * 0.5);

// Classic 4x4 ordered Bayer dithering matrix normalized to [0..15] / 16 - 0.5
const BAYER_4X4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

// Compact 4x6 uppercase pixel font (4 bits wide x 5-6 rows high, packed 5 rows of 4 bits = 20 bits)
const FONT_4X5: Record<string, number[]> = {
  'A': [0b0110, 0b1001, 0b1111, 0b1001, 0b1001],
  'B': [0b1110, 0b1001, 0b1110, 0b1001, 0b1110],
  'C': [0b0111, 0b1000, 0b1000, 0b1000, 0b0111],
  'D': [0b1110, 0b1001, 0b1001, 0b1001, 0b1110],
  'E': [0b1111, 0b1000, 0b1110, 0b1000, 0b1111],
  'F': [0b1111, 0b1000, 0b1110, 0b1000, 0b1000],
  'G': [0b0111, 0b1000, 0b1011, 0b1001, 0b0111],
  'H': [0b1001, 0b1001, 0b1111, 0b1001, 0b1001],
  'I': [0b1110, 0b0100, 0b0100, 0b0100, 0b1110],
  'J': [0b0011, 0b0001, 0b0001, 0b1001, 0b0110],
  'K': [0b1001, 0b1010, 0b1100, 0b1010, 0b1001],
  'L': [0b1000, 0b1000, 0b1000, 0b1000, 0b1111],
  'M': [0b1001, 0b1111, 0b1111, 0b1001, 0b1001],
  'N': [0b1001, 0b1101, 0b1011, 0b1001, 0b1001],
  'O': [0b0110, 0b1001, 0b1001, 0b1001, 0b0110],
  'P': [0b1110, 0b1001, 0b1110, 0b1000, 0b1000],
  'Q': [0b0110, 0b1001, 0b1001, 0b1011, 0b0111],
  'R': [0b1110, 0b1001, 0b1110, 0b1010, 0b1001],
  'S': [0b0111, 0b1000, 0b0110, 0b0001, 0b1110],
  'T': [0b1111, 0b0100, 0b0100, 0b0100, 0b0100],
  'U': [0b1001, 0b1001, 0b1001, 0b1001, 0b0110],
  'V': [0b1001, 0b1001, 0b1001, 0b0110, 0b0110],
  'W': [0b1001, 0b1001, 0b1111, 0b1111, 0b1001],
  'X': [0b1001, 0b1001, 0b0110, 0b1001, 0b1001],
  'Y': [0b1001, 0b1001, 0b0110, 0b0100, 0b0100],
  'Z': [0b1111, 0b0010, 0b0100, 0b1000, 0b1111],
  '0': [0b0110, 0b1011, 0b1101, 0b1001, 0b0110],
  '1': [0b0100, 0b1100, 0b0100, 0b0100, 0b1110],
  '2': [0b1110, 0b0001, 0b0110, 0b1000, 0b1111],
  '3': [0b1110, 0b0001, 0b0110, 0b0001, 0b1110],
  '4': [0b1001, 0b1001, 0b1111, 0b0001, 0b0001],
  '5': [0b1111, 0b1000, 0b1110, 0b0001, 0b1110],
  '6': [0b0111, 0b1000, 0b1110, 0b1001, 0b0110],
  '7': [0b1111, 0b0001, 0b0010, 0b0100, 0b0100],
  '8': [0b0110, 0b1001, 0b0110, 0b1001, 0b0110],
  '9': [0b0110, 0b1001, 0b0111, 0b0001, 0b1110],
  '.': [0b0000, 0b0000, 0b0000, 0b0000, 0b0100],
  ',': [0b0000, 0b0000, 0b0000, 0b0100, 0b1000],
  ':': [0b0000, 0b0100, 0b0000, 0b0100, 0b0000],
  '-': [0b0000, 0b0000, 0b1110, 0b0000, 0b0000],
  '+': [0b0000, 0b0100, 0b1110, 0b0100, 0b0000],
  '/': [0b0001, 0b0010, 0b0100, 0b1000, 0b0000],
  '%': [0b1001, 0b0010, 0b0100, 0b1001, 0b0000],
  '[': [0b1100, 0b1000, 0b1000, 0b1000, 0b1100],
  ']': [0b0110, 0b0010, 0b0010, 0b0010, 0b0110],
  '(': [0b0100, 0b1000, 0b1000, 0b1000, 0b0100],
  ')': [0b0100, 0b0010, 0b0010, 0b0010, 0b0100],
  '>': [0b1000, 0b0100, 0b0010, 0b0100, 0b1000],
  '<': [0b0010, 0b0100, 0b1000, 0b0100, 0b0010],
  '=': [0b0000, 0b1110, 0b0000, 0b1110, 0b0000],
  '*': [0b1010, 0b0100, 0b1110, 0b0100, 0b1010],
  '!': [0b0100, 0b0100, 0b0100, 0b0000, 0b0100],
  '^': [0b0100, 0b1010, 0b0000, 0b0000, 0b0000],
  '_': [0b0000, 0b0000, 0b0000, 0b0000, 0b1111],
  '&': [0b0110, 0b1001, 0b0110, 0b1010, 0b0101],
  '?': [0b1110, 0b0001, 0b0110, 0b0000, 0b0100],
  ';': [0b0000, 0b0100, 0b0000, 0b0100, 0b1000],
};

export interface VgaPalette {
  rgb: Uint8Array;      // 256 * 3
  lut: Uint8Array;      // 32 * 32 * 32 fast nearest-palette lookup
}

/**
 * Builds an authentic fixed 256-color 1989 VGA palette:
 * - 0..215: 6x6x6 RGB color cube
 * - 216..231: 16-level grayscale ramp (smooth monochrome gradients)
 * - 232..255: 24 celestial/HUD accent colors (DOS cyan, amber, emerald, crimson, deep space blue)
 */
export function buildVgaPalette(): VgaPalette {
  const rgb = new Uint8Array(256 * 3);
  let idx = 0;

  // 216-color 6x6x6 cube
  for (let r = 0; r < 6; r++) {
    for (let g = 0; g < 6; g++) {
      for (let b = 0; b < 6; b++) {
        rgb[idx * 3] = Math.round((r / 5) * 255);
        rgb[idx * 3 + 1] = Math.round((g / 5) * 255);
        rgb[idx * 3 + 2] = Math.round((b / 5) * 255);
        idx++;
      }
    }
  }

  // 16 grayscale entries
  for (let i = 0; i < 16; i++) {
    const v = Math.round((i / 15) * 255);
    rgb[idx * 3] = v;
    rgb[idx * 3 + 1] = v;
    rgb[idx * 3 + 2] = v;
    idx++;
  }

  // 24 dedicated DOS/Space accents (deep void blues, amber, phosphor green, cyan, star tints)
  const extras: Array<[number, number, number]> = [
    [6, 10, 24],     [10, 18, 42],    [18, 32, 68],    [32, 58, 112],
    [40, 128, 168],  [68, 212, 242],  [148, 240, 255], [44, 198, 104],
    [118, 255, 148], [255, 212, 82],  [255, 152, 42],  [232, 76, 48],
    [196, 132, 82],  [142, 92, 54],   [255, 244, 198], [186, 214, 255],
    [255, 194, 136], [122, 168, 232], [82, 118, 196],  [28, 72, 128],
    [16, 44, 58],    [24, 68, 84],    [248, 248, 255], [255, 92, 92],
  ];
  for (const [er, eg, eb] of extras) {
    rgb[idx * 3] = er;
    rgb[idx * 3 + 1] = eg;
    rgb[idx * 3 + 2] = eb;
    idx++;
  }

  // Precompute 15-bit RGB (32x32x32) nearest-color LUT for O(1) ordered Bayer quantization
  const lut = new Uint8Array(32 * 32 * 32);
  for (let r5 = 0; r5 < 32; r5++) {
    const cr = (r5 * 255) / 31;
    for (let g5 = 0; g5 < 32; g5++) {
      const cg = (g5 * 255) / 31;
      for (let b5 = 0; b5 < 32; b5++) {
        const cb = (b5 * 255) / 31;
        let best = 0;
        let bestDist = Infinity;
        for (let p = 0; p < 256; p++) {
          const dr = cr - rgb[p * 3];
          const dg = cg - rgb[p * 3 + 1];
          const db = cb - rgb[p * 3 + 2];
          const d = dr * dr * 0.30 + dg * dg * 0.59 + db * db * 0.11;
          if (d < bestDist) {
            bestDist = d;
            best = p;
          }
        }
        lut[(r5 << 10) | (g5 << 5) | b5] = best;
      }
    }
  }

  return { rgb, lut };
}

// Reusable LOD sphere vertex/triangle grids (unit radius)
interface SphereMesh {
  verts: Float32Array;   // x, y, z, u, v (stride 5)
  tris: Uint16Array;
  edges: Uint16Array;
}

function buildUvSphere(lonSegs: number, latSegs: number): SphereMesh {
  const verts: number[] = [];
  const tris: number[] = [];
  const edges: number[] = [];

  for (let lat = 0; lat <= latSegs; lat++) {
    const v = lat / latSegs;
    const phi = v * Math.PI;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);

    for (let lon = 0; lon <= lonSegs; lon++) {
      const u = lon / lonSegs;
      const theta = u * Math.PI * 2;
      const x = sinP * Math.cos(theta);
      const y = cosP;
      const z = sinP * Math.sin(theta);
      verts.push(x, y, z, u, v);
    }
  }

  const stride = lonSegs + 1;
  for (let lat = 0; lat < latSegs; lat++) {
    for (let lon = 0; lon < lonSegs; lon++) {
      const a = lat * stride + lon;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;

      if (lat !== 0) tris.push(a, c, b);
      if (lat !== latSegs - 1) tris.push(b, c, d);

      edges.push(a, b);
      edges.push(a, c);
    }
  }

  return {
    verts: new Float32Array(verts),
    tris: new Uint16Array(tris),
    edges: new Uint16Array(edges),
  };
}

interface ViewVert {
  x: number;
  y: number;
  z: number; // Positive forward distance along -Z view axis
  r: number;
  g: number;
  b: number;
}

export interface ProjectedLabel {
  name: string;
  sx: number;
  sy: number;
  bodyIndex: number;
  isTarget: boolean;
  distM: number;
}

export class VgaRasterizer {
  public readonly width = W;
  public readonly height = H;
  public readonly rgba = new Uint8ClampedArray(W * H * 4);
  public readonly indexBuf = new Uint8Array(W * H);
  public readonly depthBuf = new Float32Array(W * H);
  public readonly palette: VgaPalette;

  private sphereLow: SphereMesh;
  private sphereMid: SphereMesh;
  private sphereHigh: SphereMesh;

  // Scratch clipped polygon buffers (zero per-triangle heap GC)
  private clipA: ViewVert[] = Array.from({ length: 10 }, () => ({ x: 0, y: 0, z: 0, r: 0, g: 0, b: 0 }));
  private clipB: ViewVert[] = Array.from({ length: 10 }, () => ({ x: 0, y: 0, z: 0, r: 0, g: 0, b: 0 }));
  private viewPool: ViewVert[] = [];

  // Precomputed HUD palette indices
  public readonly cBlack: number;
  public readonly cBgBar: number;
  public readonly cCyan: number;
  public readonly cCyanDim: number;
  public readonly cGreen: number;
  public readonly cAmber: number;
  public readonly cRed: number;
  public readonly cWhite: number;
  public readonly cGray: number;

  constructor() {
    this.palette = buildVgaPalette();
    this.sphereLow = buildUvSphere(8, 5);
    this.sphereMid = buildUvSphere(14, 9);
    this.sphereHigh = buildUvSphere(20, 12);

    for (let i = 0; i < 300; i++) {
      this.viewPool.push({ x: 0, y: 0, z: 0, r: 0, g: 0, b: 0 });
    }

    this.cBlack = this.quantizeRgb(0, 0, 0);
    this.cBgBar = this.quantizeRgb(8, 16, 28);
    this.cCyan = this.quantizeRgb(68, 212, 242);
    this.cCyanDim = this.quantizeRgb(28, 92, 120);
    this.cGreen = this.quantizeRgb(118, 255, 148);
    this.cAmber = this.quantizeRgb(255, 212, 82);
    this.cRed = this.quantizeRgb(255, 92, 92);
    this.cWhite = this.quantizeRgb(248, 248, 255);
    this.cGray = this.quantizeRgb(140, 150, 165);
  }

  public quantizeRgb(r: number, g: number, b: number): number {
    const r5 = Math.min(31, Math.max(0, Math.round((r * 31) / 255)));
    const g5 = Math.min(31, Math.max(0, Math.round((g * 31) / 255)));
    const b5 = Math.min(31, Math.max(0, Math.round((b * 31) / 255)));
    return this.palette.lut[(r5 << 10) | (g5 << 5) | b5];
  }

  /**
   * Ordered 4x4 Bayer dithering -> 256-color VGA palette index.
   */
  public ditherToPalette(x: number, y: number, r: number, g: number, b: number): number {
    const d = (BAYER_4X4[((y & 3) << 2) | (x & 3)] / 16 - 0.5) * 44 * UNIVERSE_CONFIG.ditherStrength;
    const r5 = Math.min(31, Math.max(0, ((r + d) * 31) / 255)) | 0;
    const g5 = Math.min(31, Math.max(0, ((g + d) * 31) / 255)) | 0;
    const b5 = Math.min(31, Math.max(0, ((b + d) * 31) / 255)) | 0;
    return this.palette.lut[(r5 << 10) | (g5 << 5) | b5];
  }

  public clear(bgIndex = this.cBlack): void {
    this.indexBuf.fill(bgIndex);
    this.depthBuf.fill(Infinity);
  }

  public clearDepth(): void {
    this.depthBuf.fill(Infinity);
  }

  public plotPixel(x: number, y: number, colorIdx: number): void {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    this.indexBuf[y * W + x] = colorIdx;
  }

  public plotPixelDepth(x: number, y: number, logZ: number, colorIdx: number): void {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const idx = y * W + x;
    if (logZ <= this.depthBuf[idx]) {
      this.depthBuf[idx] = logZ;
      this.indexBuf[idx] = colorIdx;
    }
  }

  public drawLine(x0: number, y0: number, x1: number, y1: number, colorIdx: number): void {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);

    const dx = Math.abs(ix1 - ix0);
    const sx = ix0 < ix1 ? 1 : -1;
    const dy = -Math.abs(iy1 - iy0);
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx + dy;

    let guard = 0;
    while (guard++ < 1000) {
      if (ix0 >= 0 && ix0 < W && iy0 >= 0 && iy0 < H) {
        this.indexBuf[iy0 * W + ix0] = colorIdx;
      }
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        ix0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        iy0 += sy;
      }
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
    const steps = Math.min(400, Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)))));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = Math.round(x0 + (x1 - x0) * t);
      const y = Math.round(y0 + (y1 - y0) * t);
      const z = z0 + (z1 - z0) * t;
      this.plotPixelDepth(x, y, z, colorIdx);
    }
  }

  public fillRect(x: number, y: number, w: number, h: number, colorIdx: number): void {
    const x0 = Math.max(0, x | 0);
    const y0 = Math.max(0, y | 0);
    const x1 = Math.min(W, (x + w) | 0);
    const y1 = Math.min(H, (y + h) | 0);
    for (let py = y0; py < y1; py++) {
      const row = py * W;
      for (let px = x0; px < x1; px++) {
        this.indexBuf[row + px] = colorIdx;
      }
    }
  }

  public drawBox(x: number, y: number, w: number, h: number, borderIdx: number, fillIdx?: number): void {
    if (fillIdx !== undefined) {
      this.fillRect(x, y, w, h, fillIdx);
    }
    this.drawLine(x, y, x + w - 1, y, borderIdx);
    this.drawLine(x, y + h - 1, x + w - 1, y + h - 1, borderIdx);
    this.drawLine(x, y, x, y + h - 1, borderIdx);
    this.drawLine(x + w - 1, y, x + w - 1, y + h - 1, borderIdx);
  }

  public drawText(x: number, y: number, text: string, colorIdx: number): void {
    let cx = x | 0;
    const cy = y | 0;
    const upper = text.toUpperCase();

    for (let i = 0; i < upper.length; i++) {
      const ch = upper[i];
      if (ch === ' ') {
        cx += 5;
        continue;
      }
      const glyph = FONT_4X5[ch];
      if (glyph) {
        for (let row = 0; row < 5; row++) {
          const py = cy + row;
          if (py < 0 || py >= H) continue;
          const bits = glyph[row];
          for (let col = 0; col < 4; col++) {
            if (bits & (1 << (3 - col))) {
              const px = cx + col;
              if (px >= 0 && px < W) {
                this.indexBuf[py * W + px] = colorIdx;
              }
            }
          }
        }
      }
      cx += 5;
    }
  }

  /**
   * Projects a camera-relative 3D vector (in meters) into camera view space.
   * Returns { vx, vy, vz } where vz is positive distance in front of the ship.
   */
  public worldOffsetToView(offset: Vec3d, invCamQuat: Quatd): { x: number; y: number; z: number } {
    const v = quatRotateVec(invCamQuat, offset);
    return { x: v.x, y: v.y, z: -v.z };
  }

  public projectViewPoint(vx: number, vy: number, vz: number): { sx: number; sy: number } | null {
    if (vz <= 1e-4) return null;
    return {
      sx: W * 0.5 + (vx / vz) * FOCAL_PX,
      sy: H * 0.5 - (vy / vz) * FOCAL_PX,
    };
  }

  /**
   * LAYER 1: Renders the seeded galaxy's 2,400 distant stars as pixel dots
   * using double-precision camera-relative subtraction.
   */
  public renderStarfield(
    shipGalaxyPos: Vec3d,
    invCamQuat: Quatd,
    systems: readonly StarSystemSummary[],
    activeSystemIdx: number,
    targetSystemIdx: number | null
  ): void {
    // Faint procedural galactic band dust specks (40 fixed pseudo-random dots near galactic equator)
    const offset: Vec3d = { x: 0, y: 0, z: 0 };

    for (let i = 0; i < systems.length; i++) {
      const sys = systems[i];
      if (i === activeSystemIdx) continue; // Active system star renders as a real 3D body in Layer 2

      offset.x = sys.positionM.x - shipGalaxyPos.x;
      offset.y = sys.positionM.y - shipGalaxyPos.y;
      offset.z = sys.positionM.z - shipGalaxyPos.z;

      const dist = Math.hypot(offset.x, offset.y, offset.z);
      if (dist < 1e12) continue;

      const view = quatRotateVec(invCamQuat, offset);
      const fwd = -view.z;
      if (fwd <= 0) continue;

      const sx = Math.round(W * 0.5 + (view.x / fwd) * FOCAL_PX);
      const sy = Math.round(H * 0.5 - (view.y / fwd) * FOCAL_PX);
      if (sx < 0 || sx >= W || sy < 0 || sy >= H) continue;

      // Brightness falls off gently with light-year distance so close neighbors shine brighter
      const distLy = dist / 9.4607304725808e15;
      const lum = Math.min(1.0, Math.max(0.24, 1.35 / Math.pow(Math.max(1.5, distLy), 0.36)));
      const r = sys.color[0] * lum;
      const g = sys.color[1] * lum;
      const b = sys.color[2] * lum;
      const idx = this.ditherToPalette(sx, sy, r, g, b);
      this.plotPixel(sx, sy, idx);

      if (i === targetSystemIdx) {
        // Highlight targeted star system on the sky dome
        this.drawLine(sx - 4, sy, sx - 2, sy, this.cAmber);
        this.drawLine(sx + 2, sy, sx + 4, sy, this.cAmber);
        this.drawLine(sx, sy - 4, sx, sy - 2, this.cAmber);
        this.drawLine(sx, sy + 2, sx, sy + 4, this.cAmber);
      }
    }
  }

  /**
   * Computes logarithmic Z depth value for [1m .. 10^17m] without Z-fighting.
   */
  public logDepth(zForwardMeters: number): number {
    return Math.log2(1 + Math.max(0.01, zForwardMeters) * 0.0001);
  }

  /**
   * LAYER 2: Renders a star, black hole, planet, moon, atmosphere rim, or ring system
   * using camera-relative double precision, LOD mesh, procedural bands, and Bayer dithering.
   */
  public renderBody(
    body: CelestialBody,
    relPosMeters: Vec3d, // bodyPos - shipPos (meters, double precision)
    invCamQuat: Quatd,
    lightDirs: readonly Vec3d[], // Normalized vectors from body toward illuminating star(s)
    wireframe: boolean,
    simTimeSec: number,
    isTarget: boolean
  ): { sx: number; sy: number; distM: number; visible: boolean } {
    const distM = Math.hypot(relPosMeters.x, relPosMeters.y, relPosMeters.z);
    const viewCenter = quatRotateVec(invCamQuat, relPosMeters);
    const centerFwd = -viewCenter.z;

    if (centerFwd + body.radiusM * 2.5 < 1.0) {
      return { sx: 0, sy: 0, distM, visible: false };
    }

    const safeFwd = Math.max(1.0, centerFwd);
    const tangentDenom = Math.sqrt(Math.max(1.0, distM * distM - body.radiusM * body.radiusM));
    const pxRadius = (body.radiusM / tangentDenom) * FOCAL_PX;
    const sxCenter = W * 0.5 + (viewCenter.x / safeFwd) * FOCAL_PX;
    const syCenter = H * 0.5 - (viewCenter.y / safeFwd) * FOCAL_PX;

    // Very distant body -> single crisp pixel dot / small diamond
    if (pxRadius < 1.25) {
      if (centerFwd > 0 && sxCenter >= 0 && sxCenter < W && syCenter >= 0 && syCenter < H) {
        const logZ = this.logDepth(centerFwd);
        const col = this.quantizeRgb(body.baseColor[0], body.baseColor[1], body.baseColor[2]);
        this.plotPixelDepth(Math.round(sxCenter), Math.round(syCenter), logZ, col);
        if (body.kind === 'star' || isTarget) {
          this.plotPixelDepth(Math.round(sxCenter) + 1, Math.round(syCenter), logZ, col);
        }
      }
      return { sx: sxCenter, sy: syCenter, distM, visible: centerFwd > 0 };
    }

    // Dithered star glow / corona OR planetary atmosphere rim halo behind sphere
    if (!wireframe && centerFwd > body.radiusM * 0.6 && pxRadius < 145) {
      if (body.kind === 'star') {
        this.drawRadialGlow(
          sxCenter,
          syCenter,
          pxRadius * 2.25,
          pxRadius * 0.96,
          body.baseColor,
          this.logDepth(centerFwd + body.radiusM * 0.5),
          0.72
        );
      } else if (body.kind === 'blackhole') {
        this.drawRadialGlow(
          sxCenter,
          syCenter,
          pxRadius * 2.4,
          pxRadius * 0.98,
          [255, 138, 36],
          this.logDepth(centerFwd + body.radiusM * 0.5),
          0.65
        );
      } else if (body.atmosphereColor) {
        this.drawRadialGlow(
          sxCenter,
          syCenter,
          pxRadius * 1.18,
          pxRadius * 0.97,
          body.atmosphereColor,
          this.logDepth(centerFwd + body.radiusM * 0.25),
          0.52
        );
      }
    }

    // Choose sphere LOD
    const mesh =
      pxRadius < 7 ? this.sphereLow : pxRadius < 26 ? this.sphereMid : this.sphereHigh;

    const rotSpeed = body.dayLengthHours > 0 ? (Math.PI * 2) / (body.dayLengthHours * 3600) : 0;
    const spin = (simTimeSec * rotSpeed) % (Math.PI * 2);
    const cosSpin = Math.cos(spin);
    const sinSpin = Math.sin(spin);
    const cosTilt = Math.cos(body.axialTilt);
    const sinTilt = Math.sin(body.axialTilt);

    const vCount = mesh.verts.length / 5;
    while (this.viewPool.length < vCount) {
      this.viewPool.push({ x: 0, y: 0, z: 0, r: 0, g: 0, b: 0 });
    }

    const nearPlane = Math.max(50, (distM - body.radiusM) * 0.02);
    const lightDir = lightDirs[0] ?? { x: 1, y: 0.2, z: 0.4 };

    // Transform vertices in double precision around camera
    for (let i = 0; i < vCount; i++) {
      const base = i * 5;
      const lx0 = mesh.verts[base];
      const ly0 = mesh.verts[base + 1];
      const lz0 = mesh.verts[base + 2];
      const u = mesh.verts[base + 3];
      const v = mesh.verts[base + 4];

      // Spin around local Y, then tilt around Z
      const sx = lx0 * cosSpin - lz0 * sinSpin;
      const sz = lx0 * sinSpin + lz0 * cosSpin;
      const nx = sx * cosTilt - ly0 * sinTilt;
      const ny = sx * sinTilt + ly0 * cosTilt;
      const nz = sz;

      // World offset relative to camera
      const wx = relPosMeters.x + nx * body.radiusM;
      const wy = relPosMeters.y + ny * body.radiusM;
      const wz = relPosMeters.z + nz * body.radiusM;

      const vp = quatRotateVec(invCamQuat, { x: wx, y: wy, z: wz });
      const out = this.viewPool[i];
      out.x = vp.x;
      out.y = vp.y;
      out.z = -vp.z; // Positive forward

      // Procedural bands + deterministic 2D trig noise
      const [cr, cg, cb] = this.shadeVertex(body, nx, ny, nz, u, v, lightDir);
      out.r = cr;
      out.g = cg;
      out.b = cb;
    }

    if (wireframe) {
      const wireCol =
        body.kind === 'star'
          ? this.cAmber
          : body.kind === 'blackhole'
            ? this.cRed
            : isTarget
              ? this.cGreen
              : this.cCyan;
      for (let e = 0; e < mesh.edges.length; e += 2) {
        const a = this.viewPool[mesh.edges[e]];
        const b = this.viewPool[mesh.edges[e + 1]];
        if (a.z < nearPlane || b.z < nearPlane) continue;
        const ax = W * 0.5 + (a.x / a.z) * FOCAL_PX;
        const ay = H * 0.5 - (a.y / a.z) * FOCAL_PX;
        const bx = W * 0.5 + (b.x / b.z) * FOCAL_PX;
        const by = H * 0.5 - (b.y / b.z) * FOCAL_PX;
        this.drawLineDepth(ax, ay, this.logDepth(a.z), bx, by, this.logDepth(b.z), wireCol);
      }
    } else {
      for (let t = 0; t < mesh.tris.length; t += 3) {
        const v0 = this.viewPool[mesh.tris[t]];
        const v1 = this.viewPool[mesh.tris[t + 1]];
        const v2 = this.viewPool[mesh.tris[t + 2]];
        this.rasterizeViewTriangle(v0, v1, v2, nearPlane);
      }
    }

    // Planetary rings or Black Hole accretion disk
    if (body.hasRings && pxRadius >= 3) {
      this.renderRings(body, relPosMeters, invCamQuat, lightDir, nearPlane, wireframe);
    }

    return { sx: sxCenter, sy: syCenter, distM, visible: centerFwd > 0 };
  }

  private shadeVertex(
    body: CelestialBody,
    nx: number,
    ny: number,
    nz: number,
    _u: number,
    v: number,
    lightDir: Vec3d
  ): [number, number, number] {
    if (body.kind === 'blackhole') {
      return [6, 6, 10];
    }

    // Procedural latitude band + surface pseudo-noise
    const bandFreq = body.kind === 'gas_giant' ? 19.0 : body.kind === 'ice' ? 11.0 : 7.0;
    const bandWave = 0.5 + 0.5 * Math.sin(v * Math.PI * bandFreq + Math.sin(nx * 5 + body.seed * 0.1) * 0.9);
    const patch =
      0.5 +
      0.5 *
        Math.sin(nx * 9.3 + body.seed * 0.37) *
        Math.cos(nz * 8.1 - ny * 6.4 + body.seed * 0.19);
    const blend = body.kind === 'gas_giant' ? bandWave : bandWave * 0.45 + patch * 0.55;

    let r = body.baseColor[0] * (1 - blend) + body.bandColor[0] * blend;
    let g = body.baseColor[1] * (1 - blend) + body.bandColor[1] * blend;
    let b = body.baseColor[2] * (1 - blend) + body.bandColor[2] * blend;

    if (body.kind === 'star') {
      return [Math.min(255, r * 1.05), Math.min(255, g * 1.05), Math.min(255, b * 1.05)];
    }

    // Lambert diffuse + crisp terminator + faint ambient space bounce
    const ndl = nx * lightDir.x + ny * lightDir.y + nz * lightDir.z;
    const shade = Math.max(0.06, Math.min(1.0, ndl * 0.95 + 0.08));
    r *= shade;
    g *= shade;
    b *= shade;

    // Subtle atmosphere rim scatter on lit edge
    if (body.atmosphereColor && ndl > -0.25) {
      const atmoMix = Math.max(0, 0.22 * (ndl + 0.25));
      r = Math.min(255, r + body.atmosphereColor[0] * atmoMix);
      g = Math.min(255, g + body.atmosphereColor[1] * atmoMix);
      b = Math.min(255, b + body.atmosphereColor[2] * atmoMix);
    }

    return [r, g, b];
  }

  private renderRings(
    body: CelestialBody,
    relPosMeters: Vec3d,
    invCamQuat: Quatd,
    lightDir: Vec3d,
    nearPlane: number,
    wireframe: boolean
  ): void {
    const segs = 28;
    const innerR = body.radiusM * body.ringInnerRatio;
    const outerR = body.radiusM * body.ringOuterRatio;
    const cosTilt = Math.cos(body.axialTilt);
    const sinTilt = Math.sin(body.axialTilt);
    const isAccretion = body.kind === 'blackhole';

    const ringBase = body.ringColor;
    const shade = isAccretion
      ? 1.0
      : Math.max(0.28, 0.55 + 0.45 * Math.abs(vec3Dot(vec3Normalize({ x: -sinTilt, y: cosTilt, z: 0 }), lightDir)));

    for (let s = 0; s < segs; s++) {
      const a0 = (s / segs) * Math.PI * 2;
      const a1 = ((s + 1) / segs) * Math.PI * 2;

      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);

      const makePt = (rad: number, c: number, sn: number, bright: number): ViewVert => {
        const lx = c * rad;
        const lz = sn * rad;
        const wx = relPosMeters.x + lx * cosTilt;
        const wy = relPosMeters.y + lx * sinTilt;
        const wz = relPosMeters.z + lz;
        const vp = quatRotateVec(invCamQuat, { x: wx, y: wy, z: wz });
        return {
          x: vp.x,
          y: vp.y,
          z: -vp.z,
          r: Math.min(255, ringBase[0] * shade * bright),
          g: Math.min(255, ringBase[1] * shade * bright),
          b: Math.min(255, ringBase[2] * shade * bright),
        };
      };

      const bIn = isAccretion ? 1.25 : 0.96;
      const bOut = isAccretion ? 0.55 : 0.72;
      const i0 = makePt(innerR, c0, s0, bIn);
      const o0 = makePt(outerR, c0, s0, bOut);
      const i1 = makePt(innerR, c1, s1, bIn);
      const o1 = makePt(outerR, c1, s1, bOut);

      if (wireframe) {
        if (i0.z > nearPlane && i1.z > nearPlane) {
          this.drawLineDepth(
            W * 0.5 + (i0.x / i0.z) * FOCAL_PX,
            H * 0.5 - (i0.y / i0.z) * FOCAL_PX,
            this.logDepth(i0.z),
            W * 0.5 + (i1.x / i1.z) * FOCAL_PX,
            H * 0.5 - (i1.y / i1.z) * FOCAL_PX,
            this.logDepth(i1.z),
            this.cAmber
          );
        }
        if (o0.z > nearPlane && o1.z > nearPlane) {
          this.drawLineDepth(
            W * 0.5 + (o0.x / o0.z) * FOCAL_PX,
            H * 0.5 - (o0.y / o0.z) * FOCAL_PX,
            this.logDepth(o0.z),
            W * 0.5 + (o1.x / o1.z) * FOCAL_PX,
            H * 0.5 - (o1.y / o1.z) * FOCAL_PX,
            this.logDepth(o1.z),
            this.cAmber
          );
        }
      } else {
        this.rasterizeViewTriangle(i0, o0, i1, nearPlane, false);
        this.rasterizeViewTriangle(o0, o1, i1, nearPlane, false);
      }
    }
  }

  /**
   * Draws a soft ordered-dithered radial halo around stars / atmosphere rims.
   */
  private drawRadialGlow(
    cx: number,
    cy: number,
    outerPx: number,
    innerPx: number,
    color: [number, number, number],
    logZ: number,
    strength: number
  ): void {
    const x0 = Math.max(0, Math.floor(cx - outerPx));
    const x1 = Math.min(W - 1, Math.ceil(cx + outerPx));
    const y0 = Math.max(0, Math.floor(cy - outerPx));
    const y1 = Math.min(H - 1, Math.ceil(cy + outerPx));
    const span = Math.max(1, outerPx - innerPx);

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const dist = Math.hypot(dx, dy);
        if (dist > outerPx || dist < innerPx * 0.96) continue;

        const falloff = Math.max(0, Math.min(1, 1 - (dist - innerPx * 0.96) / span));
        const bayer = BAYER_4X4[((y & 3) << 2) | (x & 3)] / 16;
        if (falloff * falloff * strength > bayer) {
          const col = this.ditherToPalette(
            x,
            y,
            color[0] * (0.45 + falloff * 0.55),
            color[1] * (0.45 + falloff * 0.55),
            color[2] * (0.45 + falloff * 0.55)
          );
          this.plotPixelDepth(x, y, logZ, col);
        }
      }
    }
  }

  /**
   * Clips a 3D view-space triangle against z >= nearPlane and rasterizes with Gouraud + Bayer dithering.
   */
  private rasterizeViewTriangle(
    a: ViewVert,
    b: ViewVert,
    c: ViewVert,
    nearPlane: number,
    cullBackface = true
  ): void {
    if (a.z < nearPlane && b.z < nearPlane && c.z < nearPlane) return;

    const polyIn = this.clipA;
    polyIn[0] = a;
    polyIn[1] = b;
    polyIn[2] = c;
    let inCount = 3;

    // Fast path when all 3 vertices are in front of nearPlane
    if (a.z >= nearPlane && b.z >= nearPlane && c.z >= nearPlane) {
      this.drawProjectedTri(a, b, c, cullBackface);
      return;
    }

    // Sutherland-Hodgman clip against z >= nearPlane
    let outCount = 0;
    const polyOut = this.clipB;
    for (let i = 0; i < inCount; i++) {
      const curr = polyIn[i];
      const prev = polyIn[(i + inCount - 1) % inCount];
      const currIn = curr.z >= nearPlane;
      const prevIn = prev.z >= nearPlane;

      if (currIn !== prevIn) {
        const t = (nearPlane - prev.z) / (curr.z - prev.z);
        const dst = polyOut[outCount++];
        dst.x = prev.x + (curr.x - prev.x) * t;
        dst.y = prev.y + (curr.y - prev.y) * t;
        dst.z = nearPlane;
        dst.r = prev.r + (curr.r - prev.r) * t;
        dst.g = prev.g + (curr.g - prev.g) * t;
        dst.b = prev.b + (curr.b - prev.b) * t;
      }
      if (currIn) {
        const dst = polyOut[outCount++];
        dst.x = curr.x;
        dst.y = curr.y;
        dst.z = curr.z;
        dst.r = curr.r;
        dst.g = curr.g;
        dst.b = curr.b;
      }
    }

    for (let i = 1; i + 1 < outCount; i++) {
      this.drawProjectedTri(polyOut[0], polyOut[i], polyOut[i + 1], cullBackface);
    }
  }

  private drawProjectedTri(
    v0: ViewVert,
    v1: ViewVert,
    v2: ViewVert,
    cullBackface: boolean
  ): void {
    const x0 = W * 0.5 + (v0.x / v0.z) * FOCAL_PX;
    const y0 = H * 0.5 - (v0.y / v0.z) * FOCAL_PX;
    const x1 = W * 0.5 + (v1.x / v1.z) * FOCAL_PX;
    const y1 = H * 0.5 - (v1.y / v1.z) * FOCAL_PX;
    const x2 = W * 0.5 + (v2.x / v2.z) * FOCAL_PX;
    const y2 = H * 0.5 - (v2.y / v2.z) * FOCAL_PX;

    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (cullBackface && area <= 0) return;
    if (Math.abs(area) < 0.05) return;

    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (minX > maxX || minY > maxY) return;

    const lz0 = this.logDepth(v0.z);
    const lz1 = this.logDepth(v1.z);
    const lz2 = this.logDepth(v2.z);
    const invArea = 1 / area;

    for (let py = minY; py <= maxY; py++) {
      const cy = py + 0.5;
      const row = py * W;
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5;
        const w0 = ((x1 - cx) * (y2 - cy) - (y1 - cy) * (x2 - cx)) * invArea;
        const w1 = ((x2 - cx) * (y0 - cy) - (y2 - cy) * (x0 - cx)) * invArea;
        const w2 = 1 - w0 - w1;
        if (w0 < -0.001 || w1 < -0.001 || w2 < -0.001) continue;

        const z = lz0 * w0 + lz1 * w1 + lz2 * w2;
        const idx = row + px;
        if (z > this.depthBuf[idx]) continue;

        this.depthBuf[idx] = z;
        const r = v0.r * w0 + v1.r * w1 + v2.r * w2;
        const g = v0.g * w0 + v1.g * w1 + v2.g * w2;
        const b = v0.b * w0 + v1.b * w1 + v2.b * w2;
        this.indexBuf[idx] = this.ditherToPalette(px, py, r, g, b);
      }
    }
  }

  /**
   * Resolves the 256-color indexed buffer to RGBA bytes for the CRT shell.
   */
  public flushToRgba(): Uint8ClampedArray {
    const pal = this.palette.rgb;
    for (let i = 0; i < W * H; i++) {
      const p = this.indexBuf[i] * 3;
      const o = i * 4;
      this.rgba[o] = pal[p];
      this.rgba[o + 1] = pal[p + 1];
      this.rgba[o + 2] = pal[p + 2];
      this.rgba[o + 3] = 255;
    }
    return this.rgba;
  }
}
