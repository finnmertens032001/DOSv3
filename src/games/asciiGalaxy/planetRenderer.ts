import { VGA16_RGB } from '../../engine/cp437Fonts';
import type { AsciiDepthBuffer } from './camera3d';
import type { AsciiCellBuffer } from './cellRenderer';
import {
  GALAXY_CONFIG,
  type MapDetailMode,
  TERMINATOR_CONFIG,
  type TerminatorMode,
  VGA,
  type VgaColor,
} from './config';
import { AU_M, SOLAR_LUM_W, SOLAR_MASS_KG, SOLAR_RADIUS_M } from './coordinates';
import {
  getVgaRampNearest,
  lookupSubSample3x2Glyph,
  placeMapLabelWithMargin,
  solveBlockCell3x2,
} from './detailRenderer';
import { computeOrbitalState } from './physics';
import { NAMED_SURFACE_FEATURES, SATURN_RING_ZONES } from './planetMaps';
import {
  buildSurfaceMap256x128,
  type EquirectSurfaceMap,
  evaluateSurfacePoint,
  fbm3,
  getBodyPalette,
  getSurfaceSourceLabel,
  hashString32,
  SURFACE_FLAG_CITY,
  SURFACE_FLAG_CRATER_RIM,
  SURFACE_FLAG_SELF_LUMINOUS,
  type SurfaceBodyDescriptor,
  type SurfaceSample,
} from './planetSurface';
import type { SurfaceWorkerRequest, SurfaceWorkerResponse } from './planetSurfaceWorker';
import type { MoonRecord, PlanetRecord, SelectionTarget, StarRecord } from './types';

/**
 * ============================================================================
 * ASCII GALAXY — ORTHOGRAPHIC SPHERE, RINGS, SOFT TERMINATOR & SUB-SAMPLE RENDERER
 *
 * Pure ASCII/CP437 renderer on AsciiCellBuffer + exact 16-color VGA palette.
 * Zero glow/blur, zero checkerboards, zero rainbow limb stepping.
 * ============================================================================
 */

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface ShadowSphere {
  x: number; // position relative to rendered body, in units of body radius
  y: number;
  z: number;
  radiusNorm: number; // occulter radius / rendered body radius
  name?: string;
}

export interface EclipseStatus {
  inShadowOf: string[];
  castingShadowOn: string[];
}

export interface BodyViewMetrics {
  phasePct: number;
  phaseAngleDeg: number;
  subSolarLatDeg: number;
  subSolarLonDeg: number;
  rotationLabel: string;
  sourceLabel: string;
}

export interface TerminatorDiagInfo {
  atmoClass: 'airless' | 'thin' | 'thick' | 'star';
  halfWidthW: number;
  ambientBase: number;
}

export interface DiscRenderOptions {
  cx: number;
  cy: number;
  radCols: number;
  sunDirWorld: Vec3;
  daysSinceJ2000: number;
  clipX0: number;
  clipY0: number;
  clipX1: number;
  clipY1: number;
  flatColorMode: boolean;
  showFeatures: boolean;
  showCityLights: boolean;
  isFocusedMoon: boolean;
  parentDirWorld?: Vec3; // points from moon toward parent planet
  moonShadows?: ShadowSphere[];
  parentShadow?: ShadowSphere | null;
  cameraBasis?: { R: Vec3; U: Vec3; C: Vec3 };
  depthBuf?: { db: AsciiDepthBuffer; baseDepth: number };
  detailMode?: MapDetailMode;
  terminatorMode?: TerminatorMode;
  terminatorWidthOverride?: number | null;
  cellAspectRatio?: number;
  halfRes?: boolean;
  siteMarkers?: readonly { latDeg: number; lonDeg: number; label?: string; fg?: VgaColor; glyph?: string }[];
}

export function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function norm3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-12) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Deterministic spatial micro-bias in [-0.5, +0.5] based strictly on cell coordinates
 * (never animates with time, zero checkerboard).
 */
