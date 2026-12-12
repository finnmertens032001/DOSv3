import type { InputState } from '../engine/input';

/**
 * LAYER 1/2: CRT MONITOR ON-SCREEN DISPLAY (OSD)
 * Renders a crisp monitor-microcontroller 8x12 bitmap font (1px strokes,
 * consistent baseline & spacing, zero AA) and 16x16 pixel-art icons into a
 * native 320x200 integer offscreen canvas, then integer-upscales 2x to 640x400
 * with imageSmoothingEnabled = false so it enters the CRT shader pipeline
 * at the exact same crisp logical resolution as the DOS text-mode screen.
 */

export const OSD_BUF_WIDTH = 320;
export const OSD_BUF_HEIGHT = 200;
export const OSD_SCALE = 2;
export const OSD_SCALED_WIDTH = OSD_BUF_WIDTH * OSD_SCALE; // 640
export const OSD_SCALED_HEIGHT = OSD_BUF_HEIGHT * OSD_SCALE; // 400
export const OSD_AUTO_CLOSE_SEC = 15.0;

export type OsdItemId =
  | 'brightness'
  | 'contrast'
  | 'hPos'
  | 'vPos'
  | 'hSize'
  | 'vSize'
  | 'pincushion'
  | 'pinBalance'
  | 'trapezoid'
  | 'parallelogram'
  | 'rotation'
  | 'colorTemp'
  | 'degauss'
  | 'moire'
  | 'osdPos'
  | 'recall'
  | 'zoom'
  | 'dosOptions';

export type ColorTempPreset = '6500K' | '9300K' | 'User';

export interface OsdSettings {
  brightness: number; // 0..100 (default 50)
  contrast: number; // 0..100 (default 50)
  hPos: number; // 0..100 (default 50)
  vPos: number; // 0..100 (default 50)
  hSize: number; // 0..100 (default 50)
  vSize: number; // 0..100 (default 50)
  pincushion: number; // 0..100 (default 50)
  pinBalance: number; // 0..100 (default 50)
  trapezoid: number; // 0..100 (default 50)
  parallelogram: number; // 0..100 (default 50)
  rotation: number; // 0..100 (default 50)
  colorTempPreset: ColorTempPreset; // default '6500K'
  colorR: number; // 0..100 (default 100)
  colorG: number; // 0..100 (default 100)
  colorB: number; // 0..100 (default 100)
  moire: number; // 0..100 (default 0)
  osdPos: number; // 0..100 (default 50)
  zoom: number; // 0..100 (default 50 = 1.00x, 100 = 5.00x)
}

export const DEFAULT_OSD_SETTINGS: OsdSettings = {
  brightness: 50,
  contrast: 50,
  hPos: 50,
  vPos: 50,
  hSize: 50,
  vSize: 50,
  pincushion: 50,
  pinBalance: 50,
  trapezoid: 50,
  parallelogram: 50,
  rotation: 50,
  colorTempPreset: '6500K',
  colorR: 100,
  colorG: 100,
  colorB: 100,
  moire: 0,
  osdPos: 50,
  zoom: 50,
};

export interface OsdMenuItem {
  id: OsdItemId;
  label: string;
  kind: 'slider' | 'colorTemp' | 'action';
}

export const OSD_MENU_ITEMS: readonly OsdMenuItem[] = [
  { id: 'brightness', label: 'Brightness', kind: 'slider' },
  { id: 'contrast', label: 'Contrast', kind: 'slider' },
  { id: 'hPos', label: 'H. Position', kind: 'slider' },
  { id: 'vPos', label: 'V. Position', kind: 'slider' },
  { id: 'hSize', label: 'H. Size', kind: 'slider' },
  { id: 'vSize', label: 'V. Size', kind: 'slider' },
  { id: 'pincushion', label: 'Pincushion', kind: 'slider' },
  { id: 'pinBalance', label: 'Pin Balance', kind: 'slider' },
  { id: 'trapezoid', label: 'Trapezoid', kind: 'slider' },
  { id: 'parallelogram', label: 'Parallelogram', kind: 'slider' },
  { id: 'rotation', label: 'Rotation', kind: 'slider' },
  { id: 'colorTemp', label: 'Color Temp', kind: 'colorTemp' },
  { id: 'degauss', label: 'Degauss', kind: 'action' },
  { id: 'moire', label: 'Moire', kind: 'slider' },
  { id: 'osdPos', label: 'OSD Position', kind: 'slider' },
  { id: 'recall', label: 'Recall', kind: 'action' },
  { id: 'zoom', label: 'CRT Zoom', kind: 'slider' },
  { id: 'dosOptions', label: 'DOS System Options', kind: 'action' },
];

export interface OsdShaderParams {
  brightnessOffset: number;
  contrastScale: number;
  posOffset: [number, number];
  sizeScale: [number, number];
  pincushion: number;
  pinBalance: number;
  trapezoid: number;
  parallelogram: number;
  rotation: number;
  colorGain: [number, number, number];
  moireAmount: number;
  cameraZoom: number;
}

export function computeOsdZoomFactor(zoomSetting: number): number {
  const z = Math.max(0, Math.min(100, zoomSetting));
  return z >= 50
    ? Math.pow(5.0, (z - 50) / 50)
    : 0.65 + (z / 50) * 0.35;
}

