import { UNIVERSE_CONFIG } from './constants';
import {
  AU_METERS,
  EARTH_MASS_KG,
  EARTH_RADIUS_M,
  GRAVITY_G,
  LY_METERS,
  SOLAR_MASS_KG,
  SOLAR_RADIUS_M,
  type Vec3d,
} from './mathUnits';

/**
 * ============================================================================
 * SECTION: PROCEDURAL SEEDED GALAXY & STAR SYSTEM GENERATOR
 * Generates a 2,400-star spiral galaxy and on-demand planetary systems purely
 * from deterministic seeds (zero persistent storage).
 * ============================================================================
 */

export type SystemKind = 'single' | 'binary' | 'blackhole';
export type SpectralClass = 'O' | 'B' | 'A' | 'F' | 'G' | 'K' | 'M' | 'BH';
export type BodyKind = 'star' | 'blackhole' | 'rocky' | 'terrestrial' | 'desert' | 'ice' | 'gas_giant' | 'moon';

export interface OrbitElements {
  semiMajorAxisM: number;
  eccentricity: number;
  inclination: number;
  ascendingNode: number;
  argPeriapsis: number;
  meanAnomaly0: number;
  periodSec: number;
}

export interface CelestialBody {
  id: string;
  name: string;
  kind: BodyKind;
  parentIndex: number; // -1 for primary/barycenter, else index of parent star/planet
  radiusM: number;
  massKg: number;
  gravityMps2: number;
  dayLengthHours: number;
  temperatureK: number;
  composition: string;
  baseColor: [number, number, number];
  bandColor: [number, number, number];
  atmosphereColor: [number, number, number] | null;
  hasRings: boolean;
  ringInnerRatio: number;
  ringOuterRatio: number;
  ringColor: [number, number, number];
  axialTilt: number;
  seed: number;
  orbit: OrbitElements | null;
}

export interface StarSystemSummary {
  index: number;
  seed: number;
  name: string;
  kind: SystemKind;
  spectral: SpectralClass;
  positionM: Vec3d; // Absolute galaxy coordinates in meters
  color: [number, number, number];
  primaryRadiusM: number;
  primaryMassKg: number;
  planetCountHint: number;
}

export interface StarSystemData {
  summary: StarSystemSummary;
  bodies: CelestialBody[];
}

export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashInt(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) ^ 0x9e3779b9;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

const PREFIXES = [
  'SOL', 'ALPH', 'VEGA', 'SIRI', 'CYGN', 'RIGL', 'ALTA', 'PROC', 'ARCT', 'POLA',
  'CAPE', 'DENB', 'ANTL', 'DRAC', 'LYRA', 'ORIO', 'TAUR', 'AQUI', 'CASS', 'PERX',
  'HYDR', 'CRUX', 'CENT', 'KEPL', 'TYCH', 'COPR', 'HALE', 'VOYG', 'PION', 'KRON',
];

const SUFFIXES = [
  'IS', 'ON', 'AR', 'US', 'AE', 'IX', 'OR', 'UM', 'EX', 'A', 'OS', 'EL',
];

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];

interface SpectralSpec {
  cls: SpectralClass;
  weight: number;
  color: [number, number, number];
  radiusSolar: [number, number];
  massSolar: [number, number];
  tempK: [number, number];
}

const SPECTRAL_TABLE: SpectralSpec[] = [
  { cls: 'M', weight: 0.44, color: [255, 130, 82],  radiusSolar: [0.22, 0.58], massSolar: [0.14, 0.55], tempK: [2700, 3800] },
  { cls: 'K', weight: 0.24, color: [255, 198, 120], radiusSolar: [0.62, 0.90], massSolar: [0.58, 0.88], tempK: [3900, 5200] },
  { cls: 'G', weight: 0.14, color: [255, 242, 185], radiusSolar: [0.92, 1.18], massSolar: [0.88, 1.12], tempK: [5300, 6000] },
  { cls: 'F', weight: 0.08, color: [248, 248, 232], radiusSolar: [1.15, 1.55], massSolar: [1.12, 1.55], tempK: [6100, 7400] },
  { cls: 'A', weight: 0.05, color: [195, 224, 255], radiusSolar: [1.55, 2.30], massSolar: [1.55, 2.40], tempK: [7500, 9900] },
  { cls: 'B', weight: 0.035, color: [148, 194, 255], radiusSolar: [2.40, 5.50], massSolar: [2.80, 12.0], tempK: [10500, 24000] },
  { cls: 'O', weight: 0.015, color: [120, 170, 255], radiusSolar: [6.00, 12.0], massSolar: [15.0, 40.0], tempK: [28000, 42000] },
];