function fixedCellSpatialBias(col: number, row: number): number {
  let h = (Math.imul(col | 0, 374761393) + Math.imul(row | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return (h / 4294967296 - 0.5) * 2;
}

export function classifyTerminatorParams(
  desc: SurfaceBodyDescriptor,
  terminatorMode: TerminatorMode = 'SOFT',
  widthOverride?: number | null
): TerminatorDiagInfo {
  if (desc.kind === 'star') {
    return { atmoClass: 'star', halfWidthW: 0, ambientBase: 1.0 };
  }
  const hasAtmo = desc.hasAtmosphere && desc.atmospherePressureAtm > 1e-6;
  const isThick =
    hasAtmo &&
    (desc.atmospherePressureAtm >= 5.0 ||
      desc.kind === 'gas giant' ||
      desc.kind === 'hot Jupiter' ||
      desc.kind === 'ice giant' ||
      desc.id === 'sol_venus' ||
      desc.id === 'moon_titan' ||
      desc.id === 'sol_jupiter' ||
      desc.id === 'sol_saturn' ||
      desc.id === 'sol_uranus' ||
      desc.id === 'sol_neptune');
  const atmoClass = !hasAtmo ? 'airless' : isThick ? 'thick' : 'thin';

  if (terminatorMode === 'SHARP') {
    return {
      atmoClass,
      halfWidthW: 0.02,
      ambientBase: 0.01,
    };
  }

  const defaultW =
    atmoClass === 'airless'
      ? TERMINATOR_CONFIG.airlessHalfWidth
      : atmoClass === 'thin'
        ? TERMINATOR_CONFIG.thinAtmoHalfWidth
        : TERMINATOR_CONFIG.thickAtmoHalfWidth;

  return {
    atmoClass,
    halfWidthW:
      widthOverride !== undefined && widthOverride !== null && Number.isFinite(widthOverride)
        ? clamp(widthOverride, 0.02, 0.85)
        : defaultW,
    ambientBase:
      atmoClass === 'thick'
        ? TERMINATOR_CONFIG.ambientThickAtmo
        : TERMINATOR_CONFIG.ambientDefault,
  };
}

export class SurfaceMapCache {
  private cache = new Map<string, EquirectSurfaceMap>();
  private inFlight = new Set<string>();
  private worker: Worker | null = null;
  private lastResultTsMs = 0;
  private readonly maxEntries = 96;

  constructor() {
    this.initWorker();
  }

  private initWorker(): void {
    if (typeof Worker === 'undefined') return;
    try {
      this.worker = new Worker(new URL('./planetSurfaceWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (ev: MessageEvent<SurfaceWorkerResponse>) => {
        const d = ev.data;
        this.inFlight.delete(d.key);
        this.lastResultTsMs = Date.now();
        this.put(d.key, {
          width: d.width,
          height: d.height,
          shade: d.shade,
          color: d.color,
          flags: d.flags,
          glyphHint: d.glyphHint,
        });
      };
      this.worker.onerror = () => {
        this.disposeWorker();
      };
    } catch {
      this.worker = null;
    }
  }

  private disposeWorker(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.inFlight.clear();
  }

  public ensureWorker(): void {
    if (!this.worker) this.initWorker();
  }

  public get inFlightCount(): number {
    return this.inFlight.size;
  }

  public get lastResultAgeSec(): number | null {
    return this.lastResultTsMs > 0 ? (Date.now() - this.lastResultTsMs) / 1000 : null;
  }

  public dispose(): void {
    this.disposeWorker();
    this.cache.clear();
  }

  private put(key: string, map: EquirectSurfaceMap): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, map);
  }

  public getMap(desc: SurfaceBodyDescriptor): EquirectSurfaceMap | null {
    const hit = this.cache.get(desc.id);
    if (hit) {
      this.cache.delete(desc.id);
      this.cache.set(desc.id, hit);
      return hit;
    }

    if (!this.worker) {
      const baked = buildSurfaceMap256x128(desc);
      this.put(desc.id, baked);
      this.lastResultTsMs = Date.now();
      return baked;
    }

    if (!this.inFlight.has(desc.id) && this.inFlight.size < 16) {
      this.inFlight.add(desc.id);
      const req: SurfaceWorkerRequest = { key: desc.id, desc };
      this.worker.postMessage(req);
    }
    return null;
  }
}

export function descriptorFromStar(star: StarRecord): SurfaceBodyDescriptor {
  return {
    id: star.id,
    name: star.name,
    kind: 'star',
    provenance: star.provenance,
    radiusM: star.radiusM ?? 6.957e8,
    rotationPeriodHr: (star.rotationPeriodDays ?? 25.05) * 24,
    axialTiltDeg: star.id === 'star_sol' ? 7.25 : 5.0,
    tidalLocked: false,
    albedo: 1.0,
    teqK: star.teffK ?? 5772,
    hasAtmosphere: false,
    atmospherePressureAtm: 0,
    rings: null,
    isIrregular: false,
    spectralLetter: star.spectralLetter,
  };
}

export function descriptorFromPlanet(
  planet: PlanetRecord,
  starLumW: number
): SurfaceBodyDescriptor {
  const lumSol = Math.max(1e-6, starLumW / SOLAR_LUM_W);
  const aAu = Math.max(0.01, planet.orbit.aM / AU_M);
  const teqK =
    278.5 *
    Math.pow((1 - planet.albedo) / 0.7, 0.25) *
    Math.pow(lumSol, 0.25) /
    Math.sqrt(aAu);
  const radM = planet.radiusM ?? 6.371e6;
  const atmP = planet.atmosphere?.pressureAtm ?? 0;
  const isIrregular =
    planet.kind === 'asteroid' ||
    planet.kind === 'comet' ||
    planet.id === 'sol_vesta' ||
    planet.id === 'sol_pallas' ||
    radM < 320_000;

  return {
    id: planet.id,
    name: planet.name,
    kind: planet.kind,
    provenance: planet.provenance,
    radiusM: radM,
    rotationPeriodHr: planet.rotationPeriodHr,
    axialTiltDeg: planet.axialTiltDeg ?? 12.0,
    tidalLocked: planet.rotationPeriodHr === null && aAu < 0.2,
    albedo: planet.albedo,
    teqK,
    hasAtmosphere: planet.atmosphere !== null && atmP > 1e-6,
    atmospherePressureAtm: atmP,
    rings: planet.rings,
    isIrregular,
  };
}

export function descriptorFromMoon(
  moon: MoonRecord,
  parentPlanet: PlanetRecord,
  starLumW: number
): SurfaceBodyDescriptor {
  const lumSol = Math.max(1e-6, starLumW / SOLAR_LUM_W);
  const aAu = Math.max(0.05, parentPlanet.orbit.aM / AU_M);
  const teqK =
    278.5 *
    Math.pow((1 - moon.albedo) / 0.7, 0.25) *
    Math.pow(lumSol, 0.25) /
    Math.sqrt(aAu);
  const radM = moon.radiusM ?? 1.0e6;
  const atmP = moon.atmosphere?.pressureAtm ?? 0;
  const isIrregular =
    moon.id === 'moon_phobos' ||
    moon.id === 'moon_deimos' ||
    moon.id === 'moon_proteus' ||
    radM < 240_000;

  return {
    id: moon.id,
    name: moon.name,
    kind: 'moon',
    provenance: moon.provenance,
    radiusM: radM,
    rotationPeriodHr: moon.rotationPeriodHr,
    axialTiltDeg: parentPlanet.axialTiltDeg ?? 0,
    tidalLocked: moon.tidalLocked,
    albedo: moon.albedo,
    teqK,
    hasAtmosphere: moon.atmosphere !== null && atmP > 1e-6,
    atmospherePressureAtm: atmP,
    rings: null,
    isIrregular,
  };
}

export function buildCameraBasis(
  isFocusedMoon: boolean,
  parentDirWorld?: Vec3
): { R: Vec3; U: Vec3; C: Vec3 } {
  if (isFocusedMoon && parentDirWorld) {
    const C = norm3({
      x: parentDirWorld.x,
      y: parentDirWorld.y,
      z: parentDirWorld.z + 0.16,
    });
    const upHint: Vec3 = { x: 0, y: 0, z: 1 };
    const R = norm3(cross3(upHint, C));
    const U = norm3(cross3(C, R));
    return { R, U, C };
  }

  const U: Vec3 = norm3({ x: 0, y: 0.30, z: 0.954 });
  const R: Vec3 = { x: 1, y: 0, z: 0 };
  const C: Vec3 = norm3(cross3(R, U));
  return { R, U, C };
}

export function buildBodySpinBasis(
  desc: SurfaceBodyDescriptor,
  daysSinceJ2000: number,
  parentDirWorld?: Vec3
): { Bz: Vec3; Bx: Vec3; By: Vec3 } {
  const tiltRad = (desc.axialTiltDeg * Math.PI) / 180;
  const sinT = Math.sin(tiltRad);
  const cosT = Math.cos(tiltRad);

  let px: number;
  let py: number;
  if (desc.id === 'sol_saturn') {
    px = sinT * 0.92;
    py = -sinT * 0.39;
  } else if (desc.id === 'sol_uranus') {
    px = sinT * 0.85;
    py = -sinT * 0.52;
  } else if (desc.id === 'sol_earth') {
    px = sinT * 0.62;
    py = -sinT * 0.78;
  } else {
    const h = hashString32(desc.id);
    const az = ((h % 360) * Math.PI) / 180;
    px = sinT * Math.sin(az);
    py = sinT * Math.cos(az);
  }
  const Bz = norm3({ x: px, y: py, z: cosT });

  let Bx0: Vec3;
  if (desc.tidalLocked && parentDirWorld) {
    const proj = {
      x: parentDirWorld.x - Bz.x * dot3(parentDirWorld, Bz),
      y: parentDirWorld.y - Bz.y * dot3(parentDirWorld, Bz),
      z: parentDirWorld.z - Bz.z * dot3(parentDirWorld, Bz),
    };
    Bx0 = Math.hypot(proj.x, proj.y, proj.z) > 1e-4 ? norm3(proj) : norm3(cross3({ x: 1, y: 0, z: 0 }, Bz));
    const By0 = norm3(cross3(Bz, Bx0));
    return { Bz, Bx: Bx0, By: By0 };
  }

  const refVec: Vec3 = Math.abs(Bz.y) < 0.9 ? { x: 0, y: -1, z: 0 } : { x: 1, y: 0, z: 0 };
  const projRef = {
    x: refVec.x - Bz.x * dot3(refVec, Bz),
    y: refVec.y - Bz.y * dot3(refVec, Bz),
    z: refVec.z - Bz.z * dot3(refVec, Bz),
  };
  Bx0 = norm3(projRef);
  const By0 = norm3(cross3(Bz, Bx0));

  const periodHr = desc.rotationPeriodHr ?? 24.0;
  const rotRad = Math.abs(periodHr) > 1e-4 ? ((daysSinceJ2000 * 24) / periodHr) * Math.PI * 2 : 0;
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);

  const Bx = {
    x: Bx0.x * cosR + By0.x * sinR,
    y: Bx0.y * cosR + By0.y * sinR,
    z: Bx0.z * cosR + By0.z * sinR,
  };
  const By = norm3(cross3(Bz, Bx));
  return { Bz, Bx, By };
}

