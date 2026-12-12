import { GALAXY_CONFIG, VGA, type VgaColor } from './config';
import {
  AU_M,
  C_LIGHT,
  EARTH_MASS_KG,
  EARTH_RADIUS_M,
  G_CONST,
  J2000_JD,
  JUPITER_MASS_KG,
  JUPITER_RADIUS_M,
  LY_M,
  SOL_X_LY,
  SOL_Y_LY,
  SOL_Z_LY,
  SOLAR_LUM_W,
  SOLAR_MASS_KG,
  SOLAR_RADIUS_M,
  SOLAR_TEFF_K,
  STEFAN_BOLTZMANN,
} from './coordinates';
import { galacticRotationSpeedKms } from './physics';
import { mixHash32, Xoshiro128ss } from './prng';
import type {
  CompanionStarSpec,
  MoonRecord,
  PlanetKind,
  PlanetRecord,
  RegionFeature,
  SpectralLetter,
  StarRecord,
} from './types';

/**
 * ============================================================================
 * ASCII GALAXY — ANALYTIC MILKY WAY MODEL & PROCEDURAL GENERATOR
 *
 * Total star count (100B..400B, default 250B) is split across:
 *   - Bulge + Central Bar (~16%)
 *   - Thin Disk with 4 logarithmic spiral arms + Orion Spur (~70%)
 *   - Thick Disk (~11%)
 *   - Metal-poor Halo + ~160 Globular Clusters (~3%)
 *
 * The analytic normalization constants are calibrated so the 3D integral
 * over the Milky Way equals `totalStarsBillion * 1e9`, and local solar
 * neighborhood density matches ~0.0040 stars/ly^3 (~0.14 stars/pc^3).
 * ============================================================================
 */

export interface SpiralArmDef {
  id: string;
  name: string;
  theta0: number; // angle at R_ref = 10,000 ly
  pitchRad: number; // ~12.5 deg
  widthLy: number;
  strength: number;
  rMinLy: number;
  rMaxLy: number;
}

export const SPIRAL_ARMS: readonly SpiralArmDef[] = [
  {
    id: 'arm_scutum',
    name: 'Scutum-Centaurus Arm',
    theta0: 0.45,
    pitchRad: (12.2 * Math.PI) / 180,
    widthLy: 2600,
    strength: 1.15,
    rMinLy: 7500,
    rMaxLy: 48000,
  },
  {
    id: 'arm_perseus',
    name: 'Perseus Arm',
    theta0: 0.45 + Math.PI,
    pitchRad: (12.2 * Math.PI) / 180,
    widthLy: 2700,
    strength: 1.15,
    rMinLy: 7500,
    rMaxLy: 48000,
  },
  {
    id: 'arm_sagittarius',
    name: 'Sagittarius-Carina Arm',
    theta0: 0.45 + Math.PI * 0.52,
    pitchRad: (12.5 * Math.PI) / 180,
    widthLy: 2200,
    strength: 0.85,
    rMinLy: 8000,
    rMaxLy: 45000,
  },
  {
    id: 'arm_norma',
    name: 'Norma-Outer Arm',
    theta0: 0.45 + Math.PI * 1.52,
    pitchRad: (12.5 * Math.PI) / 180,
    widthLy: 2200,
    strength: 0.85,
    rMinLy: 8000,
    rMaxLy: 46000,
  },
];

export interface GlobularClusterDef {
  id: string;
  name: string;
  provenance: 'REAL' | 'PROC';
  xLy: number;
  yLy: number;
  zLy: number;
  coreRadiusLy: number;
  starCount: number;
  ageGyr: number;
  description: string;
}

const REAL_CLUSTERS: readonly Omit<GlobularClusterDef, 'provenance'>[] = [
  { id: 'gc_omega_cen', name: 'Omega Centauri (NGC 5139)', xLy: -16200, yLy: -10200, zLy: 4300, coreRadiusLy: 85, starCount: 10_000_000, ageGyr: 11.5, description: 'Most massive Milky Way globular cluster (~10M stars).' },
  { id: 'gc_47_tuc', name: '47 Tucanae (NGC 104)', xLy: -20600, yLy: -8400, zLy: -10400, coreRadiusLy: 60, starCount: 3_000_000, ageGyr: 11.8, description: 'Dense bright southern globular cluster.' },
  { id: 'gc_m13', name: 'Hercules Globular (M13)', xLy: -17500, yLy: 14700, zLy: 15100, coreRadiusLy: 55, starCount: 500_000, ageGyr: 11.7, description: 'Great Globular Cluster in Hercules.' },
  { id: 'gc_m15', name: 'Pegasus Cluster (M15)', xLy: -14500, yLy: 21300, zLy: -14500, coreRadiusLy: 50, starCount: 600_000, ageGyr: 12.0, description: 'Core-collapsed ancient globular cluster.' },
  { id: 'gc_m22', name: 'Sagittarius Cluster (M22)', xLy: -15800, yLy: 1700, zLy: -1400, coreRadiusLy: 50, starCount: 500_000, ageGyr: 12.0, description: 'Bright bulge-adjacent globular cluster.' },
  { id: 'gc_m3', name: 'M3 (NGC 5272)', xLy: -23400, yLy: 4300, zLy: 32500, coreRadiusLy: 65, starCount: 500_000, ageGyr: 11.4, description: 'High-latitude halo globular cluster.' },
  { id: 'gc_m5', name: 'M5 (NGC 5904)', xLy: -9600, yLy: 1200, zLy: 17500, coreRadiusLy: 58, starCount: 500_000, ageGyr: 11.5, description: 'One of the oldest globular clusters in the halo.' },
  { id: 'gc_m92', name: 'M92 (NGC 6341)', xLy: -18100, yLy: 18500, zLy: 14700, coreRadiusLy: 50, starCount: 330_000, ageGyr: 12.3, description: 'Extremely metal-poor ancient halo cluster.' },
];

let cachedClustersSeed = -1;
let cachedClusters: GlobularClusterDef[] = [];