export function computeOsdShaderParams(s: OsdSettings): OsdShaderParams {
  const brightnessOffset = ((s.brightness - 50) / 50) * 0.28;
  const contrastScale =
    s.contrast <= 50
      ? 0.35 + (s.contrast / 50) * 0.65
      : 1.0 + ((s.contrast - 50) / 50) * 0.75;
  const posOffset: [number, number] = [
    ((s.hPos - 50) / 50) * 0.14,
    ((s.vPos - 50) / 50) * 0.14,
  ];
  const sizeScale: [number, number] = [
    0.76 + (s.hSize / 100) * 0.48,
    0.76 + (s.vSize / 100) * 0.48,
  ];
  const pincushion = ((s.pincushion - 50) / 50) * 0.22;
  const pinBalance = ((s.pinBalance - 50) / 50) * 0.16;
  const trapezoid = ((s.trapezoid - 50) / 50) * 0.20;
  const parallelogram = ((s.parallelogram - 50) / 50) * 0.14;
  const rotation = ((s.rotation - 50) / 50) * 0.085;

  let colorGain: [number, number, number] = [1, 1, 1];
  if (s.colorTempPreset === '9300K') {
    colorGain = [0.88, 0.94, 1.08];
  } else if (s.colorTempPreset === 'User') {
    colorGain = [
      0.25 + (s.colorR / 100) * 0.75,
      0.25 + (s.colorG / 100) * 0.75,
      0.25 + (s.colorB / 100) * 0.75,
    ];
  }

  return {
    brightnessOffset,
    contrastScale,
    posOffset,
    sizeScale,
    pincushion,
    pinBalance,
    trapezoid,
    parallelogram,
    rotation,
    colorGain,
    moireAmount: s.moire / 100,
    cameraZoom: computeOsdZoomFactor(s.zoom),
  };
}

/**
 * Hardcoded 8x12 microcontroller bitmap font:
 * - Strictly 1px-thick strokes (no doubled stems)
 * - Consistent cap line (row 1), x-height (row 4), baseline (row 9), descender (row 11)
 * - Consistent letter spacing (5px glyph body in cols 1..5, cols 0/6/7 clear, except M/W cols 0..6)
 */