export function computeBodyViewMetrics(
  desc: SurfaceBodyDescriptor,
  daysSinceJ2000: number,
  sunDirWorld: Vec3,
  isMoon: boolean,
  parentDirWorld?: Vec3,
  cameraBasisOverride?: { R: Vec3; U: Vec3; C: Vec3 }
): BodyViewMetrics {
  const { C } = cameraBasisOverride ?? buildCameraBasis(isMoon, parentDirWorld);
  const { Bz, Bx, By } = buildBodySpinBasis(desc, daysSinceJ2000, parentDirWorld);
  const L = norm3(sunDirWorld);

  const subSolarLatDeg = (Math.asin(clamp(dot3(L, Bz), -1, 1)) * 180) / Math.PI;
  const sunBx = dot3(L, Bx);
  const sunBy = dot3(L, By);
  const subSolarLonDeg = (Math.atan2(sunBy, sunBx) * 180) / Math.PI;

  const cosPhase = desc.kind === 'star' ? 1 : clamp(dot3(L, C), -1, 1);
  const phaseAngleDeg = (Math.acos(cosPhase) * 180) / Math.PI;
  const phasePct = Math.round(((1 + cosPhase) * 0.5) * 100);

  let rotationLabel = '-';
  if (desc.kind === 'star') {
    rotationLabel = `rotating (${((desc.rotationPeriodHr ?? 600) / 24).toFixed(1)} d)`;
  } else if (desc.tidalLocked) {
    const pHr = desc.rotationPeriodHr;
    rotationLabel =
      pHr != null
        ? `tidally locked (${Math.abs(pHr) >= 48 ? (Math.abs(pHr) / 24).toFixed(1) + ' d' : Math.abs(pHr).toFixed(1) + ' h'})`
        : 'tidally locked';
  } else if (desc.rotationPeriodHr != null) {
    const absH = Math.abs(desc.rotationPeriodHr);
    const retro = desc.rotationPeriodHr < 0 ? ' retro' : '';
    rotationLabel = `rotating (${absH.toFixed(1)} h${retro})`;
  } else {
    rotationLabel = 'estimated (24.0 h)';
  }

  return {
    phasePct,
    phaseAngleDeg,
    subSolarLatDeg,
    subSolarLonDeg,
    rotationLabel,
    sourceLabel: getSurfaceSourceLabel(desc),
  };
}

function sampleEquirect(
  map: EquirectSurfaceMap,
  latDeg: number,
  lonDeg: number
): SurfaceSample {
  const lon = (((lonDeg + 180) % 360) + 360) % 360 - 180;
  const lat = clamp(latDeg, -90, 90);
  const col = Math.min(map.width - 1, Math.max(0, Math.floor(((lon + 180) / 360) * map.width)));
  const row = Math.min(map.height - 1, Math.max(0, Math.floor(((90 - lat) / 180) * map.height)));
  const idx = row * map.width + col;
  return {
    shade: map.shade[idx]!,
    color: map.color[idx]! as VgaColor,
    flags: map.flags[idx]!,
    glyphHint: map.glyphHint[idx]!,
  };
}

/**
 * Continuous soft shadow factor [0..1] cast by a spherical occluder (planet/moon) onto point `origin`.
 * Smooth penumbra transition spans >= minPenumbraCells wide on screen.
 */
function evalSoftSphereShadow(
  origin: Vec3,
  dir: Vec3,
  center: Vec3,
  umbraR: number,
  penumbraR: number
): number {
  const vx = center.x - origin.x;
  const vy = center.y - origin.y;
  const vz = center.z - origin.z;
  const proj = vx * dir.x + vy * dir.y + vz * dir.z;
  if (proj <= 0) return 1.0;
  const d2 = Math.max(0, vx * vx + vy * vy + vz * vz - proj * proj);
  const d = Math.sqrt(d2);
  if (d <= umbraR) return 0.0;
  if (d >= penumbraR) return 1.0;
  return smoothstep(umbraR, penumbraR, d);
}

/**
 * Continuous soft shadow factor cast by planet sphere onto its ring plane at `origin`.
 */
function evalSoftPlanetRingShadow(
  origin: Vec3,
  dir: Vec3,
  penumbraWorldNorm: number
): number {
  const b = origin.x * dir.x + origin.y * dir.y + origin.z * dir.z;
  if (b > 0) return 1.0; // Away from Sun
  const closestDistSq = Math.max(0, origin.x * origin.x + origin.y * origin.y + origin.z * origin.z - b * b);
  const d = Math.sqrt(closestDistSq);
  const halfP = Math.max(0.03, penumbraWorldNorm * 0.5);
  return smoothstep(1.0 - halfP, 1.0 + halfP, d);
}

function ringZoneAtRadius(
  desc: SurfaceBodyDescriptor,
  rNorm: number
): { color: VgaColor; glyph: string; opacity: number } | null {
  if (!desc.rings) return null;
  const inner = desc.rings.innerRadiusM / desc.radiusM;
  const outer = desc.rings.outerRadiusM / desc.radiusM;
  if (rNorm < inner || rNorm > outer) return null;

  if (desc.id === 'sol_saturn') {
    for (const z of SATURN_RING_ZONES) {
      if (rNorm >= z.innerRj && rNorm <= z.outerRj) {
        if (z.opacity <= 0) return null;
        return { color: z.color, glyph: z.glyph, opacity: z.opacity };
      }
    }
    return null;
  }

  if (desc.id === 'sol_jupiter') {
    return { color: VGA.DARK_GRAY, glyph: '.', opacity: 0.14 };
  }
  if (desc.id === 'sol_uranus') {
    const t = (rNorm - inner) / Math.max(0.05, outer - inner);
    const band = Math.sin(t * Math.PI * 10);
    if (band < 0.2) return null;
    return { color: VGA.CYAN, glyph: '-', opacity: 0.35 };
  }
  if (desc.id === 'sol_neptune') {
    const t = (rNorm - inner) / Math.max(0.05, outer - inner);
    if (t > 0.25 && t < 0.72) return null;
    return { color: VGA.BLUE, glyph: ':', opacity: 0.22 };
  }

  const t = (rNorm - inner) / Math.max(0.05, outer - inner);
  if (t > 0.52 && t < 0.59) return null;
  return {
    color: desc.rings.color,
    glyph: t < 0.52 ? '=' : '-',
    opacity: t < 0.52 ? 0.75 : 0.55,
  };
}