export function getGlobularClusters(seed: number): GlobularClusterDef[] {
  if (cachedClustersSeed === seed && cachedClusters.length > 0) {
    return cachedClusters;
  }
  const out: GlobularClusterDef[] = REAL_CLUSTERS.map((c) => ({
    ...c,
    provenance: 'REAL',
  }));
  const rng = new Xoshiro128ss(seed, 777, 13, 99);
  const procCount = 152;
  for (let i = 0; i < procCount; i++) {
    // Halo spherical-exponential radial distribution (5 kly .. 48 kly)
    const u = Math.max(0.01, rng.next());
    const r = 4000 + Math.pow(u, 1.35) * 42000;
    const cosPhi = rng.range(-1, 1);
    const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
    const theta = rng.range(0, Math.PI * 2);
    const xLy = r * sinPhi * Math.cos(theta);
    const yLy = r * sinPhi * Math.sin(theta);
    const zLy = r * cosPhi * 0.78;
    const starCount = Math.round(rng.range(80_000, 1_200_000));
    out.push({
      id: `gc_proc_${i}`,
      name: `MW-GC ${String(i + 1).padStart(3, '0')}`,
      provenance: 'PROC',
      xLy,
      yLy,
      zLy,
      coreRadiusLy: rng.range(32, 72),
      starCount,
      ageGyr: rng.range(10.5, 13.1),
      description: 'Procedural metal-poor globular cluster in the Milky Way halo.',
    });
  }
  cachedClustersSeed = seed;
  cachedClusters = out;
  return out;
}

export function getStaticRegionFeatures(seed: number): RegionFeature[] {
  const features: RegionFeature[] = [
    {
      id: 'reg_gc_core',
      name: 'Galactic Centre / Bulge',
      kind: 'core',
      provenance: 'REAL',
      xLy: 0,
      yLy: 0,
      zLy: 0,
      radiusLy: 6500,
      starCountEst: 40_000_000_000,
      ageGyr: 10.0,
      description: 'Central nuclear bulge and triaxial bar surrounding Sgr A*.',
      color: VGA.YELLOW,
    },
    {
      id: 'reg_orion_spur',
      name: 'Orion-Cygnus Spur',
      kind: 'arm',
      provenance: 'REAL',
      xLy: -25500,
      yLy: 2000,
      zLy: 0,
      radiusLy: 3500,
      description: 'Minor spiral spur housing the Solar System between Sagittarius and Perseus.',
      color: VGA.BRIGHT_CYAN,
    },
    {
      id: 'arm_scutum_label',
      name: 'Scutum-Centaurus Arm',
      kind: 'arm',
      provenance: 'REAL',
      xLy: -14000,
      yLy: -11500,
      zLy: 0,
      radiusLy: 4000,
      description: 'Major primary spiral arm emerging from the near end of the Galactic Bar.',
      color: VGA.BRIGHT_CYAN,
    },
    {
      id: 'arm_perseus_label',
      name: 'Perseus Arm',
      kind: 'arm',
      provenance: 'REAL',
      xLy: -26000,
      yLy: 19500,
      zLy: 0,
      radiusLy: 4500,
      description: 'Major primary spiral arm lying ~6,400 ly outward from the Solar System.',
      color: VGA.BRIGHT_CYAN,
    },
    {
      id: 'arm_sagittarius_label',
      name: 'Sagittarius-Carina Arm',
      kind: 'arm',
      provenance: 'REAL',
      xLy: -18500,
      yLy: 7500,
      zLy: 0,
      radiusLy: 3500,
      description: 'Inner spiral arm rich in OB associations and HII nebulae.',
      color: VGA.CYAN,
    },
    {
      id: 'arm_norma_label',
      name: 'Norma-Outer Arm',
      kind: 'arm',
      provenance: 'REAL',
      xLy: 18500,
      yLy: -15500,
      zLy: 0,
      radiusLy: 4000,
      description: 'Far-side outer spiral arm wrapping around the Milky Way periphery.',
      color: VGA.CYAN,
    },
    // Iconic HII regions / nebulae
    {
      id: 'neb_orion',
      name: 'Orion Nebula (M42)',
      kind: 'nebula',
      provenance: 'REAL',
      xLy: -27130,
      yLy: -540,
      zLy: -375,
      radiusLy: 24,
      ageGyr: 0.003,
      description: 'Nearest massive star-forming HII region (~1,344 ly from Sol).',
      color: VGA.BRIGHT_MAGENTA,
    },
    {
      id: 'neb_carina',
      name: 'Carina Nebula (NGC 3372)',
      kind: 'nebula',
      provenance: 'REAL',
      xLy: -24200,
      yLy: -8200,
      zLy: -80,
      radiusLy: 150,
      ageGyr: 0.003,
      description: 'Giant HII star-forming complex hosting Eta Carinae.',
      color: VGA.BRIGHT_MAGENTA,
    },
    {
      id: 'neb_eagle',
      name: 'Eagle Nebula (M16)',
      kind: 'nebula',
      provenance: 'REAL',
      xLy: -19500,
      yLy: 2050,
      zLy: 90,
      radiusLy: 55,
      ageGyr: 0.002,
      description: 'Active star-forming HII region in the Sagittarius Arm.',
      color: VGA.MAGENTA,
    },
    {
      id: 'neb_cygnus_x',
      name: 'Cygnus X Complex',
      kind: 'nebula',
      provenance: 'REAL',
      xLy: -25500,
      yLy: 4600,
      zLy: 70,
      radiusLy: 320,
      ageGyr: 0.004,
      description: 'Massive OB star-forming region in the Orion Spur.',
      color: VGA.BRIGHT_MAGENTA,
    },
  ];

  for (const gc of getGlobularClusters(seed)) {
    features.push({
      id: gc.id,
      name: gc.name,
      kind: 'cluster',
      provenance: gc.provenance,
      xLy: gc.xLy,
      yLy: gc.yLy,
      zLy: gc.zLy,
      radiusLy: gc.coreRadiusLy,
      starCountEst: gc.starCount,
      ageGyr: gc.ageGyr,
      description: gc.description,
      color: VGA.YELLOW,
    });
  }

  return features;
}

/**
 * Evaluates logarithmic spiral arm modulation at cylindrical (xLy, yLy).
 * Returns armStrength [0..1.5], dustFactor [0..1], hiiFactor [0..1].
 */
