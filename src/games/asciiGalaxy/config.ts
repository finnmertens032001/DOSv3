/**
 * ============================================================================
 * ASCII GALAXY — TUNABLE CONFIGURATION CONSTANTS
 * All simulation parameters, Milky Way structural constants, zoom limits,
 * time steps, and VGA palette definitions live here.
 * ============================================================================
 */

export const GALAXY_CONFIG = {
  // Default and allowed total star counts (billions)
  minStarsBillion: 100,
  maxStarsBillion: 400,
  defaultStarsBillion: 250,
  defaultSeed: 19890420,

  // Milky Way structure (in light years)
  galaxyDiameterLy: 100_000,
  galaxyRadiusLy: 50_000,
  diskThicknessLy: 1_000,
  thinDiskScaleLengthLy: 8_480, // ~2.6 kpc
  thinDiskScaleHeightLy: 978,   // ~300 pc
  thickDiskScaleLengthLy: 11_740, // ~3.6 kpc
  thickDiskScaleHeightLy: 2_935,  // ~900 pc
  bulgeScaleRadiusLy: 2_600,
  barHalfLengthLy: 13_000,
  barAngleRad: (27 * Math.PI) / 180,
  haloScaleRadiusLy: 18_000,

  // Solar galactocentric position (IAU-aligned: +X toward GC, +Y solar rotation, +Z North)
  sunDistanceFromCoreLy: 26_000,
  sunHeightAbovePlaneLy: 55,
  sunOrbitalSpeedKms: 220,

  // Catalog / procedural merge rules
  catalogCompleteRadiusLy: 15, // Inside 15 ly of Sol, no procedural stars are spawned

  // Cell lattice tiers (light years) for procedural star generation
  starCellTiersLy: [4, 16, 64] as readonly number[],
  maxDrawnStarsPerFrame: 30_000,
  maxLruCacheCells: 8192,
  maxSyncCellsPerFrame: 8,
  maxWorkerCellsInFlight: 32,

  // View & zoom limits (meters per horizontal cell)
  // Galaxy: 100,000 ly across ~90 map cells => ~1.11e3 ly/cell => ~1.05e19 m/cell
  // Planet surface detail: ~1 m/cell
  maxMetersPerCell: 2.0e19,
  minMetersPerCell: 1.0,
  initialMetersPerCell: 1.25e19, // Fits whole Milky Way comfortably in map pane

  // Cell aspect ratio: in 132x50 stretched onto 4:3 CRT, cellH/cellW ≈ 1.98 ≈ 2.0
  // Standard monospace fonts are also ~1:2 width:height.
  cellAspectRatio: 2.0,

  // Default grid size
  defaultCols: 132,
  defaultRows: 50,

  // Nearby catalog update rate & visible rows
  nearbyRefreshIntervalSec: 0.2, // 5 Hz
  nearbyCount: 14,
  maxLabelsOnMap: 15,

  // Persistence key
  storageKey: 'ascii_galaxy_settings_v1',
} as const;

export const TIME_SPEED_STEPS: readonly {
  scale: number;
  label: string;
  shortLabel: string;
}[] = [
  { scale: 1, label: '1x real time', shortLabel: '1x' },
  { scale: 10, label: '10 seconds per second', shortLabel: '10x' },
  { scale: 60, label: '1 minute per second', shortLabel: '60x' },
  { scale: 600, label: '10 minutes per second', shortLabel: '600x' },
  { scale: 3600, label: '1 hour per second', shortLabel: '1h/s' },
  { scale: 86_400, label: '1 day per second', shortLabel: '1d/s' },
  { scale: 864_000, label: '10 days per second', shortLabel: '10d/s' },
  { scale: 31_557_600, label: '1 year per second', shortLabel: '1yr/s' },
  { scale: 315_576_000, label: '10 years per second', shortLabel: '10yr/s' },
  { scale: 3.15576e10, label: '1,000 years per second', shortLabel: '1kyr/s' },
  { scale: 3.15576e12, label: '100,000 years per second', shortLabel: '100kyr/s' },
  { scale: 3.15576e13, label: '1 Myr per second', shortLabel: '1Myr/s' },
  { scale: 3.15576e14, label: '10 Myr per second', shortLabel: '10Myr/s' },
];

// Exact 16-color VGA palette indices
export const VGA = {
  BLACK: 0,
  BLUE: 1,
  GREEN: 2,
  CYAN: 3,
  RED: 4,
  MAGENTA: 5,
  BROWN: 6,
  LIGHT_GRAY: 7,
  DARK_GRAY: 8,
  BRIGHT_BLUE: 9,
  BRIGHT_GREEN: 10,
  BRIGHT_CYAN: 11,
  BRIGHT_RED: 12,
  BRIGHT_MAGENTA: 13,
  YELLOW: 14,
  WHITE: 15,
} as const;

