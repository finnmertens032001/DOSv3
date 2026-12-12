import type { AsciiDepthBuffer } from './camera3d';
import type { AsciiCellBuffer } from './cellRenderer';
import { GALAXY_CONFIG, VGA, type VgaColor } from './config';
import { AU_M, SOLAR_LUM_W, SOLAR_MASS_KG, SOLAR_RADIUS_M } from './coordinates';
import { computeOrbitalState } from './physics';
import { NAMED_SURFACE_FEATURES, SATURN_RING_ZONES } from './planetMaps';
import {
  buildSurfaceMap128x64,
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
 * ASCII GALAXY — ORTHOGRAPHIC SPHERE, RINGS, SHADOWS & ECLIPSE RENDERER
 *
 * Pure ASCII/CP437 renderer on AsciiCellBuffer + exact 16-color VGA palette.
 * Zero glow/blur, zero checkerboards, zero rainbow limb stepping.
 * ============================================================================
 */

const SHADE_RAMP = ' .:-=+*#%@';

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
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function norm3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-12) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export class SurfaceMapCache {
  private cache = new Map<string, EquirectSurfaceMap>();
  private inFlight = new Set<string>();
  private worker: Worker | null = null;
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
      const baked = buildSurfaceMap128x64(desc);
      this.put(desc.id, baked);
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

function buildCameraBasis(
  isFocusedMoon: boolean,
  parentDirWorld?: Vec3
): { R: Vec3; U: Vec3; C: Vec3 } {
  if (isFocusedMoon && parentDirWorld) {
    // View moon from parent-planet direction (pitched slightly northward for 3D)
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

  // Oblique ~17.5 deg elevated camera looking across ecliptic XY plane
  const U: Vec3 = norm3({ x: 0, y: 0.30, z: 0.954 });
  const R: Vec3 = { x: 1, y: 0, z: 0 };
  const C: Vec3 = norm3(cross3(R, U)); // (0, -0.954, 0.30)
  return { R, U, C };
}

function buildBodySpinBasis(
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
    // Classic tilted Saturn angle (~25 deg sideways + ~25 deg ring opening)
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

  // Reference prime meridian perpendicular to Bz
  let Bx0: Vec3;
  if (desc.tidalLocked && parentDirWorld) {
    // Near side (lon = 0 deg) locks toward parent planet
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

/**
 * Computes consistent Data Panel metrics (phase %, phase angle, sub-solar lat/lon, rotation text, source tag).
 */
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
    rotationLabel = pHr != null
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

function rayHitsSphere(origin: Vec3, dir: Vec3, center: Vec3, radiusNorm: number): boolean {
  const ocX = origin.x - center.x;
  const ocY = origin.y - center.y;
  const ocZ = origin.z - center.z;
  const b = ocX * dir.x + ocY * dir.y + ocZ * dir.z;
  if (b > 0) return false; // Center is behind ray (away from Sun)
  const c = ocX * ocX + ocY * ocY + ocZ * ocZ - radiusNorm * radiusNorm;
  if (c <= 0) return true;
  return b * b - c >= 0;
}

/**
 * Evaluates umbra + penumbra shadow from an occluder sphere along sun direction `dir`.
 * Returns 0 = full umbra, 1 = penumbra ring, 2 = unoccluded.
 */
function evalShadowUmbraPenumbra(
  origin: Vec3,
  dir: Vec3,
  center: Vec3,
  umbraR: number,
  penumbraR: number
): 0 | 1 | 2 {
  const vx = center.x - origin.x;
  const vy = center.y - origin.y;
  const vz = center.z - origin.z;
  const proj = vx * dir.x + vy * dir.y + vz * dir.z;
  if (proj <= 0) return 2;
  const d2 = vx * vx + vy * vy + vz * vz - proj * proj;
  if (d2 <= umbraR * umbraR) return 0;
  if (d2 <= penumbraR * penumbraR) return 1;
  return 2;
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
        if (z.opacity <= 0) return null; // Cassini Division or Encke Gap!
        return { color: z.color, glyph: z.glyph, opacity: z.opacity };
      }
    }
    return null;
  }

  if (desc.id === 'sol_jupiter') {
    // Extremely faint micron dust ring
    return { color: VGA.DARK_GRAY, glyph: '.', opacity: 0.14 };
  }
  if (desc.id === 'sol_uranus') {
    // 13 narrow dark rings modeled as 3 sharp narrow bands
    const t = (rNorm - inner) / Math.max(0.05, outer - inner);
    const band = Math.sin(t * Math.PI * 10);
    if (band < 0.2) return null;
    return { color: VGA.CYAN, glyph: '-', opacity: 0.35 };
  }
  if (desc.id === 'sol_neptune') {
    // Faint Adams/Le Verrier rings
    const t = (rNorm - inner) / Math.max(0.05, outer - inner);
    if (t > 0.25 && t < 0.72) return null;
    return { color: VGA.BLUE, glyph: ':', opacity: 0.22 };
  }

  // Procedural or Haumea ring with clean gap
  const t = (rNorm - inner) / Math.max(0.05, outer - inner);
  if (t > 0.52 && t < 0.59) return null;
  return {
    color: desc.rings.color,
    glyph: t < 0.52 ? '=' : '-',
    opacity: t < 0.52 ? 0.75 : 0.55,
  };
}

/**
 * Renders a planet, moon, or star disc + tilted occluded rings + shadows + [F8] labels.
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

  const cellAspect = GALAXY_CONFIG.cellAspectRatio;
  const palette = getBodyPalette(desc);
  const { R, U, C } = cameraBasis ?? buildCameraBasis(isFocusedMoon, parentDirWorld);
  const { Bz, Bx, By } = buildBodySpinBasis(desc, daysSinceJ2000, parentDirWorld);
  const L = norm3(sunDirWorld);
  const bodySeed = hashString32(desc.id);

  // Sort/cap up to 12 nearest occluders for shadows & eclipses
  const cappedShadows =
    moonShadows && moonShadows.length > 12
      ? [...moonShadows]
          .sort((a, b) => a.x * a.x + a.y * a.y + a.z * a.z - (b.x * b.x + b.y * b.y + b.z * b.z))
          .slice(0, 12)
      : moonShadows;

  const writeCell = (c: number, r: number, zNorm: number, ch: string, fg: VgaColor): void => {
    if (depthBuf) {
      depthBuf.db.put3D(
        c,
        r,
        depthBuf.baseDepth + zNorm * radCols,
        ch,
        fg,
        VGA.BLACK,
        clipX0,
        clipY0,
        clipX1,
        clipY1
      );
    } else {
      buf.put(c, r, ch, fg, VGA.BLACK);
    }
  };

  // Ring bounds in columns (for bounding-box scan)
  const hasRings = desc.rings !== null && desc.rings.outerRadiusM / desc.radiusM > 1.05;
  const ringOuterNorm = hasRings ? desc.rings!.outerRadiusM / desc.radiusM : 1.0;
  // Skip rendering Jupiter's ultra-faint halo unless zoomed reasonably close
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

  // Use cached 128x64 equirect map when disc fits normal scales; live 3D LOD on deep zoom
  const deepZoom = radCols > 38;
  const octaves = deepZoom ? Math.min(8, 4 + Math.floor(Math.log2(radCols / 24))) : 4;
  const cachedMap = deepZoom ? null : cache.getMap(desc);

  // Precompute camera-to-ring projection parameters
  const denomRing = dot3(C, Bz);
  const rDotBz = dot3(R, Bz);
  const uDotBz = dot3(U, Bz);
  const lDotBz = dot3(L, Bz);
  const edgeOnRings = drawRings && Math.abs(denomRing) <= 0.08;
  const ringPlaneLineNorm = Math.hypot(rDotBz, uDotBz);

  const atmThickness = desc.hasAtmosphere && radCols >= 3.5 ? Math.min(0.18, 1.05 / radCols) : 0;
  const isEarth = desc.id === 'sol_earth';
  const isOceanWorld = desc.kind === 'ocean';
  const isStar = desc.kind === 'star';

  const zeroCenter: Vec3 = { x: 0, y: 0, z: 0 };

  for (let row = minR; row <= maxR; row++) {
    const py = ((row - cy) * cellAspect) / radCols;
    const pyUp = -py;
    for (let col = minC; col <= maxC; col++) {
      const px = (col - cx) / radCols;
      const r2 = px * px + pyUp * pyUp;

      // Irregular silhouette outline for asteroids, comets, Phobos, Deimos, Proteus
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

      // 1. Check ring plane intersection (front & back arcs, exact occlusion, plus edge-on thin line)
      let ringDrawn = false;
      if (drawRings && !edgeOnRings) {
        const zRing = -(px * rDotBz + pyUp * uDotBz) / denomRing;
        if (!insideDisc || zRing > nz) {
          const rx = px * R.x + pyUp * U.x + zRing * C.x;
          const ry = px * R.y + pyUp * U.y + zRing * C.y;
          const rz = px * R.z + pyUp * U.z + zRing * C.z;
          const rRing = Math.hypot(rx, ry, rz);
          const rZone = ringZoneAtRadius(desc, rRing);
          if (rZone) {
            // Planet casts shadow onto the rings
            const inPlanetShadow = rayHitsSphere({ x: rx, y: ry, z: rz }, L, zeroCenter, 1.0);
            const ringFg: VgaColor = flatColorMode
              ? palette.flatColor
              : inPlanetShadow
                ? VGA.DARK_GRAY
                : rZone.color;
            const ringGlyph = inPlanetShadow ? '.' : rZone.glyph;
            writeCell(col, row, zRing, ringGlyph, ringFg);
            ringDrawn = true;
          }
        }
      } else if (edgeOnRings && ringPlaneLineNorm > 1e-4) {
        // Side-on view: rings collapse cleanly to a crisp thin line across the equator & wings
        const planeDist = Math.abs(px * rDotBz + pyUp * uDotBz) / ringPlaneLineNorm;
        const halfCell = (0.55 * cellAspect) / Math.max(1.5, radCols);
        const rSky = Math.sqrt(r2);
        const rInner = desc.rings!.innerRadiusM / desc.radiusM;
        if (planeDist <= halfCell && rSky <= ringOuterNorm && (insideDisc || rSky >= rInner * 0.8)) {
          const edgeChord = Math.sqrt(Math.max(0, ringOuterNorm * ringOuterNorm - r2));
          const zEdge = insideDisc ? Math.max(nz + 0.05, edgeChord * 0.5) : 0;
          const rZone = ringZoneAtRadius(desc, Math.max(rInner, rSky));
          if (rZone || !insideDisc) {
            const lineFg = flatColorMode ? palette.flatColor : (rZone ? rZone.color : VGA.LIGHT_GRAY);
            writeCell(col, row, zEdge, '-', lineFg);
            ringDrawn = true;
          }
        }
      }
      if (ringDrawn) continue;

      // 2. Thin 1-cell dotted atmosphere rim outside sunlit limb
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
              if (bin % 2 === 0) {
                writeCell(col, row, 0.0, '.', flatColorMode ? palette.flatColor : palette.atmoRim);
              }
            }
          }
        }
        continue;
      }

      // 3. Surface normal in world space & body-fixed lat/lon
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

      // Sample cached 128x64 map or deep-zoom live 3D surface
      let sample: SurfaceSample;
      if (cachedMap) {
        sample = sampleEquirect(cachedMap, latDeg, lonDeg);
      } else {
        sample = evaluateSurfacePoint(desc, bx, by, bz, latDeg, lonDeg, octaves, daysSinceJ2000);
      }

      // Live drifting cloud overlay for Earth & Ocean worlds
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

      // 4. Lighting: Lambert + Limb Darkening + Ring Shadow + Eclipses (Umbra & Penumbra)
      const rawLambert = isStar ? 1.0 : dot3(nWorld, L);
      const limbDark = 0.52 + 0.48 * Math.pow(Math.max(0, nz), 0.42);
      const isLimbBand = radCols >= 3.5 && nz < 0.25;
      const isSelfLum = (sample.flags & SURFACE_FLAG_SELF_LUMINOUS) !== 0;

      let shadowFactor = 1.0;
      let isPenumbraRing = false;
      if (!isStar && rawLambert > 0.01) {
        // Ring shadow band cast onto planet
        if (drawRings && Math.abs(lDotBz) > 1e-4) {
          const sRing = -bz / lDotBz;
          if (sRing > 0) {
            const hx = nWorld.x + sRing * L.x;
            const hy = nWorld.y + sRing * L.y;
            const hz = nWorld.z + sRing * L.z;
            const rHit = Math.hypot(hx, hy, hz);
            const zHit = ringZoneAtRadius(desc, rHit);
            if (zHit && zHit.opacity > 0.1) {
              shadowFactor *= 1 - 0.72 * zHit.opacity;
            }
          }
        }
        // Moon / system occluder umbra + penumbra ring on planet (e.g. Io on Jupiter)
        if (cappedShadows && cappedShadows.length > 0) {
          for (let m = 0; m < cappedShadows.length; m++) {
            const ms = cappedShadows[m]!;
            const umbraR = Math.max(ms.radiusNorm, 0.7 / Math.max(1, radCols));
            const penumbraR = umbraR + Math.max(ms.radiusNorm * 0.45, 0.9 / Math.max(1, radCols));
            const sh = evalShadowUmbraPenumbra(nWorld, L, ms, umbraR, penumbraR);
            if (sh === 0) {
              shadowFactor = 0.05;
              break;
            } else if (sh === 1) {
              shadowFactor = Math.min(shadowFactor, 0.42);
              isPenumbraRing = true;
            }
          }
        }
        // Parent planet eclipse shadow on moon (lunar eclipse!)
        if (parentShadow) {
          const pUmbra = parentShadow.radiusNorm;
          const pPen = parentShadow.radiusNorm * 1.12;
          const sh = evalShadowUmbraPenumbra(nWorld, L, parentShadow, pUmbra, pPen);
          if (sh === 0) {
            shadowFactor = 0.06;
          } else if (sh === 1) {
            shadowFactor = Math.min(shadowFactor, 0.38);
            isPenumbraRing = true;
          }
        }
      }

      // Eclipse umbra renders as crisp dark umbra spot in body's darkest ramp color
      if (shadowFactor < 0.1 && !isSelfLum) {
        writeCell(col, row, nz, '.', flatColorMode ? palette.flatColor : palette.night);
        continue;
      }
      // Penumbra ring renders as '.' in dim ramp color
      if (isPenumbraRing && !isSelfLum) {
        writeCell(col, row, nz, '.', flatColorMode ? palette.flatColor : palette.limb);
        continue;
      }

      // Night side (for non-self-luminous surfaces)
      if (!isStar && rawLambert <= 0.02 && !isSelfLum) {
        if (
          isEarth &&
          showCityLights &&
          radCols >= 6.0 &&
          (sample.flags & SURFACE_FLAG_CITY) !== 0 &&
          !isCloud
        ) {
          const cityHash = Math.abs(Math.sin(bx * 127.1 + by * 311.7 + bz * 74.7) * 43758.5453) % 1;
          if (cityHash > 0.74) {
            writeCell(col, row, nz, '.', flatColorMode ? palette.flatColor : VGA.YELLOW);
            continue;
          }
        }

        const nightPattern = Math.sin(bx * 17.3 + by * 23.1 + bz * 19.7) * 0.5 + 0.5;
        const showDot = rawLambert > -0.14 || nightPattern > 0.42;
        writeCell(
          col,
          row,
          nz,
          showDot ? '.' : ' ',
          flatColorMode ? palette.flatColor : palette.night
        );
        continue;
      }

      // Day / sunlit / self-luminous surface cell
      const lit = isStar
        ? limbDark
        : isSelfLum && rawLambert <= 0.02
          ? 0.85 * limbDark
          : clamp(rawLambert, 0.06, 1.0) * limbDark * shadowFactor;

      const baseShade = isCloud ? 0.92 : sample.shade;
      const totalLum = clamp(baseShade * (0.28 + 0.72 * lit), 0.08, 1.0);

      let glyph: string;
      if (isCloud && rawLambert > 0.08) {
        glyph = cloudGlyph;
      } else if (
        radCols >= 7.0 &&
        sample.glyphHint === 2 &&
        totalLum > 0.35
      ) {
        glyph = 'O';
      } else if (
        radCols >= 7.0 &&
        sample.glyphHint === 1 &&
        totalLum > 0.3
      ) {
        glyph = 'o';
      } else {
        const gIdx = clamp(Math.round(totalLum * (SHADE_RAMP.length - 1)), 1, SHADE_RAMP.length - 1);
        glyph = SHADE_RAMP[gIdx]!;
      }

      let fg: VgaColor;
      if (flatColorMode) {
        fg = palette.flatColor;
      } else if (isLimbBand && !isSelfLum) {
        fg = palette.limb;
      } else if (isCloud && rawLambert > 0.08) {
        fg = rawLambert < 0.22 ? VGA.LIGHT_GRAY : VGA.WHITE;
      } else if ((sample.flags & SURFACE_FLAG_CRATER_RIM) !== 0 && radCols >= 7.0 && lit > 0.35) {
        fg = sample.color;
      } else if (shadowFactor < 0.5) {
        fg = palette.limb;
      } else {
        fg = sample.color;
      }

      writeCell(col, row, nz, glyph, fg);
    }
  }

  // 5. [F8] Named Real Surface Feature Labels (de-cluttered, visible hemisphere only)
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
      // Only label features on visible hemisphere away from extreme limb
      if (dot3(wPos, C) < 0.25) continue;

      const fCol = Math.round(cx + dot3(wPos, R) * radCols);
      const fRow = Math.round(cy - (dot3(wPos, U) * radCols) / cellAspect);
      if (fCol < clipX0 || fCol >= clipX1 || fRow < clipY0 || fRow >= clipY1) continue;

      const lblColor = flatColorMode ? VGA.WHITE : (feat.fg ?? VGA.BRIGHT_CYAN);
      if (buf.tryPlaceLabel(fCol + 1, fRow, feat.name, lblColor, clipX0, clipY0, clipX1, clipY1)) {
        buf.putClipped(fCol, fRow, '+', lblColor, VGA.BLACK, clipX0, clipY0, clipX1, clipY1);
      }
    }
  }
}

/**
 * Computes relative moon eclipse shadow spheres (for a planet) sorted nearest-first up to 12.
 */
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

/**
 * Checks whether the selected body is currently inside another body's umbra/penumbra
 * OR casting a shadow onto another body (for Data Panel "ECLIPSE" alert).
 */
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

    // Test planet's moons casting shadow onto planet, AND planet casting shadow onto moons
    for (const m of p.moons) {
      const mSv = computeOrbitalState(m.orbit, pMass, daysSinceJ2000);
      const mRad = m.radiusM ?? 1e6;

      // Moon -> Planet shadow: moon between Sun and Planet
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

      // Planet -> Moon eclipse: moon behind planet away from Sun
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
    // Moon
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

    // Parent planet relative to moon is `-mSv`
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