export function evaluateSpiralStructure(xLy: number, yLy: number): {
  armBoost: number;
  dustLane: number;
  hiiBoost: number;
  inOrionSpur: boolean;
} {
  const r = Math.hypot(xLy, yLy);
  if (r < 4500 || r > 52000) {
    return { armBoost: 0, dustLane: 0, hiiBoost: 0, inOrionSpur: false };
  }

  const theta = Math.atan2(yLy, xLy);
  let armBoost = 0;
  let dustLane = 0;

  for (const arm of SPIRAL_ARMS) {
    if (r < arm.rMinLy || r > arm.rMaxLy) continue;
    const tanPitch = Math.tan(arm.pitchRad);
    const armTheta = arm.theta0 - Math.log(r / 10_000) / tanPitch;
    // Shortest angular distance
    let dTheta = (theta - armTheta) % (Math.PI * 2);
    if (dTheta > Math.PI) dTheta -= Math.PI * 2;
    if (dTheta < -Math.PI) dTheta += Math.PI * 2;

    const arcDist = Math.abs(dTheta) * r;
    const g = Math.exp(-(arcDist * arcDist) / (2 * arm.widthLy * arm.widthLy));
    armBoost += arm.strength * g;

    // Inner-edge dust lane slightly trailing/inside arm crest
    const dustCenter = -arm.widthLy * 0.42;
    const signedDist = dTheta * r;
    const dg = Math.exp(-Math.pow((signedDist - dustCenter) / (arm.widthLy * 0.25), 2));
    dustLane = Math.max(dustLane, dg * 0.55);
  }

  // Orion Spur near Sol (-26000, 0) running roughly (-28000, -7000) to (-24000, +9000)
  const spurDx = xLy - (-25600 + yLy * 0.22);
  const spurEnv =
    Math.exp(-(spurDx * spurDx) / (2 * 1100 * 1100)) *
    Math.exp(-(yLy * yLy) / (2 * 7500 * 7500));
  if (spurEnv > 0.15) {
    armBoost += 0.65 * spurEnv;
  }

  // Deterministic patchy HII knots along strong spiral arms
  const patchX = Math.floor(xLy / 900);
  const patchY = Math.floor(yLy / 900);
  const patchHash = (mixHash32(42, patchX, patchY, 11) % 1000) / 1000;
  const hiiBoost = armBoost > 0.65 && patchHash > 0.87 ? (patchHash - 0.87) * 7.5 : 0;

  return {
    armBoost,
    dustLane,
    hiiBoost,
    inOrionSpur: spurEnv > 0.35,
  };
}

/**
 * Analytic Milky Way stellar number density in stars / ly^3.
 * Normalized so that integrating over the Milky Way gives `totalStarsBillion * 1e9`.
 */
export function computeStellarDensityPerLy3(
  xLy: number,
  yLy: number,
  zLy: number,
  totalStarsBillion: number
): number {
  const r = Math.hypot(xLy, yLy);
  const r3d = Math.hypot(xLy, yLy, zLy);
  if (r3d > 75_000) return 0;

  const scale = totalStarsBillion / 250; // 1.0 at default 250B stars

  // 1. Central Bulge + Triaxial Bar (~40B stars at 250B)
  const cosB = Math.cos(GALAXY_CONFIG.barAngleRad);
  const sinB = Math.sin(GALAXY_CONFIG.barAngleRad);
  const bx = xLy * cosB + yLy * sinB;
  const by = -xLy * sinB + yLy * cosB;
  const barEllip = Math.sqrt(
    Math.pow(bx / 11_000, 2) + Math.pow(by / 4200, 2) + Math.pow(zLy / 2800, 2)
  );
  const barDensity = 0.045 * Math.exp(-barEllip * 1.45);
  const bulgeDensity =
    0.16 / Math.pow(1 + r3d / GALAXY_CONFIG.bulgeScaleRadiusLy, 3.2);

  // 2. Thin Disk (~175B stars at 250B)
  // At Sol (r = 26,000, z = 55): exp(-26000/8480) = 0.0466; we want local density ~0.004 stars/ly^3
  const rEdgeTapering = r > 46_000 ? Math.exp(-Math.pow((r - 46_000) / 3500, 2)) : 1;
  const spiral = evaluateSpiralStructure(xLy, yLy);
  const armMod = 0.62 + 0.55 * spiral.armBoost;
  const thinBase =
    0.078 *
    Math.exp(-r / GALAXY_CONFIG.thinDiskScaleLengthLy) *
    Math.exp(-Math.abs(zLy) / GALAXY_CONFIG.thinDiskScaleHeightLy) *
    armMod *
    rEdgeTapering;

  // 3. Thick Disk (~27B stars at 250B)
  const thickBase =
    0.0065 *
    Math.exp(-r / GALAXY_CONFIG.thickDiskScaleLengthLy) *
    Math.exp(-Math.abs(zLy) / GALAXY_CONFIG.thickDiskScaleHeightLy) *
    rEdgeTapering;

  // 4. Metal-poor Halo (~8B stars at 250B)
  const haloEllip = Math.hypot(xLy, yLy, zLy / 0.72);
  const haloBase =
    0.0012 / Math.pow(1 + haloEllip / GALAXY_CONFIG.haloScaleRadiusLy, 3.5);

  return Math.max(0, (bulgeDensity + barDensity + thinBase + thickBase + haloBase) * scale);
}

/**
 * Evaluates visual field for Galaxy/Arm ASCII density ramp overview.
 */