interface SubSampleResult {
  hit: boolean;
  isNightSpaceRim: boolean;
  isNightInterior: boolean;
  isCityLight: boolean;
  isSelfLum: boolean;
  isCloud: boolean;
  isRing: boolean;
  cloudGlyph: string;
  glyphHint: number;
  rawLambert: number;
  nz: number;
  zDepth: number;
  luma: number;
  fg: VgaColor;
  rampKeyColor: VgaColor;
}

const EMPTY_SUB_RES: SubSampleResult = {
  hit: false,
  isNightSpaceRim: false,
  isNightInterior: false,
  isCityLight: false,
  isSelfLum: false,
  isCloud: false,
  isRing: false,
  cloudGlyph: '.',
  glyphHint: 0,
  rawLambert: 0,
  nz: 0,
  zDepth: -1,
  luma: 0,
  fg: VGA.BLACK,
  rampKeyColor: VGA.BLACK,
};

/**
 * Renders a planet, moon, or star disc + tilted occluded rings + soft terminator & eclipses + [F8] labels.
 */
export function renderBodyDiscAndRings(
  buf: AsciiCellBuffer,
  cache: SurfaceMapCache,
  desc: SurfaceBodyDescriptor,
  opts: DiscRenderOptions
): void {
  const {
    cx,
    cy,
    radCols,
    sunDirWorld,
    daysSinceJ2000,
    clipX0,
    clipY0,
    clipX1,
    clipY1,
    flatColorMode,
    showFeatures,
    showCityLights,
    isFocusedMoon,
    parentDirWorld,
    moonShadows,
    parentShadow,
    cameraBasis,
    depthBuf,
  } = opts;

  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(radCols) || radCols <= 0) {
    return;
  }

  const cellAspect = opts.cellAspectRatio ?? GALAXY_CONFIG.cellAspectRatio;
  const detailMode: MapDetailMode = opts.detailMode ?? 'STANDARD';
  const terminatorMode: TerminatorMode = opts.terminatorMode ?? 'SOFT';
  const palette = getBodyPalette(desc);
  const { R, U, C } = cameraBasis ?? buildCameraBasis(isFocusedMoon, parentDirWorld);
  const { Bz, Bx, By } = buildBodySpinBasis(desc, daysSinceJ2000, parentDirWorld);
  const L = norm3(sunDirWorld);
  const bodySeed = hashString32(desc.id);
  const termParams = classifyTerminatorParams(desc, terminatorMode, opts.terminatorWidthOverride);
  const normParent = parentDirWorld ? norm3(parentDirWorld) : null;

  const cappedShadows =
    moonShadows && moonShadows.length > 12
      ? [...moonShadows]
          .sort((a, b) => a.x * a.x + a.y * a.y + a.z * a.z - (b.x * b.x + b.y * b.y + b.z * b.z))
          .slice(0, 12)
      : moonShadows;

  const writeCell = (
    c: number,
    r: number,
    zNorm: number,
    ch: string,
    fg: VgaColor,
    bg: VgaColor = VGA.BLACK
  ): void => {
    if (depthBuf) {
      depthBuf.db.put3D(
        c,
        r,
        depthBuf.baseDepth + zNorm * radCols,
        ch,
        fg,
        bg,
        clipX0,
        clipY0,
        clipX1,
        clipY1
      );
    } else {
      buf.putClipped(c, r, ch, fg, bg, clipX0, clipY0, clipX1, clipY1);
    }
  };

  const hasRings = desc.rings !== null && desc.rings.outerRadiusM / desc.radiusM > 1.05;
  const ringOuterNorm = hasRings ? desc.rings!.outerRadiusM / desc.radiusM : 1.0;
  const drawRings =
    hasRings &&
    (desc.id !== 'sol_jupiter' || radCols >= 6.0) &&
    (desc.id !== 'sol_neptune' || radCols >= 4.0) &&
    ringOuterNorm * radCols >= 1.4;

  const maxExtentCols = Math.max(radCols + 1.5, drawRings ? ringOuterNorm * radCols + 1.0 : radCols + 1.5);
  const minC = Math.max(clipX0, Math.floor(cx - maxExtentCols));
  const maxC = Math.min(clipX1 - 1, Math.ceil(cx + maxExtentCols));
  const minR = Math.max(clipY0, Math.floor(cy - maxExtentCols / cellAspect));
  const maxR = Math.min(clipY1 - 1, Math.ceil(cy + maxExtentCols / cellAspect));
  if (minC > maxC || minR > maxR) return;

  // Use cached 256x128 equirect map up to larger zooms, live 3D LOD on deep zoom
  const deepZoom = radCols > 38;
  const octaves = deepZoom ? Math.min(8, 4 + Math.floor(Math.log2(radCols / 24))) : 4;
  const cachedMap = deepZoom ? null : cache.getMap(desc);

  const denomRing = dot3(C, Bz);
  const rDotBz = dot3(R, Bz);
  const uDotBz = dot3(U, Bz);
  const lDotBz = dot3(L, Bz);
  const edgeOnRings = drawRings && Math.abs(denomRing) <= 0.08;
  const ringPlaneLineNorm = Math.hypot(rDotBz, uDotBz);

  const atmThickness =
    desc.hasAtmosphere && radCols >= 3.5 ? Math.min(0.16, 0.95 / radCols) : 0;
  const isEarth = desc.id === 'sol_earth';
  const isOceanWorld = desc.kind === 'ocean';
  const isStar = desc.kind === 'star';

  const penumbraMinWorld = TERMINATOR_CONFIG.minPenumbraCells / Math.max(1.5, radCols);
  const shadeRamp = TERMINATOR_CONFIG.shadeRamp;
  const rampMaxIdx = shadeRamp.length - 1;

  // Build strict body-only VGA color ramp (3-4 colors max; zero foreign twilight rims!)
  const bodyRamp: VgaColor[] = [];
  const pushUniqueColor = (c: VgaColor): void => {
    if (!bodyRamp.includes(c)) bodyRamp.push(c);
  };
  pushUniqueColor(palette.night);
  pushUniqueColor(palette.limb);
  if (termParams.atmoClass !== 'airless') {
    pushUniqueColor(palette.atmoRim);
  }
  pushUniqueColor(palette.flatColor);

  const evalPoint = (colSample: number, rowSample: number): SubSampleResult => {
    const pyUp = -((rowSample - cy) * cellAspect) / radCols;
    const px = (colSample - cx) / radCols;
    const r2 = px * px + pyUp * pyUp;

    let rLimitSq = 1.0;
    if (desc.isIrregular && radCols >= 3.0) {
      const ang = Math.atan2(pyUp, px);
      const lump =
        0.84 +
        0.14 * Math.sin(ang * 2 + (bodySeed % 7)) +
        0.08 * Math.cos(ang * 3 + (bodySeed % 11));
      rLimitSq = lump * lump;
    }

    const insideDisc = r2 <= rLimitSq;
    const nz = insideDisc ? Math.sqrt(Math.max(0, rLimitSq - r2)) / Math.sqrt(rLimitSq) : -1;

    // 1. Ring plane intersection (front & back arcs, continuous soft shadow on rings)
    if (drawRings && !edgeOnRings) {
      const zRing = -(px * rDotBz + pyUp * uDotBz) / denomRing;
      if (!insideDisc || zRing > nz) {
        const rx = px * R.x + pyUp * U.x + zRing * C.x;
        const ry = px * R.y + pyUp * U.y + zRing * C.y;
        const rz = px * R.z + pyUp * U.z + zRing * C.z;
        const rRing = Math.hypot(rx, ry, rz);
        const rZone = ringZoneAtRadius(desc, rRing);
        if (rZone) {
          const sunVis =
            terminatorMode === 'SHARP'
              ? evalSoftPlanetRingShadow({ x: rx, y: ry, z: rz }, L, 0.02)
              : evalSoftPlanetRingShadow({ x: rx, y: ry, z: rz }, L, Math.max(0.08, penumbraMinWorld));
          const ringLuma = clamp(rZone.opacity * (0.10 + 0.90 * sunVis), 0.08, 1.0);
          const ringFg: VgaColor = flatColorMode
            ? palette.flatColor
            : sunVis < 0.25
              ? VGA.DARK_GRAY
              : sunVis < 0.7
                ? VGA.BROWN
                : rZone.color;
          return {
            hit: true,
            isNightSpaceRim: false,
            isNightInterior: false,
            isCityLight: false,
            isSelfLum: false,
            isCloud: false,
            isRing: true,
            cloudGlyph: sunVis < 0.25 ? ':' : rZone.glyph,
            glyphHint: sunVis < 0.25 ? 3 : 0,
            rawLambert: sunVis,
            nz: 1,
            zDepth: zRing,
            luma: ringLuma,
            fg: ringFg,
            rampKeyColor: rZone.color,
          };
        }
      }
    } else if (edgeOnRings && ringPlaneLineNorm > 1e-4) {
      const planeDist = Math.abs(px * rDotBz + pyUp * uDotBz) / ringPlaneLineNorm;
      const halfCell = (0.55 * cellAspect) / Math.max(1.5, radCols);
      const rSky = Math.sqrt(r2);
      const rInner = desc.rings!.innerRadiusM / desc.radiusM;
      if (planeDist <= halfCell && rSky <= ringOuterNorm && (insideDisc || rSky >= rInner * 0.8)) {
        const edgeChord = Math.sqrt(Math.max(0, ringOuterNorm * ringOuterNorm - r2));
        const zEdge = insideDisc ? Math.max(nz + 0.05, edgeChord * 0.5) : 0;
        const rZone = ringZoneAtRadius(desc, Math.max(rInner, rSky));
        if (rZone || !insideDisc) {
          const lineFg = flatColorMode ? palette.flatColor : rZone ? rZone.color : VGA.LIGHT_GRAY;
          return {
            hit: true,
            isNightSpaceRim: false,
            isNightInterior: false,
            isCityLight: false,
            isSelfLum: false,
            isCloud: false,
            isRing: true,
            cloudGlyph: '-',
            glyphHint: 0,
            rawLambert: 1,
            nz: 1,
            zDepth: zEdge,
            luma: 0.65,
            fg: lineFg,
            rampKeyColor: lineFg,
          };
        }
      }
    }

    // 2. Thin outer atmospheric scatter rim strictly for bodies WITH an atmosphere
    if (!insideDisc) {
      if (atmThickness > 0) {
        const rNorm = Math.sqrt(r2);
        if (rNorm > 1.0 && rNorm <= 1.0 + atmThickness) {
          const rimVec: Vec3 = {
            x: (px / rNorm) * R.x + (pyUp / rNorm) * U.x,
            y: (px / rNorm) * R.y + (pyUp / rNorm) * U.y,
            z: (px / rNorm) * R.z + (pyUp / rNorm) * U.z,
          };
          const rimSun = dot3(rimVec, L);
          if (rimSun > -0.15) {
            const segs = Math.max(8, Math.min(36, Math.round(radCols * 0.9)));
            const bin = Math.floor(((Math.atan2(pyUp, px) + Math.PI) / (Math.PI * 2)) * segs * 2);
            if (bin % 2 === 0 || detailMode !== 'STANDARD') {
              const rimLum = 0.14 * smoothstep(-0.15, 0.35, rimSun);
              return {
                hit: rimLum > 0.02,
                isNightSpaceRim: false,
                isNightInterior: false,
                isCityLight: false,
                isSelfLum: false,
                isCloud: false,
                isRing: false,
                cloudGlyph: '.',
                glyphHint: 3,
                rawLambert: rimSun,
                nz: 0.05,
                zDepth: 0.0,
                luma: rimLum,
                fg: flatColorMode ? palette.flatColor : palette.atmoRim,
                rampKeyColor: palette.atmoRim,
              };
            }
          }
        }
      }
      return EMPTY_SUB_RES;
    }

    // 3. Inside disc: surface normal in world space & body-fixed lat/lon
    const nWorld: Vec3 = {
      x: px * R.x + pyUp * U.x + nz * C.x,
      y: px * R.y + pyUp * U.y + nz * C.y,
      z: px * R.z + pyUp * U.z + nz * C.z,
    };
    const bx = dot3(nWorld, Bx);
    const by = dot3(nWorld, By);
    const bz = dot3(nWorld, Bz);
    const latDeg = (Math.asin(clamp(bz, -1, 1)) * 180) / Math.PI;
    const lonDeg = (Math.atan2(by, bx) * 180) / Math.PI;

    const sample = cachedMap
      ? sampleEquirect(cachedMap, latDeg, lonDeg)
      : evaluateSurfacePoint(desc, bx, by, bz, latDeg, lonDeg, octaves, daysSinceJ2000);

    let isCloud = false;
    let cloudGlyph = '.';
    if ((isEarth || isOceanWorld) && radCols >= 4.0) {
      const cloudDriftRad = (daysSinceJ2000 * 16 * Math.PI) / 180;
      const cdCos = Math.cos(cloudDriftRad);
      const cdSin = Math.sin(cloudDriftRad);
      const cx3 = bx * cdCos - by * cdSin;
      const cy3 = bx * cdSin + by * cdCos;
      const cNoise = fbm3(cx3 * 3.4, cy3 * 3.4, bz * 4.2, bodySeed + 909, deepZoom ? 4 : 2);
      const thresh = isOceanWorld ? 0.56 : 0.61;
      if (cNoise > thresh) {
        isCloud = true;
        cloudGlyph = cNoise > thresh + 0.14 ? 'o' : cNoise > thresh + 0.06 ? ':' : '.';
      }
    }

    // 4. Soft Terminator + Ambient Floor + Planetshine + Continuous Soft Eclipse Shadows
    const rawLambert = isStar ? 1.0 : dot3(nWorld, L);
    const limbDark = 0.54 + 0.46 * Math.pow(Math.max(0, nz), 0.42);
    const isSelfLum = (sample.flags & SURFACE_FLAG_SELF_LUMINOUS) !== 0;

    let eclipseVis = 1.0;
    if (!isStar && rawLambert > -termParams.halfWidthW) {
      // Ring shadow band cast onto planet (softened)
      if (drawRings && Math.abs(lDotBz) > 1e-4) {
        const sRing = -bz / lDotBz;
        if (sRing > 0) {
          const hx = nWorld.x + sRing * L.x;
          const hy = nWorld.y + sRing * L.y;
          const hz = nWorld.z + sRing * L.z;
          const rHit = Math.hypot(hx, hy, hz);
          const zHit = ringZoneAtRadius(desc, rHit);
          if (zHit && zHit.opacity > 0.08) {
            const bandSoft = terminatorMode === 'SHARP' ? 1.0 : 0.85;
            eclipseVis *= 1 - bandSoft * 0.72 * zHit.opacity;
          }
        }
      }
      // Moon shadows on planet with >= 1.6 cell smooth penumbra
      if (cappedShadows && cappedShadows.length > 0) {
        for (let m = 0; m < cappedShadows.length; m++) {
          const ms = cappedShadows[m]!;
          const umbraR = Math.max(ms.radiusNorm * 0.75, 0.5 / Math.max(1.5, radCols));
          const penumbraR =
            terminatorMode === 'SHARP'
              ? umbraR + 0.02
              : umbraR + Math.max(ms.radiusNorm * 0.65, penumbraMinWorld);
          const sh = evalSoftSphereShadow(nWorld, L, ms, umbraR, penumbraR);
          if (sh < eclipseVis) eclipseVis = sh;
        }
      }
      // Parent planet eclipse shadow on moon with >= 1.6 cell smooth penumbra
      if (parentShadow) {
        const pUmbra = parentShadow.radiusNorm * 0.96;
        const pPen =
          terminatorMode === 'SHARP'
            ? pUmbra + 0.02
            : Math.max(parentShadow.radiusNorm * 1.18, pUmbra + penumbraMinWorld);
        const sh = evalSoftSphereShadow(nWorld, L, parentShadow, pUmbra, pPen);
        if (sh < eclipseVis) eclipseVis = sh;
      }
    }

    // Smooth terminator curve smoothstep(-w, +w, dot(N, L))
    const termW = termParams.halfWidthW;
    const smoothTerm = isStar ? 1.0 : smoothstep(-termW, +termW, rawLambert);

    // Night ambient floor + optional planetshine on parent-facing moon face
    let ambient = termParams.ambientBase;
    if (isFocusedMoon && normParent) {
      const pDot = dot3(nWorld, normParent);
      if (pDot > 0) {
        ambient += TERMINATOR_CONFIG.planetshineBonus * pDot;
      }
    }

    // Night City Lights (Earth) when dark side
    if (
      !isStar &&
      !isSelfLum &&
      isEarth &&
      showCityLights &&
      radCols >= 6.0 &&
      rawLambert <= 0.02 &&
      (sample.flags & SURFACE_FLAG_CITY) !== 0 &&
      !isCloud
    ) {
      const cityHash = Math.abs(Math.sin(bx * 127.1 + by * 311.7 + bz * 74.7) * 43758.5453) % 1;
      if (cityHash > 0.74) {
        return {
          hit: true,
          isNightSpaceRim: false,
          isNightInterior: false,
          isCityLight: true,
          isSelfLum: false,
          isCloud: false,
          isRing: false,
          cloudGlyph: '.',
          glyphHint: 0,
          rawLambert,
          nz,
          zDepth: nz,
          luma: 0.75,
          fg: flatColorMode ? palette.flatColor : VGA.YELLOW,
          rampKeyColor: palette.flatColor,
        };
      }
    }

    const effIllum = isStar
      ? limbDark
      : isSelfLum && smoothTerm < 0.25
        ? 0.85 * limbDark
        : (ambient + (1 - ambient) * smoothTerm * eclipseVis) * limbDark;

    const baseShade = isCloud ? 0.92 : sample.shade;
    const totalLum = clamp(baseShade * effIllum, 0.02, 1.0);

    // Deep night side handling (holds crisp disc silhouette while showing faint ambient texture)
    const inNightZone = !isStar && !isSelfLum && (smoothTerm * eclipseVis) <= 0.03;
    const isOuterDarkRim = inNightZone && nz < 0.18;
    const nightNoise = Math.sin(bx * 17.3 + by * 23.1 + bz * 19.7) * 0.5 + 0.5;
    const isNightInterior = inNightZone && !isOuterDarkRim && nightNoise > 0.42;

    // Color selection strictly monotonic within body's palette (no foreign twilight colors!)
    let fg: VgaColor;
    if (flatColorMode) {
      fg = palette.flatColor;
    } else if (isSelfLum) {
      fg = sample.color;
    } else if (inNightZone || eclipseVis <= 0.12) {
      fg = palette.night;
    } else if (smoothTerm < 0.28 || eclipseVis < 0.42) {
      // Lower half of twilight / penumbra steps down to dimmest body color / limb
      fg =
        termParams.atmoClass !== 'airless' && smoothTerm > 0.12 && palette.atmoRim !== VGA.DARK_GRAY
          ? palette.limb
          : palette.night;
    } else if (smoothTerm < 0.62 || eclipseVis < 0.75 || (radCols >= 3.5 && nz < 0.25)) {
      // Mid-twilight or limb stays strictly inside body's own atmoRim/limb ramp
      fg =
        termParams.atmoClass !== 'airless' && isCloud
          ? VGA.LIGHT_GRAY
          : termParams.atmoClass !== 'airless' && smoothTerm < 0.45
            ? palette.atmoRim
            : palette.limb;
    } else if (isCloud) {
      fg = VGA.WHITE;
    } else {
      fg = sample.color;
    }

    return {
      hit: true,
      isNightSpaceRim: isOuterDarkRim,
      isNightInterior,
      isCityLight: false,
      isSelfLum,
      isCloud,
      isRing: false,
      cloudGlyph,
      glyphHint: sample.glyphHint,
      rawLambert,
      nz,
      zDepth: nz,
      luma: isOuterDarkRim ? 0 : totalLum,
      fg,
      rampKeyColor: sample.color,
    };
  };

  // Pre-allocated scratch arrays for 3x2 sub-sampling (zero per-cell allocations)
  const subLumas = new Float32Array(6);
  const subColors: VgaColor[] = [0, 0, 0, 0, 0, 0];
  const rowStep = opts.halfRes ? 2 : 1;
  const colStep = opts.halfRes ? 2 : 1;

  for (let row = minR; row <= maxR; row += rowStep) {
    for (let col = minC; col <= maxC; col += colStep) {
      if (detailMode === 'STANDARD' || opts.halfRes) {
        const res = evalPoint(col, row);
        if (!res.hit) continue;

        let glyph: string;
        if (res.isNightSpaceRim) {
          glyph = ' ';
        } else if (res.isRing) {
          glyph = res.cloudGlyph;
        } else if (res.isCityLight) {
          glyph = '.';
        } else if (res.isNightInterior) {
          glyph = '.';
        } else if (res.isCloud && res.rawLambert > 0.08) {
          glyph = res.cloudGlyph;
        } else if (radCols >= 7.0 && res.glyphHint === 2 && res.luma > 0.35) {
          glyph = 'O';
        } else if (radCols >= 7.0 && res.glyphHint === 1 && res.luma > 0.30) {
          glyph = 'o';
        } else if (res.glyphHint === 3 && res.luma <= 0.2) {
          glyph = '.';
        } else {
          const bias = fixedCellSpatialBias(col, row) * TERMINATOR_CONFIG.spatialBiasSteps;
          const gIdx = clamp(Math.round(res.luma * rampMaxIdx + bias), 1, rampMaxIdx);
          glyph = shadeRamp[gIdx]!;
        }

        if (opts.halfRes) {
          for (let dr = 0; dr < 2 && row + dr <= maxR; dr++) {
            for (let dc = 0; dc < 2 && col + dc <= maxC; dc++) {
              writeCell(col + dc, row + dr, res.zDepth, glyph, res.fg, VGA.BLACK);
            }
          }
        } else {
          writeCell(col, row, res.zDepth, glyph, res.fg, VGA.BLACK);
        }
        continue;
      }

      // HIGH or BLOCK mode: 3 columns x 2 rows sub-sampling per cell
      let hitCount = 0;
      let maxDepth = -1e9;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let colorW = 0;
      let cityHit = false;
      let allNightRim = true;
      let nightInteriorHits = 0;
      let maxLuma = 0;

      for (let sr = 0; sr < 2; sr++) {
        const subRow = row + (sr + 0.5) / 2 - 0.5;
        for (let sc = 0; sc < 3; sc++) {
          const sIdx = sr * 3 + sc;
          const subCol = col + (sc + 0.5) / 3 - 0.5;
          const res = evalPoint(subCol, subRow);
          if (!res.hit) {
            subLumas[sIdx] = 0;
            subColors[sIdx] = VGA.BLACK;
            continue;
          }
          hitCount++;
          if (res.zDepth > maxDepth) maxDepth = res.zDepth;
          if (!res.isNightSpaceRim) allNightRim = false;
          if (res.isNightInterior) nightInteriorHits++;
          if (res.isCityLight) cityHit = true;

          const lum = res.isNightSpaceRim ? 0 : res.luma;
          subLumas[sIdx] = lum;
          subColors[sIdx] = res.fg;
          if (lum > maxLuma) maxLuma = lum;

          if (!res.isNightSpaceRim) {
            const rgb = VGA16_RGB[res.fg & 15]!;
            const w = Math.max(0.08, lum);
            sumR += rgb[0] * w;
            sumG += rgb[1] * w;
            sumB += rgb[2] * w;
            colorW += w;
          }
        }
      }

      if (hitCount === 0) continue;

      if (cityHit && !flatColorMode) {
        writeCell(col, row, maxDepth, '.', VGA.YELLOW, VGA.BLACK);
        continue;
      }

      if (allNightRim) {
        writeCell(col, row, maxDepth, ' ', flatColorMode ? palette.flatColor : palette.night, VGA.BLACK);
        continue;
      }

      if (detailMode === 'BLOCK') {
        // Build cell-local valid ramp (body ramp + sample ramp hue if distinct & within body palette)
        const cellRamp: VgaColor[] = flatColorMode ? [palette.flatColor] : [...bodyRamp];
        if (!flatColorMode) {
          for (let i = 0; i < 6; i++) {
            const c = subColors[i]!;
            if (c !== VGA.BLACK && !cellRamp.includes(c)) cellRamp.push(c);
          }
        }
        // Keep dark-side interior faint instead of big black/solid slab
        if (nightInteriorHits >= 4 && maxLuma <= termParams.ambientBase + 0.05) {
          writeCell(col, row, maxDepth, '.', flatColorMode ? palette.flatColor : palette.night, VGA.BLACK);
          continue;
        }
        const blk = solveBlockCell3x2(subColors, subLumas, cellRamp, true);
        if (blk.ch === ' ' && blk.fg === VGA.BLACK && blk.bg === VGA.BLACK) continue;
        const outFg = flatColorMode && blk.fg !== VGA.BLACK ? palette.flatColor : blk.fg;
        const outBg = flatColorMode && blk.bg !== VGA.BLACK ? palette.flatColor : blk.bg;
        writeCell(col, row, maxDepth, blk.ch, outFg, outBg);
        continue;
      }

      // HIGH detail mode: 3x2 LUT glyph + body-ramp nearest color
      if (nightInteriorHits >= 4 && maxLuma <= termParams.ambientBase + 0.05) {
        writeCell(col, row, maxDepth, '.', flatColorMode ? palette.flatColor : palette.night, VGA.BLACK);
        continue;
      }

      const glyph = lookupSubSample3x2Glyph(
        subLumas[0]!,
        subLumas[1]!,
        subLumas[2]!,
        subLumas[3]!,
        subLumas[4]!,
        subLumas[5]!
      );
      if (glyph === ' ') {
        if (hitCount >= 3 && nightInteriorHits > 0) {
          writeCell(col, row, maxDepth, '.', flatColorMode ? palette.flatColor : palette.night, VGA.BLACK);
        }
        continue;
      }

      let fg: VgaColor;
      if (flatColorMode) {
        fg = palette.flatColor;
      } else if (colorW > 0) {
        const cellRamp: VgaColor[] = [...bodyRamp];
        for (let i = 0; i < 6; i++) {
          const c = subColors[i]!;
          if (c !== VGA.BLACK && !cellRamp.includes(c)) cellRamp.push(c);
        }
        fg = getVgaRampNearest(sumR / colorW, sumG / colorW, sumB / colorW, cellRamp);
      } else {
        fg = palette.night;
      }

      writeCell(col, row, maxDepth, glyph, fg, VGA.BLACK);
    }
  }

  // 5. [F8] Named Real Surface Feature Labels (always whole-cell CP437 AFTER map pass with 1-cell margin)
  if (showFeatures && radCols >= 8.0) {
    const feats = NAMED_SURFACE_FEATURES.filter((f) => f.bodyId === desc.id);
    for (let i = 0; i < feats.length; i++) {
      const feat = feats[i]!;
      const latR = (feat.latDeg * Math.PI) / 180;
      const lonDegAdj = feat.lonDeg + (feat.driftDegPerDay ? -daysSinceJ2000 * feat.driftDegPerDay : 0);
      const lonR = (lonDegAdj * Math.PI) / 180;
      const cl = Math.cos(latR);
      const bpx = cl * Math.cos(lonR);
      const bpy = cl * Math.sin(lonR);
      const bpz = Math.sin(latR);

      const wPos: Vec3 = {
        x: bpx * Bx.x + bpy * By.x + bpz * Bz.x,
        y: bpx * Bx.y + bpy * By.y + bpz * Bz.y,
        z: bpx * Bx.z + bpy * By.z + bpz * Bz.z,
      };
      if (dot3(wPos, C) < 0.25) continue;

      const fCol = Math.round(cx + dot3(wPos, R) * radCols);
      const fRow = Math.round(cy - (dot3(wPos, U) * radCols) / cellAspect);
      if (fCol < clipX0 || fCol >= clipX1 || fRow < clipY0 || fRow >= clipY1) continue;

      const lblColor = flatColorMode ? VGA.WHITE : feat.fg ?? VGA.BRIGHT_CYAN;
      if (placeMapLabelWithMargin(buf, fCol + 1, fRow, feat.name, lblColor, clipX0, clipY0, clipX1, clipY1)) {
        buf.putClipped(fCol, fRow, '+', lblColor, VGA.BLACK, clipX0, clipY0, clipX1, clipY1);
      }
    }
  }

  // 6. Landing site & Landing Log flag markers (drawn only when siteMarkers are passed)
  if (opts.siteMarkers && opts.siteMarkers.length > 0 && radCols >= 4.0) {
    for (let i = 0; i < opts.siteMarkers.length; i++) {
      const m = opts.siteMarkers[i]!;
      const latR = (m.latDeg * Math.PI) / 180;
      const lonR = (m.lonDeg * Math.PI) / 180;
      const cl = Math.cos(latR);
      const bpx = cl * Math.cos(lonR);
      const bpy = cl * Math.sin(lonR);
      const bpz = Math.sin(latR);
      const wPos: Vec3 = {
        x: bpx * Bx.x + bpy * By.x + bpz * Bz.x,
        y: bpx * Bx.y + bpy * By.y + bpz * Bz.y,
        z: bpx * Bx.z + bpy * By.z + bpz * Bz.z,
      };
      if (dot3(wPos, C) < 0.08) continue;

      const fCol = Math.round(cx + dot3(wPos, R) * radCols);
      const fRow = Math.round(cy - (dot3(wPos, U) * radCols) / cellAspect);
      if (fCol < clipX0 || fCol >= clipX1 || fRow < clipY0 || fRow >= clipY1) continue;

      const fg = flatColorMode ? VGA.WHITE : (m.fg ?? VGA.BRIGHT_GREEN);
      const glyph = m.glyph ?? 'P';
      buf.putClipped(fCol, fRow, glyph, fg, VGA.BLACK, clipX0, clipY0, clipX1, clipY1);
      if (m.label && radCols >= 8.0) {
        buf.textClipped(fCol + 1, fRow, m.label, fg, VGA.BLACK, clipX0, clipY0, clipX1, clipY1);
      }
    }
  }
}

