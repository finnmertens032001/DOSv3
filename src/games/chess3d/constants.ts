/**
 * ============================================================================
 * 3D CHESS (1992 SHAREWARE VGA EDITION) — CONSTANTS & THEMES
 * ============================================================================
 */

export const SCREEN_W = 320;
export const SCREEN_H = 200;

/**
 * Toggleable early-90s integer vertex snapping ("wobbly" DOS/PS1 polygon feel).
 * Set to false for sub-pixel triangle rasterization.
 */
export const SNAP_VERTICES_TO_WHOLE_PIXELS = true;

/**
 * Toggleable sparse 2x2 ordered dithering between adjacent ramp shades on large faces.
 */
export const DITHER_LARGE_FACES = true;

export const Z_NEAR = 0.35;
export const Z_FAR = 32.0;
export const FOV_DEG = 46;

export const RAMP_SIZE = 16;
export const SHADE_BANDS = 10; // Visibly banded 10-step lighting inside each 16-shade ramp

// Directional light + ambient (world space, pointing toward light source)
export const LIGHT_DIR: readonly [number, number, number] = [-0.46, 0.79, 0.41];
export const LIGHT_AMBIENT = 0.24;
export const LIGHT_DIFFUSE = 0.76;

export const RAMPS = {
  LIGHT_GRAY: 0,
  DARK_GRAY: 16,
  OLIVE: 32,
  RED: 48,
  CYAN: 64,
  WOOD_DARK: 80,
  WOOD_LIGHT: 96,
  DARK_BLUE: 112,
  METALLIC: 128,
} as const;

export const UI_COL = {
  BLACK: 240,
  WHITE: 241,
  BLUE: 242,
  BLUE_LIGHT: 243,
  CYAN: 244,
  YELLOW: 245,
  GREEN: 246,
  RED: 247,
  GRAY: 248,
  DARK_GRAY: 249,
  AMBER: 250,
  BORDER: 251,
} as const;

export type BoardThemeId = 'olive_gray' | 'red_cyan' | 'wood';

export interface BoardThemeDef {
  id: BoardThemeId;
  label: string;
  lightSquareRamp: number;
  darkSquareRamp: number;
  borderRamp: number;
  whitePieceRamp: number;
  blackPieceRamp: number;
}

export const BOARD_THEMES: Record<BoardThemeId, BoardThemeDef> = {
  olive_gray: {
    id: 'olive_gray',
    label: 'OLIVE / GRAY',
    lightSquareRamp: RAMPS.LIGHT_GRAY,
    darkSquareRamp: RAMPS.OLIVE,
    borderRamp: RAMPS.DARK_GRAY,
    whitePieceRamp: RAMPS.LIGHT_GRAY,
    blackPieceRamp: RAMPS.DARK_BLUE,
  },
  red_cyan: {
    id: 'red_cyan',
    label: 'RED / CYAN',
    lightSquareRamp: RAMPS.CYAN,
    darkSquareRamp: RAMPS.RED,
    borderRamp: RAMPS.DARK_GRAY,
    whitePieceRamp: RAMPS.CYAN,
    blackPieceRamp: RAMPS.RED,
  },
  wood: {
    id: 'wood',
    label: 'WOOD',
    lightSquareRamp: RAMPS.WOOD_LIGHT,
    darkSquareRamp: RAMPS.WOOD_DARK,
    borderRamp: RAMPS.WOOD_DARK,
    whitePieceRamp: RAMPS.LIGHT_GRAY,
    blackPieceRamp: RAMPS.RED,
  },
};

export const THEME_ORDER: readonly BoardThemeId[] = ['olive_gray', 'red_cyan', 'wood'];

export const DIFFICULTY_LABELS: Record<1 | 2 | 3 | 4, string> = {
  1: '1 - NOVICE',
  2: '2 - AMATEUR',
  3: '3 - CLUB',
  4: '4 - MASTER',
};

export const CAMERA_PRESETS = {
  white: { yaw: 0, pitch: 0.72, dist: 12.6 },
  black: { yaw: Math.PI, pitch: 0.72, dist: 12.6 },
  top: { yaw: 0, pitch: 1.42, dist: 13.8 },
  side: { yaw: Math.PI * 0.5, pitch: 0.56, dist: 13.2 },
} as const;