export function evaluateGalaxyVisualField(
  xLy: number,
  yLy: number,
  zCenterLy: number,
  zHalfThickLy: number,
  isProjection: boolean,
  totalStarsBillion: number
): {
  brightness: number; // 0..1
  color: VgaColor;
} {
  const r = Math.hypot(xLy, yLy);
  if (r > 56_000 && Math.abs(zCenterLy) < 4000) {
    return { brightness: 0, color: VGA.BLACK };
  }

  let sampleDensity = 0;
  if (isProjection) {
    // Integrate along Z quickly with 5 quadrature samples across [-2500, +2500]
    const zSamples = [-1800, -700, 0, 700, 1800];
    for (const zs of zSamples) {
      sampleDensity += computeStellarDensityPerLy3(xLy, yLy, zs, totalStarsBillion);
    }
    sampleDensity *= 0.28;
  } else {
    // Integrate over current slab [zCenter - zHalf, zCenter + zHalf]
    const z0 = zCenterLy - zHalfThickLy * 0.5;
    const z1 = zCenterLy;
    const z2 = zCenterLy + zHalfThickLy * 0.5;
    sampleDensity =
      (computeStellarDensityPerLy3(xLy, yLy, z0, totalStarsBillion) +
        2 * computeStellarDensityPerLy3(xLy, yLy, z1, totalStarsBillion) +
        computeStellarDensityPerLy3(xLy, yLy, z2, totalStarsBillion)) *
      0.25;
  }

  if (sampleDensity < 1.5e-5) {
    return { brightness: 0, color: VGA.BLACK };
  }

  const spiral = evaluateSpiralStructure(xLy, yLy);
  // Apply dust lane absorption on midplane
  const planeFactor = isProjection ? 0.55 : Math.exp(-Math.abs(zCenterLy) / 600);
  const dustAtten = 1 - spiral.dustLane * planeFactor * 0.58;
  const effDensity = sampleDensity * dustAtten;

  // Logarithmic compression so both bright core and outer spiral arms show crisp ramp levels
  const logNorm = (Math.log10(effDensity + 1.5e-5) - Math.log10(1.5e-5)) / 4.2;
  const brightness = Math.max(0, Math.min(1, logNorm));

  // Color by galactic region
  const r3d = Math.hypot(xLy, yLy, isProjection ? 0 : zCenterLy);
  let color: VgaColor = VGA.LIGHT_GRAY;

  if (r3d < 4200) {
    color = brightness > 0.72 ? VGA.WHITE : VGA.YELLOW;
  } else if (r3d < 12_500 && Math.abs(zCenterLy) < 3500) {
    color = brightness > 0.5 ? VGA.YELLOW : VGA.BROWN;
  } else if (!isProjection && Math.abs(zCenterLy) > 2600) {
    color = VGA.DARK_GRAY; // Halo
  } else if (spiral.hiiBoost > 0.3 && Math.abs(zCenterLy) < 900) {
    color = brightness > 0.52 ? VGA.BRIGHT_MAGENTA : VGA.MAGENTA;
  } else if (spiral.dustLane > 0.36 && brightness < 0.38 && Math.abs(zCenterLy) < 600) {
    color = VGA.DARK_GRAY; // Dust gap
  } else if (spiral.armBoost > 0.45) {
    color = brightness > 0.45 ? VGA.BRIGHT_CYAN : VGA.BRIGHT_BLUE;
  } else if (r > 32_000) {
    color = VGA.DARK_GRAY;
  } else {
    color = brightness > 0.3 ? VGA.CYAN : VGA.BLUE;
  }

  return { brightness, color };
}

/**
 * Kroupa Initial Mass Function + stellar evolution remnants.
 */
function sampleStellarProperties(
  rng: Xoshiro128ss,
  rCoreLy: number,
  zLy: number
): {
  massSolar: number;
  lumSolar: number;
  radSolar: number;
  teffK: number;
  spectralType: string;
  spectralLetter: SpectralLetter;
  luminosityClass: string;
  ageGyr: number;
  feH: number;
  stage: string;
} {
  // Metallicity gradient: ~0 dex at 26 kly, -0.06 dex/kpc outward, metal-poor in halo
  const rKpc = rCoreLy / 3261.56;
  const absZKpc = Math.abs(zLy) / 3261.56;
  let feH = 0.08 - 0.06 * (rKpc - 8.0) - 0.25 * Math.min(3, absZKpc) + rng.gaussian() * 0.14;
  feH = Math.max(-2.6, Math.min(0.5, feH));

  // Age from position: older in bulge/halo, younger in thin disk arms
  let ageGyr: number;
  if (rCoreLy < 7000) {
    ageGyr = Math.max(2, Math.min(13.2, rng.range(6.0, 12.2)));
  } else if (Math.abs(zLy) > 2200) {
    ageGyr = Math.max(7, Math.min(13.4, rng.range(9.0, 13.0)));
  } else {
    ageGyr = Math.max(0.05, Math.min(12.5, rng.range(0.3, 10.5)));
  }

  // Kroupa IMF draw (with rare compact objects)
  const u = rng.next();
  let initMass: number;
  if (u < 0.06) {
    // Brown dwarf 0.02..0.08 M_sun
    initMass = rng.range(0.02, 0.08);
  } else if (u < 0.78) {
    // M-dwarf regime 0.08..0.5 M_sun (alpha = 1.3)
    const t = rng.next();
    initMass = Math.pow(Math.pow(0.08, -0.3) - t * (Math.pow(0.08, -0.3) - Math.pow(0.5, -0.3)), -1 / 0.3);
  } else if (u < 0.992) {
    // 0.5..12 M_sun (alpha = 2.3)
    const t = rng.next();
    initMass = Math.pow(Math.pow(0.5, -1.3) - t * (Math.pow(0.5, -1.3) - Math.pow(12, -1.3)), -1 / 1.3);
  } else {
    // Massive O/B stars 12..60 M_sun
    const t = rng.next();
    initMass = 12 * Math.pow(1 - t * 0.96, -0.77);
  }

  // Main-sequence lifetime ~ 10 Gyr * M^-2.5
  const msLifetimeGyr = initMass < 0.08 ? 5000 : 10 * Math.pow(initMass, -2.5);

  // Evolved stars & remnants
  if (initMass >= 0.08 && ageGyr > msLifetimeGyr) {
    if (initMass > 20) {
      // Stellar-mass black hole
      const bhMass = rng.range(5, 18);
      return {
        massSolar: bhMass,
        lumSolar: 1e-6,
        radSolar: (2 * 6.6743e-11 * bhMass * SOLAR_MASS_KG) / (2.9979e8 * 2.9979e8 * SOLAR_RADIUS_M),
        teffK: 0,
        spectralType: 'BH',
        spectralLetter: 'BH',
        luminosityClass: 'Remnant',
        ageGyr,
        feH,
        stage: 'Stellar Black Hole',
      };
    }
    if (initMass > 8) {
      // Neutron star / pulsar
      return {
        massSolar: rng.range(1.3, 2.1),
        lumSolar: 0.01,
        radSolar: 12000 / SOLAR_RADIUS_M,
        teffK: 650_000,
        spectralType: 'PSR',
        spectralLetter: 'PSR',
        luminosityClass: 'Remnant',
        ageGyr,
        feH,
        stage: 'Neutron Star',
      };
    }
    // Brief Red Giant phase (~10% of MS lifetime)
    if (ageGyr < msLifetimeGyr * 1.12) {
      const lum = 40 + rng.range(20, 450);
      const teff = rng.range(3400, 4700);
      const rad = Math.sqrt(lum) * Math.pow(SOLAR_TEFF_K / teff, 2);
      return {
        massSolar: initMass * 0.92,
        lumSolar: lum,
        radSolar: rad,
        teffK: teff,
        spectralType: teff > 4100 ? 'K3III' : 'M1III',
        spectralLetter: 'RG',
        luminosityClass: 'III (Giant)',
        ageGyr,
        feH,
        stage: 'Red Giant Branch',
      };
    }
    // White dwarf
    const wdMass = Math.min(1.38, 0.48 + initMass * 0.09);
    const wdTeff = rng.range(6000, 24000);
    const wdRad = 0.012 * Math.pow(wdMass / 0.6, -0.33);
    const wdLum = wdRad * wdRad * Math.pow(wdTeff / SOLAR_TEFF_K, 4);
    return {
      massSolar: wdMass,
      lumSolar: wdLum,
      radSolar: wdRad,
      teffK: wdTeff,
      spectralType: wdTeff > 11000 ? 'DA2' : 'DA5',
      spectralLetter: 'D',
      luminosityClass: 'VII (White Dwarf)',
      ageGyr,
      feH,
      stage: 'White Dwarf',
    };
  }

  // Brown dwarf
  if (initMass < 0.08) {
    const teff = 600 + (initMass / 0.08) * 1600;
    const rad = 0.1;
    const lum = rad * rad * Math.pow(teff / SOLAR_TEFF_K, 4);
    const letter: SpectralLetter = teff > 1300 ? 'L' : 'T';
    return {
      massSolar: initMass,
      lumSolar: lum,
      radSolar: rad,
      teffK: teff,
      spectralType: `${letter}${Math.min(9, Math.floor(rng.range(0, 9)))}V`,
      spectralLetter: letter,
      luminosityClass: 'Substellar',
      ageGyr,
      feH,
      stage: 'Brown Dwarf',
    };
  }

  // Main sequence mass-luminosity & mass-radius relations
  let lumSolar: number;
  if (initMass < 0.43) {
    lumSolar = 0.23 * Math.pow(initMass, 2.3);
  } else if (initMass < 2.0) {
    lumSolar = Math.pow(initMass, 4.0);
  } else if (initMass < 55) {
    lumSolar = 1.4 * Math.pow(initMass, 3.5);
  } else {
    lumSolar = 32000 * initMass;
  }

  const radSolar = initMass < 1.0 ? Math.pow(initMass, 0.8) : Math.pow(initMass, 0.57);
  const teffK = SOLAR_TEFF_K * Math.pow(lumSolar / (radSolar * radSolar), 0.25);

  let spectralLetter: SpectralLetter = 'M';
  if (teffK >= 30_000) spectralLetter = 'O';
  else if (teffK >= 10_000) spectralLetter = 'B';
  else if (teffK >= 7_500) spectralLetter = 'A';
  else if (teffK >= 6_000) spectralLetter = 'F';
  else if (teffK >= 5_200) spectralLetter = 'G';
  else if (teffK >= 3_700) spectralLetter = 'K';
  else spectralLetter = 'M';

  const sub = Math.min(9, Math.max(0, Math.floor(rng.range(0, 9.9))));
  return {
    massSolar: initMass,
    lumSolar,
    radSolar,
    teffK,
    spectralType: `${spectralLetter}${sub}V`,
    spectralLetter,
    luminosityClass: 'V (Main Sequence)',
    ageGyr,
    feH,
    stage: 'Main Sequence',
  };
}

