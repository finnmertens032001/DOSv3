import * as THREE from 'three';
import { CRT_CONFIG, PHOSPHOR_PALETTES, type PhosphorMode } from '../config';
import type { CharGrid, CellColor } from '../engine/grid';

/**
 * LAYER 1: PROCEDURAL TEXTURES & SCREEN BRIGHTNESS/BLUR SAMPLER
 * Generates plastic bezel grain/wear maps, renders the 80x25 CharGrid to a
 * 640x400 linear-filtered canvas, and feeds a heavily blurred low-res light map
 * + smoothed brightness & dominant color to the bezel lighting shader.
 */

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

export interface BezelProceduralMaps {
  albedoMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  dispose: () => void;
}

export function createBezelProceduralMaps(): BezelProceduralMaps {
  const size = 512;
  const rand = seededRand(4049);

  // 1. Albedo: dark beige/grey retro plastic with fine grain + subtle wear/scuffs
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;
  const aImg = aCtx.createImageData(size, size);

  // 2. Roughness: moderate glossy plastic with fine stipple & polished scuff streaks
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  // 3. Bump: fine molded plastic micro-grain
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;
  const bImg = bCtx.createImageData(size, size);

  const baseRough = Math.round((1 - CRT_CONFIG.bezelGlossiness * 0.65) * 255);

  for (let i = 0; i < size * size; i++) {
    const grain = (rand() - 0.5) * 14;
    const micro = (rand() - 0.5) * 26;

    // Dark warm grey-beige plastic (#34312c)
    const r = Math.min(255, Math.max(0, 54 + grain));
    const g = Math.min(255, Math.max(0, 51 + grain));
    const b = Math.min(255, Math.max(0, 45 + grain));

    const idx = i * 4;
    aImg.data[idx] = r;
    aImg.data[idx + 1] = g;
    aImg.data[idx + 2] = b;
    aImg.data[idx + 3] = 255;

    const rv = Math.min(255, Math.max(25, baseRough + micro));
    rImg.data[idx] = rv;
    rImg.data[idx + 1] = rv;
    rImg.data[idx + 2] = rv;
    rImg.data[idx + 3] = 255;

    const bv = Math.min(255, Math.max(0, 128 + micro * 1.4));
    bImg.data[idx] = bv;
    bImg.data[idx + 1] = bv;
    bImg.data[idx + 2] = bv;
    bImg.data[idx + 3] = 255;
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  // Add subtle wear marks & faint glossy scuffs
  for (let s = 0; s < 28; s++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const len = 18 + rand() * 75;
    const angle = (rand() - 0.5) * 1.1;
    const x1 = x0 + Math.cos(angle) * len;
    const y1 = y0 + Math.sin(angle) * len;

    aCtx.strokeStyle = rand() > 0.5 ? 'rgba(72, 68, 60, 0.14)' : 'rgba(28, 26, 23, 0.16)';
    aCtx.lineWidth = 1 + rand() * 2.5;
    aCtx.beginPath();
    aCtx.moveTo(x0, y0);
    aCtx.lineTo(x1, y1);
    aCtx.stroke();

    // Scuffs slightly polish the plastic (lower roughness)
    rCtx.strokeStyle = 'rgba(55, 55, 55, 0.25)';
    rCtx.lineWidth = 1.5 + rand() * 3.0;
    rCtx.beginPath();
    rCtx.moveTo(x0, y0);
    rCtx.lineTo(x1, y1);
    rCtx.stroke();

    bCtx.strokeStyle = 'rgba(105, 105, 105, 0.22)';
    bCtx.lineWidth = 1.0 + rand() * 1.8;
    bCtx.beginPath();
    bCtx.moveTo(x0, y0);
    bCtx.lineTo(x1, y1);
    bCtx.stroke();
  }

  const albedoMap = new THREE.CanvasTexture(albedoCanvas);
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.wrapS = THREE.RepeatWrapping;
  albedoMap.wrapT = THREE.RepeatWrapping;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;

  return {
    albedoMap,
    roughnessMap,
    bumpMap,
    dispose: () => {
      albedoMap.dispose();
      roughnessMap.dispose();
      bumpMap.dispose();
    },
  };
}

/**
 * Draws box-drawing and block-shade glyphs procedurally so every 8x16 cell
 * aligns seamlessly regardless of OS/headless font metrics.
 */
function drawSpecialGlyph(
  ctx: CanvasRenderingContext2D,
  ch: string,
  px: number,
  py: number,
  w: number,
  h: number
): boolean {
  const mx = px + Math.floor(w / 2);
  const my = py + Math.floor(h / 2);

  // Shading blocks
  if (ch === '█') {
    ctx.fillRect(px, py, w, h);
    return true;
  }
  if (ch === '▄') {
    ctx.fillRect(px, my, w, h - (my - py));
    return true;
  }
  if (ch === '▀') {
    ctx.fillRect(px, py, w, my - py);
    return true;
  }
  if (ch === '▓') {
    ctx.fillRect(px, py, w, h);
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    for (let y = 0; y < h; y += 2) {
      for (let x = (y % 4 === 0 ? 0 : 2); x < w; x += 4) {
        ctx.fillRect(px + x, py + y, 1, 1);
      }
    }
    ctx.restore();
    return true;
  }
  if (ch === '▒') {
    for (let y = 0; y < h; y += 2) {
      for (let x = (y % 4 === 0 ? 0 : 1); x < w; x += 2) {
        ctx.fillRect(px + x, py + y, 1, 1);
      }
    }
    return true;
  }
  if (ch === '░') {
    for (let y = 0; y < h; y += 3) {
      for (let x = (y % 2 === 0 ? 0 : 2); x < w; x += 4) {
        ctx.fillRect(px + x, py + y, 1, 1);
      }
    }
    return true;
  }

  // Single-line box drawing
  const singleMap: Record<string, [number, number, number, number]> = {
    '─': [1, 1, 0, 0], // left, right, up, down
    '│': [0, 0, 1, 1],
    '┌': [0, 1, 0, 1],
    '┐': [1, 0, 0, 1],
    '└': [0, 1, 1, 0],
    '┘': [1, 0, 1, 0],
    '├': [0, 1, 1, 1],
    '┤': [1, 0, 1, 1],
    '┬': [1, 1, 0, 1],
    '┴': [1, 1, 1, 0],
    '┼': [1, 1, 1, 1],
  };
  const s = singleMap[ch];
  if (s) {
    const [l, r, u, d] = s;
    if (l) ctx.fillRect(px, my, mx - px + 1, 1);
    if (r) ctx.fillRect(mx, my, px + w - mx, 1);
    if (u) ctx.fillRect(mx, py, 1, my - py + 1);
    if (d) ctx.fillRect(mx, my, 1, py + h - my);
    return true;
  }

  // Double-line box drawing
  const dblMap: Record<string, [number, number, number, number]> = {
    '═': [1, 1, 0, 0],
    '║': [0, 0, 1, 1],
    '╔': [0, 1, 0, 1],
    '╗': [1, 0, 0, 1],
    '╚': [0, 1, 1, 0],
    '╝': [1, 0, 1, 0],
    '╠': [0, 1, 1, 1],
    '╣': [1, 0, 1, 1],
    '╦': [1, 1, 0, 1],
    '╩': [1, 1, 1, 0],
    '╬': [1, 1, 1, 1],
  };
  const db = dblMap[ch];
  if (db) {
    const [l, r, u, d] = db;
    if (l) {
      ctx.fillRect(px, my - 1, mx - px, 1);
      ctx.fillRect(px, my + 1, mx - px, 1);
    }
    if (r) {
      ctx.fillRect(mx, my - 1, px + w - mx, 1);
      ctx.fillRect(mx, my + 1, px + w - mx, 1);
    }
    if (u) {
      ctx.fillRect(mx - 1, py, 1, my - py);
      ctx.fillRect(mx + 1, py, 1, my - py);
    }
    if (d) {
      ctx.fillRect(mx - 1, my, 1, py + h - my);
      ctx.fillRect(mx + 1, my, 1, py + h - my);
    }
    if ((u || d) && (l || r)) {
      ctx.fillRect(mx - 1, my - 1, 3, 3);
      if (ch === '╔') ctx.clearRect(mx, my, 2, 2);
      if (ch === '╗') ctx.clearRect(mx - 1, my, 1, 2);
      if (ch === '╚') ctx.clearRect(mx, my - 1, 2, 1);
      if (ch === '╝') ctx.clearRect(mx - 1, my - 1, 1, 1);
    }
    return true;
  }

  return false;
}

function resolveCellBrightness(color: CellColor): {
  alpha: number;
  bold: boolean;
  inverse: boolean;
  customHex: string | null;
} {
  switch (color) {
    case 'dim':
      return { alpha: 0.38, bold: false, inverse: false, customHex: null };
    case 'muted':
      return { alpha: 0.56, bold: false, inverse: false, customHex: null };
    case 'normal':
      return { alpha: 0.78, bold: false, inverse: false, customHex: null };
    case 'bright':
      return { alpha: 1.0, bold: true, inverse: false, customHex: null };
    case 'accent':
      return { alpha: 0.94, bold: true, inverse: false, customHex: null };
    case 'alert':
      return { alpha: 1.0, bold: true, inverse: false, customHex: null };
    case 'inverse':
      return { alpha: 0.85, bold: false, inverse: true, customHex: null };
    case 'inverseBright':
      return { alpha: 1.0, bold: true, inverse: true, customHex: null };
    default:
      return {
        alpha: 0.9,
        bold: false,
        inverse: false,
        customHex: color.startsWith('#') ? color : null,
      };
  }
}

export function renderGridToCanvas(
  ctx: CanvasRenderingContext2D,
  grid: CharGrid,
  phosphorMode: PhosphorMode
): void {
  const { canvasWidth, canvasHeight, cellWidth, cellHeight } = CRT_CONFIG;
  const palette = PHOSPHOR_PALETTES[phosphorMode];

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  // Slight phosphor ambient floor when flash is active
  if (grid.flashIntensity > 0.01) {
    const f = grid.flashIntensity * 0.42;
    const [fr, fg, fb] = grid.flashColor ?? palette.brightRgb;
    ctx.fillStyle = `rgb(${Math.round(fr * 255 * f)}, ${Math.round(fg * 255 * f)}, ${Math.round(fb * 255 * f)})`;
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
  }

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  const baseR = Math.round(palette.rgb[0] * 255);
  const baseG = Math.round(palette.rgb[1] * 255);
  const baseB = Math.round(palette.rgb[2] * 255);

  const hiR = Math.round(palette.brightRgb[0] * 255);
  const hiG = Math.round(palette.brightRgb[1] * 255);
  const hiB = Math.round(palette.brightRgb[2] * 255);

  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.cols; col++) {
      const cell = grid.cells[row * grid.cols + col];
      const spec = resolveCellBrightness(cell.color);
      if (cell.char === ' ' && !spec.inverse) continue;

      const px = col * cellWidth;
      const py = row * cellHeight;

      let fgColor: string;
      if (spec.customHex) {
        fgColor = spec.customHex;
      } else if (spec.bold) {
        fgColor = `rgb(${Math.round(hiR * spec.alpha)}, ${Math.round(hiG * spec.alpha)}, ${Math.round(hiB * spec.alpha)})`;
      } else {
        fgColor = `rgb(${Math.round(baseR * spec.alpha)}, ${Math.round(baseG * spec.alpha)}, ${Math.round(baseB * spec.alpha)})`;
      }

      if (spec.inverse) {
        ctx.fillStyle = fgColor;
        ctx.fillRect(px, py, cellWidth, cellHeight);
        ctx.fillStyle = '#050805';
      } else {
        ctx.fillStyle = fgColor;
      }

      if (cell.char === ' ') continue;

      if (!drawSpecialGlyph(ctx, cell.char, px, py, cellWidth, cellHeight)) {
        ctx.font = `${spec.bold ? 'bold ' : ''}14px "Courier New", "Lucida Console", ui-monospace, monospace`;
        ctx.fillText(cell.char, px + cellWidth * 0.5, py + cellHeight * 0.54, cellWidth);
      }
    }
  }
}