function pickSpectral(r: number): SpectralSpec {
  let acc = 0;
  for (const spec of SPECTRAL_TABLE) {
    acc += spec.weight;
    if (r <= acc) return spec;
  }
  return SPECTRAL_TABLE[0];
}

function lerpRange(range: [number, number], t: number): number {
  return range[0] + (range[1] - range[0]) * t;
}

function orbitalPeriodSec(semiMajorAxisM: number, centralMassKg: number): number {
  const mu = GRAVITY_G * Math.max(1e20, centralMassKg);
  return 2 * Math.PI * Math.sqrt((semiMajorAxisM * semiMajorAxisM * semiMajorAxisM) / mu);
}

/**
 * Generates O(1) deterministic metadata + galaxy coordinates for any star system index.
 */
export function getSystemSummary(index: number): StarSystemSummary {
  const seed = hashInt(UNIVERSE_CONFIG.galaxySeed, index + 1);
  if (index === UNIVERSE_CONFIG.homeSystemIndex) {
    return {
      index,
      seed,
      name: 'SOLARIS-0',
      kind: 'single',
      spectral: 'G',
      positionM: { x: 0, y: 0, z: 0 },
      color: [255, 244, 190],
      primaryRadiusM: SOLAR_RADIUS_M,
      primaryMassKg: SOLAR_MASS_KG,
      planetCountHint: 5,
    };
  }

  const rand = mulberry32(seed);

  // Place first ~20 nearby systems within 4..65 ly so interstellar map & short hops shine immediately,
  // and spread the remaining ~2,380 across spiral galaxy arms out to galaxyRadiusLy.
  let gxLy: number;
  let gyLy: number;
  let gzLy: number;

  if (index <= 24) {
    const distLy = 4.2 + rand() * 58;
    const theta = rand() * Math.PI * 2;
    const phi = (rand() - 0.5) * 0.65;
    gxLy = Math.cos(theta) * Math.cos(phi) * distLy;
    gyLy = Math.sin(phi) * distLy;
    gzLy = Math.sin(theta) * Math.cos(phi) * distLy;
  } else {
    const arm = index % 4;
    const radialNorm = Math.pow(rand(), 0.72);
    const radiusLy = 45 + radialNorm * UNIVERSE_CONFIG.galaxyRadiusLy;
    const armAngle = (arm * Math.PI) / 2 + radialNorm * 4.4 + (rand() - 0.5) * 0.75;
    gxLy = Math.cos(armAngle) * radiusLy;
    gzLy = Math.sin(armAngle) * radiusLy;
    gyLy = (rand() - 0.5) * UNIVERSE_CONFIG.galaxyThicknessLy * (1 - radialNorm * 0.65);
  }

  // Deterministic special objects: guaranteed early Binary Star & Black Hole so players can visit them
  let kind: SystemKind = 'single';
  if (index === 2 || index === 9 || rand() < 0.14) {
    kind = 'binary';
  }
  if (index === 4 || index === 15 || rand() < 0.022) {
    kind = 'blackhole';
  }

  const pName = PREFIXES[Math.floor(rand() * PREFIXES.length)];
  const sName = SUFFIXES[Math.floor(rand() * SUFFIXES.length)];
  const code = 10 + Math.floor(rand() * 89);

  if (kind === 'blackhole') {
    const bhMass = (6 + rand() * 18) * SOLAR_MASS_KG;
    const bhRadius = (2 * GRAVITY_G * bhMass) / (299792458 * 299792458) * 18; // Visual horizon + inner photon ring scale
    return {
      index,
      seed,
      name: index === 4 ? 'CYGNUS-X1989' : `BH-${pName}-${code}`,
      kind: 'blackhole',
      spectral: 'BH',
      positionM: { x: gxLy * LY_METERS, y: gyLy * LY_METERS, z: gzLy * LY_METERS },
      color: [255, 165, 72],
      primaryRadiusM: Math.max(120_000, bhRadius),
      primaryMassKg: bhMass,
      planetCountHint: 2,
    };
  }

  const spec = index === 1 ? SPECTRAL_TABLE[2] : pickSpectral(rand());
  const rT = rand();
  const radiusM = lerpRange(spec.radiusSolar, rT) * SOLAR_RADIUS_M;
  const massKg = lerpRange(spec.massSolar, rT) * SOLAR_MASS_KG;
  const planetCountHint = 2 + Math.floor(rand() * 6);

  return {
    index,
    seed,
    name: index === 2 ? `BIN-${pName}-${code}` : `${pName}${sName}-${code}`,
    kind,
    spectral: spec.cls,
    positionM: { x: gxLy * LY_METERS, y: gyLy * LY_METERS, z: gzLy * LY_METERS },
    color: spec.color,
    primaryRadiusM: radiusM,
    primaryMassKg: massKg,
    planetCountHint,
  };
}