/**
 * Generates deterministic procedural stars for cell `(tierLy, cx, cy, cz)`.
 * Subtracts `realStarsInCell` so real catalog stars override procedural stars.
 * Inside `CATALOG_COMPLETE_RADIUS_LY` (15 ly around Sol), spawns NO procedural stars.
 */
export function generateProceduralCellStars(
  seed: number,
  totalStarsBillion: number,
  tierLy: number,
  cx: number,
  cy: number,
  cz: number,
  realStarsInCell: number
): StarRecord[] {
  const x0 = cx * tierLy;
  const y0 = cy * tierLy;
  const z0 = cz * tierLy;
  const xMid = x0 + tierLy * 0.5;
  const yMid = y0 + tierLy * 0.5;
  const zMid = z0 + tierLy * 0.5;

  // Quick outside-galaxy cull
  if (Math.hypot(xMid, yMid, zMid) > 65_000) return [];

  // Inside complete catalog sphere around Sol?
  const distSol = Math.hypot(xMid - SOL_X_LY, yMid - SOL_Y_LY, zMid - SOL_Z_LY);
  if (distSol + tierLy * 0.87 < GALAXY_CONFIG.catalogCompleteRadiusLy) {
    return [];
  }

  const cellVol = tierLy * tierLy * tierLy;
  const density = computeStellarDensityPerLy3(xMid, yMid, zMid, totalStarsBillion);
  if (density <= 0) return [];

  // For coarse LOD tiers (tier 16 or 64 ly), generate only the bright tail of the IMF
  // so that medium zoom shows thousands of bright stars cleanly at >30 fps!
  let keepFraction = 1.0;
  let minMassFilter = 0.0;
  if (tierLy === 16) {
    keepFraction = 0.045; // bright stars > ~0.9 M_sun
    minMassFilter = 0.78;
  } else if (tierLy >= 64) {
    keepFraction = 0.0025; // bright giants & OB stars
    minMassFilter = 1.45;
  }

  const expectedRaw = density * cellVol;
  const expectedNet = Math.max(0, expectedRaw * keepFraction - realStarsInCell);
  if (expectedNet < 1e-4) return [];

  const rng = new Xoshiro128ss(seed ^ tierLy, cx, cy, cz);
  const perCellCap = tierLy <= 4 ? 96 : tierLy <= 16 ? 72 : 64;
  const count = Math.min(perCellCap, rng.poisson(expectedNet));
  if (count <= 0) return [];

  const out: StarRecord[] = [];
  for (let i = 0; i < count; i++) {
    const xLy = x0 + rng.next() * tierLy;
    const yLy = y0 + rng.next() * tierLy;
    const zLy = z0 + rng.next() * tierLy;

    const dSol = Math.hypot(xLy - SOL_X_LY, yLy - SOL_Y_LY, zLy - SOL_Z_LY);
    if (dSol < GALAXY_CONFIG.catalogCompleteRadiusLy) {
      // Advance rng consistently? We can just skip this star cleanly.
      continue;
    }

    const rCore = Math.hypot(xLy, yLy, zLy);
    let props = sampleStellarProperties(rng, rCore, zLy);

    // If coarse LOD tier, bias mass upward to represent bright stars only
    if (minMassFilter > 0 && props.massSolar < minMassFilter && props.spectralLetter !== 'RG') {
      const boostMass = minMassFilter + Math.pow(rng.next(), 2.2) * (tierLy >= 64 ? 12 : 3.2);
      const lum = boostMass < 2 ? Math.pow(boostMass, 4) : 1.4 * Math.pow(boostMass, 3.5);
      const rad = Math.pow(boostMass, 0.57);
      const teff = SOLAR_TEFF_K * Math.pow(lum / (rad * rad), 0.25);
      let letter: SpectralLetter = 'G';
      if (teff >= 30000) letter = 'O';
      else if (teff >= 10000) letter = 'B';
      else if (teff >= 7500) letter = 'A';
      else if (teff >= 6000) letter = 'F';
      else if (teff >= 5200) letter = 'G';
      else letter = 'K';
      props = {
        ...props,
        massSolar: boostMass,
        lumSolar: lum,
        radSolar: rad,
        teffK: teff,
        spectralLetter: letter,
        spectralType: `${letter}${rng.int(0, 9)}V`,
      };
    }

    // Galactic velocity: circular flat curve + age-dependent dispersion
    const rCyl = Math.hypot(xLy, yLy) || 1;
    const vCirc = galacticRotationSpeedKms(rCyl);
    const disp = 12 + props.ageGyr * 3.1 + (Math.abs(zLy) > 2000 ? 45 : 0);
    const vxKms = vCirc * (yLy / rCyl) + rng.gaussian() * disp;
    const vyKms = vCirc * (-xLy / rCyl) + rng.gaussian() * disp;
    const vzKms = rng.gaussian() * (disp * 0.55);

    // Magnitudes
    const absMag =
      props.lumSolar > 1e-9 ? 4.83 - 2.5 * Math.log10(props.lumSolar) : 22.0;
    const distPc = Math.max(0.1, dSol / 3.26156);
    const appMag = absMag + 5 * (Math.log10(distPc) - 1);

    // Multiplicity (~50% multiple systems)
    const multRoll = rng.next();
    const multiplicity = multRoll < 0.5 ? 1 : multRoll < 0.88 ? 2 : 3;
    const companions: CompanionStarSpec[] = [];
    for (let c = 1; c < multiplicity; c++) {
      const compMass = props.massSolar * rng.range(0.25, 0.92);
      const compLum = compMass < 0.43 ? 0.23 * Math.pow(compMass, 2.3) : Math.pow(compMass, 3.8);
      const compRad = compMass < 1 ? Math.pow(compMass, 0.8) : Math.pow(compMass, 0.57);
      const compTeff = SOLAR_TEFF_K * Math.pow(compLum / (compRad * compRad), 0.25);
      const cLetter: SpectralLetter =
        compTeff >= 10000 ? 'B' : compTeff >= 7500 ? 'A' : compTeff >= 6000 ? 'F' : compTeff >= 5200 ? 'G' : compTeff >= 3700 ? 'K' : 'M';
      const sepAu = c === 1 ? rng.range(1.2, 65) : rng.range(80, 420);
      companions.push({
        id: `proc_${tierLy}_${cx}_${cy}_${cz}_${i}_c${c}`,
        name: `Comp ${c === 1 ? 'B' : 'C'}`,
        spectralType: `${cLetter}${rng.int(0, 9)}V`,
        spectralLetter: cLetter,
        massKg: compMass * SOLAR_MASS_KG,
        radiusM: compRad * SOLAR_RADIUS_M,
        luminosityW: compLum * SOLAR_LUM_W,
        teffK: compTeff,
        orbit: {
          aM: sepAu * AU_M,
          e: rng.range(0.05, 0.65),
          iRad: rng.range(0, 0.5),
          omegaNodeRad: rng.range(0, Math.PI * 2),
          argPeriRad: rng.range(0, Math.PI * 2),
          m0Rad: rng.range(0, Math.PI * 2),
          epochJd: J2000_JD,
          provenance: 'PROC',
        },
        provenance: 'PROC',
      });
    }

    const sectorTag = `${cx >= 0 ? 'P' : 'M'}${Math.abs(cx)}.${cy >= 0 ? 'P' : 'M'}${Math.abs(cy)}.${cz >= 0 ? 'P' : 'M'}${Math.abs(cz)}`;
    const desig = `PROC-${tierLy}L-${sectorTag}-${i + 1}`;
    const zPct = Math.max(0.0001, 0.013 * Math.pow(10, props.feH));
    const hPct = Math.max(0.65, 0.74 - zPct * 0.5);
    const hePct = Math.max(0.2, 1 - hPct - zPct);

    const isProcBh = props.spectralLetter === 'BH';
    out.push({
      id: `proc_${tierLy}_${cx}_${cy}_${cz}_${i}`,
      name: desig,
      designations: [desig],
      provenance: 'PROC',
      xLy,
      yLy,
      zLy,
      vxKms,
      vyKms,
      vzKms,
      pmRaMasYr: null,
      pmDecMasYr: null,
      rvKms: null,
      spectralType: props.spectralType,
      spectralLetter: props.spectralLetter,
      luminosityClass: props.luminosityClass,
      massKg: props.massSolar * SOLAR_MASS_KG,
      radiusM: props.radSolar * SOLAR_RADIUS_M,
      luminosityW: props.lumSolar * SOLAR_LUM_W,
      teffK: isProcBh ? null : props.teffK,
      absMag,
      appMag,
      ageGyr: props.ageGyr,
      metallicityFeH: props.feH,
      rotationPeriodDays: isProcBh ? null : rng.range(1.5, 45),
      composition: isProcBh
        ? null
        : {
            h: Number((hPct * 100).toFixed(2)),
            he: Number((hePct * 100).toFixed(2)),
            metals: Number((zPct * 100).toFixed(3)),
          },
      stage: props.stage,
      multiplicity,
      companions: companions.length > 0 ? companions : undefined,
      isBlackHole: isProcBh || undefined,
      bhKind: isProcBh ? 'stellar BH' : undefined,
      jetsDefaultOn: false,
      hasAccretionDisc: isProcBh ? companions.length > 0 : undefined,
    });
  }

  return out;
}

