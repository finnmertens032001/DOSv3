import type { DynamicFitMode } from '../../engine/gameInterface';

/**
 * ============================================================================
 * FLASH PLAYER — TUNING & EMULATOR CONSTANTS
 * Edit these values to adjust scan depth, Ruffle CDN version, CRT scanlines,
 * fit/stretch mode, and thumbnail capture timing.
 * ============================================================================
 */

export const RUFFLE_VERSION = '0.8.0';
export const RUFFLE_PUBLIC_PATH = `https://cdn.jsdelivr.net/npm/@ruffle-rs/ruffle@${RUFFLE_VERSION}/`;
export const RUFFLE_CDN_URLS = [
  `https://cdn.jsdelivr.net/npm/@ruffle-rs/ruffle@${RUFFLE_VERSION}/ruffle.js`,
  `https://unpkg.com/@ruffle-rs/ruffle@${RUFFLE_VERSION}/ruffle.js`,
] as const;

export const MAX_SCAN_DEPTH = 4;
export const DEFAULT_FIT_MODE: DynamicFitMode = 'fit';
export const DYNAMIC_SCANLINE_COUNT = 360;

export const DEFAULT_STAGE_WIDTH = 550;
export const DEFAULT_STAGE_HEIGHT = 400;

export const PORTAL_WIDTH = 640;
export const PORTAL_HEIGHT = 480;

export const THUMBNAIL_CAPTURE_DELAY_SEC = 3.0;
export const THUMBNAIL_WIDTH = 160;
export const THUMBNAIL_HEIGHT = 120;

export const BLANK_CAPTURE_FALLBACK_FRAMES = 30;
export const VISIBLE_DOS_ROWS = 14;