/**
 * Generates the curated, deterministic Home System (SOLARIS-0) so the starting
 * experience always greets the player with recognizable scaled worlds.
 */
function buildHomeSystem(summary: StarSystemSummary): StarSystemData {
  const bodies: CelestialBody[] = [];

  // 0: Home Star
  bodies.push({
    id: 'sol-0',
    name: 'SOLARIS PRIME',
    kind: 'star',
    parentIndex: -1,
    radiusM: SOLAR_RADIUS_M,
    massKg: SOLAR_MASS_KG,
    gravityMps2: (GRAVITY_G * SOLAR_MASS_KG) / (SOLAR_RADIUS_M * SOLAR_RADIUS_M),
    dayLengthHours: 609.1,
    temperatureK: 5778,
    composition: '73% HYDROGEN, 25% HELIUM, 2% METALS',
    baseColor: [255, 240, 172],
    bandColor: [255, 196, 84],
    atmosphereColor: [255, 210, 110],
    hasRings: false,
    ringInnerRatio: 0,
    ringOuterRatio: 0,
    ringColor: [0, 0, 0],
    axialTilt: 0.12,
    seed: 101,
    orbit: null,
  });

  // 1: Inner scorched rocky world
  const vulcanA = 0.39 * AU_METERS;
  bodies.push({
    id: 'sol-1',
    name: 'VULCANIS I',
    kind: 'rocky',
    parentIndex: 0,
    radiusM: 2_440_000,
    massKg: 3.3e23,
    gravityMps2: (GRAVITY_G * 3.3e23) / (2_440_000 ** 2),
    dayLengthHours: 1407,
    temperatureK: 440,
    composition: 'SILICATE CRUST, IRON-NICKEL CORE',
    baseColor: [152, 134, 118],
    bandColor: [110, 92, 82],
    atmosphereColor: null,
    hasRings: false,
    ringInnerRatio: 0,
    ringOuterRatio: 0,
    ringColor: [0, 0, 0],
    axialTilt: 0.03,
    seed: 202,
    orbit: {
      semiMajorAxisM: vulcanA,
      eccentricity: 0.12,
      inclination: 0.08,
      ascendingNode: 0.5,
      argPeriapsis: 0.4,
      meanAnomaly0: 1.4,
      periodSec: orbitalPeriodSec(vulcanA, SOLAR_MASS_KG),
    },
  });

  // 2: Home terrestrial world (Terra Nova) — ship spawns near here!
  const terraA = 1.0 * AU_METERS;
  bodies.push({
    id: 'sol-2',
    name: 'TERRA NOVA',
    kind: 'terrestrial',
    parentIndex: 0,
    radiusM: EARTH_RADIUS_M,
    massKg: EARTH_MASS_KG,
    gravityMps2: (GRAVITY_G * EARTH_MASS_KG) / (EARTH_RADIUS_M ** 2),
    dayLengthHours: 23.93,
    temperatureK: 288,
    composition: '78% N2 / 21% O2 ATMOSPHERE, LIQUID WATER OCEANS',
    baseColor: [44, 118, 212],
    bandColor: [68, 168, 92],
    atmosphereColor: [110, 198, 255],
    hasRings: false,
    ringInnerRatio: 0,
    ringOuterRatio: 0,
    ringColor: [0, 0, 0],
    axialTilt: 0.41,
    seed: 303,
    orbit: {
      semiMajorAxisM: terraA,
      eccentricity: 0.017,
      inclination: 0.01,
      ascendingNode: 0.0,
      argPeriapsis: 1.7,
      meanAnomaly0: 0.25,
      periodSec: orbitalPeriodSec(terraA, SOLAR_MASS_KG),
    },
  });

  // 3: Terra Nova's Moon (Selene)
  const seleneA = 384_400_000;
  bodies.push({
    id: 'sol-2-m1',
    name: 'SELENE',
    kind: 'moon',
    parentIndex: 2,
    radiusM: 1_737_400,
    massKg: 7.342e22,
    gravityMps2: (GRAVITY_G * 7.342e22) / (1_737_400 ** 2),
    dayLengthHours: 655.7,
    temperatureK: 220,
    composition: 'ANORTHOSITE REGOLITH, BASALT MARIA',
    baseColor: [182, 182, 178],
    bandColor: [132, 134, 138],
    atmosphereColor: null,
    hasRings: false,
    ringInnerRatio: 0,
    ringOuterRatio: 0,
    ringColor: [0, 0, 0],
    axialTilt: 0.11,
    seed: 304,
    orbit: {
      semiMajorAxisM: seleneA,
      eccentricity: 0.055,
      inclination: 0.09,
      ascendingNode: 0.8,
      argPeriapsis: 0.2,
      meanAnomaly0: 1.15,
      periodSec: orbitalPeriodSec(seleneA, EARTH_MASS_KG),
    },
  });

  // 4: Arid desert planet
  const aresA = 1.54 * AU_METERS;
  bodies.push({
    id: 'sol-3',
    name: 'ARES IV',
    kind: 'desert',
    parentIndex: 0,
    radiusM: 3_390_000,
    massKg: 6.417e23,
    gravityMps2: (GRAVITY_G * 6.417e23) / (3_390_000 ** 2),
    dayLengthHours: 24.6,
    temperatureK: 210,
    composition: 'IRON OXIDE DESERT, THIN CO2 ATMOSPHERE',
    baseColor: [204, 98, 56],
    bandColor: [148, 66, 42],
    atmosphereColor: [224, 142, 92],
    hasRings: false,
    ringInnerRatio: 0,
    ringOuterRatio: 0,
    ringColor: [0, 0, 0],
    axialTilt: 0.44,
    seed: 404,
    orbit: {
      semiMajorAxisM: aresA,
      eccentricity: 0.09,
      inclination: 0.032,
      ascendingNode: 0.9,
      argPeriapsis: 2.1,
      meanAnomaly0: 2.1,
      periodSec: orbitalPeriodSec(aresA, SOLAR_MASS_KG),
    },
  });

  // 5: Ringed Gas Giant (Kronos)
  const kronosA = 5.4 * AU_METERS;
  const kronosMass = 95.16 * EARTH_MASS_KG;
  bodies.push({
    id: 'sol-4',
    name: 'KRONOS V',
    kind: 'gas_giant',
    parentIndex: 0,
    radiusM: 58_232_000,
    massKg: kronosMass,
    gravityMps2: (GRAVITY_G * kronosMass) / (58_232_000 ** 2),
    dayLengthHours: 10.6,
    temperatureK: 134,
    composition: 'METALLIC HYDROGEN, HELIUM, AMMONIA BANDS',
    baseColor: [224, 192, 134],
    bandColor: [184, 138, 86],
    atmosphereColor: [238, 214, 166],
    hasRings: true,
    ringInnerRatio: 1.38,
    ringOuterRatio: 2.38,
    ringColor: [212, 192, 152],
    axialTilt: 0.46,
    seed: 505,
    orbit: {
      semiMajorAxisM: kronosA,
      eccentricity: 0.054,
      inclination: 0.043,
      ascendingNode: 1.9,
      argPeriapsis: 0.6,
      meanAnomaly0: 0.52,
      periodSec: orbitalPeriodSec(kronosA, SOLAR_MASS_KG),
    },
  });

  // 6 & 7: Kronos Moons
  const titanA = 1_221_870_000;
  bodies.push({
    id: 'sol-4-m1',
    name: 'TITANIS',
    kind: 'moon',
    parentIndex: 5,
    radiusM: 2_574_700,
    massKg: 1.345e23,
    gravityMps2: (GRAVITY_G * 1.345e23) / (2_574_700 ** 2),
    dayLengthHours: 382.7,
    temperatureK: 94,
    composition: 'NITROGEN HAZE, LIQUID METHANE LAKES',
    baseColor: [216, 164, 78],
    bandColor: [176, 126, 56],
    atmosphereColor: [228, 176, 86],
    hasRings: false,
    ringInnerRatio: 0,
    ringOuterRatio: 0,
    ringColor: [0, 0, 0],
    axialTilt: 0.04,
    seed: 506,
    orbit: {
      semiMajorAxisM: titanA,
      eccentricity: 0.028,
      inclination: 0.02,
      ascendingNode: 0.4,
      argPeriapsis: 1.1,
      meanAnomaly0: 2.4,
      periodSec: orbitalPeriodSec(titanA, kronosMass),
    },
  });

  const encelA = 340_000_000;
  bodies.push({
    id: 'sol-4-m2',
    name: 'CRYO-ENCEL',
    kind: 'moon',
    parentIndex: 5,
    radiusM: 950_000,
    massKg: 1.2e21,
    gravityMps2: (GRAVITY_G * 1.2e21) / (950_000 ** 2),
    dayLengthHours: 32.9,
    temperatureK: 75,
    composition: 'WATER ICE SHELL, SUBSURFACE OCEAN',
    baseColor: [226, 240, 248],
    bandColor: [178, 206, 224],
    atmosphereColor: null,
    hasRings: false,
    ringInnerRatio: 0,
    ringOuterRatio: 0,
    ringColor: [0, 0, 0],
    axialTilt: 0.02,
    seed: 507,
    orbit: {
      semiMajorAxisM: encelA,
      eccentricity: 0.005,
      inclination: 0.04,
      ascendingNode: 1.5,
      argPeriapsis: 0.3,
      meanAnomaly0: 4.1,
      periodSec: orbitalPeriodSec(encelA, kronosMass),
    },
  });

  // 8: Outer Ice Giant
  const boreasA = 14.5 * AU_METERS;
  const boreasMass = 16.2 * EARTH_MASS_KG;
  bodies.push({
    id: 'sol-5',
    name: 'BOREAS VI',
    kind: 'ice',
    parentIndex: 0,
    radiusM: 24_900_000,
    massKg: boreasMass,
    gravityMps2: (GRAVITY_G * boreasMass) / (24_900_000 ** 2),
    dayLengthHours: 16.1,
    temperatureK: 72,
    composition: 'WATER-AMMONIA-METHANE MANTLE, H2 ENVELOPE',
    baseColor: [74, 152, 232],
    bandColor: [48, 108, 192],
    atmosphereColor: [120, 198, 255],
    hasRings: true,
    ringInnerRatio: 1.5,
    ringOuterRatio: 1.85,
    ringColor: [130, 178, 218],
    axialTilt: 0.52,
    seed: 606,
    orbit: {
      semiMajorAxisM: boreasA,
      eccentricity: 0.02,
      inclination: 0.03,
      ascendingNode: 2.3,
      argPeriapsis: 1.2,
      meanAnomaly0: 3.8,
      periodSec: orbitalPeriodSec(boreasA, SOLAR_MASS_KG),
    },
  });

  return { summary, bodies };
}