/**
 * Downsamples the 640x400 screen canvas into a heavily blurred 48x30 light map,
 * computes smoothed average brightness & dominant RGB color, and uploads to GPU.
 */
export class ScreenLightSampler {
  public readonly width = 48;
  public readonly height = 30;
  public readonly texture: THREE.DataTexture;

  public avgBrightness = 0;
  public dominantColor = new THREE.Color(0.2, 1.0, 0.4);

  private sampleCanvas: HTMLCanvasElement;
  private sampleCtx: CanvasRenderingContext2D;
  private tempBuf: Float32Array;
  private blurBufA: Float32Array;
  private blurBufB: Float32Array;
  private smoothBuf: Float32Array;
  private texBytes: Uint8Array;

  constructor() {
    this.sampleCanvas = document.createElement('canvas');
    this.sampleCanvas.width = this.width;
    this.sampleCanvas.height = this.height;
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true })!;

    const count = this.width * this.height * 3;
    this.tempBuf = new Float32Array(count);
    this.blurBufA = new Float32Array(count);
    this.blurBufB = new Float32Array(count);
    this.smoothBuf = new Float32Array(count);
    this.texBytes = new Uint8Array(this.width * this.height * 4);

    this.texture = new THREE.DataTexture(
      this.texBytes,
      this.width,
      this.height,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.flipY = true;
    this.texture.needsUpdate = true;
  }

  public update(sourceCanvas: HTMLCanvasElement, dt: number): void {
    const w = this.width;
    const h = this.height;
    this.sampleCtx.drawImage(sourceCanvas, 0, 0, w, h);
    const imgData = this.sampleCtx.getImageData(0, 0, w, h).data;

    let sumR = 0;
    let sumG = 0;
    let sumB = 0;

    for (let i = 0; i < w * h; i++) {
      const sIdx = i * 4;
      const dIdx = i * 3;
      const r = imgData[sIdx] / 255;
      const g = imgData[sIdx + 1] / 255;
      const b = imgData[sIdx + 2] / 255;
      this.tempBuf[dIdx] = r;
      this.tempBuf[dIdx + 1] = g;
      this.tempBuf[dIdx + 2] = b;
      sumR += r;
      sumG += g;
      sumB += b;
    }

    this.finalizeSample(sumR, sumG, sumB, dt);
  }

  public updateFromPixels(
    rgba: Uint8Array | Uint8ClampedArray,
    srcW: number,
    srcH: number,
    dt: number,
    phosphorTintMode: PhosphorMode | null = null,
    flash = 0
  ): void {
    const w = this.width;
    const h = this.height;
    const pal = phosphorTintMode ? PHOSPHOR_PALETTES[phosphorTintMode].rgb : null;
    const flashBoost = Math.max(0, Math.min(1, flash)) * 0.42;

    let sumR = 0;
    let sumG = 0;
    let sumB = 0;

    for (let ty = 0; ty < h; ty++) {
      const y0 = Math.floor((ty * srcH) / h);
      const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * srcH) / h));
      for (let tx = 0; tx < w; tx++) {
        const x0 = Math.floor((tx * srcW) / w);
        const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * srcW) / w));

        let rAcc = 0;
        let gAcc = 0;
        let bAcc = 0;
        let count = 0;
        for (let sy = y0; sy < y1; sy += 2) {
          for (let sx = x0; sx < x1; sx += 2) {
            const idx = (sy * srcW + sx) * 4;
            rAcc += rgba[idx];
            gAcc += rgba[idx + 1];
            bAcc += rgba[idx + 2];
            count++;
          }
        }
        const inv = 1 / (255 * Math.max(1, count));
        let r = rAcc * inv;
        let g = gAcc * inv;
        let b = bAcc * inv;

        if (pal) {
          const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
          r = Math.min(1, pal[0] * lum * 1.15);
          g = Math.min(1, pal[1] * lum * 1.15);
          b = Math.min(1, pal[2] * lum * 1.15);
        }

        if (flashBoost > 0) {
          r = Math.min(1, r + flashBoost);
          g = Math.min(1, g + flashBoost * 0.85);
          b = Math.min(1, b + flashBoost * 0.65);
        }

        const dIdx = (ty * w + tx) * 3;
        this.tempBuf[dIdx] = r;
        this.tempBuf[dIdx + 1] = g;
        this.tempBuf[dIdx + 2] = b;
        sumR += r;
        sumG += g;
        sumB += b;
      }
    }

    this.finalizeSample(sumR, sumG, sumB, dt);
  }

  private finalizeSample(sumR: number, sumG: number, sumB: number, dt: number): void {
    const w = this.width;
    const h = this.height;

    // Two-pass separable box blur (radius = 4) -> heavy smooth ambient light distribution
    this.boxBlur(this.tempBuf, this.blurBufA, this.blurBufB, 4);
    this.boxBlur(this.blurBufB, this.blurBufA, this.tempBuf, 4);

    const alpha = 1 - Math.exp(-CRT_CONFIG.bezelLightSmoothing * Math.min(dt, 0.1));
    for (let i = 0; i < w * h; i++) {
      const dIdx = i * 3;
      const oIdx = i * 4;
      this.smoothBuf[dIdx] += (this.tempBuf[dIdx] - this.smoothBuf[dIdx]) * alpha;
      this.smoothBuf[dIdx + 1] += (this.tempBuf[dIdx + 1] - this.smoothBuf[dIdx + 1]) * alpha;
      this.smoothBuf[dIdx + 2] += (this.tempBuf[dIdx + 2] - this.smoothBuf[dIdx + 2]) * alpha;

      this.texBytes[oIdx] = Math.min(255, Math.round(this.smoothBuf[dIdx] * 255));
      this.texBytes[oIdx + 1] = Math.min(255, Math.round(this.smoothBuf[dIdx + 1] * 255));
      this.texBytes[oIdx + 2] = Math.min(255, Math.round(this.smoothBuf[dIdx + 2] * 255));
      this.texBytes[oIdx + 3] = 255;
    }

    this.texture.needsUpdate = true;

    const total = w * h;
    const avgR = sumR / total;
    const avgG = sumG / total;
    const avgB = sumB / total;
    const lum = avgR * 0.2126 + avgG * 0.7152 + avgB * 0.0722;
    this.avgBrightness += (lum - this.avgBrightness) * alpha;

    const maxC = Math.max(0.001, avgR, avgG, avgB);
    this.dominantColor.lerp(
      new THREE.Color(avgR / maxC, avgG / maxC, avgB / maxC),
      alpha
    );
  }

  private boxBlur(
    src: Float32Array,
    horiz: Float32Array,
    dst: Float32Array,
    radius: number
  ): void {
    const w = this.width;
    const h = this.height;
    const span = radius * 2 + 1;

    // Horizontal pass
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let k = -radius; k <= radius; k++) {
          const sx = Math.min(w - 1, Math.max(0, x + k));
          const idx = (y * w + sx) * 3;
          r += src[idx];
          g += src[idx + 1];
          b += src[idx + 2];
        }
        const oIdx = (y * w + x) * 3;
        horiz[oIdx] = r / span;
        horiz[oIdx + 1] = g / span;
        horiz[oIdx + 2] = b / span;
      }
    }

    // Vertical pass
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let k = -radius; k <= radius; k++) {
          const sy = Math.min(h - 1, Math.max(0, y + k));
          const idx = (sy * w + x) * 3;
          r += horiz[idx];
          g += horiz[idx + 1];
          b += horiz[idx + 2];
        }
        const oIdx = (y * w + x) * 3;
        dst[oIdx] = r / span;
        dst[oIdx + 1] = g / span;
        dst[oIdx + 2] = b / span;
      }
    }
  }

  public dispose(): void {
    this.texture.dispose();
  }
}