export const OSD_FONT_8X12: Record<string, readonly number[]> = {
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00],
  ':': [0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00],
  ',': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x20, 0x00],
  '-': [0x00, 0x00, 0x00, 0x00, 0x00, 0x7c, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  '+': [0x00, 0x00, 0x00, 0x10, 0x10, 0x7c, 0x10, 0x10, 0x00, 0x00, 0x00, 0x00],
  '%': [0x00, 0x44, 0x04, 0x08, 0x08, 0x10, 0x20, 0x20, 0x40, 0x44, 0x00, 0x00],
  '/': [0x00, 0x04, 0x04, 0x08, 0x08, 0x10, 0x10, 0x20, 0x20, 0x40, 0x00, 0x00],
  '(': [0x00, 0x08, 0x10, 0x20, 0x20, 0x20, 0x20, 0x20, 0x10, 0x08, 0x00, 0x00],
  ')': [0x00, 0x20, 0x10, 0x08, 0x08, 0x08, 0x08, 0x08, 0x10, 0x20, 0x00, 0x00],
  '>': [0x00, 0x00, 0x40, 0x20, 0x10, 0x08, 0x10, 0x20, 0x40, 0x00, 0x00, 0x00],
  '<': [0x00, 0x00, 0x08, 0x10, 0x20, 0x40, 0x20, 0x10, 0x08, 0x00, 0x00, 0x00],
  '=': [0x00, 0x00, 0x00, 0x00, 0x7c, 0x00, 0x7c, 0x00, 0x00, 0x00, 0x00, 0x00],
  '[': [0x00, 0x38, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x38, 0x00, 0x00],
  ']': [0x00, 0x38, 0x08, 0x08, 0x08, 0x08, 0x08, 0x08, 0x08, 0x38, 0x00, 0x00],

  '0': [0x00, 0x38, 0x44, 0x44, 0x4c, 0x54, 0x64, 0x44, 0x44, 0x38, 0x00, 0x00],
  '1': [0x00, 0x10, 0x30, 0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x7c, 0x00, 0x00],
  '2': [0x00, 0x38, 0x44, 0x04, 0x04, 0x08, 0x10, 0x20, 0x40, 0x7c, 0x00, 0x00],
  '3': [0x00, 0x38, 0x44, 0x04, 0x04, 0x18, 0x04, 0x04, 0x44, 0x38, 0x00, 0x00],
  '4': [0x00, 0x08, 0x18, 0x28, 0x48, 0x48, 0x7c, 0x08, 0x08, 0x08, 0x00, 0x00],
  '5': [0x00, 0x7c, 0x40, 0x40, 0x40, 0x78, 0x04, 0x04, 0x44, 0x38, 0x00, 0x00],
  '6': [0x00, 0x38, 0x44, 0x40, 0x40, 0x78, 0x44, 0x44, 0x44, 0x38, 0x00, 0x00],
  '7': [0x00, 0x7c, 0x04, 0x04, 0x08, 0x08, 0x10, 0x10, 0x10, 0x10, 0x00, 0x00],
  '8': [0x00, 0x38, 0x44, 0x44, 0x44, 0x38, 0x44, 0x44, 0x44, 0x38, 0x00, 0x00],
  '9': [0x00, 0x38, 0x44, 0x44, 0x44, 0x3c, 0x04, 0x04, 0x44, 0x38, 0x00, 0x00],

  A: [0x00, 0x10, 0x28, 0x44, 0x44, 0x7c, 0x44, 0x44, 0x44, 0x44, 0x00, 0x00],
  B: [0x00, 0x78, 0x44, 0x44, 0x44, 0x78, 0x44, 0x44, 0x44, 0x78, 0x00, 0x00],
  C: [0x00, 0x38, 0x44, 0x40, 0x40, 0x40, 0x40, 0x40, 0x44, 0x38, 0x00, 0x00],
  D: [0x00, 0x78, 0x44, 0x44, 0x44, 0x44, 0x44, 0x44, 0x44, 0x78, 0x00, 0x00],
  E: [0x00, 0x7c, 0x40, 0x40, 0x40, 0x78, 0x40, 0x40, 0x40, 0x7c, 0x00, 0x00],
  F: [0x00, 0x7c, 0x40, 0x40, 0x40, 0x78, 0x40, 0x40, 0x40, 0x40, 0x00, 0x00],
  G: [0x00, 0x38, 0x44, 0x40, 0x40, 0x4c, 0x44, 0x44, 0x44, 0x38, 0x00, 0x00],
  H: [0x00, 0x44, 0x44, 0x44, 0x44, 0x7c, 0x44, 0x44, 0x44, 0x44, 0x00, 0x00],
  I: [0x00, 0x38, 0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x38, 0x00, 0x00],
  J: [0x00, 0x1c, 0x08, 0x08, 0x08, 0x08, 0x08, 0x48, 0x48, 0x30, 0x00, 0x00],
  K: [0x00, 0x44, 0x44, 0x48, 0x50, 0x60, 0x50, 0x48, 0x44, 0x44, 0x00, 0x00],
  L: [0x00, 0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x40, 0x7c, 0x00, 0x00],
  M: [0x00, 0x82, 0xc6, 0xaa, 0x92, 0x82, 0x82, 0x82, 0x82, 0x82, 0x00, 0x00],
  N: [0x00, 0x44, 0x64, 0x54, 0x54, 0x4c, 0x44, 0x44, 0x44, 0x44, 0x00, 0x00],
  O: [0x00, 0x38, 0x44, 0x44, 0x44, 0x44, 0x44, 0x44, 0x44, 0x38, 0x00, 0x00],
  P: [0x00, 0x78, 0x44, 0x44, 0x44, 0x78, 0x40, 0x40, 0x40, 0x40, 0x00, 0x00],
  Q: [0x00, 0x38, 0x44, 0x44, 0x44, 0x44, 0x44, 0x54, 0x48, 0x34, 0x00, 0x00],
  R: [0x00, 0x78, 0x44, 0x44, 0x44, 0x78, 0x50, 0x48, 0x44, 0x44, 0x00, 0x00],
  S: [0x00, 0x38, 0x44, 0x40, 0x20, 0x10, 0x08, 0x04, 0x44, 0x38, 0x00, 0x00],
  T: [0x00, 0x7c, 0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x00, 0x00],
  U: [0x00, 0x44, 0x44, 0x44, 0x44, 0x44, 0x44, 0x44, 0x44, 0x38, 0x00, 0x00],
  V: [0x00, 0x44, 0x44, 0x44, 0x44, 0x44, 0x44, 0x28, 0x28, 0x10, 0x00, 0x00],
  W: [0x00, 0x82, 0x82, 0x82, 0x82, 0x82, 0x92, 0xaa, 0xc6, 0x82, 0x00, 0x00],
  X: [0x00, 0x44, 0x44, 0x28, 0x28, 0x10, 0x28, 0x28, 0x44, 0x44, 0x00, 0x00],
  Y: [0x00, 0x44, 0x44, 0x28, 0x28, 0x10, 0x10, 0x10, 0x10, 0x10, 0x00, 0x00],
  Z: [0x00, 0x7c, 0x04, 0x08, 0x08, 0x10, 0x20, 0x20, 0x40, 0x7c, 0x00, 0x00],

  a: [0x00, 0x00, 0x00, 0x00, 0x38, 0x04, 0x3c, 0x44, 0x44, 0x3c, 0x00, 0x00],
  b: [0x00, 0x40, 0x40, 0x40, 0x78, 0x44, 0x44, 0x44, 0x44, 0x78, 0x00, 0x00],
  c: [0x00, 0x00, 0x00, 0x00, 0x38, 0x44, 0x40, 0x40, 0x44, 0x38, 0x00, 0x00],
  d: [0x00, 0x04, 0x04, 0x04, 0x3c, 0x44, 0x44, 0x44, 0x44, 0x3c, 0x00, 0x00],
  e: [0x00, 0x00, 0x00, 0x00, 0x38, 0x44, 0x7c, 0x40, 0x44, 0x38, 0x00, 0x00],
  f: [0x00, 0x18, 0x24, 0x20, 0x78, 0x20, 0x20, 0x20, 0x20, 0x20, 0x00, 0x00],
  g: [0x00, 0x00, 0x00, 0x00, 0x3c, 0x44, 0x44, 0x44, 0x3c, 0x04, 0x44, 0x38],
  h: [0x00, 0x40, 0x40, 0x40, 0x78, 0x44, 0x44, 0x44, 0x44, 0x44, 0x00, 0x00],
  i: [0x00, 0x00, 0x10, 0x00, 0x30, 0x10, 0x10, 0x10, 0x10, 0x38, 0x00, 0x00],
  j: [0x00, 0x00, 0x08, 0x00, 0x18, 0x08, 0x08, 0x08, 0x08, 0x08, 0x48, 0x30],
  k: [0x00, 0x40, 0x40, 0x40, 0x44, 0x48, 0x70, 0x48, 0x44, 0x44, 0x00, 0x00],
  l: [0x00, 0x30, 0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x38, 0x00, 0x00],
  m: [0x00, 0x00, 0x00, 0x00, 0xd8, 0xaa, 0x92, 0x92, 0x92, 0x92, 0x00, 0x00],
  n: [0x00, 0x00, 0x00, 0x00, 0x78, 0x44, 0x44, 0x44, 0x44, 0x44, 0x00, 0x00],
  o: [0x00, 0x00, 0x00, 0x00, 0x38, 0x44, 0x44, 0x44, 0x44, 0x38, 0x00, 0x00],
  p: [0x00, 0x00, 0x00, 0x00, 0x78, 0x44, 0x44, 0x44, 0x78, 0x40, 0x40, 0x40],
  q: [0x00, 0x00, 0x00, 0x00, 0x3c, 0x44, 0x44, 0x44, 0x3c, 0x04, 0x04, 0x04],
  r: [0x00, 0x00, 0x00, 0x00, 0x58, 0x64, 0x40, 0x40, 0x40, 0x40, 0x00, 0x00],
  s: [0x00, 0x00, 0x00, 0x00, 0x3c, 0x40, 0x38, 0x04, 0x44, 0x38, 0x00, 0x00],
  t: [0x00, 0x20, 0x20, 0x20, 0x78, 0x20, 0x20, 0x20, 0x24, 0x18, 0x00, 0x00],
  u: [0x00, 0x00, 0x00, 0x00, 0x44, 0x44, 0x44, 0x44, 0x44, 0x3c, 0x00, 0x00],
  v: [0x00, 0x00, 0x00, 0x00, 0x44, 0x44, 0x44, 0x28, 0x28, 0x10, 0x00, 0x00],
  w: [0x00, 0x00, 0x00, 0x00, 0x82, 0x82, 0x92, 0x92, 0xaa, 0x44, 0x00, 0x00],
  x: [0x00, 0x00, 0x00, 0x00, 0x44, 0x28, 0x10, 0x10, 0x28, 0x44, 0x00, 0x00],
  y: [0x00, 0x00, 0x00, 0x00, 0x44, 0x44, 0x44, 0x44, 0x3c, 0x04, 0x44, 0x38],
  z: [0x00, 0x00, 0x00, 0x00, 0x7c, 0x08, 0x10, 0x20, 0x40, 0x7c, 0x00, 0x00],
};