/**
 * Generates any planetary system on demand from its deterministic summary/seed.
 */
export function generateSystem(index: number): StarSystemData {
  const summary = getSystemSummary(index);
  if (index === UNIVERSE_CONFIG.homeSystemIndex) {
    return buildHomeSystem(summary);
  }

  const rand = mulberry32(summary.seed ^ 0xa5a55a5a);
  const bodies: CelestialBody[] = [];

  if (summary.kind === 'blackhole') {
    bodies.push({
      id: `sys-${index}-bh`,
      name: summary.name,
      kind: 'blackhole',
      parentIndex: -1,
      radiusM: summary.primaryRadiusM,
      massKg: summary.primaryMassKg,
      gravityMps2: (GRAVITY_G * summary.primaryMassKg) / (summary.primaryRadiusM ** 2),
      dayLengthHours: 0.02,
      temperatureK: 1.2e7,
      composition: 'SINGULARITY + RELATIVISTIC PLASMA ACCRETION DISK',
      baseColor: [12, 12, 16],
      bandColor: [255, 140, 40],
      atmosphereColor: [255, 176, 68],
      hasRings: true,
      ringInnerRatio: 1.7,
      ringOuterRatio: 5.2,
      ringColor: [255, 148, 48],
      axialTilt: 0.34,
      seed: summary.seed,
      orbit: null,
    });
  } else if (summary.kind === 'binary') {
    const sepM = (0.08 + rand() * 0.24) * AU_METERS;
    const companionMass = summary.primaryMassKg * (0.45 + rand() * 0.45);
    const totalMass = summary.primaryMassKg + companionMass;
    const pSec = orbitalPeriodSec(sepM, totalMass);
    const r1 = sepM * (companionMass / totalMass);
    const r2 = sepM * (summary.primaryMassKg / totalMass);
    const phase0 = rand() * Math.PI * 2;

    bodies.push({
      id: `sys-${index}-sA`,
      name: `${summary.name} A`,
      kind: 'star',
      parentIndex: -1,
      radiusM: summary.primaryRadiusM,
      massKg: summary.primaryMassKg,
      gravityMps2: (GRAVITY_G * summary.primaryMassKg) / (summary.primaryRadiusM ** 2),
      dayLengthHours: 220 + rand() * 480,
      temperatureK: 5400 + rand() * 4500,
      composition: '72% HYDROGEN, 26% HELIUM, 2% HEAVY ELEMENTS',
      baseColor: summary.color,
      bandColor: [255, 190, 96],
      atmosphereColor: summary.color,
      hasRings: false,
      ringInnerRatio: 0,
      ringOuterRatio: 0,
      ringColor: [0, 0, 0],
      axialTilt: 0.1,
      seed: summary.seed + 1,
      orbit: {
        semiMajorAxisM: r1,
        eccentricity: 0.12,
        inclination: 0.05,
        ascendingNode: 0,
        argPeriapsis: 0,
        meanAnomaly0: phase0,
        periodSec: pSec,
      },
    });

    const compSpec = pickSpectral(rand());
    const compRadius = summary.primaryRadiusM * (0.55 + rand() * 0.35);
    bodies.push({
      id: `sys-${index}-sB`,
      name: `${summary.name} B`,
      kind: 'star',
      parentIndex: -1,
      radiusM: compRadius,
      massKg: companionMass,
      gravityMps2: (GRAVITY_G * companionMass) / (compRadius ** 2),
      dayLengthHours: 180 + rand() * 420,
      temperatureK: lerpRange(compSpec.tempK, rand()),
      composition: '74% HYDROGEN, 25% HELIUM, 1% METALS',
      baseColor: compSpec.color,
      bandColor: [255, 140, 80],
      atmosphereColor: compSpec.color,
      hasRings: false,
      ringInnerRatio: 0,
      ringOuterRatio: 0,
      ringColor: [0, 0, 0],
      axialTilt: 0.15,
      seed: summary.seed + 2,
      orbit: {
        semiMajorAxisM: r2,
        eccentricity: 0.12,
        inclination: 0.05,
        ascendingNode: 0,
        argPeriapsis: Math.PI,
        meanAnomaly0: phase0,
        periodSec: pSec,
      },
    });
  } else {
    bodies.push({
      id: `sys-${index}-s`,
      name: summary.name,
      kind: 'star',
      parentIndex: -1,
      radiusM: summary.primaryRadiusM,
      massKg: summary.primaryMassKg,
      gravityMps2: (GRAVITY_G * summary.primaryMassKg) / (summary.primaryRadiusM ** 2),
      dayLengthHours: 260 + rand() * 540,
      temperatureK: summary.spectral === 'M' ? 3200 : summary.spectral === 'K' ? 4600 : 6200,
      composition: '73% HYDROGEN, 25% HELIUM, 2% PLASMA METALS',
      baseColor: summary.color,
      bandColor: [255, 180, 90],
      atmosphereColor: summary.color,
      hasRings: false,
      ringInnerRatio: 0,
      ringOuterRatio: 0,
      ringColor: [0, 0, 0],
      axialTilt: 0.08,
      seed: summary.seed,
      orbit: null,
    });
  }

  // Planets orbiting the system barycenter / primary
  const planetCount = summary.planetCountHint;
  const hostMass = summary.kind === 'binary' ? summary.primaryMassKg * 1.65 : summary.primaryMassKg;
  let distAU = summary.kind === 'binary' ? 0.85 : summary.kind === 'blackhole' ? 1.8 : 0.35;

  for (let p = 0; p < planetCount; p++) {
    distAU *= 1.52 + rand() * 0.55;
    const aMeters = distAU * AU_METERS;
    const isOuter = distAU > 3.2;
    const isVeryFar = distAU > 11.0;

    let kind: BodyKind;
    let radiusM: number;
    let massKg: number;
    let baseColor: [number, number, number];
    let bandColor: [number, number, number];
    let atmosphereColor: [number, number, number] | null = null;
    let hasRings = false;
    let composition = '';
    let tempK = Math.max(40, Math.round(285 / Math.sqrt(Math.max(0.15, distAU))));

    if (summary.kind === 'blackhole') {
      tempK = Math.max(35, Math.round(140 / Math.sqrt(distAU)));
    }

    if (isVeryFar) {
      kind = 'ice';
      radiusM = (2.6 + rand() * 2.2) * EARTH_RADIUS_M;
      massKg = (9 + rand() * 14) * EARTH_MASS_KG;
      baseColor = [78, 162, 232];
      bandColor = [48, 108, 186];
      atmosphereColor = [128, 204, 255];
      hasRings = rand() < 0.35;
      composition = 'ICY METHANE-AMMONIA MANTLE, HYDROGEN SKY';
    } else if (isOuter && rand() < 0.78) {
      kind = 'gas_giant';
      radiusM = (7.2 + rand() * 5.2) * EARTH_RADIUS_M;
      massKg = (60 + rand() * 260) * EARTH_MASS_KG;
      const tone = rand();
      baseColor = tone < 0.5 ? [216, 178, 126] : [188, 134, 96];
      bandColor = tone < 0.5 ? [168, 118, 72] : [224, 188, 146];
      atmosphereColor = [232, 198, 148];
      hasRings = rand() < 0.52;
      composition = 'DENSE HYDROGEN-HELIUM ENVELOPE, AMMONIA CLOUDS';
    } else if (distAU > 0.72 && distAU < 1.85 && rand() < 0.45 && summary.kind !== 'blackhole') {
      kind = 'terrestrial';
      radiusM = (0.78 + rand() * 0.58) * EARTH_RADIUS_M;
      massKg = Math.pow(radiusM / EARTH_RADIUS_M, 3.1) * EARTH_MASS_KG;
      baseColor = [46, 124, 206];
      bandColor = [78, 158, 92];
      atmosphereColor = [116, 196, 255];
      composition = 'NITROGEN-OXYGEN ATMOSPHERE, SILICATE CONTINENTS';
    } else if (rand() < 0.5) {
      kind = 'desert';
      radiusM = (0.45 + rand() * 0.55) * EARTH_RADIUS_M;
      massKg = Math.pow(radiusM / EARTH_RADIUS_M, 3.0) * EARTH_MASS_KG;
      baseColor = [196, 106, 64];
      bandColor = [142, 74, 48];
      atmosphereColor = rand() < 0.6 ? [218, 148, 96] : null;
      composition = 'FERRIC BASALT SAND, THIN CO2 ENVELOPE';
    } else {
      kind = 'rocky';
      radiusM = (0.34 + rand() * 0.52) * EARTH_RADIUS_M;
      massKg = Math.pow(radiusM / EARTH_RADIUS_M, 3.0) * EARTH_MASS_KG;
      baseColor = [138, 132, 126];
      bandColor = [92, 88, 84];
      composition = 'CRATERED SILICATE CRUST, METALLIC CORE';
    }

    const planetIdx = bodies.length;
    bodies.push({
      id: `sys-${index}-p${p}`,
      name: `${summary.name} ${ROMAN[p] ?? p + 1}`,
      kind,
      parentIndex: summary.kind === 'binary' ? -1 : 0,
      radiusM,
      massKg,
      gravityMps2: (GRAVITY_G * massKg) / (radiusM * radiusM),
      dayLengthHours: kind === 'gas_giant' ? 9 + rand() * 7 : 14 + rand() * 80,
      temperatureK: tempK,
      composition,
      baseColor,
      bandColor,
      atmosphereColor,
      hasRings,
      ringInnerRatio: 1.42,
      ringOuterRatio: 2.25,
      ringColor: [204, 186, 148],
      axialTilt: (rand() - 0.5) * 0.65,
      seed: hashInt(summary.seed, p + 100),
      orbit: {
        semiMajorAxisM: aMeters,
        eccentricity: rand() * 0.08,
        inclination: (rand() - 0.5) * 0.08,
        ascendingNode: rand() * Math.PI * 2,
        argPeriapsis: rand() * Math.PI * 2,
        meanAnomaly0: rand() * Math.PI * 2,
        periodSec: orbitalPeriodSec(aMeters, hostMass),
      },
    });

    // Generate 1-2 moons on gas giants and larger rocky worlds
    const moonCount =
      kind === 'gas_giant' ? 1 + Math.floor(rand() * 2) : kind === 'terrestrial' && rand() < 0.65 ? 1 : 0;
    let moonDistM = radiusM * (hasRings ? 3.2 : 4.2);
    for (let m = 0; m < moonCount; m++) {
      moonDistM *= 1.65 + rand() * 0.7;
      const mRad = radiusM * (0.045 + rand() * 0.085);
      const mMass = massKg * Math.pow(mRad / radiusM, 3.0) * 0.85;
      bodies.push({
        id: `sys-${index}-p${p}-m${m}`,
        name: `${summary.name} ${ROMAN[p] ?? p + 1}-${String.fromCharCode(65 + m)}`,
        kind: 'moon',
        parentIndex: planetIdx,
        radiusM: Math.max(220_000, mRad),
        massKg: Math.max(1e19, mMass),
        gravityMps2: (GRAVITY_G * Math.max(1e19, mMass)) / (Math.max(220_000, mRad) ** 2),
        dayLengthHours: 28 + rand() * 340,
        temperatureK: Math.max(35, tempK - 25),
        composition: isOuter ? 'WATER ICE & SILICATE CORE' : 'FRACTURED BASALT REGOLITH',
        baseColor: isOuter ? [198, 212, 224] : [164, 160, 152],
        bandColor: isOuter ? [144, 162, 182] : [116, 112, 108],
        atmosphereColor: null,
        hasRings: false,
        ringInnerRatio: 0,
        ringOuterRatio: 0,
        ringColor: [0, 0, 0],
        axialTilt: rand() * 0.15,
        seed: hashInt(summary.seed, p * 16 + m + 500),
        orbit: {
          semiMajorAxisM: moonDistM,
          eccentricity: rand() * 0.04,
          inclination: (rand() - 0.5) * 0.14,
          ascendingNode: rand() * Math.PI * 2,
          argPeriapsis: rand() * Math.PI * 2,
          meanAnomaly0: rand() * Math.PI * 2,
          periodSec: orbitalPeriodSec(moonDistM, massKg),
        },
      });
    }
  }

  return { summary, bodies };
}