/**
 * Generates a physically plausible procedural planetary system for any star
 * (called lazily on selection / system entry).
 */
export function generateProceduralPlanets(star: StarRecord, seed: number): PlanetRecord[] {
  if (star.isSgrAStar || star.spectralLetter === 'BH') return [];
  const rng = new Xoshiro128ss(
    seed,
    Math.round(star.xLy * 100),
    Math.round(star.yLy * 100),
    Math.round(star.zLy * 100)
  );

  const lumSolar = (star.luminosityW ?? SOLAR_LUM_W) / SOLAR_LUM_W;
  const starMassKg = star.massKg ?? SOLAR_MASS_KG;
  const starMassSolar = starMassKg / SOLAR_MASS_KG;
  const feH = star.metallicityFeH ?? 0;

  // Frost line & Habitable zone
  const frostLineAu = Math.max(0.08, 2.7 * Math.sqrt(Math.max(1e-5, lumSolar)));
  const hzInnerAu = 0.95 * Math.sqrt(Math.max(1e-5, lumSolar));
  const hzOuterAu = 1.37 * Math.sqrt(Math.max(1e-5, lumSolar));

  // Giant planet occurrence increases strongly with metallicity: P ~ 0.08 * 10^(1.8*[Fe/H])
  const giantProb = Math.min(0.85, Math.max(0.02, 0.14 * Math.pow(10, 1.5 * feH)));
  const hasHotJupiter = starMassSolar > 0.45 && rng.next() < giantProb * 0.14;

  const planetCount = star.spectralLetter === 'PSR' ? rng.int(1, 3) : rng.int(2, 9);
  const planets: PlanetRecord[] = [];

  // Titius-Bode-like geometric progression starting inside/around hot zone
  let aAu = hasHotJupiter
    ? rng.range(0.035, 0.08)
    : Math.max(0.02, Math.min(0.55, 0.28 * Math.sqrt(Math.max(0.02, starMassSolar)) * rng.range(0.6, 1.4)));

  const romans = ['b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'];

  for (let i = 0; i < planetCount; i++) {
    if (i > 0) {
      // Mean-motion resonance chain tendency (3:2, 2:1, 5:3)
      const resRoll = rng.next();
      const ratio =
        resRoll < 0.25
          ? 1.31 // ~3:2 period ratio -> a ratio 1.5^(2/3) = 1.31
          : resRoll < 0.55
            ? 1.587 // ~2:1 period ratio
            : rng.range(1.45, 2.15);
      aAu *= ratio;
    }
    if (aAu > 85) break;

    // Equilibrium temperature (Bond albedo initial guess 0.3)
    const teqBase = 278.5 * Math.pow(Math.max(1e-6, lumSolar), 0.25) / Math.sqrt(aAu);
    const inFrost = aAu >= frostLineAu;
    const inHz = aAu >= hzInnerAu && aAu <= hzOuterAu;

    let kind: PlanetKind;
    let massEarth: number;
    let radEarth: number;
    let albedo = 0.28;
    let rings = null;

    if (i === 0 && hasHotJupiter) {
      kind = 'hot Jupiter';
      massEarth = rng.range(110, 950);
      radEarth = rng.range(10.5, 15.2);
      albedo = 0.12;
    } else if (!inFrost) {
      if (teqBase > 1150) {
        kind = 'lava world';
        massEarth = rng.range(0.4, 4.5);
        radEarth = Math.pow(massEarth, 0.27);
        albedo = 0.1;
      } else if (rng.next() < 0.28 && feH > -0.2) {
        kind = 'mini-Neptune';
        massEarth = rng.range(4.0, 14.0);
        radEarth = rng.range(2.0, 3.6);
        albedo = 0.35;
      } else if (inHz && rng.next() < 0.35) {
        kind = 'ocean';
        massEarth = rng.range(0.8, 3.8);
        radEarth = Math.pow(massEarth, 0.28) * 1.06;
        albedo = 0.32;
      } else if (rng.next() < 0.35) {
        kind = 'super-Earth';
        massEarth = rng.range(1.8, 5.5);
        radEarth = Math.pow(massEarth, 0.27);
        albedo = 0.25;
      } else {
        kind = 'terrestrial';
        massEarth = rng.range(0.15, 1.6);
        radEarth = Math.pow(massEarth, 0.28);
        albedo = rng.range(0.12, 0.45);
      }
    } else {
      // Beyond frost line
      if (aAu > frostLineAu * 6.5 && rng.next() < 0.45) {
        kind = 'dwarf planet';
        massEarth = rng.range(0.002, 0.05);
        radEarth = Math.pow(massEarth, 0.31) * 1.15;
        albedo = 0.45;
      } else if (rng.next() < giantProb * 2.2) {
        kind = 'gas giant';
        massEarth = rng.range(60, 650);
        radEarth = rng.range(8.5, 12.2);
        albedo = 0.42;
      } else {
        kind = 'ice giant';
        massEarth = rng.range(10, 35);
        radEarth = rng.range(3.3, 4.8);
        albedo = 0.38;
      }
    }

    const massKg = massEarth * EARTH_MASS_KG;
    const radiusM = radEarth * EARTH_RADIUS_M;
    const teqK =
      278.5 *
      Math.pow((1 - albedo) / 0.7, 0.25) *
      Math.pow(Math.max(1e-6, lumSolar), 0.25) /
      Math.sqrt(aAu);

    if ((kind === 'gas giant' || kind === 'ice giant') && rng.next() < 0.45) {
      rings = {
        innerRadiusM: radiusM * 1.4,
        outerRadiusM: radiusM * rng.range(2.1, 2.7),
        color: kind === 'gas giant' ? VGA.BROWN : VGA.CYAN,
        glyph: '=',
        composition: 'Water ice and silicate dust',
      };
    }

    // Hill sphere & moons
    const aM = aAu * AU_M;
    const ecc = rng.range(0.004, kind === 'dwarf planet' ? 0.18 : 0.08);
    const hillM = aM * (1 - ecc) * Math.cbrt(massKg / (3 * starMassKg));
    const maxMoons =
      kind === 'gas giant'
        ? rng.int(2, 5)
        : kind === 'ice giant'
          ? rng.int(1, 4)
          : massEarth > 0.5 && aAu > 0.4
            ? rng.int(0, 2)
            : 0;

    const moons: MoonRecord[] = [];
    let moonA = radiusM * 3.2;
    for (let m = 0; m < maxMoons; m++) {
      if (m > 0) moonA *= rng.range(1.55, 2.2);
      if (moonA > hillM * 0.32) break;
      const moonMass = massKg * rng.range(1e-5, 2e-4);
      const moonRad = Math.max(150_000, Math.cbrt((3 * moonMass) / (4 * Math.PI * 2200)));
      const pName = `${star.name} ${romans[i] ?? i + 1}`;
      moons.push({
        id: `${star.id}_p${i}_m${m}`,
        name: `${pName}-${m + 1}`,
        parentId: `${star.id}_p${i}`,
        provenance: 'PROC',
        massKg: moonMass,
        radiusM: moonRad,
        orbit: {
          aM: moonA,
          e: rng.range(0.001, 0.04),
          iRad: rng.range(0, 0.08),
          omegaNodeRad: rng.range(0, Math.PI * 2),
          argPeriRad: rng.range(0, Math.PI * 2),
          m0Rad: rng.range(0, Math.PI * 2),
          epochJd: J2000_JD,
          provenance: 'PROC',
        },
        rotationPeriodHr: null,
        tidalLocked: true,
        albedo: 0.25,
        surfaceTempK: [Math.round(teqK * 0.85), Math.round(teqK * 1.05)],
        atmosphere: moonMass > 5e22 ? { pressureAtm: 0.1, gases: [{ formula: 'N2', pct: 95 }, { formula: 'CH4', pct: 5 }] } : null,
        composition: inFrost ? 'Water ice / silicate core' : 'Silicate rock',
        magneticField: 'None / weak induced',
        notableFeatures:
          inFrost && moonMass > 3e22 ? 'Possible tidally heated subsurface ocean' : 'Cratered regolith',
      });
    }

    const totalMoonCount =
      kind === 'gas giant'
        ? moons.length + rng.int(8, 65)
        : kind === 'ice giant'
          ? moons.length + rng.int(4, 24)
          : moons.length;

    const pLetter = romans[i] ?? `p${i + 1}`;
    const pName = `${star.name} ${pLetter}`;
    const tidalLocked = aAu < 0.18 * Math.pow(starMassSolar, 0.35);

    planets.push({
      id: `${star.id}_p${i}`,
      name: pName,
      designation: pName,
      starId: star.id,
      kind,
      provenance: 'PROC',
      massKg,
      radiusM,
      orbit: {
        aM,
        e: ecc,
        iRad: rng.range(0, 0.06),
        omegaNodeRad: rng.range(0, Math.PI * 2),
        argPeriRad: rng.range(0, Math.PI * 2),
        m0Rad: rng.range(0, Math.PI * 2),
        epochJd: J2000_JD,
        provenance: 'PROC',
      },
      rotationPeriodHr: tidalLocked ? null : rng.range(8, 52),
      axialTiltDeg: rng.range(0, 38),
      albedo,
      surfaceTempK: [Math.round(teqK * 0.9), Math.round(teqK * 1.15)],
      atmosphere:
        kind === 'gas giant' || kind === 'hot Jupiter'
          ? { pressureAtm: 1000, gases: [{ formula: 'H2', pct: 88 }, { formula: 'He', pct: 11 }, { formula: 'CH4', pct: 1 }] }
          : kind === 'ice giant' || kind === 'mini-Neptune'
            ? { pressureAtm: 500, gases: [{ formula: 'H2', pct: 80 }, { formula: 'He', pct: 18 }, { formula: 'CH4', pct: 2 }] }
            : kind === 'ocean' || kind === 'super-Earth' || kind === 'terrestrial'
              ? { pressureAtm: Number(rng.range(0.2, 3.5).toFixed(2)), gases: [{ formula: 'N2', pct: 76 }, { formula: 'CO2', pct: 21 }, { formula: 'Ar', pct: 3 }] }
              : null,
      composition:
        kind === 'gas giant' || kind === 'hot Jupiter'
          ? 'Hydrogen / helium envelope, metallic H core'
          : kind === 'ice giant' || kind === 'mini-Neptune'
            ? 'H2O/NH3/CH4 supercritical ice mantle, H2 envelope'
            : kind === 'ocean'
              ? 'Deep liquid water ocean over silicate mantle'
              : 'Iron-nickel core, silicate mantle',
      magneticField:
        kind === 'gas giant' || kind === 'ice giant' || (massEarth > 0.7 && !tidalLocked)
          ? 'Estimated dipole dynamo'
          : 'Weak / remnant',
      rings,
      moons,
      totalMoonCount,
      irregularMoonNote:
        totalMoonCount > moons.length
          ? `${totalMoonCount - moons.length} small irregular moons (count estimate)`
          : undefined,
      notableFeatures: inHz ? 'Orbits within circumstellar habitable zone' : undefined,
    });
  }

  // Silence unused constant warning in TS strict checks
  void JUPITER_MASS_KG;
  void JUPITER_RADIUS_M;
  void LY_M;
  void STEFAN_BOLTZMANN;

  return planets;
}