// Hardcoded 16x16 pixel-art icons (16 rows of 16-bit values, MSB = leftmost pixel)
export const OSD_ICONS_16X16: Record<OsdItemId, readonly number[]> = {
  brightness: [
    0x0180, 0x0180, 0x2184, 0x1008, 0x03c0, 0x0420, 0x0ff0, 0xcff3,
    0xcff3, 0x0ff0, 0x0420, 0x03c0, 0x1008, 0x2184, 0x0180, 0x0180,
  ],
  contrast: [
    0x03c0, 0x0ff0, 0x1fe8, 0x3fc4, 0x3f84, 0x7f02, 0x7f02, 0x7f02,
    0x7f02, 0x7f02, 0x7f02, 0x3f84, 0x3fc4, 0x1fe8, 0x0ff0, 0x03c0,
  ],
  hPos: [
    0xffff, 0x8001, 0x8001, 0x8241, 0x8661, 0x8e71, 0x9ff9, 0xffff,
    0x9ff9, 0x8e71, 0x8661, 0x8241, 0x8001, 0x8001, 0x8001, 0xffff,
  ],
  vPos: [
    0xffff, 0x8181, 0x83c1, 0x87e1, 0x8ff1, 0x8181, 0x8181, 0x8181,
    0x8181, 0x8181, 0x8181, 0x8ff1, 0x87e1, 0x83c1, 0x8181, 0xffff,
  ],
  hSize: [
    0x8001, 0x8001, 0x8001, 0x8421, 0x8c31, 0x9ff9, 0xbffd, 0xffff,
    0xbffd, 0x9ff9, 0x8c31, 0x8421, 0x8001, 0x8001, 0x8001, 0x8001,
  ],
  vSize: [
    0xffff, 0x0180, 0x03c0, 0x07e0, 0x0ff0, 0x0180, 0x0180, 0x0000,
    0x0000, 0x0180, 0x0180, 0x0ff0, 0x07e0, 0x03c0, 0x0180, 0xffff,
  ],
  pincushion: [
    0xffff, 0x8001, 0x4002, 0x4002, 0x2004, 0x2004, 0x1008, 0x1008,
    0x1008, 0x1008, 0x2004, 0x2004, 0x4002, 0x4002, 0x8001, 0xffff,
  ],
  pinBalance: [
    0xffff, 0x8002, 0x8004, 0x8008, 0x4008, 0x4010, 0x2010, 0x2010,
    0x2010, 0x2010, 0x4010, 0x4008, 0x8008, 0x8004, 0x8002, 0xffff,
  ],
  trapezoid: [
    0x0ff0, 0x0810, 0x1008, 0x1008, 0x1008, 0x2004, 0x2004, 0x2004,
    0x4002, 0x4002, 0x4002, 0x8001, 0x8001, 0x8001, 0x8001, 0xffff,
  ],
  parallelogram: [
    0x03ff, 0x0401, 0x0401, 0x0802, 0x0802, 0x1004, 0x1004, 0x2008,
    0x2008, 0x4010, 0x4010, 0x8020, 0x8020, 0x8020, 0x8020, 0xffc0,
  ],
  rotation: [
    0x07e0, 0x1ff8, 0x381c, 0x6006, 0x47e2, 0x8421, 0x8420, 0x87e0,
    0x8000, 0x8000, 0x4002, 0x6006, 0x381c, 0x1ff8, 0x07e0, 0x0000,
  ],
  colorTemp: [
    0x03c0, 0x0ff0, 0x1818, 0x23c4, 0x47e2, 0x4662, 0x8661, 0x87e1,
    0x83c1, 0x8181, 0x43c2, 0x47e2, 0x23c4, 0x1818, 0x0ff0, 0x03c0,
  ],
  degauss: [
    0x83c1, 0x4ff2, 0x2c34, 0x1818, 0x300c, 0x2184, 0x63c6, 0x6246,
    0x63c6, 0x2184, 0x300c, 0x1818, 0x0c30, 0x0420, 0x0240, 0x0180,
  ],
  moire: [
    0xc631, 0x6318, 0x318c, 0x18c6, 0x318c, 0x6318, 0xc631, 0x6318,
    0x318c, 0x18c6, 0x318c, 0x6318, 0xc631, 0x6318, 0x318c, 0x18c6,
  ],
  osdPos: [
    0xffff, 0x8001, 0x8001, 0x87e1, 0x8421, 0x8421, 0x8421, 0x87e1,
    0x8001, 0x8001, 0x8001, 0x8001, 0x8001, 0x8001, 0x8001, 0xffff,
  ],
  recall: [
    0x03e0, 0x0ff8, 0x1c1c, 0x3004, 0x7c02, 0x7802, 0x7001, 0x4001,
    0x0001, 0x0002, 0x4002, 0x6004, 0x3008, 0x1ff0, 0x07c0, 0x0000,
  ],
  zoom: [
    0x07c0, 0x1830, 0x2108, 0x4104, 0x47c4, 0x4104, 0x2108, 0x1830,
    0x07f0, 0x0038, 0x001c, 0x000e, 0x0006, 0x0000, 0x0000, 0x0000,
  ],
  dosOptions: [
    0x0000, 0x0000, 0x3c00, 0x4200, 0x40c8, 0x40c4, 0x4002, 0x40c4,
    0x42c8, 0x3c00, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000,
  ],
};

