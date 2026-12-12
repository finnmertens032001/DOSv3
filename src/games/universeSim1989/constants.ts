/**
 * ============================================================================
 * UNIVERSE SIM 1989 — TWEAKABLE CONSTANTS
 * Edit these parameters to tune VGA rendering, Bayer dithering, galaxy scale,
 * flight speed scaling, and Keplerian time warp steps.
 * ============================================================================
 */

export const UNIVERSE_CONFIG = {
  // 1. Internal 1989 Mode 13h Framebuffer Resolution
  width: 320,
  height: 200,
  fovDeg: 58,

  // 2. Fixed 256-Color VGA Palette & Ordered Bayer Dithering
  paletteSize: 256,
  ditherStrength: 1.0, // 0 = nearest color, 1.0 = classic 4x4 ordered Bayer dithering

  // 3. Procedural Galaxy Scale (1:1 meters, double precision)
  galaxySeed: 19890720,
  galaxySystemCount: 2400,
  galaxyRadiusLy: 42000,
  galaxyThicknessLy: 3400,
  homeSystemIndex: 0,

  // 4. Distance-Adaptive Flight & Speed Scaling (max 100 Mpc/s ≈ 326.16 Mly/s)
  baseSurfaceSpeedMps: 180,     // Minimum crawl near ground at 1x scale (m/s)
  minTravelSpeedMps: 1,         // Slowest crawl when dialed all the way down (m/s)
  distanceSpeedFactor: 0.48,    // Cruise speed ≈ distanceToSurface * factor (m/s)
  maxInterstellarSpeedMps: 100 * 3.0856775814913673e22, // 100 Mpc/s (~326.16 million ly/s)
  manualSpeedStepRatio: 2.0,    // +/- multiplies/divides speed trim
  wheelSpeedStepRatio: 1.45,    // Mouse wheel notch multiplier
  minManualScale: 1e-4,
  maxManualScale: 1e22,
  autopilotMaxWarpLyPerSec: 1800, // Interstellar autopilot peak speed

  // 5. Time Warp Steps ("On Rails" Keplerian Orbits)
  timeWarpSteps: [1, 10, 100, 1000, 10000, 100000, 1000000, 10000000] as readonly number[],

  // 6. Landing Threshold (altitude above surface to allow [L] LAND)
  landMaxAltitudeMeters: 2_500_000, // Or within 0.45 * bodyRadius, whichever is larger
  landMaxRadiusRatio: 0.45,

  // 7. Audio Atmosphere (1989 PC/AdLib hum & beeps)
  engineHumMaxGain: 0.045,
};