const imbhCache = new Map<number, StarRecord[]>();

/**
 * Generates [PROC] intermediate-mass black holes (IMBHs, ~1e3..4e4 M_sun)
 * residing inside the dense cores of Milky Way globular clusters.
 */
export function getGlobularClusterIMBHs(seed: number): StarRecord[] {
  const cached = imbhCache.get(seed);
  if (cached) return cached;

  const clusters = getGlobularClusters(seed);
  const out: StarRecord[] = [];
  for (let i = 0; i < clusters.length; i++) {
    const gc = clusters[i]!;
    const rng = new Xoshiro128ss(seed + 7711, i + 17, Math.round(gc.xLy), Math.round(gc.yLy));
    const massSol = Math.round(1200 * Math.pow(35, rng.next()));
    const massKg = massSol * SOLAR_MASS_KG;
    const rsM = (2 * G_CONST * massKg) / (C_LIGHT * C_LIGHT);
    out.push({
      id: `imbh_${gc.id}`,
      name: `${gc.name} Core IMBH`,
      designations: [`${gc.name} IMBH`, `PROC-IMBH-${i + 1}`],
      provenance: 'PROC',
      approx: true,
      xLy: gc.xLy,
      yLy: gc.yLy,
      zLy: gc.zLy,
      vxKms: 0,
      vyKms: 0,
      vzKms: 0,
      pmRaMasYr: null,
      pmDecMasYr: null,
      rvKms: null,
      spectralType: 'IMBH',
      spectralLetter: 'BH',
      luminosityClass: 'Intermediate-Mass Black Hole',
      massKg,
      radiusM: rsM,
      luminosityW: 1e24,
      teffK: null,
      absMag: null,
      appMag: null,
      ageGyr: gc.ageGyr ?? 12.2,
      metallicityFeH: null,
      rotationPeriodDays: null,
      composition: null,
      stage: 'Intermediate-Mass Black Hole',
      multiplicity: 1,
      planets: [],
      planetsGenerated: true,
      isBlackHole: true,
      bhKind: 'IMBH',
      jetsDefaultOn: false,
      hasAccretionDisc: false,
      discInclinationDeg: 75,
      specialNote: `Procedural ~${massSol.toLocaleString()} M_sun intermediate-mass black hole at the dynamical center of ${gc.name}.`,
    });
  }

  imbhCache.set(seed, out);
  return out;
}