export interface OsdCallbacks {
  onDegauss: () => void;
  onOpenDosOptions: () => void;
  onBlip?: () => void;
}

function disableSmoothing(ctx: CanvasRenderingContext2D): void {
  ctx.imageSmoothingEnabled = false;
  const legacy = ctx as unknown as {
    webkitImageSmoothingEnabled?: boolean;
    mozImageSmoothingEnabled?: boolean;
    msImageSmoothingEnabled?: boolean;
  };
  legacy.webkitImageSmoothingEnabled = false;
  legacy.mozImageSmoothingEnabled = false;
  legacy.msImageSmoothingEnabled = false;
}

export class CrtOsdController {
  public isOpen = false;
  public selectedIndex = 0;
  public settings: OsdSettings = { ...DEFAULT_OSD_SETTINGS };
  public colorSubMode = false;
  public colorSubIndex = 0;
  public inactivityTimer = 0;
  public statusFlashText = '';
  public statusFlashTimer = 0;

  public readonly pixels = new Uint8Array(OSD_BUF_WIDTH * OSD_BUF_HEIGHT * 4);
  public dirty = true;
  public gpuDirty = true;

  public readonly nativeCanvas: HTMLCanvasElement | null = null;
  public readonly scaledCanvas: HTMLCanvasElement | null = null;
  private nativeCtx: CanvasRenderingContext2D | null = null;
  private scaledCtx: CanvasRenderingContext2D | null = null;
  private nativeImageData: ImageData | null = null;

  private callbacks: OsdCallbacks;
  private holdRepeatAction: 'left' | 'right' | 'up' | 'down' | null = null;
  private holdRepeatTimer = 0;

  constructor(callbacks: OsdCallbacks) {
    this.callbacks = callbacks;

    if (typeof document !== 'undefined') {
      const nCan = document.createElement('canvas');
      nCan.width = OSD_BUF_WIDTH;
      nCan.height = OSD_BUF_HEIGHT;
      nCan.style.imageRendering = 'pixelated';
      const nCtx = nCan.getContext('2d');
      if (nCtx) {
        disableSmoothing(nCtx);
        this.nativeCanvas = nCan;
        this.nativeCtx = nCtx;
        this.nativeImageData = nCtx.createImageData(OSD_BUF_WIDTH, OSD_BUF_HEIGHT);
      }

      const sCan = document.createElement('canvas');
      sCan.width = OSD_SCALED_WIDTH;
      sCan.height = OSD_SCALED_HEIGHT;
      sCan.style.imageRendering = 'pixelated';
      const sCtx = sCan.getContext('2d');
      if (sCtx) {
        disableSmoothing(sCtx);
        this.scaledCanvas = sCan;
        this.scaledCtx = sCtx;
      }
    }
  }

  public open(): void {
    this.isOpen = true;
    this.colorSubMode = false;
    this.inactivityTimer = OSD_AUTO_CLOSE_SEC;
    this.dirty = true;
    this.gpuDirty = true;
    this.callbacks.onBlip?.();
  }

