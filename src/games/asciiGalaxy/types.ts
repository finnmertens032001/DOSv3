import type { GalaxyDisplayMode, MapDetailMode, TerminatorMode, VgaColor } from './config';

/**
 * ============================================================================
 * ASCII GALAXY — DATA TYPES
 * ============================================================================
 */

export type ProvenanceTag = 'REAL' | 'DERIVED' | 'PROC';

export type ScaleLevel =
  | 'GALAXY'
  | 'ARM'
  | 'NEIGHBOURHOOD'
  | 'SYSTEM'
  | 'PLANET';

export type LayerMode = 'SLICE' | 'SLICE_GHOST' | 'PROJECTION';

export type SpectralLetter =
  | 'O'
  | 'B'
  | 'A'
  | 'F'
  | 'G'
  | 'K'
  | 'M'
  | 'L'
  | 'T'
  | 'D'
  | 'PSR'
  | 'BH'
  | 'RG';

export type PlanetKind =
  | 'terrestrial'
  | 'super-Earth'
  | 'mini-Neptune'
  | 'ocean'
  | 'ice giant'
  | 'gas giant'
  | 'hot Jupiter'
  | 'lava world'
  | 'dwarf planet'
  | 'asteroid'
  | 'comet';

export interface OrbitalElements {
  /** Semi-major axis in meters (for elliptical/hyperbolic orbits; negative if hyperbolic) */
  aM: number;
  /** Eccentricity (0 <= e < 1 elliptical, e > 1 hyperbolic) */
  e: number;
  /** Inclination in radians */
  iRad: number;
  /** Longitude of ascending node in radians */
  omegaNodeRad: number;
  /** Argument of periapsis in radians */
  argPeriRad: number;
  /** Mean anomaly at epoch in radians */
  m0Rad: number;
  /** Reference epoch in Julian Days (default J2000 = 2451545.0) */
  epochJd: number;
  /** Optional JPL secular rates per Julian century (for Solar System accuracy) */
  ratesPerCentury?: {
    aM?: number;
    e?: number;
    iRad?: number;
    omegaNodeRad?: number;
    argPeriRad?: number;
    lRad?: number; // mean longitude rate
  };
  /** Optional parent mass override for period calculation */
  parentMassKg?: number;
  /** Provenance */
  provenance: ProvenanceTag;
}

export interface AtmosphereGas {
  formula: string;
  pct: number;
}

export interface AtmosphereSpec {
  pressureAtm: number | null;
  gases: AtmosphereGas[];
  note?: string;
}

export interface MoonRecord {
  id: string;
  name: string;
  parentId: string;
  provenance: ProvenanceTag;
  approx?: boolean;
  massKg: number | null;
  radiusM: number | null;
  orbit: OrbitalElements;
  rotationPeriodHr: number | null;
  tidalLocked: boolean;
  albedo: number;
  surfaceTempK: [number, number] | null;
  atmosphere: AtmosphereSpec | null;
  composition: string;
  magneticField: string;
  notableFeatures: string;
}

export interface RingSpec {
  innerRadiusM: number;
  outerRadiusM: number;
  color: VgaColor;
  glyph: string;
  composition: string;
}

export interface PlanetRecord {
  id: string;
  name: string;
  designation: string;
  starId: string;
  kind: PlanetKind;
  provenance: ProvenanceTag;
  approx?: boolean;
  massKg: number | null;
  radiusM: number | null;
  orbit: OrbitalElements;
  rotationPeriodHr: number | null;
  axialTiltDeg: number | null;
  albedo: number;
  surfaceTempK: [number, number] | null;
  atmosphere: AtmosphereSpec | null;
  composition: string;
  magneticField: string;
  rings: RingSpec | null;
  moons: MoonRecord[];
  /** Total real moon count (includes small irregular moons not individually modeled) */
  totalMoonCount: number;
  irregularMoonNote?: string;
  notableFeatures?: string;
}

export interface MinorBeltSpec {
  id: string;
  name: string;
  innerAu: number;
  outerAu: number;
  countDots: number;
  color: VgaColor;
  composition: string;
  provenance: ProvenanceTag;
}

export type BlackHoleKind = 'SMBH' | 'IMBH' | 'stellar BH';

export interface CompanionStarSpec {
  id: string;
  name: string;
  spectralType: string;
  spectralLetter: SpectralLetter;
  massKg: number | null;
  radiusM: number | null;
  luminosityW: number | null;
  teffK: number | null;
  orbit: OrbitalElements;
  provenance: ProvenanceTag;
  approx?: boolean;
  specialNote?: string;
}

export interface StarRecord {
  id: string;
  name: string;
  designations: string[];
  provenance: ProvenanceTag;
  approx?: boolean;

  /** Galactocentric position in light years (X toward GC from Sol=-26k, Y rotation, Z north) */
  xLy: number;
  yLy: number;
  zLy: number;

