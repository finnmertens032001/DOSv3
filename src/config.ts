/**
 * ============================================================================
 * CRT & SYSTEM TWEAK CONSTANTS
 * Edit these values to tune the CRT phosphor, shader optics, bezel geometry,
 * and audio without touching any rendering or game logic.
 * ============================================================================
 */

export type PhosphorMode = 'green' | 'amber';

export interface PhosphorPalette {
  name: string;
  rgb: [number, number, number];       // Primary phosphor tint (0..1)
  brightRgb: [number, number, number]; // Highlight/flash tint (0..1)
  dimHex: string;
  midHex: string;
  brightHex: string;
}

export const PHOSPHOR_PALETTES: Record<PhosphorMode, PhosphorPalette> = {
  green: {
    name: 'P1 GREEN',
    rgb: [0.20, 1.00, 0.40],          // #33ff66 style
    brightRgb: [0.76, 1.00, 0.84],
    dimHex: '#125c28',
    midHex: '#33ff66',
    brightHex: '#b8ffd0',
  },
  amber: {
    name: 'P3 AMBER',
    rgb: [1.00, 0.68, 0.14],          // Classic warm amber #ffad24
    brightRgb: [1.00, 0.90, 0.62],
    dimHex: '#663f08',
    midHex: '#ffb024',
    brightHex: '#ffe699',
  },
};

export const CRT_CONFIG = {
  // Default phosphor setting ('green' | 'amber')
  defaultPhosphor: 'green' as PhosphorMode,

  // Character grid resolution (Layer 2 & 3 contract)
  gridCols: 80,
  gridRows: 25,
  cellWidth: 8,
  cellHeight: 16,
  // Offscreen screen canvas size: 640x400
  canvasWidth: 640,
  canvasHeight: 400,
  // Framebuffer mode resolution (NES 256x240)
  framebufferWidth: 256,
  framebufferHeight: 240,

  // Subtle CRT optical & shader parameters
  curvature: 0.042,          // Mild barrel distortion (few percent)
  scanlineStrength: 0.21,    // Organic beam-profile scanline gaps
  triadStrength: 0.09,       // Microscopic RGB slot-mask / phosphor grain in bright areas
  chromaticAberration: 0.0018, // Subtle edge RGB separation
  bloomStrength: 0.34,       // Soft phosphor glow + electron-beam bleed
  beamBleedStrength: 0.22,   // Bright pixel bleed into neighboring scanlines
  glassHazeStrength: 0.048,  // Volumetric internal phosphor glass scatter
  innerHaloStrength: 0.095,  // Curved glass-edge internal halo illumination
  vignetteStrength: 0.22,    // Gentle corner darkening
  flickerAmount: 0.014,      // Slow ~1.5% brightness modulation + noise
  rollingBandStrength: 0.022,// Very faint, wide, slow rolling brightness band
  glassReflectionStrength: 0.034, // Subtle 2-4% curved glass room/Fresnel reflections
  phosphorPersistence: 0.38, // Slight ghosting decay factor on moving content
  powerOnDuration: 0.65,     // Seconds for horizontal line -> full screen expand
  powerOffDuration: 0.44,    // Seconds for screen collapse to a center dot

  // Plastic bezel geometry & surface tuning
  bezelThickness: 0.44,      // Chunky frame width around 4:3 screen (world units)
  bezelChinExtra: 0.08,      // Slightly thicker bottom bezel edge
  bezelDepth: 0.28,          // Front-to-back bezel relief depth
  bezelInnerRadius: 0.12,    // Subtle CRT glass corner rounding
  bezelOuterRadius: 0.20,    // Outer frame corner rounding
  bezelGlossiness: 0.56,     // 0..1 specular glossiness on plastic & inner lip
  bezelLightReach: 1.45,     // How strongly screen light illuminates the bezel
  bezelLightSmoothing: 9.0,  // Temporal smoothing speed (prevents strobing)

  // Subtle front-camera breathing/sway (a few pixels)
  cameraSwayAmount: 0.014,
  cameraSwaySpeed: 0.35,

  // Sound defaults
  soundEnabledByDefault: true,
};