  public close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.colorSubMode = false;
    this.statusFlashTimer = 0;
    this.dirty = true;
    this.gpuDirty = true;
    this.callbacks.onBlip?.();
  }

  public toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  public recallDefaults(): void {
    this.settings = { ...DEFAULT_OSD_SETTINGS };
    this.colorSubMode = false;
    this.statusFlashText = 'FACTORY RECALL';
    this.statusFlashTimer = 1.4;
    this.dirty = true;
  }

  public update(input: InputState, dt: number, is640x480Mode: boolean): boolean {
    if (this.statusFlashTimer > 0) {
      this.statusFlashTimer = Math.max(0, this.statusFlashTimer - dt);
      if (this.statusFlashTimer === 0) {
        this.statusFlashText = '';
        this.dirty = true;
      }
    }

    if (!this.isOpen) return false;

    this.inactivityTimer -= dt;
    if (this.inactivityTimer <= 0) {
      this.close();
      return false;
    }

    let touched = false;
    const resetTimer = (): void => {
      this.inactivityTimer = OSD_AUTO_CLOSE_SEC;
      touched = true;
    };

    if (input.wasCodeJustPressed('F10')) {
      this.close();
      return true;
    }

    if (input.has('cancel')) {
      resetTimer();
      if (this.colorSubMode) {
        this.colorSubMode = false;
        this.callbacks.onBlip?.();
      } else {
        this.close();
      }
      if (touched) this.dirty = true;
      return true;
    }

    const item = OSD_MENU_ITEMS[this.selectedIndex]!;

    let repeatDir: 'left' | 'right' | 'up' | 'down' | null = null;
    if (input.isHeld('left')) repeatDir = 'left';
    else if (input.isHeld('right')) repeatDir = 'right';
    else if (input.isHeld('up')) repeatDir = 'up';
    else if (input.isHeld('down')) repeatDir = 'down';

    let firedRepeat: 'left' | 'right' | 'up' | 'down' | null = null;
    if (repeatDir && !input.has(repeatDir)) {
      if (this.holdRepeatAction !== repeatDir) {
        this.holdRepeatAction = repeatDir;
        this.holdRepeatTimer = 0.28;
      } else {
        this.holdRepeatTimer -= dt;
        if (this.holdRepeatTimer <= 0) {
          this.holdRepeatTimer = 0.055;
          firedRepeat = repeatDir;
        }
      }
    } else if (repeatDir && input.has(repeatDir)) {
      this.holdRepeatAction = repeatDir;
      this.holdRepeatTimer = 0.28;
    } else {
      this.holdRepeatAction = null;
      this.holdRepeatTimer = 0;
    }

    const trigLeft = input.has('left') || firedRepeat === 'left';
    const trigRight = input.has('right') || firedRepeat === 'right';
    const trigUp = input.has('up') || firedRepeat === 'up';
    const trigDown = input.has('down') || firedRepeat === 'down';

    if (this.colorSubMode && item.id === 'colorTemp') {
      if (trigUp) {
        resetTimer();
        this.colorSubIndex = (this.colorSubIndex + 3) % 4;
        this.callbacks.onBlip?.();
      } else if (trigDown) {
        resetTimer();
        this.colorSubIndex = (this.colorSubIndex + 1) % 4;
        this.callbacks.onBlip?.();
      } else if (trigLeft || trigRight) {
        resetTimer();
        const dir = trigRight ? 1 : -1;
        if (this.colorSubIndex === 0) {
          this.cycleColorPreset(dir);
        } else {
          this.settings.colorTempPreset = 'User';
          const step = dir * 2;
          if (this.colorSubIndex === 1) {
            this.settings.colorR = Math.max(0, Math.min(100, this.settings.colorR + step));
          } else if (this.colorSubIndex === 2) {
            this.settings.colorG = Math.max(0, Math.min(100, this.settings.colorG + step));
          } else {
            this.settings.colorB = Math.max(0, Math.min(100, this.settings.colorB + step));
          }
        }
        this.callbacks.onBlip?.();
      } else if (input.has('confirm')) {
        resetTimer();
        this.colorSubMode = false;
        this.callbacks.onBlip?.();
      }
      if (touched) this.renderPixels(is640x480Mode);
      return true;
    }

    if (trigUp) {
      resetTimer();
      this.selectedIndex =
        (this.selectedIndex - 1 + OSD_MENU_ITEMS.length) % OSD_MENU_ITEMS.length;
      this.callbacks.onBlip?.();
    } else if (trigDown) {
      resetTimer();
      this.selectedIndex = (this.selectedIndex + 1) % OSD_MENU_ITEMS.length;
      this.callbacks.onBlip?.();
    } else if (trigLeft || trigRight) {
      resetTimer();
      const dir = trigRight ? 1 : -1;
      this.adjustItem(item, dir);
      this.callbacks.onBlip?.();
    } else if (input.has('confirm')) {
      resetTimer();
      if (item.id === 'colorTemp') {
        this.colorSubMode = true;
        this.colorSubIndex = 0;
        this.callbacks.onBlip?.();
      } else if (item.id === 'degauss') {
        this.statusFlashText = 'DEGAUSSING...';
        this.statusFlashTimer = 1.5;
        this.callbacks.onDegauss();
      } else if (item.id === 'recall') {
        this.recallDefaults();
        this.callbacks.onBlip?.();
      } else if (item.id === 'dosOptions') {
        this.isOpen = false;
        this.dirty = true;
        this.gpuDirty = true;
        this.callbacks.onBlip?.();
        this.callbacks.onOpenDosOptions();
        return true;
      }
    }

    if (touched || this.dirty) {
      this.renderPixels(is640x480Mode);
    }

    return true;
  }

  private cycleColorPreset(dir: number): void {
    const order: ColorTempPreset[] = ['6500K', '9300K', 'User'];
    const idx = order.indexOf(this.settings.colorTempPreset);
    const next = order[(idx + dir + order.length) % order.length]!;
    this.settings.colorTempPreset = next;
    if (next === '6500K') {
      this.settings.colorR = 100;
      this.settings.colorG = 100;
      this.settings.colorB = 100;
    } else if (next === '9300K') {
      this.settings.colorR = 88;
      this.settings.colorG = 94;
      this.settings.colorB = 100;
    }
  }

  private adjustItem(item: OsdMenuItem, dir: number): void {
    if (item.kind === 'colorTemp') {
      this.cycleColorPreset(dir);
      return;
    }
    if (item.kind !== 'slider') return;
    const key = item.id as keyof Omit<
      OsdSettings,
      'colorTempPreset' | 'colorR' | 'colorG' | 'colorB'
    >;
    const cur = this.settings[key];
    this.settings[key] = Math.max(0, Math.min(100, cur + dir * 2));
  }

  private putPixel(x: number, y: number, r: number, g: number, b: number, a = 255): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || ix >= OSD_BUF_WIDTH || iy < 0 || iy >= OSD_BUF_HEIGHT) return;
    const idx = (iy * OSD_BUF_WIDTH + ix) * 4;
    this.pixels[idx] = r;
    this.pixels[idx + 1] = g;
    this.pixels[idx + 2] = b;
    this.pixels[idx + 3] = a;
  }

  private fillRect(
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    g: number,
    b: number,
    a = 255
  ): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(OSD_BUF_WIDTH, Math.floor(x + w));
    const y1 = Math.min(OSD_BUF_HEIGHT, Math.floor(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const idx = (py * OSD_BUF_WIDTH + px) * 4;
        this.pixels[idx] = r;
        this.pixels[idx + 1] = g;
        this.pixels[idx + 2] = b;
        this.pixels[idx + 3] = a;
      }
    }
  }

  private drawRectBorder(
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    g: number,
    b: number
  ): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iw = Math.floor(w);
    const ih = Math.floor(h);
    this.fillRect(ix, iy, iw, 1, r, g, b);
    this.fillRect(ix, iy + ih - 1, iw, 1, r, g, b);
    this.fillRect(ix, iy, 1, ih, r, g, b);
    this.fillRect(ix + iw - 1, iy, 1, ih, r, g, b);
  }

  private drawOsdText(x: number, y: number, text: string, r: number, g: number, b: number): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const advance = 8;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      const glyph =
        OSD_FONT_8X12[ch] ?? OSD_FONT_8X12[ch.toUpperCase()] ?? OSD_FONT_8X12[' ']!;
      const gx0 = ix + i * advance;
      for (let row = 0; row < 12; row++) {
        const bits = glyph[row] ?? 0;
        if (!bits) continue;
        for (let col = 0; col < 8; col++) {
          if ((bits & (0x80 >> col)) !== 0) {
            this.putPixel(gx0 + col, iy + row, r, g, b, 255);
          }
        }
      }
    }
  }

  private drawOsdTextCentered(
    cx: number,
    y: number,
    text: string,
    r: number,
    g: number,
    b: number
  ): void {
    const x = Math.floor(cx - (text.length * 8) / 2);
    this.drawOsdText(x, Math.floor(y), text, r, g, b);
  }

  private drawIcon(id: OsdItemId, x: number, y: number, r: number, g: number, b: number): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const rows = OSD_ICONS_16X16[id];
    for (let ry = 0; ry < 16; ry++) {
      const bits = rows[ry] ?? 0;
      if (!bits) continue;
      for (let rx = 0; rx < 16; rx++) {
        if ((bits & (0x8000 >> rx)) !== 0) {
          this.putPixel(ix + rx, iy + ry, r, g, b, 255);
        }
      }
    }
  }

  public renderPixels(is640x480Mode: boolean): void {
    this.dirty = false;
    this.gpuDirty = true;
    this.pixels.fill(0);
    if (!this.isOpen) {
      this.syncOffscreenCanvases();
      return;
    }

    // Flat solid colors, integer pixel grid (320x200 native -> 2x integer 640x400)
    const cols = 9;
    const rows = 2;
    const cellW = 20; // 1px border + 1px pad + 16px icon + 1px pad + 1px border (shared step 19)
    const cellH = 20;
    const step = 19;
    const gridW = cols * step + 1; // 172
    const gridH = rows * step + 1; // 39
    const panelW = gridW + 6; // 178
    const whiteH = 52;
    const panelH = gridH + whiteH + 6; // 97

    const marginX = 8;
    const marginY = 6;
    const totalH = panelH + 30;
    const posFrac = this.settings.osdPos / 100;
    const px = Math.round(marginX + posFrac * (OSD_BUF_WIDTH - panelW - marginX * 2));
    const py = Math.round(marginY + posFrac * (OSD_BUF_HEIGHT - totalH - marginY * 2));

    // Flat saturated CRT OSD blue background + crisp 1px light border
    this.fillRect(px, py, panelW, panelH, 0, 72, 208, 255);
    this.drawRectBorder(px, py, panelW, panelH, 168, 218, 255);

    const gridX = px + 3;
    const gridY = py + 3;

    // Top 9x2 icon cell grid with 16x16 white pixel-art icons (selected cell = flat red)
    for (let i = 0; i < cols * rows; i++) {
      const c = i % cols;
      const r = Math.floor(i / cols);
      const cx = gridX + c * step;
      const cy = gridY + r * step;
      const isSelected = i === this.selectedIndex;

      if (isSelected) {
        this.fillRect(cx + 1, cy + 1, cellW - 2, cellH - 2, 232, 24, 24, 255);
      } else {
        this.fillRect(cx + 1, cy + 1, cellW - 2, cellH - 2, 0, 84, 224, 255);
      }
      this.drawRectBorder(cx, cy, cellW, cellH, 152, 208, 255);

      const item = OSD_MENU_ITEMS[i];
      if (item) {
        this.drawIcon(item.id, cx + 2, cy + 2, 255, 255, 255);
      }
    }

    // Flat white inner readout body
    const whiteX = px + 3;
    const whiteY = gridY + gridH + 2;
    const whiteW = gridW;
    this.fillRect(whiteX, whiteY, whiteW, whiteH, 244, 246, 252, 255);
    this.drawRectBorder(whiteX, whiteY, whiteW, whiteH, 148, 204, 255);

    const centerX = px + Math.floor(panelW / 2);
    const activeItem = OSD_MENU_ITEMS[this.selectedIndex]!;

    // Flat bright red OSD pixel font (#e81616) — zero shadow, zero AA
    const rr = 232;
    const rg = 22;
    const rb = 22;

    if (this.colorSubMode && activeItem.id === 'colorTemp') {
      const subNames = ['Preset', 'Red Gain', 'Green Gain', 'Blue Gain'];
      const title = subNames[this.colorSubIndex]!;
      this.drawOsdTextCentered(centerX, whiteY + 4, title, rr, rg, rb);

      if (this.colorSubIndex === 0) {
        this.drawOsdTextCentered(
          centerX,
          whiteY + 21,
          `< ${this.settings.colorTempPreset} >`,
          rr,
          rg,
          rb
        );
        this.drawOsdTextCentered(centerX, whiteY + 36, 'UP/DN: R/G/B', 0, 72, 208);
      } else {
        const val =
          this.colorSubIndex === 1
            ? this.settings.colorR
            : this.colorSubIndex === 2
              ? this.settings.colorG
              : this.settings.colorB;
        this.drawSliderBar(centerX - 60, whiteY + 20, 120, 10, val);
        this.drawOsdTextCentered(centerX, whiteY + 35, String(val), rr, rg, rb);
      }
    } else {
      this.drawOsdTextCentered(centerX, whiteY + 4, activeItem.label, rr, rg, rb);

      if (this.statusFlashText) {
        this.drawOsdTextCentered(centerX, whiteY + 23, this.statusFlashText, rr, rg, rb);
      } else if (activeItem.kind === 'slider') {
        const key = activeItem.id as keyof Omit<
          OsdSettings,
          'colorTempPreset' | 'colorR' | 'colorG' | 'colorB'
        >;
        const val = this.settings[key];
        this.drawSliderBar(centerX - 60, whiteY + 20, 120, 10, val);
        const valueLabel =
          activeItem.id === 'zoom'
            ? `${val} (${computeOsdZoomFactor(val).toFixed(2)}x)`
            : String(val);
        this.drawOsdTextCentered(centerX, whiteY + 35, valueLabel, rr, rg, rb);
      } else if (activeItem.kind === 'colorTemp') {
        const presetLabel = `< ${this.settings.colorTempPreset} >`;
        this.drawOsdTextCentered(centerX, whiteY + 19, presetLabel, rr, rg, rb);
        const rgbLine =
          this.settings.colorTempPreset === 'User'
            ? `R${this.settings.colorR} G${this.settings.colorG} B${this.settings.colorB}`
            : '[ENTER] R/G/B';
        this.drawOsdTextCentered(centerX, whiteY + 35, rgbLine, rr, rg, rb);
      } else {
        const prompt =
          activeItem.id === 'degauss'
            ? '[ENTER] DEGAUSS'
            : activeItem.id === 'recall'
              ? '[ENTER] RESET'
              : '[ENTER] OPEN';
        this.drawOsdTextCentered(centerX, whiteY + 23, prompt, rr, rg, rb);
      }
    }

    // Bottom mode & sync readout straight over video (flat red, exact 1x font scale, zero shadow)
    const syncText = is640x480Mode ? 'H:31.5kHz  V:59.9Hz' : 'H:31.5kHz  V:70.0Hz';
    this.drawOsdTextCentered(centerX, py + panelH + 4, 'User Mode', rr, rg, rb);
    this.drawOsdTextCentered(centerX, py + panelH + 17, syncText, rr, rg, rb);

    this.syncOffscreenCanvases();
  }

  private syncOffscreenCanvases(): void {
    if (!this.nativeCtx || !this.nativeImageData || !this.scaledCtx || !this.nativeCanvas) {
      return;
    }
    this.nativeImageData.data.set(this.pixels);
    this.nativeCtx.putImageData(this.nativeImageData, 0, 0);

    disableSmoothing(this.scaledCtx);
    this.scaledCtx.clearRect(0, 0, OSD_SCALED_WIDTH, OSD_SCALED_HEIGHT);
    this.scaledCtx.drawImage(
      this.nativeCanvas,
      0,
      0,
      OSD_BUF_WIDTH,
      OSD_BUF_HEIGHT,
      0,
      0,
      OSD_SCALED_WIDTH,
      OSD_SCALED_HEIGHT
    );
  }

  private drawSliderBar(x: number, y: number, w: number, h: number, value0to100: number): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iw = Math.floor(w);
    const ih = Math.floor(h);
    this.drawRectBorder(ix, iy, iw, ih, 232, 22, 22);
    const innerW = iw - 4;
    const fillW = Math.round((Math.max(0, Math.min(100, value0to100)) / 100) * innerW);
    if (fillW > 0) {
      this.fillRect(ix + 2, iy + 2, fillW, ih - 4, 232, 22, 22, 255);
    }
  }
}