  /** Galactocentric velocity in km/s */
  vxKms: number;
  vyKms: number;
  vzKms: number;

  /** Proper motion (mas/yr) and radial velocity (km/s) if known */
  pmRaMasYr: number | null;
  pmDecMasYr: number | null;
  rvKms: number | null;

  spectralType: string;
  spectralLetter: SpectralLetter;
  luminosityClass: string;
  massKg: number | null;
  radiusM: number | null;
  luminosityW: number | null;
  teffK: number | null;
  absMag: number | null;
  appMag: number | null; // Apparent magnitude from Sol
  ageGyr: number | null;
  metallicityFeH: number | null;
  rotationPeriodDays: number | null;
  composition: { h: number; he: number; metals: number; notes?: string } | null;
  stage: string;
  multiplicity: number; // 1 = single, 2 = binary, 3 = triple...
  companions?: CompanionStarSpec[];

  /** Known planets (real catalog) or cached procedural planets */
  planets?: PlanetRecord[];
  /** Known belts (Solar system) */
  belts?: MinorBeltSpec[];
  /** Extra note (e.g. for Sgr A* or special objects) */
  specialNote?: string;
  /** True if Sgr A* (Galactic Centre anchor) */
  isSgrAStar?: boolean;
  /** True for any black hole (Sgr A*, M87*, Cygnus X-1, IMBHs, procedural BHs) */
  isBlackHole?: boolean;
  /** Classification for black holes */
  bhKind?: BlackHoleKind;
  /** True if extragalactic (excluded from Milky Way flat rotation & local galaxy field) */
  isExtragalactic?: boolean;
  /** True if relativistic jets start ON by default (e.g. M87*) */
  jetsDefaultOn?: boolean;
  /** Whether an accretion disc is actively fed (SMBHs & companion-fed binaries) */
  hasAccretionDisc?: boolean;
  /** Optional accretion disc inclination override in degrees */
  discInclinationDeg?: number;
  /** Whether planets have already been populated */
  planetsGenerated?: boolean;
}

export interface RegionFeature {
  id: string;
  name: string;
  kind: 'core' | 'arm' | 'nebula' | 'cluster';
  provenance: ProvenanceTag;
  xLy: number;
  yLy: number;
  zLy: number;
  radiusLy: number;
  starCountEst?: number;
  ageGyr?: number | null;
  description: string;
  color: VgaColor;
}

export type SelectionTarget =
  | { type: 'star'; star: StarRecord }
  | { type: 'planet'; star: StarRecord; planet: PlanetRecord }
  | { type: 'moon'; star: StarRecord; planet: PlanetRecord; moon: MoonRecord }
  | { type: 'companion'; star: StarRecord; companion: CompanionStarSpec }
  | { type: 'region'; region: RegionFeature };

const SOLAR_MASS_APPROX_KG = 1.98847e30;

export function isBlackHoleRecord(star: Pick<StarRecord, 'isBlackHole' | 'isSgrAStar' | 'spectralLetter'>): boolean {
  return Boolean(star.isBlackHole || star.isSgrAStar || star.spectralLetter === 'BH');
}

export function getBlackHoleKind(star: StarRecord): BlackHoleKind {
  if (star.bhKind) return star.bhKind;
  if (star.isSgrAStar || star.id === 'star_sgra' || star.id === 'star_m87') return 'SMBH';
  const massSol = (star.massKg ?? 0) / SOLAR_MASS_APPROX_KG;
  if (massSol >= 1e5) return 'SMBH';
  if (massSol >= 100) return 'IMBH';
  return 'stellar BH';
}

export function isBlackHoleAccreting(star: StarRecord): boolean {
  if (!isBlackHoleRecord(star)) return false;
  if (star.hasAccretionDisc !== undefined) return star.hasAccretionDisc;
  const kind = getBlackHoleKind(star);
  if (kind === 'SMBH') return true;
  return star.multiplicity > 1 || (star.companions?.length ?? 0) > 0;
}

export interface NBodyBodyState {
  id: string;
  name: string;
  kind: 'star' | 'planet' | 'moon';
  massKg: number;
  radiusM: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  color: VgaColor;
  glyph: string;
}

export interface NBodySimState {
  active: boolean;
  starId: string;
  simTimeSec: number;
  initialEnergyJ: number;
  currentEnergyJ: number;
  energyDriftRel: number;
  stepCount: number;
  bodies: NBodyBodyState[];
}

export interface SavedSettings {
  totalStarsBillion: number;
  seed: number;
  monochrome: boolean;
  cameraXLy: number;
  cameraYLy: number;
  cameraZLy: number;
  slabCenterZLy: number;
  slabThicknessLy: number;
  layerMode: LayerMode;
  metersPerCell: number;
  speedIndex: number;
  speedDir: 1 | -1;
  mapDetailMode?: MapDetailMode;
  terminatorMode?: TerminatorMode;
  displayMode?: GalaxyDisplayMode;
}