export type VgaColor = (typeof VGA)[keyof typeof VGA];

// Monochrome mapping (preserves brightness hierarchy on black background)
export const VGA_MONO_MAP: readonly number[] = [
  0,  // 0 Black -> Black
  8,  // 1 Blue -> Dark Gray
  7,  // 2 Green -> Light Gray
  7,  // 3 Cyan -> Light Gray
  8,  // 4 Red -> Dark Gray
  7,  // 5 Magenta -> Light Gray
  7,  // 6 Brown -> Light Gray
  7,  // 7 Light Gray -> Light Gray
  8,  // 8 Dark Gray -> Dark Gray
  15, // 9 Bright Blue -> White
  15, // 10 Bright Green -> White
  15, // 11 Bright Cyan -> White
  15, // 12 Bright Red -> White
  15, // 13 Bright Magenta -> White
  15, // 14 Yellow -> White
  15, // 15 White -> White
];

export const DENSITY_RAMP = ' .:-=+*#%@';

export const FICTION_ENABLED = false;

export type MapDetailMode = 'STANDARD' | 'HIGH' | 'BLOCK';
export type TerminatorMode = 'SOFT' | 'SHARP';
export type GalaxyDisplayMode = '132x50' | '132x60';

export const DETAIL_CONFIG = {
  defaultDetailMode: 'HIGH' as MapDetailMode,
  defaultTerminatorMode: 'SOFT' as TerminatorMode,
  defaultDisplayMode: '132x50' as GalaxyDisplayMode,
  displayStorageKey: 'ascii_galaxy_display_mode_v1',
  // Candidate CP437 glyphs for 3x2 sub-cell LUT matching against vga8x8 bitmaps
  subSampleCandidates: " .,'`:;-_=+*#%@|/\\()[]<>^oO0",
  aspect132x50: 2.0,
  aspect132x60: 1.65,
} as const;

export const TERMINATOR_CONFIG = {
  // Transition half-width w in smoothstep(-w, +w, dot(N, L))
  airlessHalfWidth: 0.10,
  thinAtmoHalfWidth: 0.25,
  thickAtmoHalfWidth: 0.45,
  // Ambient night-side floor
  ambientDefault: 0.04,
  ambientThickAtmo: 0.07,
  planetshineBonus: 0.02,
  // >= 10 monotonic luminance density steps paired cleanly with color steps
  shadeRamp: " .'`,-:=+*oO#%@",
  // Subtle spatial fixed sub-step anti-banding bias (<= 0.5 step, no temporal noise)
  spatialBiasSteps: 0.35,
  // Soft eclipse penumbra screen width (minimum cells)
  minPenumbraCells: 1.6,
} as const;

export const BLACK_HOLE_CONFIG = {
  // Accretion disc geometry in units of Schwarzschild radius Rs = 2GM/c^2
  discInnerRs: 3.0, // ISCO for non-rotating Schwarzschild black hole
  discOuterRs: 16.0, // Within 12..20 Rs range
  defaultInclinationDeg: 75.0, // Default tilt angle from BH spin pole (deg)
  // Display-only apparent disc/shadow boost multiplier (1.0 = physically true scale)
  visibilityBoost: 1.0,

  // Geodesic RK4 null-orbit integrator (u'' + u = 1.5*u^2, u = Rs/r)
  rk4StepRad: 0.01, // Fixed integration step (~0.01 rad)
  maxIntegrationSteps: 800,
  rayStartRadiusRs: 60.0,
  rayEscapeRadiusRs: 68.0,
  maxDiscCrossings: 3,

  // Strict 4-entry VGA palette for accretion disc (hot inner -> cool outer)
  discPalette: [
    VGA.WHITE,  // #FFFFFF innermost
    VGA.YELLOW, // #FFFF55 hot inner-mid
    VGA.BROWN,  // #AA5500 warm orange/brown
    VGA.RED,    // #AA0000 cool outer edge
  ] as readonly VgaColor[],

  // Visual / relativistic jet & animation timing
  jetMaxRadiusRs: 34.0,
  jetHalfAngleDeg: 5.5,
  jetColor: VGA.CYAN,
  discNoiseUpdateHz: 10,
  maxAnimOmegaRadPerSec: 1.2,
  halfResHoldSec: 0.15,

  // Scale, marker & cached orientation-template thresholds
  subCellDiameterThresholdCells: 3.0, // Below ~3 cells diameter draw '@' + dim 'o'
  fullResThresholdCells: 8.0, // 3..8 cells -> 64x64 orientation template; >= 8 -> full geodesic trace
  templateSize: 64,
  templateOrientDeg: 3.0,
  minZoomViewportRs: 3.0,
  maxRenderViewportRs: 1000.0,
} as const;