export function buildPlanetMoonShadowSpheres(
  planet: PlanetRecord,
  planetPosM: { x: number; y: number; z: number },
  daysSinceJ2000: number
): ShadowSphere[] {
  const radM = planet.radiusM ?? 6.371e6;
  const pMass = planet.massKg ?? 1e24;
  const out: ShadowSphere[] = [];
  for (let i = 0; i < planet.moons.length; i++) {
    const m = planet.moons[i]!;
    const mRad = m.radiusM ?? 1e6;
    if (mRad < 150_000) continue;
    const msv = computeOrbitalState(m.orbit, pMass, daysSinceJ2000);
    out.push({
      x: msv.x / radM,
      y: msv.y / radM,
      z: msv.z / radM,
      radiusNorm: mRad / radM,
      name: m.name,
    });
  }
  out.sort((a, b) => a.x * a.x + a.y * a.y + a.z * a.z - (b.x * b.x + b.y * b.y + b.z * b.z));
  void planetPosM;
  return out.slice(0, 12);
}

export function computeBodyEclipseStatus(
  target: SelectionTarget | null,
  daysSinceJ2000: number
): EclipseStatus | null {
  if (!target || (target.type !== 'planet' && target.type !== 'moon')) return null;

  const star = target.star;
  const starMass = star.massKg ?? SOLAR_MASS_KG;
  const starRad = star.radiusM ?? SOLAR_RADIUS_M;
  const inShadowOf: string[] = [];
  const castingShadowOn: string[] = [];

  if (target.type === 'planet') {
    const p = target.planet;
    const pSv = computeOrbitalState(p.orbit, starMass, daysSinceJ2000);
    const pRad = p.radiusM ?? 6.371e6;
    const pMass = p.massKg ?? 1e24;
    const pDist = Math.hypot(pSv.x, pSv.y, pSv.z);
    if (pDist < 1) return null;
    const sunDir = { x: -pSv.x / pDist, y: -pSv.y / pDist, z: -pSv.z / pDist };

    for (const m of p.moons) {
      const mSv = computeOrbitalState(m.orbit, pMass, daysSinceJ2000);
      const mRad = m.radiusM ?? 1e6;

      const projOnSun = mSv.x * sunDir.x + mSv.y * sunDir.y + mSv.z * sunDir.z;
      if (projOnSun > 0) {
        const perp = Math.hypot(
          mSv.x - projOnSun * sunDir.x,
          mSv.y - projOnSun * sunDir.y,
          mSv.z - projOnSun * sunDir.z
        );
        const umbraReach = pRad + mRad + (starRad / pDist) * projOnSun;
        if (perp <= umbraReach) {
          inShadowOf.push(m.name);
        }
      }

      const projAway = -projOnSun;
      if (projAway > 0) {
        const perp = Math.hypot(
          mSv.x + projAway * sunDir.x,
          mSv.y + projAway * sunDir.y,
          mSv.z + projAway * sunDir.z
        );
        const penR = pRad + mRad + (starRad / pDist) * projAway;
        if (perp <= penR) {
          castingShadowOn.push(m.name);
        }
      }
    }
  } else {
    const p = target.planet;
    const m = target.moon;
    const pSv = computeOrbitalState(p.orbit, starMass, daysSinceJ2000);
    const pMass = p.massKg ?? 1e24;
    const pRad = p.radiusM ?? 6.371e6;
    const mSv = computeOrbitalState(m.orbit, pMass, daysSinceJ2000);
    const mRad = m.radiusM ?? 1e6;
    const totalX = pSv.x + mSv.x;
    const totalY = pSv.y + mSv.y;
    const totalZ = pSv.z + mSv.z;
    const dist = Math.hypot(totalX, totalY, totalZ);
    if (dist < 1) return null;
    const sunDir = { x: -totalX / dist, y: -totalY / dist, z: -totalZ / dist };

    const relPx = -mSv.x;
    const relPy = -mSv.y;
    const relPz = -mSv.z;
    const projParent = relPx * sunDir.x + relPy * sunDir.y + relPz * sunDir.z;
    if (projParent > 0) {
      const perp = Math.hypot(
        relPx - projParent * sunDir.x,
        relPy - projParent * sunDir.y,
        relPz - projParent * sunDir.z
      );
      if (perp <= pRad + mRad + (starRad / dist) * projParent) {
        inShadowOf.push(p.name);
      }
    } else if (projParent < 0) {
      const away = -projParent;
      const perp = Math.hypot(
        relPx + away * sunDir.x,
        relPy + away * sunDir.y,
        relPz + away * sunDir.z
      );
      if (perp <= pRad + mRad + (starRad / dist) * away) {
        castingShadowOn.push(p.name);
      }
    }
  }

  if (inShadowOf.length === 0 && castingShadowOn.length === 0) return null;
  return { inShadowOf, castingShadowOn };
}
